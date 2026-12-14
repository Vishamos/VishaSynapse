const crypto = require('crypto');
const YouTubeApi = require('./YouTubeApi');
const { StartCallbackServer } = require('../Chzzk/CallbackServer');
const { Log, LogCode } = require('../VishaSynapse/VSLog');

// 유튜브(구글) OAuth: PKCE 인증 URL·state, code → 토큰, 토큰 저장·로드·갱신 (명세 03 §3)
// 토큰·Client Secret·code·code_verifier는 로그와 에러 메시지에 넣지 않는다 (§2.6).
const TOKEN_NAME = 'youtube_token';           // §2.4
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPE = 'https://www.googleapis.com/auth/youtube';   // §2.5
const CALLBACK_HOST = '127.0.0.1';
const CALLBACK_PATH = '/youtube/callback';    // §2.2
const STATE_TTL_MS = 10 * 60 * 1000;          // §3.1
const REFRESH_BEFORE_MS = 5 * 60 * 1000;      // §3.3 만료 5분 전
const REFRESH_RETRY_MS = 60 * 1000;           // 예약 갱신이 일시 실패했을 때 다시 시도할 간격
const MAX_TIMER_MS = 2147483647;              // setTimeout 최대값
const SAVE_ATTEMPTS = 3;                      // 명세 01 §5.3과 같게
const CALLBACK_LOG = { name: '유튜브', ready: LogCode.YOUTUBE_CALLBACK_READY, failed: LogCode.YOUTUBE_CALLBACK_FAILED };

// 연동 상태 (§6.3: 인증 대기·연결됨·꺼짐)
const YouTubeState = Object.freeze({
    DISABLED: 'disabled',
    AUTH_REQUIRED: 'auth_required',
    CONNECTED: 'connected',
});

let currentState = YouTubeState.DISABLED;

// 바뀔 때만 한 줄 (§6.3)
function SetState(next, reason) {
    if (next === currentState && !reason) return;
    currentState = next;
    Log.Info(LogCode.YOUTUBE_STATUS, `유튜브 상태: ${next}${reason ? ` (${reason})` : ''}`);
}

function GetState() {
    return currentState;
}

function codeError(code, extra = {}) {
    const err = new Error(code);
    err.code = code;
    return Object.assign(err, extra);
}

// 로그용: 실패 코드와 코드형 값만
function Describe(err) {
    const detail = [err.oauthError || null, err.cause || null].filter(Boolean).join(', ');
    return `${err.code || err.name}${detail ? ` (${detail})` : ''}`;
}

function RedirectUri(callbackPort) {
    return `http://${CALLBACK_HOST}:${callbackPort}${CALLBACK_PATH}`;
}

// 토큰 응답 → 저장 형식 { accessToken, refreshToken, expiresAt }. expires_in은 초 단위 숫자.
// 갱신 응답에 refresh_token이 없으면 기존 값을 쓴다 (§3.3)
function ToToken(json, previousRefreshToken, now = Date.now()) {
    const expiresIn = Number(json && json.expires_in);
    const refreshToken = json && typeof json.refresh_token === 'string' ? json.refresh_token : previousRefreshToken;
    if (!json || typeof json.access_token !== 'string' || typeof refreshToken !== 'string'
        || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw codeError(YouTubeApi.FailCode.REQUEST_FAILED, { cause: 'UNEXPECTED_RESPONSE' });
    }
    return { accessToken: json.access_token, refreshToken, expiresAt: now + expiresIn * 1000 };
}

function IsValidToken(token) {
    return Boolean(token) && typeof token.accessToken === 'string' && typeof token.refreshToken === 'string'
        && Number.isFinite(token.expiresAt);
}

function CreateAuth({
    clientId,
    clientSecret,
    callbackPort,
    secretStore,
    api = YouTubeApi,
    startCallbackServer = StartCallbackServer,
    saveRetryDelayMs = 1000,
    stateTtlMs = STATE_TTL_MS,
}) {
    const redirectUri = RedirectUri(callbackPort);
    let token = null;
    let refreshPromise = null;
    let savePromise = null;
    let refreshTimer = null;
    let pending = null;                // { state, verifier, expiresAt }
    let callbackServer = null;

    function ScheduleRefresh(delayMs) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        if (!token) return;
        const delay = delayMs !== undefined ? delayMs : token.expiresAt - REFRESH_BEFORE_MS - Date.now();
        refreshTimer = setTimeout(OnRefreshTimer, Math.min(Math.max(delay, 0), MAX_TIMER_MS));
    }

    // 실패 로그는 Refresh 안에서 남긴다. 재연동이 필요한 실패는 Refresh가 인증 흐름으로 넘긴다.
    async function OnRefreshTimer() {
        refreshTimer = null;
        try {
            await Refresh();
        } catch (err) {
            if (!err.authRequired) ScheduleRefresh(REFRESH_RETRY_MS);
        }
    }

    // 진행 중인 저장을 정상 종료가 기다릴 수 있게 둔다 (명세 02 §2.6d)
    function SaveToken(next) {
        const current = TrySaveToken(next).finally(() => {
            if (savePromise === current) savePromise = null;
        });
        savePromise = current;
        return current;
    }

    async function TrySaveToken(next) {
        const value = JSON.stringify(next);
        for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt += 1) {
            try {
                await secretStore.set(TOKEN_NAME, value);
                return;
            } catch (err) {
                Log.Error(LogCode.YOUTUBE_TOKEN_SAVE_FAILED, `유튜브 토큰 저장 실패 (${attempt}/${SAVE_ATTEMPTS}): ${err.code || err.name}`);
                if (attempt < SAVE_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, saveRetryDelayMs));
            }
        }
        throw codeError('YOUTUBE_TOKEN_SAVE_FAILED', { authRequired: true });
    }

    // 새 토큰을 먼저 저장한 뒤 쓴다 (§3.3). 저장에 실패하면 메모리의 토큰도 버리고 재연동한다.
    async function UseNewToken(json) {
        const next = ToToken(json, token ? token.refreshToken : undefined);
        try {
            await SaveToken(next);
        } catch (err) {
            token = null;
            ScheduleRefresh();
            throw err;
        }
        token = next;
        ScheduleRefresh();
        return next.accessToken;
    }

    // 저장된 토큰을 읽어 둔다. 있으면 true. 형식이 깨진 값은 없는 것으로 본다(새로 연동하면 덮어쓴다).
    async function LoadToken() {
        const raw = await secretStore.get(TOKEN_NAME);
        let parsed = null;
        if (raw) {
            try {
                parsed = JSON.parse(raw);
            } catch {
                parsed = null;
            }
        }
        if (!IsValidToken(parsed)) {
            if (raw) Log.Error(LogCode.YOUTUBE_TOKEN_INVALID, '유튜브 토큰 형식 오류: YOUTUBE_TOKEN_INVALID');
            return false;
        }
        token = { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken, expiresAt: parsed.expiresAt };
        ScheduleRefresh();
        SetState(YouTubeState.CONNECTED);
        return true;
    }

    // 갱신은 동시에 하나만. 진행 중이면 같은 Promise를 돌려준다 (§3.3)
    // invalid_grant면 토큰을 지우고 인증 URL을 다시 출력한다 (§3.4). 그 밖(네트워크·5xx 등)은 일시 실패.
    function Refresh() {
        if (refreshPromise) return refreshPromise;
        refreshPromise = (async () => {
            if (!token) throw codeError('YOUTUBE_TOKEN_MISSING', { authRequired: true });
            try {
                const json = await api.TokenRequest({
                    grant_type: 'refresh_token',
                    refresh_token: token.refreshToken,
                    client_id: clientId,
                    client_secret: clientSecret,
                });
                return await UseNewToken(json);
            } catch (err) {
                Log.Error(LogCode.YOUTUBE_TOKEN_REFRESH_FAILED, `유튜브 토큰 갱신 실패: ${Describe(err)}`);
                if (err.oauthError === 'invalid_grant') {
                    await ClearToken();
                    err.authRequired = true;
                }
                if (err.authRequired) StartAuthFlow();
                throw err;
            }
        })().finally(() => {
            refreshPromise = null;
        });
        return refreshPromise;
    }

    // 만료 5분 전이면 갱신한 뒤 돌려준다 (§3.3)
    async function GetAccessToken() {
        if (!token) throw codeError('YOUTUBE_TOKEN_MISSING', { authRequired: true });
        if (Date.now() >= token.expiresAt - REFRESH_BEFORE_MS) return Refresh();
        return token.accessToken;
    }

    // DB 삭제 실패는 코드만 남긴다.
    async function ClearToken() {
        token = null;
        ScheduleRefresh();
        try {
            await secretStore.remove(TOKEN_NAME);
        } catch (err) {
            Log.Error(LogCode.YOUTUBE_TOKEN_DELETE_FAILED, `유튜브 토큰 삭제 실패: ${err.code || err.name}`);
        }
    }

    // state와 PKCE code_verifier를 새로 만들고 인증 URL을 콘솔에 출력한다 (§3.1)
    function NewPending() {
        const verifier = crypto.randomBytes(32).toString('base64url');
        const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
        pending = { state: crypto.randomBytes(16).toString('hex'), verifier, expiresAt: Date.now() + stateTtlMs };
        const query = new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope: SCOPE,
            access_type: 'offline',
            prompt: 'consent',
            state: pending.state,
            code_challenge: challenge,
            code_challenge_method: 'S256',
        });
        // URL에는 비밀 값이 없어(verifier는 해시만) 콘솔에는 출력한다. 41로 가는 로그에는 state가 든 URL을 넣지 않는다 (명세 02 §6.13.4)
        Log.Warn(LogCode.YOUTUBE_AUTH_REQUIRED, '유튜브 연동 필요. 서버 PC 콘솔의 인증 URL을 여세요',
            `유튜브 연동 필요. 이 PC의 브라우저에서 여세요: ${AUTH_URL}?${query}`);
    }

    function OpenCallbackServer() {
        if (callbackServer) return;
        try {
            callbackServer = startCallbackServer({
                host: CALLBACK_HOST, port: callbackPort, path: CALLBACK_PATH, onCallback: HandleCallback, log: CALLBACK_LOG,
            });
        } catch (err) {
            Log.Error(LogCode.YOUTUBE_CALLBACK_FAILED, `유튜브 콜백 서버 시작 실패: ${err.code || err.name}`);
        }
    }

    function CloseCallbackServer() {
        if (!callbackServer) return;
        callbackServer.Close();
        callbackServer = null;
    }

    // 인증 대기, 콜백 서버, 인증 URL 출력 (§3.1). 유효한 state가 있으면 다시 출력하지 않는다.
    function StartAuthFlow() {
        SetState(YouTubeState.AUTH_REQUIRED);
        OpenCallbackServer();
        if (pending && Date.now() < pending.expiresAt) return;
        NewPending();
    }

    // state 비교는 timingSafeEqual로 한다. 길이가 다르면 불일치 (§3.2)
    function StateEquals(received, expected) {
        if (typeof received !== 'string') return false;
        const a = Buffer.from(received);
        const b = Buffer.from(expected);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    }

    // 콜백: state 검증 → code(+code_verifier) → 토큰 → 저장 (§3.2)
    async function HandleCallback({ code, state, error }) {
        if (!pending || !StateEquals(state, pending.state)) {
            Log.Warn(LogCode.YOUTUBE_CALLBACK_REJECTED, '유튜브 콜백 거부: YOUTUBE_STATE_MISMATCH');
            return false;
        }
        if (Date.now() >= pending.expiresAt) {
            Log.Warn(LogCode.YOUTUBE_CALLBACK_REJECTED, '유튜브 콜백 거부: YOUTUBE_STATE_EXPIRED');
            NewPending();
            return false;
        }
        const { verifier } = pending;
        pending = null;   // 한 번만 쓴다
        try {
            if (error || typeof code !== 'string' || code.length === 0) throw codeError('YOUTUBE_AUTH_DENIED');
            const json = await api.TokenRequest({
                grant_type: 'authorization_code',
                code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: redirectUri,
                code_verifier: verifier,
            });
            await UseNewToken(json);
        } catch (err) {
            Log.Error(LogCode.YOUTUBE_AUTH_FAILED, `유튜브 연동 실패: ${Describe(err)}`);
            NewPending();
            return false;
        }
        CloseCallbackServer();
        SetState(YouTubeState.CONNECTED);
        return true;
    }

    function HasToken() {
        return token !== null;
    }

    function Stop() {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        CloseCallbackServer();
    }

    // 진행 중인 갱신과 저장이 끝나면 resolve. 실패해도 resolve (명세 02 §2.6d)
    function WaitPending() {
        return Promise.allSettled([refreshPromise, savePromise].filter(Boolean));
    }

    return { LoadToken, GetAccessToken, Refresh, ClearToken, StartAuthFlow, HandleCallback, HasToken, Stop, WaitPending };
}

module.exports = { CreateAuth, YouTubeState, SetState, GetState, ToToken, RedirectUri };

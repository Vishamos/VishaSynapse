const { Log, LogCode } = require('../VishaSynapse/VSLog');

// 유튜브 방송 정보: 상태·시청자 수·제목 조회와 제목 적용 (명세 03 §4, §5)
// 41과 주고받는 broadcast.* 메시지는 치지직 결과와 합치는 ChzzkBroadcast가 만든다 (§1.5).
// 토큰·방송 ID·제목·시청자 수·응답 본문은 로그에 쓰지 않는다. 실패 코드만 쓴다 (§2.6, §6.3).
const BROADCASTS_PATH = '/youtube/v3/liveBroadcasts';
const VIDEOS_PATH = '/youtube/v3/videos';
const POLL_INTERVAL_MS = 30 * 1000;   // §4.3

const TITLE_MAX_LENGTH = 100;         // §5.8
const REQUEST_TIMEOUT_MS = 5000;      // §5.10 요청 하나의 제한 (YouTubeApi 기본과 같다)
const APPLY_TOTAL_MS = 8000;          // §5.10 제목 적용 전체(찾기+PUT) 제한
const TIMEOUT = 'timeout';

const UNAVAILABLE = 'youtube_unavailable';
const REQUEST_FAILED = 'request_failed';
const EMPTY_TITLE = 'empty_title';
const TITLE_TOO_LONG = 'title_too_long';

function codeError(code) {
    const err = new Error(code);
    err.code = code;
    return err;
}

function IsPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 에러 → 실패 코드 (§6.1). YouTubeApi가 timeout·http_<상태>·request_failed·youtube_unavailable을 err.code에 담는다
function FailureCode(err) {
    return typeof err.code === 'string' && /^(timeout|request_failed|youtube_unavailable|http_\d{3})$/.test(err.code)
        ? err.code : REQUEST_FAILED;
}

// liveBroadcasts 응답 → 지금 방송 { id, snippet } 또는 null(방송 없음) (§4.1)
function ParseActive(json) {
    if (!IsPlainObject(json) || !Array.isArray(json.items)) throw codeError(REQUEST_FAILED);
    const item = json.items[0];
    if (item === undefined) return null;
    if (!IsPlainObject(item) || typeof item.id !== 'string' || item.id === ''
        || !IsPlainObject(item.snippet) || typeof item.snippet.title !== 'string') {
        throw codeError(REQUEST_FAILED);
    }
    return { id: item.id, snippet: item.snippet };
}

// videos 응답 → 시청자 수(0 이상의 정수) 또는 undefined(바꿀 수 없음). 키가 없으면 0 (§4.2)
function ParseViewers(json) {
    if (!IsPlainObject(json) || !Array.isArray(json.items)) throw codeError(REQUEST_FAILED);
    const item = json.items[0];
    if (!IsPlainObject(item)) return undefined;
    const details = IsPlainObject(item.liveStreamingDetails) ? item.liveStreamingDetails : {};
    const value = details.concurrentViewers;
    if (value === undefined) return 0;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
    const viewers = Number(value);
    return Number.isSafeInteger(viewers) ? viewers : undefined;
}

function CreateYouTubeBroadcast({ intervalMs = POLL_INTERVAL_MS } = {}) {
    let client = null;         // YouTubeApi.CreateClient 결과. 유튜브 인증이 시작되면 진입점이 채운다
    let runId = 0;             // 41이 등록·해제될 때마다 바뀐다. 이전 실행의 늦은 결과를 무시하는 데 쓴다
    let timer = null;
    let status = { state: 'unknown' };
    let lastLoggedState = null;
    let failLogged = null;     // 같은 조회 실패가 이어지면 한 번만 (§6.3)
    let pending = null;        // 방송 전에 받은 제목. 메모리에만 둔다 (§5.5, §5.6)

    function SetClient(value) {
        client = value;
    }

    function Call(method, path, options) {
        if (!client) return Promise.reject(codeError(UNAVAILABLE));
        return client.Call(method, path, options);
    }

    // 지금 방송 찾기 (§4.1)
    async function FindActive(timeoutMs) {
        const query = { part: 'snippet', broadcastStatus: 'active', broadcastType: 'all', maxResults: '1' };
        return ParseActive(await Call('GET', BROADCASTS_PATH, { query, timeoutMs }));
    }

    // 방송 중인 방송의 제목을 바꾼다. 빠진 snippet 필드는 지워지므로 방금 읽은 값을 그대로 보낸다 (§5.4)
    function PutTitle(active, title, timeoutMs) {
        const snippet = { title };
        for (const key of ['description', 'scheduledStartTime', 'scheduledEndTime']) {
            if (active.snippet[key] !== undefined) snippet[key] = active.snippet[key];
        }
        return Call('PUT', BROADCASTS_PATH, { query: { part: 'snippet' }, body: { id: active.id, snippet }, timeoutMs });
    }

    async function FetchStatus(id) {
        let active = await FindActive();
        // 보관 제목이 있고 방송이 잡히면 적용한다. 실패하면 로그만 남기고 버린다 (§5.5, §5.7)
        if (active && pending !== null && id === runId) {
            const title = pending;
            pending = null;
            let applied = false;
            try {
                await PutTitle(active, title);
                applied = true;
            } catch (err) {
                Log.Warn(LogCode.YOUTUBE_LIVE_REQUEST_FAILED, `유튜브 보관 제목 적용 실패: ${FailureCode(err)}`);
            }
            if (applied) active = await FindActive();
        }
        if (!active) return { state: 'off' };
        const viewers = ParseViewers(await Call('GET', VIDEOS_PATH, { query: { part: 'liveStreamingDetails', id: active.id } }));
        const next = { state: 'live' };
        if (viewers !== undefined) next.viewers = viewers;
        next.title = active.snippet.title;
        return next;
    }

    // 한 번 조회해 상태를 바꾼다. 실패하면 unknown (§4.6)
    async function Poll() {
        const id = runId;
        let next = { state: 'unknown' };
        try {
            next = await FetchStatus(id);
            failLogged = null;
        } catch (err) {
            const code = FailureCode(err);
            if (failLogged !== code) {
                failLogged = code;
                Log.Warn(LogCode.YOUTUBE_LIVE_FAILED, `유튜브 방송 조회 실패: ${code}`);
            }
        }
        if (id !== runId) return;
        status = next;
        if (status.state !== lastLoggedState) {
            lastLoggedState = status.state;
            Log.Info(LogCode.YOUTUBE_LIVE_STATUS, `유튜브 방송 상태: ${status.state}`);
        }
    }

    // 41이 등록되면 시작한다. 바로 한 번 조회하고(반환 Promise), 이후 간격마다 조회 뒤 onUpdate를 부른다 (§1.2, §4.3)
    function Start(onUpdate) {
        Stop();
        const id = runId;
        status = { state: 'unknown' };
        timer = setInterval(async () => {
            await Poll();
            if (id === runId) onUpdate();
        }, intervalMs);
        timer.unref();
        return Poll();
    }

    // 41이 끊기면 조회를 멈추고 보관 제목을 버린다 (§1.2, §5.6)
    function Stop() {
        runId += 1;
        clearInterval(timer);
        timer = null;
        pending = null;
    }

    // broadcast.apply의 title 적용 → { result, code? } (§5.3∼§5.9). 요청마다 지금 방송을 새로 찾는다
    async function Apply(title) {
        const id = runId;
        // 해석: 새 적용 요청은 결과와 관계없이 이전 보관 제목을 대신한다
        pending = null;
        let code;
        if (title.trim() === '') {
            code = EMPTY_TITLE;              // 치지직과 같게 공백뿐인 제목도 빈 제목 (§5.9)
        } else if ([...title].length > TITLE_MAX_LENGTH) {
            code = TITLE_TOO_LONG;           // 코드 포인트로 센다 (§5.8)
        } else {
            // 찾기와 PUT을 합쳐 전체 8초 (§5.10). 요청별 제한은 남은 시간 이내로 줄이고,
            // 401 갱신·재시도가 끼어도 8초를 넘기지 않게 전체 타이머로도 끊는다
            const deadline = Date.now() + APPLY_TOTAL_MS;
            let expired = false;
            const RemainingMs = () => Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now());
            let timer = null;
            const deadlineHit = new Promise((resolve, reject) => {
                timer = setTimeout(() => {
                    expired = true;
                    reject(codeError(TIMEOUT));
                }, APPLY_TOTAL_MS);
            });
            const run = (async () => {
                const findMs = RemainingMs();
                const active = await FindActive(findMs);
                if (!active) {
                    // 그사이 41이 끊겼거나 시간이 지났으면 보관하지 않는다
                    if (id === runId && !expired) pending = title;
                    return { result: 'pending' };
                }
                const putMs = RemainingMs();
                if (putMs <= 0) throw codeError(TIMEOUT);
                await PutTitle(active, title, putMs);
                return { result: 'ok' };
            })();
            run.catch(() => {});                // 시간 초과로 버려진 뒤의 실패가 처리되지 않은 거부가 되지 않게
            try {
                return await Promise.race([run, deadlineHit]);
            } catch (err) {
                code = FailureCode(err);
            } finally {
                clearTimeout(timer);
            }
        }
        Log.Warn(LogCode.YOUTUBE_LIVE_REQUEST_FAILED, `유튜브 제목 적용 실패: ${code}`);
        return { result: 'failed', code };
    }

    // broadcast.status의 youtube 값 (§4.4)
    function GetStatus() {
        return { ...status };
    }

    return { SetClient, Start, Stop, Poll, GetStatus, Apply };
}

module.exports = { CreateYouTubeBroadcast, ParseActive, ParseViewers, FailureCode };

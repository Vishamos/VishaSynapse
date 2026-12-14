const { Log, LogCode } = require('../VishaSynapse/VSLog');

// 유튜브 방송 정보: 상태·시청자 수·제목 조회 (명세 03 §4)
// 41과 주고받는 broadcast.* 메시지는 치지직 결과와 합치는 ChzzkBroadcast가 만든다 (§1.5).
// 토큰·방송 ID·제목·시청자 수·응답 본문은 로그에 쓰지 않는다. 실패 코드만 쓴다 (§2.6, §6.3).
const BROADCASTS_PATH = '/youtube/v3/liveBroadcasts';
const VIDEOS_PATH = '/youtube/v3/videos';
const POLL_INTERVAL_MS = 30 * 1000;   // §4.3

const UNAVAILABLE = 'youtube_unavailable';
const REQUEST_FAILED = 'request_failed';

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

    function SetClient(value) {
        client = value;
    }

    function Call(method, path, options) {
        if (!client) return Promise.reject(codeError(UNAVAILABLE));
        return client.Call(method, path, options);
    }

    // 지금 방송 찾기 (§4.1)
    async function FindActive() {
        const query = { part: 'snippet', broadcastStatus: 'active', broadcastType: 'all', maxResults: '1' };
        return ParseActive(await Call('GET', BROADCASTS_PATH, { query }));
    }

    async function FetchStatus() {
        const active = await FindActive();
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
            next = await FetchStatus();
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

    function Stop() {
        runId += 1;
        clearInterval(timer);
        timer = null;
    }

    // broadcast.status의 youtube 값 (§4.4)
    function GetStatus() {
        return { ...status };
    }

    return { SetClient, Start, Stop, Poll, GetStatus };
}

module.exports = { CreateYouTubeBroadcast, ParseActive, ParseViewers, FailureCode };

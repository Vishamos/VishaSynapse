const ChzzkApi = require('./ChzzkApi');
const { FetchLiveStatus } = require('./ChzzkLiveStatus');
const { Signature, MessageType } = require('../VishaSynapse/VSServerCommand');
const { serverEvents } = require('../VishaSynapse/VSServerData');
const { SendEvent } = require('../VishaSynapse/VSHandler');
const { Log, LogCode } = require('../VishaSynapse/VSLog');

// 방송 정보: 상태·시청자 수·제목·카테고리 조회, 카테고리 검색, 제목·카테고리 적용 (명세 01 §5.6, 명세 02 §7.1.5)
// 토큰·채널 ID·제목·검색어·응답 본문은 로그에 쓰지 않는다. 실패 코드만 쓴다 (§5.6.25).
// 유튜브(YouTubeBroadcast) 결과도 여기서 합쳐 broadcast.*로 보낸다 (명세 03 §1.5).
const SETTING_PATH = '/open/v1/lives/setting';
const SEARCH_PATH = '/open/v1/categories/search';
const SEARCH_SIZE = 20;
const CATEGORY_TYPES = new Set(['GAME', 'SPORTS', 'ETC']);

const VIEWERS_INTERVAL_MS = 30 * 1000;        // §5.6.5
const SETTING_INTERVAL_MS = 5 * 60 * 1000;    // §5.6.6
const REQUEST_TIMEOUT_MS = 5 * 1000;          // §5.6.23

// 실패 코드 (§5.6.21)
const FailCode = Object.freeze({
    TIMEOUT: 'timeout',
    REQUEST_FAILED: 'request_failed',
    UNAVAILABLE: 'chzzk_unavailable',
    EMPTY_QUERY: 'empty_query',
    EMPTY_TITLE: 'empty_title',
    INVALID_REQUEST: 'invalid_request',
});

const UNAVAILABLE_ERROR = 'CHZZK_UNAVAILABLE';

function codeError(code) {
    const err = new Error(code);
    err.code = code;
    return err;
}

function IsPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 에러 → 41에게 줄 실패 코드. 치지직의 원래 메시지는 쓰지 않는다 (§5.6.21)
function FailureCode(err) {
    if (err.authRequired || err.code === UNAVAILABLE_ERROR || err.code === 'CHZZK_TOKEN_MISSING') return FailCode.UNAVAILABLE;
    if (err.code === 'CHZZK_TIMEOUT') return FailCode.TIMEOUT;
    if (Number.isInteger(err.status) && err.status !== 200) return `http_${err.status}`;
    return FailCode.REQUEST_FAILED;
}

// lives/setting 응답 → { title?, category? }. category: 객체 / null(없음) / 키 없음(모름).
// 카테고리 없음이 null인지 빈 필드인지 문서에 없어 둘 다 없음으로 본다
function ParseSetting(content) {
    if (!IsPlainObject(content)) throw codeError('CHZZK_UNEXPECTED_RESPONSE');
    const setting = {};
    if (typeof content.defaultLiveTitle === 'string') setting.title = content.defaultLiveTitle;
    const c = content.category;
    if (IsPlainObject(c) && typeof c.categoryId === 'string' && c.categoryId !== '') {
        setting.category = {
            type: typeof c.categoryType === 'string' ? c.categoryType : '',
            id: c.categoryId,
            name: typeof c.categoryValue === 'string' ? c.categoryValue : '',
        };
    } else {
        setting.category = null;
    }
    return setting;
}

// categories/search 응답 → items. data가 content 안에 중첩되는지 문서가 모호해 둘 다 받는다
function ParseCategories(content) {
    const list = Array.isArray(content) ? content : (IsPlainObject(content) ? content.data : undefined);
    if (!Array.isArray(list)) throw codeError('CHZZK_UNEXPECTED_RESPONSE');
    const items = [];
    for (const c of list) {
        if (!IsPlainObject(c) || typeof c.categoryId !== 'string' || c.categoryId === '') continue;
        items.push({
            type: typeof c.categoryType === 'string' ? c.categoryType : '',
            id: c.categoryId,
            name: typeof c.categoryValue === 'string' ? c.categoryValue : '',
        });
    }
    return items.slice(0, SEARCH_SIZE);
}

// broadcast.apply 요청 검사 → { body } 또는 { error } (§5.6.17, §5.6.18, §5.6.20)
function BuildApplyBody(data) {
    const body = {};
    if (data.title === undefined && data.category === undefined) return { error: FailCode.INVALID_REQUEST };
    if (data.title !== undefined && typeof data.title !== 'string') return { error: FailCode.INVALID_REQUEST };
    if (data.category === null) {
        body.categoryId = ''; // 카테고리 지우기
    } else if (data.category !== undefined) {
        const c = data.category;
        if (!IsPlainObject(c) || !CATEGORY_TYPES.has(c.type) || typeof c.id !== 'string' || c.id === '') {
            return { error: FailCode.INVALID_REQUEST };
        }
        body.categoryType = c.type;
        body.categoryId = c.id;
    }
    if (data.title !== undefined) {
        // 해석: 공백뿐인 제목도 빈 제목으로 본다
        if (data.title.trim() === '') return { error: FailCode.EMPTY_TITLE };
        body.defaultLiveTitle = data.title;
    }
    return { body };
}

function CreateBroadcast({
    channelId,
    api = ChzzkApi,
    fetchLive = FetchLiveStatus,
    send = SendEvent,
    viewersIntervalMs = VIEWERS_INTERVAL_MS,
    settingIntervalMs = SETTING_INTERVAL_MS,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
    youtube = null,            // YouTubeBroadcast. 유튜브 연동이 꺼져 있으면(ClientId 없음) null (명세 03 §4.5)
}) {
    let official = null;       // { auth, clientId, clientSecret }: 치지직 연동이 시작되면 채운다
    let runId = 0;             // 41이 등록·해제될 때마다 바뀐다. 이전 실행의 늦은 결과를 무시하는 데 쓴다
    let viewersTimer = null;
    let settingTimer = null;
    let live = { state: 'unknown' };
    let setting = {};
    let ready = false;         // 첫 조회가 끝났는가 (§5.6.10)
    let lastSent = null;
    let lastLoggedState = null;
    const failLogged = { viewers: null, setting: null }; // 같은 실패가 이어지면 한 번만 (§5.6.25)

    // 치지직 연동이 시작되면 진입점이 부른다. 없으면 공식 API 요청은 chzzk_unavailable이다
    function SetOfficial(value) {
        official = value;
    }

    function NoteOk(kind) {
        failLogged[kind] = null;
    }

    function NoteFail(kind, err) {
        const code = FailureCode(err);
        if (failLogged[kind] === code) return;
        failLogged[kind] = code;
        const what = kind === 'viewers' ? '시청자 수' : '방송 설정';
        Log.Warn(LogCode.CHZZK_LIVE_FAILED, `${what} 조회 실패: ${code}`);
    }

    // Access Token 요청. 401이면 기존 갱신(진행 중 Promise 공유)을 한 번 하고 다시 시도한다 (§5.6.23)
    async function UserRequest(method, path, body) {
        if (!official) throw codeError(UNAVAILABLE_ERROR);
        const { auth } = official;
        const call = (token) => api.request(method, path, { headers: api.userHeaders(token), body, timeoutMs: requestTimeoutMs });
        try {
            return await call(await auth.GetAccessToken());
        } catch (err) {
            if (err.status !== 401) throw err;
            return call(await auth.Refresh());
        }
    }

    async function ClientRequest(method, path) {
        if (!official) throw codeError(UNAVAILABLE_ERROR);
        const headers = api.clientHeaders(official.clientId, official.clientSecret);
        return api.request(method, path, { headers, timeoutMs: requestTimeoutMs });
    }

    function BuildStatus() {
        const chzzk = { state: live.state };
        if (live.state === 'live') chzzk.viewers = live.viewers;
        if (setting.title !== undefined) chzzk.title = setting.title;
        if (setting.category !== undefined) chzzk.category = setting.category;
        if (!youtube) return { chzzk };
        return { chzzk, youtube: youtube.GetStatus() };
    }

    // 값이 바뀌었을 때만 전체 값을 보낸다 (§5.6.10)
    function Publish() {
        const data = BuildStatus();
        if (live.state !== lastLoggedState) {
            lastLoggedState = live.state;
            Log.Info(LogCode.CHZZK_LIVE_STATUS, `방송 상태: ${live.state}`);
        }
        const text = JSON.stringify(data);
        if (text === lastSent) return;
        lastSent = text;
        send(Signature.CONTROLLER, Signature.SERVER, MessageType.BROADCAST_STATUS, data);
    }

    async function PollViewers(id) {
        let next = { state: 'unknown' };
        if (channelId) {
            try {
                next = await fetchLive(channelId, requestTimeoutMs);
                NoteOk('viewers');
            } catch (err) {
                NoteFail('viewers', err);
            }
        }
        if (id === runId) live = next;
    }

    async function PollSetting(id) {
        let next = {};
        try {
            next = ParseSetting(await UserRequest('GET', SETTING_PATH));
            NoteOk('setting');
        } catch (err) {
            NoteFail('setting', err); // 조회에 실패하면 그 키를 뺀다 (§5.6.9)
        }
        if (id === runId) setting = next;
    }

    async function Tick(poll, id) {
        try {
            await poll(id);
            if (id === runId && ready) Publish();
        } catch (err) {
            LogUnexpected('주기 조회', err);
        }
    }

    // 41이 등록되면 시작한다. 지난 접속 때의 값은 버리고, 첫 조회가 끝나면 한 번 보낸다 (§5.6.4, §5.6.10)
    function Start() {
        Stop();
        runId += 1;
        const id = runId;
        live = { state: 'unknown' };
        setting = {};
        ready = false;
        lastSent = null;
        viewersTimer = setInterval(() => Tick(PollViewers, id), viewersIntervalMs);
        settingTimer = setInterval(() => Tick(PollSetting, id), settingIntervalMs);
        viewersTimer.unref();
        settingTimer.unref();
        const firstPolls = [PollViewers(id), PollSetting(id)];
        // 치지직·유튜브 첫 조회가 모두 끝난 뒤 한 번 보낸다 (명세 03 §4.7)
        if (youtube) firstPolls.push(youtube.Start(() => {
            if (id === runId && ready) Publish();
        }));
        Promise.all(firstPolls).then(() => {
            if (id !== runId) return;
            ready = true;
            Publish();
        }).catch((err) => {
            LogUnexpected('첫 조회 후 전송', err);
        });
    }

    // 전송·후처리에서 예상 못 한 예외가 나도 unhandled rejection으로 프로세스가 죽지 않게 코드만 남긴다
    function LogUnexpected(what, err) {
        Log.Warn(LogCode.CHZZK_LIVE_FAILED, `${what} 오류: ${err.code || err.name}`);
    }

    function Stop() {
        runId += 1;
        clearInterval(viewersTimer);
        clearInterval(settingTimer);
        viewersTimer = null;
        settingTimer = null;
        ready = false;
        if (youtube) youtube.Stop();
    }

    function Reply(type, data) {
        send(Signature.CONTROLLER, Signature.SERVER, type, data);
    }

    // 카테고리 검색 (§5.6.14∼5.6.16). data.requestId는 핸들러가 이미 검사했다
    async function Search(data) {
        const query = typeof data.query === 'string' ? data.query.trim() : '';
        let items = [];
        let error = null;
        if (query === '') {
            error = FailCode.EMPTY_QUERY;
        } else {
            try {
                const path = `${SEARCH_PATH}?query=${encodeURIComponent(query)}&size=${SEARCH_SIZE}`;
                items = ParseCategories(await ClientRequest('GET', path));
            } catch (err) {
                error = FailureCode(err);
            }
        }
        if (error) {
            Log.Warn(LogCode.CHZZK_LIVE_REQUEST_FAILED, `카테고리 검색 실패: ${error}`);
            Reply(MessageType.BROADCAST_CATEGORY_RESULT, { requestId: data.requestId, items: [], error });
            return;
        }
        Reply(MessageType.BROADCAST_CATEGORY_RESULT, { requestId: data.requestId, items });
    }

    // 제목·카테고리 적용 (§5.6.17∼5.6.20)
    async function ApplyChzzk(built) {
        let error = built.error || null;
        if (!error) {
            try {
                await UserRequest('PATCH', SETTING_PATH, built.body);
            } catch (err) {
                error = FailureCode(err);
            }
        }
        if (error) {
            Log.Warn(LogCode.CHZZK_LIVE_REQUEST_FAILED, `방송 설정 적용 실패: ${error}`);
            return { result: 'failed', code: error };
        }
        return { result: 'ok' };
    }

    // 유튜브에는 title만 적용한다. title이 없거나 연동이 꺼져 있으면 답에서 youtube 키를 뺀다 (명세 03 §5.1, §5.2)
    async function ApplyYouTube(built, data) {
        if (!youtube || data.title === undefined) return undefined;
        // 해석: 요청 형식이 틀리면(invalid_request) 유튜브도 바꾸지 않는다
        if (built.error === FailCode.INVALID_REQUEST) return { result: 'failed', code: FailCode.INVALID_REQUEST };
        return youtube.Apply(data.title);
    }

    // 치지직과 유튜브를 동시에 적용하고 둘 다 끝나면 한 번에 답한다 (명세 03 §5.10)
    async function Apply(data) {
        const id = runId;
        const built = BuildApplyBody(data);
        const [chzzk, yt] = await Promise.all([ApplyChzzk(built), ApplyYouTube(built, data)]);
        const result = { requestId: data.requestId, chzzk };
        if (yt) result.youtube = yt;
        Reply(MessageType.BROADCAST_APPLY_RESULT, result);
        // 성공 뒤 다시 읽고 바뀌었으면 broadcast.status를 보낸다 (§5.6.19, 명세 03 §5.4)
        const refresh = [];
        if (chzzk.result === 'ok') refresh.push(PollSetting(id));
        if (yt && yt.result === 'ok') refresh.push(youtube.Poll());
        if (refresh.length === 0) return;
        await Promise.all(refresh);
        if (id === runId && ready) Publish();
    }

    // VSHandler가 41의 요청을 검사한 뒤 'broadcastRequest'로 넘긴다
    function OnRequest(type, data) {
        if (type === MessageType.BROADCAST_CATEGORY_SEARCH) return Search(data).catch((err) => LogUnexpected('카테고리 검색 응답', err));
        if (type === MessageType.BROADCAST_APPLY) return Apply(data).catch((err) => LogUnexpected('방송 설정 적용 응답', err));
        return undefined;
    }

    // 진입점에서 중계 서버 시작 전에 한 번 호출한다
    function Init() {
        serverEvents.on('controllerListed', Start);
        serverEvents.on('controllerLost', Stop);
        serverEvents.on('broadcastRequest', OnRequest);
    }

    function Dispose() {
        Stop();
        serverEvents.off('controllerListed', Start);
        serverEvents.off('controllerLost', Stop);
        serverEvents.off('broadcastRequest', OnRequest);
    }

    return { Init, Dispose, Start, Stop, SetOfficial, OnRequest };
}

module.exports = { CreateBroadcast, FailureCode, ParseSetting, ParseCategories, BuildApplyBody };

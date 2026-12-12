'use strict';
// 명세 01 §5.6 방송 정보(broadcast.*): 상태 조회·전송, 카테고리 검색, 제목·카테고리 적용, 실패 코드, 로그.
// 치지직 API·비공식 live-status는 가짜 함수로 대체한다(실제 외부 통신 없음). 토큰·Client 값은 더미다.
// 주기(30초·5분)는 mock.timers로 앞당긴다(실제로 기다리지 않음).
const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const { CreateBroadcast } = require('../Chzzk/ChzzkBroadcast');

const DUMMY_CHANNEL = 'dummychannel';
const DUMMY_TOKEN = 'dummy-access';
const DUMMY_NEW_TOKEN = 'dummy-refreshed';
const DUMMY_CLIENT_ID = 'dummy-client-id';
const DUMMY_CLIENT_SECRET = 'dummy-client-secret';
const SETTING_PATH = '/open/v1/lives/setting';

const flush = () => new Promise((resolve) => setImmediate(resolve));
async function settle() {
    for (let i = 0; i < 10; i += 1) await flush();
}

function httpError(status) {
    const err = new Error('CHZZK_API_ERROR');
    err.code = 'CHZZK_API_ERROR';
    err.status = status;
    return err;
}
function codeError(code, extra = {}) {
    const err = new Error(code);
    err.code = code;
    return Object.assign(err, extra);
}

const SETTING = {
    defaultLiveTitle: '더미 제목',
    category: { categoryType: 'GAME', categoryId: 'dummy_game', categoryValue: '더미 게임', posterImageUrl: 'x' },
};

// 가짜 치지직 API. handler(method, path, opts)로 응답을 정한다
function fakeApi(handler) {
    const calls = [];
    return {
        calls,
        request: async (method, path, opts) => {
            calls.push({ method, path, opts });
            return handler(method, path, opts);
        },
        userHeaders: (token) => ({ Authorization: `Bearer ${token}` }),
        clientHeaders: (id, secret) => ({ 'Client-Id': id, 'Client-Secret': secret }),
    };
}

function fakeAuth({ get, refresh } = {}) {
    const auth = { getCalls: 0, refreshCalls: 0 };
    auth.GetAccessToken = async () => {
        auth.getCalls += 1;
        return get ? get() : DUMMY_TOKEN;
    };
    auth.Refresh = async () => {
        auth.refreshCalls += 1;
        return refresh ? refresh() : DUMMY_NEW_TOKEN;
    };
    return auth;
}

function setup({ channelId = DUMMY_CHANNEL, live, api, official = true, auth } = {}) {
    const sent = [];
    const liveCalls = [];
    const fetchLive = async (id, timeoutMs) => {
        liveCalls.push({ id, timeoutMs });
        return live ? live() : { state: 'off' };
    };
    const theApi = api || fakeApi(() => SETTING);
    const theAuth = auth || fakeAuth();
    const b = CreateBroadcast({
        channelId,
        api: theApi,
        fetchLive,
        send: (to, from, type, data) => sent.push({ to, from, type, data }),
    });
    if (official) b.SetOfficial({ auth: theAuth, clientId: DUMMY_CLIENT_ID, clientSecret: DUMMY_CLIENT_SECRET });
    created.push(b);
    return { b, sent, liveCalls, api: theApi, auth: theAuth };
}

const statuses = (sent) => sent.filter((m) => m.type === 'broadcast.status');
const byType = (sent, type) => sent.filter((m) => m.type === type);

let created = [];
let logs = [];
beforeEach(() => {
    created = [];
    logs = [];
    for (const name of ['log', 'warn', 'error']) {
        mock.method(console, name, (text) => logs.push(String(text)));
    }
});
afterEach(() => {
    for (const b of created) b.Stop();
    mock.restoreAll();
    mock.timers.reset();
});

// ---- broadcast.status ----

test('§5.6.7·§5.6.8·§5.6.10: 41 등록 뒤 첫 조회가 끝나면 to 41·from 0으로 전체 값을 한 번 보낸다(live면 viewers 포함)', async () => {
    const { b, sent, liveCalls } = setup({ live: () => ({ state: 'live', viewers: 128 }) });
    b.Start();
    await settle();
    const s = statuses(sent);
    assert.equal(s.length, 1);
    assert.equal(s[0].to, 41);
    assert.equal(s[0].from, 0);
    assert.deepEqual(s[0].data, {
        chzzk: { state: 'live', viewers: 128, title: '더미 제목', category: { type: 'GAME', id: 'dummy_game', name: '더미 게임' } },
    });
    assert.equal(liveCalls[0].id, DUMMY_CHANNEL);
    assert.equal('youtube' in s[0].data, false, '2단계 전에는 youtube 키가 없다');
});

test('§5.6.8: off면 viewers 키가 없다', async () => {
    const { b, sent } = setup({ live: () => ({ state: 'off' }) });
    b.Start();
    await settle();
    const data = statuses(sent)[0].data.chzzk;
    assert.equal(data.state, 'off');
    assert.equal('viewers' in data, false);
});

test('§5.6.8·§5.6.11: 시청자 수 조회 실패면 state unknown, viewers 없음', async () => {
    const { b, sent } = setup({ live: () => { throw codeError('CHZZK_TIMEOUT'); } });
    b.Start();
    await settle();
    const data = statuses(sent)[0].data.chzzk;
    assert.equal(data.state, 'unknown');
    assert.equal('viewers' in data, false);
});

test('§5.6.3: ChannelId가 비어 있으면 시청자 수를 조회하지 않고 state unknown', async () => {
    const { b, sent, liveCalls } = setup({ channelId: '' });
    b.Start();
    await settle();
    assert.equal(liveCalls.length, 0);
    assert.equal(statuses(sent)[0].data.chzzk.state, 'unknown');
});

test('§5.6.6·§5.6.23: 제목·카테고리는 GET lives/setting을 Bearer 토큰으로 부르고 타임아웃은 5초', async () => {
    const { b, api, liveCalls } = setup();
    b.Start();
    await settle();
    const call = api.calls.find((c) => c.path === SETTING_PATH);
    assert.ok(call);
    assert.equal(call.method, 'GET');
    assert.equal(call.opts.headers.Authorization, `Bearer ${DUMMY_TOKEN}`);
    assert.equal(call.opts.timeoutMs, 5000);
    assert.equal(liveCalls[0].timeoutMs, 5000);
});

test('§5.6.9: 카테고리가 없으면 category null', async () => {
    const api = fakeApi(() => ({ defaultLiveTitle: '더미 제목', category: null }));
    const { b, sent } = setup({ api });
    b.Start();
    await settle();
    const data = statuses(sent)[0].data.chzzk;
    assert.equal(data.title, '더미 제목');
    assert.equal(data.category, null);
});

test('§5.6.9: 방송 설정 조회 실패(403)면 title·category 키를 뺀다', async () => {
    const api = fakeApi(() => { throw httpError(403); });
    const { b, sent } = setup({ api, live: () => ({ state: 'off' }) });
    b.Start();
    await settle();
    const data = statuses(sent)[0].data.chzzk;
    assert.deepEqual(data, { state: 'off' });
});

test('§5.6.9: 치지직 연동이 없으면(SetOfficial 전) title·category 키 없이 보낸다', async () => {
    const { b, sent } = setup({ official: false, live: () => ({ state: 'off' }) });
    b.Start();
    await settle();
    assert.deepEqual(statuses(sent)[0].data, { chzzk: { state: 'off' } });
});

test('§5.6.5·§5.6.10: 30초마다 시청자 수를 다시 조회하고, 값이 같으면 보내지 않고 바뀌면 전체 값을 보낸다', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let viewers = 10;
    const { b, sent, liveCalls } = setup({ live: () => ({ state: 'live', viewers }) });
    b.Start();
    await settle();
    assert.equal(statuses(sent).length, 1);
    assert.equal(liveCalls.length, 1);

    mock.timers.tick(29999);
    await settle();
    assert.equal(liveCalls.length, 1, '30초 전에는 다시 조회하지 않는다');
    mock.timers.tick(1);
    await settle();
    assert.equal(liveCalls.length, 2);
    assert.equal(statuses(sent).length, 1, '같은 값이면 보내지 않는다');

    viewers = 11;
    mock.timers.tick(30000);
    await settle();
    const s = statuses(sent);
    assert.equal(s.length, 2);
    assert.equal(s[1].data.chzzk.viewers, 11);
    assert.equal(s[1].data.chzzk.title, '더미 제목', '바뀌지 않은 값도 함께 보낸다(전체 값)');
});

test('§5.6.6: 41이 등록되어 있는 동안 5분마다 lives/setting을 다시 읽는다', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let title = '더미 제목';
    const api = fakeApi(() => ({ defaultLiveTitle: title, category: null }));
    const { b, sent } = setup({ api });
    b.Start();
    await settle();
    const count = () => api.calls.filter((c) => c.path === SETTING_PATH).length;
    assert.equal(count(), 1);
    title = '바뀐 더미 제목';
    mock.timers.tick(5 * 60 * 1000 - 1);
    await settle();
    assert.equal(count(), 1);
    mock.timers.tick(1);
    await settle();
    assert.equal(count(), 2);
    const s = statuses(sent);
    assert.equal(s[s.length - 1].data.chzzk.title, '바뀐 더미 제목');
});

test('§5.6.4: 41이 끊기면(Stop) 조회를 멈춘다', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const { b, liveCalls, api } = setup();
    b.Start();
    await settle();
    b.Stop();
    const settingCalls = api.calls.length;
    mock.timers.tick(10 * 60 * 1000);
    await settle();
    assert.equal(liveCalls.length, 1);
    assert.equal(api.calls.length, settingCalls);
});

test('§5.6.10: 다시 등록되면 지난 접속의 값은 보내지 않고 새 조회가 끝난 뒤 한 번 보낸다(같은 값이어도)', async () => {
    let gate = null;
    let viewers = 5;
    const { b, sent } = setup({
        live: () => (gate ? gate.then(() => ({ state: 'live', viewers })) : { state: 'live', viewers }),
    });
    b.Start();
    await settle();
    assert.equal(statuses(sent).length, 1);
    b.Stop();

    let open;
    gate = new Promise((resolve) => { open = resolve; });
    b.Start();
    await settle();
    assert.equal(statuses(sent).length, 1, '새 조회가 끝나기 전에는 보내지 않는다');
    open();
    await settle();
    const s = statuses(sent);
    assert.equal(s.length, 2, '재등록 뒤 같은 값이어도 한 번 보낸다');
    assert.equal(s[1].data.chzzk.viewers, 5);
});

test('§5.6.4: 끊긴 뒤 늦게 끝난 이전 조회 결과는 보내지 않는다', async () => {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const { b, sent } = setup({ live: () => gate.then(() => ({ state: 'live', viewers: 1 })) });
    b.Start();
    await settle();
    b.Stop();
    open();
    await settle();
    assert.equal(statuses(sent).length, 0);
});

// ---- broadcast.category.search ----

test('§5.6.14·§5.6.15: 검색은 Client 인증으로 categories/search(query, size 20, 5초)를 부르고 type·id·name만 돌려준다', async () => {
    const api = fakeApi((method, path) => {
        if (path.startsWith('/open/v1/categories/search')) {
            return { data: [{ categoryType: 'GAME', categoryId: 'dummy_a', categoryValue: '더미 A', posterImageUrl: 'p' }] };
        }
        return SETTING;
    });
    const { b, sent } = setup({ api });
    await b.OnRequest('broadcast.category.search', { requestId: 'r1', query: '  dummy q  ' });
    const call = api.calls.find((c) => c.path.startsWith('/open/v1/categories/search'));
    assert.equal(call.method, 'GET');
    const url = new URL(call.path, 'https://example.invalid');
    assert.equal(url.searchParams.get('query'), 'dummy q', '앞뒤 공백을 뺀다');
    assert.equal(url.searchParams.get('size'), '20');
    assert.equal(call.opts.headers['Client-Id'], DUMMY_CLIENT_ID);
    assert.equal(call.opts.headers['Client-Secret'], DUMMY_CLIENT_SECRET);
    assert.equal(call.opts.headers.Authorization, undefined);
    assert.equal(call.opts.timeoutMs, 5000);
    const r = byType(sent, 'broadcast.category.result');
    assert.equal(r.length, 1);
    assert.equal(r[0].to, 41);
    assert.equal(r[0].from, 0);
    assert.deepEqual(r[0].data, { requestId: 'r1', items: [{ type: 'GAME', id: 'dummy_a', name: '더미 A' }] });
});

test('protocol §5g: 검색 결과는 최대 20개다', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ categoryType: 'ETC', categoryId: `d${i}`, categoryValue: `n${i}` }));
    const api = fakeApi(() => ({ data: many }));
    const { b, sent } = setup({ api });
    await b.OnRequest('broadcast.category.search', { requestId: 'r1', query: 'q' });
    assert.equal(byType(sent, 'broadcast.category.result')[0].data.items.length, 20);
});

test('§5.6.16: 공백뿐인 query는 호출하지 않고 items [] + empty_query', async () => {
    const { b, sent, api } = setup();
    for (const query of ['', '   ']) {
        await b.OnRequest('broadcast.category.search', { requestId: 'r1', query });
    }
    assert.equal(api.calls.length, 0);
    for (const r of byType(sent, 'broadcast.category.result')) {
        assert.deepEqual(r.data, { requestId: 'r1', items: [], error: 'empty_query' });
    }
});

test('§5.6.16·§5.6.21: 검색 실패 코드(timeout, http_<상태>, request_failed, chzzk_unavailable)', async () => {
    const cases = [
        [() => { throw codeError('CHZZK_TIMEOUT'); }, 'timeout'],
        [() => { throw httpError(500); }, 'http_500'],
        [() => { throw httpError(403); }, 'http_403'],
        [() => { throw codeError('CHZZK_REQUEST_FAILED', { cause: 'ECONNRESET' }); }, 'request_failed'],
    ];
    for (const [handler, code] of cases) {
        const { b, sent } = setup({ api: fakeApi(handler) });
        await b.OnRequest('broadcast.category.search', { requestId: 'rx', query: 'q' });
        assert.deepEqual(byType(sent, 'broadcast.category.result')[0].data, { requestId: 'rx', items: [], error: code });
    }
    const { b, sent } = setup({ official: false });
    await b.OnRequest('broadcast.category.search', { requestId: 'ry', query: 'q' });
    assert.deepEqual(byType(sent, 'broadcast.category.result')[0].data, { requestId: 'ry', items: [], error: 'chzzk_unavailable' });
});

// ---- broadcast.apply ----

function patchCalls(api) {
    return api.calls.filter((c) => c.method === 'PATCH');
}

test('§5.6.17: 제목만 보내면 PATCH lives/setting 본문은 defaultLiveTitle만(Bearer, 5초)', async () => {
    const { b, sent, api } = setup();
    await b.OnRequest('broadcast.apply', { requestId: 'r2', title: '새 더미 제목' });
    const p = patchCalls(api);
    assert.equal(p.length, 1);
    assert.equal(p[0].path, SETTING_PATH);
    assert.deepEqual(p[0].opts.body, { defaultLiveTitle: '새 더미 제목' });
    assert.equal(p[0].opts.headers.Authorization, `Bearer ${DUMMY_TOKEN}`);
    assert.equal(p[0].opts.timeoutMs, 5000);
    const r = byType(sent, 'broadcast.apply.result');
    assert.equal(r[0].to, 41);
    assert.equal(r[0].from, 0);
    assert.deepEqual(r[0].data, { requestId: 'r2', chzzk: { result: 'ok' } });
});

test('§5.6.17: category 객체는 categoryType·categoryId로, 제목 없이 보내면 제목은 본문에 넣지 않는다', async () => {
    const { b, api } = setup();
    await b.OnRequest('broadcast.apply', { requestId: 'r2', category: { type: 'SPORTS', id: 'dummy_s' } });
    assert.deepEqual(patchCalls(api)[0].opts.body, { categoryType: 'SPORTS', categoryId: 'dummy_s' });
});

test('§5.6.17: category null은 categoryId ""(지우기)', async () => {
    const { b, api } = setup();
    await b.OnRequest('broadcast.apply', { requestId: 'r2', category: null });
    assert.deepEqual(patchCalls(api)[0].opts.body, { categoryId: '' });
});

test('§5.6.17: 제목과 카테고리를 함께 보내면 한 번의 PATCH로 바꾼다', async () => {
    const { b, api } = setup();
    await b.OnRequest('broadcast.apply', { requestId: 'r2', title: 't', category: { type: 'ETC', id: 'dummy_e' } });
    const p = patchCalls(api);
    assert.equal(p.length, 1);
    assert.deepEqual(p[0].opts.body, { defaultLiveTitle: 't', categoryType: 'ETC', categoryId: 'dummy_e' });
});

test('§5.6.20: title·category가 둘 다 없거나 형식이 다르면 호출하지 않고 invalid_request', async () => {
    const bad = [
        {},
        { title: 123 },
        { category: { type: 'MUSIC', id: 'x' } },
        { category: { type: 'GAME' } },
        { category: { type: 'GAME', id: '' } },
        { category: 'GAME' },
        { category: [] },
    ];
    for (const extra of bad) {
        const { b, sent, api } = setup();
        await b.OnRequest('broadcast.apply', { requestId: 'r3', ...extra });
        assert.equal(patchCalls(api).length, 0, JSON.stringify(extra));
        assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
            { requestId: 'r3', chzzk: { result: 'failed', code: 'invalid_request' } }, JSON.stringify(extra));
    }
});

test('§5.6.18: title이 빈 문자열이면 아무것도 바꾸지 않고 empty_title(카테고리가 함께 와도)', async () => {
    for (const extra of [{ title: '' }, { title: '', category: { type: 'GAME', id: 'dummy_g' } }]) {
        const { b, sent, api } = setup();
        await b.OnRequest('broadcast.apply', { requestId: 'r4', ...extra });
        assert.equal(patchCalls(api).length, 0);
        assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
            { requestId: 'r4', chzzk: { result: 'failed', code: 'empty_title' } });
    }
});

test('§5.6.18: 연동이 꺼져 있거나 토큰이 없으면 chzzk_unavailable', async () => {
    {
        const { b, sent } = setup({ official: false });
        await b.OnRequest('broadcast.apply', { requestId: 'r5', title: 't' });
        assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
            { requestId: 'r5', chzzk: { result: 'failed', code: 'chzzk_unavailable' } });
    }
    {
        const auth = fakeAuth({ get: () => { throw codeError('CHZZK_TOKEN_MISSING', { authRequired: true }); } });
        const { b, sent, api } = setup({ auth });
        await b.OnRequest('broadcast.apply', { requestId: 'r6', title: 't' });
        assert.equal(patchCalls(api).length, 0);
        assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
            { requestId: 'r6', chzzk: { result: 'failed', code: 'chzzk_unavailable' } });
    }
});

test('§5.6.21: 적용 실패 코드(timeout, http_403, request_failed). 치지직 원래 메시지는 넣지 않는다', async () => {
    const cases = [
        [codeError('CHZZK_TIMEOUT'), 'timeout'],
        [Object.assign(httpError(403), { apiMessage: 'FORBIDDEN_DUMMY' }), 'http_403'],
        [codeError('CHZZK_REQUEST_FAILED'), 'request_failed'],
    ];
    for (const [err, code] of cases) {
        const api = fakeApi((method) => {
            if (method === 'PATCH') throw err;
            return SETTING;
        });
        const { b, sent } = setup({ api });
        await b.OnRequest('broadcast.apply', { requestId: 'r7', title: 't' });
        assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
            { requestId: 'r7', chzzk: { result: 'failed', code } });
    }
});

test('§5.6.23: 401이면 토큰 갱신을 한 번 하고 새 토큰으로 다시 시도한다', async () => {
    let n = 0;
    const api = fakeApi((method) => {
        if (method === 'PATCH') {
            n += 1;
            if (n === 1) throw httpError(401);
        }
        return SETTING;
    });
    const { b, sent, auth } = setup({ api });
    await b.OnRequest('broadcast.apply', { requestId: 'r8', title: 't' });
    const p = patchCalls(api);
    assert.equal(p.length, 2);
    assert.equal(auth.refreshCalls, 1);
    assert.equal(p[1].opts.headers.Authorization, `Bearer ${DUMMY_NEW_TOKEN}`);
    assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data, { requestId: 'r8', chzzk: { result: 'ok' } });
});

test('§5.6.23: 재시도도 401이면 더 갱신하지 않고 http_401', async () => {
    const api = fakeApi((method) => {
        if (method === 'PATCH') throw httpError(401);
        return SETTING;
    });
    const { b, sent, auth } = setup({ api });
    await b.OnRequest('broadcast.apply', { requestId: 'r9', title: 't' });
    assert.equal(patchCalls(api).length, 2);
    assert.equal(auth.refreshCalls, 1);
    assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
        { requestId: 'r9', chzzk: { result: 'failed', code: 'http_401' } });
});

test('§5.6.23·§5.6.18: 401 뒤 갱신이 재인증 필요로 실패하면 chzzk_unavailable', async () => {
    const api = fakeApi((method) => {
        if (method === 'PATCH') throw httpError(401);
        return SETTING;
    });
    const auth = fakeAuth({ refresh: () => { throw Object.assign(httpError(400), { authRequired: true }); } });
    const { b, sent } = setup({ api, auth });
    await b.OnRequest('broadcast.apply', { requestId: 'r10', title: 't' });
    assert.deepEqual(byType(sent, 'broadcast.apply.result')[0].data,
        { requestId: 'r10', chzzk: { result: 'failed', code: 'chzzk_unavailable' } });
});

test('§5.6.19: 적용 성공 뒤 lives/setting을 다시 읽고, 바뀌었으면 apply.result 다음에 broadcast.status를 보낸다', async () => {
    let title = '이전 더미 제목';
    const api = fakeApi((method, path, opts) => {
        if (method === 'PATCH') {
            title = opts.body.defaultLiveTitle;
            return null;
        }
        return { defaultLiveTitle: title, category: null };
    });
    const { b, sent } = setup({ api, live: () => ({ state: 'off' }) });
    b.Start();
    await settle();
    assert.equal(statuses(sent).length, 1);
    const before = sent.length;
    await b.OnRequest('broadcast.apply', { requestId: 'r11', title: '새 더미 제목' });
    await settle();
    const after = sent.slice(before);
    assert.deepEqual(after.map((m) => m.type), ['broadcast.apply.result', 'broadcast.status']);
    assert.equal(after[1].data.chzzk.title, '새 더미 제목');
    const gets = api.calls.filter((c) => c.method === 'GET' && c.path === SETTING_PATH);
    assert.equal(gets.length, 2, '성공 뒤 한 번 더 읽는다');
});

test('§5.6.19: 다시 읽은 값이 같으면 broadcast.status를 보내지 않는다', async () => {
    const api = fakeApi((method) => (method === 'PATCH' ? null : SETTING));
    const { b, sent } = setup({ api });
    b.Start();
    await settle();
    await b.OnRequest('broadcast.apply', { requestId: 'r12', title: SETTING.defaultLiveTitle });
    await settle();
    assert.equal(statuses(sent).length, 1);
});

// ---- 로그 (§5.6.25) ----

test('§5.6.25: 같은 조회 실패가 이어지면 로그는 한 번만, 숫자·채널 ID는 쓰지 않는다', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const { b } = setup({ live: () => { throw codeError('CHZZK_TIMEOUT'); } });
    b.Start();
    await settle();
    mock.timers.tick(30000);
    await settle();
    mock.timers.tick(30000);
    await settle();
    const failLines = logs.filter((l) => l.includes('시청자 수'));
    assert.equal(failLines.length, 1, failLines.join('\n'));
    assert.ok(failLines[0].includes('timeout'));
    assert.equal(logs.some((l) => l.includes(DUMMY_CHANNEL)), false);
});

test('§5.6.25: state가 바뀔 때 한 줄, 시청자 수 숫자는 쓰지 않는다', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let viewers = 4321;
    const { b } = setup({ live: () => ({ state: 'live', viewers }) });
    b.Start();
    await settle();
    viewers = 4322;
    mock.timers.tick(30000);
    await settle();
    const stateLines = logs.filter((l) => l.includes('live'));
    assert.equal(stateLines.length, 1);
    assert.equal(logs.some((l) => l.includes('4321') || l.includes('4322')), false);
});

test('§5.6.25: 검색·적용 실패는 매번 한 줄, 검색어·제목·토큰·Client 값·원래 메시지는 쓰지 않는다', async () => {
    const api = fakeApi(() => { throw Object.assign(httpError(500), { apiMessage: 'DUMMY_API_MSG' }); });
    const { b } = setup({ api });
    await b.OnRequest('broadcast.category.search', { requestId: 'r1', query: 'secretquerytext' });
    await b.OnRequest('broadcast.category.search', { requestId: 'r2', query: 'secretquerytext' });
    await b.OnRequest('broadcast.apply', { requestId: 'r3', title: 'secrettitletext' });
    await b.OnRequest('broadcast.apply', { requestId: 'r4', title: 'secrettitletext' });
    const failLines = logs.filter((l) => l.includes('http_500'));
    assert.equal(failLines.length, 4);
    for (const forbidden of ['secretquerytext', 'secrettitletext', DUMMY_TOKEN, DUMMY_NEW_TOKEN, DUMMY_CLIENT_ID, DUMMY_CLIENT_SECRET, 'DUMMY_API_MSG']) {
        assert.equal(logs.some((l) => l.includes(forbidden)), false, forbidden);
    }
});

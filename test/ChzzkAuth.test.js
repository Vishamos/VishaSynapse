'use strict';
// 명세 01 §5.2·§5.3, 명세 02 §6.13.4·§7.1.3b·§7.1.3c, §2.6d ②: 치지직 OAuth (가짜 API·저장소·콜백 서버, 외부 통신 없음)
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-chzzk-auth-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { CreateAuth, ToToken } = require('../Chzzk/ChzzkAuth');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const CLIENT_ID = 'dummy-client-id';
const CLIENT_SECRET = 'dummy-client-secret';
const REDIRECT_URI = 'http://localhost:4100/chzzk/callback';

// 41 로그 관찰
let watcher;
function addWatcher() {
    const sent = [];
    watcher = {
        signature: 41,
        sent,
        socket: { readyState: WebSocket.OPEN, send: (t, cb) => { sent.push(JSON.parse(t)); if (cb) cb(); } },
    };
    AddRegistered(watcher);
}
const logCodes = () => watcher.sent.filter((m) => m.type === 'log').map((m) => m.data.code);
const logsOf = (code) => watcher.sent.filter((m) => m.type === 'log' && m.data.code === code);

function fakeStore(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        values,
        get: mock.fn(async (name) => (values.has(name) ? values.get(name) : null)),
        set: mock.fn(async (name, value) => {
            values.set(name, value);
        }),
        remove: mock.fn(async (name) => {
            values.delete(name);
        }),
    };
}

function setup({ api, store = fakeStore() } = {}) {
    const callbackServers = [];
    const states = [];
    const urls = [];
    const events = [];
    const auth = CreateAuth({
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        redirectUri: REDIRECT_URI,
        callbackPort: 4100,
        secretStore: store,
        setState: (s) => states.push(s),
        setAuthUrl: (u) => urls.push(u),
        onAuthorized: () => events.push('authorized'),
        onAuthRequired: () => events.push('authRequired'),
        api: api || { request: mock.fn(async () => ({})) },
        startCallbackServer: (opts) => {
            const server = { opts, Close: mock.fn() };
            callbackServers.push(server);
            return server;
        },
        saveRetryDelayMs: 0,
    });
    created.push(auth);
    return { auth, store, callbackServers, states, urls, events };
}

const stateOf = (url) => new URL(url).searchParams.get('state');
const tokenContent = (n) => ({ accessToken: `dummy-at-${n}`, refreshToken: `dummy-rt-${n}`, expiresIn: '86400' });

const created = [];

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

beforeEach(() => {
    if (watcher) RemoveClient(watcher);
    addWatcher();
    console.warn.mock.resetCalls();
});

afterEach(() => {
    for (const a of created.splice(0)) a.Stop();
    mock.timers.reset();
});

after(() => {
    RemoveClient(watcher);
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.3: expiresIn(초 단위 문자열)으로 expiresAt = 받은 시각 + expiresIn×1000', () => {
    assert.deepEqual(ToToken({ accessToken: 'a', refreshToken: 'r', expiresIn: '86400' }, 1000), { accessToken: 'a', refreshToken: 'r', expiresAt: 1000 + 86400 * 1000 });
    for (const bad of [null, {}, { accessToken: 'a', refreshToken: 'r' }, { accessToken: 'a', refreshToken: 'r', expiresIn: '0' }, { accessToken: 1, refreshToken: 'r', expiresIn: '1' }]) {
        assert.throws(() => ToToken(bad), JSON.stringify(bad));
    }
});

test('§5.2-1·2, §6.13.4, §7.1.3b: 인증 시작 → auth_required, 콜백 서버(RedirectUri 호스트·경로, CallbackPort), URL은 setAuthUrl로만, 로그에는 안내 문구만', () => {
    const { auth, states, urls, callbackServers } = setup();
    auth.StartAuthFlow();
    assert.deepEqual(states, ['auth_required']);
    assert.equal(callbackServers.length, 1);
    assert.deepEqual({ host: callbackServers[0].opts.host, port: callbackServers[0].opts.port, path: callbackServers[0].opts.path }, { host: 'localhost', port: 4100, path: '/chzzk/callback' });
    assert.equal(urls.length, 1);
    const url = new URL(urls[0]);
    assert.equal(`${url.origin}${url.pathname}`, 'https://chzzk.naver.com/account-interlock');
    assert.deepEqual([...url.searchParams.keys()].sort(), ['clientId', 'redirectUri', 'state']);
    assert.equal(url.searchParams.get('clientId'), CLIENT_ID);
    assert.equal(url.searchParams.get('redirectUri'), REDIRECT_URI);
    assert.ok(url.searchParams.get('state').length >= 16);
    const required = logsOf('CHZZK_AUTH_REQUIRED');
    assert.equal(required.length, 1);
    assert.equal(required[0].data.level, 'warn');
    assert.equal(required[0].data.message, '치지직 연동 필요. 서버 PC 콘솔의 인증 URL을 여세요');
    assert.ok(!JSON.stringify(watcher.sent).includes(url.searchParams.get('state')), '41로 가는 로그에 state·URL 없음');
    assert.ok(console.warn.mock.calls.some((c) => String(c.arguments[0]).includes(urls[0])), '콘솔에는 URL');
});

test('§5.2: 유효한 state가 있으면 인증을 다시 시작해도 URL을 새로 만들지 않는다', () => {
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    auth.StartAuthFlow();
    assert.equal(urls.length, 1);
});

test('§7.1.3c: auth_required 동안 10분마다 새 state로 URL을 다시 만들어 콘솔·setAuthUrl, CHZZK_AUTH_REQUIRED는 다시 남기지 않는다', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    mock.timers.tick(10 * MINUTE - 1);
    assert.equal(urls.length, 1);
    mock.timers.tick(1);
    assert.equal(urls.length, 2);
    assert.notEqual(stateOf(urls[1]), stateOf(urls[0]));
    assert.ok(console.warn.mock.calls.some((c) => String(c.arguments[0]).includes(urls[1])), '새 URL을 콘솔에');
    mock.timers.tick(10 * MINUTE);
    assert.equal(urls.length, 3, '반복한다');
    assert.equal(logsOf('CHZZK_AUTH_REQUIRED').length, 1);
    assert.ok(!JSON.stringify(watcher.sent).includes(stateOf(urls[2])));
});

test('§7.1.3c: 재발급 뒤에는 이전 state의 콜백은 거부(state 불일치), 새 state는 받는다', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const api = { request: mock.fn(async () => tokenContent(1)) };
    const { auth, urls, events } = setup({ api });
    auth.StartAuthFlow();
    mock.timers.tick(10 * MINUTE);
    assert.equal(await auth.HandleCallback({ code: 'dummy-code', state: stateOf(urls[0]), error: null }), false);
    assert.ok(logCodes().includes('CHZZK_CALLBACK_REJECTED'));
    assert.equal(api.request.mock.callCount(), 0);
    assert.equal(await auth.HandleCallback({ code: 'dummy-code', state: stateOf(urls[1]), error: null }), true);
    assert.deepEqual(events, ['authorized']);
});

test('§5.2-3∼7, §5.3: 올바른 콜백 → code로 토큰 요청 → DB 저장 → 콜백 서버 닫고 onAuthorized. 그 뒤로는 재발급하지 않는다', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const order = [];
    const api = {
        request: mock.fn(async (method, p, opts) => {
            order.push('request');
            return tokenContent(1);
        }),
    };
    const store = fakeStore();
    store.set = mock.fn(async (name, value) => {
        order.push('save');
        store.values.set(name, value);
    });
    const { auth, urls, events, callbackServers } = setup({ api, store });
    auth.StartAuthFlow();
    const ok = await auth.HandleCallback({ code: 'dummy-code', state: stateOf(urls[0]), error: null });
    assert.equal(ok, true);
    const [method, p, opts] = api.request.mock.calls[0].arguments;
    assert.equal(method, 'POST');
    assert.equal(p, '/auth/v1/token');
    assert.equal(opts.body.grantType, 'authorization_code');
    assert.equal(opts.body.code, 'dummy-code');
    assert.equal(opts.body.state, stateOf(urls[0]));
    assert.equal(opts.body.clientId, CLIENT_ID);
    assert.deepEqual(JSON.parse(store.values.get('chzzk_token')), { accessToken: 'dummy-at-1', refreshToken: 'dummy-rt-1', expiresAt: 1_000_000 + 86400 * 1000 });
    assert.deepEqual(order, ['request', 'save']);
    assert.deepEqual(events, ['authorized']);
    assert.equal(callbackServers[0].Close.mock.callCount(), 1);
    mock.timers.tick(30 * MINUTE);
    assert.equal(urls.length, 1, 'auth_required를 벗어나면 재발급하지 않는다');
    // 같은 state는 한 번만 쓴다
    assert.equal(await auth.HandleCallback({ code: 'dummy-code', state: stateOf(urls[0]), error: null }), false);
    const text = JSON.stringify(watcher.sent);
    for (const secret of ['dummy-code', 'dummy-at-1', 'dummy-rt-1', CLIENT_SECRET]) assert.ok(!text.includes(secret), secret);
});

test('§5.2-4: state가 다르거나 없으면 거부하고 토큰을 요청하지 않는다', async () => {
    const api = { request: mock.fn(async () => tokenContent(1)) };
    const { auth, urls } = setup({ api });
    assert.equal(await auth.HandleCallback({ code: 'c', state: 'x', error: null }), false, '인증 시작 전');
    auth.StartAuthFlow();
    assert.equal(await auth.HandleCallback({ code: 'c', state: 'wrong', error: null }), false);
    assert.equal(await auth.HandleCallback({ code: 'c', state: null, error: null }), false);
    assert.equal(api.request.mock.callCount(), 0);
    assert.equal(urls.length, 1, '불일치는 재발급하지 않는다');
});

test('§5.2-4(Chzzk-5): 길이가 같지만 다른 state, 길이가 다른 state(앞부분 일치·빈 문자열), 문자열이 아닌 state는 거부하고 맞는 state만 받는다', async () => {
    const api = { request: mock.fn(async () => tokenContent(1)) };
    const { auth, urls } = setup({ api });
    auth.StartAuthFlow();
    const good = stateOf(urls[0]);
    const flipped = (good[0] === 'a' ? 'b' : 'a') + good.slice(1);
    for (const bad of [flipped, good.slice(0, -1), `${good}x`, '', 12345, { value: good }, [good]]) {
        assert.equal(await auth.HandleCallback({ code: 'c', state: bad, error: null }), false, JSON.stringify(bad));
    }
    assert.equal(api.request.mock.callCount(), 0);
    assert.ok(logsOf('CHZZK_CALLBACK_REJECTED').length >= 7);
    assert.equal(await auth.HandleCallback({ code: 'c', state: good, error: null }), true);
    assert.equal(api.request.mock.callCount(), 1);
});

test('§7.1.3b·§7.1.3c: 만료된 state로 콜백이 오면 거부하고 새 URL을 만들며 이때는 CHZZK_AUTH_REQUIRED를 다시 남긴다', async () => {
    // 만료 판정만 보려고 Date만 앞당긴다(재발급 타이머는 실제 타이머이며 afterEach의 Stop이 정리한다)
    mock.timers.enable({ apis: ['Date'], now: 0 });
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    mock.timers.setTime(10 * MINUTE + 1);
    assert.equal(await auth.HandleCallback({ code: 'c', state: stateOf(urls[0]), error: null }), false);
    assert.ok(logsOf('CHZZK_CALLBACK_REJECTED').length >= 1);
    assert.equal(urls.length, 2);
    assert.equal(logsOf('CHZZK_AUTH_REQUIRED').length, 2);
});

test('§7.1.3b: 연동 실패(사용자 거부, 토큰 요청 실패)면 CHZZK_AUTH_FAILED 뒤 새 URL을 만들고 auth_required 그대로', async () => {
    const api = { request: mock.fn(async () => { throw Object.assign(new Error('CHZZK_API_ERROR'), { code: 'CHZZK_API_ERROR', status: 400 }); }) };
    const { auth, urls, events, callbackServers } = setup({ api });
    auth.StartAuthFlow();
    assert.equal(await auth.HandleCallback({ code: null, state: stateOf(urls[0]), error: 'access_denied' }), false);
    assert.equal(urls.length, 2);
    assert.equal(await auth.HandleCallback({ code: 'c', state: stateOf(urls[1]), error: null }), false);
    assert.equal(urls.length, 3);
    assert.equal(logsOf('CHZZK_AUTH_FAILED').length, 2);
    assert.deepEqual(events, []);
    assert.equal(callbackServers[0].Close.mock.callCount(), 0, '콜백 서버는 계속 대기');
});

function storedToken(expiresAt) {
    return fakeStore({ chzzk_token: JSON.stringify({ accessToken: 'dummy-at-0', refreshToken: 'dummy-rt-0', expiresAt }) });
}

test('§5.3: 저장된 토큰을 읽는다. 없으면 false(로그 없음), 형식이 깨졌으면 false와 CHZZK_TOKEN_INVALID', async () => {
    assert.equal(await setup({ store: fakeStore() }).auth.LoadToken(), false);
    assert.ok(!logCodes().includes('CHZZK_TOKEN_INVALID'));
    assert.equal(await setup({ store: fakeStore({ chzzk_token: '{broken' }) }).auth.LoadToken(), false);
    assert.equal(await setup({ store: fakeStore({ chzzk_token: '{"accessToken":"a"}' }) }).auth.LoadToken(), false);
    assert.equal(logsOf('CHZZK_TOKEN_INVALID').length, 2);
    const ok = setup({ store: storedToken(Date.now() + 10 * HOUR) });
    assert.equal(await ok.auth.LoadToken(), true);
    assert.equal(await ok.auth.GetAccessToken(), 'dummy-at-0');
});

test('§5.3: 만료 1시간 전이면 갱신한다. 갱신은 refresh_token으로 요청하고 새 토큰을 먼저 저장한 뒤 새 Access Token을 쓴다', async () => {
    const order = [];
    const api = { request: mock.fn(async (m, p, opts) => { order.push(`request:${opts.body.grantType}:${opts.body.refreshToken}`); return tokenContent(2); }) };
    const store = storedToken(Date.now() + 30 * MINUTE);
    const origSet = store.set;
    store.set = mock.fn(async (n, v) => { order.push('save'); return origSet(n, v); });
    const { auth } = setup({ api, store });
    await auth.LoadToken();
    assert.equal(await auth.GetAccessToken(), 'dummy-at-2');
    assert.deepEqual(order, ['request:refresh_token:dummy-rt-0', 'save']);
    assert.equal(JSON.parse(store.values.get('chzzk_token')).refreshToken, 'dummy-rt-2');
});

test('§5.3: 동시에 갱신을 요청해도 한 번만 요청한다(진행 중인 갱신 공유)', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const api = { request: mock.fn(async () => { await gate; return tokenContent(3); }) };
    const { auth } = setup({ api, store: storedToken(Date.now() + 10 * HOUR) });
    await auth.LoadToken();
    const p1 = auth.Refresh();
    const p2 = auth.Refresh();
    release();
    assert.deepEqual(await Promise.all([p1, p2]), ['dummy-at-3', 'dummy-at-3']);
    assert.equal(api.request.mock.callCount(), 1);
});

test('§5.3, 명세 01 §5.4-8: 갱신을 치지직이 4xx로 거절하면 토큰을 지우고 재연동(authRequired), 5xx·네트워크는 토큰 유지', async () => {
    const reject4 = { request: mock.fn(async () => { throw Object.assign(new Error('CHZZK_API_ERROR'), { code: 'CHZZK_API_ERROR', status: 401 }); }) };
    const a = setup({ api: reject4, store: storedToken(Date.now() + 10 * HOUR) });
    await a.auth.LoadToken();
    await assert.rejects(a.auth.Refresh(), (err) => err.authRequired === true);
    assert.equal(a.store.remove.mock.callCount(), 1);
    await assert.rejects(a.auth.GetAccessToken(), (err) => err.code === 'CHZZK_TOKEN_MISSING');

    const reject5 = { request: mock.fn(async () => { throw Object.assign(new Error('CHZZK_API_ERROR'), { code: 'CHZZK_API_ERROR', status: 503 }); }) };
    const b = setup({ api: reject5, store: storedToken(Date.now() + 10 * HOUR) });
    await b.auth.LoadToken();
    await assert.rejects(b.auth.Refresh(), (err) => !err.authRequired);
    assert.equal(b.store.remove.mock.callCount(), 0);
    assert.equal(await b.auth.GetAccessToken(), 'dummy-at-0');
});

test('§5.3: 새 토큰 저장이 3회 모두 실패하면 재연동 필요(authRequired)로 실패하고 토큰을 쓰지 않는다', async () => {
    const store = storedToken(Date.now() + 10 * HOUR);
    store.set = mock.fn(async () => { throw Object.assign(new Error('DB'), { code: 'ECONNRESET' }); });
    const { auth } = setup({ api: { request: mock.fn(async () => tokenContent(4)) }, store });
    await auth.LoadToken();
    await assert.rejects(auth.Refresh(), (err) => err.code === 'CHZZK_TOKEN_SAVE_FAILED' && err.authRequired === true);
    assert.equal(store.set.mock.callCount(), 3);
    const saveLogs = logsOf('CHZZK_TOKEN_SAVE_FAILED');
    assert.equal(saveLogs.length, 3);
    assert.match(saveLogs[0].data.message, /1\/3/, '시도 횟수를 message에');
    await assert.rejects(auth.GetAccessToken(), (err) => err.code === 'CHZZK_TOKEN_MISSING');
});

test('명세 02 §2.6d ②: WaitPending은 진행 중인 토큰 갱신·저장이 끝난 뒤 resolve하고, 없으면 바로 resolve', async () => {
    const idle = setup({ store: storedToken(Date.now() + 10 * HOUR) });
    await idle.auth.WaitPending();

    let release;
    const gate = new Promise((r) => { release = r; });
    const store = storedToken(Date.now() + 10 * HOUR);
    const { auth } = setup({ api: { request: mock.fn(async () => { await gate; return tokenContent(5); }) }, store });
    await auth.LoadToken();
    const refreshing = auth.Refresh();
    let done = false;
    const waiting = auth.WaitPending().then(() => { done = true; });
    await new Promise((r) => setImmediate(r));
    assert.equal(done, false, '갱신이 끝나기 전에는 기다린다');
    release();
    await refreshing;
    await waiting;
    assert.equal(done, true);
    assert.equal(JSON.parse(store.values.get('chzzk_token')).accessToken, 'dummy-at-5', '기다린 뒤에는 저장까지 끝나 있다');
});

// Chzzk-7 보충 (명세 02 §7.1.3b·§7.1.3c)
test('§7.1.3c: Stop(종료) 뒤에는 재발급하지 않는다(타이머 정리)', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    auth.Stop();
    mock.timers.tick(30 * MINUTE);
    assert.equal(urls.length, 1);
});

test('§7.1.3b·§7.1.3c: 연동 실패로 새로 만든 URL도 10분 뒤 자동 재발급되며, 그 재발급은 CHZZK_AUTH_REQUIRED를 남기지 않는다', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    mock.timers.tick(5 * MINUTE);
    assert.equal(await auth.HandleCallback({ code: null, state: stateOf(urls[0]), error: 'access_denied' }), false);
    assert.equal(urls.length, 2);
    assert.equal(logsOf('CHZZK_AUTH_REQUIRED').length, 2, '사용자 행동에 대한 재발급은 남긴다');
    // 첫 URL 기준 10분(=5분 뒤)에는 재발급하지 않고, 새 URL 기준 10분에 재발급
    mock.timers.tick(5 * MINUTE);
    assert.equal(urls.length, 2, '이전 타이머는 취소됨');
    mock.timers.tick(5 * MINUTE);
    assert.equal(urls.length, 3);
    assert.equal(logsOf('CHZZK_AUTH_REQUIRED').length, 2);
});

test('§7.1.3c: 재발급마다 state가 모두 다르고, 41로 가는 로그에는 어떤 state도 들어가지 않는다', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const { auth, urls } = setup();
    auth.StartAuthFlow();
    for (let i = 0; i < 5; i += 1) mock.timers.tick(10 * MINUTE);
    assert.equal(urls.length, 6);
    const states = urls.map(stateOf);
    assert.equal(new Set(states).size, 6);
    const text = JSON.stringify(watcher.sent);
    for (const s of states) assert.ok(!text.includes(s));
});

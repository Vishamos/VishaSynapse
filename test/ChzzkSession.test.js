'use strict';
// 명세 01 §5.4·§7: 치지직 세션(가짜 API·가짜 socket.io, 외부 통신 없음)과 채팅 정규화
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-chzzk-session-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { CreateSession, RetryDelay, NormalizeChat, SubscribeChatRequest } = require('../Chzzk/ChzzkSession');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');

const SESSION_URL = 'https://session.invalid/socket?auth=dummy-session-auth';

let watcher;
const logsOf = (code) => watcher.sent.filter((m) => m.type === 'log' && m.data.code === code);
const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
};

function apiError(status) {
    return Object.assign(new Error('CHZZK_API_ERROR'), { code: 'CHZZK_API_ERROR', status });
}

// sessionResults: GET /open/v1/sessions/auth 의 결과를 차례로 (함수면 호출해 throw/return)
function setup({ sessionResults = [() => ({ url: SESSION_URL })], auth: authOverride } = {}) {
    const sockets = [];
    const states = [];
    const chats = [];
    const events = [];
    let sessionCall = 0;
    const api = {
        request: mock.fn(async (method, p) => {
            if (method === 'GET') {
                const r = sessionResults[Math.min(sessionCall, sessionResults.length - 1)];
                sessionCall += 1;
                return r();
            }
            return {};
        }),
        userHeaders: (token) => ({ Authorization: `Bearer ${token}` }),
    };
    const io = mock.fn((url, options) => {
        const s = new EventEmitter();
        s.url = url;
        s.options = options;
        s.close = mock.fn();
        sockets.push(s);
        return s;
    });
    const auth = authOverride || {
        GetAccessToken: mock.fn(async () => 'dummy-at'),
        Refresh: mock.fn(async () => 'dummy-at-new'),
        ClearToken: mock.fn(async () => {}),
    };
    const session = CreateSession({
        auth,
        setState: (s) => states.push(s),
        onChat: (d) => chats.push(d),
        onAuthRequired: () => events.push('authRequired'),
        api,
        io,
    });
    created.push(session);
    return { session, api, io, sockets, states, chats, events, auth };
}
const created = [];

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

beforeEach(() => {
    if (watcher) RemoveClient(watcher);
    const sent = [];
    watcher = { signature: 41, sent, socket: { readyState: WebSocket.OPEN, send: (t, cb) => { sent.push(JSON.parse(t)); if (cb) cb(); } } };
    AddRegistered(watcher);
});

afterEach(() => {
    for (const s of created.splice(0)) s.Stop();
    mock.timers.reset();
});

after(() => {
    RemoveClient(watcher);
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§7: CHAT → {nickname, role, content, emojis, time}. role은 최상위 userRoleCode, 채널 ID는 넣지 않는다', () => {
    const raw = {
        channelId: 'ch-dummy',
        senderChannelId: 'sender-dummy',
        profile: { nickname: '시청자', userRoleCode: 'should_not_use' },
        userRoleCode: 'common_user',
        content: '안녕',
        emojis: { e1: 'https://emoji.invalid/1.png' },
        messageTime: 1764000000000,
    };
    assert.deepEqual(NormalizeChat(raw), { nickname: '시청자', role: 'common_user', content: '안녕', emojis: { e1: 'https://emoji.invalid/1.png' }, time: 1764000000000 });
});

test('§7: 없는 값은 nickname·role "", emojis {}, time은 받은 시각. content가 문자열이 아니면 버림(null)', () => {
    assert.deepEqual(NormalizeChat({ content: 'x' }, 123), { nickname: '', role: '', content: 'x', emojis: {}, time: 123 });
    assert.deepEqual(NormalizeChat({ content: 'x', profile: null, emojis: [1], messageTime: '5' }, 7), { nickname: '', role: '', content: 'x', emojis: {}, time: 7 });
    for (const bad of [{}, { content: 5 }, { content: null }, null, 'not json', '[1]', 42]) {
        assert.equal(NormalizeChat(bad), null, JSON.stringify(bad));
    }
});

test('§5.4: 이벤트 본문이 JSON 문자열로 감싸져 와도 한 번 더 파싱한다', () => {
    assert.deepEqual(NormalizeChat(JSON.stringify({ content: 'x', messageTime: 9 })), { nickname: '', role: '', content: 'x', emojis: {}, time: 9 });
});

test('§5.4-8: 재시도 대기는 1초부터 두 배, 최대 60초', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map(RetryDelay), [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
});

test('§5.4-4: 구독 요청의 sessionKey는 쿼리 문자열', () => {
    assert.equal(SubscribeChatRequest('k 1&x').path, '/open/v1/sessions/events/subscribe/chat?sessionKey=k%201%26x');
});

test('§5.4-1∼6: 세션 URL 발급 → socket.io 접속(websocket, 재연결 끔, forceNew, 3초) → connected → 구독 → subscribed면 connected → CHAT 전달', async () => {
    const { session, api, sockets, states, chats } = setup();
    session.Start();
    await flush();
    assert.deepEqual(states, ['disconnected'], '시작 직후 disconnected');
    const [method, p, opts] = api.request.mock.calls[0].arguments;
    assert.equal(method, 'GET');
    assert.equal(p, '/open/v1/sessions/auth');
    assert.deepEqual(opts.headers, { Authorization: 'Bearer dummy-at' });
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].url, SESSION_URL);
    assert.deepEqual(sockets[0].options, { transports: ['websocket'], reconnection: false, forceNew: true, timeout: 3000 });

    sockets[0].emit('SYSTEM', { type: 'connected', data: { sessionKey: 'dummy-key' } });
    await flush();
    const sub = api.request.mock.calls[1].arguments;
    assert.equal(sub[0], 'POST');
    assert.equal(sub[1], '/open/v1/sessions/events/subscribe/chat?sessionKey=dummy-key');

    sockets[0].emit('SYSTEM', JSON.stringify({ type: 'subscribed', data: { eventType: 'CHAT' } }));
    assert.equal(states.at(-1), 'connected');

    sockets[0].emit('CHAT', { content: 'hi', profile: { nickname: 'n' }, userRoleCode: 'streamer', messageTime: 1 });
    assert.deepEqual(chats, [{ nickname: 'n', role: 'streamer', content: 'hi', emojis: {}, time: 1 }]);

    sockets[0].emit('CHAT', { content: 5 });
    assert.equal(chats.length, 1, '형식 오류는 버린다');
    assert.equal(logsOf('CHZZK_CHAT_INVALID').length, 1);

    const text = JSON.stringify(watcher.sent);
    for (const secret of ['session.invalid', 'dummy-session-auth', 'dummy-key', 'hi']) assert.ok(!text.includes(secret), `로그에 ${secret} 없음`);
});

test('§5.4-8: 실패하면 disconnected로 두고 1초·2초…로 세션 URL을 새로 받아 재시도, 성공하면 대기를 1초로 되돌린다', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const ok = () => ({ url: SESSION_URL });
    const fail = () => { throw apiError(500); };
    const { session, api, sockets, states } = setup({ sessionResults: [fail, fail, ok, fail] });
    session.Start();
    await flush();
    const gets = () => api.request.mock.calls.filter((c) => c.arguments[0] === 'GET').length;
    assert.equal(gets(), 1);
    const retry = logsOf('CHZZK_SESSION_RETRY');
    assert.equal(retry.length, 1);
    assert.match(retry[0].data.message, /HTTP 500/);
    assert.match(retry[0].data.message, /1초/);
    mock.timers.tick(999);
    await flush();
    assert.equal(gets(), 1);
    mock.timers.tick(1);
    await flush();
    assert.equal(gets(), 2);
    assert.match(logsOf('CHZZK_SESSION_RETRY')[1].data.message, /2초/);
    mock.timers.tick(2000);
    await flush();
    assert.equal(gets(), 3);
    assert.equal(sockets.length, 1);
    sockets[0].emit('SYSTEM', { type: 'connected', data: { sessionKey: 'k' } });
    await flush();
    sockets[0].emit('SYSTEM', { type: 'subscribed' });
    assert.equal(states.at(-1), 'connected');
    // 연결이 끊기면 이전 소켓을 닫고 1초 뒤 다시 (대기 초기화)
    sockets[0].emit('disconnect', 'transport close');
    assert.equal(sockets[0].close.mock.callCount(), 1);
    assert.equal(states.at(-1), 'disconnected');
    assert.match(logsOf('CHZZK_SESSION_RETRY').at(-1).data.message, /1초/);
});

test('§5.4 (해석): 접속 후 10초 안에 subscribed가 없으면 실패로 보고 재시도한다', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const { session, sockets } = setup();
    session.Start();
    await flush();
    mock.timers.tick(10_000);
    assert.equal(sockets[0].close.mock.callCount(), 1);
    assert.match(logsOf('CHZZK_SESSION_RETRY').at(-1).data.message, /CHZZK_SUBSCRIBE_TIMEOUT/);
});

test('§5.4-8: 세션 URL 요청이 401이면 갱신을 한 번 하고 새 토큰으로 다시 요청한다', async () => {
    const { session, api, auth, sockets } = setup({ sessionResults: [() => { throw apiError(401); }, () => ({ url: SESSION_URL })] });
    session.Start();
    await flush();
    assert.equal(auth.Refresh.mock.callCount(), 1);
    const gets = api.request.mock.calls.filter((c) => c.arguments[0] === 'GET');
    assert.equal(gets.length, 2);
    assert.deepEqual(gets[1].arguments[2].headers, { Authorization: 'Bearer dummy-at-new' });
    assert.equal(sockets.length, 1);
});

test('§5.4-8: 갱신이 재연동 필요(authRequired)로 실패하면 재시도하지 않고 onAuthRequired', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const auth = {
        GetAccessToken: mock.fn(async () => { throw Object.assign(new Error('CHZZK_TOKEN_MISSING'), { code: 'CHZZK_TOKEN_MISSING', authRequired: true }); }),
        Refresh: mock.fn(async () => 'x'),
        ClearToken: mock.fn(async () => {}),
    };
    const { session, api, events } = setup({ auth });
    session.Start();
    await flush();
    assert.deepEqual(events, ['authRequired']);
    mock.timers.tick(120_000);
    await flush();
    assert.equal(api.request.mock.callCount(), 0);
});

test('§5.4-7: revoked면 소켓을 닫고 토큰을 지우고 onAuthRequired(재연동)', async () => {
    const { session, sockets, auth, events } = setup();
    session.Start();
    await flush();
    sockets[0].emit('SYSTEM', { type: 'revoked', data: {} });
    assert.equal(sockets[0].close.mock.callCount(), 1);
    assert.equal(auth.ClearToken.mock.callCount(), 1);
    assert.deepEqual(events, ['authRequired']);
    assert.equal(logsOf('CHZZK_REVOKED').length, 1);
});

test('§5.4-4: 재접속 전에 이전 소켓을 닫고, 이전 소켓에서 늦게 온 이벤트는 무시한다', async () => {
    const { session, sockets, chats } = setup();
    session.Start();
    await flush();
    session.Start();
    await flush();
    assert.equal(sockets.length, 2);
    assert.equal(sockets[0].close.mock.callCount(), 1);
    sockets[0].emit('CHAT', { content: 'late' });
    assert.equal(chats.length, 0);
});

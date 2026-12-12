'use strict';
// 명세 02 §7.1.5·명세 01 §5.6 broadcast.* 통합: 실제 VSServer를 빈 포트에 띄우고 루프백 WebSocket 클라이언트로 확인한다.
// 치지직 API·live-status는 가짜 함수로 대체한다(실제 외부 통신 없음). 값은 모두 더미다.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

// Data.js는 require 시점에 LOCALAPPDATA로 설정 파일 경로를 정하므로 먼저 임시 폴더로 바꾼다
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-broadcast-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');
const { CancelControllerTimer } = require('../VishaSynapse/VSHandler');
const { CreateBroadcast } = require('../Chzzk/ChzzkBroadcast');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, ms = 2000) {
    const end = Date.now() + ms;
    for (;;) {
        const value = fn();
        if (value) return value;
        if (Date.now() > end) throw new Error('waitFor timeout');
        await sleep(10);
    }
}

function freePort() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => {
            const p = s.address().port;
            s.close(() => resolve(p));
        });
    });
}

let port = 0;
function connect() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        const c = { ws, messages: [], closed: false };
        ws.on('message', (data, isBinary) => {
            if (isBinary) return;
            try {
                c.messages.push(JSON.parse(data.toString('utf8')));
            } catch {
                // 무시
            }
        });
        ws.on('close', () => {
            c.closed = true;
        });
        ws.once('open', () => resolve(c));
        ws.once('error', reject);
    });
}

const send = (c, value) => c.ws.send(JSON.stringify(value));
const ofType = (c, type) => c.messages.filter((m) => m.type === type);
const errors = (c, code) => c.messages.filter((m) => m.type === 'error' && m.data && m.data.code === code);

async function register(c, signature) {
    send(c, { to: 0, from: signature, type: 'client.register', data: '' });
    await waitFor(() => c.messages.some((m) => m.type === 'client.registered'));
}

async function closeClient(c) {
    c.ws.close();
    await waitFor(() => c.closed);
    await sleep(100); // 서버 쪽 'close' 처리 대기
}

const apiCalls = [];
let liveCalls = 0;
const fakeApi = {
    request: async (method, p, opts) => {
        apiCalls.push({ method, path: p, opts });
        if (p.startsWith('/open/v1/categories/search')) {
            return { data: [{ categoryType: 'GAME', categoryId: 'dummy_g', categoryValue: '더미' }] };
        }
        if (method === 'PATCH') return null;
        return { defaultLiveTitle: '더미 제목', category: null };
    },
    userHeaders: (t) => ({ Authorization: `Bearer ${t}` }),
    clientHeaders: (id, secret) => ({ 'Client-Id': id, 'Client-Secret': secret }),
};
let broadcast = null;

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    assert.ok(await Data.loadData());
    broadcast = CreateBroadcast({
        channelId: 'dummychannel',
        viewersIntervalMs: 50, // 41 끊김 뒤 조회가 멈추는지 보려고 짧게 한다(주기 30초 자체는 ChzzkBroadcast.test.js)
        api: fakeApi,
        fetchLive: async () => {
            liveCalls += 1;
            return { state: 'live', viewers: 3 };
        },
    });
    broadcast.SetOfficial({
        auth: { GetAccessToken: async () => 'dummy-access', Refresh: async () => 'dummy-refreshed' },
        clientId: 'dummy-client-id',
        clientSecret: 'dummy-client-secret',
    });
    broadcast.Init();
    port = await freePort();
    await SocketServer(port);
});

after(async () => {
    broadcast.Dispose();
    CancelControllerTimer();
    StopAccepting();
    await CloseAllClients();
    CancelControllerTimer();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const shared = {};

test('§5.6.4·§5.6.7: 41이 등록되면 바로 조회하고 첫 조회 뒤 broadcast.status(to 41, from 0)를 받는다', async () => {
    shared.c41 = await connect();
    await register(shared.c41, 41);
    const status = await waitFor(() => ofType(shared.c41, 'broadcast.status')[0]);
    assert.equal(status.to, 41);
    assert.equal(status.from, 0);
    assert.deepEqual(status.data, { chzzk: { state: 'live', viewers: 3, title: '더미 제목', category: null } });
    assert.ok(liveCalls >= 1);
});

test('§5.6.14·§5.6.15: 41의 broadcast.category.search(to 0)에 broadcast.category.result로 답한다(requestId 그대로)', async () => {
    send(shared.c41, { to: 0, from: 41, type: 'broadcast.category.search', data: { requestId: 'r1', query: 'dummy' } });
    const r = await waitFor(() => ofType(shared.c41, 'broadcast.category.result')[0]);
    assert.equal(r.to, 41);
    assert.equal(r.from, 0);
    assert.deepEqual(r.data, { requestId: 'r1', items: [{ type: 'GAME', id: 'dummy_g', name: '더미' }] });
});

test('§5.6.17·§5.6.18: 41의 broadcast.apply에 broadcast.apply.result ok로 답한다', async () => {
    send(shared.c41, { to: 0, from: 41, type: 'broadcast.apply', data: { requestId: 'r2', title: '더미 제목' } });
    const r = await waitFor(() => ofType(shared.c41, 'broadcast.apply.result')[0]);
    assert.deepEqual(r.data, { requestId: 'r2', chzzk: { result: 'ok' } });
});

test('§5.6.20: requestId가 없거나 빈 문자열이거나 문자열이 아니면(또는 data가 객체가 아니면) 400, 치지직을 부르지 않는다', async () => {
    const before400 = errors(shared.c41, 400).length;
    const callsBefore = apiCalls.length;
    const bad = [
        { type: 'broadcast.category.search', data: { query: 'q' } },
        { type: 'broadcast.category.search', data: { requestId: '', query: 'q' } },
        { type: 'broadcast.apply', data: { requestId: 7, title: 't' } },
        { type: 'broadcast.apply', data: 'text' },
        { type: 'broadcast.apply', data: null },
        { type: 'broadcast.apply', data: [] },
    ];
    for (const m of bad) send(shared.c41, { to: 0, from: 41, ...m });
    await waitFor(() => errors(shared.c41, 400).length - before400 === bad.length);
    await sleep(50);
    assert.equal(apiCalls.length, callsBefore);
});

test('§5.6.22·§7.1.5: 41이 아닌 등록 클라이언트가 보내면 403이고 치지직을 부르지 않는다', async () => {
    const c11 = await connect();
    await register(c11, 11);
    const callsBefore = apiCalls.length;
    send(c11, { to: 0, from: 11, type: 'broadcast.category.search', data: { requestId: 'r', query: 'q' } });
    send(c11, { to: 0, from: 11, type: 'broadcast.apply', data: { requestId: 'r', title: 't' } });
    await waitFor(() => errors(c11, 403).length === 2);
    await sleep(50);
    assert.equal(apiCalls.length, callsBefore);
    assert.equal(ofType(c11, 'broadcast.apply.result').length, 0);
    assert.equal(ofType(c11, 'broadcast.status').length, 0, '41이 아닌 클라이언트에게는 보내지 않는다');
    await closeClient(c11);
});

test('§7.1.5: 요청은 to 0으로만 받는다(to 101 치지직으로 보내면 501)', async () => {
    send(shared.c41, { to: 101, from: 41, type: 'broadcast.apply', data: { requestId: 'r', title: 't' } });
    await waitFor(() => errors(shared.c41, 501).length === 1);
});

test('§5.6.4: 41이 끊기면 조회를 멈춘다(끊긴 뒤 조회 함수가 다시 불리지 않음)', async () => {
    const start = liveCalls;
    await waitFor(() => liveCalls >= start + 2, 2000); // 등록되어 있는 동안은 주기 조회가 돈다
    await closeClient(shared.c41);
    CancelControllerTimer();
    const n = liveCalls;
    const settings = apiCalls.filter((c) => c.method === 'GET').length;
    await sleep(300);
    assert.equal(liveCalls, n);
    assert.equal(apiCalls.filter((c) => c.method === 'GET').length, settings);
});

test('§5.6.10: 41이 다시 등록되면 새 조회 뒤 broadcast.status를 다시 받는다', async () => {
    const c41 = await connect();
    await register(c41, 41);
    await waitFor(() => ofType(c41, 'broadcast.status').length === 1);
    await closeClient(c41);
    CancelControllerTimer();
});

'use strict';
// 명세 02 §5.8a(ping 간격·미응답 허용 횟수 옵션, 넘기지 않은 값은 명세 값), §5.6c·§5.6d·§5.10.3(지연·ping 미응답 종료)
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-ping-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');

const PING_INTERVAL_MS = 40;
const PING_MISS_LIMIT = 3;
let port = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// autoPong: false면 ping에 pong을 돌려주지 않는 클라이언트가 된다
function connect(autoPong = true) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`, { autoPong });
        const c = { ws, messages: [], closed: null, pings: 0 };
        ws.on('message', (data, isBinary) => {
            if (!isBinary) c.messages.push(JSON.parse(data.toString('utf8')));
        });
        ws.on('ping', () => { c.pings += 1; });
        ws.on('close', (code) => { c.closed = { code }; });
        ws.once('open', () => resolve(c));
        ws.once('error', reject);
    });
}

async function waitFor(fn, ms = 3000) {
    const end = Date.now() + ms;
    for (;;) {
        const value = fn();
        if (value) return value;
        if (Date.now() > end) throw new Error('waitFor timeout');
        await sleep(10);
    }
}

async function registerAs(signature, autoPong = true) {
    const c = await connect(autoPong);
    c.ws.send(JSON.stringify({ to: 0, from: signature, type: 'client.register', data: '' }));
    await waitFor(() => c.messages.find((m) => m.type === 'client.registered'));
    return c;
}

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'error', () => {});
    mock.method(console, 'warn', () => {});
    // registerTimeoutMs는 넘기지 않는다: 명세 값(30초)이어야 한다
    port = await SocketServer(0, { pingIntervalMs: PING_INTERVAL_MS, pingMissLimit: PING_MISS_LIMIT });
});

after(async () => {
    StopAccepting();
    await CloseAllClients();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.8a·§5.6c·§5.6d·§5.10.3: pong이 없으면 delay 뒤 pingMissLimit번째 ping 다음 차례에 1006으로 끊고 41에 ping_timeout', async () => {
    const controller = await registerAs(41);
    const c = await registerAs(22, false);
    const index = c.messages.find((m) => m.type === 'client.registered').data.index;
    await waitFor(() => c.closed, 2000);
    assert.equal(c.closed.code, 1006);
    // 간격마다 ping을 보내고, pong 없이 지나간 ping이 허용 횟수에 이르면 더 보내지 않고 끊는다
    assert.equal(c.pings, PING_MISS_LIMIT);
    const statuses = () => controller.messages.filter((m) => m.type === 'client.status' && m.data.index === index);
    await waitFor(() => statuses().some((m) => m.data.state === 'disconnected'));
    assert.deepEqual(statuses().map((m) => m.data.state), ['connected', 'delay', 'disconnected']);
    assert.equal(statuses()[2].data.reason, 'ping_timeout');
    controller.ws.close();
});

test('§5.8a·§5.6: pong을 돌려주는 클라이언트는 짧은 간격에서도 끊기지 않는다', async () => {
    const c = await registerAs(22);
    await sleep(PING_INTERVAL_MS * (PING_MISS_LIMIT + 3));
    assert.equal(c.closed, null);
    assert.ok(c.pings >= PING_MISS_LIMIT + 1, `ping ${c.pings}번`);
    c.ws.close();
});

test('§5.8a: registerTimeoutMs를 넘기지 않으면 명세 값(30초)이라 짧은 시간에는 끊지 않는다', async () => {
    const c = await connect();
    await sleep(300);
    assert.equal(c.closed, null);
    // 등록 전 연결에는 ping 판정을 하지 않는다 (등록 타이머가 관리)
    assert.equal(c.pings, 0);
    c.ws.close();
});

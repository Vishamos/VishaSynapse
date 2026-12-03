'use strict';
// 명세 02 §5.8a(SocketServer options, 포트 0), §5.5e-1(등록 전 바이너리 로그 연결당 1번), §5.5f-1(서버 시그니처 등록 404)
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-opts-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');

const warnLines = [];
let port = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function connect() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        const c = { ws, messages: [], closed: null };
        ws.on('message', (data, isBinary) => {
            if (!isBinary) c.messages.push(JSON.parse(data.toString('utf8')));
        });
        ws.on('close', (code, reason) => {
            c.closed = { code, reason: reason.toString() };
        });
        ws.once('open', () => resolve(c));
        ws.once('error', reject);
    });
}

async function waitFor(fn, ms = 2000) {
    const end = Date.now() + ms;
    for (;;) {
        const value = fn();
        if (value) return value;
        if (Date.now() > end) throw new Error('waitFor timeout');
        await sleep(10);
    }
}

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'error', () => {});
    mock.method(console, 'warn', (...args) => {
        warnLines.push(args.join(' '));
    });
    port = await SocketServer(0, { registerTimeoutMs: 300 });
});

after(async () => {
    StopAccepting();
    await CloseAllClients();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.8a: 포트 0이면 OS가 고른 실제 포트를 돌려준다', () => {
    assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
});

test('§5.8a·§5.8: registerTimeoutMs 안에 등록하지 않으면 끊는다', async () => {
    const c = await connect();
    await waitFor(() => c.closed, 3000);
    assert.deepEqual(c.closed, { code: 1008, reason: 'register_timeout' });
});

test('§5.5e-1: 등록 전 바이너리는 에러 없이 버리고 로그는 연결당 첫 1번만 남긴다', async () => {
    warnLines.length = 0;
    const c = await connect();
    for (let i = 0; i < 5; i += 1) c.ws.send(Buffer.from([0, 1, 2]), { binary: true });
    await sleep(100);
    const count = () => warnLines.filter((l) => l.includes('등록 전 바이너리')).length;
    assert.equal(count(), 1);
    assert.equal(c.messages.length, 0, '에러를 보내지 않는다');
    assert.equal(c.closed, null);

    const c2 = await connect();
    c2.ws.send(Buffer.from([0, 1, 2]), { binary: true });
    await sleep(100);
    assert.equal(count(), 2, '다른 연결은 다시 1번');
    c.ws.close();
    c2.ws.close();
});

test('§5.5f-1: 서버 시그니처(0·101·111·121)로 등록하면 404', async () => {
    for (const from of [0, 101, 111, 121]) {
        const c = await connect();
        c.ws.send(JSON.stringify({ to: 0, from, type: 'client.register' }));
        const msg = await waitFor(() => c.messages[0]);
        assert.equal(msg.type, 'error', String(from));
        assert.equal(msg.data.code, 404, String(from));
        c.ws.close();
    }
});

async function registerAs(signature) {
    const c = await connect();
    c.ws.send(JSON.stringify({ to: 0, from: signature, type: 'client.register', data: '' }));
    await waitFor(() => c.messages.find((m) => m.type === 'client.registered'));
    c.messages.length = 0;
    return c;
}

test('§6.4c-1: 서버 시그니처로 가는 JSON도 from이 다르면 처리하지 않고 400', async () => {
    const c = await registerAs(22);
    // 41 전용 명령을 from만 41로 속여 보내도 403이 아니라 400이고 서버는 꺼지지 않는다
    c.ws.send(JSON.stringify({ to: 0, from: 41, type: 'server.shutdown', data: '' }));
    let msg = await waitFor(() => c.messages[0]);
    assert.equal(msg.data.code, 400);
    c.messages.length = 0;
    c.ws.send(JSON.stringify({ to: 101, from: 23, type: 'x', data: '' }));
    msg = await waitFor(() => c.messages[0]);
    assert.equal(msg.data.code, 400);
    c.messages.length = 0;
    // from이 맞으면 예전처럼 501
    c.ws.send(JSON.stringify({ to: 101, from: 22, type: 'x', data: '' }));
    msg = await waitFor(() => c.messages[0]);
    assert.equal(msg.data.code, 501);
    c.ws.close();
});

test('§5.5f-1: 서버 시그니처로 등록해 404를 받아도 연결은 유지되어 올바른 값으로 다시 등록할 수 있다', async () => {
    const c = await connect();
    c.ws.send(JSON.stringify({ to: 0, from: 101, type: 'client.register', data: '' }));
    await waitFor(() => c.messages[0]);
    assert.equal(c.messages[0].data.code, 404);
    c.ws.send(JSON.stringify({ to: 0, from: 22, type: 'client.register', data: '' }));
    const ok = await waitFor(() => c.messages.find((m) => m.type === 'client.registered'));
    assert.equal(ok.to, 22);
    assert.equal(c.closed, null);
    c.ws.close();
});

test('§6.4c-1 검사 순서: 등록 전은 401, 없는 목적지는 404가 from 불일치(400)보다 먼저다', async () => {
    const unregistered = await connect();
    unregistered.ws.send(JSON.stringify({ to: 0, from: 41, type: 'config.get', data: '' }));
    let msg = await waitFor(() => unregistered.messages[0]);
    assert.equal(msg.data.code, 401);
    unregistered.ws.close();

    const c = await registerAs(22);
    c.ws.send(JSON.stringify({ to: 200, from: 23, type: 'x', data: '' }));
    msg = await waitFor(() => c.messages[0]);
    assert.equal(msg.data.code, 404);
    c.ws.close();
});

test('§6.4c-1 검사 순서: from이 맞으면 41 전용 명령은 403, from이 틀리면 403·501 대신 400', async () => {
    const c = await registerAs(22);
    for (const type of ['config.get', 'config.set', 'server.shutdown']) {
        c.messages.length = 0;
        c.ws.send(JSON.stringify({ to: 0, from: 22, type, data: '' }));
        let msg = await waitFor(() => c.messages[0]);
        assert.equal(msg.data.code, 403, type);
        c.messages.length = 0;
        c.ws.send(JSON.stringify({ to: 0, from: 41, type, data: '' }));
        msg = await waitFor(() => c.messages[0]);
        assert.equal(msg.data.code, 400, type);
    }
    for (const to of [0, 111, 121]) {
        c.messages.length = 0;
        c.ws.send(JSON.stringify({ to, from: 11, type: 'unknown.type', data: '' }));
        const msg = await waitFor(() => c.messages[0]);
        assert.equal(msg.data.code, 400, String(to));
    }
    c.ws.close();
});

test('§6.4c-1: 41이 from을 다르게 보낸 config.set은 처리하지 않는다(400만 오고 config.get 답이 없다)', async () => {
    const controller = await registerAs(41);
    controller.ws.send(JSON.stringify({ to: 0, from: 22, type: 'config.set', data: { ControllerShutdownMinutes: 3 } }));
    await waitFor(() => controller.messages.find((m) => m.type === 'error'));
    await sleep(100);
    assert.equal(controller.messages.filter((m) => m.type === 'error' && m.data.code === 400).length, 1);
    assert.equal(controller.messages.filter((m) => m.type === 'config.get').length, 0);
    controller.ws.close();
    await waitFor(() => controller.closed);
});

test('§5.5e-1·§6.13: 등록 전 바이너리 로그는 41에게 level warn, code CLIENT_BINARY_BEFORE_REGISTER로 간다', async () => {
    const controller = await registerAs(41);
    const c = await connect();
    c.ws.send(Buffer.alloc(0), { binary: true }); // 빈 버퍼도 등록 전 바이너리다
    c.ws.send(Buffer.from([0, 1, 2]), { binary: true });
    const logs = () => controller.messages.filter((m) => m.type === 'log' && m.data.code === 'CLIENT_BINARY_BEFORE_REGISTER');
    await waitFor(() => logs().length > 0);
    await sleep(100);
    assert.equal(logs().length, 1);
    assert.equal(logs()[0].data.level, 'warn');
    assert.equal(logs()[0].from, 0);
    // 그 연결은 이어서 등록할 수 있다
    c.ws.send(JSON.stringify({ to: 0, from: 22, type: 'client.register', data: '' }));
    await waitFor(() => c.messages.find((m) => m.type === 'client.registered'));
    c.ws.close();
    controller.ws.close();
    await waitFor(() => controller.closed);
});

test('§6.4c-2: 111·121로 가는 바이너리도 from이 달라도 끊지 않고 버린다, 중계 바이너리의 from 불일치는 그대로 1008', async () => {
    const c = await registerAs(22);
    c.ws.send(Buffer.from([111, 99, 1]), { binary: true });
    c.ws.send(Buffer.from([121, 99, 1]), { binary: true });
    await sleep(100);
    assert.equal(c.closed, null);
    assert.equal(c.messages.length, 0);
    c.ws.send(Buffer.from([11, 99, 1]), { binary: true });
    await waitFor(() => c.closed);
    assert.deepEqual(c.closed, { code: 1008, reason: 'from_mismatch' });
});

test('§6.4c-2: 서버 시그니처로 가는 바이너리는 from이 달라도 끊지 않고 버린다', async () => {
    const c = await registerAs(22);
    c.ws.send(Buffer.from([0, 99, 1]), { binary: true });
    c.ws.send(Buffer.from([101, 99, 1]), { binary: true });
    await sleep(100);
    assert.equal(c.closed, null);
    assert.equal(c.messages.length, 0);
    c.ws.close();
});

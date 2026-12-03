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

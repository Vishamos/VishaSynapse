'use strict';
// 명세 02 §5.10 클라이언트 연결 상태 → 41 (client.list·client.status), §7.4.6 41 등록 직후 obs.input.status 순서.
// 실제 VSServer를 빈 포트에 띄우고 루프백 WebSocket 클라이언트로 확인한다. ping 간격(setInterval)만 mock.timers로 앞당긴다.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-clstatus-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');
const ChzzkStatus = require('../Chzzk/ChzzkStatus');
const ObsInput = require('../ObsInput/ObsInput');

const PING_INTERVAL_MS = 30 * 1000; // §5.6a

let port = 0;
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

function connect(options = {}) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`, options);
        const c = { ws, messages: [], closed: null };
        ws.on('message', (data, isBinary) => {
            if (isBinary) return;
            try {
                c.messages.push(JSON.parse(data.toString('utf8')));
            } catch {
                // 무시
            }
        });
        ws.on('close', (code) => {
            c.closed = { code };
        });
        ws.once('open', () => resolve(c));
        ws.once('error', reject);
    });
}

function send(c, value) {
    c.ws.send(JSON.stringify(value));
}

async function register(c, signature) {
    const start = c.messages.length;
    send(c, { to: 0, from: signature, type: 'client.register', data: '' });
    return waitFor(() => c.messages.slice(start).find((m) => m.type === 'client.registered' || m.type === 'error'));
}

async function closeClient(c) {
    if (c.closed) return;
    c.ws.close();
    await waitFor(() => c.closed);
    await sleep(100); // 서버 쪽 'close' 처리 대기
}

const statusOf = (c) => c.messages.filter((m) => m.type === 'client.status');
const typesOf = (c) => c.messages.map((m) => m.type).filter((t) => t !== 'log');

// ping 간격 한 번을 앞당기고, 자동 pong 하는 연결이 답할 시간을 준다
async function pingRound() {
    mock.timers.tick(PING_INTERVAL_MS);
    await sleep(50);
}

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    // ping 타이머만 가짜로 돌린다(서버가 시작할 때 만드는 setInterval)
    mock.timers.enable({ apis: ['setInterval'] });
    assert.ok(await Data.loadData());
    ChzzkStatus.Init();
    ObsInput.Init();
    port = await freePort();
    await SocketServer(port);
});

after(async () => {
    StopAccepting();
    await CloseAllClients();
    mock.timers.reset();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const shared = {};

test('§5.10.2·§5.10.4·§5.10.5·§7.4.6: 41 등록 → client.registered, chzzk.status, client.list(41·등록 전 연결 제외, 번호 오름차순, connected), obs.input.status 순서. 41 없을 때 변경은 쌓지 않음', async () => {
    const pending = await connect(); // 등록 전 연결(Connecting)
    const c22 = await connect();
    const r22 = await register(c22, 22);
    const c11 = await connect();
    const r11 = await register(c11, 11);
    const gone = await connect();
    await register(gone, 31);
    await closeClient(gone); // 41 없을 때의 disconnected는 버려진다

    const c41 = await connect();
    const r41 = await register(c41, 41);
    assert.equal(r41.type, 'client.registered');
    const list = await waitFor(() => c41.messages.find((m) => m.type === 'client.list'));
    assert.deepEqual(list, {
        to: 41,
        from: 0,
        type: 'client.list',
        data: {
            clients: [
                { signature: 22, index: r22.data.index, state: 'connected' },
                { signature: 11, index: r11.data.index, state: 'connected' },
            ],
        },
    });
    const obs = await waitFor(() => c41.messages.find((m) => m.type === 'obs.input.status'));
    assert.deepEqual(obs, { to: 41, from: 121, type: 'obs.input.status', data: { state: 'disabled' } });
    const types = typesOf(c41);
    assert.deepEqual(types.slice(0, 4), ['client.registered', 'chzzk.status', 'client.list', 'obs.input.status']);
    assert.equal(statusOf(c41).length, 0, '41 등록 전의 변경(31 등록·해제)은 쌓였다가 오지 않는다');
    assert.equal(c41.messages.filter((m) => m.type === 'client.list').length, 1, 'client.list는 한 번');
    Object.assign(shared, { c41, c11, c22, pending });
});

test('§5.10.3: 등록 완료 → client.status connected, 연결 종료 → disconnected reason closed (to 41, from 0)', async () => {
    const { c41 } = shared;
    const start = c41.messages.length;
    const c = await connect();
    const r = await register(c, 31);
    const connected = await waitFor(() => c41.messages.slice(start).find((m) => m.type === 'client.status'));
    assert.deepEqual(connected, { to: 41, from: 0, type: 'client.status', data: { signature: 31, index: r.data.index, state: 'connected' } });
    await closeClient(c);
    const disconnected = await waitFor(() => c41.messages.slice(start).filter((m) => m.type === 'client.status')[1]);
    assert.deepEqual(disconnected, { to: 41, from: 0, type: 'client.status', data: { signature: 31, index: r.data.index, state: 'disconnected', reason: 'closed' } });
});

test('§5.10.4: 등록 전에 끊긴 연결, 404로 거부된 등록, 409로 거부된 두 번째 41은 알리지 않는다', async () => {
    const { c41, pending } = shared;
    const start = c41.messages.length;
    await closeClient(pending);
    const bad = await connect();
    assert.equal((await register(bad, 99)).data.code, 404);
    await closeClient(bad);
    const second = await connect();
    assert.equal((await register(second, 41)).data.code, 409);
    await closeClient(second);
    await sleep(100);
    assert.deepEqual(c41.messages.slice(start).filter((m) => m.type === 'client.status'), []);
});

test('§5.10.3·§5.6d·§5.6c: pong 없으면 delay, pong이 오면 connected, 미응답 5회면 disconnected reason ping_timeout', async () => {
    const { c41 } = shared;
    const c = await connect({ autoPong: false });
    const r = await register(c, 31);
    await sleep(50);
    const start = c41.messages.length;

    await pingRound(); // 첫 ping
    await pingRound(); // 다음 ping까지 pong 없음 → delay
    const delay = await waitFor(() => c41.messages.slice(start).find((m) => m.type === 'client.status' && m.data.index === r.data.index));
    assert.deepEqual(delay.data, { signature: 31, index: r.data.index, state: 'delay' });

    c.ws.pong(); // 지연 해소
    const resolved = await waitFor(() => c41.messages.slice(start).filter((m) => m.type === 'client.status' && m.data.index === r.data.index)[1]);
    assert.deepEqual(resolved.data, { signature: 31, index: r.data.index, state: 'connected' });

    for (let i = 0; i < 6; i += 1) await pingRound(); // ping 1회 + 미응답 5회
    await waitFor(() => c.closed);
    const all = await waitFor(() => {
        const list = c41.messages.slice(start).filter((m) => m.type === 'client.status' && m.data.index === r.data.index);
        return list.length >= 4 ? list : null;
    });
    assert.deepEqual(all.map((m) => m.data.state), ['delay', 'connected', 'delay', 'disconnected']);
    assert.deepEqual(all[3].data, { signature: 31, index: r.data.index, state: 'disconnected', reason: 'ping_timeout' });
});

test('§5.10.2: 41이 새로 등록하면 그때의 상태(delay 포함)로 목록을 받는다', async () => {
    const { c41 } = shared;
    // pong을 하지 않는 연결을 새로 만들어 delay 상태로 둔다
    const slow = await connect({ autoPong: false });
    const r = await register(slow, 22);
    await sleep(50);
    await pingRound();
    await pingRound();
    await waitFor(() => c41.messages.find((m) => m.type === 'client.status' && m.data.index === r.data.index && m.data.state === 'delay'));
    await closeClient(c41);
    const n41 = await connect();
    await register(n41, 41);
    const list = await waitFor(() => n41.messages.find((m) => m.type === 'client.list'));
    const byIndex = Object.fromEntries(list.data.clients.map((x) => [x.index, x]));
    assert.equal(byIndex[r.data.index].state, 'delay');
    const indexes = list.data.clients.map((x) => x.index);
    assert.deepEqual([...indexes].sort((a, b) => a - b), indexes, '번호 오름차순');
    assert.ok(list.data.clients.every((x) => x.signature !== 41));
    assert.ok(indexes.length >= 3); // 11, 22(기존), 22(slow)
    shared.c41 = n41;
});

test('§5.10.5: 서버 종료(§2.6d) 때는 client.status를 보내지 않는다', async () => {
    const { c41 } = shared;
    const start = c41.messages.length;
    StopAccepting();
    await CloseAllClients();
    await sleep(100);
    assert.deepEqual(c41.messages.slice(start).filter((m) => m.type === 'client.status'), []);
});

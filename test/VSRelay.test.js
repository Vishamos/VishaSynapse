'use strict';
// 명세 02 중계 서버 통합 테스트: 실제 VSServer를 기본이 아닌 빈 포트에 띄우고 루프백 WebSocket 클라이언트로 확인한다.
// 범위: §5.5(등록), §6.2·§6.4·§6.12(형식·에러), §4.1·§5.1(같은 시그니처 모두), §5.9(41), §2.6b·§2.6c(server.shutdown),
//       §5.9.8∼5.9.10(config.get/set), §6.13(log), §7.1.3a(41 등록 직후 chzzk.status), §2.6d ①③
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

// Data.js는 require 시점에 LOCALAPPDATA로 설정 파일 경로를 정하므로 먼저 임시 폴더로 바꾼다
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-relay-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');
const { serverEvents } = require('../VishaSynapse/VSServerData');
const ChzzkStatus = require('../Chzzk/ChzzkStatus');

const configPath = path.join(tmpRoot, 'VishaSTD/server', 'config.json');

let port = 0;
const openClients = new Set();
let shutdownCount = 0;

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

function connect() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        const c = { ws, messages: [], cursor: 0, closed: null };
        ws.on('message', (data, isBinary) => {
            if (isBinary) {
                c.messages.push({ binary: Buffer.from(data) });
                return;
            }
            const text = data.toString('utf8');
            let json = null;
            try {
                json = JSON.parse(text);
            } catch {
                json = null;
            }
            c.messages.push({ text, json });
        });
        ws.on('close', (code, reason) => {
            c.closed = { code, reason: reason.toString() };
            openClients.delete(c);
        });
        ws.once('open', () => {
            openClients.add(c);
            resolve(c);
        });
        ws.once('error', reject);
    });
}

function send(c, value) {
    c.ws.send(typeof value === 'string' ? value : JSON.stringify(value));
}

// cursor 뒤에서 조건에 맞는 JSON을 기다리고 cursor를 그 뒤로 옮긴다
async function expectJson(c, pred, ms) {
    const found = await waitFor(() => {
        for (let i = c.cursor; i < c.messages.length; i += 1) {
            const m = c.messages[i];
            if (m.json && pred(m.json)) return { i, json: m.json };
        }
        return null;
    }, ms);
    c.cursor = found.i + 1;
    return found.json;
}

// 서버가 먼저 보내는 알림(로그 §6.13, 연결 상태 §5.10)을 뺀 응답만 본다
const NOTICE_TYPES = new Set(['log', 'client.list', 'client.status']);
const notLog = (m) => !NOTICE_TYPES.has(m.type);

function jsonSince(c, start, pred) {
    return c.messages.slice(start).filter((m) => m.json && pred(m.json)).map((m) => m.json);
}

const isError = (code) => (m) => m.type === 'error' && m.data && m.data.code === code;

async function register(c, signature) {
    send(c, { to: 0, from: signature, type: 'client.register', data: '' });
    return expectJson(c, (m) => m.type === 'client.registered' || m.type === 'error');
}

// 앞에서 보낸 것에 대한 응답이 없었음을 확인할 때 쓰는 탐침: 등록된 연결에서 404를 받는 메시지 (§6.12d, 22는 비워 둠)
async function probe(c, from) {
    send(c, { to: 22, from, data: 'probe' });
    return expectJson(c, isError(404));
}

async function closeClient(c) {
    if (c.closed) return;
    c.ws.close();
    await waitFor(() => c.closed);
    await sleep(100); // 서버 쪽 'close' 처리 대기
}

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    assert.ok(await Data.loadData(), '임시 폴더에 기본 config.json 생성');
    ChzzkStatus.Init();
    serverEvents.on('shutdown', () => {
        shutdownCount += 1;
    });
    port = await freePort();
    await SocketServer(port);
});

after(async () => {
    StopAccepting();
    await CloseAllClients();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// 테스트 사이에서 함께 쓰는 연결
const shared = {};

test('§5.5a∼5.5c, §6.10: 등록하면 client.registered(to=자기, from=0, data.index)를 받고 번호는 시그니처와 관계없이 하나로 늘며 재사용하지 않는다', async () => {
    shared.c11 = await connect();
    const r11 = await register(shared.c11, 11);
    assert.equal(r11.type, 'client.registered');
    assert.equal(r11.to, 11);
    assert.equal(r11.from, 0);
    assert.ok(Number.isInteger(r11.data.index) && r11.data.index >= 1);

    const tmp = await connect();
    const r21 = await register(tmp, 21);
    assert.equal(r21.to, 21);
    assert.equal(r21.data.index, r11.data.index + 1);
    await closeClient(tmp);

    shared.c21a = await connect();
    const r21a = await register(shared.c21a, 21);
    assert.equal(r21a.data.index, r11.data.index + 2, '끊긴 번호를 재사용하지 않는다 (§5.5c)');
});

test('§5.5e, §6.10a: 등록 전 메시지는 401 not_registered이고 error에 to 키가 없다', async () => {
    const c = await connect();
    send(c, { to: 21, from: 11, data: 'x' });
    const e = await expectJson(c, notLog);
    assert.deepEqual(e, { from: 0, type: 'error', data: { code: 401, message: 'not_registered' } });
    assert.equal(Object.hasOwn(e, 'to'), false);
    await closeClient(c);
});

test('§5.5f, §6.10a: 표에 없는 시그니처로 등록하면 404(to 없음), 연결은 유지되어 다시 등록할 수 있다', async () => {
    const c = await connect();
    const e = await register(c, 99);
    assert.deepEqual(e, { from: 0, type: 'error', data: { code: 404, message: 'not_found' } });
    const ok = await register(c, 31);
    assert.equal(ok.type, 'client.registered');
    assert.equal(ok.to, 31);
    await closeClient(c);
});

test('§6.2a·§6.2b·§6.12: JSON 파싱 실패, to·from 누락·형식 오류, 서버 목적지의 type 누락, 대문자 키는 400 bad_request', async () => {
    const c = shared.c11;
    const bad = [
        'not json',
        '[1,2]',
        'null',
        JSON.stringify({ from: 11, data: 1 }),
        JSON.stringify({ to: 21, data: 1 }),
        JSON.stringify({ to: '21', from: 11 }),
        JSON.stringify({ to: 21, from: 11.5 }),
        JSON.stringify({ to: 0, from: 11 }),
        JSON.stringify({ TO: 21, FROM: 11, TYPE: 'x' }),
        JSON.stringify({ to: 21, from: 11, type: 5 }),
    ];
    for (const text of bad) {
        send(c, text);
        const e = await expectJson(c, notLog);
        assert.deepEqual(e, { to: 11, from: 0, type: 'error', data: { code: 400, message: 'bad_request' } }, text);
    }
    assert.equal(c.closed, null, '연결은 유지된다');
});

test('§4.1, §5.1, §5.2, §6.7: 중계 JSON은 같은 시그니처로 등록된 클라이언트 모두에게 받은 그대로 간다', async () => {
    shared.c21b = await connect();
    await register(shared.c21b, 21);
    const text = '{"to":21, "from":11,  "type":"face.data", "data":{"a":[1,2,3]}}';
    const startA = shared.c21a.messages.length;
    const startB = shared.c21b.messages.length;
    send(shared.c11, text);
    await waitFor(() => shared.c21a.messages.slice(startA).some((m) => m.text === text));
    await waitFor(() => shared.c21b.messages.slice(startB).some((m) => m.text === text));
});

test('§6.4c: 중계 JSON의 from이 등록 시그니처와 다르면 전달하지 않고 400', async () => {
    const startA = shared.c21a.messages.length;
    send(shared.c11, { to: 21, from: 22, data: 'spoof' });
    const e = await expectJson(shared.c11, notLog);
    assert.equal(e.data.code, 400);
    await probe(shared.c11, 11);
    await sleep(50);
    assert.equal(jsonSince(shared.c21a, startA, (m) => m.data === 'spoof').length, 0);
});

test('§6.12d: 목적지에 연결된 클라이언트가 없거나 표에 없는 목적지면 404', async () => {
    send(shared.c11, { to: 22, from: 11, data: 1 });
    assert.equal((await expectJson(shared.c11, notLog)).data.code, 404);
    send(shared.c11, { to: 50, from: 11, data: 1 });
    assert.equal((await expectJson(shared.c11, notLog)).data.code, 404);
});

test('§6.12, §7.0.2, §7.1.6: 101·111·121 목적지와 0의 모르는 type은 501 not_implemented', async () => {
    for (const msg of [
        { to: 101, from: 11, type: 'chzzk.send', data: '' },
        { to: 111, from: 11, type: 'x', data: '' },
        { to: 121, from: 11, type: 'obs.scene.set', data: '' },
        { to: 0, from: 11, type: 'unknown.type', data: '' },
    ]) {
        send(shared.c11, msg);
        const e = await expectJson(shared.c11, notLog);
        assert.deepEqual(e.data, { code: 501, message: 'not_implemented' }, JSON.stringify(msg));
    }
});

test('§6.4, §6.4a: 바이너리 [to, from, …]는 목적지 모두에게 바꾸지 않고 전달된다', async () => {
    const payload = Buffer.from([21, 11, 0x01, 0xff, 0x00, 0x7f]);
    const startA = shared.c21a.messages.length;
    const startB = shared.c21b.messages.length;
    shared.c11.ws.send(payload);
    await waitFor(() => shared.c21a.messages.slice(startA).some((m) => m.binary && m.binary.equals(payload)));
    await waitFor(() => shared.c21b.messages.slice(startB).some((m) => m.binary && m.binary.equals(payload)));
});

test('§6.8a, §6.12b, §6.12d: 빈 버퍼·1바이트·서버 목적지·받을 대상 없는 바이너리는 에러 없이 버리고 연결은 유지된다', async () => {
    const c = shared.c11;
    const start = c.messages.length;
    for (const b of [Buffer.alloc(0), Buffer.from([21]), Buffer.from([0, 11, 1]), Buffer.from([101, 11, 1]), Buffer.from([22, 11, 1])]) {
        c.ws.send(b);
    }
    await probe(c, 11);
    assert.equal(jsonSince(c, start, isError(404)).length, 1, '탐침의 404 하나만 있어야 한다');
    assert.equal(jsonSince(c, start, (m) => m.type === 'error').length, 1);
    assert.equal(c.closed, null);
});

test('§6.12b, §5.5e: 등록 전 바이너리는 에러 없이 무시하고, 그 연결은 이어서 등록할 수 있다', async () => {
    const c = await connect();
    c.ws.send(Buffer.from([21, 0, 1, 2]));
    const r = await register(c, 22);
    assert.equal(r.type, 'client.registered', '앞의 바이너리에 대한 error 없이 바로 등록 응답');
    await closeClient(c);
});

test('§6.4a, §6.12a: 바이너리 from이 등록 시그니처와 다르면 1008 from_mismatch로 끊는다', async () => {
    const c = await connect();
    await register(c, 11);
    c.ws.send(Buffer.from([21, 22, 1]));
    await waitFor(() => c.closed);
    assert.deepEqual(c.closed, { code: 1008, reason: 'from_mismatch' });
});

test('§6.13 CLIENT_REREGISTER_IGNORED: 이미 등록한 연결의 재등록은 응답 없이 무시하고 원래 시그니처를 유지한다', async () => {
    const c = await connect();
    await register(c, 31);
    send(c, { to: 0, from: 21, type: 'client.register', data: '' });
    await probe(c, 31); // from 31이 통과(404)하면 여전히 31이다 (from이 21이었다면 400)
    assert.equal(jsonSince(c, 0, (m) => m.type === 'client.registered').length, 1);
    await closeClient(c);
});

test('§5.9.1, §6.13.5, §7.1.3a: 같은 PC의 41 등록 → client.registered, 쌓인 로그를 오래된 것부터, 그 뒤 chzzk.status', async () => {
    shared.c41 = await connect();
    const r = await register(shared.c41, 41);
    assert.equal(r.type, 'client.registered');
    assert.equal(r.to, 41);
    const status = await expectJson(shared.c41, (m) => m.type === 'chzzk.status');
    assert.deepEqual(status, { to: 41, from: 101, type: 'chzzk.status', data: { state: 'disabled' } });

    const logs = jsonSince(shared.c41, 0, (m) => m.type === 'log');
    const codes = logs.map((m) => m.data.code);
    assert.ok(codes.includes('SERVER_STARTED'), '41 등록 전 로그(SERVER_STARTED)가 쌓였다가 온다');
    assert.ok(codes.indexOf('SERVER_STARTED') < codes.indexOf('CLIENT_CONNECTED'), '오래된 것부터');
    const times = logs.map((m) => m.data.time);
    assert.deepEqual([...times].sort((a, b) => a - b), times, 'time 오름차순');
    const registeredIdx = shared.c41.messages.findIndex((m) => m.json && m.json.type === 'client.registered');
    const statusIdx = shared.c41.messages.findIndex((m) => m.json && m.json.type === 'chzzk.status');
    assert.ok(registeredIdx < statusIdx, 'chzzk.status는 client.registered 뒤');
});

test('§6.13.1·§6.13.3: 로그는 {to:41, from:0, type:"log", data:{level, code, message, time}} 형식으로 실시간 전송된다', async () => {
    const start = shared.c41.messages.length;
    const before = Date.now();
    const c = await connect();
    const log = await waitFor(() => jsonSince(shared.c41, start, (m) => m.type === 'log' && m.data.code === 'CLIENT_CONNECTED')[0]);
    assert.equal(log.to, 41);
    assert.equal(log.from, 0);
    assert.deepEqual(Object.keys(log.data).sort(), ['code', 'level', 'message', 'time']);
    assert.equal(log.data.level, 'info');
    assert.equal(typeof log.data.message, 'string');
    assert.ok(Number.isInteger(log.data.time) && log.data.time >= before - 1000 && log.data.time <= Date.now() + 1000, 'time은 Unix 밀리초');
    await closeClient(c);
});

test('§5.9.3: 41이 이미 있으면 다른 연결의 41 등록은 409 conflict(to 없음), 연결 유지, 거부된 연결이 끊겨도 자동 종료 타이머 로그 없음', async () => {
    const start41 = shared.c41.messages.length;
    const c = await connect();
    const e = await register(c, 41);
    assert.deepEqual(e, { from: 0, type: 'error', data: { code: 409, message: 'conflict' } });
    assert.equal(c.closed, null);
    await closeClient(c);
    await waitFor(() => jsonSince(shared.c41, start41, (m) => m.type === 'log' && m.data.code === 'CLIENT_DISCONNECTED').length > 0);
    assert.equal(jsonSince(shared.c41, start41, (m) => m.type === 'log' && m.data.code === 'SERVER_CONTROLLER_LOST').length, 0);
});

test('§6.13.8: 같은 클라이언트·같은 코드의 CLIENT_ERROR_SENT는 10초 안에 한 번만 41로 간다(error 자체는 매번 보냄)', async () => {
    const c = await connect();
    const r = await register(c, 22);
    const label = `${r.data.index}번`;
    const start41 = shared.c41.messages.length;
    for (let i = 0; i < 3; i += 1) {
        send(c, 'bad json');
        assert.equal((await expectJson(c, notLog)).data.code, 400);
    }
    await sleep(100);
    const sent = jsonSince(shared.c41, start41, (m) => m.type === 'log' && m.data.code === 'CLIENT_ERROR_SENT' && m.data.message.includes(label));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].data.level, 'warn');
    await closeClient(c);
});

test('§2.6b·§2.6c: server.shutdown은 41이 아니면 403(연결 유지), 41이 from을 다르게 보내면 400(§6.4c-1), 등록 전은 401', async () => {
    const before = shutdownCount;
    send(shared.c11, { to: 0, from: 11, type: 'server.shutdown', data: '' });
    assert.deepEqual((await expectJson(shared.c11, notLog)).data, { code: 403, message: 'forbidden' });
    assert.equal(shared.c11.closed, null);

    send(shared.c41, { to: 0, from: 11, type: 'server.shutdown', data: '' });
    assert.deepEqual((await expectJson(shared.c41, notLog)).data, { code: 400, message: 'bad_request' });

    const c = await connect();
    send(c, { to: 0, from: 41, type: 'server.shutdown', data: '' });
    assert.equal((await expectJson(c, notLog)).data.code, 401);
    await closeClient(c);
    assert.equal(shutdownCount, before);
});

test('§2.6b: 같은 PC에서 41로 등록한 연결의 server.shutdown은 종료 요청(shutdown 이벤트)이 된다', async () => {
    const before = shutdownCount;
    send(shared.c41, { to: 0, from: 41, type: 'server.shutdown', data: '' });
    await waitFor(() => shutdownCount === before + 1);
});

test('§5.9.8·§5.9.9: config.get은 41에게 ControllerShutdownMinutes 하나만 답하고, 41이 아니면 403', async () => {
    send(shared.c41, { to: 0, from: 41, type: 'config.get', data: '' });
    const r = await expectJson(shared.c41, notLog);
    assert.deepEqual(r, { to: 41, from: 0, type: 'config.get', data: { ControllerShutdownMinutes: 10 } });

    send(shared.c11, { to: 0, from: 11, type: 'config.get', data: '' });
    assert.equal((await expectJson(shared.c11, notLog)).data.code, 403);
    send(shared.c11, { to: 0, from: 11, type: 'config.set', data: { ControllerShutdownMinutes: 1 } });
    assert.equal((await expectJson(shared.c11, notLog)).data.code, 403);
});

test('§5.9.8·§5.9.9: config.set은 값을 적용·저장하고 현재 값을 답한다. 다른 키는 무시하고 답에도 넣지 않는다', async () => {
    const fileBefore = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    send(shared.c41, { to: 0, from: 41, type: 'config.set', data: { ControllerShutdownMinutes: 3, SocketPort: 1234, Chzzk: { ClientId: 'dummy' } } });
    const r = await expectJson(shared.c41, notLog);
    assert.deepEqual(r, { to: 41, from: 0, type: 'config.get', data: { ControllerShutdownMinutes: 3 } });
    const file = await waitFor(() => {
        const f = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        return f.ControllerShutdownMinutes === 3 ? f : null;
    });
    assert.equal(file.SocketPort, fileBefore.SocketPort);
    assert.deepEqual(file.Chzzk, fileBefore.Chzzk);
});

test('§5.9.5·§5.9.10: 잘못된 값(0 미만, 소수, 숫자 아님)은 400 뒤 현재 값(바뀌지 않음)을 config.get 형식으로 답한다', async () => {
    for (const value of [-1, 1.5, '5', null, true, [], {}]) {
        send(shared.c41, { to: 0, from: 41, type: 'config.set', data: { ControllerShutdownMinutes: value } });
        const e = await expectJson(shared.c41, notLog);
        assert.deepEqual(e, { to: 41, from: 0, type: 'error', data: { code: 400, message: 'bad_request' } }, JSON.stringify(value));
        const r = await expectJson(shared.c41, notLog);
        assert.deepEqual(r.data, { ControllerShutdownMinutes: 3 }, JSON.stringify(value));
        assert.equal(r.type, 'config.get');
    }
    await sleep(50);
    assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).ControllerShutdownMinutes, 3);
});

test('§5.9.10: 연달아 온 config.set은 순서대로 저장되어 마지막 값이 파일에 남는다', async () => {
    for (let v = 1; v <= 20; v += 1) {
        send(shared.c41, { to: 0, from: 41, type: 'config.set', data: { ControllerShutdownMinutes: v } });
    }
    for (let v = 1; v <= 20; v += 1) {
        const r = await expectJson(shared.c41, notLog);
        assert.equal(r.data.ControllerShutdownMinutes, v);
    }
    await waitFor(() => {
        try {
            return JSON.parse(fs.readFileSync(configPath, 'utf8')).ControllerShutdownMinutes === 20;
        } catch {
            return false;
        }
    });
    await sleep(100);
    assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).ControllerShutdownMinutes, 20);
});

test('§5.9.3·§5.9.4·§5.9.7·§5.9.10: 값이 0이면 41이 끊겨도 SERVER_CONTROLLER_LOST 없음, 1 이상이면 끊김 때 남고 다음 41에게 간다', async () => {
    send(shared.c41, { to: 0, from: 41, type: 'config.set', data: { ControllerShutdownMinutes: 0 } });
    await expectJson(shared.c41, (m) => m.type === 'config.get');
    await closeClient(shared.c41);

    // 기존 41이 끊기면 새 41 등록을 받는다 (§5.9.3)
    const next = await connect();
    const r = await register(next, 41);
    assert.equal(r.type, 'client.registered');
    await expectJson(next, (m) => m.type === 'chzzk.status');
    assert.equal(jsonSince(next, 0, (m) => m.type === 'log' && m.data.code === 'SERVER_CONTROLLER_LOST').length, 0);

    send(next, { to: 0, from: 41, type: 'config.set', data: { ControllerShutdownMinutes: 7 } });
    await expectJson(next, (m) => m.type === 'config.get');
    await closeClient(next);

    shared.c41 = await connect();
    await register(shared.c41, 41);
    await expectJson(shared.c41, (m) => m.type === 'chzzk.status');
    const lost = jsonSince(shared.c41, 0, (m) => m.type === 'log' && m.data.code === 'SERVER_CONTROLLER_LOST');
    assert.equal(lost.length, 1);
    assert.equal(lost[0].data.level, 'warn');
    assert.match(lost[0].data.message, /7/, '남은 시간을 message에');
});

test('§2.6d ①③: 종료 시 새 접속을 받지 않고, 모든 연결을 1001 server_shutdown으로 끊는다', async () => {
    const unregistered = await connect();
    const clients = [...openClients];
    assert.ok(clients.length >= 4);
    StopAccepting();
    await assert.rejects(connect());
    await CloseAllClients();
    for (const c of clients) {
        await waitFor(() => c.closed);
        assert.deepEqual(c.closed, { code: 1001, reason: 'server_shutdown' });
    }
    assert.ok(unregistered.closed);
});

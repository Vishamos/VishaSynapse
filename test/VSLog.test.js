'use strict';
// 명세 02 §6.13 서버 로그 → 컨트롤러(41): 형식, 41 여러 개, 41 없을 때 100건 보관과 순서, 전송 실패 처리, 콘솔 문장 분리
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-log-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { Log, LogCode } = require('../VishaSynapse/VSLog');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');

// 등록된 41 흉내 (VSLog는 시그니처 목록에서 41을 찾아 socket.send만 쓴다)
function fakeController({ failSend = false } = {}) {
    const sent = [];
    const socket = {
        readyState: WebSocket.OPEN,
        send(text, cb) {
            sent.push(JSON.parse(text));
            if (typeof cb === 'function') cb(failSend ? Object.assign(new Error('x'), { code: 'EPIPE' }) : undefined);
        },
    };
    return { socket, signature: 41, sent };
}

const added = [];
function add(client) {
    AddRegistered(client);
    added.push(client);
    return client;
}

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

beforeEach(() => {
    for (const c of added.splice(0)) RemoveClient(c);
    console.log.mock.resetCalls();
    console.warn.mock.resetCalls();
    console.error.mock.resetCalls();
});

after(() => {
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§6.13.5: 41이 없을 때 로그는 최근 100건만 남고, 41이 생기면 오래된 것부터 보낸 뒤 실시간 로그가 이어진다', () => {
    for (let i = 0; i < 150; i += 1) Log.Info(LogCode.CLIENT_CONNECTED, `m${i}`);
    const c41 = add(fakeController());
    Log.Info(LogCode.CLIENT_REGISTERED, 'now');
    assert.equal(c41.sent.length, 101);
    assert.deepEqual(c41.sent.slice(0, 100).map((m) => m.data.message), Array.from({ length: 100 }, (_, k) => `m${k + 50}`));
    assert.equal(c41.sent[100].data.message, 'now');
    // 한 번 보낸 것은 다시 보내지 않는다
    Log.Info(LogCode.CLIENT_REGISTERED, 'next');
    assert.equal(c41.sent.length, 102);
});

test('§6.13.1·§6.13.3: 형식 {to:41, from:0, type:log, data:{level, code, message, time}}, level은 error·warn·info', () => {
    const c41 = add(fakeController());
    const t0 = Date.now();
    Log.Error(LogCode.CLIENT_SOCKET_ERROR, 'e');
    Log.Warn(LogCode.CLIENT_DELAY, 'w');
    Log.Info(LogCode.SERVER_STARTED, 'i');
    assert.equal(c41.sent.length, 3);
    for (const m of c41.sent) {
        assert.equal(m.to, 41);
        assert.equal(m.from, 0);
        assert.equal(m.type, 'log');
        assert.deepEqual(Object.keys(m.data).sort(), ['code', 'level', 'message', 'time']);
        assert.ok(Number.isInteger(m.data.time) && m.data.time >= t0 && m.data.time <= Date.now());
    }
    assert.deepEqual(c41.sent.map((m) => [m.data.level, m.data.code, m.data.message]), [
        ['error', 'CLIENT_SOCKET_ERROR', 'e'],
        ['warn', 'CLIENT_DELAY', 'w'],
        ['info', 'SERVER_STARTED', 'i'],
    ]);
    assert.equal(console.error.mock.callCount(), 1);
    assert.equal(console.warn.mock.callCount(), 1);
    assert.equal(console.log.mock.callCount(), 1);
});

test('§6.13.1: 41이 여러 개면 모두에게 보낸다', () => {
    const a = add(fakeController());
    const b = add(fakeController());
    Log.Info(LogCode.SERVER_STARTED, 'x');
    assert.equal(a.sent.length, 1);
    assert.equal(b.sent.length, 1);
});

test('§6.13.3·§6.13.4: 콘솔에만 보일 문장(consoleText)을 따로 주면 41에는 message만 간다', () => {
    const c41 = add(fakeController());
    Log.Warn(LogCode.CHZZK_AUTH_REQUIRED, '안내 문구', '콘솔 전용 https://example.invalid/?state=dummy');
    assert.equal(c41.sent[0].data.message, '안내 문구');
    assert.ok(!JSON.stringify(c41.sent[0]).includes('example.invalid'));
    assert.equal(console.warn.mock.calls[0].arguments[0], '콘솔 전용 https://example.invalid/?state=dummy');
});

test('§6.13.6: 41로 보내다 실패하면 콘솔에만 쓰고 41로 다시 보내지 않는다', () => {
    const c41 = add(fakeController({ failSend: true }));
    Log.Info(LogCode.SERVER_STARTED, 'x');
    assert.equal(c41.sent.length, 1, '실패 로그를 41로 또 보내지 않는다');
    assert.equal(console.error.mock.callCount(), 1);
    assert.match(String(console.error.mock.calls[0].arguments[0]), /EPIPE/);
});

test('41의 소켓이 열려 있지 않으면 보내지 않는다(예외 없음)', () => {
    const c41 = add(fakeController());
    c41.socket.readyState = WebSocket.CLOSING;
    assert.doesNotThrow(() => Log.Info(LogCode.SERVER_STARTED, 'x'));
    assert.equal(c41.sent.length, 0);
});

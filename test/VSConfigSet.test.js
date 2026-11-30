'use strict';
// Relay-9 보충 (명세 02 §5.9.5·§5.9.8∼5.9.10): config.set의 data 형식·경계값과 저장 순서 (가짜 연결 객체, 임시 config.json)
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-configset-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { HandleMessage } = require('../VishaSynapse/VSHandler');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');
const { ClientStatus } = require('../VishaSynapse/VSServerCommand');

const configPath = path.join(tmpRoot, 'VishaSTD/server', 'config.json');
const readFile = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));

// 같은 PC에서 41로 등록된 연결 (VSServer.CreateClient와 같은 모양)
function controller() {
    const sent = [];
    return {
        socket: {
            readyState: WebSocket.OPEN,
            send(text, cb) {
                sent.push(JSON.parse(text));
                if (typeof cb === 'function') cb();
            },
            close() {},
        },
        sent,
        remoteAddress: '127.0.0.1',
        status: ClientStatus.CONNECTED,
        signature: 41,
        index: 1,
        registerTimer: null,
        errorLogs: new Map(),
    };
}

let c41;
const replies = () => c41.sent.filter((m) => m.type !== 'log');
function set(data) {
    const start = replies().length;
    HandleMessage(c41, Buffer.from(JSON.stringify({ to: 0, from: 41, type: 'config.set', data })), false);
    return replies().slice(start);
}
const BAD = { to: 41, from: 0, type: 'error', data: { code: 400, message: 'bad_request' } };
const current = (v) => ({ to: 41, from: 0, type: 'config.get', data: { ControllerShutdownMinutes: v } });

before(async () => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    assert.ok(await Data.loadData());
});

beforeEach(async () => {
    if (c41) RemoveClient(c41);
    c41 = controller();
    AddRegistered(c41);
    Data.current.ControllerShutdownMinutes = 10;
    await Data.saveData(Data.current);
});

after(() => {
    RemoveClient(c41);
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.9.5·§5.9.8: 0은 유효한 값이다(자동 종료 안 함). 적용·저장하고 현재 값 0을 답한다', async () => {
    assert.deepEqual(set({ ControllerShutdownMinutes: 0 }), [current(0)]);
    await Data.saveData(Data.current); // 앞 저장이 끝날 때까지 기다리는 용도
    assert.equal(readFile().ControllerShutdownMinutes, 0);
    assert.equal(Data.controllerShutdownMinutes(), 0);
});

test('§5.9.5: 1(최소 양수)과 큰 정수도 정수면 받아 저장한다', async () => {
    for (const v of [1, 1440, 100000]) {
        assert.deepEqual(set({ ControllerShutdownMinutes: v }), [current(v)], String(v));
    }
    await Data.saveData(Data.current);
    assert.equal(readFile().ControllerShutdownMinutes, 100000);
});

test('§5.9.10: 소수(0.5·2.5)·0 미만(-1)·숫자 아님(문자열·NaN 대신 null)은 400 뒤 바뀌지 않은 현재 값을 답한다', async () => {
    for (const v of [0.5, 2.5, -1, -0.5, '10', null, false]) {
        assert.deepEqual(set({ ControllerShutdownMinutes: v }), [BAD, current(10)], JSON.stringify(v));
    }
    await Data.saveData(Data.current);
    assert.equal(readFile().ControllerShutdownMinutes, 10);
});

test('§5.9.9: data에 다루는 항목이 없으면(빈 객체, 다른 키만) 에러 없이 현재 값을 답하고 파일의 다른 키도 바꾸지 않는다', async () => {
    const before = readFile();
    assert.deepEqual(set({}), [current(10)]);
    assert.deepEqual(set({ SocketPort: 1, Chzzk: { ClientId: 'dummy' } }), [current(10)]);
    await Data.saveData(Data.current);
    assert.deepEqual(readFile(), before);
});

test('§5.9.8·§6.12: data가 객체가 아니면(빈 문자열, null, 배열, 숫자) 400 뒤 현재 값을 답한다', () => {
    for (const data of ['', null, [], 5]) {
        assert.deepEqual(set(data), [BAD, current(10)], JSON.stringify(data));
    }
});

test('§5.9.10: 같은 틱에 연달아 온 config.set 50건은 순서대로 저장되어 파일에 마지막 값(50)이 남고 JSON이 깨지지 않는다', async () => {
    for (let v = 1; v <= 50; v += 1) set({ ControllerShutdownMinutes: v });
    assert.deepEqual(replies().map((m) => m.data.ControllerShutdownMinutes), Array.from({ length: 50 }, (_, k) => k + 1));
    await Data.saveData(Data.current);
    assert.equal(readFile().ControllerShutdownMinutes, 50);
});

test('§5.9.10: 잘못된 값과 올바른 값이 섞여 와도 올바른 값만 적용되고 마지막 올바른 값이 남는다', async () => {
    const r = [...set({ ControllerShutdownMinutes: 3 }), ...set({ ControllerShutdownMinutes: 1.5 }), ...set({ ControllerShutdownMinutes: 4 }), ...set({ ControllerShutdownMinutes: -2 })];
    assert.deepEqual(r, [current(3), BAD, current(3), current(4), BAD, current(4)]);
    await Data.saveData(Data.current);
    assert.equal(readFile().ControllerShutdownMinutes, 4);
});

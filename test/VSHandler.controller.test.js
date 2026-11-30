'use strict';
// 명세 02 §5.9.4∼5.9.7·§5.9.10 컨트롤러 부재 자동 종료 타이머. 시간은 mock.timers로 앞당긴다(실제로 기다리지 않음).
// "41이 끊겼을 때 OnControllerLost를 부른다"는 VSServer 쪽이며 test/VSRelay.test.js에서 확인한다.
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-ctl-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { HandleMessage, OnControllerLost, CancelControllerTimer } = require('../VishaSynapse/VSHandler');
const { AddRegistered, RemoveClient, serverEvents } = require('../VishaSynapse/VSServerData');
const { ClientStatus } = require('../VishaSynapse/VSServerCommand');

const MINUTE = 60 * 1000;
const MAX_TIMER_MS = 2147483647;

function fakeClient(registered = null) {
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
        status: registered === null ? ClientStatus.CONNECTING : ClientStatus.CONNECTED,
        signature: registered,
        index: registered === null ? null : 800,
        registerTimer: null,
        errorLogs: new Map(),
    };
}

let shutdowns = 0;
const onShutdown = () => {
    shutdowns += 1;
};
const added = [];
let watcher = null;

// 로그 관찰: 41 목록에 가짜 연결을 넣어 둔다
function watch() {
    watcher = fakeClient(41);
    AddRegistered(watcher);
    added.push(watcher);
}
// 관찰용 41을 빼서 "41이 없는" 상태로 만든다(새 41 등록을 409 없이 받기 위해)
function unwatch() {
    RemoveClient(watcher);
}
const codes = () => watcher.sent.filter((m) => m.type === 'log').map((m) => m.data.code);

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    serverEvents.on('shutdown', onShutdown);
});

beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    shutdowns = 0;
    for (const c of added.splice(0)) RemoveClient(c);
    Data.current = { ControllerShutdownMinutes: 10 };
    watch();
});

afterEach(() => {
    CancelControllerTimer();
    mock.timers.reset();
});

after(() => {
    serverEvents.off('shutdown', onShutdown);
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.9.4·§5.9.5·§5.9.7: 41이 끊기면 SERVER_CONTROLLER_LOST(warn, 남은 시간), 기본 10분 뒤 SERVER_AUTO_SHUTDOWN(info)과 종료 요청', () => {
    OnControllerLost();
    const lost = watcher.sent.find((m) => m.type === 'log' && m.data.code === 'SERVER_CONTROLLER_LOST');
    assert.ok(lost);
    assert.equal(lost.data.level, 'warn');
    assert.match(lost.data.message, /10/);
    mock.timers.tick(10 * MINUTE - 1);
    assert.equal(shutdowns, 0);
    assert.ok(!codes().includes('SERVER_AUTO_SHUTDOWN'));
    mock.timers.tick(1);
    assert.equal(shutdowns, 1);
    const auto = watcher.sent.find((m) => m.type === 'log' && m.data.code === 'SERVER_AUTO_SHUTDOWN');
    assert.equal(auto.data.level, 'info');
});

test('§5.9.4: 시간 안에 41이 다시 등록하면 타이머를 취소한다', () => {
    OnControllerLost();
    mock.timers.tick(5 * MINUTE);
    unwatch();
    const c = fakeClient();
    added.push(c);
    HandleMessage(c, Buffer.from(JSON.stringify({ to: 0, from: 41, type: 'client.register', data: '' })), false);
    assert.equal(c.sent[0].type, 'client.registered');
    mock.timers.tick(60 * MINUTE);
    assert.equal(shutdowns, 0);
});

test('§5.9.5·§5.9.10: 0이면 자동 종료하지 않고 SERVER_CONTROLLER_LOST도 남기지 않는다', () => {
    Data.current.ControllerShutdownMinutes = 0;
    OnControllerLost();
    mock.timers.tick(MAX_TIMER_MS);
    assert.equal(shutdowns, 0);
    assert.ok(!codes().includes('SERVER_CONTROLLER_LOST'));
});

test('§5.9.5: 파일 값이 잘못되면(소수·0 미만·숫자 아님) 기본 10분을 쓴다', () => {
    for (const bad of [1.5, -1, '3', null]) {
        Data.current.ControllerShutdownMinutes = bad;
        shutdowns = 0;
        OnControllerLost();
        mock.timers.tick(10 * MINUTE - 1);
        assert.equal(shutdowns, 0, String(bad));
        mock.timers.tick(1);
        assert.equal(shutdowns, 1, String(bad));
    }
});

test('§5.9.10: setTimeout 한도(약 24.8일)를 넘는 값은 한도로 줄인다', () => {
    Data.current.ControllerShutdownMinutes = 1_000_000;
    OnControllerLost();
    mock.timers.tick(MAX_TIMER_MS - 1);
    assert.equal(shutdowns, 0, '한도를 넘겨 바로 실행되지 않는다');
    mock.timers.tick(1);
    assert.equal(shutdowns, 1);
});

test('§5.9.10: 타이머가 도는 중 값이 바뀌어도 다시 계산하지 않고 다음 끊김부터 적용한다', () => {
    OnControllerLost();
    Data.current.ControllerShutdownMinutes = 1;
    mock.timers.tick(MINUTE);
    assert.equal(shutdowns, 0);
    mock.timers.tick(9 * MINUTE);
    assert.equal(shutdowns, 1);
    shutdowns = 0;
    OnControllerLost();
    mock.timers.tick(MINUTE);
    assert.equal(shutdowns, 1, '다음 끊김은 새 값(1분)');
});

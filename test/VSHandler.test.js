'use strict';
// 명세 02 VSHandler 단위 테스트(가짜 연결 객체): 루프백 판정(§2.6b, §5.9.1∼5.9.2), CLIENT_ERROR_SENT 10초 묶기(§6.13.8)
// 다른 PC에서 접속하는 경우는 테스트 안에서 실제로 만들 수 없어 접속 주소만 바꾼 가짜 연결로 확인한다.
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-handler-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { HandleMessage } = require('../VishaSynapse/VSHandler');
const { AddRegistered, RemoveClient, serverEvents } = require('../VishaSynapse/VSServerData');
const { ClientStatus } = require('../VishaSynapse/VSServerCommand');

const NON_LOOPBACK = '192.0.2.10'; // 문서용 예시 주소(TEST-NET-1)

function fakeSocket() {
    const sent = [];
    return {
        readyState: WebSocket.OPEN,
        sent,
        send(text, cb) {
            sent.push(typeof text === 'string' ? JSON.parse(text) : text);
            if (typeof cb === 'function') cb();
        },
        close() {},
    };
}

// VSServer.CreateClient와 같은 모양의 연결 객체
function fakeClient(remoteAddress, registered = null) {
    return {
        socket: fakeSocket(),
        remoteAddress,
        status: registered === null ? ClientStatus.CONNECTING : ClientStatus.CONNECTED,
        signature: registered,
        index: registered === null ? null : 900,
        registerTimer: null,
        errorLogs: new Map(),
    };
}

const added = [];
function track(client) {
    added.push(client);
    return client;
}

function deliver(client, value) {
    HandleMessage(client, Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), false);
}

const register = (client, signature) => deliver(client, { to: 0, from: signature, type: 'client.register', data: '' });

// 로그 관찰용 41 (등록 경로를 거치지 않고 목록에만 넣는다)
function observer() {
    const c = track(fakeClient('127.0.0.1', 41));
    AddRegistered(c);
    return c;
}

// label: 앞 테스트에서 41 없이 쌓인 로그가 관찰용 41에게 한꺼번에 오므로 대상 클라이언트 표시로 거른다
const logs = (c, code, label = '') => c.socket.sent.filter((m) => m.type === 'log' && m.data.code === code && m.data.message.includes(label));

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

beforeEach(() => {
    for (const c of added.splice(0)) RemoveClient(c);
});

afterEach(() => {
    mock.timers.reset();
});

after(() => {
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§5.9.2: 루프백이 아닌 연결의 41 등록은 403(to 없음), 등록하지 않고 연결을 유지해 다른 시그니처로 다시 등록할 수 있다', () => {
    const c = track(fakeClient(NON_LOOPBACK));
    register(c, 41);
    assert.deepEqual(c.socket.sent.at(-1), { from: 0, type: 'error', data: { code: 403, message: 'forbidden' } });
    assert.equal(c.signature, null);
    assert.equal(c.status, ClientStatus.CONNECTING);
    register(c, 11);
    assert.equal(c.socket.sent.at(-1).type, 'client.registered');
    assert.equal(c.signature, 11);
});

test('§2.6b·§5.9.1: 루프백 주소 127.0.0.1·::1·::ffff:127.0.0.1은 41로 등록할 수 있다', () => {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
        const c = track(fakeClient(address));
        register(c, 41);
        // 등록된 41은 자기 등록 로그도 받으므로 log가 아닌 응답만 본다
        const replies = c.socket.sent.filter((m) => m.type !== 'log');
        // §5.10.2: 41은 등록 직후 연결 상태 목록도 받는다
        assert.deepEqual(replies.map((m) => m.type), ['client.registered', 'client.list'], address);
        RemoveClient(c);
    }
});

test('§2.6b·§5.9.8: 41이더라도 접속 주소가 루프백이 아니면 server.shutdown·config.get·config.set은 403', () => {
    const c = track(fakeClient(NON_LOOPBACK, 41));
    let shutdowns = 0;
    const onShutdown = () => {
        shutdowns += 1;
    };
    serverEvents.on('shutdown', onShutdown);
    try {
        for (const type of ['server.shutdown', 'config.get', 'config.set']) {
            deliver(c, { to: 0, from: 41, type, data: type === 'config.set' ? { ControllerShutdownMinutes: 1 } : '' });
            assert.deepEqual(c.socket.sent.at(-1).data, { code: 403, message: 'forbidden' }, type);
        }
    } finally {
        serverEvents.off('shutdown', onShutdown);
    }
    assert.equal(shutdowns, 0);
});

test('§6.13.8: 같은 클라이언트·같은 코드는 10초에 한 번만 CLIENT_ERROR_SENT, 그 사이 건수는 다음 로그 message에 붙는다', () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const c41 = observer();
    const c = track(fakeClient('127.0.0.1', 11));
    deliver(c, 'bad');
    deliver(c, 'bad');
    deliver(c, 'bad');
    assert.equal(c.socket.sent.filter((m) => m.type === 'error').length, 3, 'error는 매번 보낸다');
    assert.equal(logs(c41, 'CLIENT_ERROR_SENT', '(11)').length, 1);

    mock.timers.tick(9_999);
    deliver(c, 'bad');
    assert.equal(logs(c41, 'CLIENT_ERROR_SENT', '(11)').length, 1, '10초 안');

    mock.timers.tick(2); // 첫 로그부터 10초 지남
    deliver(c, 'bad');
    const sent = logs(c41, 'CLIENT_ERROR_SENT', '(11)');
    assert.equal(sent.length, 2);
    assert.match(sent[1].data.message, /3/, '묶인 3건을 다음 로그 message에');
    assert.equal(sent[1].data.level, 'warn');
});

test('§6.13.8: 코드가 다르거나 클라이언트가 다르면 따로 센다', () => {
    mock.timers.enable({ apis: ['Date'], now: 5_000_000 });
    const c41 = observer();
    const a = track(fakeClient('127.0.0.1', 11));
    const b = track(fakeClient('127.0.0.1', 21));
    b.index = 901;
    deliver(a, 'bad');                              // 400
    deliver(a, { to: 22, from: 11, data: 1 });      // 404 (받을 대상 없음)
    deliver(b, 'bad');                              // 다른 클라이언트 400
    assert.equal(logs(c41, 'CLIENT_ERROR_SENT', '(11)').length, 2, '같은 클라이언트의 400과 404');
    assert.equal(logs(c41, 'CLIENT_ERROR_SENT', '(21)').length, 1, '다른 클라이언트');
});

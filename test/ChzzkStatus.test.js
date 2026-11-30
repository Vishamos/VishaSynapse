'use strict';
// 명세 01 §5.5·§7, 명세 02 §7.1.3a·§7.1.3b: chzzk.status(authUrl 포함)·chzzk.chat을 41 모두에게 보낸다
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-chzzk-status-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const ChzzkStatus = require('../Chzzk/ChzzkStatus');
const { AddRegistered, RemoveClient, serverEvents } = require('../VishaSynapse/VSServerData');

const URL_A = 'https://chzzk.naver.com/account-interlock?clientId=dummy&redirectUri=x&state=dummystatea';
const URL_B = 'https://chzzk.naver.com/account-interlock?clientId=dummy&redirectUri=x&state=dummystateb';

function fakeClient(signature) {
    const sent = [];
    return {
        signature,
        sent,
        socket: {
            readyState: WebSocket.OPEN,
            send(text, cb) {
                sent.push(JSON.parse(text));
                if (typeof cb === 'function') cb();
            },
        },
    };
}

const added = [];
function add(signature) {
    const c = fakeClient(signature);
    AddRegistered(c);
    added.push(c);
    return c;
}
const statuses = (c) => c.sent.filter((m) => m.type === 'chzzk.status');
const logs = (c) => c.sent.filter((m) => m.type === 'log');

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    ChzzkStatus.Init();
});

beforeEach(() => {
    for (const c of added.splice(0)) RemoveClient(c);
});

after(() => {
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('명세 01 §5.5: 처음 상태는 disabled', () => {
    assert.equal(ChzzkStatus.GetState(), 'disabled');
});

test('명세 01 §5.5·§7: 상태가 바뀌면 41 모두에게 {to:41, from:101, type:chzzk.status, data:{state}}, 같은 값이면 보내지 않는다', () => {
    const a = add(41);
    const b = add(41);
    const other = add(11);
    ChzzkStatus.SetState('disconnected');
    ChzzkStatus.SetState('disconnected');
    for (const c of [a, b]) {
        assert.deepEqual(statuses(c), [{ to: 41, from: 101, type: 'chzzk.status', data: { state: 'disconnected' } }]);
    }
    assert.equal(other.sent.length, 0, '41이 아닌 클라이언트에게는 보내지 않는다');
    const statusLog = logs(a).find((m) => m.data.code === 'CHZZK_STATUS');
    assert.ok(statusLog, '상태 변경 로그 CHZZK_STATUS');
    assert.match(statusLog.data.message, /disconnected/);
});

test('§7.1.3b: auth_required에서 URL이 없으면 authUrl 없이, URL이 만들어지면 authUrl을 넣어 다시 보낸다(새 URL마다)', () => {
    const a = add(41);
    ChzzkStatus.SetState('auth_required');
    assert.deepEqual(statuses(a).at(-1).data, { state: 'auth_required' });
    ChzzkStatus.SetAuthUrl(URL_A);
    assert.deepEqual(statuses(a).at(-1).data, { state: 'auth_required', authUrl: URL_A });
    ChzzkStatus.SetAuthUrl(URL_B);
    assert.deepEqual(statuses(a).at(-1).data, { state: 'auth_required', authUrl: URL_B });
    assert.equal(statuses(a).length, 3);
});

test('§7.1.3b·§6.13.4: 로그(41로 가는 log)에는 인증 URL이 들어가지 않는다', () => {
    const a = add(41);
    ChzzkStatus.SetState('disconnected');
    ChzzkStatus.SetState('auth_required');
    ChzzkStatus.SetAuthUrl(URL_A);
    for (const m of logs(a)) assert.ok(!JSON.stringify(m).includes('account-interlock'), m.data.code);
});

test('§7.1.3b: auth_required를 벗어나면 URL을 버린다(다음 auth_required에는 예전 URL을 보내지 않음)', () => {
    const a = add(41);
    ChzzkStatus.SetState('disconnected');
    ChzzkStatus.SetState('auth_required');
    ChzzkStatus.SetAuthUrl(URL_A);
    ChzzkStatus.SetState('connected');
    assert.deepEqual(statuses(a).at(-1).data, { state: 'connected' });
    ChzzkStatus.SetState('auth_required');
    assert.deepEqual(statuses(a).at(-1).data, { state: 'auth_required' });
});

test('§7.1.3a, 명세 01 §5.5: 41이 등록한 직후(registered 이벤트) 그 41에게만 지금 상태를 한 번 보낸다(authUrl 포함)', () => {
    ChzzkStatus.SetState('disconnected');
    ChzzkStatus.SetState('auth_required');
    ChzzkStatus.SetAuthUrl(URL_A);
    const existing = add(41);
    const newcomer = fakeClient(41);
    const notController = fakeClient(11);
    serverEvents.emit('registered', newcomer);
    serverEvents.emit('registered', notController);
    assert.deepEqual(newcomer.sent, [{ to: 41, from: 101, type: 'chzzk.status', data: { state: 'auth_required', authUrl: URL_A } }]);
    assert.equal(existing.sent.length, 0);
    assert.equal(notController.sent.length, 0);
});

test('명세 01 §7: 채팅은 41 모두에게 chzzk.chat(from 101)으로 data 그대로, 41이 없으면 버린다(예외 없음)', () => {
    const data = { nickname: 'n', role: 'common_user', content: 'hi', emojis: {}, time: 1764000000000 };
    assert.doesNotThrow(() => ChzzkStatus.ForwardChat(data));
    const a = add(41);
    const b = add(41);
    ChzzkStatus.ForwardChat(data);
    for (const c of [a, b]) {
        assert.deepEqual(c.sent.filter((m) => m.type === 'chzzk.chat'), [{ to: 41, from: 101, type: 'chzzk.chat', data }]);
    }
    assert.ok(!logs(a).some((m) => m.data.message.includes('hi')), '채팅 내용은 로그로 남기지 않는다');
});

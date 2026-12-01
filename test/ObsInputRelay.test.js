'use strict';
// 명세 02 §7.4.7∼7.4.15 OBS 입력 거르기·변환·Vishamos(11) 전송, 1분 건수 로그.
// input-overlay 연결 없이 Relay의 onMessage·onDisconnected 훅을 직접 부른다. 11·41은 가짜 연결이다.
// 이동 주기(1000/MouseMoveFps)와 1분 건수 로그는 setInterval을 mock.timers로 앞당긴다.
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-obsrelay-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');
const ObsInput = require('../ObsInput/ObsInput');
const { CreateRelay } = require('../ObsInput/ObsInputRelay');

const MINUTE = 60 * 1000;
const FRAME_MS = Math.ceil(1000 / 30); // MouseMoveFps 30 (§7.4.10)

let nextIndex = 900;
function fakeClient(signature) {
    const json = [];
    const binary = [];
    const client = {
        signature,
        index: nextIndex++,
        json,
        binary,
        socket: {
            readyState: WebSocket.OPEN,
            send(data, opts, cb) {
                if (Buffer.isBuffer(data)) binary.push(Buffer.from(data));
                else json.push(JSON.parse(data));
                const done = typeof opts === 'function' ? opts : cb;
                if (typeof done === 'function') done();
            },
        },
    };
    return client;
}

let watcher; // 41: 로그 관찰
let v1;
let v2; // 같은 시그니처 11 두 개 (§5.2: 모두에게)
const relays = [];

function makeRelay(settings = {}) {
    const relay = CreateRelay(ObsInput.ReadSettings({ Host: 'dummy', ...settings }));
    relays.push(relay);
    return relay;
}

const ev = (obj) => Buffer.from(JSON.stringify(obj));
const key = (type, keycode, rawcode, extra = {}) => ev({ event_type: type, keycode, rawcode, ...extra });
const btn = (type, button) => ev({ event_type: type, button, x: 1, y: 2 });
const move = (x, y, type = 'mouse_moved', extra = {}) => ev({ event_type: type, button: 0, x, y, ...extra });

// 1분 건수 로그를 강제로 한 번 돌리고 그 message를 돌려준다(0건이면 null)
function flushCount() {
    const before = watcher.json.length;
    mock.timers.tick(MINUTE);
    const log = watcher.json.slice(before).find((m) => m.type === 'log' && m.data.code === 'OBS_INPUT_COUNT');
    return log ? log.data : null;
}
function counts() {
    const data = flushCount();
    if (!data) return { sent: 0, dropped: 0 };
    const m = data.message.match(/송신: (\d+)건, 버림: (\d+)건/);
    assert.ok(m, data.message);
    return { sent: Number(m[1]), dropped: Number(m[2]) };
}

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    mock.timers.enable({ apis: ['setInterval'] });
    watcher = fakeClient(41);
    AddRegistered(watcher);
    ObsInput.Init();
});

beforeEach(() => {
    v1 = fakeClient(11);
    v2 = fakeClient(11);
    AddRegistered(v1);
    AddRegistered(v2);
    flushCount(); // 앞 테스트의 건수를 비운다
    watcher.json.length = 0;
});

afterEach(() => {
    for (const r of relays.splice(0)) r.Stop();
    RemoveClient(v1);
    RemoveClient(v2);
});

after(() => {
    RemoveClient(watcher);
    mock.timers.reset();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§7.4.8·§7.4.11: key_pressed/released → obs.input.key down/up (to 11, from 121, keycode·rawcode 그대로), 11 모두에게', () => {
    const r = makeRelay();
    r.onMessage(key('key_pressed', 83, 32, { event_source: 'gamepc', mask: 0, time: 1 }), false);
    r.onMessage(key('key_released', 83, 32), false);
    const expected = [
        { to: 11, from: 121, type: 'obs.input.key', data: { state: 'down', keycode: 83, rawcode: 32 } },
        { to: 11, from: 121, type: 'obs.input.key', data: { state: 'up', keycode: 83, rawcode: 32 } },
    ];
    assert.deepEqual(v1.json, expected);
    assert.deepEqual(v2.json, expected);
});

test('§7.4.8·§7.4.11: mouse_pressed/released → obs.input.mouse, mouse_wheel → obs.input.wheel(rotation·direction 그대로)', () => {
    const r = makeRelay();
    r.onMessage(btn('mouse_pressed', 1), false);
    r.onMessage(btn('mouse_released', 1), false);
    r.onMessage(ev({ event_type: 'mouse_wheel', rotation: -360, direction: 3, delta: 120, x: 5, y: 5 }), false);
    r.onMessage(ev({ event_type: 'mouse_wheel', rotation: 360, direction: 4 }), false);
    assert.deepEqual(v1.json, [
        { to: 11, from: 121, type: 'obs.input.mouse', data: { state: 'down', button: 1 } },
        { to: 11, from: 121, type: 'obs.input.mouse', data: { state: 'up', button: 1 } },
        { to: 11, from: 121, type: 'obs.input.wheel', data: { rotation: -360, direction: 3 } },
        { to: 11, from: 121, type: 'obs.input.wheel', data: { rotation: 360, direction: 4 } },
    ]);
});

test('§7.4.9: 이미 down인 키(rawcode 기준)·버튼의 반복 pressed는 보내지 않고, up 뒤 다시 누르면 보낸다', () => {
    const r = makeRelay();
    r.onMessage(key('key_pressed', 83, 32), false);
    r.onMessage(key('key_pressed', 83, 32), false);
    r.onMessage(key('key_pressed', 999, 32), false); // 같은 rawcode
    r.onMessage(key('key_pressed', 129, 13), false); // 다른 키
    r.onMessage(btn('mouse_pressed', 2), false);
    r.onMessage(btn('mouse_pressed', 2), false);
    r.onMessage(key('key_released', 83, 32), false);
    r.onMessage(key('key_pressed', 83, 32), false);
    assert.deepEqual(v1.json.map((m) => [m.type, m.data.state, m.data.rawcode ?? m.data.button]), [
        ['obs.input.key', 'down', 32],
        ['obs.input.key', 'down', 13],
        ['obs.input.mouse', 'down', 2],
        ['obs.input.key', 'up', 32],
        ['obs.input.key', 'down', 32],
    ]);
});

test('§7.4.8: key_typed·mouse_clicked·controller_*·모르는 event_type·event_type 없음은 버린다', () => {
    const r = makeRelay();
    for (const t of ['key_typed', 'mouse_clicked', 'controller_button_pressed', 'controller_axis', 'gamepad', 'KEY_PRESSED']) {
        r.onMessage(ev({ event_type: t, keycode: 1, rawcode: 1, button: 1, x: 1, y: 1 }), false);
    }
    r.onMessage(ev({ keycode: 1, rawcode: 1 }), false);
    assert.deepEqual(v1.json, []);
    assert.deepEqual(v1.binary, []);
});

test('§7.4.8·§7.4.16: JSON 파싱 실패·빈 데이터·바이너리·객체 아님·정수 아닌 필드는 버리고 예외 없이 이어서 처리한다', () => {
    const r = makeRelay();
    const bad = [
        [Buffer.from('{not json'), false],
        [Buffer.alloc(0), false],
        [Buffer.from([1, 2, 3]), true],
        [Buffer.from('null'), false],
        [Buffer.from('123'), false],
        [Buffer.from('"key_pressed"'), false],
        [key('key_pressed', '83', 32), false],
        [key('key_pressed', 83, 1.5), false],
        [ev({ event_type: 'key_pressed', keycode: 83 }), false],
        [ev({ event_type: 'key_released', rawcode: 32 }), false],
        [btn('mouse_pressed', null), false],
        [btn('mouse_released', '1'), false],
        [ev({ event_type: 'mouse_wheel', rotation: -360 }), false],
        [ev({ event_type: 'mouse_wheel', rotation: 'x', direction: 3 }), false],
        [move(2147483648, 0), false],
        [move(0, 1.5), false],
        [ev({ event_type: 'mouse_moved' }), false],
    ];
    for (const [data, isBinary] of bad) r.onMessage(data, isBinary);
    mock.timers.tick(FRAME_MS * 2);
    assert.deepEqual(v1.json, []);
    assert.deepEqual(v1.binary, []);
    r.onMessage(key('key_pressed', 83, 32), false);
    assert.equal(v1.json.length, 1, '버린 뒤에도 정상 이벤트는 보낸다');
});

test('§7.4.7: Source가 있으면 event_source가 다른(없는) 이벤트를 버리고, Source가 비면 거르지 않는다', () => {
    const r = makeRelay({ Source: 'gamepc' });
    r.onMessage(key('key_pressed', 1, 1, { event_source: 'streampc' }), false);
    r.onMessage(key('key_pressed', 2, 2), false);
    r.onMessage(key('key_pressed', 3, 3, { event_source: 'GAMEPC' }), false);
    r.onMessage(key('key_pressed', 4, 4, { event_source: 'gamepc' }), false);
    assert.deepEqual(v1.json.map((m) => m.data.rawcode), [4]);

    const open = makeRelay({ Source: '' });
    v1.json.length = 0;
    open.onMessage(key('key_pressed', 5, 5, { event_source: 'streampc' }), false);
    open.onMessage(key('key_pressed', 6, 6), false);
    assert.deepEqual(v1.json.map((m) => m.data.rawcode), [5, 6]);
});

test('§7.4.12: 이동은 12바이트 바이너리 [11, 121, 121, 1, x int32 LE, y int32 LE], 음수 좌표 그대로, 11 모두에게', () => {
    const r = makeRelay();
    r.onMessage(move(-1920, 1079), false);
    mock.timers.tick(FRAME_MS);
    const expected = Buffer.alloc(12);
    expected.writeUInt8(11, 0);
    expected.writeUInt8(121, 1);
    expected.writeUInt8(121, 2);
    expected.writeUInt8(1, 3);
    expected.writeInt32LE(-1920, 4);
    expected.writeInt32LE(1079, 8);
    assert.deepEqual(v1.binary, [expected]);
    assert.deepEqual(v2.binary, [expected]);
    assert.deepEqual(v1.json, [], '이동은 JSON으로 보내지 않는다');
});

test('§7.4.10: 한 주기(1000/MouseMoveFps) 안의 이동·드래그는 최신 좌표 하나만, 새 좌표가 없으면 보내지 않는다', () => {
    const r = makeRelay({ MouseMoveFps: 10 }); // 100ms
    r.onMessage(move(1, 1), false);
    r.onMessage(move(2, 2, 'mouse_dragged'), false);
    r.onMessage(move(3, 3), false);
    mock.timers.tick(99);
    assert.equal(v1.binary.length, 0, '주기 전에는 보내지 않는다');
    mock.timers.tick(1);
    assert.equal(v1.binary.length, 1);
    assert.deepEqual([v1.binary[0].readInt32LE(4), v1.binary[0].readInt32LE(8)], [3, 3]);
    mock.timers.tick(500);
    assert.equal(v1.binary.length, 1, '새 좌표가 없으면 보내지 않는다');
    r.onMessage(move(4, 5, 'mouse_dragged'), false);
    mock.timers.tick(100);
    assert.equal(v1.binary.length, 2);
    assert.deepEqual([v1.binary[1].readInt32LE(4), v1.binary[1].readInt32LE(8)], [4, 5]);
});

test('§7.4.13: 11이 없으면 키·버튼·휠·이동 모두 버리고(404 없음), 다시 연결되면 보낸다', () => {
    RemoveClient(v1);
    RemoveClient(v2);
    const r = makeRelay();
    r.onMessage(key('key_pressed', 83, 32), false);
    r.onMessage(btn('mouse_pressed', 1), false);
    r.onMessage(ev({ event_type: 'mouse_wheel', rotation: -360, direction: 3 }), false);
    r.onMessage(move(1, 1), false);
    mock.timers.tick(FRAME_MS);
    assert.deepEqual([v1.json, v1.binary, v2.json], [[], [], []]);
    assert.ok(!watcher.json.some((m) => m.type === 'error'));
    assert.deepEqual(counts(), { sent: 0, dropped: 4 });

    // 해석(구현 현황 OBS-2): down은 11에 실제로 보낸 것만 기록 → 11이 붙은 뒤 같은 키의 pressed는 down으로 간다
    AddRegistered(v1);
    r.onMessage(key('key_pressed', 83, 32), false);
    assert.deepEqual(v1.json.map((m) => m.data.state), ['down']);
});

test('§7.4.14: 끊기면 down으로 남은 키·버튼마다 up을 보내고 상태를 비운다(다시 누르면 down)', () => {
    const r = makeRelay();
    r.onMessage(key('key_pressed', 83, 32), false);
    r.onMessage(key('key_pressed', 129, 13), false);
    r.onMessage(key('key_released', 129, 13), false);
    r.onMessage(btn('mouse_pressed', 1), false);
    r.onMessage(btn('mouse_pressed', 3), false);
    v1.json.length = 0;
    r.onMessage(move(7, 7), false); // 못 보낸 이동은 보내지 않는다
    r.onDisconnected();
    mock.timers.tick(FRAME_MS * 3);
    const ups = v1.json.map((m) => `${m.type}:${m.data.state}:${m.data.rawcode ?? m.data.button}`).sort();
    assert.deepEqual(ups, ['obs.input.key:up:32', 'obs.input.mouse:up:1', 'obs.input.mouse:up:3'].sort());
    const keyUp = v1.json.find((m) => m.type === 'obs.input.key');
    assert.deepEqual(keyUp.data, { state: 'up', keycode: 83, rawcode: 32 });
    assert.deepEqual(v1.binary, []);
    v1.json.length = 0;
    r.onDisconnected();
    assert.deepEqual(v1.json, [], '두 번째 끊김에는 보낼 것이 없다');
    r.onMessage(key('key_pressed', 83, 32), false);
    assert.deepEqual(v1.json.map((m) => m.data.state), ['down']);
});

test('정상 종료(Stop, 해석): up을 보내지 않고 이동 타이머를 멈춘다', () => {
    const r = makeRelay();
    r.onMessage(key('key_pressed', 83, 32), false);
    r.onMessage(move(1, 1), false);
    v1.json.length = 0;
    r.Stop();
    mock.timers.tick(FRAME_MS * 3);
    assert.deepEqual(v1.json, []);
    assert.deepEqual(v1.binary, []);
});

test('§7.4.15(eb7ceb0 결정): 덮어쓴 이동 좌표·끊김/Stop 때 못 보낸 좌표는 버림에 넣지 않고, 그 밖의 버림(파싱 실패·반복 down·바이너리·지원 안 하는 이벤트·송출컴 입력)은 센다', () => {
    const r = makeRelay({ Source: 'gamepc' });
    const g = { event_source: 'gamepc' };
    // 송신 4: down, 휠, 이동 1(마지막 좌표), up
    r.onMessage(key('key_pressed', 83, 32, g), false);
    r.onMessage(ev({ event_type: 'mouse_wheel', rotation: -360, direction: 3, ...g }), false);
    for (let i = 0; i < 50; i += 1) r.onMessage(move(i, i, 'mouse_moved', g), false); // 49개는 덮임(버림에 안 셈)
    mock.timers.tick(FRAME_MS);
    r.onMessage(key('key_released', 83, 32, g), false);
    // 버림 6: 파싱 실패, 반복 down(앞에서 보낸 키를 다시 down 뒤 반복), 바이너리, key_typed, controller, 송출컴 입력
    r.onMessage(Buffer.from('{bad'), false);
    r.onMessage(key('key_pressed', 1, 1, g), false); // 송신 5
    r.onMessage(key('key_pressed', 1, 1, g), false); // 반복 → 버림
    r.onMessage(Buffer.from([0]), true);
    r.onMessage(ev({ event_type: 'key_typed', keycode: 1, rawcode: 1, ...g }), false);
    r.onMessage(ev({ event_type: 'controller_button_pressed', ...g }), false);
    r.onMessage(key('key_pressed', 2, 2, { event_source: 'streampc' }), false);
    // 못 보낸 이동 + 끊김: up 1건(rawcode 1)은 송신 6, 남은 이동 좌표는 세지 않음
    r.onMessage(move(99, 99, 'mouse_moved', g), false);
    r.onDisconnected();
    // Stop 때 못 보낸 좌표도 세지 않음
    r.onMessage(move(5, 5, 'mouse_moved', g), false);
    r.Stop();
    assert.deepEqual(counts(), { sent: 6, dropped: 6 });
});

test('§7.4.15: 1분 건수 로그는 OBS_INPUT_COUNT(info), 0건이면 쓰지 않고, 키 코드·좌표·event_source 이름을 쓰지 않는다', () => {
    assert.equal(flushCount(), null, '0건이면 로그 없음');
    const r = makeRelay({ Source: 'secret-pc-name' });
    r.onMessage(key('key_pressed', 12345, 54321, { event_source: 'secret-pc-name' }), false);
    r.onMessage(move(76543, 87654, 'mouse_moved', { event_source: 'secret-pc-name' }), false);
    mock.timers.tick(FRAME_MS);
    const log = flushCount();
    assert.ok(log);
    assert.equal(log.level, 'info');
    for (const s of ['12345', '54321', '76543', '87654', 'secret-pc-name']) assert.ok(!log.message.includes(s), s);
});

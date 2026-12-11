'use strict';
// config.json (명세 01 §4, 명세 02 §5.9.5·§5.9.10·§6.13.4): 기본값 채우기, 읽기 실패, ControllerShutdownMinutes 검사, 저장 순서, 저장 실패 로그
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-data-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const Data = require('../Data');
const { AddRegistered, RemoveClient } = require('../VishaSynapse/VSServerData');

const dir = path.join(tmpRoot, 'VishaSTD/server');
const configPath = path.join(dir, 'config.json');

function writeConfig(text) {
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(configPath, { recursive: true, force: true });
    fs.writeFileSync(configPath, text, 'utf8');
}
const readConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

beforeEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    Data.current = null;
});

after(() => {
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('명세 01 §4·명세 02 §7.4.3: 파일이 없으면 기본값으로 만들어 저장한다(SocketPort 4000, Chzzk 기본값, ObsInput 기본값, ControllerShutdownMinutes 10)', async () => {
    const data = await Data.loadData();
    const expected = {
        Chzzk: { ClientId: '', CallbackPort: 4100, RedirectUri: 'http://localhost:4100/chzzk/callback', ChannelId: '' },
        ObsInput: { Host: '', Port: 16899, Source: '', MouseMoveFps: 30 },
        SocketPort: 4000,
        ControllerShutdownMinutes: 10,
    };
    assert.deepEqual(data, expected);
    assert.deepEqual(readConfig(), expected);
    assert.equal(Data.current, data);
});

test('명세 01 §4: 빠진 항목만 기본값으로 채워 저장하고 있는 값은 그대로 둔다', async () => {
    writeConfig(JSON.stringify({ SocketPort: 4555, Chzzk: { ClientId: 'dummy-id' }, Extra: 1 }));
    const data = await Data.loadData();
    assert.equal(data.SocketPort, 4555);
    assert.equal(data.Chzzk.ClientId, 'dummy-id');
    assert.equal(data.Chzzk.CallbackPort, 4100);
    assert.equal(data.ControllerShutdownMinutes, 10);
    assert.equal(data.Extra, 1);
    assert.deepEqual(readConfig(), data);
});

test('명세 01 §5.1-2, 명세 02 §2.6f(3): 형식이 깨진 파일·객체가 아닌 JSON은 null(호출하는 쪽이 종료 코드 3)', async () => {
    for (const text of ['{ not json', '[]', '"text"', 'null', '']) {
        writeConfig(text);
        assert.equal(await Data.loadData(), null, JSON.stringify(text));
    }
});

test('§5.9.5: ControllerShutdownMinutes는 0 또는 1 이상 정수만 유효하다', () => {
    for (const v of [0, 1, 10, 1440]) assert.equal(Data.isValidControllerShutdownMinutes(v), true, String(v));
    for (const v of [-1, 1.5, 0.5, '5', null, undefined, NaN, Infinity, true, [], {}]) {
        assert.equal(Data.isValidControllerShutdownMinutes(v), false, String(v));
    }
});

test('§5.9.5·§5.9.10: 파일 값이 잘못되면 실제로 쓰는 값(config.get)은 기본값 10, 파일은 건드리지 않는다', async () => {
    for (const [fileValue, used] of [[1.5, 10], [-3, 10], ['5', 10], [null, 10], [0, 0], [3, 3]]) {
        writeConfig(JSON.stringify({ SocketPort: 4000, Chzzk: {}, ControllerShutdownMinutes: fileValue }));
        await Data.loadData();
        assert.equal(Data.controllerShutdownMinutes(), used, JSON.stringify(fileValue));
        assert.deepEqual(readConfig().ControllerShutdownMinutes, fileValue);
    }
});

test('§5.9.10: 연달아 저장하면 순서대로 처리되어 마지막 값이 남고 파일이 깨지지 않는다', async () => {
    await Data.loadData();
    let last;
    for (let v = 1; v <= 30; v += 1) {
        const snapshot = { ...Data.current, ControllerShutdownMinutes: v };
        last = Data.saveData(snapshot);
    }
    await last;
    assert.equal(readConfig().ControllerShutdownMinutes, 30);
});

test('§5.9.10: saveData는 호출 시점의 내용을 저장한다(나중에 객체를 바꿔도 앞 저장 내용은 그대로)', async () => {
    await Data.loadData();
    const obj = { ...Data.current, ControllerShutdownMinutes: 4 };
    const p = Data.saveData(obj);
    obj.ControllerShutdownMinutes = 99;
    await p;
    assert.equal(readConfig().ControllerShutdownMinutes, 4);
});

test('§6.13.4: 저장 실패는 CONFIG_SAVE_FAILED(error)로 에러 코드만 남긴다(경로·에러 객체 없음)', async () => {
    await Data.loadData();
    // config.json 자리에 폴더를 만들어 쓰기를 실패시킨다
    fs.rmSync(configPath, { force: true });
    fs.mkdirSync(configPath);
    const sent = [];
    const c41 = {
        signature: 41,
        socket: { readyState: WebSocket.OPEN, send: (t, cb) => { sent.push(JSON.parse(t)); if (cb) cb(); } },
    };
    AddRegistered(c41);
    try {
        await Data.saveData(Data.current);
    } finally {
        RemoveClient(c41);
    }
    const log = sent.find((m) => m.type === 'log' && m.data.code === 'CONFIG_SAVE_FAILED');
    assert.ok(log, 'CONFIG_SAVE_FAILED 로그');
    assert.equal(log.data.level, 'error');
    assert.match(log.data.message, /: [A-Z_]+$/, '끝이 에러 코드');
    assert.ok(!log.data.message.includes(tmpRoot) && !log.data.message.includes('config.json'), '경로를 넣지 않는다');
    // 실패한 뒤에도 다음 저장은 처리된다
    fs.rmSync(configPath, { recursive: true, force: true });
    await Data.saveData({ ...Data.current, ControllerShutdownMinutes: 6 });
    assert.equal(readConfig().ControllerShutdownMinutes, 6);
});

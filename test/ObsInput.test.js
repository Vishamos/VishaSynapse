'use strict';
// 명세 02 §7.4.2∼7.4.6·§7.4.15·§7.4.16 input-overlay 연결·재연결·상태 알림.
// 실제 OBS 대신 테스트 안에서 띄운 가짜 input-overlay WebSocket 서버(127.0.0.1, 빈 포트)에 붙는다. 41은 가짜 연결이다.
// 재연결 3초는 setTimeout을 mock.timers로 앞당긴다.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-obsinput-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { AddRegistered, RemoveClient, serverEvents } = require('../VishaSynapse/VSServerData');
const ObsInput = require('../ObsInput/ObsInput');

const RECONNECT_MS = 3 * 1000;
// mock.timers가 전역 setTimeout을 바꿔도 대기는 진짜 타이머로 한다
const realSetTimeout = globalThis.setTimeout;
const sleep = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));

async function waitFor(fn, ms = 2000) {
    const end = Date.now() + ms;
    for (;;) {
        const value = fn();
        if (value) return value;
        if (Date.now() > end) throw new Error('waitFor timeout');
        await sleep(10);
    }
}

function fake41() {
    const sent = [];
    return {
        signature: 41,
        index: 700,
        sent,
        socket: {
            readyState: WebSocket.OPEN,
            send(t, cb) {
                sent.push(JSON.parse(t));
                if (typeof cb === 'function') cb();
            },
        },
    };
}

// 가짜 input-overlay 서버
function startOverlay(port = 0) {
    return new Promise((resolve) => {
        const wss = new WebSocket.Server({ host: '127.0.0.1', port }, () => resolve(wss));
        wss.peers = [];
        wss.on('connection', (ws) => wss.peers.push(ws));
    });
}
const closeOverlay = (wss) => new Promise((resolve) => {
    for (const ws of wss.clients) ws.terminate();
    wss.close(() => resolve());
});

let watcher;
const statusMsgs = () => watcher.sent.filter((m) => m.type === 'obs.input.status');
const statusLogs = () => watcher.sent.filter((m) => m.type === 'log' && m.data.code === 'OBS_INPUT_STATUS');

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
    watcher = fake41();
    AddRegistered(watcher);
    ObsInput.Init();
});

after(() => {
    ObsInput.Stop();
    RemoveClient(watcher);
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§7.4.3: 설정 검사 — Host 빈 문자열은 사용 안 함, Port 1∼65535 정수 아니면 16899, MouseMoveFps 1∼60 정수 아니면 30', () => {
    assert.deepEqual(ObsInput.ReadSettings({ Host: '', Port: 16899, Source: '', MouseMoveFps: 30 }), {
        enabled: false, host: '', port: 16899, source: '', mouseMoveFps: 30,
    });
    assert.equal(ObsInput.ReadSettings(undefined).enabled, false);
    assert.equal(ObsInput.ReadSettings(null).port, 16899);
    assert.equal(ObsInput.ReadSettings({ Host: 'dummy-host' }).enabled, true);
    for (const p of [1, 65535]) assert.equal(ObsInput.ReadSettings({ Host: 'h', Port: p }).port, p);
    for (const p of [0, 65536, -1, 1.5, '16900', null, NaN]) assert.equal(ObsInput.ReadSettings({ Host: 'h', Port: p }).port, 16899, String(p));
    for (const f of [1, 60]) assert.equal(ObsInput.ReadSettings({ Host: 'h', MouseMoveFps: f }).mouseMoveFps, f);
    for (const f of [0, 61, 29.5, '30', null]) assert.equal(ObsInput.ReadSettings({ Host: 'h', MouseMoveFps: f }).mouseMoveFps, 30, String(f));
    assert.equal(ObsInput.ReadSettings({ Host: 'h', Source: 'gamepc' }).source, 'gamepc');
});

test('§7.4.3·§7.4.6: Host가 비면 disabled 그대로이고 접속하지 않으며, 41 등록 직후(controllerListed) disabled를 받는다', () => {
    ObsInput.Start({ Host: '', Port: 16899, Source: '', MouseMoveFps: 30 });
    assert.equal(ObsInput.GetState(), 'disabled');
    assert.deepEqual(statusMsgs(), [], '상태가 바뀌지 않았으므로 변경 알림 없음');
    const c = fake41();
    serverEvents.emit('controllerListed', c);
    assert.deepEqual(c.sent, [{ to: 41, from: 121, type: 'obs.input.status', data: { state: 'disabled' } }]);
});

test('§7.4.2·§7.4.5·§7.4.6·§7.4.15: 접속 → connected, 끊김 → disconnected(onDisconnected 호출), 3초 뒤 재접속, 실패 반복 때 로그는 한 번', async () => {
    const overlay = await startOverlay();
    const port = overlay.address().port;
    const received = [];
    let disconnects = 0;
    watcher.sent.length = 0;
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        ObsInput.Start({ Host: '127.0.0.1', Port: port, Source: '', MouseMoveFps: 30 }, {
            onMessage: (data, isBinary) => received.push({ text: data.toString(), isBinary }),
            onDisconnected: () => { disconnects += 1; },
        });
        await waitFor(() => ObsInput.GetState() === 'connected');
        assert.deepEqual(statusMsgs().map((m) => m.data.state), ['disconnected', 'connected']);
        assert.ok(statusMsgs().every((m) => m.to === 41 && m.from === 121));

        // 받기: 받은 메시지는 훅으로만 넘긴다 (§7.4.2)
        await waitFor(() => overlay.peers.length === 1);
        overlay.peers[0].send(JSON.stringify({ event_type: 'key_pressed', keycode: 83, rawcode: 32 }));
        await waitFor(() => received.length === 1);
        assert.equal(received[0].isBinary, false);

        // 끊김 → disconnected, onDisconnected 한 번
        overlay.peers[0].terminate();
        await waitFor(() => ObsInput.GetState() === 'disconnected');
        assert.equal(disconnects, 1);

        // 3초 전에는 다시 접속하지 않는다
        mock.timers.tick(RECONNECT_MS - 1);
        await sleep(100);
        assert.equal(overlay.peers.length, 1);
        mock.timers.tick(1);
        await waitFor(() => overlay.peers.length === 2);
        await waitFor(() => ObsInput.GetState() === 'connected');

        // 서버가 사라지면 재시도가 반복되어도 disconnected 알림·로그는 한 번
        const logsBefore = statusLogs().length;
        const msgsBefore = statusMsgs().length;
        await closeOverlay(overlay);
        await waitFor(() => ObsInput.GetState() === 'disconnected');
        for (let i = 0; i < 3; i += 1) {
            mock.timers.tick(RECONNECT_MS);
            await sleep(100);
        }
        assert.equal(statusLogs().length - logsBefore, 1);
        assert.deepEqual(statusMsgs().slice(msgsBefore).map((m) => m.data.state), ['disconnected']);
        assert.equal(statusLogs().at(-1).data.level, 'info');

        // 서버가 다시 뜨면 붙는다
        const again = await startOverlay(port);
        mock.timers.tick(RECONNECT_MS);
        await waitFor(() => ObsInput.GetState() === 'connected');
        // 접속 실패(재시도)마다도 onDisconnected가 불린다. 남은 down이 없으므로 보낼 것은 없다(구현 동작, 명세와 충돌 없음)
        const disconnectsBeforeStop = disconnects;

        // 41 등록 직후 현재 상태를 그 41에게
        const c = fake41();
        serverEvents.emit('controllerListed', c);
        assert.deepEqual(c.sent, [{ to: 41, from: 121, type: 'obs.input.status', data: { state: 'connected' } }]);

        // 정상 종료(§7.4.4): 연결을 닫고 재접속하지 않으며 onDisconnected도 부르지 않는다
        ObsInput.Stop();
        await waitFor(() => again.clients.size === 0);
        mock.timers.tick(RECONNECT_MS * 3);
        await sleep(100);
        assert.equal(again.peers.length, 1);
        assert.equal(disconnects, disconnectsBeforeStop);
        await closeOverlay(again);
    } finally {
        ObsInput.Stop();
        mock.timers.reset();
    }
});

test('§7.4.16: 64KB를 넘는 메시지를 받으면 연결을 끊는다(disconnected)', async () => {
    const overlay = await startOverlay();
    const received = [];
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        ObsInput.Start({ Host: '127.0.0.1', Port: overlay.address().port }, { onMessage: (d) => received.push(d.length), onDisconnected: () => {} });
        await waitFor(() => ObsInput.GetState() === 'connected');
        await waitFor(() => overlay.peers.length === 1);
        overlay.peers[0].send('x'.repeat(64 * 1024)); // 한도 그대로는 받는다
        await waitFor(() => received.length === 1);
        overlay.peers[0].send('x'.repeat(64 * 1024 + 1));
        await waitFor(() => ObsInput.GetState() === 'disconnected');
        assert.equal(received.length, 1, '넘는 메시지는 훅으로 넘기지 않는다');
    } finally {
        ObsInput.Stop();
        mock.timers.reset();
        await closeOverlay(overlay);
    }
});

test('§7.4.15: 상태 로그에는 Host·Port를 쓰지 않는다', () => {
    for (const m of statusLogs()) {
        assert.ok(!m.data.message.includes('127.0.0.1'), m.data.message);
    }
});

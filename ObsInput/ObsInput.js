const WebSocket = require('ws');
const { Signature, MessageType } = require('../VishaSynapse/VSServerCommand');
const { serverEvents } = require('../VishaSynapse/VSServerData');
const { SendJson, SendEvent } = require('../VishaSynapse/VSHandler');
const { Log, LogCode } = require('../VishaSynapse/VSLog');

// OBS 입력(input-overlay → Vishamos) 연결과 상태 (명세 02 §7.4)
const ObsInputState = Object.freeze({
    DISABLED: 'disabled',
    DISCONNECTED: 'disconnected',
    CONNECTED: 'connected',
});

const DEFAULT_PORT = 16899; // §7.4.3
const DEFAULT_MOUSE_MOVE_FPS = 30;
const RECONNECT_MS = 3 * 1000; // §7.4.5
const MAX_PAYLOAD = 64 * 1024; // §7.4.16
const HANDSHAKE_TIMEOUT_MS = 5 * 1000;
const COUNT_LOG_INTERVAL_MS = 60 * 1000; // §7.4.15

let state = ObsInputState.DISABLED;
let settings = null;
let socket = null;
let reconnectTimer = null;
let countTimer = null;
let stopped = true;
let handlers = {};
const counts = { sent: 0, dropped: 0 };

function IsIntInRange(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max;
}

// config.json의 ObsInput을 검사해 기본값으로 바로잡은 설정을 돌려준다. Host가 비면 enabled false (§7.4.3)
function ReadSettings(raw) {
    const obs = raw !== null && typeof raw === 'object' ? raw : {};
    const host = typeof obs.Host === 'string' ? obs.Host.trim() : '';
    return {
        enabled: host !== '',
        host,
        port: IsIntInRange(obs.Port, 1, 65535) ? obs.Port : DEFAULT_PORT,
        source: typeof obs.Source === 'string' ? obs.Source : '',
        mouseMoveFps: IsIntInRange(obs.MouseMoveFps, 1, 60) ? obs.MouseMoveFps : DEFAULT_MOUSE_MOVE_FPS,
    };
}

function GetState() {
    return state;
}

// OBS-2가 읽는 검증된 설정(Source, MouseMoveFps). Start 전에는 null
function GetSettings() {
    return settings;
}

// 같은 값이면 보내지 않는다. 바뀌면 로그 한 줄과 41 전체에 obs.input.status (§7.4.6, §7.4.15)
function SetState(next) {
    if (next === state) return;
    state = next;
    Log.Info(LogCode.OBS_INPUT_STATUS, `OBS 입력 상태: ${state}`);
    SendEvent(Signature.CONTROLLER, Signature.OBS, MessageType.OBS_INPUT_STATUS, { state });
}

// OBS-2가 1분 건수 로그용으로 부른다. kind는 'sent' 또는 'dropped' (§7.4.15)
function AddCount(kind, amount = 1) {
    if (Object.hasOwn(counts, kind)) counts[kind] += amount;
}

function LogCount() {
    if (counts.sent === 0 && counts.dropped === 0) return;
    Log.Info(LogCode.OBS_INPUT_COUNT, `OBS 입력 송신: ${counts.sent}건, 버림: ${counts.dropped}건 (1분)`);
    counts.sent = 0;
    counts.dropped = 0;
}

// 41이 등록되고 client.list를 받은 직후 그 41에게 지금 상태를 한 번 보낸다 (§7.4.6)
function OnControllerListed(client) {
    SendJson(client, MessageType.OBS_INPUT_STATUS, { state }, Signature.OBS);
}

// 진입점에서 중계 서버 시작 전에 한 번 호출한다
function Init() {
    if (countTimer) return;
    serverEvents.on('controllerListed', OnControllerListed);
    countTimer = setInterval(LogCount, COUNT_LOG_INTERVAL_MS);
    countTimer.unref();
}

function BuildUrl() {
    const host = settings.host.includes(':') && !settings.host.startsWith('[') ? `[${settings.host}]` : settings.host;
    return `ws://${host}:${settings.port}`;
}

function ScheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        Connect();
    }, RECONNECT_MS);
}

function Connect() {
    if (stopped) return;
    let ws;
    try {
        ws = new WebSocket(BuildUrl(), { maxPayload: MAX_PAYLOAD, handshakeTimeout: HANDSHAKE_TIMEOUT_MS });
    } catch {
        // 주소 형식 오류 등은 재시도해도 같으므로 상태만 두고 같은 주기로 다시 시도한다
        ScheduleReconnect();
        return;
    }
    socket = ws;
    ws.on('open', () => {
        if (stopped || socket !== ws) return;
        SetState(ObsInputState.CONNECTED);
    });
    // 받은 메시지의 거르기·변환·전송은 OBS-2(§7.4.7∼7.4.14)가 onMessage로 붙인다
    ws.on('message', (data, isBinary) => {
        if (stopped || socket !== ws) return;
        if (handlers.onMessage) handlers.onMessage(data, isBinary);
    });
    // 'error' 뒤에는 항상 'close'가 오므로 정리는 close에서 한다. 오류 내용은 남기지 않는다
    ws.on('error', () => {});
    ws.on('close', () => {
        if (socket !== ws) return;
        socket = null;
        if (stopped) return;
        SetState(ObsInputState.DISCONNECTED);
        if (handlers.onDisconnected) handlers.onDisconnected();
        ScheduleReconnect();
    });
}

// 중계 서버가 열린 뒤 한 번 부른다. 접속 실패는 서버 시작을 막지 않는다 (§7.4.4)
// hooks: { onMessage(data, isBinary), onDisconnected() } — OBS-2가 붙인다
function Start(rawConfig, hooks = {}) {
    settings = ReadSettings(rawConfig);
    handlers = hooks;
    if (!settings.enabled) {
        Log.Info(LogCode.OBS_INPUT_STATUS, `OBS 입력 상태: ${ObsInputState.DISABLED} (ObsInput.Host 없음)`);
        return;
    }
    stopped = false;
    // 접속 시작 전 상태. 처음 접속이 실패해도 변화 없이 disconnected로 유지된다
    SetState(ObsInputState.DISCONNECTED);
    Connect();
}

// 정상 종료(§2.6d ④)에서 연결과 재연결 타이머를 닫는다
function Stop() {
    stopped = true;
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (socket) {
        const ws = socket;
        socket = null;
        ws.terminate();
    }
}

module.exports = { ObsInputState, Init, Start, Stop, GetState, GetSettings, AddCount, ReadSettings };

const WebSocket = require('ws');
const { Signature } = require('../VishaSynapse/VSServerCommand');
const { GetTargets } = require('../VishaSynapse/VSServerData');
const { SendEvent } = require('../VishaSynapse/VSHandler');
const { Log, LogCode } = require('../VishaSynapse/VSLog');
const { AddCount } = require('./ObsInput');

// input-overlay가 보낸 입력을 거르고 변환해 Vishamos(11)로 보낸다 (명세 02 §7.4.7∼7.4.14)
const OBS_INPUT_KEY = 'obs.input.key';
const OBS_INPUT_MOUSE = 'obs.input.mouse';
const OBS_INPUT_WHEEL = 'obs.input.wheel';

const MOUSE_MOVE_KIND = 121; // 이동 바이너리의 종류(송신원 시그니처)와 버전 (§7.4.12)
const MOUSE_MOVE_VERSION = 1;
const MOUSE_MOVE_LENGTH = 12;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

const State = Object.freeze({ DOWN: 'down', UP: 'up' });

function IsInt(value) {
    return Number.isInteger(value);
}

function IsInt32(value) {
    return Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
}

// settings: ObsInput.ReadSettings 결과(source, mouseMoveFps)
function CreateRelay(settings) {
    const downKeys = new Map(); // rawcode → keycode (§7.4.9, §7.4.14)
    const downButtons = new Set();
    const releasedKeyTimes = new Map(); // rawcode → 마지막 released의 time (§7.4.9a, §7.4.14)
    const releasedButtonTimes = new Map();
    let moveTimer = null;
    let pendingMove = null; // 직전 송신 이후 바뀐 최신 좌표 { x, y }

    function HasVishamos() {
        for (const target of GetTargets(Signature.VISHAMOS)) {
            if (target.socket && target.socket.readyState === WebSocket.OPEN) return true;
        }
        return false;
    }

    // 11이 없으면 만든 메시지를 버린다(404 없음). 보냈으면 true (§7.4.13)
    function SendJson(type, data) {
        if (!HasVishamos()) {
            AddCount('dropped');
            return false;
        }
        SendEvent(Signature.VISHAMOS, Signature.OBS, type, data);
        AddCount('sent');
        return true;
    }

    function SendMove(x, y) {
        if (!HasVishamos()) {
            AddCount('dropped');
            return;
        }
        const buffer = Buffer.alloc(MOUSE_MOVE_LENGTH);
        buffer.writeUInt8(Signature.VISHAMOS, 0);
        buffer.writeUInt8(Signature.OBS, 1);
        buffer.writeUInt8(MOUSE_MOVE_KIND, 2);
        buffer.writeUInt8(MOUSE_MOVE_VERSION, 3);
        buffer.writeInt32LE(x, 4);
        buffer.writeInt32LE(y, 8);
        for (const target of GetTargets(Signature.VISHAMOS)) {
            if (target.socket && target.socket.readyState === WebSocket.OPEN) target.socket.send(buffer, { binary: true });
        }
        AddCount('sent');
    }

    // 연결 중에만 도는 이동 타이머. 마지막 송신 뒤 좌표가 바뀐 경우에만 보낸다 (§7.4.10)
    function EnsureMoveTimer() {
        if (moveTimer) return;
        moveTimer = setInterval(() => {
            if (!pendingMove) return;
            const { x, y } = pendingMove;
            pendingMove = null;
            SendMove(x, y);
        }, 1000 / settings.mouseMoveFps);
    }

    function StopMoveTimer() {
        if (moveTimer) clearInterval(moveTimer);
        moveTimer = null;
        pendingMove = null; // 못 보낸 좌표는 버림 건수에 넣지 않는다 (§7.4.15 해석)
    }

    // 마지막 released보다 늦지 않은 time의 pressed는 늦게 도착한 반복 누름이라 버린다. time이 숫자가 아니면 검사하지 않는다 (§7.4.9a)
    function IsLatePress(times, id, time) {
        return Number.isFinite(time) && times.has(id) && time <= times.get(id);
    }

    function RecordRelease(times, id, time) {
        if (Number.isFinite(time)) times.set(id, time);
        else times.delete(id);
    }

    function HandleKey(event, pressed) {
        if (!IsInt(event.keycode) || !IsInt(event.rawcode)) {
            AddCount('dropped');
            return;
        }
        if (pressed) {
            if (IsLatePress(releasedKeyTimes, event.rawcode, event.time)) {
                AddCount('dropped');
                return;
            }
            if (downKeys.has(event.rawcode)) { // 반복 입력 (§7.4.9)
                AddCount('dropped');
                return;
            }
            // 상태는 실제로 보냈을 때만 기록한다. 11이 없던 동안의 down이 이후 반복으로 오인되지 않게 한다
            if (SendJson(OBS_INPUT_KEY, { state: State.DOWN, keycode: event.keycode, rawcode: event.rawcode })) {
                downKeys.set(event.rawcode, event.keycode);
            }
        } else {
            downKeys.delete(event.rawcode);
            RecordRelease(releasedKeyTimes, event.rawcode, event.time);
            SendJson(OBS_INPUT_KEY, { state: State.UP, keycode: event.keycode, rawcode: event.rawcode });
        }
    }

    function HandleButton(event, pressed) {
        if (!IsInt(event.button)) {
            AddCount('dropped');
            return;
        }
        if (pressed) {
            if (IsLatePress(releasedButtonTimes, event.button, event.time)) {
                AddCount('dropped');
                return;
            }
            if (downButtons.has(event.button)) {
                AddCount('dropped');
                return;
            }
            if (SendJson(OBS_INPUT_MOUSE, { state: State.DOWN, button: event.button })) downButtons.add(event.button);
        } else {
            downButtons.delete(event.button);
            RecordRelease(releasedButtonTimes, event.button, event.time);
            SendJson(OBS_INPUT_MOUSE, { state: State.UP, button: event.button });
        }
    }

    function HandleWheel(event) {
        if (!IsInt(event.rotation) || !IsInt(event.direction)) {
            AddCount('dropped');
            return;
        }
        SendJson(OBS_INPUT_WHEEL, { rotation: event.rotation, direction: event.direction });
    }

    function HandleMove(event) {
        if (!IsInt32(event.x) || !IsInt32(event.y)) {
            AddCount('dropped');
            return;
        }
        // 보내기 전에 새 좌표로 덮인 값은 버림 건수에 넣지 않는다. 30fps 묶음이라 늘 수천 건이 되어 실제 버림이 묻힌다 (§7.4.15 해석)
        pendingMove = { x: event.x, y: event.y };
        EnsureMoveTimer();
    }

    // ObsInput.Start의 onMessage 훅. 예외는 호출부(Guard)에서 막는다
    function Handle(data, isBinary) {
        if (isBinary) {
            AddCount('dropped');
            return;
        }
        let event;
        try {
            event = JSON.parse(data.toString('utf8'));
        } catch {
            AddCount('dropped');
            return;
        }
        if (event === null || typeof event !== 'object') {
            AddCount('dropped');
            return;
        }
        // 송출컴 자기 입력 거르기. Source가 비면 거르지 않는다 (§7.4.7)
        if (settings.source !== '' && event.event_source !== settings.source) {
            AddCount('dropped');
            return;
        }
        switch (event.event_type) {
            case 'key_pressed': HandleKey(event, true); break;
            case 'key_released': HandleKey(event, false); break;
            case 'mouse_pressed': HandleButton(event, true); break;
            case 'mouse_released': HandleButton(event, false); break;
            case 'mouse_wheel': HandleWheel(event); break;
            case 'mouse_moved':
            case 'mouse_dragged': HandleMove(event); break;
            default: AddCount('dropped'); // key_typed, mouse_clicked, controller_*, 그 밖 (§7.4.8)
        }
    }

    // 끊기면 down으로 남은 키·버튼마다 up을 보내고 상태를 비운다 (§7.4.14)
    function Release() {
        StopMoveTimer();
        const keys = [...downKeys];
        const buttons = [...downButtons];
        downKeys.clear();
        downButtons.clear();
        releasedKeyTimes.clear();
        releasedButtonTimes.clear();
        for (const [rawcode, keycode] of keys) SendJson(OBS_INPUT_KEY, { state: State.UP, keycode, rawcode });
        for (const button of buttons) SendJson(OBS_INPUT_MOUSE, { state: State.UP, button });
    }

    // 훅 안의 예외가 소켓 핸들러 밖으로 나가지 않게 한다. 입력 내용은 로그에 쓰지 않는다
    function Guard(fn) {
        return (...args) => {
            try {
                fn(...args);
            } catch (err) {
                Log.Warn(LogCode.OBS_INPUT_STATUS, `OBS 입력 처리 오류: ${err.code || err.name}`);
            }
        };
    }

    return {
        onMessage: Guard(Handle),
        onDisconnected: Guard(Release),
        // 정상 종료 때: 타이머만 정리한다(서버가 곧 닫히므로 up은 보내지 않는다)
        Stop: () => { StopMoveTimer(); downKeys.clear(); downButtons.clear(); releasedKeyTimes.clear(); releasedButtonTimes.clear(); },
    };
}

module.exports = { CreateRelay };

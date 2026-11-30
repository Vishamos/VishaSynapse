'use strict';
// Relay-10 (명세 02 §2.6f·§6.13, qa 로그 규칙): qa 시나리오 로그 logs/qa-scenario.log
// - 한 줄에 한 이벤트 `[HH:mm:ss.fff] <event>`, 이벤트 이름은 로그 code의 소문자 snake_case
// - message·콘솔 전용 문장(인증 URL 등)은 쓰지 않는다
// - 프로세스 종료 코드를 `process_exit code=<n>`으로 남긴다('exit' 이벤트에 WriteExit를 건 경우)
// 다른 테스트 파일도 같은 파일에 동시에 쓰므로, 이 파일은 실행 전 크기 뒤에 붙은 줄 중 고유 표시가 있는 줄만 본다.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-scenario-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const VSLOG_PATH = path.join(__dirname, '..', 'VishaSynapse', 'VSLog.js');
const LOG_PATH = path.join(__dirname, '..', 'logs', 'qa-scenario.log');
const { Log, WriteExit } = require(VSLOG_PATH);

const LINE = /^\[(\d{2}):(\d{2}):(\d{2})\.(\d{3})\] ([a-z0-9_]+(?: code=-?\d+)?)$/;

function size() {
    try {
        return fs.statSync(LOG_PATH).size;
    } catch {
        return 0;
    }
}

// start 바이트 뒤에 붙은 줄
function linesSince(start) {
    const text = fs.readFileSync(LOG_PATH).subarray(start).toString('utf8');
    return text.split('\n').filter((l) => l.length > 0);
}

const marker = () => `QA_MARK_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

after(() => {
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('Relay-10: 로그 한 건은 [HH:mm:ss.fff] <code 소문자> 한 줄이고, 시각은 지금 시각(로컬)이다', () => {
    const start = size();
    const code = marker();
    const before = new Date();
    Log.Info(code, 'dummy');
    const after = new Date();
    const line = linesSince(start).find((l) => l.endsWith(` ${code.toLowerCase()}`));
    assert.ok(line, '표시한 이벤트 줄이 있다');
    const m = line.match(LINE);
    assert.ok(m, `형식: ${line}`);
    const [h, mi, s, ms] = m.slice(1, 5).map(Number);
    const t = new Date(before);
    t.setHours(h, mi, s, ms);
    // 자정을 넘는 경우를 빼면 before ≤ t ≤ after
    if (after.getDate() === before.getDate()) {
        assert.ok(t.getTime() >= before.getTime() - 1 && t.getTime() <= after.getTime() + 1, line);
    }
});

test('Relay-10: level과 관계없이(error·warn·info) 같은 형식으로 남는다', () => {
    const start = size();
    const codes = [marker(), marker(), marker()];
    Log.Error(codes[0], 'e');
    Log.Warn(codes[1], 'w');
    Log.Info(codes[2], 'i');
    const mine = linesSince(start).filter((l) => codes.some((c) => l.endsWith(` ${c.toLowerCase()}`)));
    assert.deepEqual(mine.map((l) => l.match(LINE)[5]), codes.map((c) => c.toLowerCase()), '순서대로 한 줄씩');
});

test('Relay-10, §6.13.4: message와 콘솔 전용 문장(인증 URL·state)은 시나리오 로그에 쓰지 않는다', () => {
    const start = size();
    const code = marker();
    const secretish = `dummy-message-${crypto.randomBytes(4).toString('hex')}`;
    const consoleOnly = `https://example.invalid/account-interlock?clientId=dummy&state=${crypto.randomBytes(4).toString('hex')}`;
    Log.Warn(code, secretish, consoleOnly);
    Log.Info(marker(), `127.0.0.1 ${secretish}`);
    const text = linesSince(start).join('\n');
    assert.ok(text.includes(code.toLowerCase()));
    assert.ok(!text.includes(secretish), 'message 없음');
    assert.ok(!text.includes('example.invalid') && !text.includes('state='), '콘솔 전용 문장 없음');
    assert.ok(!text.includes('127.0.0.1'), '주소 없음');
});

test('Relay-10: WriteExit(n)은 process_exit code=n 한 줄을 남긴다(0·2·3·4·5)', () => {
    for (const n of [0, 2, 3, 4, 5]) {
        const start = size();
        WriteExit(n);
        const mine = linesSince(start).filter((l) => l.endsWith(`process_exit code=${n}`));
        assert.equal(mine.length, 1, String(n));
        assert.match(mine[0], LINE);
    }
});

// 'exit' 이벤트에 WriteExit를 건 자식 프로세스(VishaCore.js와 같은 연결 방식)를 띄워 종료 코드가 남는지 본다.
// VishaCore.js 자체는 실행하지 않는다(.env·DB·치지직에 닿을 수 있음).
function runChild(action) {
    const code = marker();
    const script = [
        `const { Log, WriteExit } = require(${JSON.stringify(VSLOG_PATH)});`,
        "process.on('exit', WriteExit);",
        "console.log = () => {};",
        `Log.Info(${JSON.stringify(code)}, 'child');`,
        action,
    ].join('\n');
    const start = size();
    const r = spawnSync(process.execPath, ['-e', script], {
        env: { ...process.env, LOCALAPPDATA: tmpRoot },
        encoding: 'utf8',
        timeout: 10000,
    });
    const lines = linesSince(start);
    const at = lines.findIndex((l) => l.endsWith(` ${code.toLowerCase()}`));
    assert.ok(at >= 0, '자식의 표시 줄');
    // 표시 줄 뒤의 첫 process_exit (다른 테스트 파일은 process_exit를 쓰지 않는다)
    const exitLine = lines.slice(at + 1).find((l) => / process_exit code=/.test(l));
    return { status: r.status, exitLine };
}

test('Relay-10, §2.6f: 종료 코드를 정해 끝나면(process.exitCode = 2, VishaCore의 .env 실패 경로) code=2', () => {
    const { status, exitLine } = runChild('process.exitCode = 2;');
    assert.equal(status, 2);
    assert.ok(exitLine && exitLine.endsWith('process_exit code=2'), String(exitLine));
});

test('Relay-10, §2.6d ⑤: process.exit(0)(정상 종료 경로)은 code=0', () => {
    const { status, exitLine } = runChild('process.exit(0);');
    assert.equal(status, 0);
    assert.ok(exitLine && exitLine.endsWith('process_exit code=0'), String(exitLine));
});

test('Relay-10, §2.6f(1): 처리되지 않은 예외·거부(Node 기본 종료 코드 1)도 code=1로 남는다', () => {
    for (const action of ["throw new Error('qa');", "Promise.reject(new Error('qa'));"]) {
        const { status, exitLine } = runChild(action);
        assert.equal(status, 1, action);
        assert.ok(exitLine && exitLine.endsWith('process_exit code=1'), `${action} ${exitLine}`);
    }
});

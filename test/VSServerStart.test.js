'use strict';
// 명세 02 §2.6f·§2.6h: 중계 서버 시작 실패는 오류 처리 없이 죽지 않고 err.code를 담아 reject한다.
// (종료 코드 4·5로 바꾸는 부분은 VishaCore.js 안에 있어 사용자 시나리오로 확인한다: docs/qa/relay-chzzk-1.md)
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-start-'));
const savedLocalAppData = process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA = tmpRoot;

const WebSocket = require('ws');
const { SocketServer, StopAccepting, CloseAllClients } = require('../VishaSynapse/VSServer');

function freePort() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => {
            const p = s.address().port;
            s.close(() => resolve(p));
        });
    });
}

before(() => {
    mock.method(console, 'log', () => {});
    mock.method(console, 'warn', () => {});
    mock.method(console, 'error', () => {});
});

after(async () => {
    StopAccepting();
    await CloseAllClients();
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('§2.6f(5): 포트 값이 1∼65535 정수가 아니면 시작하지 않고 reject한다', async () => {
    for (const value of [0, -1, 65536, 1.5, '4000', null, undefined]) {
        await assert.rejects(SocketServer(value), (err) => err instanceof Error && typeof err.code === 'string' && err.code !== 'EADDRINUSE', String(value));
    }
});

test('§2.6f(4)·§2.6h: 포트 사용 중이면 프로세스가 죽지 않고 code EADDRINUSE로 reject한다', async () => {
    const port = await freePort();
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(port, resolve));
    try {
        await assert.rejects(SocketServer(port), (err) => err instanceof Error && err.code === 'EADDRINUSE');
    } finally {
        await new Promise((resolve) => blocker.close(resolve));
    }
});

test('시작 실패 뒤에도 같은 프로세스에서 다른 포트로 정상 시작할 수 있다', async () => {
    const port = await freePort();
    await SocketServer(port);
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });
    const closed = new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));
    StopAccepting();
    await CloseAllClients();
    assert.deepEqual(await closed, { code: 1001, reason: 'server_shutdown' }, '등록 전 연결도 1001로 끊는다 (§2.6d ③)');
});

'use strict';
// 치지직 응답 본문을 받는 도중 연결이 끊기면 요청이 실패로 끝나야 한다(qa 2026-12-12 구조 검토 중간 항목).
// 가짜 EventEmitter로는 Node의 실제 동작이 재현되지 않으므로, 로컬 http 서버가 본문 일부만 보내고 소켓을 끊는다.
// https.request를 로컬 http.request로 돌려 실제 외부 통신은 하지 않는다.
const { test, before, after, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');

const { FetchLiveStatus } = require('../Chzzk/ChzzkLiveStatus');
const api = require('../Chzzk/ChzzkApi');

let server;
let port;

before(async () => {
    server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 1000 });
        res.write('{"code":200,"content":{"sta');
        setTimeout(() => req.socket.destroy(), 20);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

after(() => new Promise((resolve) => server.close(resolve)));

afterEach(() => mock.restoreAll());

function redirectToLocal() {
    mock.method(https, 'request', (options, onResponse) =>
        http.request({ ...options, hostname: '127.0.0.1', port }, onResponse));
}

// 끝나지 않으면 테스트가 멈추므로 제한 시간을 둔다
function withLimit(promise, ms = 2000) {
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('요청이 끝나지 않음')), ms);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

test('live-status: 본문 도중 연결이 끊기면 CHZZK_REQUEST_FAILED로 끝난다', async () => {
    redirectToLocal();
    await assert.rejects(withLimit(FetchLiveStatus('dummychannel0', 5000)), (err) => {
        assert.equal(err.code, 'CHZZK_REQUEST_FAILED');
        return true;
    });
});

test('공식 API 요청: 본문 도중 연결이 끊기면 CHZZK_REQUEST_FAILED로 끝난다', async () => {
    redirectToLocal();
    await assert.rejects(withLimit(api.request('GET', '/open/v1/dummy', { timeoutMs: 5000 })), (err) => {
        assert.equal(err.code, 'CHZZK_REQUEST_FAILED');
        return true;
    });
});

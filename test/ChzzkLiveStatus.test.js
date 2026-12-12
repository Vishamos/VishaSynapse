'use strict';
// 명세 01 §5.6.1·§5.6.8·§5.6.11·§5.6.12 비공식 live-status 조회. https.request를 가짜로 바꿔 실제 통신은 하지 않는다.
const { test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const { FetchLiveStatus } = require('../Chzzk/ChzzkLiveStatus');

const DUMMY_CHANNEL = 'dummychannel0';

// respond(res, req): 응답을 흘려보낸다. null이면 응답하지 않는다(타임아웃 확인용)
function fakeHttps({ status = 200, body = '', respond } = {}) {
    const calls = [];
    mock.method(https, 'request', (options, onResponse) => {
        const req = new EventEmitter();
        calls.push({ options, req });
        req.timeout = null;
        req.setTimeout = (ms, cb) => {
            req.timeout = { ms, cb };
            return req;
        };
        req.destroy = (err) => {
            if (req.destroyed) return;
            req.destroyed = true;
            process.nextTick(() => req.emit('error', err));
        };
        req.write = () => {};
        req.end = () => {
            if (respond === null) return;
            const res = new EventEmitter();
            res.statusCode = status;
            res.setEncoding = () => {};
            process.nextTick(() => {
                onResponse(res);
                if (respond) {
                    respond(res, req);
                    return;
                }
                if (body) res.emit('data', body);
                res.emit('end');
            });
        };
        return req;
    });
    return calls;
}

afterEach(() => mock.restoreAll());

const ok = (content) => JSON.stringify({ code: 200, message: null, content });

test('§5.6.1·§5.6.12: 비공식 live-status 주소를 GET으로 부르고 토큰·쿠키·Client 헤더를 보내지 않는다', async () => {
    const calls = fakeHttps({ body: ok({ status: 'CLOSE' }) });
    await FetchLiveStatus(DUMMY_CHANNEL, 5000);
    const { options } = calls[0];
    assert.equal(options.hostname, 'api.chzzk.naver.com');
    assert.equal(options.path, `/polling/v3.1/channels/${DUMMY_CHANNEL}/live-status`);
    assert.equal(options.method || 'GET', 'GET');
    const names = Object.keys(options.headers || {}).map((k) => k.toLowerCase());
    assert.ok(names.includes('user-agent'));
    for (const forbidden of ['authorization', 'cookie', 'client-id', 'client-secret']) {
        assert.equal(names.includes(forbidden), false, forbidden);
    }
    assert.equal(calls[0].req.timeout.ms, 5000, '타임아웃 5초(§5.6.11)');
});

test('§5.6.8: status OPEN이면 live와 concurrentUserCount', async () => {
    fakeHttps({ body: ok({ status: 'OPEN', concurrentUserCount: 128, other: 'x' }) });
    assert.deepEqual(await FetchLiveStatus(DUMMY_CHANNEL, 5000), { state: 'live', viewers: 128 });
});

test('§5.6.8: OPEN이고 시청자 0명도 live', async () => {
    fakeHttps({ body: ok({ status: 'OPEN', concurrentUserCount: 0 }) });
    assert.deepEqual(await FetchLiveStatus(DUMMY_CHANNEL, 5000), { state: 'live', viewers: 0 });
});

test('§5.6.8: OPEN이 아닌 문자열이면 off(viewers 없음)', async () => {
    for (const status of ['CLOSE', 'BLOCK', '']) {
        fakeHttps({ body: ok({ status, concurrentUserCount: 5 }) });
        assert.deepEqual(await FetchLiveStatus(DUMMY_CHANNEL, 5000), { state: 'off' });
        mock.restoreAll();
    }
});

test('§5.6.11: HTTP 200이 아니면 실패(status를 담는다)', async () => {
    fakeHttps({ status: 503, body: 'x' });
    await assert.rejects(FetchLiveStatus(DUMMY_CHANNEL, 5000), (err) => err instanceof Error && err.status === 503);
});

test('§5.6.11: status가 문자열이 아니거나 content가 없거나 JSON이 아니면 실패', async () => {
    for (const body of [ok({ status: 1 }), ok(null), JSON.stringify({ code: 200 }), 'not json', '']) {
        fakeHttps({ body });
        await assert.rejects(FetchLiveStatus(DUMMY_CHANNEL, 5000), Error, body);
        mock.restoreAll();
    }
});

test('§5.6.11: OPEN인데 concurrentUserCount가 0 이상의 정수가 아니면 실패', async () => {
    for (const count of [-1, 1.5, '10', null, undefined]) {
        fakeHttps({ body: ok({ status: 'OPEN', concurrentUserCount: count }) });
        await assert.rejects(FetchLiveStatus(DUMMY_CHANNEL, 5000), Error, String(count));
        mock.restoreAll();
    }
});

test('§5.6.11: 타임아웃이면 CHZZK_TIMEOUT으로 실패', async () => {
    const calls = fakeHttps({ respond: null });
    const p = FetchLiveStatus(DUMMY_CHANNEL, 5000);
    calls[0].req.timeout.cb();
    await assert.rejects(p, (err) => err.code === 'CHZZK_TIMEOUT');
});

test('§5.6.11: 통신 오류는 Error로 실패하고 에러에 채널 ID를 넣지 않는다', async () => {
    const calls = fakeHttps({ respond: null });
    const p = FetchLiveStatus(DUMMY_CHANNEL, 5000);
    const sys = new Error(`connect ECONNREFUSED ${DUMMY_CHANNEL}`);
    sys.code = 'ECONNREFUSED';
    calls[0].req.emit('error', sys);
    await assert.rejects(p, (err) => err instanceof Error
        && !String(err.message).includes(DUMMY_CHANNEL)
        && err.code !== undefined);
});

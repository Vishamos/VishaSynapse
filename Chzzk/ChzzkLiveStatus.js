const https = require('https');

// 치지직 비공식 live-status 조회 (명세 01 §5.6.1, §5.6.11, §5.6.12)
// 공식 API가 아니므로 ChzzkApi와 분리한다. 인증 정보(토큰·쿠키·Client 헤더)는 절대 보내지 않는다.
// 채널 ID·응답 본문은 로그와 에러에 넣지 않는다.
const HOST = 'api.chzzk.naver.com';
const OPEN_STATUS = 'OPEN';
const MAX_BODY_BYTES = 256 * 1024;

function codeError(code, extra = {}) {
    const err = new Error(code);
    err.code = code;
    return Object.assign(err, extra);
}

// 성공하면 { state: 'live', viewers } 또는 { state: 'off' }. 실패는 Error로 reject
function FetchLiveStatus(channelId, timeoutMs) {
    return new Promise((resolve, reject) => {
        const path = `/polling/v3.1/channels/${encodeURIComponent(channelId)}/live-status`;
        const headers = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' };
        const req = https.request({ hostname: HOST, path, method: 'GET', headers }, (res) => {
            let data = '';
            let failure = null;
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
                data += chunk;
                if (data.length > MAX_BODY_BYTES && !failure) {
                    failure = codeError('CHZZK_UNEXPECTED_RESPONSE');
                    req.destroy(failure);
                }
            });
            // 본문을 받는 도중 연결이 끊기면 'end'가 오지 않으므로 'close'에서 실패로 끝낸다.
            // 'error'는 'close'에서 처리하므로 여기서는 리스너만 둔다(리스너가 없으면 프로세스가 죽는다).
            res.on('error', () => {});
            res.on('close', () => {
                if (!res.complete) reject(failure || codeError('CHZZK_REQUEST_FAILED', { cause: 'RESPONSE_ABORTED' }));
            });
            res.on('end', () => {
                if (res.statusCode !== 200) {
                    reject(codeError('CHZZK_API_ERROR', { status: res.statusCode }));
                    return;
                }
                let content = null;
                try {
                    content = JSON.parse(data).content;
                } catch {
                    // 아래에서 형식 오류로 처리
                }
                if (!content || typeof content.status !== 'string') {
                    reject(codeError('CHZZK_UNEXPECTED_RESPONSE'));
                    return;
                }
                if (content.status !== OPEN_STATUS) {
                    resolve({ state: 'off' });
                    return;
                }
                const viewers = content.concurrentUserCount;
                if (!Number.isInteger(viewers) || viewers < 0) {
                    reject(codeError('CHZZK_UNEXPECTED_RESPONSE'));
                    return;
                }
                resolve({ state: 'live', viewers });
            });
        });
        req.setTimeout(timeoutMs, () => req.destroy(codeError('CHZZK_TIMEOUT')));
        req.on('error', (err) => {
            const known = err.code === 'CHZZK_TIMEOUT' || err.code === 'CHZZK_UNEXPECTED_RESPONSE';
            reject(known ? err : codeError('CHZZK_REQUEST_FAILED', { cause: err.code }));
        });
        req.end();
    });
}

module.exports = { FetchLiveStatus };

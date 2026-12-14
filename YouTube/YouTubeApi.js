const https = require('https');

// 유튜브(구글) 요청 공통부 (명세 03 §1.5, §6)
// 요청 헤더(Authorization)·요청 본문(client_secret, code, code_verifier, 토큰)·응답 본문은 로그와 에러에 넣지 않는다 (§2.6).
const API_HOST = 'www.googleapis.com';
const TOKEN_HOST = 'oauth2.googleapis.com';
const TOKEN_PATH = '/token';
const TIMEOUT_MS = 5000;                      // §4.6, §5.10
const SAFE_OAUTH_ERROR = /^[a-z_]{1,64}$/;    // 예: invalid_grant. 그 외 형식은 에러에 담지 않는다.

// 실패 코드 (§6.1). http_<상태>는 HttpCode로 만든다.
const FailCode = Object.freeze({
    TIMEOUT: 'timeout',
    REQUEST_FAILED: 'request_failed',
    UNAVAILABLE: 'youtube_unavailable',
});

function failError(code, extra = {}) {
    const err = new Error(code);
    err.code = code;
    return Object.assign(err, extra);
}

function HttpCode(status) {
    return `http_${status}`;
}

// 요청 하나를 보내고 { status, text }로 resolve. 타임아웃은 요청 전체(응답 본문 포함)에 건다.
function Send(host, method, path, headers, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
        const reqHeaders = { ...headers };
        if (payload !== null) reqHeaders['Content-Length'] = Buffer.byteLength(payload);
        const req = https.request({ hostname: host, path, method, headers: reqHeaders }, (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
                data += chunk;
            });
            // 본문을 받는 도중 연결이 끊기면 'end'가 오지 않으므로 'close'에서 실패로 끝낸다.
            res.on('error', () => {});
            res.on('close', () => {
                if (!res.complete) reject(failError(FailCode.REQUEST_FAILED, { cause: 'RESPONSE_ABORTED' }));
            });
            res.on('end', () => {
                resolve({ status: res.statusCode, text: data });
            });
        });
        const timer = setTimeout(() => {
            reject(failError(FailCode.TIMEOUT));
            req.destroy();
        }, timeoutMs);
        req.on('close', () => clearTimeout(timer));
        req.on('error', (err) => {
            reject(failError(FailCode.REQUEST_FAILED, { cause: err.code }));
        });
        if (payload !== null) req.write(payload);
        req.end();
    });
}

function ParseJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

// 구글 OAuth 토큰 엔드포인트 (§3.2, §3.3). params는 form으로 보낸다.
// 실패하면 status와 oauthError(invalid_grant 같은 코드형 값)만 담은 Error로 reject한다.
async function TokenRequest(params, { timeoutMs = TIMEOUT_MS } = {}) {
    const payload = new URLSearchParams(params).toString();
    const { status, text } = await Send(TOKEN_HOST, 'POST', TOKEN_PATH,
        { 'Content-Type': 'application/x-www-form-urlencoded' }, payload, timeoutMs);
    const json = ParseJson(text);
    if (status === 200) {
        if (!json || typeof json !== 'object') throw failError(FailCode.REQUEST_FAILED, { cause: 'INVALID_JSON' });
        return json;
    }
    const oauthError = json && typeof json.error === 'string' && SAFE_OAUTH_ERROR.test(json.error) ? json.error : undefined;
    throw failError(HttpCode(status), { status, oauthError });
}

// YouTube Data API 요청. query는 객체, body는 JSON으로 보낸다. HTTP 200만 성공 (§4.6)
async function ApiRequest(method, path, { accessToken, query, body, timeoutMs = TIMEOUT_MS } = {}) {
    const fullPath = query ? `${path}?${new URLSearchParams(query)}` : path;
    const headers = { Authorization: `Bearer ${accessToken}` };
    let payload = null;
    if (body !== undefined) {
        payload = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
    }
    const { status, text } = await Send(API_HOST, method, fullPath, headers, payload, timeoutMs);
    if (status !== 200) throw failError(HttpCode(status), { status });
    const json = ParseJson(text);
    if (!json || typeof json !== 'object') throw failError(FailCode.REQUEST_FAILED, { cause: 'INVALID_JSON' });
    return json;
}

// auth(YouTubeAuth)의 토큰으로 요청한다. 토큰이 없으면 youtube_unavailable,
// 401이면 갱신을 한 번 하고 다시 시도한다 (§6.2). 실패는 §6.1 코드를 err.code에 담는다.
function CreateClient({ auth, request = ApiRequest }) {
    function ToFailure(err) {
        return err.authRequired ? failError(FailCode.UNAVAILABLE) : err;
    }

    async function Call(method, path, options = {}) {
        let accessToken;
        try {
            accessToken = await auth.GetAccessToken();
        } catch (err) {
            throw ToFailure(err);
        }
        try {
            return await request(method, path, { ...options, accessToken });
        } catch (err) {
            if (err.status !== 401) throw err;
        }
        try {
            accessToken = await auth.Refresh();
        } catch (err) {
            throw ToFailure(err);
        }
        return request(method, path, { ...options, accessToken });
    }

    return { Call };
}

module.exports = { FailCode, TokenRequest, ApiRequest, CreateClient };

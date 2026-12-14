const http = require('http');
const { Log, LogCode } = require('../VishaSynapse/VSLog');

// OAuth 콜백을 받는 로컬 HTTP 서버 (명세 01 §5.2)
// 쿼리(code·state)는 로그로 출력하지 않는다. 브라우저에는 결과 문구만 보여 준다.
const TEXT_SUCCESS = '연동 완료, 창을 닫아도 됩니다.';
const TEXT_FAILURE = '연동 실패. 서버 콘솔을 확인하세요.';

function Reply(res, status, text) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
}

// onCallback({ code, state, error }) → Promise<boolean>(성공 여부)
// host·port·path는 config의 RedirectUri·CallbackPort에서 온다.
// 유튜브 콜백(명세 03 §3.2)도 이 서버를 쓴다. 로그 이름과 코드만 바꿔 준다.
const CHZZK_LOG = { name: '치지직', ready: LogCode.CHZZK_CALLBACK_READY, failed: LogCode.CHZZK_CALLBACK_FAILED };

function StartCallbackServer({ host, port, path, onCallback, log = CHZZK_LOG }) {
    const server = http.createServer(async (req, res) => {
        try {
            // 비정상 요청 대상(예: `//`)은 URL 해석이 실패할 수 있어 404로 답한다.
            let url;
            try {
                url = new URL(req.url, 'http://localhost');
            } catch {
                Reply(res, 404, 'Not Found');
                return;
            }
            if (req.method !== 'GET' || url.pathname !== path) {
                Reply(res, 404, 'Not Found');
                return;
            }
            let ok = false;
            try {
                ok = await onCallback({
                    code: url.searchParams.get('code'),
                    state: url.searchParams.get('state'),
                    error: url.searchParams.get('error'),
                });
            } catch (err) {
                Log.Error(log.failed, `${log.name} 콜백 처리 오류: ${err.code || err.name}`);
            }
            Reply(res, ok ? 200 : 400, ok ? TEXT_SUCCESS : TEXT_FAILURE);
        } catch (err) {
            // 응답 중 예외가 핸들러 밖으로 새지 않게 한다. 요청 내용은 로그에 쓰지 않는다.
            Log.Error(log.failed, `${log.name} 콜백 요청 처리 오류: ${err.code || err.name}`);
        }
    });
    server.on('error', (err) => {
        Log.Error(log.failed, `${log.name} 콜백 서버 오류: ${err.code || err.name}`);
    });
    server.on('listening', () => {
        Log.Info(log.ready, `${log.name} 콜백 서버 대기: ${port}포트`);
    });
    server.listen(port, host);
    return {
        Close() {
            server.close();
        },
    };
}

module.exports = { StartCallbackServer };

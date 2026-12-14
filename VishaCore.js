const { loadEnv } = require('./Env');
const Data = require('./Data');
const { testConnection, closePool } = require('./VIshaDB/VSDB');
const { SocketServer, StopAccepting, CloseAllClients } = require('./VishaSynapse/VSServer');
const { serverEvents } = require('./VishaSynapse/VSServerData');
const { Log, LogCode, WriteExit, ClearScenario } = require('./VishaSynapse/VSLog');
const SecretStore = require('./Secret/SecretStore');
const ChzzkStatus = require('./Chzzk/ChzzkStatus');
const { CreateAuth } = require('./Chzzk/ChzzkAuth');
const { CreateSession } = require('./Chzzk/ChzzkSession');
const { CreateBroadcast } = require('./Chzzk/ChzzkBroadcast');
const ObsInput = require('./ObsInput/ObsInput');
const { CreateRelay } = require('./ObsInput/ObsInputRelay');
const YouTubeAuth = require('./YouTube/YouTubeAuth');
const YouTubeApi = require('./YouTube/YouTubeApi');
const { CreateYouTubeBroadcast } = require('./YouTube/YouTubeBroadcast');

const CLIENT_SECRET_NAME = 'chzzk_client_secret';
const YOUTUBE_CLIENT_SECRET_NAME = 'youtube_client_secret'; // 명세 03 §2.3

// 프로세스 종료 코드 (명세 02 §2.6f). 1(예기치 못한 오류)은 Node 기본 동작에 맡긴다.
const ExitCode = Object.freeze({
    ENV_LOAD_FAILED: 2,
    CONFIG_LOAD_FAILED: 3,
    PORT_IN_USE: 4,
    SERVER_START_FAILED: 5,
});

// 서버 프로세스가 시작할 때 시나리오 로그를 비운다. .env 로드 전 (명세 02 §6.13.10)
ClearScenario();

// 모든 종료 경로(종료 코드 0·1·2·3·4·5)에서 종료 코드를 시나리오 로그에 남긴다
process.on('exit', WriteExit);

// RedirectUri에 허용하는 호스트 (명세 01 §4). URL.hostname은 IPv6를 브래킷 포함으로 돌려준다
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const TOKEN_SAVE_WAIT_MS = 5 * 1000; // 명세 02 §2.6d ②

// 정상 종료 때 닫을 치지직 객체 (StartChzzk가 만든 뒤 채운다)
let chzzkAuth = null;
let chzzkSession = null;
let youtubeAuth = null;
let obsRelay = null;
let broadcast = null;
let youtubeBroadcast = null;
let shuttingDown = false;

// 치지직을 쓰지 않으면 상태는 disabled 그대로 두고 이유만 남긴다 (명세 01 §5.5)
function SkipChzzk(reason) {
    Log.Info(LogCode.CHZZK_STATUS, `치지직 상태: disabled (${reason})`);
}

// 치지직 연동 시작: 토큰이 없으면 OAuth(§5.2), 있으면 세션(§5.4). 중계 서버 시작을 막지 않는다 (명세 02 §2.3)
async function StartChzzk(config, dbOk) {
    const chzzk = config.Chzzk || {};
    if (typeof chzzk.ClientId !== 'string' || chzzk.ClientId === '') {
        SkipChzzk('Chzzk.ClientId 없음');
        return;
    }
    if (!URL.canParse(chzzk.RedirectUri)) {
        SkipChzzk('Chzzk.RedirectUri 형식 오류');
        return;
    }
    if (!LOOPBACK_HOSTS.has(new URL(chzzk.RedirectUri).hostname)) {
        SkipChzzk('Chzzk.RedirectUri 루프백 아님');
        return;
    }
    if (!dbOk) {
        SkipChzzk('시작 시 DB 연결 실패 또는 TLS 미사용');
        return;
    }
    let clientSecret;
    try {
        clientSecret = await SecretStore.get(CLIENT_SECRET_NAME);
    } catch (err) {
        SkipChzzk(`Client Secret 읽기 실패: ${err.code || err.name}`);
        return;
    }
    if (!clientSecret) {
        SkipChzzk('Client Secret 없음');
        return;
    }

    let auth = null;
    let session = null;
    const RequireAuth = () => {
        session.Stop();
        auth.StartAuthFlow();
    };
    auth = CreateAuth({
        clientId: chzzk.ClientId,
        clientSecret,
        redirectUri: chzzk.RedirectUri,
        callbackPort: chzzk.CallbackPort,
        secretStore: SecretStore,
        setState: ChzzkStatus.SetState,
        setAuthUrl: ChzzkStatus.SetAuthUrl,
        onAuthorized: () => session.Start(),
        onAuthRequired: RequireAuth,
    });
    session = CreateSession({
        auth,
        setState: ChzzkStatus.SetState,
        onChat: ChzzkStatus.ForwardChat,
        onAuthRequired: RequireAuth,
    });
    chzzkAuth = auth;
    chzzkSession = session;
    broadcast.SetOfficial({ auth, clientId: chzzk.ClientId, clientSecret });

    let hasToken;
    try {
        hasToken = await auth.LoadToken();
    } catch (err) {
        SkipChzzk(`토큰 읽기 실패: ${err.code || err.name}`);
        return;
    }
    if (hasToken) {
        session.Start();
    } else {
        auth.StartAuthFlow();
    }
}

// 유튜브를 쓰지 않으면 연동 상태는 disabled로 두고 이유만 남긴다 (명세 03 §2.2, §6.3)
function SkipYouTube(reason) {
    YouTubeAuth.SetState(YouTubeAuth.YouTubeState.DISABLED, reason);
}

// 유튜브 인증 시작: 토큰이 없으면 OAuth(명세 03 §3.1), 있으면 연결됨. 중계 서버·치지직을 막지 않는다
async function StartYouTube(config, dbOk) {
    const youtube = config.YouTube || {};
    if (typeof youtube.ClientId !== 'string' || youtube.ClientId === '') {
        SkipYouTube('YouTube.ClientId 없음');
        return;
    }
    if (!Number.isInteger(youtube.CallbackPort) || youtube.CallbackPort < 1 || youtube.CallbackPort > 65535) {
        SkipYouTube('YouTube.CallbackPort 형식 오류');
        return;
    }
    if (!dbOk) {
        SkipYouTube('시작 시 DB 연결 실패 또는 TLS 미사용');
        return;
    }
    let clientSecret;
    try {
        clientSecret = await SecretStore.get(YOUTUBE_CLIENT_SECRET_NAME);
    } catch (err) {
        SkipYouTube(`Client Secret 읽기 실패: ${err.code || err.name}`);
        return;
    }
    if (!clientSecret) {
        SkipYouTube('Client Secret 없음');
        return;
    }
    const auth = YouTubeAuth.CreateAuth({
        clientId: youtube.ClientId,
        clientSecret,
        callbackPort: youtube.CallbackPort,
        secretStore: SecretStore,
    });
    youtubeAuth = auth;
    let hasToken;
    try {
        hasToken = await auth.LoadToken();
    } catch (err) {
        youtubeAuth = null;
        SkipYouTube(`토큰 읽기 실패: ${err.code || err.name}`);
        return;
    }
    // 토큰이 없어도 붙인다. 인증 전 조회는 youtube_unavailable → unknown (명세 03 §4.6)
    if (youtubeBroadcast) youtubeBroadcast.SetClient(YouTubeApi.CreateClient({ auth }));
    if (!hasToken) auth.StartAuthFlow();
}

// 정상 종료 (명세 02 §2.6d). server.shutdown과 Ctrl+C(SIGINT)가 같은 순서를 쓴다 (§2.6e)
async function Shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    Log.Info(LogCode.SERVER_SHUTDOWN, '정상 종료 시작');
    // ① 새 접속 받지 않음
    StopAccepting();
    // ② 진행 중인 토큰 저장을 최대 5초 기다림
    const pendingAuths = [chzzkAuth, youtubeAuth].filter(Boolean);
    if (pendingAuths.length > 0) {
        let timer = null;
        const timeout = new Promise((resolve) => {
            timer = setTimeout(resolve, TOKEN_SAVE_WAIT_MS);
        });
        await Promise.race([Promise.all(pendingAuths.map((auth) => auth.WaitPending())), timeout]);
        clearTimeout(timer);
    }
    // ③ 모든 클라이언트를 1001로 끊음
    await CloseAllClients();
    // ④ 치지직 세션·콜백 서버·DB 풀 닫기
    ObsInput.Stop();
    if (obsRelay) obsRelay.Stop();
    if (broadcast) broadcast.Dispose();
    if (chzzkSession) chzzkSession.Stop();
    if (chzzkAuth) chzzkAuth.Stop();
    if (youtubeAuth) youtubeAuth.Stop();
    try {
        await closePool();
    } catch {
        // 끝내는 중이므로 풀 닫기 실패는 무시하고 정상 종료 코드로 끝낸다
    }
    // ⑤ 종료 코드 0
    process.exit(0);
}

// 시작 순서: .env → config → DB 연결 확인 → 중계 서버 → 치지직 (명세 01 §5.1, 명세 02 §2.3). OBS는 보류 (§7.0)
(async () => {
    // 41이 아직 없으므로 쌓였다가 다음 41에게 간다 (명세 02 §6.13.5)
    Log.Info(LogCode.SERVER_STARTING, '클라이언트 실행');
    if (!loadEnv()) {
        process.exitCode = ExitCode.ENV_LOAD_FAILED;
        return;
    }
    const serverData = await Data.loadData();
    if (!serverData) {
        console.error('설정 파일을 불러오지 못해 종료합니다.');
        process.exitCode = ExitCode.CONFIG_LOAD_FAILED;
        return;
    }
    // DB 연결이 실패해도 서버는 계속 동작한다 (§2.5). 치지직만 건너뛴다 (§2.5a)
    const dbOk = await testConnection();
    ChzzkStatus.Init();
    // 방송 정보는 치지직 연동과 별개로 시작한다. 공식 API는 연동이 시작된 뒤 SetOfficial로 붙는다 (명세 01 §5.6)
    const channelId = serverData.Chzzk && typeof serverData.Chzzk.ChannelId === 'string' ? serverData.Chzzk.ChannelId.trim() : '';
    // 유튜브 ClientId가 없으면 broadcast.*에 youtube 키를 넣지 않는다 (명세 03 §4.5)
    const youtubeClientId = serverData.YouTube && serverData.YouTube.ClientId;
    if (typeof youtubeClientId === 'string' && youtubeClientId !== '') youtubeBroadcast = CreateYouTubeBroadcast();
    broadcast = CreateBroadcast({ channelId, youtube: youtubeBroadcast });
    broadcast.Init();
    ObsInput.Init();
    try {
        await SocketServer(serverData.SocketPort);
    } catch (err) {
        // 포트 사용 중이면 4, 그 밖(포트 값 오류 포함)은 5 (§2.6f, §2.6h)
        Log.Error(LogCode.SERVER_START_FAILED, `중계 서버 시작 실패: ${err.code || err.name}`);
        try {
            await closePool();
        } catch (closeErr) {
            // 정리 실패로 종료 코드가 1이 되면 컨트롤러가 반복 재시작한다. 원래 종료 코드로 끝낸다 (§2.6i)
            console.error(`DB 풀 닫기 실패: ${closeErr.code || closeErr.name}`);
        }
        process.exitCode = err.code === 'EADDRINUSE' ? ExitCode.PORT_IN_USE : ExitCode.SERVER_START_FAILED;
        return;
    }
    // 중계 서버가 열린 뒤부터 정상 종료 순서를 쓴다. 그 전의 Ctrl+C는 Node 기본 동작(즉시 종료)
    serverEvents.on('shutdown', Shutdown);
    process.on('SIGINT', Shutdown);
    // OBS 입력: 접속 실패가 서버 시작을 막지 않는다 (명세 02 §7.4.4)
    try {
        obsRelay = CreateRelay(ObsInput.ReadSettings(serverData.ObsInput));
        ObsInput.Start(serverData.ObsInput, obsRelay);
    } catch (err) {
        Log.Warn(LogCode.OBS_INPUT_STATUS, `OBS 입력 시작 오류: ${err.code || err.name}`);
    }
    try {
        await StartChzzk(serverData, dbOk);
    } catch (err) {
        SkipChzzk(`시작 오류: ${err.code || err.name}`);
    }
    try {
        await StartYouTube(serverData, dbOk);
    } catch (err) {
        SkipYouTube(`시작 오류: ${err.code || err.name}`);
    }
})();

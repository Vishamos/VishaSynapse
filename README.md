# VishaSynapse

방송·버추얼 활동에 쓰는 여러 프로그램을 하나로 이어 주는 Node.js 중계 서버입니다.

> **개발 중인 프로젝트입니다.** 개인 방송 환경에 맞춰 만들고 있어, 다른 환경에서 바로 쓰기는 어렵습니다.

## 하는 일

- **중계 서버**: Vishamos, Face, 컨트롤러 같은 프로그램이 WebSocket으로 접속하면, 메시지의 목적지에 따라 해당 프로그램으로 전달합니다.
- **치지직 연동**: 치지직 공식 Open API로 내 채널의 채팅과 후원 이벤트를 받아 컨트롤러에 전달합니다.
- **OBS 입력 연동**: OBS의 input-overlay 플러그인에서 게임 PC의 키보드·마우스 입력을 받아 Vishamos에 전달합니다.
- **비밀 값 관리**: API 키와 토큰은 MariaDB에 AES-256-GCM으로 암호화해 저장합니다. 코드와 저장소에는 비밀 값을 두지 않습니다.

## 진행 상황

| 기능 | 상태 |
|---|---|
| DB 연결 (TLS), 비밀 값 암호화 저장 | 완료 |
| 중계 서버 (등록·중계·연결 상태·로그·자동 종료) | 완료 |
| 치지직 공식 Open API 연동 (로그인·채팅·후원 수신) | 완료 |
| OBS 입력 연동 (input-overlay) | 구현, 실제 환경 확인 중 |
| OBS 제어 (obs-websocket) | 보류 |
| Discord 연동 | 기획 전 |

## 요구 사항

- Windows
- Node.js 26 이상
- MariaDB (TLS 설정 필요)
- 치지직 개발자 센터에 등록한 애플리케이션 (채팅 메시지 조회, 후원 조회 권한)
- (선택) OBS와 input-overlay 플러그인

## 설치

```bash
git clone https://github.com/Vishamos/VishaSynapse.git
cd VishaSynapse
npm ci --ignore-scripts
```

의존성 설치 스크립트는 실행하지 않습니다(`--ignore-scripts`). 이 프로젝트의 의존성은 설치 스크립트 없이 동작합니다.

## 설정 위치

설정과 비밀 값은 저장소가 아니라 `%LOCALAPPDATA%\VishaSTD\server\`에 둡니다. 저장소에는 예시 파일도 두지 않습니다.

| 파일 | 내용 | 만드는 쪽 |
|---|---|---|
| `.env` | DB 접속 정보와 암호화 키 (`ENV_DB_HOST`, `ENV_DB_PORT`, `ENV_DB_USER`, `ENV_DB_PASS`, `ENV_DB_NAME`, `ENV_SECRET_KEY`) | 사용자 |
| `db-ca.pem` | DB 서버의 CA 인증서 | 사용자 |
| `config.json` | 일반 설정 (첫 실행 시 기본값으로 자동 생성) | 서버 |

`config.json`의 주요 항목:

| 항목 | 기본값 | 내용 |
|---|---|---|
| `SocketPort` | 4000 | 중계 서버 WebSocket 포트 |
| `Chzzk.ClientId` | (빈 값) | 치지직 애플리케이션 Client ID. 비어 있으면 치지직 연동 없이 시작합니다 |
| `Chzzk.CallbackPort`, `Chzzk.RedirectUri` | 4100, `http://localhost:4100/chzzk/callback` | 치지직 로그인 콜백. 개발자 센터에 등록한 주소와 같아야 합니다 |
| `ObsInput.Host`, `ObsInput.Port` | (빈 값), 16899 | input-overlay 접속 주소. `Host`가 비어 있으면 OBS 입력 연동을 쓰지 않습니다 |
| `ControllerShutdownMinutes` | 10 | 컨트롤러 연결이 끊긴 뒤 서버가 스스로 종료할 때까지의 시간(분). 0이면 자동 종료하지 않습니다 |

치지직 Client Secret은 파일에 두지 않고, 서버 PC에서 아래 명령으로 입력해 DB에 암호화 저장합니다.

```bash
node tools/set-secret.js
```

## 실행

```bash
node VishaCore.js
```

- `start.bat`을 더블클릭해도 됩니다. `.env`가 없으면 설정 폴더를 열어 주고, 있으면 의존성을 설치한 뒤 서버를 시작합니다(실행할 때마다 `npm ci`를 다시 합니다).
- 종료는 콘솔에서 Ctrl+C입니다. 컨트롤러가 연결되어 있으면 컨트롤러에서 종료할 수 있습니다.
- 처음 치지직을 쓸 때는 서버 PC의 브라우저로 치지직 로그인·동의를 한 번 해야 합니다.
- 종료 코드(2: `.env` 로드 실패, 4: 포트 사용 중 등)는 [통신 규칙 §10](docs/protocol/README.md#10-서버-실행종료설정-컨트롤러용-확정-2026-11-27)에 있습니다.

## 확인용 명령

```bash
npm test                        # 자동 테스트 (외부 통신 없음)
node tools/db-check.js          # DB 연결·TLS 확인
node tools/secret-selftest.js   # 비밀 값 암호화 저장 확인
node tools/chzzk-check.js       # 치지직 앱 인증 확인
```

## 주의

- 중계 서버에는 접속 인증이 없습니다. **로컬 네트워크(같은 공유기) 안에서만** 사용하고, 포트를 인터넷에 열지 마세요.
- 컨트롤러(시그니처 41)는 서버와 같은 PC에서만 등록할 수 있습니다.

## 문서

- [클라이언트 통신 규칙](docs/protocol/README.md): 서버에 접속하는 앱을 만들 때 기준
- [구조](docs/ARCHITECTURE.md)
- 기술 명세: [치지직 연동·비밀 값 저장](docs/tech_spec/01_chzzk_openapi_and_secret_db.md), [중계 서버](docs/tech_spec/02_relay_server.md)

## 라이선스

[MIT](LICENSE)

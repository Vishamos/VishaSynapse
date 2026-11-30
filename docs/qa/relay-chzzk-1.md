# qa 시나리오: 명세 02 Relay-1∼9 · 명세 01 Chzzk-1∼4·6·7

- 작성: 2026-11-27 (VishaSynapse-QA), 기준 커밋 0128466
- 자동 테스트로 확인한 것: `test/` 8개 파일(87개), `node --test test/`. 아래는 `node VishaCore.js` 실제 실행·컨트롤러·치지직 실연동이 필요해 자동으로 못 한 것이다.
- **상태: 로그 지점 대기.** 판정은 `logs/qa-scenario.log`로 하는데, 이 파일에 쓰는 코드가 아직 없다(VishaSynapse-#12). 반영되기 전에는 각 시나리오의 "지금 확인하는 방법"(콘솔 문장·종료 코드)으로 사용자가 직접 볼 수 있다.

## 실행 전 준비
- 실행 전에 서버를 끈 상태에서 `logs/qa-scenario.log`를 지운다.
- 종료 코드는 PowerShell에서 서버가 끝난 직후 `$LASTEXITCODE`로 본다.
- 시나리오 1∼6은 **실제 설정·비밀 값을 쓰지 않는 임시 폴더**에서 돌린다. 그 창에서만 `LOCALAPPDATA`를 임시 폴더로 바꾸므로 실제 `.env`·`config.json`·DB·치지직에 닿지 않는다(DB는 접속 정보가 없어 바로 실패하고, 치지직은 `ClientId`가 비어 `disabled`).
  ```powershell
  $qa = "$env:TEMP\vs-qa"
  New-Item -ItemType Directory -Force "$qa\VishaSTD\server" | Out-Null
  New-Item -ItemType File -Force "$qa\VishaSTD\server\.env" | Out-Null   # 빈 파일
  '{"SocketPort":47125,"Chzzk":{"ClientId":""},"ControllerShutdownMinutes":10}' | Set-Content -Encoding utf8 "$qa\VishaSTD\server\config.json"
  $env:LOCALAPPDATA = $qa      # 이 창에서만 바뀐다
  ```
- 시나리오 7∼10은 실제 환경(평소 창, 실제 `.env`·DB·치지직)과 VishasController가 필요하다.

---

## 시나리오 1: Ctrl+C 정상 종료 (§2.6d·§2.6e, 종료 코드 0)
조작:
1. 준비한 창에서 `node VishaCore.js`를 실행한다.
2. 콘솔에 "WebSocket 서버가 47125포트에서 실행 중입니다."가 나오면 Ctrl+C를 한 번 누른다.

기대 로그 (순서대로):
- server_starting
- db_connect_failed
- server_started
- chzzk_status
- server_shutdown
- process_exit code=0

시간 조건: server_shutdown → process_exit 3초 이내 (치지직·클라이언트가 없으므로 기다릴 것이 없음)

지금 확인하는 방법: 콘솔에 "정상 종료 시작", `$LASTEXITCODE`가 `0`.

## 시나리오 2: Ctrl+C 두 번 (§2.6e)
조작:
1. 시나리오 1처럼 실행하고, 실행 중이 되면 Ctrl+C를 빠르게 두 번 누른다.

기대 로그 (순서대로):
- server_started
- server_shutdown
- process_exit code=0

추가 조건: server_shutdown이 **한 번만** 있다.

지금 확인하는 방법: "정상 종료 시작"이 한 번, `$LASTEXITCODE`가 `0`.

## 시나리오 3: 포트 사용 중 (§2.6f·§2.6h, 종료 코드 4)
조작:
1. 준비한 창 A에서 `node VishaCore.js`를 실행해 둔다.
2. 새 PowerShell 창 B에서 준비 단계의 `$qa`·`$env:LOCALAPPDATA` 두 줄만 다시 실행하고 `node VishaCore.js`를 실행한다.
3. 창 B가 끝나면 창 A는 Ctrl+C로 끈다.

기대 로그 (창 B 부분, 순서대로):
- server_starting
- server_start_failed
- process_exit code=4

추가 조건: 창 B에 Node 오류 스택(`Error: listen EADDRINUSE` 같은 처리되지 않은 오류)이 나오지 않는다.

지금 확인하는 방법: 창 B 콘솔에 "중계 서버 시작 실패: EADDRINUSE", `$LASTEXITCODE`가 `4`.

## 시나리오 4: 잘못된 포트 값 (§2.6f, 종료 코드 5)
조작:
1. 임시 `config.json`의 `SocketPort`를 `0`으로 바꾸고 `node VishaCore.js`를 실행한다. 끝나면 `47125`로 되돌린다.

기대 로그 (순서대로):
- server_starting
- server_start_failed
- process_exit code=5

지금 확인하는 방법: "중계 서버 시작 실패: SOCKET_PORT_INVALID", `$LASTEXITCODE`가 `5`.

## 시나리오 5: 설정 파일 깨짐 (§2.6f, 종료 코드 3)
조작:
1. 임시 `config.json` 내용을 `{`로 바꾸고 `node VishaCore.js`를 실행한다. 끝나면 준비 단계의 내용으로 되돌린다.

기대 로그 (순서대로):
- server_starting
- process_exit code=3

추가 조건: server_started가 없다.

지금 확인하는 방법: "설정 파일 읽기 실패: …", `$LASTEXITCODE`가 `3`.

## 시나리오 6: .env 없음 (§2.6f, 종료 코드 2)
조작:
1. 임시 폴더의 `.env`를 지우고 `node VishaCore.js`를 실행한다. 끝나면 빈 `.env`를 다시 만든다.

기대 로그 (순서대로):
- server_starting
- process_exit code=2

지금 확인하는 방법: ".env 로드 실패: ENOENT", `$LASTEXITCODE`가 `2`.

---

## 시나리오 7: 컨트롤러 등록과 server.shutdown (§5.9.1, §6.13.5, §7.1.3a, §2.6b·§2.6d)
조작 (실제 환경, VishasController 필요):
1. 평소 창에서 `node VishaCore.js`를 실행한다.
2. 같은 PC에서 VishasController를 켠다.
3. 컨트롤러에서 서버 종료(`server.shutdown`)를 누른다.

기대 로그 (순서대로):
- server_starting
- server_started
- client_connected
- client_registered
- server_shutdown
- client_disconnected
- process_exit code=0

시간 조건: client_connected → client_registered 1초 이내, server_shutdown → process_exit 9초 이내(토큰 저장 대기 최대 5초 + 연결 종료 대기 최대 3초)

## 시나리오 8: 컨트롤러 부재 자동 종료 (§5.9.4∼5.9.7, §5.9.10)
조작 (실제 환경, VishasController 필요):
1. 서버와 컨트롤러를 켠 뒤, 컨트롤러에서 `ControllerShutdownMinutes`를 `1`로 바꾼다(`config.set`).
2. 컨트롤러를 끄고 기다린다.

기대 로그 (순서대로):
- client_disconnected
- server_controller_lost
- server_auto_shutdown
- server_shutdown
- process_exit code=0

시간 조건: server_controller_lost → server_auto_shutdown 55∼65초

변형 8b: 2번에서 컨트롤러를 끈 뒤 1분 안에 다시 켠다 → server_controller_lost 뒤 client_registered가 오고, 그 뒤 2분 동안 server_auto_shutdown이 없다.
끝나면 컨트롤러에서 값을 `10`으로 되돌린다.

## 시나리오 9: 치지직 인증 URL과 자동 재발급 (§7.1.3b·§7.1.3c, 명세 01 §5.2)
조작 (실제 환경, 치지직 토큰이 없는 상태 또는 권한을 철회한 상태, VishasController 필요):
1. 서버와 컨트롤러를 켠다. 컨트롤러에 인증 URL이 보이는지 본다.
2. 열지 않고 21분 기다린다(재발급 2회).
3. 컨트롤러에 마지막으로 보인 URL로 연동한다.

기대 로그 (순서대로):
- chzzk_callback_ready
- chzzk_auth_required
- chzzk_status
- chzzk_status

추가 조건: 2번의 21분 동안 chzzk_auth_required는 **한 번만** 있다(재발급 때는 남기지 않음). 3번 뒤 마지막 chzzk_status는 콘솔 "치지직 상태: connected"와 맞는다. 처음 URL(10분 지남)로 연동하면 실패해야 한다.

## 시나리오 10: 다른 기기의 41 등록 거부 (§5.9.2, §6.13.8)
조작 (LAN의 다른 PC·휴대폰이 필요해 "프로젝트 사이 확인"에 가깝다):
1. 서버와 같은 PC의 컨트롤러를 켠다.
2. 다른 기기에서 41로 등록을 시도한다(VishasController를 다른 PC에서 실행하는 등).

기대 로그 (순서대로):
- client_connected
- client_error_sent

추가 조건: 같은 PC의 컨트롤러는 끊기지 않는다. 다른 기기는 403 `forbidden`을 받고 연결은 유지된다.

---

## 결과
| 시나리오 | 결과 | 실패한 줄 |
|---|---|---|
| 1∼10 | 로그 지점 대기 (VishaSynapse-#12) | |

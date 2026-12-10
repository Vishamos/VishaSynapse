# qa 시나리오: 명세 02 OBS-1·2(§7.4) · Relay-16(§5.10) · 명세 01 Chzzk-5

- 작성: 2026-12-01 (VishaSynapse-QA), 기준 커밋 eb7ceb0
- 자동 테스트로 확인한 것: `test/ObsInput.test.js`(가짜 input-overlay 서버로 연결·재연결·상태·64KB), `test/ObsInputRelay.test.js`(거르기·변환·이동 주기·끊김 up·1분 건수), `test/VSClientStatus.test.js`(client.list·client.status, ping은 가짜 타이머), `test/ChzzkAuth.test.js`(state 비교). 아래는 실제 OBS·Vishamos·컨트롤러·`node VishaCore.js` 실행이 필요해 자동으로 못 한 것이다.
- **상태: 종료(2026-12-10). 1·2·4 사용자 확인, 5 qa 실행 통과(2026-12-01), 3은 실행하지 않음**(사용자 판단, VishaSynapse-#17). 준비·로그 파일 비우기는 `docs/qa/relay-chzzk-1.md`의 "실행 전 준비"와 같다.
- 시나리오 로그에는 code 소문자만 남는다(`OBS_INPUT_STATUS` → `obs_input_status`). 상태 값(connected 등)·건수는 로그 파일에 없으므로 "눈으로 확인"은 컨트롤러 화면이나 서버 콘솔로 본다.

---

## 시나리오 1: input-overlay 연결과 재연결 (§7.4.2∼7.4.6, §7.4.15)
준비: `%LOCALAPPDATA%\VishaSTD\server\config.json`의 `ObsInput.Host`에 송출컴 주소, `Source`에 게임컴 `io_client`의 `-n` 이름(실측 `gamepc`, 모르면 `""`). 고친 뒤 서버를 다시 켠다(시작할 때만 읽음). 항목별 설명은 VishaSynapse-#17 "준비: 서버 설정". 송출컴 OBS에서 input-overlay WebSocket 서버를 켠다.
조작:
1. 서버를 실행한다.
2. 컨트롤러(41)를 켠다.
3. 송출컴 OBS를 끈다. 10초 이상 기다린다.
4. OBS를 다시 켠다.
5. Ctrl+C로 서버를 끈다.

기대 로그 (순서대로):
- server_started
- obs_input_status
- obs_input_status
- obs_input_status
- obs_input_status
- server_shutdown
- process_exit code=0

시간 조건: 4번(OBS 켜기, input-overlay 서버가 뜬 뒤) → 마지막 `obs_input_status` 3초+접속 시간 이내.
눈으로 확인: 서버 콘솔의 상태가 disconnected → connected → disconnected → connected 순서. 3번에서 OBS가 꺼진 동안 disconnected 줄이 재시도마다 늘지 않는다(한 번). 컨트롤러는 2번 직후 `obs.input.status`(현재 상태)를 받는다.

## 시나리오 2: 게임컴 입력 → Vishamos (§7.4.7∼7.4.12)
조작:
1. 시나리오 1처럼 연결하고 Vishamos(11)를 켠다.
2. 게임컴에서 키 하나를 2초 동안 누르고 뗀다. 마우스 왼쪽 버튼을 누르고 뗀다. 휠을 아래로 한 칸 굴린다. 마우스를 5초 동안 움직인다.
3. 송출컴에서 키를 누른다(거르기 확인).
4. 1분 이상 기다린 뒤 서버를 끈다.

기대 로그 (순서대로):
- obs_input_status
- obs_input_count

눈으로 확인: Vishamos가 키 down 한 번·up 한 번(누르는 동안 반복 down 없음), 버튼 down·up, 휠(rotation 음수), 이동 좌표(초당 약 30회 이하)를 받는다. 송출컴 입력은 Vishamos에 가지 않는다. 서버 콘솔 1분 건수의 "버림"에 이동 좌표 덮어쓴 수가 들어가지 않는다(수천 건이 아님).

## 시나리오 3: 키를 누른 채 연결 끊김 (§7.4.14)
조작:
1. 시나리오 2 상태에서 게임컴 키 하나를 누르고 있는다.
2. 누른 채로 송출컴 OBS를 끈다(또는 송출컴 네트워크를 끊는다).

기대 로그 (순서대로):
- obs_input_status

눈으로 확인: Vishamos에서 그 키가 떼어진 상태가 된다(up을 받음).

## 시나리오 4: 컨트롤러 연결 상태 표시 (§5.10)
조작:
1. 서버를 실행하고 Vishamos(11)를 켠다.
2. 컨트롤러(41)를 켠다.
3. Vishamos를 끈다.

기대 로그 (순서대로):
- client_registered
- client_registered
- client_disconnected

눈으로 확인: 컨트롤러가 2번에서 11(connected) 목록을 받고, 3번에서 11이 disconnected(closed)로 바뀐다.

## 시나리오 5: RedirectUri 루프백 아님 (명세 01 §4, Chzzk-5)
준비: 임시 폴더 환경(`relay-chzzk-1.md` 시나리오 1∼6 방식)에서 `config.json`의 `Chzzk`를 `{"ClientId":"dummy","CallbackPort":4100,"RedirectUri":"http://192.0.2.1:4100/chzzk/callback"}`로 둔다(192.0.2.1은 문서용 주소).
조작:
1. 서버를 실행한다.
2. Ctrl+C로 끈다.

기대 로그 (순서대로):
- db_connect_failed
- server_started
- chzzk_status
- server_shutdown
- process_exit code=0

눈으로 확인: 콘솔에 "치지직 상태: disabled (Chzzk.RedirectUri 루프백 아님)"이 나오고, 4100 포트가 열리지 않는다. (임시 폴더라 DB가 실패하므로 루프백 검사가 DB 검사보다 먼저인지도 이 문구로 확인한다.)

---

## 결과
| 시나리오 | 결과 | 실패한 줄 |
|---|---|---|
| 1∼4 | 사용자 실행 대기 | |
| 5 | 통과 (qa 실행, 2026-12-01, `logs/qa-scenario-obs5.log`). db_connect_failed → server_started → chzzk_status → server_shutdown → process_exit code=0, 종료 코드 0. 콘솔 "치지직 상태: disabled (Chzzk.RedirectUri 루프백 아님)" — DB가 실패한 상태에서도 DB 사유가 아니라 루프백 사유로 나와 루프백 검사가 먼저임을 확인. 4100 포트는 실행 전·실행 중 모두 열리지 않음. 2번(Ctrl+C) 대신 가짜 41의 `server.shutdown`으로 같은 정상 종료 경로를 탔다(Ctrl+C 경로는 백그라운드 운용으로 사용자 시나리오에서 제외, 2026-12-01) | |

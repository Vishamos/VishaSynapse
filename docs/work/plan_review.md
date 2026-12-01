# 기획 검토

절차는 `visha-common:design-work` 2절. 명세가 기준이고, 노션은 사용자가 지정할 때만 가져오기·비교로 읽는다.

## 사용자 할 일
- push(GitHub Desktop) → VishasController-#2에 정수 분·인증 URL 자동 재발급 댓글
- `node VishaCore.js` 실제 확인: 종료 코드 4, shutdown·Ctrl+C(0, 1001), 로그 표시, config.json의 ControllerShutdownMinutes, 409·자동 종료, LAN 403, authUrl 브라우저 연동
- Chzzk 실연동(개발 PC): `npm start` → 인증 URL 동의 → `치지직 상태: connected` → 채팅 1줄로 건수 로그·41 수신 확인. 볼 것: 리디렉션 허용(명세 01 §6 Q1), socket.io-client 2.5.0 호환(Q3), `sessionKey` 위치, CHAT 원본 필드, 재시작 후 토큰 재사용, `RedirectUri`가 localhost면 인증 흐름 시작(루프백 아니면 `disabled`). 실패하면 에러 코드를 알려 준다
- 실기기 연동(Face iOS → Synapse → Vishamos): 서버·Face 쪽 완료. Vishamos 프로젝트 변경(protocol README §8, 수신 버퍼 ≥ 1,092B)과 클라이언트 3개 이슈화 여부 결정. 다른 PC 접속은 실행 PC 방화벽 TCP 4000 허용
- qa 시나리오 `docs/qa/relay-chzzk-1.md` 1∼10 실행(1∼6은 임시 폴더, 7∼10은 실제 환경·컨트롤러). Relay-15 뒤에는 서버가 시작할 때 `logs/qa-scenario.log`를 비우므로, 시나리오 하나가 끝날 때마다 파일 이름을 바꿔 두고 모아서 qa 재호출
- 컨트롤러(41) 실제 실행으로 연결 상태 알림 확인(명세 02 §5.10): 41 등록 때 `client.list`, 클라이언트 접속·종료 때 `client.status`, 응답 지연 때 `delay`→`connected`, ping 미응답 끊김 때 `reason: ping_timeout`
- OBS 입력 실접속(OBS-1): 서버 `config.json`의 `ObsInput.Host`에 송출컴 LAN 주소, `ObsInput.Source`에 `gamepc`를 넣고 서버 실행 → 로그 `OBS_INPUT_STATUS connected` 확인. 게임컴은 바탕화면 `io_client\start_io_client.bat` 실행
- 결정(qa 전): `OBS_INPUT_COUNT` 버림 건수에서 30fps로 덮어쓴 이동 좌표를 뺄지. 지금은 포함해 늘 수천 건이라 실제 버림(파싱 실패·송출컴 입력·11 없음)이 묻힘. 권장: 뺌(몇 줄 수정, 명세 02 §7.4.15 해석 추가)
- GitHub 웹: Secret scanning Push protection 켜기
- 검토: 명세 01 6장 확인 필요 항목
- 공유기: Mac IP DHCP 예약, DB 포트포워딩 닫기
- 실행 PC가 정해지면: `synapse_app`@실행 PC 계정, `.env`(`ENV_SECRET_KEY` 같은 값)·`db-ca.pem` 복사, 실행 PC 브라우저로 치지직 재동의

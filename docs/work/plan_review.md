# 기획 검토

절차는 `visha-common:design-work` 2절. 명세가 기준이고, 노션은 사용자가 지정할 때만 가져오기·비교로 읽는다.

## 사용자 확인 이슈 (라벨 `사용자확인`, 시험 운영: VishasAgent-#13)
실행·확인한 항목은 이슈 체크박스를 켜고, 댓글에는 로그 파일 이름과 실패 증상만 적는다(콘솔 내용·주소·토큰·URL 금지).
- P1 VishaSynapse-#16 qa 시나리오 `relay-chzzk-1` 1∼10 (`node VishaCore.js` 실제 확인 포함)
- P1 VishaSynapse-#17 qa 시나리오 `obs-input-1` 1∼5 (OBS 입력 실접속·컨트롤러 연결 상태 포함)
- P1 VishaSynapse-#18 치지직 실연동
- P2 VishaSynapse-#19 실기기 연동(Face → Synapse → Vishamos)

## 사용자 할 일
- push(GitHub Desktop) → VishasController-#2에 정수 분·인증 URL 자동 재발급 댓글
- 검토: 명세 01 6장 확인 필요 항목
- 실행 PC가 정해지면: `synapse_app`@실행 PC 계정, `.env`(`ENV_SECRET_KEY` 같은 값)·`db-ca.pem` 복사, 실행 PC 브라우저로 치지직 재동의
- 공개하지 않는 항목 2건: `.private/user_todo.md`

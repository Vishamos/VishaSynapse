# 작업 목록

## 현재 진행 (갱신: 2026-12-14)
- 진행 중: 없음
- 마지막 완료: Chzzk-8 qa 자동 검증 통과(9c64853), 응답 도중 끊기면 요청이 끝나지 않던 문제 수정(qa 중간 항목). 실연동 시나리오 docs/qa/chzzk-broadcast-1.md는 컨트롤러가 broadcast.*를 지원한 뒤
- 대기: 사용자 승인 — Chzzk-8 실연동 `사용자확인` 이슈 올리기(컨트롤러 broadcast.* 지원 후). #26 1단계 완료 댓글은 2026-12-14에 달았음(push 완료)
- 다음: Chzzk-9(고칠 항목을 사용자가 고른 뒤) → #26 2단계 유튜브(새 명세 03, design-work)

## 영역
Relay(중계 서버), Chzzk(치지직), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-10, DB-1, OBS-4, Deploy-1, Dep-5, Doc-7

## Chzzk. 치지직
- [ ] Chzzk-9 [P2] 방송 정보 점검 항목 정리 — 기획: 없음(AI 발견) / 보안: .private/security/2026-12-11_1030.md / qa 2026-12-12 낮음: from을 41로 꾸미면 403 대신 400(VSHandler §6.4c 순서), 치지직 disabled여도 카테고리 검색 동작(명세 미정), codeError·https 감싸개 중복(ChzzkApi·ChzzkLiveStatus), ChzzkLiveStatus 본문 제한을 바이트 아닌 글자 수로 셈

## 올린 이슈
- VishaSynapse-#3 OBS (보류)

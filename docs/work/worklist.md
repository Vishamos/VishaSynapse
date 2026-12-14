# 작업 목록

## 현재 진행 (갱신: 2026-12-14 17:05)
- 진행 중: 없음
- 마지막 완료: 명세 03 승인 361ded6
- 대기: push 후 #26에 2단계 통신 규칙(§5g youtube, 361ded6) 댓글. Chzzk-8 실연동은 컨트롤러 broadcast.* 지원 후(docs/qa/chzzk-broadcast-1.md)
- 다음: YouTube-1 → 2 → 3 (Developer. YouTube-1은 비밀 값·외부 통신이라 커밋 전 security) → 명세 03 §7.1 유튜브 채팅 정하기 → Chzzk-9

## 영역
Relay(중계 서버), Chzzk(치지직), YouTube(유튜브), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-10, YouTube-4, DB-1, OBS-4, Deploy-1, Dep-5, Doc-7

## Chzzk. 치지직
- [ ] Chzzk-9 [P2] 방송 정보 보안 낮음·알려진 한계 정리 — 기획: 없음(AI 발견) / 명세: 01 구현 현황 / 보안: .private/security/2026-12-11_1030.md

## YouTube. 유튜브
- [ ] YouTube-1 [P1] 유튜브 설정·비밀 값·OAuth 인증(PKCE, 콜백 4101)과 토큰 갱신 — 기획: 없음(사용자 요청) / 명세: 03 §2, §3 / 이슈: VishaSynapse-#26
- [ ] YouTube-2 [P1] 유튜브 상태 조회와 broadcast.status 통합 — 기획: 없음(사용자 요청) / 명세: 03 §1, §4, §6 / 이슈: VishaSynapse-#26
- [ ] YouTube-3 [P1] 유튜브 제목 적용과 pending 보관 — 기획: 없음(사용자 요청) / 명세: 03 §5, §6 / 이슈: VishaSynapse-#26

## 올린 이슈
- VishaSynapse-#3 OBS (보류)

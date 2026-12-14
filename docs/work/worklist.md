# 작업 목록

## 현재 진행 (갱신: 2026-12-14)
- 진행 중: 없음
- 마지막 완료: `tools/set-secret.js` 사용자 커밋 056b54c. Chzzk-11 8eaab72(push 전 security 뒤 커밋, 예외 처리만). YouTube-4 df34349. Chzzk-10 a87d1a0. YouTube-1∼3 (3555e9f, 1a96de6, 83f97b9). YouTube-1은 커밋 전 security 통과(.private/security/2026-12-14_security.md). push 전 security 통과(높음·중간 없음, .private/security/2026-12-14_1500.md)
- 대기: 명세 03 qa는 생략, 사용자 실사용 확인(#27)으로 대신(2026-12-14). 명세 03 §8 사전 작업·실연동 확인 #27. #26 2단계 구현 댓글 뒤 컨트롤러가 정정 요청(라벨 `시작전`): 유튜브 "Game"이면 동영상 카테고리 Gaming(20) 적용. design-work로 명세 03에 넣을 것(새 키 `youtubeCategory` 권장, videos.update는 snippet 전체를 다시 보내야 함, Game→Talk 전환 시 카테고리 처리, pending에 함께 보관). Chzzk-8 실연동은 컨트롤러 broadcast.* 지원 후
- 다음: 명세 03 §7.1 유튜브 채팅 정하기 → Chzzk-9

## 영역
Relay(중계 서버), Chzzk(치지직), YouTube(유튜브), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-12, YouTube-5, DB-1, OBS-4, Deploy-1, Dep-5, Doc-7

## Chzzk. 치지직
- [ ] Chzzk-9 [P2] 방송 정보 보안 낮음·알려진 한계 정리 — 기획: 없음(AI 발견) / 명세: 01 구현 현황 / 보안: .private/security/2026-12-11_1030.md

## YouTube. 유튜브

## 올린 이슈
- VishaSynapse-#3 OBS (보류)

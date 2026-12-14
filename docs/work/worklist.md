# 작업 목록

## 현재 진행 (갱신: 2026-12-14)
- 진행 중: YouTube-4 (Developer)
- 마지막 완료: Chzzk-10 a87d1a0. YouTube-1∼3 (3555e9f, 1a96de6, 83f97b9). YouTube-1은 커밋 전 security 통과(.private/security/2026-12-14_security.md). YouTube-2∼3 이후 security 미실행(push 전 1회)
- 대기: `tools/set-secret.js`(youtube_client_secret 허용) 권한 규칙으로 미커밋 → 사용자 커밋(#27). 명세 03 qa(태그·push 전). 명세 03 §8 사전 작업·실연동 확인 #27. push 후 #26에 2단계 통신 규칙 댓글. Chzzk-8 실연동은 컨트롤러 broadcast.* 지원 후
- 다음: 명세 03 §7.1 유튜브 채팅 정하기 → Chzzk-9

## 영역
Relay(중계 서버), Chzzk(치지직), YouTube(유튜브), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-11, YouTube-5, DB-1, OBS-4, Deploy-1, Dep-5, Doc-7

## Chzzk. 치지직
- [ ] Chzzk-9 [P2] 방송 정보 보안 낮음·알려진 한계 정리 — 기획: 없음(AI 발견) / 명세: 01 구현 현황 / 보안: .private/security/2026-12-11_1030.md

## YouTube. 유튜브
- [ ] YouTube-4 [P1] 유튜브 제목 적용 전체 8초 제한(찾기+PUT) — 기획: 없음(사용자 요청) / 명세: 03 §5.10

## 올린 이슈
- VishaSynapse-#3 OBS (보류)

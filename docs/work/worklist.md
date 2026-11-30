# 작업 목록

## 현재 진행 (갱신: 2026-11-30 10:00)
- 진행 중: 없음
- 마지막 완료: Chzzk-7 8d8ecfe
- 대기: push 대기(커밋 3개 이상) / Relay-10 ← 사용자 선택(코드 변경)
- 다음: Relay-10 → qa(명세 02 Relay-1∼9 + 명세 01 Chzzk-1∼4·6·7) → Chzzk-5

## 영역
Relay(중계 서버), Chzzk(치지직), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-14, Chzzk-8, DB-1, OBS-1, Deploy-1, Dep-5, Doc-7

## Relay. 중계 서버
- [ ] Relay-10 [P1] qa 시나리오 로그 `logs/qa-scenario.log`(이벤트 이름만, 프로세스 종료 코드) — 기획: 없음(AI 발견) / 명세: 02 §2.6·§6.13 / 이슈: VishaSynapse-#12
- [ ] Relay-11 [P2] 테스트용 `SocketServer(port, options)` 타이머 옵션, 포트 0 허용 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#6
- [ ] Relay-12 [P2] 서버 시그니처로 가는 메시지의 `from` 검사 (보류 대기: Q14) — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#7
- [ ] Relay-13 [P2] 세부 동작 보완 중 남은 것(등록 전 바이너리 로그, 서버 시그니처 등록 404 명시) 명세 반영 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#5

## Chzzk. 치지직 공식 API
- [ ] Chzzk-5 [P1] `RedirectUri` 루프백만 허용, state 비교 `timingSafeEqual`, DB 판정 로그 문구 — 기획: 없음(AI 발견) / 명세: 01 §4·§5.2 / 보안: .private/security/2026-11-27_1231.md

## Dep. 의존성·설정
- [ ] Dep-3 [P2] 전역 `@google/gemini-cli@0.22.4` 업데이트 또는 삭제
- [ ] Dep-4 [P2] `npm audit` moderate 3건(socket.io-client 2.x 체인), 치지직 실연동 확인 뒤 대응 판단 — 보안: .private/security/2026-11-27_1400.md

## Doc. 문서·공개 준비
- [ ] Doc-2 [P2] README 보강 (설치, `.env` 위치, 실행 방법, 로컬 전용, "REST API" 표현 수정)
- [ ] Doc-3 [P2] LICENSE 정리 (GitHub LICENSE와 로컬·`package.json` license 맞추기)
- [ ] Doc-4 [P2] `TestArea/` 제거
- [ ] Doc-5 [P2] `.gitignore` 정리
- [ ] Doc-6 [P2] `docs/specs/` 정리(삭제 또는 링크)

## 올린 이슈
- VishasController-#2 컨트롤러(41) 새 기능 반영 요청
- VishaSynapse-#3 OBS (보류)
- VishaSynapse-#4 게임컴 입력 (보류, #3 선행)

# 작업 목록

## 현재 진행 (갱신: 2026-11-30 15:00)
- 진행 중: qa Relay-1∼15 + Chzzk-1∼4·6·7 — 자동 테스트·구조 검토 통과(742c6d5, Relay-14·15는 미검증), 시나리오 판정 대기 (QA) / Chzzk-5 (Developer)
- 마지막 완료: Relay-14·15 758b77b
- 대기: qa 최종 판정 ← 사용자 시나리오 10개 실행(plan_review 사용자 할 일)
- 다음: Relay-16

## 영역
Relay(중계 서버), Chzzk(치지직), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-8, DB-1, OBS-1, Deploy-1, Dep-5, Doc-7

## Relay. 중계 서버
- [ ] Relay-16 [P1] 클라이언트 연결 상태를 41에게 `client.list`·`client.status`로 알림 — 기획: 없음(사용자 요청) / 명세: 02 §5.10 / 이슈: VishaSynapse-#14
- [ ] Relay-11 [P2] 테스트용 `SocketServer(port, options)` 타이머 옵션, 포트 0 허용 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#6
- [ ] Relay-12 [P2] 서버 시그니처로 가는 메시지의 `from` 검사 (보류 대기: Q14) — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#7
- [ ] Relay-13 [P2] 세부 동작 보완 중 남은 것(등록 전 바이너리 로그, 서버 시그니처 등록 404 명시) 명세 반영 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#5

## Chzzk. 치지직 공식 API
- [ ] Chzzk-5 [P1] `RedirectUri` 루프백만 허용, state 비교 `timingSafeEqual`, DB 건너뛰기 로그 사유 문구 — 기획: 없음(AI 발견) / 명세: 01 §4·§5.1·§5.2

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

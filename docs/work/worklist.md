# 작업 목록

## 현재 진행 (갱신: 2026-12-01)
- 진행 중: 없음 (OBS 입력 명세 02 §7.4 확정, OBS-1·2로 나눔)
- 마지막 완료: Doc-3∼6 정리, Relay-16 ea7025e, Chzzk-5 6ceddf2
- 보류(사용자 결정 2026-12-01): qa 최종 판정(Relay-1∼15 + Chzzk-1∼4·6·7 자동 테스트·구조 검토는 742c6d5에서 통과, 시나리오 10개 실행 대기)과 치지직 실연동. Input 구현 뒤 시나리오를 모아서 실행
- 대기: OBS-1·2 ← 사용자 실측(plan_review "OBS 입력 실측", §7.4.17). 결과가 명세와 다르면 §7.4부터 고침
- 다음: OBS-1 → OBS-2 → qa(Relay-16 + Chzzk-5 + OBS-1·2) → Relay-13·11

## 영역
Relay(중계 서버), Chzzk(치지직), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-8, DB-1, OBS-3, Deploy-1, Dep-5, Doc-7

## Relay. 중계 서버
- [ ] Relay-11 [P2] 테스트용 `SocketServer(port, options)` 타이머 옵션, 포트 0 허용 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#6
- [ ] Relay-12 [P2] 서버 시그니처로 가는 메시지의 `from` 검사 (보류 대기: 02 §7.2.12) — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#7
- [ ] Relay-13 [P2] 세부 동작 보완 중 남은 것(등록 전 바이너리 로그, 서버 시그니처 등록 404 명시) 명세 반영 — 기획: 없음(AI 발견) / 이슈: VishaSynapse-#5

## OBS. OBS
- [ ] OBS-1 [P1] input-overlay 연결·설정·재연결·상태(`obs.input.status`)·로그 — 기획: [vs-OBS-Input] / 명세: 02 §7.4.2∼7.4.6·§7.4.15·§7.4.16 / 이슈: VishaSynapse-#4
- [ ] OBS-2 [P1] 입력 거르기·변환 후 11 전송(키·버튼·휠 JSON, 이동 바이너리, 끊김 시 up) — 기획: [vs-OBS-Input] / 명세: 02 §7.4.7∼7.4.14 / 이슈: VishaSynapse-#4, Vishamos-#9(수신)

## Dep. 의존성·설정
- [ ] Dep-3 [P2] 전역 `@google/gemini-cli@0.22.4` 업데이트 또는 삭제
- [ ] Dep-4 [P2] `npm audit` moderate 3건(socket.io-client 2.x 체인), 치지직 실연동 확인 뒤 대응 판단(4.x 올림은 치지직 세션 서버 호환 불가 가능성, 명세 01 §8) — 보안: .private/security/2026-11-27_1400.md, 2026-12-01_0000.md(재확인, 변화 없음)

## Doc. 문서·공개 준비
- [ ] Doc-2 [P2] README 보강 (설치, `.env` 위치, 실행 방법, 로컬 전용, "REST API" 표현 수정)

## 올린 이슈
- VishasController-#2 컨트롤러(41) 새 기능 반영 요청
- VishasController-#5 클라이언트 연결 상태(`client.list`·`client.status`) 표시 반영 요청
- VishaSynapse-#3 OBS (보류)

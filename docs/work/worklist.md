# 작업 목록

## 현재 진행 (갱신: 2026-12-03)
- 진행 중: 없음
- 마지막 완료: qa: Relay-11∼13 자동 테스트·구조 검토 통과 @97d2374(144건, 사용자 시나리오 없음, 낮음 2건은 명세 02 구현 현황) / 그 전 qa 자동 테스트·구조 검토 통과 0e45f2e(Relay-16 + Chzzk-5 + OBS-1·2, eb7ceb0 포함, 129건)
- 보류(사용자 결정 2026-12-01): qa 최종 판정(자동 테스트·구조 검토는 742c6d5·0e45f2e에서 통과, 남은 사용자 시나리오: VishaSynapse-#16 7∼10, #17 3·4). 사용자가 실행하고 이슈에 체크하면 qa 호출. 임시 폴더 시나리오(#16 3∼6, #17-5)는 qa가 실행해 통과(사용자 승인 2026-12-01), 치지직 실연동 #18 닫음
- 다음: Relay 영역 비었음. 남은 Dep-3(사용자 PC 전역 패키지), Doc-2(README 보강)

## 영역
Relay(중계 서버), Chzzk(치지직), DB, OBS, Deploy(배포·상주), Dep(의존성·설정), Doc(문서·공개 준비) / 다음 번호: Relay-17, Chzzk-8, DB-1, OBS-4, Deploy-1, Dep-5, Doc-7

## Relay. 중계 서버

## OBS. OBS 입력

## Dep. 의존성·설정
- [ ] Dep-3 [P2] 전역 `@google/gemini-cli@0.22.4` 업데이트 또는 삭제

## Doc. 문서·공개 준비
- [ ] Doc-2 [P2] README 보강 (설치, `.env` 위치, 실행 방법, 로컬 전용, "REST API" 표현 수정)

## 올린 이슈
- VishasController-#5 클라이언트 연결 상태(`client.list`·`client.status`) 표시 반영 요청
- VishaSynapse-#3 OBS (보류)

# 기획 태그와 작업 번호 영역 (확정 2026-11-18, 접두어 변경 2026-11-27)

명세 "근거" 열과 worklist 작업 번호가 이 표를 따른다.

- 2026-11-27 사용자가 노션에서 접두어를 `Synapse-` → `vs-`로 바꿨다(VishaSynapse의 "내부 태그 축약"). 뒷부분 이름은 그대로라 `[Synapse-X]` = `[vs-X]`. 커밋 메시지에 남은 옛 접두어는 그대로 둔다.
- 다른 프로젝트 태그(`[vc-…]` 컨트롤러 등)는 이 표에 넣지 않는다.

태그는 기획 항목에 붙이는 이름이며 작업 단위가 아니다. 새 기획 항목이 생기면 아래 영역 안에서 이름을 지어 붙이고 이 표에 추가한다. 형식은 `[vs-DB-Connect]`처럼 이름형이며, 같은 이름을 두 번 쓰지 않고, 한 번 붙인 이름은 바꾸지 않고, 폐기한 이름은 다시 쓰지 않는다.

| 영역 (작업 번호 접두어) | 사용 중 | 내용이 생기면 붙일 예정 |
|---|---|---|
| 중계 서버 (`Relay`) | `[vs-Loop]`, `[vs-Message]`, `-Message-Signature`, `-Message-Type`, `-Message-Error`, `-Message-Command`, `-Message-Relay`, `[vs-Client]`, `-Client-Status`, `-Client-Ping` | |
| DB (`DB`) | `[vs-DB]`, `-DB-Connect`, `-DB-Protocol`, `-DB-Ping`, `-DB-Status` | `-DB-Viewer` (명세 02 §7.2.3) |
| 치지직 (`Chzzk`) | `[vs-Chzzk]` | |
| OBS (`OBS`) | `[vs-OBS]` (조종은 보류), `-OBS-Input` (명세 02 §7.4) | |
| 유튜브 (`YouTube`) | | `[vs-YouTube]` (기획 항목이 생기면. 명세 03은 VishaSynapse-#26 근거) |
| Discord (`Discord`) | `[vs-Discord]` (보류) | |
| 배포·상주 (`Deploy`) | | `[vs-Deploy]` |

- 태그를 붙이지 않는 절: "서버 역할"(요약. 규칙은 하위 태그 절에만 둔다), "프로그램 리스트 연결도"(그림).
- 폐기(다시 쓰지 않음): `[vs-Relay]`(→ `-Message-Relay`), `-Message-Sender`, `-Message-Binary`, `-Message-Text`, `-Relay-Multi`, `-Relay-Limit`, `-Client-Multi`, `-Client-Auth`, `-Chzzk-Command`, `-Loop-Shutdown`, `[vs-Role]`
- worklist 작업 번호는 `영역-번호`(위 표의 접두어). 노션에 없는 영역은 `Dep`(의존성), `Doc`(문서·공개 준비). 바꾼 번호(2026-11-18): C13∼C15 → Relay-1∼3, C12 → Relay-4, G6∼G8 → Chzzk-1∼3, D1∼D3 → Dep-1∼3, G10 → Doc-1, E2·E3·E4·E6 → Doc-2∼5

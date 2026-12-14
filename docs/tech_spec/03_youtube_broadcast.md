# 03. 유튜브 방송 정보 (broadcast.* 2단계)

- 작성: 2026-12-14
- 상태: **승인** (2026-12-14). 이때까지의 `AI 제안` 행은 모두 `확정(승인)`
- 범위: 컨트롤러(41)에 유튜브 방송의 상태·시청자 수·제목을 보여 주고, 제목을 바꾼다. 인증(구글 OAuth)과 토큰 보관을 포함한다.
- 다루지 않음: 유튜브 채팅(§7 보류), 카테고리(유튜브에는 적용하지 않음, VishaSynapse-#26), 예약 방송 만들기
- 근거: VishaSynapse-#26(컨트롤러 제안, 1단계는 명세 01 §5.6), VishasController-#22(실측: 송출 중 `liveBroadcasts.list` 조회됨, 송출 전 upcoming 조회 안 됨, `concurrentViewers`는 문자열이고 0명이면 키 없음)
- 참조 규약: Vishamos/VishasController:docs/tech_spec/14_broadcast_info.md @51892a3
- 근거 문서: YouTube Data API v3(`liveBroadcasts`, `videos`), Google OAuth 2.0 for Desktop Apps(루프백 리디렉션, PKCE)

## 구현 현황
| 항목 | 상태 | 커밋 |
|---|---|---|
| §2·§3 설정·비밀 값·OAuth PKCE 인증·토큰 갱신(YouTube-1). `tools/set-secret.js`의 `youtube_client_secret` 허용은 권한 규칙으로 사용자가 커밋(056b54c) | 구현 | 3555e9f, 056b54c |
| §4 상태 조회와 `broadcast.status` 통합(YouTube-2). 합치는 곳은 `Chzzk/ChzzkBroadcast.js`(`youtube` 인자) | 구현 | 1a96de6 |
| §5 제목 적용과 pending 보관(YouTube-3) | 구현 | 83f97b9 |
| §5.10 유튜브 적용 전체 8초 제한(YouTube-4). 요청별 min(5초, 남은 시간) + 전체 타이머. 시간 초과 뒤 "방송 없음"이어도 pending에 보관하지 않음 | 구현 | df34349 |
| 알려진 한계: 이미 보낸 PUT은 8초 초과로 `timeout`을 답한 뒤에도 적용될 수 있음(다음 30초 조회의 `broadcast.status` 제목으로 바로잡힘) — `YouTube/YouTubeBroadcast.js:196` | 한계 | df34349 |
| 명세에 없던 결정: `youtube` 키는 `ClientId`만 보고 넣음(Secret 없음·DB 실패면 `unknown`, 적용은 `youtube_unavailable`). videos 조회 실패면 전체 `unknown`. `invalid_request`면 유튜브도 `failed invalid_request`. 새 적용 요청은 결과와 관계없이 이전 보관 제목을 지움. 공백뿐인 제목은 `empty_title`. 갱신 재연동은 `invalid_grant`만(그 밖 갱신 실패는 1분마다 재시도). 인증 URL은 콘솔에만(41로 `authUrl` 안 보냄) | 구현 | 83f97b9 |

## 1. 공통 원칙
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 1.1 범위 | 상태·시청자 수·제목 조회, 제목 적용 | 확정(대화) | 2026-12-14 |
| 1.2 조회 시점 | 41이 등록되어 있을 때만 조회한다. 등록되면 바로 한 번, 끊기면 멈춘다(명세 01 §5.6.4와 같음) | 확정(대화) | 2026-12-14 |
| 1.3 송출 순서 | 치지직과 유튜브는 사용자가 따로 켠다(버튼을 연달아 누름). 한쪽만 방송 중인 때가 있으므로 `state`는 플랫폼마다 따로 둔다 | 확정(대화) | 2026-12-14 |
| 1.4 메시지 | 1단계의 `broadcast.status`·`broadcast.apply`·`broadcast.apply.result`에 `youtube` 키를 더한다. 새 메시지 종류는 없다. 41 전용 규칙(명세 01 §5.6.22)도 같다 | 확정(승인) | 1단계 형식 유지 |
| 1.5 모듈 | `YouTube/` 폴더에 인증(`YouTubeAuth`)·요청 공통부(`YouTubeApi`)·방송 정보(`YouTubeBroadcast`)를 둔다. 41과 주고받는 `broadcast.*` 처리는 치지직·유튜브 결과를 합치는 한 곳에서 한다 | 확정(승인) | 치지직 모듈 구조(명세 01 §2)와 같게 |

## 2. 설정과 비밀 값
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 2.1 OAuth 클라이언트 | Google Cloud의 "데스크톱 앱" 유형 OAuth 클라이언트를 쓴다 | 확정(승인) | 루프백 리디렉션을 따로 등록하지 않아도 된다 |
| 2.2 config | `"YouTube": { "ClientId": "", "CallbackPort": 4101 }`. 리디렉션 주소는 `http://127.0.0.1:<CallbackPort>/youtube/callback`으로 고정한다(루프백만, 명세 01 §4와 같은 이유). `ClientId`가 비어 있으면 유튜브 연동만 건너뛴다 | 확정(승인) | 치지직 콜백(4100)과 포트를 나눠 두 연동이 서로 막지 않게 |
| 2.3 Client Secret | `secret_store`의 `youtube_client_secret`. 사용자가 `tools/set-secret.js`로 넣는다(받을 수 있는 이름에 추가) | 확정(승인) | 명세 01 §3.1·§3.3과 같은 방식 |
| 2.4 토큰 | `secret_store`의 `youtube_token`에 `{ "accessToken", "refreshToken", "expiresAt" }` 하나의 JSON으로 저장한다 | 확정(승인) | 명세 01 §3.1과 같은 형식 |
| 2.5 권한(scope) | `https://www.googleapis.com/auth/youtube` 하나 | 확정(승인) | 조회와 제목 변경을 한 권한으로 |
| 2.6 로그 금지 | 명세 01 §3.4와 같다(토큰, Client Secret, OAuth `code`, PKCE `code_verifier`, Authorization 헤더, 응답 본문 전체). 방송 ID·제목·시청자 수도 로그에 쓰지 않는다 | 확정(승인) | 명세 01 §5.6.25와 같게 |

## 3. 인증
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 3.1 최초 연동 | 토큰이 없으면 `state`(10분 유효)와 PKCE `code_verifier`를 만들고, 콜백 서버를 띄운 뒤 인증 URL을 콘솔에 출력한다. URL: `https://accounts.google.com/o/oauth2/v2/auth`에 `client_id`, `redirect_uri`, `response_type=code`, `scope`, `access_type=offline`, `prompt=consent`, `state`, `code_challenge`(S256) | 확정(승인) | 명세 01 §5.2와 같은 흐름. PKCE는 구글이 데스크톱 앱에 권장 |
| 3.2 콜백 | `state`가 다르면 거부한다(`timingSafeEqual`, 명세 01 §5.2-4). `POST https://oauth2.googleapis.com/token`(`grant_type=authorization_code`, `code`, `client_id`, `client_secret`, `redirect_uri`, `code_verifier`)로 토큰을 받아 저장한다. 브라우저에는 "연동 완료"만 보여 준다 | 확정(승인) | 명세 01 §5.2 |
| 3.3 갱신 | Access Token(약 1시간)은 `expiresAt` 5분 전, 또는 API가 401을 돌려줬을 때 `grant_type=refresh_token`으로 갱신한다. 응답에 새 `refresh_token`이 없으면 기존 값을 그대로 둔다. 새 토큰을 먼저 저장한 뒤 쓴다. 진행 중인 갱신 Promise를 공유한다 | 확정(승인) | 명세 01 §5.3과 같은 방식 |
| 3.4 갱신 거부 | 갱신이 `invalid_grant`로 거부되면 토큰을 지우고 §3.1로 돌아간다(콘솔에 인증 URL 다시 출력) | 확정(승인) | 앱이 테스트 상태면 7일 뒤 이렇게 된다(§8) |
| 3.5 브라우저 위치 | 리디렉션이 루프백이므로 Synapse가 실행 중인 PC의 브라우저에서 인증한다 | 확정(승인) | 명세 01 §5.2 |

## 4. 상태 `broadcast.status`의 `youtube`
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 4.1 지금 방송 찾기 | `GET /youtube/v3/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=1`. 결과가 있으면 `live`이고 그 `snippet.title`을 쓴다. 결과가 없으면 `off` | 확정(승인) | VishasController-#22 실측. `broadcastType=all`은 스트림 키(기본 스트림) 방송도 빠지지 않게 |
| 4.2 시청자 수 | `live`일 때만 `GET /youtube/v3/videos?part=liveStreamingDetails&id=<방송 ID>`. `concurrentViewers`(문자열)를 0 이상의 정수로 바꾼다. 키가 없으면 0이다. 정수로 바꿀 수 없으면 `viewers`만 뺀다 | 확정(승인) | VishasController-#22 실측 |
| 4.3 간격 | 30초마다 4.1·4.2를 함께 하고, 제목도 이때 갱신한다(5분 간격을 따로 두지 않는다) | 확정(승인) | 조회 1회 1단위라 하루 종일 켜도 약 5,760단위(기본 할당량 10,000) |
| 4.4 형식 | `"youtube": {"state", "viewers"?, "title"?}`. `state`·`viewers` 규칙은 명세 01 §5.6.8과 같다. `off`이면 `title`을 뺀다(방송이 없어 읽을 제목이 없다) | 확정(승인) | 1단계 형식 |
| 4.5 키를 빼는 때 | 유튜브 연동이 꺼져 있으면(`ClientId` 없음, §2.2) `youtube` 키를 넣지 않는다(통신 규칙 §5g "키가 없으면 연동 안 됨") | 확정(승인) | 통신 규칙 §5g |
| 4.6 `unknown` | 토큰이 없거나(인증 전), 조회가 실패하면(타임아웃 5초, HTTP 200 아님, 형식 오류) `unknown`. 다음 간격에 다시 조회한다 | 확정(승인) | 명세 01 §5.6.11과 같게 |
| 4.7 보내는 때 | 41 등록 뒤 치지직·유튜브 첫 조회가 모두 끝나면 한 번, 그 뒤로 어느 값이든 바뀔 때마다 두 플랫폼 전체 값을 보낸다 | 확정(승인) | 명세 01 §5.6.10 |

## 5. 적용 `broadcast.apply`의 유튜브 처리
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 5.1 대상 | 요청의 `title`만 유튜브에 적용한다. `category`는 유튜브에 쓰지 않는다 | 확정 | VishaSynapse-#26 |
| 5.2 `title`이 없을 때 | 유튜브는 아무것도 하지 않고 답에서 `youtube` 키를 뺀다. 통신 규칙에 "apply 답에 `youtube` 키가 없으면 유튜브에는 바꾼 것이 없다(연동 안 됨 포함)"로 적는다 | 확정(대화) | 2026-12-14 |
| 5.3 순서 | 적용 요청을 받을 때마다 §4.1로 지금 방송을 새로 찾는다. 있으면 5.4, 없으면 5.5, 찾기가 실패하면 `failed`(§6.1 코드) | 확정(승인) | 30초 전 값으로 판단하지 않게 |
| 5.4 방송 중 | `PUT /youtube/v3/liveBroadcasts?part=snippet`. 본문은 방금 읽은 `snippet`의 `title`·`description`·`scheduledStartTime`(`scheduledEndTime`이 있으면 함께)을 그대로 넣고 `title`만 바꾼다. 성공하면 `{"result":"ok"}`, 다시 조회해 바뀌었으면 `broadcast.status`를 보낸다 | 확정(승인) | snippet 갱신은 빠진 필드를 지우므로 읽은 값을 그대로 보낸다. 1회 50단위 |
| 5.5 방송 전 | `{"result":"pending"}`으로 답하고 제목을 메모리에 보관한다. 다음 조회(§4.3)에서 방송이 잡히면 5.4로 적용하고 보관을 지운다. 나중 적용 요청이 오면 보관 제목을 바꾼다 | 확정(대화) | 2026-12-10(VishaSynapse-#26) |
| 5.6 보관 제목 버리기 | 41이 끊기면 버린다(조회가 멈춰 적용할 수 없다). Synapse 재시작에도 남기지 않는다 | 확정(대화) | 2026-12-14 |
| 5.7 늦은 적용 실패 | 5.5에서 나중에 적용하다 실패하면 로그 한 줄만 남기고 보관을 지운다. 컨트롤러는 `broadcast.status`의 제목이 그대로인 것으로 안다 | 확정(승인) | 답할 요청이 이미 끝났으므로 |
| 5.8 제목 길이 | 유튜브 제목은 100자까지다. 넘으면 유튜브만 `{"result":"failed","code":"title_too_long"}`이고 치지직은 그대로 적용한다. 글자 수는 유니코드 코드 포인트로 센다 | 확정(대화) | 2026-12-14 |
| 5.9 빈 제목 | 명세 01 §5.6.18과 같다(`title`이 빈 문자열이면 아무것도 바꾸지 않고 `empty_title`) | 확정(승인) | 1단계 규칙 유지 |
| 5.10 답 | 치지직과 유튜브 요청을 동시에 보내고, 둘 다 끝나면 `broadcast.apply.result` 한 번으로 답한다. 각 요청 제한 시간은 5초다. 유튜브는 찾기(§5.3)와 PUT(§5.4)을 합쳐 전체 8초를 넘기지 않는다. 남은 시간이 PUT 제한보다 짧으면 남은 시간만 쓰고, 넘으면 유튜브만 `timeout`이다 | 확정(대화) | 컨트롤러는 10초 뒤 "응답 없음"(VishaSynapse-#26). 전체 8초는 2026-12-14 |

## 6. 공통
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 6.1 실패 코드 | 명세 01 §5.6.21의 `timeout`, `http_<HTTP 상태>`, `request_failed`, `empty_title`에 `youtube_unavailable`(연동은 켜져 있으나 토큰이 없음·인증 대기), `title_too_long`(§5.8)을 더한다. 할당량 초과는 `http_403`이다. 구글의 원래 메시지는 넣지 않는다 | 확정(승인) | 1단계 코드 체계 |
| 6.2 401 | Access Token 요청이 401이면 §3.3 갱신을 한 번 하고 다시 시도한다 | 확정(승인) | 명세 01 §5.6.23 |
| 6.3 로그 | `state`가 바뀔 때 한 줄(숫자 없음). 조회 실패는 같은 실패가 이어지면 한 번만, 적용 실패와 늦은 적용 실패는 매번 한 줄. 실패 코드만 쓴다. 연동 상태(인증 대기·연결됨·꺼짐)가 바뀔 때 한 줄 | 확정(승인) | 명세 01 §5.6.25 |

## 7. 보류
| 항목 | 내용 | 구분 | 근거 |
|---|---|---|---|
| 7.1 유튜브 채팅 | 채팅 수신과 41 전달. 정하려면: 조회 방식(`liveChatMessages` 폴링 간격과 할당량), 41로 보내는 형식(치지직 채팅 메시지와 합칠지). 재개 조건: 이 명세의 첫 구현을 마친 뒤 바로 | 보류 | 사용자 2026-12-14("한 턴만 미루고") |

## 8. 사용자 사전 작업
구현을 마치면 `사용자확인` 이슈로 올린다.
- Google Cloud 프로젝트를 만들고 YouTube Data API v3를 사용 설정한다.
- OAuth 동의 화면: 외부(External), 권한 `youtube` 추가, 게시 상태를 **프로덕션**으로 바꾼다(테스트 상태면 Refresh Token이 7일 뒤 만료된다). 검수를 받지 않은 개인용 앱은 인증할 때 경고 화면이 나오지만 쓸 수 있다.
- OAuth 클라이언트 "데스크톱 앱"을 만들고 `config.json`의 `YouTube.ClientId`에 넣는다. Client Secret은 `node tools/set-secret.js youtube_client_secret`으로 넣는다.

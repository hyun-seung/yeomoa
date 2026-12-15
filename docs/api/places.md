# 저장한 장소 API · Spring/PostgreSQL

여행의 공동 장소 목록이다. 날짜 없는 여행에서도 사용한다. 저장 장소는 예정 일정·실제 방문·예약과 독립적이다. 사용자가 이름·종류·짧은 주소를 직접 입력하며, Google Places API·좌표·지도 핀·영업 상태·노트·방문 표시는 없다. Mac mini 비공개 서비스에서 제공한다.

## 요청과 응답

지도 로컬 개발본은 선택 `googlePlaceId`와 forward-only V4를 추가한다. PUT에서 생략하면 기존 ID 유지, null은 해제이며 이름·주소 등은 사용자 입력으로 보존한다. Google 응답 콘텐츠는 저장하지 않는다. 기존 권한·버전·재생 계약과 함께 [지도 API/활성화 조건](google-maps.md)을 따른다. 운영 V3 상태와 로컬 구현은 구분한다.

기존 세션·동일 Origin·CSRF·요청 budget·JSON 16,384바이트 제한을 사용한다. 쓰기에는 `Idempotency-Key`(영문·숫자·`_`·`-`, 16~100자)가 필요하다. 모든 조회·쓰기·재생에서 현재 여행 소속을 검사한다. 관리자·편집자는 공동 장소를 만들고 다른 작성자의 장소도 수정·삭제한다. 열람자는 조회만 가능(쓰기 403), 미참여자와 다른 여행의 장소는 404다. 작성자는 인증 세션에서 정하며 요청으로 지정할 수 없다.

Spring의 세션·로그인·가입 응답은 `features: {places:true}`를 추가한다. 공통 UI는 이 표식이 있을 때만 장소 메뉴·홈 개수 조회를 활성화한다. 표식이 없는 이전 Node 서버는 기존 여행·준비·예약 화면을 유지하며, 장소 주소로 직접 들어오면 미지원 안내를 보여준다. 데이터·인증 체계를 추가하지 않는다. 모든 API 주소는 기존 비공개 gateway의 정적 `/api/` → `/yeomoa/api/` 치환과 호환되는 리터럴에서 만든다.

| 요청 | 본문 | 성공 |
| --- | --- | --- |
| `GET /api/trips/:tripId/places` | 없음 | 200 `{places:[...]}` · 생성 시각/ID 순서, 삭제 제외 |
| `GET /api/trips/:tripId/places/:id` | 없음 | 200 `{place:{...}}` |
| `POST /api/trips/:tripId/places` | `name`, 선택 `category`, `address` | 201 `{place:{...}}` |
| `PUT /api/trips/:tripId/places/:id` | `name`, 선택 `category`, `address`, 필수 `version` | 200 `{place:{...}}` · 전체 교체 |
| `DELETE /api/trips/:tripId/places/:id` | 필수 `version`만 | 200 `{deleted:true}` |

`name`은 앞뒤 공백 제거 후 1~100자, 주소는 선택 문자열 1~200자다. 빈 주소·공백만 있는 주소·null·생략은 주소 없음이다. 길이는 기존 입력 계약과 같은 Java/JavaScript UTF-16 단위이며 제어 문자는 거절한다. `category` 생략만 `other`가 기본이며 명시 null·빈 문자열·알려지지 않은 값은 400 `INVALID_CATEGORY`다.

| 종류 | UI |
| --- | --- |
| `food` | 식당 |
| `cafe` | 카페 |
| `stay` | 숙소 |
| `sight` | 볼거리 |
| `shopping` | 쇼핑 |
| `other` | 기타 |

알려지지 않은 필드(`creatorId`, `notes`, `visited` 등), 잘못된 타입·문자열·버전은 400이다. 버전은 1~9,007,199,254,740,991의 정수다. 응답은 `id`, `tripId`, `creatorId`, `creatorName`, `name`, `category`, `address`(없으면 null), `version`, `createdAt`(epoch ms)을 포함한다. 작성자 이름은 현재 계정의 표시 이름이며 다른 사람이 수정해도 작성자는 바뀌지 않는다.

## 충돌과 재시도

쓰기와 receipt 저장은 같은 PostgreSQL 트랜잭션에서 처리한다. 같은 사용자·키를 직렬화하고 method·path·원문 JSON 의미의 fingerprint를 비교한다. 동일 키/동일 요청은 저장된 응답과 `Idempotency-Replayed: true`를 반환한다. 다른 본문·경로·method로 재사용하면 409 `IDEMPOTENCY_CONFLICT`다. 원문의 선택값 생략과 명시 기본값도 다른 요청이다. 정상 commit 뒤 응답만 유실되어도 같은 키·본문으로 다시 요청한다.

수정·삭제는 `version` 조건과 증가로 경쟁을 검사한다. 409 `VERSION_CONFLICT` 때 UI는 입력을 유지하고 최신 저장 내용(이름·종류·주소)을 조회해 비교한다. 사용자가 ‘이 버전 기준으로 내 입력 저장 준비’를 선택한 뒤 직접 다시 저장하거나 삭제를 확인한다. 최신 조회만으로 덮어쓰지 않는다.

삭제는 버전을 증가시킨 삭제 표식으로 보존한다. 목록·상세에서는 제외하며 새 키의 재삭제·수정은 충돌한다. 같은 삭제 키는 현재 쓰기 권한을 재검사한 뒤 성공 응답을 재생한다. 삭제된 장소의 이전 생성·수정 응답은 재생하지 않는다(404). 역할 강등·소속 제거·세션 만료 뒤에는 cached 응답을 공개하지 않는다.

UI는 전송 중 중복 제출을 막는다. 결과 미확인(연결 끊김·5xx·요청 timeout)은 요청·키·입력을 현재 탭의 sessionStorage에 보존하고 입력을 잠근다. 목록의 ‘결과 확인’으로 같은 요청을 재시도하며 새로고침 뒤에도 같은 탭에서 이어간다. 로그아웃/세션 만료 시 탭의 요청을 지운다. sessionStorage가 차단되면 탭 메모리에서만 유지되므로 새로고침 전에 결과를 확인해야 한다.

## 화면과 외부 검색

장소 메뉴는 실제 목록, 이름/주소 부분 검색과 종류 필터, 초기화, 작성자·주소를 바로 표시한다. 검색·필터는 인증 후 받은 여행 목록에 적용한다. 홈의 개수는 활성 장소 수다. 빈 목록·필터 결과 없음·로딩·실패·접근 불가·읽기 전용을 구분한다. 삭제는 수정 창에서 별도 확인한다.

링크를 누를 때만 `https://www.google.com/maps/search/?api=1&query=...`를 새 탭으로 연다. query는 이름과 선택 주소를 한 칸으로 연결한 뒤 `encodeURIComponent`로 인코딩하며 `rel="noopener noreferrer"`를 사용한다. 자동 조회·API 키·Google 응답 저장은 없다. [Google Maps URLs 계약](https://developers.google.com/maps/documentation/urls/get-started)은 2026-12-14 조율자가 확인했다. 저장한 장소는 [일별 일정](itinerary.md)에 연결할 수 있다.

# Google Maps · 연동과 운영

V4는 키 없는 길찾기와 선택형 Maps JavaScript API 및 Places API (New)를 지원한다. 배포 여부는 [운영 기록](../operations.md)에서 확인한다. 기존 Node 서버는 장소·일정·지도 API를 제공하지 않는다.

## 하루 동선 확장 (2026-12-15)

기존 V4 서버에 하루 동선 화면을 배포했다. 서버 계약·스키마·CSP·결제 설정은 유지했다. 지도 핀의 선택과 조회 제한은 모의 응답으로 검증했다. 실제 Google 검색과 실제 지도 핀의 키보드 조작은 아직 확인하지 않았다.

일정의 ‘하루 요약’에서 수동 번호·현지 시각·소요 시간을 보고 해당 항목으로 이동한다. 같은 날짜의 장소 지도와 일정 사이를 오갈 수 있다. ‘하루 동선 보기’의 번호는 독립 일정·삭제 장소를 포함한 원래 일정 번호다. 제외 번호와 이유를 따로 표시하며 자동 정렬·병합하지 않는다. 키 없는 구간별 URL은 자동(파라미터 생략)·도보(`walking`)·대중교통(`transit`)·자동차(`driving`)·자전거(`bicycling`)를 선택한다. 선택은 해당 여행 화면의 메모리에만 두며 날짜/일정/장소 이동 중 유지한다. 지원 여부와 실제 경로는 Google Maps에서 확인한다. 각 구간과 현재 위치 출발 모두 동일한 모드를 적용하고 기존 2,048자 제한과 전송 범위를 유지한다.

지도를 직접 연 뒤 ‘하루 장소 함께 보기’를 누르면 그날의 유효한 연결 Place ID를 중복 제거해 **한 번의 클릭당 최대 5개를 순차 조회**한다. 전체 distinct ID 수·미조회 수·이번 조회 수·탭 잔여 한도를 클릭 전에 표시한다. 다음 묶음도 명시적으로 눌러야 하며, 실패도 기존 상세 20회 한도에 포함한다. 검색 10회·지도 3회 한도도 같은 페이지 예산을 쓴다. 이미 처리한 ID는 다음 묶음에서 재조회하지 않는다. 처리 완료 후 ‘추가 조회 없음’ 버튼은 메모리의 결과만 다시 표시한다. 단일 장소 상세·검색은 기존의 별도 명시 동작이다. 필터·날짜·이동 방식 변경으로 조회하지 않는다.

성공 좌표만 번호 핀으로 표시하고 같은 ID의 재방문은 한 핀에 합친다. 짧은 핀 번호와 전체 방문 번호를 포함한 접근성 제목, 목록의 반복 번호 안내를 함께 제공한다. 클릭 가능한 Advanced Marker의 기본 키보드 조작과 목록 버튼 모두 같은 선택을 표시한다. 수동 장소 이름·주소와 Google 출처·상태·제공자 credit을 구분한다. 미연결(제외), 미조회, 실패, 조회 성공/좌표 없음, 위치 표시 성공을 각각 표시한다. 실패를 폐업으로 해석하지 않으며 경로 선·추정 거리·이동 시간을 만들지 않는다.

날짜/여행 변경·화면 이동·로그아웃은 마커와 응답 메모리를 비우고 진행 중 묶음의 후속 요청을 중단하며 늦은 완료를 무시한다. 이미 시작한 SDK 요청은 취소할 수 없지만 결과를 다시 쓰지 않는다. 타임아웃/실패는 자동 재시도하지 않는다. 키 없음·비활성·오프라인·한도 초과·부분 실패에서도 수동 일정과 외부 링크는 유지된다. 응답·좌표는 브라우저 저장소나 서버로 보내지 않는다.

`tests/maps.test.mjs`는 공식 SDK 인터페이스의 문서화된 대체 클래스(Map, core LatLngBounds, AdvancedMarkerElement, Place)를 써서 실제 어댑터를 실행한다. URL·모드·반복 번호·중복 제거/묶음 한도·실패 예산·늦은 완료·마커 정리 실패와 gateway 치환을 검사한다. 실제 브라우저는 새 합성 서버/계정과 대체 provider로 검사하며 실제 Google 동작이나 독립 검토를 증명하지 않는다. QA 절차·화면·정확한 실행 결과는 이 작업의 비공개 개발 증거에 둔다.

공식 문서 2026-12-15 재확인: [Maps URL 파라미터/모드/길이](https://developers.google.com/maps/documentation/urls/get-started), [core의 LatLngBounds](https://developers.google.com/maps/documentation/javascript/reference/library-interfaces), [마커 키보드 접근성](https://developers.google.com/maps/documentation/javascript/advanced-markers/accessible-markers).

### 공개 안내 및 요청 제한

[이용약관](https://yeomoa-policy.gladbug33.chatgpt.site/)과 [개인정보 처리방침](https://yeomoa-policy.gladbug33.chatgpt.site/privacy/)은 앱과 분리된 정적 사이트에 게시한다. 앱 하단에서 로그인 전에도 두 문서를 열 수 있다. 지도 요청 전에는 검색어·장소 ID·접속 정보·외부 길찾기 전송 범위를 안내한다. 문서 주소를 변경하면 환경 설정, 하단 링크와 지도 안내 링크를 함께 갱신한다. 앱 주소나 예약 자료는 문서 호스팅에 포함하지 않는다.

2026-12-14 설정 시점에 두 API와 웹사이트 두 곳으로 제한된 브라우저 키와 JavaScript 벡터 지도 ID를 준비했다. 무료 체험 중 콘솔에서 지도 표시·검색·장소 상세의 일별 제한을 조정할 수 없었다. 아래 탭별 제한은 프로젝트 전체 과금 상한이 아니다. 일반 결제 계정으로 전환하기 전에 일일 할당량 조정 가능 여부와 알림을 다시 확인한다.

Google의 [라이브러리 인터페이스](https://developers.google.com/maps/documentation/javascript/reference/library-interfaces)에 따라 Map은 maps, LatLngBounds는 core에서 가져온다. 조회 실패 후 마커를 정리하는 도중 예외가 나면 지도를 숨기고 외부 길찾기와 저장 목록을 안내한다.

## 키 없이 이용하기

장소 카드와 연결된 일정에서 Google Maps 보기/현재 위치 길찾기를 명시적으로 연다. 일정과 장소 화면의 날짜별 ‘순서대로 길찾기’는 수동 순서 그대로 **한 구간씩** 연다. 첫 구간의 출발지는 생략하여 Maps가 현재 위치를 결정한다. 다음 구간은 직전 유효한 저장 장소를 출발지로 사용하며 현재 위치에서 다시 출발하는 링크도 제공한다. 이동 방식과 실제 경로는 Maps에서 선택한다. 반복 방문을 합치거나 정렬하지 않는다.

독립 일정·삭제/열 수 없는 장소 연결은 개수와 이유를 표시하고 제외한다. 그 일정의 제목, 예약 번호/예약처/시각, 동행자나 여행 이름은 URL로 보내지 않는다. 저장 장소의 사용자 작성 이름·선택 주소·선택 Place ID만 전달한다. 고정 예약을 임의의 장소로 변환하지 않는다. Place ID가 있어도 이름을 포함하고 `api=1`, `query_place_id` 또는 `destination_place_id`/`origin_place_id`를 올바른 이름 매개변수와 함께 사용한다.

최종 인코딩 URL은 2,048자 이하만 제공한다. 넘으면 잘라내는 대신 제한과 수동 입력 대안을 표시한다. 모바일 브라우저의 최대 세 경유지 및 일부 클라이언트의 경유지 무시 문제를 피하기 위해 전체 경유지 URL 대신 모든 구간을 나열한다. 300개 계획의 순서·재방문도 유지하며 링크를 누르기 전에는 Google에 요청하지 않는다. 외부 링크는 새 탭·`noopener noreferrer`로 연다. Maps의 위치 권한이나 설치 앱 동작은 기기에 달려 있다.

## 선택형 앱 안 지도

기본값은 비활성이다. ‘Google 지도 열기’는 인증된 `GET /api/maps-config`를 조회한다. 준비 조건이 없으면 `{enabled:false}`만 반환하고 키/지도 ID/정책 주소를 브라우저로 전달하지 않는다. 열기 전에는 이 설정 요청도, Google SDK 요청도 없다. API는 서버에서 Google을 호출하지 않는다.

준비된 환경에서 사용자가 열기를 누르면 공식 SDK를 지연 로드하고 Advanced Markers와 Places `Place.searchByText`/`Place.fetchFields`를 사용한다. 지도 이동·날짜 전환·목록 필터·탭 전환으로 검색하거나 저장 장소를 일괄 조회하지 않는다. 초기 지도 중심은 고정 세계 보기이며 기기 위치를 요구하지 않는다. 사용자가 검색어를 입력하고 검색을 눌러야 최대 5곳을 요청한다. 결과 선택 → 연결할 저장 장소 선택(또는 새 장소) → 기존 장소 편집/새 이름 직접 입력 → 저장의 순서다. Google 이름·주소를 입력 칸에 자동 복사하지 않는다. 저장 시점의 이름·주소를 버전으로 검사하며 연결 해제도 가능하다.

연결된 저장 장소를 목록에서 명시적으로 선택하면 Place ID로 한 곳을 조회해 임시 위치와 마커를 표시한다. 마커 선택과 번호가 있는 결과 버튼은 연결되며 키보드로 목록 버튼을 사용할 수 있다. 선택일 순서는 키 없는 구간 목록 및 장소 카드의 배치 번호로 확인한다. Google 지도에서 경로 선·실시간 경로/소요시간·영업시간·오프라인 지도를 제공하지 않는다.

검색 필드는 `id, displayName, formattedAddress, location, businessStatus, attributions`, 저장 장소 조회 필드는 `location, businessStatus, attributions`이다. 사진·리뷰·전화·영업시간은 요청하지 않는다. Google 응답은 현재 지도 화면의 메모리에서만 사용한다. 검색 결과는 5곳, 연결/조회 선택지는 한 번에 최대 50곳이며 이름/주소로 좁혀 전체 저장 장소에서 찾을 수 있다. 지도 화면을 벗어나거나 날짜/여행 변경·로그아웃하면 마커와 결과를 비우고 진행 중 응답을 무시한다. SDK 다운로드 후 요청한 화면이 사라졌다면 지도를 만들지 않는다. SDK 자체는 로드 후 페이지에 남으므로 다른 화면에서의 일괄 Place 조회는 하지 않는다.

이 탭의 요청 예산은 지도 3회, 검색 10회, 상세 조회 20회다. 실패한 요청도 차감하며 자동 재시도하지 않는다. 새로고침하면 초기화되므로 **Cloud 할당량을 대체하지 않는다**. 지도 여는 것과 각 Places 호출은 별도 SKU의 요금을 발생시킬 수 있다. 현재 필드 선택은 Dynamic Maps·Text Search Pro·Place Details Pro 범위다(`businessStatus`가 Details Pro 필드). Google의 무료 사용량이나 월 청구액을 보장하지 않는다.

로드 실패, 조회 실패(차단/인증/할당량/연결 포함), 오프라인, 결과 없음, 주소/위치/상태 정보 없음을 따로 안내한다. Google에서 받은 `CLOSED_TEMPORARILY`, `CLOSED_PERMANENTLY`, `FUTURE_OPENING`만 각각 표시하며 `OPERATIONAL`을 ‘지금 영업 중’으로 해석하지 않는다. 현재 JS API의 사용 필드로 이전 장소를 확인하지 않으며 임시 휴업/폐업을 추정하거나 저장 위치를 교체하지 않는다. Google Maps 출처·조회 시각과 모든 응답의 제3자 제공자 credit을 표시하고 지도 자체의 로고·저작권/약관을 가리지 않는다. 실제 지원 범위와 최신 정책은 활성화 전에 다시 확인한다.

## 저장과 기존 API

forward-only `V4__google_places.sql`은 기존 `places`에 nullable `google_place_id` 한 열만 추가한다. V1/V2/V3와 일정·예약·세션은 변경하지 않는다. 기존 장소 POST/PUT의 선택 필드 `googlePlaceId`와 응답 필드 `googlePlaceId`를 사용한다. 이 앱이 지원하는 ID는 영문/숫자/`_`/`-` 1~255자이며 그 밖의 ID는 명시적으로 거절한다. Google ID에는 일반적으로 정해진 최대 길이가 없으므로 향후 긴 ID가 실제 필요한 경우 별도 계약 변경이 필요하다.

생략하면 기존 연결을 유지(새 장소는 null), 명시 null이면 연결 해제한다. 기존 `name/category/address` 계약과 버전 충돌·멱등/동일 키 재생·현재 여행 소속/편집 권한 검사·Origin/CSRF를 그대로 사용한다. 저장 가능한 Google 유래 값은 Place ID뿐이다. 좌표·응답 blob·Google 이름/주소/상태/credit 필드는 API에서 거절하며 DB·receipt·sessionStorage·로그에 저장하지 않는다. 사용자 입력과 Place ID의 미확정 쓰기만 기존 동일 키 재시도 저장소에 남긴다. 충돌 비교에는 현재 연결 ID도 표시한다. 장소 연결 변경은 기존 일정 제목·배치 당시 이름·순서를 바꾸지 않는다.

## 활성화 전 준비 · 별도 작업

새 환경에서는 기존 운영 키를 복제하지 않는다. 운영자가 최신 Google 정책과 지역별 약관을 검토하고 다음을 완료한 별도 승인 환경에서만 활성화한다.

1. Maps JavaScript API와 Places API (New), 결제 계정 및 실제 JavaScript 지도 ID를 준비한다. `DEMO_MAP_ID`는 사용하지 않는다.
2. 브라우저 전용 키에 정확한 허용 웹사이트 referrer와 필요한 두 API만 제한한다. 서버용 키는 제공하지 않는다. 키는 사용 시 브라우저에 보이므로 비밀성을 보안 경계로 삼지 않는다. 정확한 scheme/host/port와 `strict-origin`에 맞춰 제한을 검증하며 임의 wildcard 도메인은 피한다.
3. Dynamic Maps·Text Search Pro·Place Details 등의 실제 필드별 SKU, Cloud 일/분별 할당량과 비용 알림을 설정한다. 예산 알림은 하드 사용량 제한이 아니며 서비스별 할당량을 확인한다. 이 앱의 탭 예산은 추가 제한이다.
4. 공개 접근 가능한 서비스 이용약관/개인정보 처리방침에 Google 이용약관·개인정보 정책 및 Google 요청 전송을 반영한다. 비공개 gateway 안의 문서만으로 공개 정책 요구를 충족했다고 가정하지 않는다.
5. owner-only 환경 파일/외부 secret 설정으로 아래 선택값을 공급한다. 키를 소스·HTML·jar·이미지·공유 로그에 넣거나 `docker compose config` 출력을 공유하지 않는다. `ACTIVATION_READY=true`는 위 제한·할당량·정책 준비 확인을 의미하며 실제 준비를 자동 검사하는 값이 아니다.

```dotenv
YEOMOA_GOOGLE_MAPS_ENABLED=false
YEOMOA_GOOGLE_MAPS_BROWSER_KEY=
YEOMOA_GOOGLE_MAPS_MAP_ID=
YEOMOA_GOOGLE_MAPS_ACTIVATION_READY=false
YEOMOA_GOOGLE_MAPS_TERMS_URL=
YEOMOA_GOOGLE_MAPS_PRIVACY_URL=
```

enabled·activation-ready가 true이고 key/map ID/HTTPS 정책 주소가 유효해야 설정을 반환한다. Compose는 선택 환경값을 app에 전달하며 모두 생략 가능하다. 변경 후 새 로컬 시험 대상을 만들고 명시적 지도 열기/검색/선택만으로 CSP·referrer/API 제한·정확한 요금/할당량 거부 상태를 실제 키로 확인하는 별도 활성화 QA가 필요하다. 개발 자동 테스트는 대체 provider만 사용했다.

CSP는 준비된 경우의 `/`·`/index.html` 문서에만 nonce 및 Google Maps에 필요한 script/image/connect/font/worker/frame 출처를 허용하고 문서 referrer를 `strict-origin`으로 한다. 설정·세션·모든 API·원본 첨부 응답은 기존 엄격 CSP/`no-referrer`를 유지한다. disabled 환경은 기존 정책 그대로다. 기존 외부 링크는 항상 noreferrer다. gateway 템플릿의 정적 allowlist에 `maps.js`만 추가했고 `/api/` 치환은 두 JS 모두에 적용된다. 맥 미니의 비공개 게이트웨이에서 적용했다. 별도 도메인은 연결하지 않았다.

## 패키지·백업·검증

Docker와 Maven은 V4 및 `maps.js`를 포함한다. 기존 격리 빌드 예제는 키 없이 실행된다. 기존 `pg_dump`/restore는 places 열과 receipt를 통째로 보존하므로 백업 형식이나 원본 파일 정책을 변경할 필요가 없다. V1/V2/V3 백업은 기존 schema count 검증 후 Flyway가 V4까지 전진하며 원본 행을 유지한다. 운영자는 새 빌드의 재검토를 마친 후 별도 배포 승인에서만 갱신한다.

재현 검사는 `npm test`(기존 25개 + Maps URL/provider 경계), 격리 PG의 Maven `verify`(권한·동시성·재생·마이그레이션 포함), 새 로컬 이미지의 브라우저 390/1440 화면, 키 없는 요청 감시, 주입 대체 provider의 검색/연결/실패, gateway 치환 및 합성 백업 복원이다. 실제 결과와 재현 절차는 개발자 결과의 비공개 evidence에 기록한다. 실 Google SDK/계정/결제/운영 gateway/물리 모바일 검증은 이 검사에 포함하지 않는다.

공식 근거(2026-12-14 열람): [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), [Advanced Markers 시작](https://developers.google.com/maps/documentation/javascript/advanced-markers/start), [Text Search (New)](https://developers.google.com/maps/documentation/javascript/place-search), [Place 참조](https://developers.google.com/maps/documentation/javascript/reference/place), [Places 필드/SKU](https://developers.google.com/maps/documentation/places/web-service/data-fields), [JS 정책/출처](https://developers.google.com/maps/documentation/javascript/policies), [Places 정책](https://developers.google.com/maps/documentation/places/web-service/policies), [CSP](https://developers.google.com/maps/documentation/javascript/content-security-policy), [API 보안](https://developers.google.com/maps/api-security-best-practices), [JS 사용량/과금](https://developers.google.com/maps/documentation/javascript/usage-and-billing), [가격](https://developers.google.com/maps/billing-and-pricing/pricing).

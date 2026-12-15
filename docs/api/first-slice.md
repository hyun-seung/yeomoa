# 첫 기능의 실제 데이터·API 계약

2026-12-13. 구현은 `server/{index,database,domain,security,api}.mjs`, 화면은 `public/`다. [ADR 0004](../decisions/0004-first-slice.md)를 따른다. Node.js 26.13 이상에서 `npm start`, 기본 주소 `http://127.0.0.1:4174`, DB `.local/yeomoa.sqlite`. `PORT`와 `YEOMOA_DB`로 로컬 실행 대상을 바꿀 수 있다. 외부 패키지·샘플 계정·여행 자동 삽입은 없다.

## 세션과 요청

1. `GET /api/session`으로 `{user, csrf}`를 받는다. 미로그인 상태는 `user: null`이며 1시간짜리 익명 세션 쿠키를 발급한다. 로그인 사용자는 `{id, username, displayName}`만 노출한다.
2. 변경 요청은 JSON, 현재 세션의 `X-CSRF-Token`, `Origin: http://127.0.0.1:4174`처럼 접속 주소와 같은 Origin을 보낸다. 다른 로컬 포트도 다른 출처다. 인증 전 가입·로그인도 익명 세션과 CSRF 확인이 필요하다.
3. 로그인 성공 시 세션을 교체하고 새 `{user, csrf}`를 반환한다. 세션은 7일 만료, 쿠키는 `Path=/; HttpOnly; SameSite=Strict`다. HTTP 루프백 개발용으로 Secure/TLS 운영 구성을 주장하지 않는다.
4. 여행·준비 변경과 초대 발급·수락에는 `Idempotency-Key`가 필수다. 영문·숫자·밑줄·하이픈 16~100자이며 UI는 `crypto.randomUUID()`로 만든다.

비밀번호는 사용자별 무작위 salt와 비동기 scrypt(N=32768, r=8, p=1, 64바이트 출력)로 저장하고 timing-safe 비교를 사용한다. 세션은 무작위 32바이트 원문을 쿠키에만 전달하고 SHA-256 해시를 DB에 저장한다. CSRF 토큰은 응답·DB에 존재하며 브라우저 메모리에서 사용한다. 세션 원문이나 인증 비밀을 localStorage에 넣지 않는다. 로그에는 요청 URL·본문·쿠키·초대 원문·비밀번호를 출력하지 않는다.

아이디는 영문·숫자·밑줄·하이픈 3~40자, 대소문자를 구분하지 않는다. 표시 이름은 1~30자, 비밀번호는 10~128자다. 요청 본문은 최대 16KiB, API는 주소별 분당 600회, 익명 세션 신규 발급은 분당 60회, 가입·로그인은 15분에 20회, 동시 비밀번호 해시는 최대 4개로 제한한다. 제한 초과는 429다. 제한은 로컬 프로세스 메모리에 있으며 운영용 분산 제한이 아니다.

## 엔드포인트

| 메서드·경로 | 입력 | 성공 응답 |
| --- | --- | --- |
| GET `/api/session` | 없음 | 200 `{user, csrf}` |
| POST `/api/register` | `{username, displayName, password}` | 201 `{user, csrf}`·세션 교체 |
| POST `/api/login` | `{username, password}` | 200 `{user, csrf}`·세션 교체 |
| POST `/api/logout` | `{}` | 200 `{loggedOut:true}`·세션 DB 삭제·쿠키 만료 |
| GET `/api/trips` | 없음 | 200 `{trips:[...]}`·소속 여행만 |
| POST `/api/trips` | 여행 입력 | 201 `{trip}`·생성자를 관리자에 등록 |
| GET `/api/trips/:tripId` | 없음 | 200 `{trip}`·현재 역할 포함 |
| PUT `/api/trips/:tripId` | 여행 전체 입력·`version` | 200 `{trip}`·버전 증가 |
| GET `/api/trips/:tripId/tasks` | 없음 | 200 `{tasks, completion}`·현재 사용자에게 보이는 항목만 |
| POST `/api/trips/:tripId/tasks` | 준비 입력 | 201 `{task}`·서버가 작성자 결정 |
| GET `/api/trips/:tripId/tasks/:taskId` | 없음 | 200 `{task}` |
| PUT `/api/trips/:tripId/tasks/:taskId` | 준비 전체 입력·`version` | 200 `{task}`·버전 증가 |
| DELETE `/api/trips/:tripId/tasks/:taskId` | `{version}` | 200 `{deleted:true}`·삭제 표시·버전 증가 |
| GET `/api/trips/:tripId/members` | 없음 | 200 `{members:[{id,displayName,role}]}` |
| POST `/api/trips/:tripId/invitations` | `{role:"editor"}` 또는 `viewer` | 201 `{invitation:{token,role,expiresAt}}` |
| POST `/api/invitations/accept` | `{token}` | 200 `{tripId,role}`·로그인 후 명시 수락 |

가입·로그인·로그아웃을 제외한 변경은 멱등 키가 필요하다. 위 목록 이외의 소스·DB·경로는 제공하지 않는다. 정적 파일은 `/`, `/index.html`, `/app.js`, `/app.css`, `/assets/brand/yeomoa-icon.png`만 허용한다. 저장소 루트 전체를 정적 경로로 열지 않는다. HTML·API는 `no-store`, CSP·nosniff·no-referrer·frame 차단 헤더를 사용한다.

## 데이터와 권한

여행 입력은 `{name, destination, startDate, endDate}`다. 이름과 목적지는 1~60자다. 날짜는 `YYYY-MM-DD` 문자열로 보존하며 미정은 두 값 모두 `null`이다. 일부만 입력하거나 역전된 기간·존재하지 않는 달력 날짜는 400이다. 같은 날 시작·종료는 허용한다. API가 날짜에 UTC 오프셋을 붙이거나 시각으로 변환하지 않는다. UI 출발일 차이는 브라우저의 현재 현지 달력 날짜를 기준으로 계산한다.

준비 입력은 `{name, status, dueDate, assigneeId, scope}`다. 이름 1~100자, 상태는 `todo`·`progress`·`done`·`na`, 기본은 `todo`다. 기한은 선택 날짜 또는 `null`, 담당은 기본 `null`이며 현재 여행 멤버만 지정할 수 있다. 범위는 `shared`·`private`, 기본은 `shared`다. PUT은 전체 필드를 교체하므로 화면과 API 클라이언트는 현재 값을 모두 보낸다. 알 수 없는 필드와 클라이언트가 제출한 작성자·역할 필드는 거부한다.

여행 응답에는 `id, name, destination, startDate, endDate, version, createdAt, role`이 있다. 준비 응답에는 `id, tripId, creatorId, name, status, dueDate, assigneeId, scope, version, createdAt`이 있다. 생성 버전은 1, `createdAt`·초대 `expiresAt`는 Unix 밀리초다. `completion`은 `{done,total,percent}`이고 현재 사용자가 볼 수 있는 항목 중 `na`를 제외한다. 분모가 0이면 0%다. 다른 사람의 개인 항목 수를 통계로도 노출하지 않는다.

모든 여행·항목·멤버·초대 API는 서버 세션의 사용자와 현재 멤버십을 검사한다. 관리자·편집자는 여행과 공동 준비를 수정하고 열람자는 읽기만 한다. **개인 항목은 작성자만 조회·수정·삭제**하며 관리자·담당 지정도 이 제한을 우회하지 않는다. 공동 항목의 범위 변경도 작성자만 할 수 있다. 다른 여행·없는 항목·보이지 않는 개인 항목은 내용을 포함하지 않는 404로 응답한다. 열람자 변경은 403이다.

관리자만 편집자·열람자 초대를 발급한다. 토큰은 32바이트 무작위 값, DB 초대 테이블에는 해시를 저장한다. 24시간 뒤 만료되며 수락 트랜잭션이 멤버 생성과 1회 사용 처리를 함께 한다. 기존 멤버의 역할을 초대로 바꾸지 않는다. UI 링크는 `/#invite/<token>` 형태여서 토큰은 HTTP 경로에 들어가지 않는다. 로그인 자체로 참여하지 않고 별도 수락 버튼이 필요하다. 이메일 발송·초대 취소·역할 변경·탈퇴는 아직 없다.

## 충돌·멱등·화면 복구

SQLite 외래키와 짧은 `BEGIN IMMEDIATE` 트랜잭션을 사용한다. 여행·준비 PUT과 준비 DELETE는 `WHERE version=?`를 포함한 조건부 쓰기다. 이전 버전이면 409 `VERSION_CONFLICT`로 거부하고 저장 내용을 바꾸지 않는다. 화면은 입력과 폼을 유지하고 ‘최신 저장 내용 확인’을 제공한다. 최신 내용을 별도 영역에 표시한 뒤 사용자가 ‘이 버전 기준으로 내 입력 저장 준비’를 선택해야 다음 저장을 할 수 있다. 최신 버전을 자동으로 넣어 덮어쓰지 않는다.

성공한 멱등 응답은 변경과 같은 트랜잭션으로 DB에 저장한다. 키는 사용자별로 고유하고 메서드·정확한 경로·정규화한 JSON 본문에 묶인다. 같은 요청은 원래 성공 상태·본문을 재생하고 `Idempotency-Replayed: true`를 제공한다(초대 수락은 본문 재생). 같은 키의 다른 내용은 409 `IDEMPOTENCY_CONFLICT`, 실패한 변경은 성공 기록으로 저장하지 않는다. 프로세스 재시작 후에도 키가 유지된다. 삭제된 항목은 조회에서 숨기는 tombstone으로 남겨 삭제 재시도를 검증한다.

재생 전에 현재 멤버십·역할·개인 항목 가시성을 다시 검사한다. 생성 응답도 현재 대상 권한을 확인한다. 성공 응답은 **당시 응답**이므로 최신 목록은 다시 조회한다. 사용·만료된 초대 생성 응답을 재생해도 새 토큰을 만들지 않는다. 새 초대가 필요하면 새 의도로 새 키를 사용한다.

UI는 같은 입력의 불확실한 재시도에 같은 키를 유지하고 입력이 달라지면 새 키를 만든다. 저장 중 중복 제출을 막고 오류 때 폼을 지우지 않는다. 키는 현재 탭 메모리에 있으며 새로고침을 가로지르는 초안·제출 복구나 오프라인 쓰기는 지원하지 않는다. 조회 세대와 로그인 사용자 세대를 비교해 이전 여행·사용자의 늦은 응답을 표시하지 않는다. 로딩·빈 목록·오류/재조회·인증 만료·권한·버전 충돌을 구분하고 사용자 문자열을 HTML로 실행하지 않는다.

DB에는 개인 정보와 함께 재시도용 성공 응답(초대 발급 원문 포함)이 들어 있다. 파일을 0600, 새 DB 디렉터리를 0700으로 생성하며 Git에서 `.local/`를 제외한다. 암호화된 백업이나 운영 비밀 보관소는 제공하지 않는다. DB를 그대로 공유하지 않는다.

오류 형식은 `{error:{code,message}}`다. 400 입력·날짜·버전 오류, 401 미인증·만료·로그인 실패, 403 CSRF/출처/역할 오류, 404 비가시 대상, 409 버전·키·이미 가입/참여 충돌, 410 초대 만료, 413 크기 초과, 415 JSON 필요, 429 제한, 500 저장소 오류를 구분한다. 500에는 내부 SQL·스택·비밀을 넣지 않는다.

## 검증 범위

`npm test`는 Node 내장 `node:test`만 사용한다. 임시 DB에서 날짜·선택 담당·준비율, 두 사용자와 열람자, 개인 항목 직접 ID, 동시 이전 버전 수정·삭제, 멱등 충돌·오류 비캐싱·권한 재검사, 세션·로그아웃·CSRF·정적 경로를 확인한다. 별도 Node 프로세스를 종료·재실행하여 DB·세션·중복 생성 방지의 지속성을 확인한다. 실제 사용자 DB는 사용하지 않는다. 브라우저 시각·사용 흐름·실기기와 독립 검토는 자동 검사와 별도다.
## 예약 후속 범위와의 관계

이 문서는 첫 기능 계약을 유지한다. 첫 기능은 snapshot `848de018468c98d3dee4836998d49b9674515f8d9551502da9bd326746b23791`에서 AC01–AC08 독립 검토를 통과했고 개발자/검증자 확인 근거 22건의 이력을 보존한다. 기존 자동 검사 15개도 그대로 유지한다. 별도 승인된 예약·첨부는 [예약 API](reservations.md)에서 정의하며 새 검사 10개와 브라우저 관측·독립 검토를 별도로 기록한다. DB 스키마 v2는 기존 데이터를 유지하며 예약·첨부 관계를 추가한다.

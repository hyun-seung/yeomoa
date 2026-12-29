# Spring/PostgreSQL 운영

## V7 → V16 배포 전 예행검사

`npm run test:upgrade`로 합성 V7 데이터의 V16 전환, V12 실패 후 재개, V7/V16 archive 복원과 실제 Spring 시작·PDF 다운로드를 검사한다. 전체 자동 검증에도 포함한다. 실제 운영 반영은 보류 중이며, 대상·설정 보존과 실제 전환 때 남은 일은 [운영 반영 준비](release-readiness.md)를 따른다.

## 배포 전 게이트웨이 검사

세션 모듈 분리본은 `session.js`를 Docker·Maven·Spring 경로·게이트웨이 허용 목록과 HTML 스크립트 순서에 함께 포함한다. `/session.js`의 API 경로도 기존 앱과 같이 `/yeomoa/api/`로 변환한다. DB 변경은 없다.

로그인·화면 전환 분리본에는 `auth.js`, `navigation.js`도 같은 경로에 포함하며 `app.js`보다 먼저 로드한다. 두 모듈의 API 경로도 기존 규칙으로 변환한다. 로그인 폼과 기존 여행 탭, 새로고침·초대 진입을 함께 확인한다.

계정 관리 분리본은 `account.js`도 함께 배포한다. 새 모듈의 계정 API 경로 변환과 표시 이름·비밀번호 변경, 탈퇴 미리보기를 확인한다. DB와 계정 API 계약은 그대로다.

여행 목록 분리본은 `trip-list.js`도 포함한다. 목록·검색·보관함·복제·삭제 화면과 API 경로 변환을 확인한다. 기존 계정/여행 버전 검사와 복제 범위는 유지한다.

탭 자료 조회 분리본은 `trip-screens.js`를 `app.js`보다 먼저 로드하고 기존 API 경로 변환을 적용한다. 요약·준비의 부분 실패 재조회, 일정·장소의 선택 항목 진입과 예약 상세 이동을 확인한다. 화면 이동 뒤 늦은 응답을 무시하는 검사도 유지한다.

공통 화면 분리본은 `app-shell.js`도 함께 배포한다. 헤더·변경 알림·안내 메시지와 로그인/로그아웃 시 조회 타이머를 확인한다. 서버 조회·권한 확인은 `permissions.js`에서 처리한다.

장소 화면 분리본은 `place-view.js`를 같은 검증본으로 배포한다. 장소 입력·삭제·재확인과 지도 닫기/다시 열기, 일정 날짜 연결을 확인한다. 대기 요청은 기존 `pending.js` 저장 형식과 멱등 키를 사용하며 DB 변경은 없다.

준비·요약 화면 분리본은 `trip-view.js`도 포함한다. 상태 필터·담당 표시의 유지와 초기화, 템플릿 적용 뒤 목록 표시, 자료 일부 실패 후 재조회를 확인한다. 기존 `preparation.js`·`home.js`와 같은 패키지를 사용하며 API·DB 변경은 없다.

권한 확인 분리본은 `permissions.js`를 함께 배포한다. 동행 권한 변경 후 현재 화면·열린 폼·첨부 재시도 잠금과 변경 건수 갱신, 접근 상실 및 계정·화면 전환 뒤 응답 무시를 확인한다. 기존 권한 규칙·접근 상실 정리·API·DB는 유지한다.

저장소 루트에서 `npm run test:gateway`를 실행한다. 새 PostgreSQL과 Spring 패키지를 전용 Docker 네트워크에 두고 임시 HTTPS 포트만 127.0.0.1에 연다. 테스트용 Nginx가 Tailscale Serve의 TLS 종료와 계정 헤더 전달을 대신한다. 실제 게이트웨이 템플릿에서 호스트와 계정은 테스트 값으로 채운다. 운영 설정, 인증서, 데이터는 읽지 않는다.

두 화면 크기에서 `/home.js` 원본과 MIME, 세션 쿠키 경로, `/yeomoa/api/`를 통한 요약·준비·예약 자료 조회와 저장을 확인한다. 장소와 일정은 저장 성공 응답을 브라우저에 전달하지 않고 새로고침한 뒤 같은 키로 재시도해 한 건만 남는지 검사한다. 배포 후에는 실제 Tailscale 주소에서 로그인과 화면 전환을 다시 확인한다.

## 화면 모듈 분리 · 로컬

예약과 동행 화면을 분리한 버전을 배포하기 전에 `scripts/mac-mini/gateway.conf.in`을 기준으로 게이트웨이 허용 목록을 갱신한다. 새 경로는 `/dialogs.js`, `/history.js`, `/invitations.js`, `/members.js`, `/attachments.js`, `/reservations.js`다. API를 호출하는 파일은 게이트웨이에서 `/yeomoa/api/` 경로로 변환한다. `npm run test:gateway`는 초대 생성 → 변경 이력 열기 → 동행으로 복귀 → 초대 취소도 검사한다. 이번 화면 분리에 따른 DB·API 계약 변경은 없다.

여행 요약 모듈을 포함한 버전을 배포할 때는 먼저 게이트웨이 허용 목록에 `/home.js`, `/travel.js`, `/travel.css`를 포함한다. 새 앱 적용 후 게이트웨이 경유로 각 파일의 응답, JavaScript·CSS MIME과 패키지 원본 일치를 확인한다. 인증 후 요약과 준비 탭을 모두 열고 빠른 추가에서 일정·경비·할 일 입력 화면이 열리는지 확인한다. 이 코드 분리에는 DB 변경이 없다.

여행·준비 저장 및 충돌 비교 모듈을 배포할 때는 `/trip-forms.js`와 `/conflicts.js`를 먼저 게이트웨이 허용 목록에 추가한다. 두 파일 모두 API 경로를 `/yeomoa/api/`로 변환해야 한다. `npm run test:gateway`로 여행과 준비 항목의 충돌 비교, 기준 버전 선택과 저장 응답 유실 후 재시도를 확인한다.

방문 지도 배포 시 `atlas.html`, `atlas.js`, `atlas-geo.js`, `atlas-regions.js`, `atlas-map.js`, `atlas.css`와 게이트웨이 허용 목록을 함께 갱신한다. 지도와 경비의 새 모듈은 `npm run test:gateway`에서 패키지 경유 응답을 원본과 대조한다.

## V16 내 템플릿 · 로컬

`V16__personal_task_templates.sql`은 사용자별 템플릿을 저장하는 `personal_task_templates` 테이블을 추가한다. 기존 준비 항목을 복제하거나 변경하지 않는다. 계정 탈퇴 때 원본을 삭제하며, 여행을 지워도 계정의 템플릿은 남는다. 새 테이블이 존재할 때만 백업·검증 행 수 목록에 포함한다. 자동 백업 설정은 변경하지 않는다.

배포 시 서버와 `app.js`, `preparation.js`, `planning.css`를 함께 교체하고 준비 목록의 `personalTemplatesEnabled`와 로그인 후 개인 목록 조회를 확인한다. 이전 서버는 탈퇴 시 새 테이블을 정리하지 않으므로 V16에서 저장을 시작한 뒤 이전 버전으로만 되돌려 쓰기를 재개하지 않는다.

## V15 경비 분담과 예산 · 로컬

`V15__expense_splits_and_budgets.sql`은 기존 지출에 균등 분담을 기본으로 지정하고 개인별 비율과 `trip_budgets`를 추가한다. 저장된 분담액은 재계산하지 않는다. 백업 건수 검사는 새 테이블이 있을 때만 포함한다. 백업 일정은 변경하지 않는다.

배포 시 `expenses.html`, `expenses.js`, `expense-view.js`, `expense-split.js`, `expense-export.js`, `expenses.css`와 게이트웨이의 정적 파일 허용 목록을 함께 반영한다. 기존 여행의 지출액·부담액이 같은지, 경비 조회에 `budgets`가 있는지 확인한다. 이전 서버는 차등 분담을 인식하지 못하므로 V15에서 쓰기를 시작한 후 이전 서버만 단독으로 되돌리지 않는다.

## V14 동행자 장소 투표 · 로컬

`V14__place_votes.sql`은 기존 장소와 멤버십을 참조하는 별도 테이블을 만든다. 기존 장소는 0표로 시작하며 이전 마이그레이션은 유지한다. 배포 시 앱과 함께 게이트웨이에서 `pending.js`, `itinerary.js`, `places.js`를 허용하고 정적 파일 응답과 세션의 `features.placeVotes`를 확인한다. 이전 서버는 투표 화면을 켜지 않는다.

백업 스크립트는 테이블이 존재하면 `place_votes`의 전체 행 수를 기록한다. 취소한 표의 버전도 보존하므로 활성 표 수와 다를 수 있다. 점검 스크립트는 해당 항목이 있는 아카이브에서 테이블 데이터를 확인한다. V13 이전 백업에는 이 항목이 없다. V14 이후 이전 앱으로 되돌리면 동행 탈퇴와 장소 삭제 시 표를 정리할 수 없으므로 이전 앱으로 쓰기를 재개하기 전에 DB와 첨부 원본도 같은 시점으로 복구해야 한다. 이번 변경은 운영 설치와 자동 백업 설정에 영향을 주지 않는다.

## v0.3 화면 · 비공개 배포

2026-12-19 승인된 `preview/v3` 화면을 실제 앱에 적용해 Mac mini에 배포했다. DB 스키마는 V6를 유지했다. 앱을 정지하고 PostgreSQL 덤프와 첨부파일을 백업한 뒤 덤프 해시, `pg_restore` 목록, 원본 파일 해시를 확인했다. 배포 폴더 `release-ui-dcdc5b6f7284` 아래에 이전 설정은 `before`, 백업은 `pre-ui`로 보관한다.

요약은 현재 권한으로 조회한 준비 첫 5개, 완료율, 취소를 뺀 오늘 이후 예약 최대 3개, 저장 장소 첫 4개와 전체 개수를 보여준다. 예약은 종료 현지 날짜가 지난 항목을 제외하고 확정 가능한 시각은 IANA 타임존으로 순서를 정한다. 날짜/시각이 미정이거나 브라우저가 해당 타임존을 지원하지 않으면 임의로 제외하지 않는다. 일정의 고정 예약과 예약·결제·준비 상태는 각각 유지한다. 자료별 로딩·빈 상태·실패·재시도는 독립적이며 여행·로그인 전환의 이전 응답은 반영하지 않는다.

도쿄로 명시된 목적지의 티켓에 도쿄 장식을 쓰며 다른 목적지는 중립 하늘을 쓴다. 장소 그림은 일치하는 알려진 장소 또는 일반 장식이다. 사용자 사진·Google 사진·방문 증거가 아니다. 앱에는 시안의 가상 업무 자료나 초기화 기능을 넣지 않는다. 계정 버튼에서 내 여행·동행 관리·로그아웃을 열고, 모바일에서는 다섯 메뉴를 하단에 고정한다.

`tokyo.webp`, `sky.webp`, `places.webp`는 `backend/pom.xml`과 `Dockerfile`에서 명시적으로 패키징한다. Spring·이전 Node·비공개 게이트웨이는 `/tokyo.webp`, `/sky.webp`, `/places.webp` 세 경로만 추가 허용하며 `image/webp`로 응답한다. `public/`, `preview/` 전체를 정적 경로로 공개하지 않는다. CSP·세션·첨부 접근 경계를 유지한다.

격리 환경에서 Spring/PostgreSQL 96건과 Node 52건을 통과했다. 독립 디자인 검토에서는 시안과 구현 캡처를 비교했다. 독립 기능 검토에서는 Node 52건, 브라우저 확인 82건, Spring 정적 파일 요청 15건을 다시 검사했다. 브라우저 검사는 합성 자료와 1440·390·320px 화면을 사용했다. 실물 휴대폰과 실제 Google 검색은 검증하지 않았다.

운영에서는 두 접속 경로의 JS·CSS·WebP 파일 6개와 이미지 응답 형식, 로그인 전 지도 설정 접근 차단을 확인했다. 배포 후 기존 DB와 볼륨, 데이터 건수, 자동 재시작과 정기 백업 설정을 확인했다.

## V7 변경 이력

2026-12-21 독립 화면·기능 검토를 통과한 `44d12c1`을 비공개 Mac mini에 배포했다. **동행 → 변경 이력**에서 공동 예약·일정의 [변경 이력](api/history.md)을 조회한다. 기존 V1–V6를 유지하고 V7을 추가했다. 배포 이전 변경은 소급해 기록하지 않는다.

앱을 정지하고 V6 PostgreSQL 덤프와 첨부파일을 백업했다. 덤프 해시, `pg_restore` 목록과 첨부파일 해시를 확인한 뒤 V7을 적용했다. `release-history-44d12c19ce26` 아래에 이전 설정은 `before`, 백업은 `pre-history`로 보관한다.

배포 후 기존 DB와 볼륨, 주요 테이블 건수, 이력 테이블과 인덱스를 확인했다. 자동 재시작과 정기 백업 설정을 점검하고 새 유지보수 스크립트로 V6 백업을 다시 검증했다. 두 접속 경로에서 정적 파일 6개, 세션의 이력 지원 표시와 비로그인 이력 조회 차단(401)을 확인했다. 이력 생성·조회와 복원 테스트는 격리 환경에서 진행했다.

`scripts/backup.sh`는 테이블이 존재할 때 `trip_history` 건수를 manifest에 포함하고 새 빈 대상 복구 시 건수를 대조한다. `pg_dump`는 사건과 identity sequence를 보존한다. `scripts/mac-mini/maintenance.py`는 manifest에 해당 테이블이 있을 때 archive의 TABLE DATA도 확인한다. 이전 V1–V6 archive는 원래 스키마/건수를 먼저 검증하고 V7 시작 시 빈 이력 테이블을 추가한다. V7 archive는 V7 이상으로 복구하고 이전 바이너리를 실행하지 않는다. 이전 UI/서버의 기능 미지원과 DB 역방향 migration은 구별한다.

격리 검증은 새 로컬 Compose 프로젝트·DB·비밀번호·원본 볼륨·별도 포트(4174 제외), 합성 계정과 Google 비활성으로 실행한다. 앱 정지→덤프/원본/manifest→새 빈 대상 복구→시작 감사→현재 권한의 이력 조회·같은 키 재생·첨부 원본 대조를 확인한다. 이력 원본 행/순번/시각이 유지되고 재생 시 추가 사건이 없는지 검사한다. 정기 작업 전체를 설치/실행하지 않고 archive 검증 함수를 합성 archive에서 검사한다. 운영 백업·원격 환경·실데이터 검증으로 해석하지 않는다. 이력 보관/삭제와 현재 제목 표시의 한계는 API 문서를 따른다.

## V6 동행 권한

2026-12-18 독립 재검토를 통과한 `e305f09`의 ARM64 이미지를 비공개 서버에 배포했다. 앱을 정지한 상태에서 V5 DB와 첨부 원본을 같은 디스크의 `release-roles-*/pre-roles`에 백업했다. 전환 전후 덤프 목록과 해시를 검증했다. 기존 DB와 볼륨을 유지하고 V6에서 멤버십별 버전 열을 기본값 1로 추가했다.

마이그레이션 이력, 주요 테이블 건수와 멤버십 상태, 앱·DB 자동 재시작 설정, 정기 백업 상태를 확인했다. SSH 터널과 비공개 HTTPS에서 화면 파일과 세션 기능 표시를 대조했다. 실제 사용자 권한 변경, 운영 백업 복원과 Google 검색은 수행하지 않았다.

격리 검증에서는 새 Compose 프로젝트/포트/namespace/DB/비밀번호/파일 디렉터리와 Google 비활성을 사용한다. 이전 사용자 DB·운영 접속 설정을 사용하지 않는다. 기존 `scripts/backup.sh`의 앱 정지→DB dump→원본→manifest 흐름을 그대로 사용한다. V6 복구는 새 빈 DB·원본 디렉터리와 V6 패키지에서 진행하고 멤버십 역할/버전, 영수증의 현재 권한 재검사, 초대 상태, 원본 바이트와 재시작 감사를 확인한다. V6 dump를 V5/Node에 직접 복구하거나 migration을 되돌리지 않는다.

멤버 역할 변경은 기존 세션의 다음 요청에 반영된다. 진행 중 쓰기는 기존 멤버십 SHARE 잠금을 유지한 동안 완료되고 역할 변경은 그 잠금 뒤에 직렬화된다. 성공 응답 유실은 같은 본문·키로 확인한다. 409는 자동 재시도하지 않고 현재 멤버 목록을 불러와 대상을 다시 확인한다. 화면 새로고침으로 잃은 미확인 키는 현재 권한 조회로 복구한다.


## V5 대기 초대 관리

2026-12-16 독립 재검토를 통과한 `2baa466`을 비공개 서버에 배포했다. 앱을 정지한 뒤 V4 DB 덤프와 비공개 첨부 원본을 운영 서버의 같은 디스크에 있는 `release-invite-*/pre-invite`에 함께 백업했다. 배포 전후 덤프 목록과 해시를 검사했다. 기존 DB와 볼륨을 유지하고 `V5__invitation_management.sql`을 적용했다. [초대 관리 API](api/first-slice.md#spring-v5-대기-초대-관리)를 따른다.

이전 데이터 건수와 V5 스키마, 자동 재시작 설정, 정기 유지보수 상태를 점검했다. SSH 터널과 비공개 HTTPS 양쪽에서 화면 파일, 세션 기능 표시와 비로그인 지도 설정 접근 차단을 확인했다. 실제 초대 쓰기, 운영 백업 복원과 Google 검색은 수행하지 않았다.

다음 전환 전에도 앱을 정지하고 PostgreSQL dump와 비공개 원본·소유자 표시·manifest를 함께 백업한다. `invitations`와 `idempotency`는 기존 백업 대상이므로 새 번호·버전·취소 상태·취소 receipt도 함께 보존된다. V4 백업은 새 격리 대상에 복구한 후 V5를 전진 적용한다. V5 백업은 V5 바이너리로 복구하고 Flyway 검증·시작 감사 뒤 목록, 취소 receipt 재생, 취소 링크 수락 거부와 기존 멤버십 보존을 확인한다. V5 DB에 V4 바이너리를 되돌려 쓰지 않는다. DB 백업에는 기존 생성 receipt의 초대 원문이 있으므로 비공개로 관리하며 로그·증거에 출력하지 않는다.

2026-12-14. 독립 검토를 통과한 이미지로 Mac mini의 별도 PostgreSQL과 원본 볼륨에 전환했다. 현재 원본 데이터는 이 환경에만 기록한다. 기존 Node 서버는 종료했고 SQLite 원본과 일관된 백업 사본을 보존했다.

## 하루 동선 배포 · 2026-12-15

커밋 `a9e44ab`에서 만든 ARM64 이미지의 화면 파일·아이콘과 V1–V4 마이그레이션을 소스와 대조했다. 앱을 멈추고 기존 PostgreSQL 덤프와 첨부 원본을 함께 백업했다. 덤프 목록과 파일 해시를 확인하고 앱 이미지 교체 후 다시 검사했다. 설정과 백업은 운영 폴더의 `release-day-*/before`와 `release-day-*/pre-day`에 보관한다. 기존 DB와 볼륨, V4 스키마를 유지했다.

주요 테이블 건수가 줄지 않았고 두 접속 주소의 JS·CSS, 세션 기능과 비로그인 지도 설정 차단을 확인했다. 재시작 정책과 정기 백업 설정을 점검했다. 실제 데이터 복원, 운영 계정 변경, Google 검색은 수행하지 않았다.

## 실제 앱 접속과 복구

이 Mac에서 [Yeomoa](http://127.0.0.1:4174/)를 연다. 로그인 시 사용자 LaunchAgent `dev.yeomoa.tunnel`이 Tailscale 위에서 SSH로 Mac mini의 루프백 4181에 연결한다. 연결이 끊기면 재시도한다. `launchctl print gui/$(id -u)/dev.yeomoa.tunnel`로 확인한다. 이 에이전트가 없을 때만 `sh .local/yeomoa-connect.sh`로 수동 연결한다. PostgreSQL 호스트 포트는 열지 않는다.

### 다른 기기에서 비공개로 연결하기

Mac mini와 같은 계정으로 Tailscale에 연결하고 `https://<Mac mini의 전체 MagicDNS 이름>:8443/`을 연다. Yeomoa 계정으로 따로 로그인한다. 이 주소에서 만든 초대도 접속 제한을 받는다. Tailscale Funnel은 사용하지 않는다. 443의 기존 서비스는 별도로 유지한다.

[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)가 TLS를 처리한다. Mac mini의 `127.0.0.1:4185`에서만 수신하는 nginx가 Serve의 계정 헤더, Host와 Origin을 검사한다. 외부 Origin은 해당 HTTPS 주소만 루프백에 대응시키고 앱에서 세션·CSRF·권한을 다시 확인한다. 같은 호스트의 포트끼리는 브라우저 쿠키가 분리되지 않으므로 외부 화면의 API 경로와 Secure 쿠키 경로를 `/yeomoa/api/`로 한정했다. 경로는 별도 도메인 수준의 격리를 제공하지 않는다. 이 호스트의 다른 서비스도 신뢰할 수 있어야 한다.

실제 배포 디렉터리의 비공개 `gateway.conf`는 [템플릿](../scripts/mac-mini/gateway.conf.in)의 호스트와 로그인 표시자를 채운 파일이다. `gateway-run.json`에는 고정 digest의 공식 nginx와 실행 인수가 있다. 애플리케이션 이미지는 유지하고 별도 ingress 프록시에서만 정적 응답의 API 경로와 로컬 안내를 바꾼다. 화면 변경 후에는 외부 JS와 실제 세션 호출을 함께 확인한다. 프록시는 DB 네트워크에 참여하지 않는다. `tailscale serve status`로 확인하고 외부 경로만 중지할 때는 `tailscale serve --https=8443 off`, 재개할 때는 `tailscale serve --bg --https=8443 http://127.0.0.1:4185`를 쓴다. 전체 설정을 초기화하지 않는다.

### 재시작과 정기 백업

앱·DB·프록시에 Docker [unless-stopped](https://docs.docker.com/engine/containers/start-containers-automatically/)를 적용했다. Mac mini 사용자 LaunchAgent `dev.yeomoa.maintenance`는 로그인 시와 매일 현지 시각 04시에 실행한다. Docker Desktop이 꺼져 있으면 실행하고 배포 파일 해시·프로젝트·이미지를 확인해 기존 DB와 앱을 시작한다. 점검을 위해 계속 멈춰 둘 때는 예약 작업도 중지한다. 전원 복구 후 사용자 로그인 전 구동을 보장하지 않는다.

실제 배포 디렉터리에서 `docker compose --env-file compose.env -f compose.yaml -f restart.yaml start db app`으로 기존 컨테이너를 시작할 수 있다. 운영용 [재시작 설정](../scripts/mac-mini/restart.yaml)은 격리 시험용 기본 설정과 구분한다. [예약 작업](../scripts/mac-mini/maintenance.py)은 배포본과 같은 디렉터리에 있다. 재배포 시 `maintenance-config.json`의 프로젝트·소유자·이미지 ID·파일 해시를 새 검증본에 맞춰 관리한다.

현재 개인 개발 환경은 `maintenance-config.json`의 `dailyBackup`을 `false`로 설정했다. 예약 작업은 앱과 DB의 자동 재시작을 유지하고 `ready-no-backup`으로 종료한다. 재배포 시 이 값을 보존한다. 이 상태에서는 새 복원 시점이 생기지 않는다. 운영 전 백업 재개와 별도 장비 보관, 격리 복원 검증을 다시 결정한다.

일일 백업을 재개하려면 같은 설정의 `dailyBackup`을 JSON 불리언 `true`로 바꾼다. 이 필드가 없는 이전 설치는 계속 백업한다. 활성화하면 04시부터 다음 날 04시 전까지 첫 성공한 통합 백업을 `daily/`에 기록한다. 백업 동안 앱이 잠시 멈춘다. 원본과 덤프의 SHA-256, `pg_restore --list`의 필수 테이블 및 앱 응답을 확인한 뒤 날짜별 JSON에 사본 이름을 기록한다. 기존 사본을 자동 삭제하지 않는다.

Mac mini에서 `launchctl print gui/$(id -u)/dev.yeomoa.maintenance`의 종료 코드와 배포 디렉터리의 `maintenance.json`, `daily/`의 날짜별 기록을 확인한다. 실패 원인을 해소한 뒤 `launchctl kickstart gui/$(id -u)/dev.yeomoa.maintenance`로 재시도한다. 같은 구간의 성공 기록이 있으면 앱을 멈추거나 백업을 중복 생성하지 않는다. 복구는 아래 절차에 따라 별도 대상으로 수행한다.

### 장애 및 복구 감시

두 Mac에서 로그인할 때와 이후 약 5분마다 [watchdog.py](../scripts/mac-mini/watchdog.py)를 별도 사용자 LaunchAgent `dev.yeomoa.watchdog`로 실행한다. 유지관리 작업과 별도로 동작하며 서비스를 조작하지 않는다.

- 맥 미니의 배포 디렉터리에서 앱 첫 화면, PostgreSQL 응답, 게이트웨이 실행, 호스트와 Docker 볼륨의 여유 공간(각각 20 GiB 이상), 자동 재시작 구성과 유지관리 종료 상태를 검사한다.
- 현재 Mac의 `~/Library/Application Support/Yeomoa/monitor/`에서 비공개 HTTPS 첫 화면과 SSH로 가져온 맥 미니 점검 기록의 최신성(15분)을 확인한다. SSH 접속 실패 시 원격 세부 결과는 미확인으로 남긴다. 사이트 접속 실패에는 이 Mac의 네트워크 문제도 포함된다.
- 2회 연속 실패와 이후 첫 정상 응답에 macOS 알림을 보낸다. 기기가 꺼지거나 잠자기 중일 때, 로그인 전에는 해당 기기의 감시를 보장하지 않는다. 알림 설정과 집중 모드에 따라 배너가 보이지 않을 수 있다. 외부 전송은 없다.
- 각 실행 디렉터리의 소유자 전용 `watchdog.json`에 점검 시각과 결과, 현재 장애(`active`), 최근 전환 64건(`history`)을 기록한다. `pending`은 알림 명령 실패 후 재시도할 기록이다. 접속 설정은 로컬 `watchdog-config.json`에만 둔다. 서버에는 `role=server`와 실제 Compose 프로젝트명 `project`를 두고, 관찰용 Mac에는 `role=observer`, 같은 `project`, SSH 별칭 `host`와 HTTPS 루트 URL `site`를 둔다.
- `launchctl print gui/$(id -u)/dev.yeomoa.watchdog`로 작업을 확인하고 `launchctl kickstart gui/$(id -u)/dev.yeomoa.watchdog`로 즉시 재검사한다. 점검 기록이 갱신되지 않으면 사용자 로그인, 원격 SSH 호스트 키와 인증, Tailscale 연결, 작업 종료 코드를 확인한다. 비활성화는 `launchctl bootout gui/$(id -u)/dev.yeomoa.watchdog` 후 해당 사용자 LaunchAgents의 plist를 별도 위치로 옮긴다.

아래 4180 빌드와 실행 예시는 격리 시험용이다. `npm start`는 이전 SQLite 서버를 실행하므로 실제 서비스 재접속에 사용하지 않는다.

## 빌드와 실행

Docker/Compose와 백업용 Python 3을 사용한다. 호스트 JDK를 바꾸지 않는다. 저장소 전체를 build context로 보내지 않고 실제 소스·UI·아이콘만 선택한다.

```sh
git archive --format=tar HEAD Dockerfile backend/pom.xml backend/src/main public assets/brand/yeomoa-icon.png | docker build --platform linux/arm64 -t yeomoa-spring-candidate:local -
```

`umask 077`에서 `.local/spring-candidate/`를 만들고 새 무작위 DB 비밀을 `db-password`에 저장한다. 비밀과 다음 `compose.env`는 0600이며 Git 제외다. 파일 참조만 설정하고 비밀값을 명령 인자·로그에 넣지 않는다.

```dotenv
YEOMOA_PROJECT=yeomoa-spring-candidate
YEOMOA_IMAGE=yeomoa-spring-candidate:local
YEOMOA_PORT=4180
YEOMOA_PASSWORD_FILE=./.local/spring-candidate/db-password
```

```sh
docker compose --env-file .local/spring-candidate/compose.env up -d
curl --fail --silent --output /dev/null http://127.0.0.1:4180/api/session
docker compose --env-file .local/spring-candidate/compose.env stop -t 75 app
docker compose --env-file .local/spring-candidate/compose.env start app
```

PG는 host port 없이 내부 네트워크에만 연결한다. 앱의 별도 bridge는 루프백 게시용이며 PG는 참여하지 않는다. 원본과 PGDATA는 고유 프로젝트의 서로 다른 volume이고 PG18 경로는 `/var/lib/postgresql/18/docker`다. 앱은 uid10001, 읽기 전용 이미지와 제한된 `/tmp`를 사용한다. `down`은 데이터를 보존한다. 필요한 volume에 `down -v`를 사용하지 않으며 다른 프로젝트·기존 SQLite 경로를 재사용하지 않는다.

제한은 ADR 0006·Compose·application 설정을 따른다. PG/WAL·실제 파일·삭제 대기 파일·최소 15GiB 여유와 전체 백업 한 벌을 함께 계산한다. Docker VM의 실제 공간도 확인한다. 공간 부족은 507, 작업 admission 초과는 429다. 기존 백업을 자동 삭제해 공간을 확보하지 않는다.

## export와 import

먼저 합성 DB로 연습한다. exporter는 명시된 SQLite를 read-only/query-only read transaction으로 열고 WAL까지 일관되게 읽는다. `openDatabase()`·schema 변경·checkpoint·`immutable=1`을 사용하지 않는다. 새 비공개 출력만 허용한다. source가 바뀌거나 WAL/SHM을 읽기 전용으로 사용할 수 없으면 실패하므로 조율자가 준비한 일관된 snapshot을 사용한다. 실패한 export에는 완료 manifest를 만들지 않는다.

```sh
node scripts/export-legacy.mjs --source "$SYNTHETIC_SQLITE" --output "$NEW_PRIVATE_EXPORT"
docker compose --env-file "$IMPORT_ENV" run --rm --no-deps -e YEOMOA_IMPORT_MANIFEST=/import/manifest.json -v "$NEW_PRIVATE_EXPORT:/import:ro" app
```

import는 웹 listener 없는 CLI이며 새 PG/파일 namespace, 0600 설정과 read-only export를 요구한다. 원본 Node DB를 mount하지 않는다. 같은 manifest의 중단 후 재실행은 알려진 원본을 검증하고 전체 row·완료 원장을 한 DB 트랜잭션으로 저장한다. 완료된 동일 import는 row·문자열·receipt·파일 검증 no-op다. 다른 manifest·기존 row·변경된 원본·예상 밖 객체는 거절하며 reset/merge 옵션은 없다. 미완료 import 대상은 웹 시작을 거절한다. 기존 ID·credential·역할·개인 범위·초대·버전·정밀 문자열·원본과 tombstone을 보존하고 **SQLite 세션은 다시 로그인**한다.

## 함께 백업하고 새 대상으로 복구

일정 관리 V3를 Mac mini에 배포했다. 운영 앱을 멈추고 기존 V2 DB와 첨부 원본을 백업한 뒤 무결성을 검증했다. 배포 전 설정과 백업은 운영 폴더의 `release-itinerary-*/before`와 `release-itinerary-*/pre-itinerary`에 보관한다. 새 이미지에는 `ItineraryService`, V1/V2/V3와 현재 `public/`이 포함된다. 기존 마이그레이션을 수정하지 않고 V3가 여행별 버전과 일정 테이블을 추가한다. 합성 테스트에서는 항상 고유 Compose project·비밀·포트·볼륨을 만들고 사용자 4174 포트를 사용하지 않는다.

V3 백업 개수에는 `itinerary_versions`와 `itinerary_entries`(삭제 표식 포함)가 추가된다. 복구는 앱이 정지된 새 빈 DB/원본 볼륨에만 수행하고 원래 스키마의 모든 테이블 개수를 먼저 비교한다. V1/V2 백업에는 이 두 테이블이 없을 수 있으며 앱 시작의 Flyway가 기존 여행마다 버전 1과 빈 일정을 추가한다. V3 백업에서는 두 테이블의 실제 개수·수동 순서·날짜·멱등 응답을 복구 후 대조한다. 정기 archive 검사도 manifest에 있는 새 두 테이블의 TABLE DATA를 요구한다. 운영 백업 스크립트와 이미지 검증 설정을 함께 갱신하고 같은 날의 예약 작업을 재실행해 기존 성공 기록 재사용과 정상 종료를 확인했다.

일정 개발자의 격리 자체 검사는 Spring 81개(기존 73개와 일정 8개)와 Node 25개를 통과했다. PostgreSQL 18.7의 새 네트워크·무작위 비밀을 사용했고 기존 합성 파일/이관 fixture는 읽기 전용으로 재사용했다. 정상 commit 뒤 응답 유실, 같은 키 동시 재생, 오래된 이동/순서, 현재 권한·다른 여행 경계, 엄격한 날짜/zone/DST/소요 시간과 16KiB 안의 대량 순서를 확인했다. 새 V1/V2/V3 합성 백업의 빈 대상 복구·재시작·새 일정 작성과 정기 archive 검사도 별도로 수행했다. 390×844/1440×1000 실제 브라우저의 일정·충돌·재시도·삭제·예약 상세·기존 Node 호환성 관측은 합성 자료에 한한다. 별도 검토에서 IT01–IT07을 통과했다. 배포 후 기존 DB와 원본 볼륨 유지, 기존 여행·장소·예약·첨부 건수 보존, 로컬 및 Tailscale HTTPS의 JS와 일정 기능 활성화를 확인했다. 실기기 테스트, 운영 계정으로 일정 작성, 운영 DB 복원 및 부하 시험은 하지 않았다.

공동 장소 배포 때 앱을 멈추고 PostgreSQL과 첨부 원본을 함께 백업했다. 덤프와 원본을 검증한 뒤 기존 DB와 파일 볼륨을 유지하고 앱 이미지를 교체해 Flyway `V2__places.sql`을 적용했다. V1은 그대로 유지한다. 배포 전 설정과 백업은 실제 배포 폴더의 `release-places-*/before`, `release-places-*/pre-places`에 보관한다. 새 쓰기가 있으면 이전 백업으로 덮어쓰지 않는다.

배포 뒤 기존 여행·예약·첨부 등의 건수가 줄지 않았고, 재시작 정책과 정기 백업 스크립트·이미지 검증 설정을 확인했다. 같은 날짜에 예약 작업을 다시 실행해 성공 기록을 재사용했다. 두 접속 주소에서 배포한 JS와 익명 세션의 장소 기능 활성화를 확인했다. 장소 생성과 수정·삭제, V1 및 V2 백업 복구 검사는 격리 환경에서 수행했다.

새 백업 manifest의 `counts.places`는 활성·삭제 표식을 포함한 실제 전체 행 수다. 복구 시 덤프의 실제 개수와 일치해야 한다. 장소 테이블이 없는 V2 이전 백업은 기존 테이블 개수를 먼저 검증하고 새 앱 시작 때 Flyway가 빈 장소 테이블을 추가한다. 예전 manifest에 `places`가 없다는 이유로 이미 존재하는 장소 테이블의 검증을 생략하지 않는다. 정기 백업의 archive 검사도 `counts.places`가 있으면 places TABLE DATA를 요구한다.

스크립트는 명시한 프로젝트의 label·파일 소유 marker·0600 설정과 경로를 확인한다. symlink·기존 백업 덮어쓰기를 거절한다. 앱만 최대 75초 grace로 멈추고 PG는 유지한다. 다른 writer가 volume을 사용하지 않는지 확인한 뒤 PG dump·원본·개수/hash manifest를 만들고 `complete`를 마지막에 force한다. 원래 실행 중인 source 앱은 실패 때도 다시 시작한다.

```sh
sh scripts/backup.sh backup --project "$OWNED_PROJECT" --env-file "$CANDIDATE_ENV" --directory "$NEW_PRIVATE_BACKUP"
docker compose --env-file "$RESTORE_ENV" up -d db
docker compose --env-file "$RESTORE_ENV" create app
sh scripts/backup.sh restore --project "$RESTORE_PROJECT" --env-file "$RESTORE_ENV" --directory "$COMPLETE_PRIVATE_BACKUP"
```

복구 대상은 새 고유 프로젝트·빈 DB·빈 파일 volume이다. 임시 검증 앱에는 별도 루프백 시험 포트를 쓴다. 저장소 루트 밖에서 실행하면 `--compose "$COMPOSE_FILE"`도 명시한다. dump/hash/개수를 확인하고 원본을 배치·동기화한 뒤 앱을 시작한다. 초기화 권한은 이 새 volume 내부에만 사용한다. 이후 실제 HTTP login·전체/range byte·생성/업로드/삭제 재생·권한·tombstone과 재시작을 확인한다. 시작 감사가 실패하면 서비스하지 않는다. byte를 hash 값으로 ‘복구’하거나 degraded를 자동 해제하지 않는다.

합성 후보에서 실제로 이 절차를 실행했다. 1,000 계정·500 예약·첨부 20행(활성 원본 16개)을 함께 백업하고 새 빈 대상으로 복구해 개수·전체/range hash·로그인·재생·tombstone·재시작을 대조했다. 별도 원본 Node fixture는 4계정·3준비·1예약·첨부 5행·초대 3개·receipt 16개를 실제 exporter로 옮겼으며, JVM을 승격 도중 즉시 종료한 뒤 동일 manifest 재실행·전체 16개 HTTP 재생·4개 기존 비밀번호를 확인했다. 다른 manifest/외부 원본은 거절했다. 같은 길이 손상을 flush한 별도 복구 대상은 시작 감사에서 종료했고, 정확한 원본 복원 뒤 fenced 재시작에 성공했다.

## 실행 검증과 성능

Spring 검사는 전용 `yeomoa_test` PG와 명시된 합성 fixture를 요구한다. JDBC URL/namespace를 확인하고 사용자 DB에는 연결하지 않는다. 고정 Maven/JDK 컨테이너를 시험 PG 네트워크에 연결해 `mvn -B -ntp verify`를 실행한다. fixture producer·벡터·실행 산출물과 세션 manifest는 비공개로 전달한다. 테스트 다운로드 egress는 폐기용 빌드 컨테이너에만 붙인다.

장소 개발본의 자체 검사에서는 새 무작위 비밀·고유 네트워크의 PG 18.7과 JDK25/Maven으로 73개 검사(기존 66개와 장소 7개)를 통과했다. 신규 검사는 경계·권한·현재 접근 재검사·동시 생성/CAS·receipt 충돌·정상 commit 응답 유실·삭제 재생·V1→V2 보존을 포함한다. `node --check public/app.js`와 기존 Node 회귀 25개도 별도로 확인한다. 이 테스트 수는 독립 검토나 새 부하 시험 완료를 뜻하지 않는다.

합성 장소 3행(활성 2, 삭제 1)을 현재 백업 스크립트로 새 디렉터리에 저장하고 새 빈 대상에 복구해 개수·동일 생성 키 재생·실제 앱 재시작을 확인했다. 작업 전 V1 소스 이미지와 이전 백업 스크립트로 별도 생성한 합성 백업도 새 V2 앱에 복구해 기존 여행/준비 보존, 빈 장소 테이블과 새 장소 생성을 확인했다. 390×844와 1440×1000 개발자 브라우저 확인은 합성 데이터에 한하며 실기기·운영 gateway·Mac mini·운영 백업에는 접근하지 않았다.

`AttachmentOwnershipTest`는 PostgreSQL 없이 작은 실제 파일과 시험용 트랜잭션 경계로 실행한다(`mvn -Dtest=AttachmentOwnershipTest test`). 파일 열기 뒤 callback 실패·작업 완료 시 기한 만료·commit 직전 기한 만료·commit 실패에서 channel이 닫히는지, 성공한 경우에는 열린 channel을 호출자에게 전달하는지 확인한다. 이 보완의 자체 검사와 별도 독립 검토를 구분하며, 이전 57개 검사·배포 이미지의 증거를 보완된 소스의 실행 결과로 바꾸지 않는다.

파일 취득 단계는 별도 JVM과 1바이트 파일로 검사해 Spring/HTTP 연결 정리가 descriptor 수에 섞이지 않게 한다. 초기 건강 검사 뒤 degraded 전환, 크기 불일치, 최종 건강 검사 Error에서 반환하지 못한 descriptor가 남지 않는지와 성공·호출자 close 제어를 확인한다. 이전 소유권 5개와 합쳐 9개 검사다. 수정 전 두 예외 경로에서 descriptor +1을 감지했고, 취득 보완 후 9개를 통과했다.

취득 보완 소스는 새 격리 PostgreSQL에서 기존 HTTP 19개·저장소/복구 38개·소유권 9개, 총 **66개 검사**와 패키징을 통과했다. 최종 독립 재검토에서 1바이트 파일을 이용한 추가 7개 검사와 실행 패키지를 확인하고 MG01–MG08, CF01–CF02를 통과했다.

앞선 트랜잭션 소유권 보완 시점에는 로컬의 새 격리 PostgreSQL에서 기존 57개와 소유권 5개를 합친 **62개 검사** 및 패키징을 통과했다. 수정 전 소유권 검사는 작업 완료·commit 직전·commit 실패의 세 경로에서 누락을 잡았다. 시험 DB와 네트워크는 검사 후 제거했다.

개발자 자체 검사는 로컬과 실제 Mac mini의 **52개 real-PG 검사**다. 계정·회전·CSRF/Origin·정밀 문자열·현재 권한·CAS·raw fingerprint·재생·실제 Node export/import와 네 형식 byte를 다룬다. GET/HEAD 열기 전후 DELETE·멤버 제거·nonkey 역할 변경·세션 삭제/실제 logout·rotation, PG blocking PID와 held hash의 연결 반환, 동일 길이 손상·작은 range·재생·HEAD degraded, permit·hash 예산·EOF·I/O·원본 이름 충돌·시작 감사를 검사한다. 실제 PG commit 뒤 응답 확인을 잃는 시험 전용 transaction 경계 장애도 주입해 저장된 receipt/원본의 동일 key 재생과 중복 방지를 확인한다. 이는 네트워크 패킷 손실 실험과 구분한다. 실제 20MB/chunked 초과·PNG decoded bound·수신 중 권한 변경도 포함한다. 별도 불완전 HTTP 요청은 약 60초 뒤 JSON `UPLOAD_TIMEOUT` 408과 미저장을 확인했다.

actor 600·익명 600·세션 60·인증 20과 인증 worker 4개는 실제 HTTP 경계 검사다. coarse IP 120,000은 시험 전용 counter를 119,999까지 준비한 뒤 실제 다른 loopback peer와 위조 전달 헤더의 마지막 HTTP 요청으로 확인했다. 120,000개의 HTTP 트래픽을 발생시켰다고 계산하지 않는다.

최종 보완 소스는 PNG decoded-byte 계산의 선행 상한 검사·행/pass 완료와 JSON 비차단 절대 기한을 포함한다. 로컬 및 별도 Mac mini 합성 후보에서 real-PG 검사 **57개**를 통과했다. 정상·빈/손상 JSON·chunked 크기 초과·연결 중단·입력 뒤 현재 역할·admission 1회·commit 직전 rollback·작은 PNG 경계/정상 제어를 확인했다. 새 후보의 실제 기본 70초는 작은 입력이 계속되는 단일 요청에서 약 **70.17초** 뒤 `REQUEST_TIMEOUT` 408로 종료됐고, 이후 남은 본문 전송 시도에도 여행/receipt가 생기지 않았다. Servlet timeout은 요청 스레드의 blocking read를 취소하는 용도로 사용하지 않는다. 입력 대기는 비차단 callback이며 완료/오류/중단 시 container cycle을 정리한다. DB·파일·소켓의 모든 OS 작업에 엄격한 실시간 취소를 보장하는 것은 아니며, commit 진행 뒤 결과가 불명확하면 동일 key로 조회/재시도한다. 기존 52개·이관/복구·파일 부하 수치는 앞선 소스의 보존된 증거다.

명시적 opt-in `ApiIntegrationTest.Load`는 100여행/1,000멤버, 여행별 공동 준비20·개인 준비10·예약5와 실제 세션을 준비한다. timing 전에 현재 버전을 조회한다. 25% 목록(1회), 35% 홈(3회), 20% 예약 목록(4회), 15% 상세(5회), 5% 독립 task 편집(4회), 평균 3.05 호출이다. viewer 편집 slot과 paired editor의 목록 slot을 교환해 비율과 권한을 지킨다. 60초 ramp·120초 steady·완료 뒤 think 10초다. 고정 복사한 jar/class로 MacBook Java 컨테이너가 strict SSH 루프백 전달을 통해 Mac mini를 호출했다. 임시 JDK 도구는 candidate PID/network 안의 local JMX로 풀/JVM을 측정하며 host JMX를 게시하지 않는다.

최종 측정은 **304.42 RPS, 전체 P50 11.84ms / P95 21.73ms / P99 29.99ms**, steady 36,530회 중 timeout 9회(약 **0.0246%**)였다. timeout과 모든 429/401/403/409/5xx는 예상 밖 오류에 포함하며 원래 P95 ≤ 1초·오류 < 1%를 유지했다. 앞선 불완전 실행도 보관하고 최종 성공 실행과 구분한다. 별도 파일 시나리오는 20MB×2 업로드 약 24.3MB/s, 8 전체/range 다운로드 140MB 약 49.9MB/s, byte 불일치/예상 밖 오류 0이었다. 의도된 세 번째 수신·아홉 번째 콘텐츠 요청은 429였다. 다운로드에는 연결 해제를 관측하기 위한 4초 hold를 따로 기록했다.

위 수치는 보완 전 후보의 이력이다. 비차단 입력 보완 뒤 새 고유 Mac mini 후보(별도 루프백 4182)에서 같은 1,000세션·60초 ramp·120초 steady 탐색 시나리오를 재실행했다. 결과는 **302.07 RPS, P50 75.54ms / P95 106.09ms / P99 251.33ms**, steady 36,248회 중 HTTP 200이 36,244회, timeout 4회(약 **0.0110%**)였다. 모든 timeout을 오류와 latency 표본에 포함해 원래 기준을 통과했다. 이 실행 중에는 소수의 별도 정상 UI 확인 요청도 같은 후보에 있었으며, 다른 서버/앱과 보완 전 후보는 계속 실행 중이었다. 이관·전체 백업/복구·별도 파일 부하는 변경 영향이 없는 기존 증거를 보존하며 수정 소스에서 새로 실행한 것처럼 계산하지 않는다. 새 후보의 390×844 첨부 화면, 1440×1000 실제 PDF painting, 가입·여행/예약 저장·PNG/PDF 업로드·다운로드 시작·삭제 확인도 별도 관측했다.

약 6초 간격 container 관측 최대는 앱 CPU 44.66%/209.3MiB, PG 25.72%/122.6MiB, generator 53.47%/146MiB였다(CPU 100%는 한 core). JVM heap 최대 약 49.6MiB, GC 누계 증분 1,405ms/약197초, 기록된 최대 pause 8.392ms였다. Hikari는 최대 16개 연결과 순간 대기 24개를 관측했고, PG 표본에서 idle-in-transaction·blocked는 0이었다. SSH 전달 프로세스 최대 5.2%/5,136KiB, 저부하 30회 경로 baseline P95 13.33ms를 함께 기록했다. 이 baseline에는 앱과 네트워크가 함께 들어가므로 순수 전달 비용으로 빼지 않는다. 대상 host 여유 공간은 최종 확인 약 82GiB였고, 전체 VM/다른 앱의 장기 용량 보장은 아니다.

이 수치는 해당 합성 데이터·장비·경로·예열·자원 제한에서의 관측이다. 공개 인터넷·가용성·전체 데이터 크기·모든 브라우저·off-machine/암호화 백업 성공을 의미하지 않는다. PDF의 실제 painting과 390×844/1440×1000 화면, 업로드/불확실 재시도/충돌/삭제/세션 만료 관측은 자동 검사와 구분한다. 기존 Node 25개와 독립 예약 검사의 이력, 설계 검토, 새 개발자 검증, 최종 독립 기능 검토를 서로 대체하지 않는다.

## cutover와 롤백

실제 전환 시 Node 서버를 정상 종료하고 최신 SQLite 사본의 무결성과 외래 키를 확인했다. 새 프로젝트에서 웹 서버를 시작하기 전에 동일 이관본을 두 번 처리해 저장 내용과 원본 파일을 대조했다. 기존 세션은 이관하지 않았다. 최초 통합 백업을 검증한 뒤 Spring을 시작하고 실제 화면을 열었다. 새 쓰기가 생긴 뒤에는 데이터를 대조하고 별도로 복구한다. 과거 SQLite로 자동 복귀하지 않는다.
## 비공개 Google 지도 V4 · 2026-12-15

[Google Maps 활성화 조건과 제한](api/google-maps.md)을 따른다. 기존 빌드/Compose 예제는 모든 지도 환경값을 생략해도 동작하며 V4와 maps.js를 포함한다. 운영 서버는 원래의 비공개 접근 조건을 유지하고 게이트웨이의 정적 허용 목록에 maps.js만 추가했다. pg_dump 기반 기존 백업은 선택 Place ID 열을 포함하고 V1/V2/V3 복원 후 V4까지 전진한다. API·첨부 응답의 보안 헤더는 지도 활성화와 무관하게 기존 정책을 유지한다.


독립 검토에서 SDK 모듈 경계와 실패 처리 문제를 발견했다. 수정본 289ca438은 독립 재검토 GM01–GM06을 통과했다. Node 35개와 수정 후 격리 Spring/PostgreSQL 설정 검사를 실행했다. 기존 Spring 84개는 수정 전 동일 백엔드 결과다. 운영 앱을 정지하고 release-maps-289ca438/pre-maps에 V3 덤프와 첨부 원본을 백업했다. 원본과 덤프 해시, pg_restore 목록을 확인한 후 기존 DB와 볼륨에 V4를 적용했다. 앱과 DB의 재시작 설정, 백업 작업의 파일 해시와 이미지 식별자도 확인했다. 변경 전 설정은 같은 배포 폴더의 before에 있다. 복원은 기존 운영 볼륨을 덮어쓰지 않고 빈 대상에서 먼저 검증한다.

두 접속 경로에서 앱 및 지도 파일이 배포본과 일치하며 게이트웨이의 API 경로 치환을 확인했다. 비로그인 지도 설정 요청에는 401을 반환한다. 키는 비공개 운영 환경에만 설정하고 Compose 구성 출력이나 컨테이너 환경을 공유하지 않는다. 두 공개 문서는 앱과 분리된 정적 사이트에서 제공한다.

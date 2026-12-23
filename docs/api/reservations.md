# 예약과 첨부자료 API

## 예약 취소 기한

로컬 Spring의 V13 마이그레이션은 기존 예약에 비어 있는 취소 기한을 추가한다. 예약 작성·수정 화면의 **취소 기한**에서 예약처의 기준을 직접 입력한다. 날짜를 조회하거나 예약을 취소하기 위해 외부 서비스에 연결하지 않는다.

- `cancelByLocal`은 현지 날짜와 시각(YYYY-MM-DDTHH:mm), `cancelByZone`은 IANA 시간대다. 두 필드를 함께 입력하며 한쪽만 입력한 경우, 존재하지 않는 시각 또는 중복되는 현지 시각은 400이다. 예약 시작·종료 시각과 별개다.
- 수정 시 두 필드를 모두 생략하면 기존 값을 유지한다. 두 값에 모두 null 또는 빈 문자열을 보내면 기한을 삭제한다. 예약의 권한·버전·멱등 키 검사를 그대로 적용한다. 수정 이력에는 기존 시간 변경 분류를 사용한다.
- `GET /api/trips/{tripId}` 응답의 `reminders.cancelDeadlines`는 `checkedAt` 이후 72시간 이내의 가장 가까운 기한을 최대 5개 담는다. 형식은 [일정 리마인더](itinerary.md#일정-리마인더)의 예약 항목과 같고 `edge`는 `cancel`이다. 취소된 예약과 지난 기한은 제외한다. 예약 상세에는 저장한 원래 현지 시각과 시간대가 남는다.
- [마감 알림 설정](first-slice.md#준비-마감-알림)에 따라 24시간 전, 72시간 전부터 보여 주거나 끈다. 예약을 누르면 해당 예약 상세로 이동한다. 예약 상태와 결제 상태는 바뀌지 않는다. 이전 서버에서는 추가 입력과 알림을 숨긴다.

## 이전 Node 구현

2026-12-14 · Node.js 26.13 이상 · HTTP 루프백 로컬 구현. [첫 기능 API](first-slice.md)의 세션·동일 출처·CSRF·오류·멱등 키 규칙을 재사용한다. 실제 예약 서비스·결제·OCR·메일 추출·지도·일정 자동화·오프라인 저장은 연결하지 않는다.

## 예약

기본 경로 `R = /api/trips/:tripId/reservations`.

| 메서드·경로 | 동작·응답 |
| --- | --- |
| `GET R` | `{reservations:[...]}` · 목록과 각각의 활성 `fileCount` |
| `POST R` | 201 `{reservation:{...}}` · 생성 |
| `GET R/:reservationId` | `{reservation:{...}}` · 상세 |
| `PUT R/:reservationId` | `{reservation:{...}}` · 전체 입력 교체, 필수 `version`의 원자적 비교·증가 |

필수 입력은 `title`(공백 제외 1~100자)과 `type`(`flight/stay/transport/tour/other`)이다. `bookingStatus`는 `pending/confirmed/cancelled`(기본 pending), `paymentStatus`는 `unpaid/paid/on-arrival/refunded`(기본 unpaid)다. 두 상태와 준비 항목 상태는 서로 독립적이며 업로드로 바뀌지 않는다.

선택 입력: `provider`, `confirmationNumber`(각 100자), `startLocal/startZone`, `endLocal/endZone`, `amount/currency`. 빈 문자열·null·생략은 선택 값 없음이다. 노트·메모·담당 필드는 받지 않는다. 알 수 없는 필드도 400이다.

- 현지 시각은 실제 달력 날짜와 `YYYY-MM-DDTHH:mm`의 00:00~23:59를 검증한다. 각 시각과 해당 IANA 타임존은 함께 입력하며 `Intl.DateTimeFormat`이 아는 타임존인지 검사한다. 문자열을 보존하고 출발·도착 현지 문자열을 서로 비교하지 않는다. DST의 중복·존재하지 않는 시각을 UTC 순간으로 해석하는 기능은 없다.
- 금액은 음수가 아닌 십진수 **문자열**, 최대 60자다. `0` 또는 0이 아닌 정수부와 선택 소수부만 허용한다. 지수·부호·숫자 JSON·선행 0은 거부한다. `currency`는 대문자 영문 3자이며 함께 입력한다. `9007199254740993.000000000000001`도 그대로 저장한다. 환산·부동소수점 변환은 하지 않는다.
- 편집 충돌은 409 `VERSION_CONFLICT`다. 입력을 유지하고 최신 값을 조회한 뒤 사용자가 명시적으로 최신 버전을 채택해야 다시 저장할 수 있다.

## 첨부자료

기본 경로 `A = R/:reservationId/attachments`.

| 메서드·경로 | 동작·응답 |
| --- | --- |
| `GET A` | `{attachments:[...]}` · 활성 메타데이터 |
| `POST A` | 단일 파일 원본 바이너리, 201 `{attachment:{...}}` |
| `GET A/:attachmentId` | `{attachment:{...}}` · 메타데이터 |
| `GET/HEAD A/:attachmentId/content` | 인증된 미리보기 원본·헤더 |
| `GET/HEAD A/:attachmentId/content?download=1` | 인증된 다운로드 |
| `DELETE A/:attachmentId` | JSON `{version:1}` · 200 `{deleted:true}` |

메타데이터는 `id,reservationId,name,mime,size,version,createdAt`이며 `createdAt`은 epoch 밀리초, `size`는 바이트다. 목록에는 **현재 요청자 자신의 업로드에만** `intentKey`가 추가된다(다른 사람 파일은 null). 페이지 재진입·새로고침 후 미확인 전송을 저장된 자료와 대조하는 용도다. 파일 바이트와 서버 파일 경로는 JSON에 담지 않는다.

업로드는 `Content-Type: image/jpeg|image/png|image/webp|application/pdf`, `X-File-Name: encodeURIComponent(원래이름)`, 기존 `X-CSRF-Token`, `Idempotency-Key`가 필요하다. multipart가 아니다. 인증·동일 출처·CSRF·현재 여행 쓰기 권한을 확인한 뒤 별도 바이너리 수신기로 보낸다. 일반 JSON 본문 제한 **16,384바이트**는 유지한다.

- 파일당 최대 **20MB(20,000,000바이트)**, 예약당 활성 **10개**, 서버당 수신 중인 업로드 **2개**다. 브라우저는 여러 파일을 검증하고 하나씩 전송한다. 혼합 선택 시 잘못된 파일만 거절한다.
- 파일명은 1~180자, 제어 문자·슬래시·역슬래시를 거부한다. 경로나 저장 이름으로 사용하지 않는다. 확장자와 MIME이 일치해야 한다. HEIC/HEIF 변환·SVG·HTML·실행 파일은 지원하지 않는다.
- 서버는 PNG 청크 길이·CRC·헤더·종료·zlib 데이터와 행 길이/필터, JPEG 프레임·세그먼트·스캔·종료, WebP RIFF/이미지 청크·기본 프레임, PDF 헤더·객체·카탈로그/객체 스트림·xref 위치·EOF를 검사한다. 빈 파일·손상·잘린 기본 구조·유형 위장을 거절한다. PNG 압축 해제 검사도 최대 **80,000,000바이트**로 제한한다. 완전한 디코더·PDF 해석기·악성코드 검사·콘텐츠 무해화가 아니다. 일부 변형은 거절되거나 브라우저에서 열리지 않을 수 있다.
- Content-Length뿐 아니라 실제 수신 누계로 제한한다. chunked 전송도 누계 제한을 적용한다. 중단·불완전 본문·60초 수신 시간 초과에는 완료 행을 만들지 않는다. 요청 전체 서버 제한은 70초다. 너무 큰 선언은 본문을 쌓기 전에 거절하며 연결을 종료한다.
- 모든 바이트를 받은 뒤 검증하고, 현재 권한을 다시 확인해 BLOB·메타데이터·작은 JSON 멱등 응답을 같은 SQLite 트랜잭션에서 저장한다. 활성 개수 검사도 그 트랜잭션 안에서 한다. public/ 파일이나 임시 업로드 디렉터리를 만들지 않는다.

## 권한·재시도·삭제

모든 목록·상세·개수·메타데이터·원본·HEAD·범위 요청·다운로드·삭제는 **현재** 여행 멤버십을 확인한다. 열람자는 읽기, 관리자·편집자만 생성·편집·업로드·삭제한다. 비참여자·다른 여행/예약의 추측 ID는 404, 열람자의 변경은 403이다. 작성자·담당 정보로 접근권을 부여하지 않는다. 공개 링크는 없다.

기존 actor별 키 저장소를 재사용한다. 요청 메서드·경로·이름·MIME·크기·바이너리 SHA-256으로 지문을 만든다. 같은 사용자/키/경로/내용/이름의 재전송은 한 파일만 만들며 `Idempotency-Replayed: true`를 준다. 같은 키의 다른 내용·이름·경로는 409 `IDEMPOTENCY_CONFLICT`다. 캐시 응답보다 현재 권한·부모와 파일 존재를 먼저 확인한다. 로그에 파일·이름·예약번호·본문·쿠키·토큰을 남기지 않는다.

XHR의 실제 upload 진행률 → 서버 저장 처리 중 → 응답 확인 완료를 구분한다. 전송 100%는 저장 완료가 아니다. 전송 취소·타임아웃·네트워크 단절은 저장 결과 미확인일 수 있다. 같은 키를 유지하고 재시도하거나 목록과 대조한다. 탭의 sessionStorage에는 재시도 키·파일명/형식/크기/수정 시각만 임시 보관하며 바이트는 저장하지 않는다. 새로고침 후 같은 파일을 다시 선택해야 미완료 전송을 재시도할 수 있다. 여행/사용자가 바뀌면 이전 콜백은 화면을 갱신하지 않는다. 세션 만료 시 전송과 보호 화면을 닫고 다시 로그인하도록 안내한다.

삭제는 화면에서 명시적으로 확인하고 첨부 `version`을 비교한다. 일치해야 BLOB·이름·MIME·크기를 NULL로 지우고 버전을 증가시킨다. 활성 목록·개수·원본에서 즉시 사라진다. ID·부모 ID·버전·삭제 표시·생성 시각과 멱등 지문/작은 응답만 남긴다. 기존 업로드 응답의 파일명 등도 제거한다. 성공 삭제의 같은 키 재시도는 200, 삭제된 파일의 업로드 키 재생은 410 `FILE_DELETED`이며 원본을 부활시키지 않는다. SQLite의 과거 페이지·백업을 물리적으로 완전 삭제한다는 뜻은 아니다.

## 파일 응답

검증한 MIME, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `Accept-Ranges: bytes`를 적용한다. Content-Disposition은 안전한 ASCII 대체 이름과 UTF-8 `filename*`를 함께 보낸다. 다운로드는 attachment, 미리보기는 inline이다.

인증과 범위 확인 뒤 단일 `bytes=start-end`, `start-`, `-suffix`를 지원한다. 유효 범위는 206과 정확한 `Content-Range`/길이/바이트, 잘못된·다중·만족할 수 없는 범위는 416과 `Content-Range: bytes */전체크기`, 빈 본문이다. HEAD는 같은 헤더만 보내고 BLOB을 조회하지 않는다.

앱·인증 페이지의 X-Frame-Options DENY와 `frame-ancestors 'none'`는 유지한다. **inline PDF 내용 응답만** SAMEORIGIN, `default-src 'none'; frame-ancestors 'self'; sandbox allow-same-origin`으로 같은 앱의 iframe에서 허용한다. 앱은 script-src self를 유지하며 PDF에 스크립트 실행 권한을 추가하지 않는다. 이미지/PDF는 브라우저 기능으로 표시하고 다운로드 대안을 항상 제공한다. iframe load나 HTTP 200만으로 PDF가 실제 그려졌다고 판정하지 않는다.

## 보존·검증 경계

스키마 v2는 기존 계정·세션·여행·준비·초대·멱등 데이터를 유지하며 예약/첨부 관계를 추가한다. SQLite BLOB으로 원본도 사용자 DB에 포함된다. 서버를 종료한 상태로 DB와 필요한 SQLite 부속 파일을 일관되게 백업해야 한다. DB 용량은 파일 수·크기에 따라 커진다. 자료가 담긴 DB·백업은 개인 자료로 다루며 공유/커밋하지 않는다. 운영 저장소·TLS·계정 복구·전체 여행 용량 한도·앱 관리 오프라인/PWA는 이번 구현이 아니다.

새 자동 검사는 `tests/reservations.test.mjs`와 `tests/attachments.test.mjs`다. 가상 생성 PNG/JPEG/WebP/PDF, 임시 DB·임시 포트·별도 Node 프로세스로 원본 일치·재시작·경계 입력·권한·재생·CAS·중단·수신/개수 경쟁·범위/헤더·기존 스키마 업그레이드를 검사한다. 기존 15개 첫 기능 검사와 합쳐 25개다. 첫 기능의 별도 개발자/검증자 근거 22건은 새 예약 검증의 증거로 계산하지 않는다. 실제 화면/PDF 표시·다운로드·취소·삭제 관측과 독립 검토는 별도 보고로 확정한다.

## V7 변경 이력 · 로컬 개발

Spring V7은 공동 예약 생성과 의미 있는 수정에 [여행 변경 이력](history.md)을 같은 transaction에서 기록한다. 취소·결제·시각 그룹을 구별하고 예약번호·금액·과거 제목 값은 이력에 복사하지 않는다. 기존 예약 API 응답과 멱등/CAS 계약을 유지한다. 운영 V6와 화면 연결 후속은 별도다.

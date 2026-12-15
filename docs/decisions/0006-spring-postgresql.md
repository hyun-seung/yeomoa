# ADR 0006 · Spring/PostgreSQL 전환

2026-12-14. Java 25 / Spring Boot 4.2.0 / PostgreSQL 18.7의 비공개 환경으로 전환했다. 기존 `public/`을 Maven 리소스로 직접 포함하며 PostgreSQL이 유일한 런타임 DB다. 기존 Node 기본 실행·사용자 DB·소스·테스트·시안은 보존한다. 최종 독립 재검토 통과 후 새 데이터베이스로 이관했다.

JDBC와 명시적 SQL, Flyway, scrypt용 Spring Security Crypto/Bouncy Castle을 사용한다. JPA·브로커·캐시 서버·별도 작업 서버는 없다. Maven/JDK·JRE·PG 이미지의 tag와 다중 아키텍처 digest, 라이브러리 버전을 고정했다. 호스트 JDK를 바꾸지 않고 arm64 컨테이너에서 빌드한다.

짧은 READ COMMITTED 트랜잭션, actor/key 직렬화, 현재 멤버십 SHARE와 safe-integer CAS로 변경과 성공 응답을 함께 저장한다. 개인 준비는 작성자만 볼 수 있다. 원래 parsed JSON의 null·생략·UTF-16 정렬·중복 key·문자열/숫자 표현으로 fingerprint를 계산하고, 가져온 fingerprint/응답은 바꾸지 않는다. 계정 ID와 기존 scrypt의 **32 hex 문자를 UTF-8 salt로 사용한** 비밀번호를 유지한다. 가져온 SQLite 세션은 다시 로그인해야 한다. 날짜·현지 시각·타임존·금액은 문자열을 보존한다.

원본은 비공개 디스크, 메타데이터·할당량·응답은 PG에 둔다. 두 저장소의 원자적 commit을 주장하지 않는다. 제한된 staging 수신·구조 검증·force 뒤, 짧은 DB 트랜잭션에서 원본을 원자적으로 승격하고 디렉터리를 force한다. 단일 namespace 소유권과 직렬화한 이름 할당으로 기존 원본 교체를 막는다. [Java 25 Files](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/nio/file/Files.html)의 ATOMIC_MOVE만으로 대상 교체 금지를 추정하지 않는다. 불확실한 commit 뒤 원본을 임의로 지우지 않는다. 삭제는 tombstone·업로드 응답 정리·garbage 원장을 commit한 뒤 물리 삭제한다. fenced 시작 감사에서 ready 원본 전체를 확인한다.

콘텐츠/HEAD는 세션 SHARE → 정렬된 멤버십 SHARE → 첨부 SHARE를 **regular/nofollow descriptor 열기와 크기·만료 확인까지** 유지한다. DB 연결 반환 뒤 GET·유효 range·ready 업로드 재생은 열린 descriptor 전체를 hash하고 같은 channel을 사용한다. 재생은 성공 직전 권한·receipt·ready tuple도 재확인한다. 먼저 열린 descriptor는 이후 삭제/권한 회수 뒤에도 마칠 수 있고, 먼저 commit한 변경은 새 열기를 거절한다. SHARE와 역할 UPDATE/DELETE의 충돌은 [PostgreSQL 18 행 잠금](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)에 따른다.

파일 열기 callback이 끝난 뒤에도 트랜잭션 완료 검사·commit이 실패할 수 있다. `lockedOpen`은 트랜잭션 전체가 성공해서 반환될 때까지 열린 channel의 소유권을 유지하고, 실패하면 닫은 뒤 원래 예외를 전달한다. 성공한 뒤에는 콘텐츠/재생 호출자의 try-with-resources가 같은 channel을 닫는다. 따라서 DB 연결 반환 뒤 hash하는 순서와 열기 전 권한 잠금은 유지한다.

`FileStorage.open` 자체도 크기·최종 건강 상태 검사를 마칠 때까지 channel을 소유한다. 초기 검사 뒤 다른 요청이 degraded를 설정해 최종 검사가 실패하더라도, 호출자에게 반환하지 못한 channel은 finally에서 닫는다. I/O 오류의 503/degraded 처리와 runtime/Error 전달, 성공 시 열린 channel 전달을 유지한다.

HEAD는 payload/hash 없는 메타데이터·속성 관측이다. 발견된 크기/I/O/hash 오류는 degraded로 유지하며 복구와 fenced 재시작 감사가 필요하다. 일반 파일 API는 임의의 외부 쓰기에 대한 원자적 snapshot과 OS I/O의 엄격한 실시간 취소를 보장하지 않는다. hash 이후 외부에서 같은 길이로 변경한 바이트까지 항상 감지한다고 주장하지 않는다.

파일 20,000,000바이트·예약당 10개·수신 2개를 유지한다. 콘텐츠/HEAD/재생은 8개 비대기 permit, 64KiB 버퍼, 협력적 hash 예산 5초다. JSON 16,384바이트, 비밀번호 작업 4개, DB 풀 16개다. 인증 actor 600/분과 실제 socket IP 120,000/분을 함께 제한한다. 익명 600/분·새 세션 60/분·인증 20/15분은 유지하며 전달 헤더를 신뢰하지 않는다.

PNG는 각 행의 stride와 pass 행 수를 남은 80,000,000 decoded-byte 예산으로 먼저 제한한 뒤 곱셈·합산하며, 선언된 모든 행/pass의 완료를 요구한다. JSON은 사전 권한 검사 뒤 Servlet 비차단 입력으로 최대 16KiB를 수집한다. 최초 dispatch의 단조 시계 70초 기한은 작은 입력이 계속 와도 연장되지 않는다. 만료·오류·중단 시 입력 cycle을 완료하고, 정상 입력의 async redispatch는 admission/counter를 중복 적용하지 않는다. 현재 세션·역할 재검사와 트랜잭션 시작/변경/commit 직전·응답 전 기한 검사를 유지한다. commit이 시작된 뒤의 취소나 이미 전달한 응답의 회수는 보장하지 않으며, 불확실한 결과는 같은 멱등 key로 확인한다.

기본 후보는 앱 3GiB/3 CPU, PG 2GiB/2 CPU, 원본 논리 한도 20GiB, 실제 여유 공간 15GiB다. 앱은 127.0.0.1:4180만 게시하고 DB는 내부 네트워크에 둔다. 비밀은 0600 파일로 실행 시 주입한다. 최종 이미지에는 Node·Maven·테스트 fixture·사용자 DB가 없다. 실제 검증·명령·복구와 운영 한계는 [운영 문서](../operations.md)를 따른다.

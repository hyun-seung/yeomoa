package dev.yeomoa;

import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;

final class TaskTemplates {
    private record Item(String name, int daysBefore) {}
    private record Template(String id, String title, List<Item> items) {}
    private static final Item STAY = new Item("숙소 예약하기", 14);
    private static final Item CHARGER = new Item("충전기 챙기기", 1);
    private static final Item MEDICINE = new Item("상비약 챙기기", 1);
    private static final Item WEATHER = new Item("날씨에 맞춰 옷 준비하기", 2);

    private static final List<Template> CATALOG = List.of(
        new Template("domestic", "국내여행", List.of(
            new Item("교통편 예매하기", 14), STAY, new Item("맛집·체험 예약하기", 7),
            new Item("주차·대중교통 확인하기", 3), WEATHER, new Item("신분증 챙기기", 1),
            CHARGER, MEDICINE, new Item("집 나서기 전 전원·창문 확인하기", 0))),
        new Template("abroad", "해외여행", List.of(
            new Item("여권 유효기간 확인하기", 45), new Item("비자·입국 요건 확인하기", 45),
            new Item("항공권 예매하기", 30), STAY, new Item("여행자 보험 가입하기", 7),
            new Item("환전·해외 결제 카드 준비하기", 5), new Item("로밍·eSIM 준비하기", 3),
            WEATHER, new Item("멀티 어댑터 챙기기", 1), CHARGER, MEDICINE, new Item("여권 챙기기", 0))),
        new Template("business", "출장", List.of(
            new Item("출장 승인 받기", 14), new Item("교통편 예매하기", 14), STAY,
            new Item("미팅 장소·시간 확인하기", 3), new Item("발표 자료 준비하기", 2),
            new Item("경비 증빙 방법 확인하기", 2), new Item("노트북·연결 케이블 챙기기", 1),
            CHARGER, new Item("명함·사원증 챙기기", 1)))
    );

    static final List<Map<String,Object>> PREVIEWS = CATALOG.stream().map(template ->
        Input.map("id", template.id(), "title", template.title(), "items", template.items().stream()
            .map(item -> Input.map("name", item.name(), "daysBefore", item.daysBefore())).toList())).toList();

    private static DomainFailure invalidSelection() {
        return new DomainFailure(400, "INVALID_TEMPLATE", "템플릿에서 추가할 항목을 다시 선택해 주세요.");
    }

    static MutationService.Reply apply(JdbcTemplate db, String trip, String actor, Object raw) {
        var body = Input.object(raw, List.of("template", "names", "scope", "startDate"));
        var template = CATALOG.stream().filter(t -> t.id().equals(body.get("template")))
            .findFirst().orElseThrow(TaskTemplates::invalidSelection);
        if (!(body.get("names") instanceof List<?> names) || names.isEmpty() || names.size() > template.items().size())
            throw invalidSelection();
        var selected = template.items().stream().filter(item -> names.contains(item.name())).toList();
        if (selected.size() != names.size()) throw invalidSelection();
        String scope = Input.choice(body.get("scope"), List.of("shared", "private"), "INVALID_SCOPE", "공유 범위를 선택해 주세요.");
        String start = Input.date(body.get("startDate"));

        // Serialize template applications before taking a fresh snapshot of matching tasks.
        var current = Sql.one(db, "SELECT start_date FROM trips WHERE id=? FOR NO KEY UPDATE", trip);
        if (current == null) throw DomainFailure.notFound();
        if (start != null && !start.equals(current.get("start_date")))
            throw new DomainFailure(409, "DEPARTURE_CHANGED", "출발일이 바뀌었어요. 새 날짜를 확인한 뒤 다시 선택해 주세요.");
        var existing = db.queryForList("""
            SELECT name FROM tasks WHERE trip_id=? AND NOT deleted AND scope=?
            AND (scope='shared' OR creator_id=?) AND name=ANY(?)
            """, String.class, trip, scope, actor, names.toArray(String[]::new));
        long createdAt = System.currentTimeMillis();
        int created = 0;
        for (var item : selected) {
            if (existing.contains(item.name())) continue;
            String due = start == null ? null : Input.date(LocalDate.parse(start).minusDays(item.daysBefore()).toString());
            db.update("""
                INSERT INTO tasks(id,trip_id,creator_id,name,status,due_date,scope,created_at)
                VALUES(?,?,?,?,'todo',?,?,?)
                """, Sql.id(), trip, actor, item.name(), due, scope, createdAt + created);
            created++;
        }
        return MutationService.Reply.of(200, Map.of("created", created, "skipped", selected.size()-created), "task-template", trip);
    }
}

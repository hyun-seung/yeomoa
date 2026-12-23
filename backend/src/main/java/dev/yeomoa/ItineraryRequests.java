package dev.yeomoa;

import dev.yeomoa.itinerary.Plan;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

final class ItineraryRequests {
    private ItineraryRequests() {}

    private static final List<String> FIELDS = List.of("title", "day", "placeId", "localTime", "zone",
        "durationMinutes", "version");

    static String reference(Object value) {
        if (!(value instanceof String id) || !id.matches("[a-zA-Z0-9-]{1,100}")) throw DomainFailure.notFound();
        return id;
    }

    private static String day(Object value) {
        String day = Input.date(value);
        if (day == null) throw new DomainFailure(400, "DAY_REQUIRED", "일정을 넣을 날짜를 선택해 주세요.");
        return day;
    }

    static void validateLocalTime(String day, String time, String zone) {
        if ((time == null) != (zone == null))
            throw new DomainFailure(400, "PAIRED_TIME", "시각과 IANA 타임존을 함께 입력하거나 모두 비워 주세요.");
        if (time == null) return;
        if (!time.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"))
            throw new DomainFailure(400, "INVALID_LOCAL_TIME", "현지 시각은 HH:mm으로 입력해 주세요.");
        if (!ZoneId.getAvailableZoneIds().contains(zone))
            throw new DomainFailure(400, "INVALID_ZONE", "Asia/Seoul 같은 정확한 IANA 타임존을 입력해 주세요.");
        // Plans retain local time during a DST overlap. A gap has no valid local time.
        var local = LocalDateTime.parse(day + "T" + time);
        if (ZoneId.of(zone).getRules().getValidOffsets(local).isEmpty())
            throw new DomainFailure(400, "INVALID_LOCAL_TIME", "이 타임존에서 존재하지 않는 현지 시각이에요. 시각을 바꿔 주세요.");
    }

    private static Integer duration(Object value) {
        if (value == null) return null;
        if (!(value instanceof Number n) || !Double.isFinite(n.doubleValue()) || n.doubleValue() != Math.rint(n.doubleValue())
            || n.doubleValue() < 1 || n.doubleValue() > 1440)
            throw new DomainFailure(400, "INVALID_DURATION", "소요 시간은 1~1440분의 정수로 입력해 주세요.");
        return n.intValue();
    }

    record Edit(Plan plan, long version) {}

    static Edit edit(Object raw) {
        var body = Input.object(raw, FIELDS);
        String title = Input.text(body.get("title"), "일정 이름", 100);
        String day = day(body.get("day"));
        Object place = body.get("placeId");
        String placeId = place == null || place.equals("") ? null : reference(place);
        String time = Input.optional(body.get("localTime"), "현지 시각", 5);
        String zone = Input.optional(body.get("zone"), "IANA 타임존", 100);
        validateLocalTime(day, time, zone);
        var plan = new Plan(title, day, placeId, time, zone, duration(body.get("durationMinutes")));
        return new Edit(plan, Input.version(body.get("version")));
    }

    static Plan.DayOrder order(Object raw) {
        var body = Input.object(raw, List.of("version", "day", "ids"));
        String day = day(body.get("day"));
        if (!(body.get("ids") instanceof List<?> ids) || ids.size() > Plan.MAX_ENTRIES)
            throw new DomainFailure(400, "INVALID_ORDER", "해당 날짜의 전체 순서를 보내 주세요.");
        return new Plan.DayOrder(day, ids.stream().map(ItineraryRequests::reference).toList(), Input.version(body.get("version")));
    }
}

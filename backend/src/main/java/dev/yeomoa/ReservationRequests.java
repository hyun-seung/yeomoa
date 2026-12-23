package dev.yeomoa;

import dev.yeomoa.reservation.ReservationDraft;
import dev.yeomoa.reservation.ReservationDraft.LocalTime;
import dev.yeomoa.reservation.ReservationDraft.Price;
import java.time.ZoneId;
import java.util.*;

final class ReservationRequests {
    private ReservationRequests() {}

    private static final List<String> FIELDS = List.of("title", "type", "bookingStatus", "paymentStatus",
        "provider", "confirmationNumber", "startLocal", "startZone", "endLocal", "endZone",
        "amount", "currency", "cancelByLocal", "cancelByZone");
    static final Set<String> ZONES;
    static {
        var zones = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        zones.addAll(ZoneId.getAvailableZoneIds());
        zones.addAll(List.of("UTC", "EST", "MST", "HST"));
        ZONES = Collections.unmodifiableSet(zones);
    }

    static ReservationDraft parse(Object raw, boolean editing) {
        var fields = new ArrayList<>(FIELDS);
        if (editing) fields.add("version");
        var body = Input.object(raw, fields);
        String title = Input.text(body.get("title"), "예약 이름", 100);
        String type = Input.choice(body.get("type"), List.of("flight", "stay", "transport", "tour", "other"),
            "INVALID_TYPE", "예약 종류를 선택해 주세요.");
        String booking = Input.choice(Input.defaultValue(body, "bookingStatus", "pending"),
            List.of("pending", "confirmed", "cancelled"), "INVALID_BOOKING_STATUS", "예약 상태를 확인해 주세요.");
        String payment = Input.choice(Input.defaultValue(body, "paymentStatus", "unpaid"),
            List.of("unpaid", "paid", "on-arrival", "refunded"), "INVALID_PAYMENT_STATUS", "결제 상태를 확인해 주세요.");
        String provider = Input.optional(body.get("provider"), "예약처", 100);
        String number = Input.optional(body.get("confirmationNumber"), "예약번호", 100);
        boolean hasDeadline = body.containsKey("cancelByLocal");
        if (hasDeadline != body.containsKey("cancelByZone"))
            throw new DomainFailure(400, "PAIRED_TIME", "취소 기한과 타임존을 함께 입력하거나 지워 주세요.");
        var start = time(body, "start");
        var end = time(body, "end");
        Optional<LocalTime> deadline = editing && !hasDeadline ? Optional.empty() : Optional.of(time(body, "cancelBy"));
        return new ReservationDraft(title, type, booking, payment, provider, number, start, end, price(body),
            deadline, editing ? Input.version(body.get("version")) : 0);
    }

    private static Object nullable(Object value) {
        return "".equals(value) ? null : value;
    }

    private static LocalTime time(Map<String,Object> body, String key) {
        Object local = nullable(body.get(key + "Local"));
        Object zone = nullable(body.get(key + "Zone"));
        if ((local == null) != (zone == null))
            throw new DomainFailure(400, "PAIRED_TIME", "현지 날짜·시각과 IANA 타임존을 함께 입력해 주세요.");
        if (local == null) return new LocalTime(null, null);
        if (!(local instanceof String wall) || !wall.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]"))
            throw new DomainFailure(400, "INVALID_LOCAL_TIME", "현지 시각은 YYYY-MM-DDTHH:mm으로 입력해 주세요.");
        Input.date(wall.substring(0, 10));
        if (!(zone instanceof String name) || name.length() > 100 || !name.matches("[A-Za-z_]+(?:/[A-Za-z0-9_+\\-]+)*"))
            throw new DomainFailure(400, "INVALID_ZONE", "Asia/Seoul 같은 IANA 타임존을 입력해 주세요.");
        if (!ZONES.contains(name))
            throw new DomainFailure(400, "INVALID_ZONE", "알려진 IANA 타임존을 입력해 주세요.");
        if (key.equals("cancelBy") && ScheduleReminders.resolve(wall, name) == null)
            throw new DomainFailure(400, "INVALID_LOCAL_TIME", "선택한 시간대에 없거나 두 번 발생하는 취소 시각이에요. 예약처의 기한과 시간대를 확인해 주세요.");
        return new LocalTime(wall, name);
    }

    private static Price price(Map<String,Object> body) {
        Object amount = nullable(body.get("amount"));
        Object currency = nullable(body.get("currency"));
        if ((amount == null) != (currency == null))
            throw new DomainFailure(400, "PAIRED_AMOUNT", "금액과 원 통화를 함께 입력해 주세요.");
        if (amount != null && (!(amount instanceof String s) || s.length() > 60 || !s.matches("(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?")))
            throw new DomainFailure(400, "INVALID_AMOUNT", "금액은 음수가 아닌 십진수 문자열로 입력해 주세요.");
        if (currency != null && (!(currency instanceof String s) || !s.matches("[A-Z]{3}")))
            throw new DomainFailure(400, "INVALID_CURRENCY", "통화는 KRW, USD 같은 대문자 3자로 입력해 주세요.");
        return new Price((String) amount, (String) currency);
    }
}

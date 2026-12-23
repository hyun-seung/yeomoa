package dev.yeomoa;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

final class Input {
    // Match the client's trim set, including non-breaking spaces and the BOM.
    private static final String SPACE = "[\\x09-\\x0d\\x20\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]";
    private static final Pattern TRIM = Pattern.compile("^" + SPACE + "+|" + SPACE + "+$");
    private static final Pattern CONTROL = Pattern.compile("[\\x00-\\x1f\\x7f]");

    private Input() {}

    static Map<String,Object> map(Object... pairs) {
        Map<String,Object> result = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]);
        return result;
    }

    @SuppressWarnings("unchecked")
    static Map<String,Object> object(Object input, List<String> allowed) {
        if (!(input instanceof Map<?,?> body))
            throw new DomainFailure(400, "INVALID_INPUT", "입력 형식을 확인해 주세요.");
        if (!allowed.containsAll(body.keySet()))
            throw new DomainFailure(400, "UNKNOWN_FIELD", "지원하지 않는 입력 항목이 있어요.");
        return (Map<String,Object>) body;
    }

    static String trim(String value) {
        return TRIM.matcher(value).replaceAll("");
    }

    static String text(Object value, String label, int max) {
        String original = value instanceof String s ? s : "";
        String trimmed = trim(original);
        if (trimmed.isEmpty() || trimmed.length() > max || CONTROL.matcher(original).find())
            throw new DomainFailure(400, "INVALID_INPUT", label + "은(는) 1~" + max + "자로 입력해 주세요.");
        return MutationService.utf8(trimmed);
    }

    static String optional(Object value, String label, int max) {
        return value == null || value.equals("") ? null : text(value, label, max);
    }

    static String date(Object value) {
        if (value == null || value.equals("")) return null;
        if (!(value instanceof String date) || !date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
            throw new DomainFailure(400, "INVALID_DATE", "날짜는 YYYY-MM-DD로 입력해 주세요.");
        try {
            if (date.startsWith("0000")) throw new DateTimeException("year");
            LocalDate.parse(date);
            return date;
        } catch (DateTimeException e) {
            throw new DomainFailure(400, "INVALID_DATE", "존재하는 달력 날짜를 입력해 주세요.");
        }
    }

    static long version(Object value) {
        if (!(value instanceof Number n) || !Double.isFinite(n.doubleValue())
            || n.doubleValue() != Math.rint(n.doubleValue()) || n.doubleValue() < 1 || n.doubleValue() > 9007199254740991d)
            throw new DomainFailure(400, "INVALID_VERSION", "최신 버전 정보가 필요해요.");
        return n.longValue();
    }

    static String choice(Object value, List<String> values, String code, String message) {
        if (!(value instanceof String choice) || !values.contains(choice)) throw new DomainFailure(400, code, message);
        return choice;
    }

    static Object defaultValue(Map<String,Object> body, String key, String fallback) {
        return body.get(key) == null ? fallback : body.get(key);
    }

    static void changed(int count) {
        if (count == 0)
            throw new DomainFailure(409, "VERSION_CONFLICT", "다른 변경이 먼저 저장되었어요. 입력을 유지한 채 최신 내용을 확인해 주세요.");
    }
}

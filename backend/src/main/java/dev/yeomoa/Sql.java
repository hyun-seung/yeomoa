package dev.yeomoa;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

final class Sql {
    private Sql() {}

    static Map<String,Object> one(JdbcTemplate db, String sql, Object... args) {
        var rows = db.queryForList(sql, args);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    static Map<String,Object> publicRow(Map<String,Object> row) {
        Map<String,Object> result = new LinkedHashMap<>();
        row.forEach((key, value) -> {
            StringBuilder camel = new StringBuilder();
            boolean upper = false;
            for (char c : key.toCharArray()) {
                if (c == '_') {
                    upper = true;
                } else {
                    camel.append(upper ? Character.toUpperCase(c) : c);
                    upper = false;
                }
            }
            result.put(camel.toString(), value);
        });
        return result;
    }

    static String id() {
        return UUID.randomUUID().toString();
    }
}

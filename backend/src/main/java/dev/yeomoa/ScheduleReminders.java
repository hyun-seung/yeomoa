package dev.yeomoa;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class ScheduleReminders {
    private static final Map<String, String> ZONES = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
    static {
        for (String zone : ReservationRequests.ZONES) ZONES.put(zone, zone);
    }
    private final JdbcTemplate db;

    ScheduleReminders(JdbcTemplate db) {
        this.db = db;
    }

    // TripRoutes holds the active membership lock throughout this read. Restrict
    // candidate wall times to a superset of each window in every zone.
    Map<String, Object> upcoming(String trip, String actor, Instant now) {
        Instant until = now.plusSeconds(3 * 3600);
        Instant cancelUntil = now.plusSeconds(72 * 3600);
        String first = now.atOffset(ZoneOffset.MIN).toLocalDate().toString();
        String last = until.atOffset(ZoneOffset.MAX).toLocalDate().toString();
        String lastDeadline = cancelUntil.atOffset(ZoneOffset.MAX).toLocalDate().toString();
        var rows = db.queryForList("""
            SELECT id, title, 'plan' AS kind, 'start' AS edge, day || 'T' || local_time AS wall, zone
              FROM itinerary_entries
             WHERE trip_id = ? AND NOT deleted AND local_time IS NOT NULL AND day BETWEEN ? AND ?
            UNION ALL
            SELECT r.id, r.title, r.type, t.edge, t.wall, t.zone
              FROM reservations r
              CROSS JOIN LATERAL (VALUES ('start', r.start_local, r.start_zone),
                                         ('end', r.end_local, r.end_zone),
                                         ('cancel', r.cancel_by_local, r.cancel_by_zone)) AS t(edge, wall, zone)
             WHERE r.trip_id = ? AND r.booking_status <> 'cancelled'
               AND t.wall BETWEEN ? AND (CASE WHEN t.edge = 'cancel' THEN ? ELSE ? END)
            """, trip, first, last, trip, first, lastDeadline + "T23:59", last + "T23:59");

        var items = new ArrayList<Map<String, Object>>();
        var cancellations = new ArrayList<Map<String, Object>>();
        for (var row : rows) {
            boolean cancel = "cancel".equals(row.get("edge"));
            var at = resolve((String) row.get("wall"), (String) row.get("zone"));
            if (at == null || !at.isAfter(now) || at.isAfter(cancel ? cancelUntil : until)) continue;
            var target = cancel ? cancellations : items;
            target.add(Map.of("id", row.get("id"), "title", row.get("title"),
                "kind", row.get("kind"), "edge", row.get("edge"), "local", row.get("wall"),
                "zone", row.get("zone"), "at", at.toEpochMilli()));
        }
        var byTime = Comparator.<Map<String, Object>>comparingLong(item -> (long) item.get("at"))
            .thenComparing(item -> (String) item.get("id"))
            .thenComparing(item -> (String) item.get("edge"));
        // Due dates have no wall time. Keep candidates per calendar day so that
        // older overdue tasks cannot crowd out today's tasks in another zone.
        var tasks = db.queryForList("""
            SELECT id, name, due_date, scope FROM (
                SELECT id, name, due_date, scope,
                       row_number() OVER (PARTITION BY greatest(due_date, ?) ORDER BY due_date DESC, id) AS pos
                  FROM tasks
                 WHERE trip_id = ? AND NOT deleted AND status IN ('todo','progress')
                   AND due_date <= ? AND (scope = 'shared' OR creator_id = ?)
            ) visible WHERE pos <= 5 ORDER BY due_date, id
            """, first, trip, lastDeadline, actor).stream().map(Sql::publicRow).toList();
        return Map.of("checkedAt", now.toEpochMilli(),
            "items", items.stream().sorted(byTime).limit(5).toList(),
            "cancelDeadlines", cancellations.stream().sorted(byTime).limit(5).toList(),
            "taskDeadlines", tasks);
    }

    // Reservation input also accepts case-insensitive legacy zone names.
    static Instant resolve(String wall, String zone) {
        if (wall == null || zone == null) return null;
        try {
            String name = ZONES.get(zone);
            if (name == null) return null;
            var local = LocalDateTime.parse(wall);
            var offsets = ZoneId.of(name, ZoneId.SHORT_IDS).getRules().getValidOffsets(local);
            return offsets.size() == 1 ? local.toInstant(offsets.getFirst()) : null;
        } catch (DateTimeException unresolved) {
            return null;
        }
    }
}

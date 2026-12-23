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
        for (String zone : ReservationService.ZONES) ZONES.put(zone, zone);
    }
    private final JdbcTemplate db;

    ScheduleReminders(JdbcTemplate db) {
        this.db = db;
    }

    // TripRoutes holds the active membership lock throughout this read. Restrict
    // candidate wall times to a superset of the next three hours in every zone.
    Map<String, Object> upcoming(String trip, Instant now) {
        Instant until = now.plusSeconds(3 * 3600);
        String first = now.atOffset(ZoneOffset.MIN).toLocalDate().toString();
        String last = until.atOffset(ZoneOffset.MAX).toLocalDate().toString();
        var rows = db.queryForList("""
            SELECT id, title, 'plan' AS kind, 'start' AS edge, day || 'T' || local_time AS wall, zone
              FROM itinerary_entries
             WHERE trip_id = ? AND NOT deleted AND local_time IS NOT NULL AND day BETWEEN ? AND ?
            UNION ALL
            SELECT r.id, r.title, r.type, t.edge, t.wall, t.zone
              FROM reservations r
              CROSS JOIN LATERAL (VALUES ('start', r.start_local, r.start_zone),
                                         ('end', r.end_local, r.end_zone)) AS t(edge, wall, zone)
             WHERE r.trip_id = ? AND r.booking_status <> 'cancelled' AND t.wall BETWEEN ? AND ?
            """, trip, first, last, trip, first, last + "T23:59");

        var items = new ArrayList<Map<String, Object>>();
        for (var row : rows) {
            var at = resolve((String) row.get("wall"), (String) row.get("zone"));
            if (at == null || !at.isAfter(now) || at.isAfter(until)) continue;
            items.add(Map.of("id", row.get("id"), "title", row.get("title"),
                "kind", row.get("kind"), "edge", row.get("edge"), "local", row.get("wall"),
                "zone", row.get("zone"), "at", at.toEpochMilli()));
        }
        items.sort(Comparator.<Map<String, Object>>comparingLong(item -> (long) item.get("at"))
            .thenComparing(item -> (String) item.get("id"))
            .thenComparing(item -> (String) item.get("edge")));
        return Map.of("checkedAt", now.toEpochMilli(), "items", items.stream().limit(5).toList());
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

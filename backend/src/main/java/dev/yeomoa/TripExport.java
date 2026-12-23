package dev.yeomoa;

import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Only fields intended for sharing may cross the print preview boundary. */
@Component
final class TripExport {
    private final JdbcTemplate db;
    private final TripService trips;

    TripExport(JdbcTemplate db, TripService trips) {
        this.db = db;
        this.trips = trips;
    }

    Map<String,Object> read(String trip, String actor) {
        trips.member(trip, actor, "read", true);
        var header = Sql.one(db, "SELECT name,destination,start_date,end_date FROM trips WHERE id=?", trip);
        if (header == null) throw DomainFailure.notFound();
        var plans = db.queryForList("""
            SELECT e.day,e.title,e.local_time,e.zone,e.duration_minutes,e.place_name,
                   p.deleted AS place_deleted
            FROM itinerary_entries e LEFT JOIN places p ON p.trip_id=e.trip_id AND p.id=e.place_id
            WHERE e.trip_id=? AND NOT e.deleted ORDER BY e.day,e.position
            """, trip).stream().map(Sql::publicRow).toList();
        var bookings = db.queryForList("""
            SELECT type,title,booking_status,start_local,start_zone,end_local,end_zone
            FROM reservations WHERE trip_id=? ORDER BY created_at,id COLLATE "C"
            """, trip).stream().map(Sql::publicRow).toList();
        return Map.of("trip", Sql.publicRow(header), "entries", plans, "reservations", bookings);
    }
}

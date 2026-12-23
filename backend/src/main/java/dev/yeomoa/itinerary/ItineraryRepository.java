package dev.yeomoa.itinerary;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;

public final class ItineraryRepository {
    private final JdbcTemplate db;

    public ItineraryRepository(JdbcTemplate db) {
        this.db = db;
    }

    public record Entry(Plan plan, String placeName, int position, boolean deleted) {}
    public record Place(String name, boolean deleted) {}

    public Optional<Entry> entry(String trip, String id) {
        return db.query("""
            SELECT title, day, place_id, local_time, zone, duration_minutes, place_name, position, deleted
            FROM itinerary_entries WHERE trip_id=? AND id=?
            """, (rs, index) -> new Entry(new Plan(rs.getString("title"), rs.getString("day"), rs.getString("place_id"),
                rs.getString("local_time"), rs.getString("zone"), rs.getObject("duration_minutes", Integer.class)),
                rs.getString("place_name"), rs.getInt("position"), rs.getBoolean("deleted")), trip, id).stream().findFirst();
    }

    public Optional<Place> place(String trip, String id, boolean lock) {
        String sql = "SELECT name,deleted FROM places WHERE trip_id=? AND id=?" + (lock ? " FOR SHARE" : "");
        return db.query(sql, (rs, index) -> new Place(rs.getString("name"), rs.getBoolean("deleted")), trip, id)
            .stream().findFirst();
    }

    public List<Map<String,Object>> list(String trip) {
        return db.queryForList("""
            SELECT e.id,e.day,e.title,e.place_id,e.place_name,e.local_time,e.zone,e.duration_minutes,e.position,
                   p.name AS current_place_name,p.deleted AS place_deleted
            FROM itinerary_entries e LEFT JOIN places p ON p.trip_id=e.trip_id AND p.id=e.place_id
            WHERE e.trip_id=? AND NOT e.deleted ORDER BY e.day,e.position
            """, trip);
    }

    public Optional<Long> lockVersion(String trip, boolean write) {
        String sql = "SELECT version FROM itinerary_versions WHERE trip_id=?" + (write ? " FOR UPDATE" : " FOR SHARE");
        return db.queryForList(sql, Long.class, trip).stream().findFirst();
    }

    public int advance(String trip, long version) {
        return db.update("UPDATE itinerary_versions SET version=version+1 WHERE trip_id=? AND version=?", trip, version);
    }

    public int count(String trip) {
        return db.queryForObject("SELECT count(*) FROM itinerary_entries WHERE trip_id=? AND NOT deleted", Integer.class, trip);
    }

    public List<String> ids(String trip, String day) {
        return db.queryForList("""
            SELECT id FROM itinerary_entries WHERE trip_id=? AND day=? AND NOT deleted ORDER BY position
            """, String.class, trip, day);
    }

    public void order(String trip, List<String> ids) {
        for (int i = 0; i < ids.size(); i++) {
            db.update("UPDATE itinerary_entries SET position=? WHERE trip_id=? AND id=? AND NOT deleted", i, trip, ids.get(i));
        }
    }

    public void insert(String trip, String id, String actor, Plan plan, String placeName, int position) {
        db.update("""
            INSERT INTO itinerary_entries(id,trip_id,creator_id,day,title,place_id,place_name,local_time,zone,duration_minutes,position,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
            """, id, trip, actor, plan.day(), plan.title(), plan.placeId(), placeName, plan.time(), plan.zone(),
            plan.duration(), position, System.currentTimeMillis());
    }

    public void update(String trip, String id, Plan plan, String placeName, int position) {
        db.update("""
            UPDATE itinerary_entries SET day=?,title=?,place_id=?,place_name=?,local_time=?,zone=?,duration_minutes=?,position=?
            WHERE trip_id=? AND id=?
            """, plan.day(), plan.title(), plan.placeId(), placeName, plan.time(), plan.zone(), plan.duration(), position, trip, id);
    }

    public void delete(String trip, String id) {
        db.update("UPDATE itinerary_entries SET deleted=true,position=NULL WHERE trip_id=? AND id=?", trip, id);
    }
}

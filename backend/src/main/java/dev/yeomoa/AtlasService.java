package dev.yeomoa;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class AtlasService {
    private final JdbcTemplate db;
    private final TripService trips;
    private final Set<String> regions;

    AtlasService(JdbcTemplate db, TripService trips) throws IOException {
        this.db = db;
        this.trips = trips;
        regions = Set.copyOf(new ClassPathResource("atlas-regions.txt")
            .getContentAsString(StandardCharsets.UTF_8).lines().toList());
    }

    Map<String, Object> overview(String actor) {
        // Include cancelled versions so a later re-visit cannot be overwritten by an old tab.
        var marks = db.queryForList("""
            SELECT a.trip_id, a.source_key, a.label, a.region, a.visited, a.version
            FROM atlas_marks a JOIN memberships m USING (trip_id, user_id)
            WHERE m.user_id=? AND NOT m.departed ORDER BY a.trip_id, a.source_key
            """, actor).stream().map(Sql::publicRow).toList();
        return Map.of("trips", trips.list(actor), "marks", marks, "userId", actor);
    }

    // Only authored labels are used. Do not geocode addresses or copy remote place details.
    private static final String SOURCES = """
        SELECT 'destination' AS source_key, t.destination AS label, t.version::text AS revision,
               NULL::text AS day, NULL::integer AS position, NULL::text AS hint, 2 AS section
        FROM trips t WHERE t.id=?
        UNION ALL
        SELECT 'plan:' || e.id, e.title, v.version || ':' || coalesce(p.version,0),
               e.day, e.position, concat_ws(' ',p.name,p.address), 0
        FROM itinerary_entries e JOIN itinerary_versions v USING (trip_id)
        LEFT JOIN places p ON p.trip_id=e.trip_id AND p.id=e.place_id AND NOT p.deleted
        WHERE e.trip_id=? AND NOT e.deleted
        UNION ALL
        SELECT 'place:' || p.id, p.name, p.version::text, NULL, NULL, p.address, 1
        FROM places p WHERE p.trip_id=? AND NOT p.deleted AND NOT EXISTS (
            SELECT 1 FROM itinerary_entries e WHERE e.trip_id=p.trip_id AND e.place_id=p.id AND NOT e.deleted)
        """;

    Map<String, Object> route(String trip, String actor) {
        trips.member(trip, actor, "read", true);
        var rows = db.queryForList(SOURCES + " ORDER BY section, day, position, source_key", trip, trip, trip)
            .stream().map(Sql::publicRow).toList();
        return Map.of("points", rows, "userId", actor);
    }

    MutationService.Reply save(String trip, String actor, Object raw) {
        var body = Input.object(raw, List.of("sourceKey", "region", "revision", "version", "visited"));
        String key = Input.text(body.get("sourceKey"), "여행 지점", 160);
        long version = Integer.valueOf(0).equals(body.get("version")) ? 0 : Input.version(body.get("version"));
        if (!body.containsKey("region") || (body.get("region") != null &&
                (!(body.get("region") instanceof String code) || !regions.contains(code)))) {
            throw new DomainFailure(400, "INVALID_REGION", "목록에서 방문 지역을 선택해 주세요.");
        }
        String region = (String) body.get("region");
        if (!(body.get("visited") instanceof Boolean visited) || (visited && region == null)) {
            throw new DomainFailure(400, "INVALID_VISIT", "방문 여부와 지역을 확인해 주세요.");
        }
        String label = null;
        if (region != null) {
            var point = Sql.one(db, "SELECT * FROM (" + SOURCES + ") s WHERE source_key=?", trip, trip, trip, key);
            if (point == null) throw DomainFailure.notFound();
            if (!point.get("revision").equals(body.get("revision"))) Input.changed(0);
            if (visited) label = (String) point.get("label");
        }
        if (version == 0) {
            if (region == null) throw DomainFailure.notFound();
            Input.changed(db.update("""
                INSERT INTO atlas_marks(trip_id,user_id,source_key,region,label,visited)
                VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING
                """, trip, actor, key, region, label, visited));
        } else {
            Input.changed(db.update("""
                UPDATE atlas_marks SET region=?, label=?, visited=?, version=version+1
                WHERE trip_id=? AND user_id=? AND source_key=? AND version=? AND version<9007199254740991
                """, region, label, visited, trip, actor, key, version));
        }
        return MutationService.Reply.of(200, Map.of("version", version + 1), "atlas", trip);
    }
}

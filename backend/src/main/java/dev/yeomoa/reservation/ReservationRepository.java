package dev.yeomoa.reservation;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

public final class ReservationRepository {
    private static final String SELECT = """
        SELECT r.*, (SELECT count(*) FROM attachments a
            WHERE a.reservation_id=r.id AND a.state='ready') AS file_count
        FROM reservations r
        """;
    private final JdbcTemplate db;
    private final NamedParameterJdbcTemplate named;

    public ReservationRepository(JdbcTemplate db) {
        this.db = db;
        this.named = new NamedParameterJdbcTemplate(db);
    }

    public Optional<Map<String,Object>> find(String trip, String id) {
        return db.queryForList(SELECT + "WHERE r.trip_id=? AND r.id=?", trip, id).stream().findFirst();
    }

    public List<Map<String,Object>> list(String trip) {
        return db.queryForList(SELECT + """
            WHERE r.trip_id=? ORDER BY r.created_at,r.id COLLATE "C"
            """, trip);
    }

    public Optional<Map<String,Object>> lock(String trip, String id) {
        return db.queryForList("SELECT * FROM reservations WHERE trip_id=? AND id=? FOR UPDATE", trip, id)
            .stream().findFirst();
    }

    private MapSqlParameterSource parameters(String trip, String id, ReservationDraft draft) {
        var deadline = draft.cancellation().orElseThrow();
        return new MapSqlParameterSource("trip", trip).addValue("id", id)
            .addValue("title", draft.title()).addValue("type", draft.type())
            .addValue("booking", draft.bookingStatus()).addValue("payment", draft.paymentStatus())
            .addValue("provider", draft.provider()).addValue("number", draft.confirmationNumber())
            .addValue("startLocal", draft.start().local()).addValue("startZone", draft.start().zone())
            .addValue("endLocal", draft.end().local()).addValue("endZone", draft.end().zone())
            .addValue("amount", draft.price().amount()).addValue("currency", draft.price().currency())
            .addValue("cancelLocal", deadline.local()).addValue("cancelZone", deadline.zone());
    }

    public void insert(String trip, String id, ReservationDraft draft) {
        named.update("""
            INSERT INTO reservations(id,trip_id,title,type,booking_status,payment_status,provider,confirmation_number,
                start_local,start_zone,end_local,end_zone,amount,currency,cancel_by_local,cancel_by_zone,created_at)
            VALUES(:id,:trip,:title,:type,:booking,:payment,:provider,:number,:startLocal,:startZone,
                :endLocal,:endZone,:amount,:currency,:cancelLocal,:cancelZone,:createdAt)
            """, parameters(trip, id, draft).addValue("createdAt", System.currentTimeMillis()));
    }

    public int update(String trip, String id, ReservationDraft draft) {
        return named.update("""
            UPDATE reservations SET title=:title,type=:type,booking_status=:booking,payment_status=:payment,
                provider=:provider,confirmation_number=:number,start_local=:startLocal,start_zone=:startZone,
                end_local=:endLocal,end_zone=:endZone,amount=:amount,currency=:currency,
                cancel_by_local=:cancelLocal,cancel_by_zone=:cancelZone,version=version+1
            WHERE id=:id AND trip_id=:trip AND version=:version AND version<9007199254740991
            """, parameters(trip, id, draft).addValue("version", draft.version()));
    }
}

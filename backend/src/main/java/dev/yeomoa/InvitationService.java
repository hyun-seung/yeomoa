package dev.yeomoa;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
final class InvitationService {
    private static final long LIFETIME_MILLIS = Duration.ofDays(1).toMillis();
    private static final JsonMapper RECEIPTS = JsonMapper.builder().build();

    private final JdbcTemplate db;
    private final TripService trips;
    private final AuthenticationService auth;

    InvitationService(JdbcTemplate db, TripService trips, AuthenticationService auth) {
        this.db = db;
        this.trips = trips;
        this.auth = auth;
    }

    MutationService.Reply issue(String trip, String actor, Object raw) {
        Map<String, Object> input = Input.object(raw, List.of("role"));
        String role = Input.choice(input.get("role"), List.of("editor", "viewer"),
            "INVALID_ROLE", "편집자 또는 열람자를 선택해 주세요.");
        String token = auth.token();
        String id = Sql.id();
        long expiry = System.currentTimeMillis() + LIFETIME_MILLIS;
        db.update("INSERT INTO invitations(token_hash,trip_id,creator_id,role,expires_at,id) VALUES(?,?,?,?,?,?)",
            AuthenticationService.digest(token), trip, actor, role, expiry, id);
        Map<String, Object> result = Input.map("id", id, "version", 1, "token", token, "role", role, "expiresAt", expiry);
        return MutationService.Reply.of(201, Map.of("invitation", result), "invitation", trip);
    }

    List<Map<String, Object>> pending(String trip, String actor) {
        trips.member(trip, actor, "admin", true);
        return db.queryForList("""
            SELECT i.id,i.version,i.role,i.expires_at FROM invitations i
            JOIN memberships m ON m.trip_id=i.trip_id AND m.user_id=i.creator_id AND m.role='admin'
            WHERE i.trip_id=? AND i.used_by IS NULL AND i.revoked_at IS NULL AND i.expires_at>?
            ORDER BY i.expires_at,i.id COLLATE "C"
            """, trip, System.currentTimeMillis()).stream().map(Sql::publicRow).toList();
    }

    record LockedInvitation(String id, String trip, String creator, String role, long version,
                            String usedBy, boolean revoked, long expiresAt, long issueOrder) {
        boolean expired() {
            return expiresAt <= System.currentTimeMillis();
        }

        boolean pending() {
            return usedBy == null && !revoked && !expired();
        }
    }

    private static LockedInvitation requireInvitation(Map<String, Object> row) {
        if (row == null) throw DomainFailure.notFound();
        return new LockedInvitation((String) row.get("id"), (String) row.get("trip_id"),
            (String) row.get("creator_id"), (String) row.get("role"), (long) row.get("version"),
            (String) row.get("used_by"), row.get("revoked_at") != null, (long) row.get("expires_at"),
            (long) row.get("issue_order"));
    }

    LockedInvitation lockForRevocation(String trip, String id) {
        return requireInvitation(Sql.one(db, "SELECT * FROM invitations WHERE trip_id=? AND id=? FOR UPDATE", trip, id));
    }

    MutationService.Reply revoke(String trip, String id, Object raw) {
        long version = Input.version(Input.object(raw, List.of("version")).get("version"));
        LockedInvitation row = lockForRevocation(trip, id);
        if (!row.pending() || row.version() != version || version == 9007199254740991L) {
            throw new DomainFailure(409, "INVITE_CHANGED", "초대가 변경되었거나 더 이상 사용할 수 없어요. 목록을 새로고침해 주세요.");
        }
        db.update("UPDATE invitations SET revoked_at=?,version=version+1 WHERE id=?", System.currentTimeMillis(), id);
        Map<String, Object> result = Input.map("id", id, "version", version + 1, "revoked", true);
        return MutationService.Reply.of(200, Map.of("invitation", result), "invitation-revocation", trip);
    }

    private LockedInvitation lockByToken(String token) {
        return requireInvitation(Sql.one(db, "SELECT * FROM invitations WHERE token_hash=? FOR UPDATE",
            AuthenticationService.digest(token)));
    }

    // Imported receipts may only contain the token. Check the live row before returning the link again.
    String replayIssue(String actor, String text) {
        Map<?, ?> body = RECEIPTS.readValue(text, Map.class);
        if (!(body.get("invitation") instanceof Map<?, ?> original) || !(original.get("token") instanceof String token)) {
            throw DomainFailure.notFound();
        }
        LockedInvitation row = lockByToken(token);
        String trip = row.trip();
        trips.member(trip, actor, "admin", true);
        trips.member(trip, row.creator(), "admin", true);
        if (!row.pending()) {
            throw new DomainFailure(410, "INVITE_INACTIVE", "이 초대는 더 이상 사용할 수 없어요. 목록을 새로고침해 주세요.");
        }
        Map<String, Object> result = Input.map("id", row.id(), "version", row.version(), "token", token,
            "role", row.role(), "expiresAt", row.expiresAt());
        return MutationService.json(Map.of("invitation", result));
    }

    LockedInvitation lockForAcceptance(String token, String actor) {
        LockedInvitation row = lockByToken(token);
        String usedBy = row.usedBy();
        if (usedBy != null && !usedBy.equals(actor)) throw DomainFailure.notFound();
        if (row.revoked()) {
            throw new DomainFailure(410, "INVITE_INACTIVE", "이 초대는 더 이상 사용할 수 없어요. 새 링크를 요청해 주세요.");
        }
        String trip = row.trip();
        if (usedBy != null) {
            trips.member(trip, actor, "read", true);
            return row;
        }
        if (row.expired()) {
            throw new DomainFailure(410, "INVITE_EXPIRED", "초대가 만료되었어요. 새 링크를 요청해 주세요.");
        }

        String creator = row.creator();
        for (String id : new TreeSet<>(List.of(actor, creator))) {
            if (id.equals(creator)) trips.member(trip, creator, "admin", true);
            else Sql.one(db, "SELECT role FROM memberships WHERE trip_id=? AND user_id=? FOR UPDATE", trip, id);
        }
        return row;
    }

    MutationService.Reply accept(String token, String actor) {
        LockedInvitation row = lockForAcceptance(token, actor);
        if (row.usedBy() != null) {
            throw new DomainFailure(409, "INVITE_USED", "이미 사용한 초대예요. 내 여행에서 확인해 주세요.");
        }
        String trip = row.trip();
        String role = row.role();
        join(trip, actor, role, row.issueOrder());
        Input.changed(db.update("""
            UPDATE invitations SET used_by=?,version=version+1
            WHERE token_hash=? AND version<9007199254740991
            """, actor, AuthenticationService.digest(token)));
        HistoryService.memberChanged(db, trip, actor, actor, "joined");
        return MutationService.Reply.of(200, Input.map("tripId", trip, "role", role), "membership", trip);
    }

    private void join(String trip, String actor, String role, long issueOrder) {
        Map<String, Object> prior = Sql.one(db, "SELECT departed,rejoin_after FROM memberships WHERE trip_id=? AND user_id=? FOR UPDATE",
            trip, actor);
        if (prior == null) {
            int added = db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,?) ON CONFLICT DO NOTHING",
                trip, actor, role);
            if (added == 1) return;
        }
        if (prior == null || !Boolean.TRUE.equals(prior.get("departed"))) {
            throw new DomainFailure(409, "ALREADY_MEMBER", "이미 참여한 여행이에요.");
        }
        if (issueOrder <= (long) prior.get("rejoin_after")) {
            throw new DomainFailure(410, "INVITE_BEFORE_EXIT", "여행을 나간 뒤에 만든 새 초대 링크가 필요해요.");
        }
        Input.changed(db.update("""
            UPDATE memberships SET departed=false,role=?,version=version+1
            WHERE trip_id=? AND user_id=? AND departed AND version<9007199254740991
            """, role, trip, actor));
    }
}

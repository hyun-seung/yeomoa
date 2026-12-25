package dev.yeomoa;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class AccountService {
    private final AuthenticationService auth;
    private final JdbcTemplate db;
    private final TripLifecycle lifecycle;

    AccountService(AuthenticationService auth, JdbcTemplate db, TripLifecycle lifecycle) {
        this.auth = auth;
        this.db = db;
        this.lifecycle = lifecycle;
    }

    MutationService.Reply profile(String actor, Object raw) {
        var body = Input.object(raw,List.of("displayName","version"));
        String name = Input.text(body.get("displayName"),"표시 이름",30);
        long version = Input.version(body.get("version"));
        Input.changed(db.update("""
            UPDATE users SET display_name=?,account_version=account_version+1
            WHERE id=? AND account_version=? AND account_version<9007199254740991
            """,name,actor,version));
        return MutationService.Reply.of(200,Map.of("user",auth.user(actor)),"profile",actor);
    }

    Map<String,Object> preview(String actor) {
        var managed = db.queryForList("""
            SELECT t.id,t.name,t.version FROM trips t JOIN memberships m ON m.trip_id=t.id
            WHERE m.user_id=? AND m.role='admin' ORDER BY t.id
            """,actor);
        for (var trip : managed) {
            var others = db.queryForList("""
                SELECT u.id,u.display_name FROM memberships m JOIN users u ON u.id=m.user_id
                WHERE m.trip_id=? AND NOT m.departed AND m.user_id<>? ORDER BY u.display_name,u.id
                """,trip.get("id"),actor);
            trip.put("others",others.stream().map(Sql::publicRow).toList());
        }
        return Map.of("managed",managed,"user",auth.user(actor));
    }

    // Never put either password, or a request fingerprint derived from it, into receipts.
    void change(AuthenticationService.Session session, Object raw, boolean withdraw) {
        var body = Input.object(raw,withdraw ? List.of("currentPassword","version","managed","confirm")
            : List.of("currentPassword","version","newPassword"));
        String actor = session.userId();
        long version = Input.version(body.get("version"));
        if (withdraw && !"회원 탈퇴".equals(body.get("confirm")))
            throw new DomainFailure(400,"CONFIRM","회원 탈퇴를 입력해 주세요.");
        String current = password(body.get("currentPassword"));
        String next = withdraw ? null : password(body.get("newPassword"));
        if (!auth.passwordSlots.tryAcquire()) throw new DomainFailure(429,"AUTH_BUSY","잠시 후 다시 시도해 주세요.");
        String credential, replacement;
        try {
            credential = db.queryForObject("SELECT credential FROM users WHERE id=?",String.class,actor);
            if (credential == null || credential.isEmpty()) throw DomainFailure.expired();
            if (!auth.passwords.matches(current,credential))
                throw new DomainFailure(400,"CURRENT_PASSWORD","현재 비밀번호가 맞지 않아요.");
            if (current.equals(next)) throw new DomainFailure(400,"SAME_PASSWORD","현재와 다른 비밀번호를 입력해 주세요.");
            replacement = withdraw ? "" : auth.passwords.encode(next);
        } finally { auth.passwordSlots.release(); }

        auth.transactions.executeWithoutResult(status -> {
            var locked = Sql.one(db,"SELECT credential,account_version FROM users WHERE id=? FOR NO KEY UPDATE",actor);
            if (locked == null || !credential.equals(locked.get("credential"))) throw DomainFailure.expired();
            auth.current(session,true,true);
            if ((long)locked.get("account_version") != version) Input.changed(0);
            db.update("DELETE FROM sessions WHERE user_id=?",actor);
            if (withdraw) retire(actor,body.get("managed"));
            else db.update("UPDATE users SET credential=?,account_version=account_version+1 WHERE id=?",replacement,actor);
        });
        if (withdraw) lifecycle.drain();
    }

    private static String password(Object value) {
        if (!(value instanceof String s) || s.length()<10 || s.length()>128)
            throw new DomainFailure(400,"INVALID_PASSWORD","비밀번호는 10~128자로 입력해 주세요.");
        return MutationService.utf8(s);
    }

    private void retire(String actor, Object raw) {
        if (!(raw instanceof List<?> items)) throw changed();
        var choices = new HashMap<String,Map<String,Object>>();
        for (var item : items) {
            var choice = Input.object(item,List.of("id","version","successor"));
            if (!(choice.get("id") instanceof String id) || !choice.containsKey("successor")
                    || choices.put(id,choice)!=null) throw changed();
        }
        var ids = db.queryForList("""
            SELECT trip_id FROM memberships WHERE user_id=? AND NOT departed ORDER BY trip_id
            """,String.class,actor);
        for (String id : ids) {
            lifecycle.lockMembers(id);
            var mine = Sql.one(db,"SELECT role FROM memberships WHERE trip_id=? AND user_id=? AND NOT departed",id,actor);
            if (mine == null) throw changed();
            if ("admin".equals(mine.get("role"))) {
                var choice = choices.remove(id);
                if (choice == null) throw changed();
                long version = Input.version(choice.get("version"));
                lifecycle.checkVersion(id,version);
                if (choice.get("successor")==null) {
                    lifecycle.deleteSolo(id,actor);
                    continue;
                }
                if (!(choice.get("successor") instanceof String successor) || successor.equals(actor)
                    || db.update("""
                        UPDATE memberships SET role='admin',version=version+1
                        WHERE trip_id=? AND user_id=? AND NOT departed
                        """,id,successor)!=1) throw changed();
                HistoryService.memberChanged(db,id,actor,successor,"admin");
            }
            // Keep foreign keys for shared purchases and historical authorship.
            db.update("UPDATE memberships SET role='viewer',departed=true,archived=false,version=version+1 WHERE trip_id=? AND user_id=?",id,actor);
            db.update("DELETE FROM place_votes WHERE trip_id=? AND user_id=?",id,actor);
            HistoryService.memberChanged(db,id,actor,actor,"left");
        }
        if (!choices.isEmpty()) throw changed();
        db.update("DELETE FROM invitations WHERE creator_id=? AND used_by IS NULL",actor);
        db.update("DELETE FROM personal_task_templates WHERE user_id=?",actor);
        db.update("DELETE FROM atlas_marks WHERE user_id=?",actor);
        db.update("DELETE FROM tasks WHERE creator_id=? AND scope='private'",actor);
        db.update("UPDATE tasks SET assignee_id=NULL,version=version+1 WHERE assignee_id=?",actor);
        db.update("DELETE FROM idempotency WHERE actor_id=?",actor);
        // Other editors' receipts keep the original place revision, including an author label.
        db.update("""
            UPDATE idempotency r SET response_text=jsonb_set(r.response_text::jsonb,
                '{place,creatorName}',to_jsonb('탈퇴한 동행'::text),false)::text
            FROM places p WHERE r.resource_type='place' AND r.resource_id=p.id AND p.creator_id=?
                AND r.response_text::jsonb #>> '{place,creatorId}'=?
            """,actor,actor);
        // Replays only need the target id. Remove cached display names from older administrators' receipts.
        db.update("""
            UPDATE idempotency SET response_text='{}'
            WHERE resource_type='member-role' AND response_text::jsonb #>> '{member,id}'=?
            """,actor);
        db.update("""
            UPDATE users SET username=?,display_name='탈퇴한 동행',credential='',account_version=account_version+1 WHERE id=?
            ""","closed:"+Sql.id(),actor);
    }

    private static DomainFailure changed() {
        return new DomainFailure(409,"ACCOUNT_CHANGED","여행이나 동행이 변경됐어요. 탈퇴 화면을 다시 열어 확인해 주세요.");
    }
}

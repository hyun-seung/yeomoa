package dev.yeomoa;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class TripLifecycle {
    private final JdbcTemplate db;
    private final TripService trips;
    private final FileStorage storage;

    TripLifecycle(JdbcTemplate db, TripService trips, FileStorage storage) {
        this.db = db;
        this.trips = trips;
        this.storage = storage;
    }

    void lockMembers(String trip) {
        // Writers (including accepting a pending invitation) hold a shared membership lock.
        db.queryForList("SELECT user_id FROM memberships WHERE trip_id=? ORDER BY user_id FOR UPDATE",trip);
    }

    Map<String,Object> checkVersion(String trip, long version) {
        var current = Sql.one(db,"SELECT * FROM trips WHERE id=? FOR UPDATE",trip);
        if (current==null) throw DomainFailure.notFound();
        if ((long)current.get("version")!=version) Input.changed(0);
        return current;
    }

    MutationService.Reply exit(String trip,String actor,boolean removing,Object raw) {
        var body = Input.object(raw,removing ? List.of("memberId","version","adminVersion") : List.of("version"));
        String target = removing ? Input.text(body.get("memberId"),"동행자",100) : actor;
        long version = Input.version(body.get("version"));
        if (removing && actor.equals(target))
            throw new DomainFailure(403,"MEMBER_PROTECTED","본인을 제외할 수 없어요.");
        trips.member(trip,actor,removing ? "admin":"read",false);
        // Serialize with changes of role, task assignments, transfers and other exits.
        lockMembers(trip);
        trips.member(trip,actor,removing ? "admin":"read",true);
        if (removing && trips.membershipVersion(trip,actor)!=Input.version(body.get("adminVersion")))
            Input.changed(0);
        String role = trips.member(trip,target,"read",true);
        if (role.equals("admin"))
            throw new DomainFailure(403,"MEMBER_PROTECTED","관리자는 다른 동행자에게 권한을 먼저 넘겨 주세요.");
        Input.changed(db.update("""
            UPDATE memberships SET role='viewer',departed=true,archived=false,
                version=version+1,archive_version=archive_version+1,
                rejoin_after=nextval('invitation_order')
            WHERE trip_id=? AND user_id=? AND NOT departed AND role<>'admin'
              AND version=? AND version<9007199254740991 AND archive_version<9007199254740991
            """,trip,target,version));
        db.update("""
            UPDATE tasks SET assignee_id=NULL,version=version+1
            WHERE trip_id=? AND assignee_id=? AND NOT deleted
            """,trip,target);
        db.update("DELETE FROM place_votes WHERE trip_id=? AND user_id=?",trip,target);
        HistoryService.memberChanged(db,trip,actor,target,removing?"removed":"left");
        // Only a completion flag may be replayed after the caller loses access.
        return MutationService.Reply.of(200,Map.of(removing?"removed":"left",true),
            removing?"member-removal":"trip-exit",trip);
    }

    MutationService.Reply transfer(String trip,String actor,Object raw) {
        trips.member(trip,actor,"admin",false);
        var body = Input.object(raw,List.of("successorId","adminVersion","successorVersion"));
        String next = Input.text(body.get("successorId"),"새 관리자",100);
        if (actor.equals(next)) throw new DomainFailure(400,"SELF_TRANSFER","다른 동행자를 선택해 주세요.");
        long adminVersion = Input.version(body.get("adminVersion"));
        long nextVersion = Input.version(body.get("successorVersion"));
        try {
            // Acceptance can already hold an invitation lock while it waits for the creator.
            // Refuse contention rather than wait in the opposite lock order.
            var participants = db.queryForList("""
                SELECT user_id,role,version FROM memberships
                WHERE trip_id=? AND NOT departed AND user_id IN (?,?)
                ORDER BY user_id FOR UPDATE NOWAIT
                """,trip,actor,next);
            trips.member(trip,actor,"admin",true);
            var successor = participants.stream().filter(row->next.equals(row.get("user_id")))
                .findFirst().orElseThrow(DomainFailure::notFound);
            if ("admin".equals(successor.get("role")))
                throw new DomainFailure(409,"MEMBER_CHANGED","이미 관리자인 동행자예요. 권한을 다시 확인해 주세요.");
            db.queryForList("""
                SELECT id FROM invitations WHERE trip_id=? AND creator_id=? AND used_by IS NULL AND revoked_at IS NULL
                FOR UPDATE NOWAIT
                """,trip,actor);
            Input.changed(db.update("""
                UPDATE memberships SET role='editor',version=version+1
                WHERE trip_id=? AND user_id=? AND role='admin' AND version=? AND version<9007199254740991
                """,trip,actor,adminVersion));
            Input.changed(db.update("""
                UPDATE memberships SET role='admin',version=version+1
                WHERE trip_id=? AND user_id=? AND role IN ('editor','viewer') AND version=? AND version<9007199254740991
                """,trip,next,nextVersion));
            long now = System.currentTimeMillis();
            db.update("""
                UPDATE invitations SET revoked_at=?,version=version+1
                WHERE trip_id=? AND creator_id=? AND used_by IS NULL AND revoked_at IS NULL AND expires_at>?
                """,now,trip,actor,now);
        } catch (org.springframework.dao.DataAccessException busy) {
            // PostgreSQL NOWAIT reports lock_not_available, which JDBC may leave uncategorized.
            if (!(busy.getMostSpecificCause() instanceof java.sql.SQLException sql)
                    || !"55P03".equals(sql.getSQLState())) throw busy;
            throw new DomainFailure(409,"TRANSFER_BUSY","다른 변경을 처리하고 있어요. 잠시 후 동행 권한을 다시 확인해 주세요.");
        }
        HistoryService.memberChanged(db,trip,actor,next,"admin");
        // This acknowledges the operation, not the caller's current role. Always reload permissions.
        return MutationService.Reply.of(200,Map.of("transferred",true),"admin-transfer",trip);
    }

    MutationService.Reply archive(String trip,String actor,Object raw) {
        var b = Input.object(raw,List.of("archived","version"));
        if (!(b.get("archived") instanceof Boolean archived))
            throw new DomainFailure(400,"ARCHIVE","보관 상태를 선택해 주세요.");
        long version = Input.version(b.get("version"));
        Input.changed(db.update("""
            UPDATE memberships SET archived=?,archive_version=archive_version+1
            WHERE trip_id=? AND user_id=? AND NOT departed AND archive_version=? AND archive_version<9007199254740991
            """,archived,trip,actor,version));
        return MutationService.Reply.of(200,Map.of("archived",archived,"archiveVersion",version+1),"archive",trip);
    }

    MutationService.Reply delete(String trip,String actor,Object raw) {
        var b = Input.object(raw,List.of("name","version"));
        trips.member(trip,actor,"admin",false);
        lockMembers(trip);
        var current = checkVersion(trip,Input.version(b.get("version")));
        if (!current.get("name").equals(b.get("name")))
            throw new DomainFailure(400,"TRIP_CONFIRM","여행 이름을 정확히 입력해 주세요.");
        deleteSolo(trip,actor);
        return MutationService.Reply.of(200,Map.of("deleted",true),"trip-deletion",trip);
    }

    void deleteSolo(String trip,String actor) {
        trips.member(trip,actor,"admin",true);
        if (db.queryForObject("SELECT count(*) FROM memberships WHERE trip_id=? AND NOT departed",Long.class,trip)!=1)
            throw new DomainFailure(409,"SHARED_TRIP","동행자가 있는 여행은 삭제할 수 없어요. 내 목록에서 보관해 주세요.");
        db.queryForObject("SELECT active_bytes FROM storage_usage WHERE id=1 FOR UPDATE",Long.class);
        long bytes = db.queryForObject("""
            SELECT coalesce(sum(a.size),0) FROM attachments a JOIN reservations r ON r.id=a.reservation_id
            WHERE r.trip_id=? AND a.state='ready'
            """,Long.class,trip);
        db.update("""
            INSERT INTO file_garbage(storage_key,created_at)
            SELECT a.storage_key,? FROM attachments a JOIN reservations r ON r.id=a.reservation_id
            WHERE r.trip_id=? AND a.state='ready'
            """,System.currentTimeMillis(),trip);
        db.update("UPDATE storage_usage SET active_bytes=active_bytes-? WHERE id=1",bytes);
        // Keep consumed retry keys, but discard response bodies that contained trip data.
        db.update("""
            UPDATE idempotency SET response_text='{}' WHERE resource_id IN (
                SELECT id FROM trips WHERE id=? UNION ALL SELECT id FROM tasks WHERE trip_id=?
                UNION ALL SELECT id FROM places WHERE trip_id=? UNION ALL SELECT id FROM reservations WHERE trip_id=?
                UNION ALL SELECT a.id FROM attachments a JOIN reservations r ON r.id=a.reservation_id WHERE r.trip_id=?
            )
            """,trip,trip,trip,trip,trip);
        // Remove cross-references before cascading through memberships, places and reservations.
        db.update("DELETE FROM trip_history WHERE trip_id=?",trip);
        db.update("DELETE FROM itinerary_entries WHERE trip_id=?",trip);
        db.update("DELETE FROM expense_shares WHERE trip_id=?",trip);
        Input.changed(db.update("DELETE FROM trips WHERE id=?",trip));
    }

    void drain() { storage.drainGarbage(); }

    private static String shift(String date,long days) {
        if (date==null) return null;
        LocalDate result = LocalDate.parse(date).plusDays(days);
        if (result.getYear()<1 || result.getYear()>9999)
            throw new DomainFailure(400,"INVALID_DATE","복제할 일정의 날짜가 허용 범위를 벗어나요.");
        return result.toString();
    }

    MutationService.Reply copy(String source,String actor,Object raw) {
        var b = Input.object(raw,List.of("name","startDate","version"));
        String name = Input.text(b.get("name"),"여행 이름",60);
        lockMembers(source);
        trips.member(source,actor,"read",true);
        var original = checkVersion(source,Input.version(b.get("version")));
        String start = (String)original.get("start_date"), requested = Input.date(b.get("startDate"));
        if (start==null && requested!=null)
            throw new DomainFailure(400,"INVALID_DATE","날짜가 미정인 여행은 복제 후 기간을 정해 주세요.");
        long days = requested==null ? 0 : ChronoUnit.DAYS.between(LocalDate.parse(start),LocalDate.parse(requested));
        var result = trips.create(actor,new TripService.TripInput(name,(String)original.get("destination"),
            shift(start,days),shift((String)original.get("end_date"),days),0));
        String target = result.id();
        db.update("""
            INSERT INTO tasks(id,trip_id,creator_id,name,status,scope,created_at)
            SELECT gen_random_uuid()::text,?,?,name,'todo',scope,created_at FROM tasks
            WHERE trip_id=? AND NOT deleted AND (scope='shared' OR creator_id=?)
            """,target,actor,source,actor);
        var links = new java.util.HashMap<String,String>();
        for (var p : db.queryForList("SELECT * FROM places WHERE trip_id=? AND NOT deleted",source)) {
            String newId = Sql.id();
            links.put((String)p.get("id"),newId);
            db.update("INSERT INTO places(id,trip_id,creator_id,name,category,address,created_at) VALUES(?,?,?,?,?,?,?)",
                newId,target,actor,p.get("name"),p.get("category"),p.get("address"),p.get("created_at"));
        }
        for (var e : db.queryForList("SELECT * FROM itinerary_entries WHERE trip_id=? AND NOT deleted",source)) {
            String place = links.get(e.get("place_id"));
            String day = shift((String)e.get("day"),days);
            String time = (String)e.get("local_time"), zone = (String)e.get("zone");
            ItineraryRequests.validateLocalTime(day,time,zone);
            db.update("""
                INSERT INTO itinerary_entries(id,trip_id,creator_id,day,title,place_id,place_name,local_time,zone,duration_minutes,position,created_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """,Sql.id(),target,actor,day,e.get("title"),place,
                place==null?null:e.get("place_name"),time,zone,e.get("duration_minutes"),
                e.get("position"),e.get("created_at"));
        }
        return result;
    }
}

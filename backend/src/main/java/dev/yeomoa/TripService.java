package dev.yeomoa;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class TripService {
    final JdbcTemplate db;
    TripService(JdbcTemplate db) {this.db=db;}
    String member(String trip,String actor,String mode,boolean lock) {
        Map<String,Object> m=Sql.one(db,"SELECT role FROM memberships WHERE trip_id=? AND user_id=? AND NOT departed"+(lock?" FOR SHARE":""),trip,actor);
        if(m==null) throw DomainFailure.notFound();
        String role=(String)m.get("role");
        if(mode.equals("write") && role.equals("viewer")) throw new DomainFailure(403,"READ_ONLY","열람자는 변경할 수 없어요.");
        if(mode.equals("admin") && !role.equals("admin")) throw new DomainFailure(403,"ADMIN_ONLY","관리자만 동행과 초대를 관리할 수 있어요.");
        return role;
    }
    long membershipVersion(String trip,String actor) {
        var row=Sql.one(db,"SELECT version FROM memberships WHERE trip_id=? AND user_id=? AND NOT departed",trip,actor);
        if (row==null) throw DomainFailure.notFound();
        return (long)row.get("version");
    }

    void lockMembers(String trip,String actor,String other,String mode) {
        TreeSet<String> ids=new TreeSet<>();ids.add(actor);if(other!=null) ids.add(other);
        for(String id:ids) {
            if(id.equals(actor)) member(trip,id,mode,true);
            else if(Sql.one(db,"SELECT user_id FROM memberships WHERE trip_id=? AND user_id=? AND NOT departed FOR SHARE",trip,id)==null)
                throw new DomainFailure(400,"INVALID_ASSIGNEE","담당자는 현재 여행 참여자여야 해요.");
        }
    }
    List<Map<String,Object>> list(String actor) {
        return db.queryForList("SELECT t.*,m.role,m.archived,m.archive_version,(SELECT count(*) FROM trip_history h WHERE h.trip_id=t.id AND h.id>m.read_through AND h.actor_id IS DISTINCT FROM m.user_id) AS unread_count,(SELECT count(*) FROM memberships a WHERE a.trip_id=t.id AND NOT a.departed) AS member_count FROM trips t JOIN memberships m ON m.trip_id=t.id WHERE m.user_id=? AND NOT m.departed ORDER BY t.created_at DESC,t.id COLLATE \"C\"",actor).stream().map(Sql::publicRow).toList();
    }
    Map<String,Object> get(String trip,String actor) {
        String role=member(trip,actor,"read",true);
        Map<String,Object> t=Sql.one(db,"SELECT * FROM trips WHERE id=?",trip);
        if(t==null) throw DomainFailure.notFound();
        Map<String,Object> result=Sql.publicRow(t);result.put("role",role);return result;
    }
    List<Map<String,Object>> members(String trip,String actor) {
        String role=member(trip,actor,"read",true);
        return db.queryForList("SELECT u.id,u.display_name,m.role"+(role.equals("admin")?",m.version":"")+" FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.trip_id=? AND NOT m.departed ORDER BY u.display_name COLLATE \"C\",u.id COLLATE \"C\"",trip).stream().map(Sql::publicRow).toList();
    }
    Map<String,Object> managedMember(String trip,String actor,String target) {
        member(trip,actor,"admin",true);
        if(actor.equals(target))throw new DomainFailure(403,"MEMBER_PROTECTED","자신의 권한은 변경할 수 없어요.");
        Map<String,Object> m=Sql.one(db,"SELECT u.id,u.display_name,m.role,m.version FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.trip_id=? AND m.user_id=? AND NOT m.departed AND m.role<>'admin' FOR UPDATE OF m",trip,target);
        if(m==null)throw DomainFailure.notFound();
        return Sql.publicRow(m);
    }
    MutationService.Reply changeMemberRole(String trip,String actor,String target,Object raw) {
        Map<String,Object> b=Input.object(raw,List.of("role","version"));
        String role=Input.choice(b.get("role"),List.of("editor","viewer"),"INVALID_ROLE","편집자 또는 열람자를 선택해 주세요.");
        long version=Input.version(b.get("version"));
        Map<String,Object> current=managedMember(trip,actor,target);
        if(((Number)current.get("version")).longValue()!=version || version==9007199254740991L || role.equals(current.get("role")))
            throw new DomainFailure(409,"MEMBER_CHANGED","동행 권한이 변경되었어요. 새로고침 후 현재 권한을 확인하고 다시 선택해 주세요.");
        db.update("UPDATE memberships SET role=?,version=version+1 WHERE trip_id=? AND user_id=?",role,trip,target);
        HistoryService.memberChanged(db,trip,actor,target,role);
        return MutationService.Reply.of(200,Map.of("member",managedMember(trip,actor,target)),"member-role",trip);
    }
    static String roleTarget(String text) {
        Map<?,?> body=tools.jackson.databind.json.JsonMapper.builder().build().readValue(text,Map.class);
        if(!(body.get("member") instanceof Map<?,?> m) || !(m.get("id") instanceof String target))throw DomainFailure.notFound();
        return target;
    }
    String replayMemberRole(String trip,String actor,String text) {
        return MutationService.json(Map.of("member",managedMember(trip,actor,roleTarget(text))));
    }
    record TripInput(String name,String destination,String start,String end,long version) {}
    TripInput input(Object body,boolean editing) {
        Map<String,Object> b=Input.object(body,editing?List.of("name","destination","startDate","endDate","version"):List.of("name","destination","startDate","endDate"));
        String start=Input.date(b.get("startDate")),end=Input.date(b.get("endDate"));
        if((start==null)!=(end==null)) throw new DomainFailure(400,"PAIRED_DATES","시작일과 종료일을 함께 입력해 주세요.");
        if(start!=null && end.compareTo(start)<0) throw new DomainFailure(400,"REVERSED_DATES","종료일은 시작일보다 빠를 수 없어요.");
        return new TripInput(Input.text(b.get("name"),"여행 이름",60),Input.text(b.get("destination"),"국가·도시",60),start,end,editing?Input.version(b.get("version")):0);
    }
    MutationService.Reply create(String actor,TripInput in) {
        String id=Sql.id();
        db.update("INSERT INTO trips(id,name,destination,start_date,end_date,created_at) VALUES(?,?,?,?,?,?)",id,in.name(),in.destination(),in.start(),in.end(),System.currentTimeMillis());
        db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,'admin')",id,actor);
        db.update("INSERT INTO itinerary_versions(trip_id) VALUES(?)",id);
        return MutationService.Reply.of(201,Map.of("trip",get(id,actor)),"trip",id);
    }
    MutationService.Reply update(String actor,String id,TripInput in) {
        Input.changed(db.update("UPDATE trips SET name=?,destination=?,start_date=?,end_date=?,version=version+1 WHERE id=? AND version=? AND version<9007199254740991",in.name(),in.destination(),in.start(),in.end(),id,in.version()));
        return MutationService.Reply.of(200,Map.of("trip",get(id,actor)),"trip",id);
    }
}

// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.time.LocalDate;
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
    MutationService.Reply invite(String trip,String actor,Object raw,AuthenticationService auth) {
        Map<String,Object> b=Input.object(raw,List.of("role"));String role=Input.choice(b.get("role"),List.of("editor","viewer"),"INVALID_ROLE","편집자 또는 열람자를 선택해 주세요.");
        String token=auth.token(),id=Sql.id();long expiry=System.currentTimeMillis()+86400000;
        db.update("INSERT INTO invitations(token_hash,trip_id,creator_id,role,expires_at,id) VALUES(?,?,?,?,?,?)",AuthenticationService.digest(token),trip,actor,role,expiry,id);
        return MutationService.Reply.of(201,Map.of("invitation",Input.map("id",id,"version",1,"token",token,"role",role,"expiresAt",expiry)),"invitation",trip);
    }
    List<Map<String,Object>> pendingInvitations(String trip,String actor) {
        member(trip,actor,"admin",true);
        return db.queryForList("SELECT i.id,i.version,i.role,i.expires_at FROM invitations i JOIN memberships m ON m.trip_id=i.trip_id AND m.user_id=i.creator_id AND m.role='admin' WHERE i.trip_id=? AND i.used_by IS NULL AND i.revoked_at IS NULL AND i.expires_at>? ORDER BY i.expires_at,i.id COLLATE \"C\"",trip,System.currentTimeMillis()).stream().map(Sql::publicRow).toList();
    }
    Map<String,Object> managedInvitation(String trip,String id) {
        Map<String,Object> i=Sql.one(db,"SELECT * FROM invitations WHERE trip_id=? AND id=? FOR UPDATE",trip,id);
        if(i==null)throw DomainFailure.notFound();return i;
    }
    boolean pendingInvitation(Map<String,Object> i) {
        return i.get("used_by")==null && i.get("revoked_at")==null && ((Number)i.get("expires_at")).longValue()>System.currentTimeMillis();
    }
    MutationService.Reply revokeInvitation(String trip,String id,Object raw) {
        long version=Input.version(Input.object(raw,List.of("version")).get("version"));
        Map<String,Object> i=managedInvitation(trip,id);
        if(!pendingInvitation(i) || ((Number)i.get("version")).longValue()!=version || version==9007199254740991L)
            throw new DomainFailure(409,"INVITE_CHANGED","초대가 변경되었거나 더 이상 사용할 수 없어요. 목록을 새로고침해 주세요.");
        db.update("UPDATE invitations SET revoked_at=?,version=version+1 WHERE id=?",System.currentTimeMillis(),id);
        return MutationService.Reply.of(200,Map.of("invitation",Input.map("id",id,"version",version+1,"revoked",true)),"invitation-revocation",trip);
    }
    // Legacy and imported creation receipts contain only a token and trip reference.
    // Resolve them under the same row lock as acceptance/revocation before redisclosure.
    String replayInvitation(String actor,String text) {
        Map<?,?> body=tools.jackson.databind.json.JsonMapper.builder().build().readValue(text,Map.class);
        if(!(body.get("invitation") instanceof Map<?,?> original) || !(original.get("token") instanceof String token))throw DomainFailure.notFound();
        Map<String,Object> i=Sql.one(db,"SELECT * FROM invitations WHERE token_hash=? FOR UPDATE",AuthenticationService.digest(token));
        if(i==null)throw DomainFailure.notFound();
        member((String)i.get("trip_id"),actor,"admin",true);
        member((String)i.get("trip_id"),(String)i.get("creator_id"),"admin",true);
        if(!pendingInvitation(i))throw new DomainFailure(410,"INVITE_INACTIVE","이 초대는 더 이상 사용할 수 없어요. 목록을 새로고침해 주세요.");
        return MutationService.json(Map.of("invitation",Input.map("id",i.get("id"),"version",i.get("version"),"token",token,"role",i.get("role"),"expiresAt",i.get("expires_at"))));
    }
    Map<String,Object> invitation(String token,String actor,boolean lock) {
        Map<String,Object> i=Sql.one(db,"SELECT * FROM invitations WHERE token_hash=?"+(lock?" FOR UPDATE":""),AuthenticationService.digest(token));
        if(i==null || i.get("used_by")!=null && !i.get("used_by").equals(actor)) throw DomainFailure.notFound();
        if(i.get("revoked_at")!=null)throw new DomainFailure(410,"INVITE_INACTIVE","이 초대는 더 이상 사용할 수 없어요. 새 링크를 요청해 주세요.");
        String trip=(String)i.get("trip_id"),creator=(String)i.get("creator_id");
        if(i.get("used_by")!=null) member(trip,actor,"read",lock);
        else {
            if(((Number)i.get("expires_at")).longValue()<=System.currentTimeMillis()) throw new DomainFailure(410,"INVITE_EXPIRED","초대가 만료되었어요. 새 링크를 요청해 주세요.");
            if(lock) {
                for(String id:new TreeSet<>(List.of(actor,creator))) {
                    if(id.equals(creator)) member(trip,creator,"admin",true);
                    else Sql.one(db,"SELECT role FROM memberships WHERE trip_id=? AND user_id=? FOR UPDATE",trip,id);
                }
            } else member(trip,creator,"admin",false);
        }
        return i;
    }
    MutationService.Reply accept(String token,String actor) {
        Map<String,Object> i=invitation(token,actor,true);String trip=(String)i.get("trip_id");
        if(i.get("used_by")!=null) throw new DomainFailure(409,"INVITE_USED","이미 사용한 초대예요. 내 여행에서 확인해 주세요.");
        var prior=Sql.one(db,"SELECT departed,rejoin_after FROM memberships WHERE trip_id=? AND user_id=? FOR UPDATE",trip,actor);
        if (prior==null) {
            if (db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,?) ON CONFLICT DO NOTHING",
                    trip,actor,i.get("role"))!=1) throw new DomainFailure(409,"ALREADY_MEMBER","이미 참여한 여행이에요.");
        } else {
            if (!Boolean.TRUE.equals(prior.get("departed")))
                throw new DomainFailure(409,"ALREADY_MEMBER","이미 참여한 여행이에요.");
            if ((long)i.get("issue_order")<=(long)prior.get("rejoin_after"))
                throw new DomainFailure(410,"INVITE_BEFORE_EXIT","여행을 나간 뒤에 만든 새 초대 링크가 필요해요.");
            Input.changed(db.update("""
                UPDATE memberships SET departed=false,role=?,version=version+1
                WHERE trip_id=? AND user_id=? AND departed AND version<9007199254740991
                """,i.get("role"),trip,actor));
        }
        Input.changed(db.update("UPDATE invitations SET used_by=?,version=version+1 WHERE token_hash=? AND version<9007199254740991",actor,AuthenticationService.digest(token)));
        HistoryService.memberChanged(db,trip,actor,actor,"joined");
        return MutationService.Reply.of(200,Input.map("tripId",trip,"role",i.get("role")),"membership",trip);
    }
}

final class Input {
    private Input() {}
    static Map<String,Object> map(Object... pairs) {
        Map<String,Object> m=new LinkedHashMap<>();for(int i=0;i<pairs.length;i+=2)m.put((String)pairs[i],pairs[i+1]);return m;
    }
    @SuppressWarnings("unchecked") static Map<String,Object> object(Object input,List<String> allowed) {
        if(!(input instanceof Map<?,?>)) throw new DomainFailure(400,"INVALID_INPUT","입력 형식을 확인해 주세요.");
        Map<String,Object> m=(Map<String,Object>)input;
        if(!allowed.containsAll(m.keySet())) throw new DomainFailure(400,"UNKNOWN_FIELD","지원하지 않는 입력 항목이 있어요.");
        return m;
    }
    static String trim(String s) {return s.replaceAll("^[\\x09-\\x0d\\x20\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+|[\\x09-\\x0d\\x20\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+$","");}
    static String text(Object value,String label,int max) {
        if(!(value instanceof String s) || trim(s).isEmpty() || trim(s).length()>max || s.matches("(?s).*[\\x00-\\x1f\\x7f].*")) throw new DomainFailure(400,"INVALID_INPUT",label+"은(는) 1~"+max+"자로 입력해 주세요.");
        return MutationService.utf8(trim((String)value));
    }
    static String optional(Object v,String label,int max) {return v==null || v.equals("")?null:text(v,label,max);}
    static String date(Object value) {
        if(value==null || value.equals("")) return null;
        if(!(value instanceof String s) || !s.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new DomainFailure(400,"INVALID_DATE","날짜는 YYYY-MM-DD로 입력해 주세요.");
        try {if(((String)value).startsWith("0000")) throw new java.time.DateTimeException("year");LocalDate.parse((String)value);}
        catch(java.time.DateTimeException e) {throw new DomainFailure(400,"INVALID_DATE","존재하는 달력 날짜를 입력해 주세요.");}
        return (String)value;
    }
    static long version(Object v) {
        if(!(v instanceof Number n) || !Double.isFinite(n.doubleValue()) || n.doubleValue()!=Math.rint(n.doubleValue()) || n.doubleValue()<1 || n.doubleValue()>9007199254740991d) throw new DomainFailure(400,"INVALID_VERSION","최신 버전 정보가 필요해요.");
        return ((Number)v).longValue();
    }
    static String choice(Object v,List<String> values,String code,String message) {
        if(!(v instanceof String) || !values.contains(v)) throw new DomainFailure(400,code,message);return (String)v;
    }
    static Object defaultValue(Map<String,Object> m,String k,String d) {return m.get(k)==null?d:m.get(k);}
    static void changed(int count) {if(count==0) throw new DomainFailure(409,"VERSION_CONFLICT","다른 변경이 먼저 저장되었어요. 입력을 유지한 채 최신 내용을 확인해 주세요.");}
}

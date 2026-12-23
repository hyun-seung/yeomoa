// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class PreparationService {
    final JdbcTemplate db; final TripService trips;
    PreparationService(JdbcTemplate db,TripService trips) {this.db=db;this.trips=trips;}
    record TaskInput(String name,String status,String date,String assignee,String scope,long version) {}
    TaskInput input(Object raw,boolean editing) {
        List<String> fields=new ArrayList<>(List.of("name","status","dueDate","assigneeId","scope"));if(editing)fields.add("version");
        Map<String,Object> b=Input.object(raw,fields);
        String status=Input.choice(Input.defaultValue(b,"status","todo"),List.of("todo","progress","done","na"),"INVALID_STATUS","준비 상태를 확인해 주세요.");
        String scope=Input.choice(Input.defaultValue(b,"scope","shared"),List.of("shared","private"),"INVALID_SCOPE","공유 범위를 확인해 주세요.");
        Object a=b.get("assigneeId");if("".equals(a)) a=null;
        if(a!=null && (!(a instanceof String) || ((String)a).length()>64)) throw new DomainFailure(400,"INVALID_ASSIGNEE","여행 참여자를 선택해 주세요.");
        return new TaskInput(Input.text(b.get("name"),"준비할 일",100),status,Input.date(b.get("dueDate")),MutationService.utf8((String)a),scope,editing?Input.version(b.get("version")):0);
    }
    Map<String,Object> get(String trip,String id,String actor,String mode,boolean deleted,boolean lock) {
        trips.member(trip,actor,mode,lock);
        Map<String,Object> t=Sql.one(db,"SELECT * FROM tasks WHERE id=? AND trip_id=?",id,trip);
        if(t==null || !deleted && Boolean.TRUE.equals(t.get("deleted")) || t.get("scope").equals("private") && !t.get("creator_id").equals(actor)) throw DomainFailure.notFound();
        return t;
    }
    Map<String,Object> visible(Map<String,Object> row) {Map<String,Object> result=Sql.publicRow(row);result.remove("deleted");return result;}
    Map<String,Object> list(String trip,String actor) {
        trips.member(trip,actor,"read",true);
        List<Map<String,Object>> tasks=db.queryForList("SELECT * FROM tasks WHERE trip_id=? AND NOT deleted AND (scope='shared' OR creator_id=?) ORDER BY created_at,id COLLATE \"C\"",trip,actor).stream().map(this::visible).toList();
        long total=tasks.stream().filter(t->!t.get("status").equals("na")).count(),done=tasks.stream().filter(t->t.get("status").equals("done")).count();
        return Input.map("tasks",tasks,"templates",TaskTemplates.PREVIEWS,"completion",Input.map("done",done,"total",total,"percent",total==0?0:Math.round(done*100.0/total)));
    }
    MutationService.Reply applyTemplate(String trip, String actor, Object raw) {
        return TaskTemplates.apply(db, trip, actor, raw);
    }
    void authorize(String trip,String id,String actor,TaskInput in) {
        trips.lockMembers(trip,actor,in==null?null:in.assignee(),"write");
        if(id!=null) get(trip,id,actor,"write",true,true);
    }
    MutationService.Reply create(String trip,String actor,TaskInput in) {
        String id=Sql.id();
        db.update("INSERT INTO tasks(id,trip_id,creator_id,name,status,due_date,assignee_id,scope,created_at) VALUES(?,?,?,?,?,?,?,?,?)",id,trip,actor,in.name(),in.status(),in.date(),in.assignee(),in.scope(),System.currentTimeMillis());
        return MutationService.Reply.of(201,Map.of("task",visible(get(trip,id,actor,"read",false,true))),"task",id);
    }
    MutationService.Reply update(String trip,String id,String actor,TaskInput in) {
        Map<String,Object> t=get(trip,id,actor,"write",false,true);
        if(!in.scope().equals(t.get("scope")) && !t.get("creator_id").equals(actor)) throw new DomainFailure(403,"CREATOR_ONLY","공유 범위는 작성자만 변경할 수 있어요.");
        Input.changed(db.update("UPDATE tasks SET name=?,status=?,due_date=?,assignee_id=?,scope=?,version=version+1 WHERE id=? AND version=? AND NOT deleted AND version<9007199254740991",in.name(),in.status(),in.date(),in.assignee(),in.scope(),id,in.version()));
        return MutationService.Reply.of(200,Map.of("task",visible(get(trip,id,actor,"read",false,true))),"task",id);
    }
    MutationService.Reply delete(String trip,String id,String actor,Object body) {
        Map<String,Object> b=Input.object(body,List.of("version"));long version=Input.version(b.get("version"));
        get(trip,id,actor,"write",false,true);
        Input.changed(db.update("UPDATE tasks SET deleted=true,version=version+1 WHERE id=? AND version=? AND NOT deleted AND version<9007199254740991",id,version));
        return MutationService.Reply.of(200,Map.of("deleted",true),"task",id);
    }
}

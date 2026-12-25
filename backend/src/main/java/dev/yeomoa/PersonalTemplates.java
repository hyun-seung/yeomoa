package dev.yeomoa;

import dev.yeomoa.preparation.TaskTemplates;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class PersonalTemplates {
    private final JdbcTemplate db;

    PersonalTemplates(JdbcTemplate db) {
        this.db = db;
    }

    record Template(String id, String title, List<String> names, long version) {}

    private List<Template> find(String actor, String id) {
        String query = "SELECT id,title,names,version FROM personal_task_templates WHERE user_id=?";
        return db.query(query + (id == null ? " ORDER BY title,id" : " AND id=? FOR SHARE"),
            (rs,n) -> new Template(rs.getString("id"), rs.getString("title"),
                Arrays.asList((String[])rs.getArray("names").getArray()), rs.getLong("version")),
            id == null ? new Object[]{actor} : new Object[]{actor,id});
    }

    List<Map<String,Object>> list(String actor) {
        return find(actor,null).stream().map(t ->
            Input.map("id",t.id(),"title",t.title(),"names",t.names(),"version",t.version())).toList();
    }

    private static DomainFailure invalid(String message) {
        return new DomainFailure(400,"INVALID_TEMPLATE",message);
    }

    private static DomainFailure changed() {
        return new DomainFailure(409,"TEMPLATE_CHANGED","내 템플릿이 변경됐어요. 최신 목록에서 다시 확인해 주세요.");
    }

    private static List<String> names(Object value) {
        if (!(value instanceof List<?> items) || items.isEmpty() || items.size()>50)
            throw invalid("할 일을 1~50개 입력해 주세요.");
        var unique = new LinkedHashSet<String>();
        for (Object item : items) {
            if (!unique.add(Input.text(item,"할 일",100))) throw invalid("같은 할 일이 두 번 들어 있어요.");
        }
        return List.copyOf(unique);
    }

    MutationService.Reply save(String actor, String method, String id, Object raw) {
        boolean create = method.equals("POST"), delete = method.equals("DELETE");
        var input = Input.object(raw, delete ? List.of("version") :
            create ? List.of("title","names") : List.of("title","names","version"));
        long version = create ? 0 : Input.version(input.get("version"));
        // Serialize this user's quota, title checks and writes across browser tabs.
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,16))",Object.class,actor);
        if (create) {
            id = Sql.id();
            if (db.queryForObject("SELECT count(*) FROM personal_task_templates WHERE user_id=?",Integer.class,actor)>=30)
                throw invalid("내 템플릿은 30개까지 저장할 수 있어요.");
        } else {
            Template current = find(actor,id).stream().findFirst().orElseThrow(DomainFailure::notFound);
            if (current.version()!=version) throw changed();
        }
        if (delete) {
            db.update("DELETE FROM personal_task_templates WHERE user_id=? AND id=?",actor,id);
        } else {
            String title = Input.text(input.get("title"),"템플릿 이름",40);
            String[] items = names(input.get("names")).toArray(String[]::new);
            if (Sql.one(db,"SELECT id FROM personal_task_templates WHERE user_id=? AND title=? AND id<>?",actor,title,id)!=null)
                throw invalid("이미 사용 중인 템플릿 이름이에요.");
            if (create) db.update("INSERT INTO personal_task_templates(user_id,id,title,names) VALUES (?,?,?,?)",actor,id,title,items);
            else db.update("UPDATE personal_task_templates SET title=?,names=?,version=version+1 WHERE user_id=? AND id=?",
                title,items,actor,id);
        }
        // Receipts never retain personal titles or checklist contents.
        return MutationService.Reply.of(create ? 201 : 200, Map.of("id",id,"version",delete ? version : version+1),
            "personal-template",actor);
    }

    PreparationRequests.Selection select(String actor, Object raw) {
        var input = Input.object(raw,List.of("personalId","version","names","scope"));
        String id = Input.text(input.get("personalId"),"템플릿",64);
        Template current = find(actor,id).stream().findFirst().orElseThrow(DomainFailure::notFound);
        if (current.version()!=Input.version(input.get("version"))) throw changed();
        var requested = names(input.get("names"));
        if (!current.names().containsAll(requested)) throw invalid("템플릿에 있는 항목만 선택해 주세요.");
        var items = current.names().stream().filter(requested::contains).map(name->new TaskTemplates.Item(name,0)).toList();
        String scope = Input.choice(input.get("scope"),List.of("private","shared"),"INVALID_SCOPE","공유 범위를 선택해 주세요.");
        return new PreparationRequests.Selection(items,scope,null);
    }
}

package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class PersonalTemplatesTest extends ApiTestSupport {
    static final String PATH="/api/my-task-templates";
    private static final List<String> ITEMS=List.of("여권 확인","여행자 보험","물, 간식 & <컵>");
    private static final Map<String,Object> DRAFT=Map.of("title","출국 전", "names",ITEMS);

    @Test void templateAndTaskPathsRejectUnsupportedOperationsWithoutAddingTasks() throws Exception {
        Client owner = actor(null, null);
        String base = "/api/trips/" + trip(owner);
        for (String path : List.of(PATH + "/extra", base + "/task-templates", base + "/tasks/item/extra")) {
            assertEquals(404, owner.get(path).status(), path);
        }
        for (String path : List.of(PATH + "/extra", base + "/task-templates/item", base + "/tasks/new/item")) {
            assertEquals(404, owner.write("POST", path, DRAFT).status(), path);
        }
        assertEquals(404, owner.write("PUT", PATH, DRAFT).status());
        assertEquals(404, owner.write("DELETE", base + "/tasks", Map.of()).status());
        assertTrue(rows(owner.get(base + "/tasks").data(), "tasks").isEmpty());
        assertTrue(rows(owner.get(PATH).data(), "templates").isEmpty());
    }

    @Test void privateLibraryAndActorScopedReplay() throws Exception {
        Client owner=actor(null,null), other=actor(null,null);
        String key=Sql.id();
        Result saved=owner.write("POST",PATH,DRAFT,key);
        assertEquals(201,saved.status(),saved.data().toString());
        assertEquals(saved.data(),owner.write("POST",PATH,DRAFT,key).data());
        assertEquals(409,owner.write("POST",PATH,Map.of("title","다른 이름","names",ITEMS),key).status());
        String item=PATH+"/"+saved.data().get("id");
        var library=owner.get(PATH).data();
        assertEquals(owner.id,library.get("userId"));
        var mine=rows(library,"templates");
        assertEquals(1,mine.size());
        assertEquals(ITEMS,mine.getFirst().get("names"));
        assertEquals(Map.of("userId",other.id,"templates",List.of()),other.get(PATH).data());
        var update=Input.map("title","새 이름","names",List.of("간식"),"version",1);
        assertEquals(404,other.write("PUT",item,update).status());
        assertEquals(404,other.write("DELETE",item,Map.of("version",1)).status());
        assertEquals(200,owner.write("PUT",item,update).status());
        assertEquals(409,owner.write("PUT",item,update).status());
        assertEquals(409,owner.write("DELETE",item,Map.of("version",1)).status());
        String deleteKey=Sql.id();
        for (int i=0;i<2;i++) assertEquals(200,owner.write("DELETE",item,Map.of("version",2),deleteKey).status());
        assertEquals(List.of(),owner.get(PATH).data().get("templates"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM idempotency WHERE response_text LIKE '%출국 전%'",Integer.class));
    }

    @Test void applyAcrossTripsPreservesVisibilityAndRejectsStaleOrForgedChoices() throws Exception {
        Client owner=actor(null,null);
        String first=trip(owner),second=trip(owner),base="/api/trips/"+first,path=base+"/task-templates";
        Client editor=actor("editor",first), viewer=actor("viewer",first);
        Object id=owner.write("POST",PATH,DRAFT).data().get("id");
        var selection=Input.map("personalId",id,"version",1,"scope","private","names",List.of(ITEMS.getFirst()));
        assertEquals(404,editor.write("POST",path,selection).status());
        assertEquals(403,viewer.write("POST",path,selection).status());
        assertEquals(400,owner.write("POST",path,with(selection,"names",List.of("추가 주입"))).status());
        assertEquals(400,owner.write("POST",path,with(selection,"startDate","2027-01-01")).status());
        String key=Sql.id();
        for (int i=0;i<2;i++)
            assertEquals(Map.of("created",1,"skipped",0),owner.write("POST",path,selection,key).data());
        assertEquals(Map.of("created",0,"skipped",1),owner.write("POST",path,selection).data());
        assertTrue(rows(editor.get(base+"/tasks").data(),"tasks").isEmpty());
        assertEquals(Map.of("created",1,"skipped",0),owner.write("POST",path,with(selection,"scope","shared")).data());
        var visible=rows(viewer.get(base+"/tasks").data(),"tasks");
        assertEquals(1,visible.size());
        assertEquals(ITEMS.getFirst(),visible.getFirst().get("name"));
        assertNull(visible.getFirst().get("assigneeId"));
        assertNull(visible.getFirst().get("dueDate"));
        assertEquals(200,owner.write("POST","/api/trips/"+second+"/task-templates",selection).status());
        assertEquals(200,owner.write("PUT",PATH+"/"+id,with(DRAFT,"version",1)).status());
        assertEquals(409,owner.write("POST",path,selection).status());
        assertEquals(200,owner.write("DELETE",PATH+"/"+id,Map.of("version",2)).status());
        assertEquals(404,owner.write("POST",path,selection).status());
        assertEquals(2,rows(owner.get(base+"/tasks").data(),"tasks").size());
    }

    @Test void invalidOrDuplicatedNamesAndConcurrentCreation() throws Exception {
        Client owner=actor(null,null);
        for (Object bad:List.of(List.of(),List.of(" "),List.of("a"," a "),List.of("a\nb"),List.of("a".repeat(101)),
                java.util.stream.IntStream.range(0,51).mapToObj(Integer::toString).toList()))
            assertEquals(400,owner.write("POST",PATH,with(DRAFT,"names",bad)).status());
        assertEquals(400,owner.write("POST",PATH,with(DRAFT,"title"," ")).status());
        assertEquals(400,owner.write("POST",PATH,with(DRAFT,"userId",Sql.id())).status());
        try(var pool=Executors.newFixedThreadPool(2)) {
            var gate=new CyclicBarrier(2);
            Callable<Integer> save=()->{gate.await();return owner.write("POST",PATH,DRAFT).status();};
            var a=pool.submit(save);
            var b=pool.submit(save);
            assertEquals(List.of(201,400),java.util.stream.Stream.of(a.get(),b.get()).sorted().toList());
        }
        assertEquals(1,rows(owner.get(PATH).data(),"templates").size());
    }
}

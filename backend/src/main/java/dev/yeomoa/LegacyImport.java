// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class LegacyImport {
    final JdbcTemplate db;final FileStorage storage;final MutationService mutations;final JsonMapper json=JsonMapper.builder().build();
    static final List<String> TABLES=List.of("users","trips","memberships","tasks","invitations","idempotency","reservations","attachments");
    static final Map<String,List<String>> FIELDS=Map.of(
        "users",List.of("id","username","displayName","salt","passwordHash"),
        "trips",List.of("id","name","destination","startDate","endDate","version","createdAt"),
        "memberships",List.of("tripId","userId","role"),
        "tasks",List.of("id","tripId","creatorId","name","status","dueDate","assigneeId","scope","version","deleted","createdAt"),
        "invitations",List.of("tokenHash","tripId","creatorId","role","expiresAt","usedBy"),
        "idempotency",List.of("actorId","key","fingerprint","status","response","resourceType","resourceId"),
        "reservations",List.of("id","tripId","title","type","bookingStatus","paymentStatus","provider","confirmationNumber","startLocal","startZone","endLocal","endZone","amount","currency","version","createdAt"),
        "attachments",List.of("id","reservationId","name","mime","size","version","createdAt","deleted"));
    LegacyImport(JdbcTemplate db,FileStorage storage,MutationService mutations){this.db=db;this.storage=storage;this.mutations=mutations;}
    @SuppressWarnings("unchecked") Map<String,Object> read(Path file) throws IOException {
        if(Files.isSymbolicLink(file) || Files.size(file)>128_000_000)throw new IOException("Unsafe import document");
        return json.readValue(Files.readString(file),Map.class);
    }
    @SuppressWarnings("unchecked") void run(Path manifestPath) throws IOException {
        Path directory=manifestPath.toAbsolutePath().normalize().getParent();Map<String,Object> manifest=read(manifestPath);
        String digest=(String)manifest.remove("digest");
        if(!Objects.equals(digest,MutationService.sha(MutationService.json(manifest).getBytes(StandardCharsets.UTF_8))) || !Objects.equals(manifest.get("version"),1) || !Objects.equals(manifest.get("legacySchema"),2) || !manifest.get("sessionPolicy").equals("invalidate-on-import"))throw new IOException("Invalid import manifest");
        Path dataPath=directory.resolve("data.json");if(Files.isSymbolicLink(dataPath) || Files.size(dataPath)>128_000_000)throw new IOException("Unsafe import data document");byte[] dataBytes=Files.readAllBytes(dataPath);
        if(!MutationService.sha(dataBytes).equals(manifest.get("dataSha256")))throw new IOException("Import data mismatch");
        Map<String,Object> data=read(dataPath);Map<String,Map<String,Object>> fileById=new HashMap<>();
        List<Map<String,Object>> files=(List<Map<String,Object>>)manifest.get("files");
        for(Map<String,Object> f:files) {
            String relative=(String)f.get("path"),key=(String)f.get("key");
            if(!relative.equals("files/"+key) || !key.matches("[0-9a-f]{64}"))throw new IOException("Unsafe import original path");
            Path p=directory.resolve(relative);if(Files.isSymbolicLink(directory.resolve("files")) || Files.isSymbolicLink(p) || !Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw new IOException("Unsafe import original");
            try(FileChannel c=FileChannel.open(p,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){storage.verify(c,((Number)f.get("size")).longValue(),(String)f.get("sha256"));}
            if(fileById.put((String)f.get("id"),f)!=null)throw new IOException("Duplicate import original");
        }
        for(String table:TABLES) if(!(data.get(table) instanceof List<?>))throw new IOException("Missing import table");
        for(String table:TABLES)for(Map<String,Object> row:(List<Map<String,Object>>)data.get(table))converted(table,row,fileById);
        validateRelations(data,fileById,directory);
        Map<String,Object> run=Sql.one(db,"SELECT * FROM import_runs WHERE digest=?",digest);
        if(run!=null && run.get("phase").equals("complete")) {verify(data,fileById);return;}
        if(run==null) {
            for(String table:TABLES)if(db.queryForObject("SELECT count(*) FROM "+table,Long.class)!=0)throw new IOException("Import requires fresh empty target");
            if(db.queryForObject("SELECT count(*) FROM import_runs",Long.class)!=0)throw new IOException("Different manifest refused");
            db.update("INSERT INTO import_runs VALUES(?,1,'prepared',?)",digest,MutationService.json(manifest.get("counts")));
        } else {
            for(String table:TABLES)if(db.queryForObject("SELECT count(*) FROM "+table,Long.class)!=0)throw new IOException("Partial foreign records refused");
        }
        for(Map<String,Object> f:files) {
            Path target=storage.object((String)f.get("key"));
            if(Files.exists(target,LinkOption.NOFOLLOW_LINKS)) {
                try(FileChannel c=storage.open((String)f.get("key"),((Number)f.get("size")).longValue())){storage.verify(c,((Number)f.get("size")).longValue(),(String)f.get("sha256"));}
            } else {
                storage.capacity(((Number)f.get("size")).longValue());Path stage=storage.stage();
                try(InputStream input=Files.newInputStream(directory.resolve((String)f.get("path")),LinkOption.NOFOLLOW_LINKS);OutputStream output=Files.newOutputStream(stage)){input.transferTo(output);}
                FileStorage.forceFile(stage);Files.move(stage,target,StandardCopyOption.ATOMIC_MOVE);FileStorage.forceDirectory(storage.objects);
            }
            storage.hook.accept("importFile");
        }
        Set<String> expected=new HashSet<>();files.forEach(f->expected.add((String)f.get("key")));
        try(var paths=Files.list(storage.objects)){for(Path p:paths.toList())if(!expected.contains(p.getFileName().toString()))throw new IOException("Foreign target object refused");}
        mutations.transaction(()->{
            mutations.lockKey("offline-import",digest);
            for(String table:TABLES) {
                for(Map<String,Object> row:(List<Map<String,Object>>)data.get(table))insert(table,row,fileById);
            }
            db.update("INSERT INTO itinerary_versions(trip_id) SELECT id FROM trips");
            db.update("UPDATE storage_usage SET active_bytes=(SELECT coalesce(sum(size),0) FROM attachments WHERE state='ready') WHERE id=1");
            if(db.queryForObject("SELECT active_bytes FROM storage_usage WHERE id=1",Long.class)>storage.maxBytes)throw new DomainFailure(507,"STORAGE_FULL","저장 공간이 부족해요.");
            storage.hook.accept("importBeforeCommit");db.update("UPDATE import_runs SET phase='complete' WHERE digest=?",digest);return null;
        });
        verify(data,fileById);
    }
    @SuppressWarnings("unchecked") void validateRelations(Map<String,Object> data,Map<String,Map<String,Object>> files,Path directory) throws IOException {
        Map<String,Set<String>> ids=new HashMap<>();
        for(String table:List.of("users","trips","tasks","reservations","attachments")) {
            Set<String> values=new HashSet<>();for(Map<String,Object> row:(List<Map<String,Object>>)data.get(table))if(!(row.get("id") instanceof String id) || !values.add(id))throw new IOException("Duplicate or invalid import ID");ids.put(table,values);
        }
        Set<List<Object>> members=new HashSet<>();
        for(Map<String,Object> m:(List<Map<String,Object>>)data.get("memberships")) {
            if(!ids.get("trips").contains(m.get("tripId")) || !ids.get("users").contains(m.get("userId")) || !List.of("admin","editor","viewer").contains(m.get("role")) || !members.add(List.of(m.get("tripId"),m.get("userId"))))throw new IOException("Invalid import membership");
        }
        for(Map<String,Object> t:(List<Map<String,Object>>)data.get("tasks")) {
            if(!ids.get("trips").contains(t.get("tripId")) || !ids.get("users").contains(t.get("creatorId")) || t.get("assigneeId")!=null && !members.contains(List.of(t.get("tripId"),t.get("assigneeId"))))throw new IOException("Invalid import task relation");
            Input.text(t.get("name"),"준비할 일",100);Input.date(t.get("dueDate"));Input.choice(t.get("status"),List.of("todo","progress","done","na"),"INVALID_STATUS","준비 상태를 확인해 주세요.");Input.choice(t.get("scope"),List.of("shared","private"),"INVALID_SCOPE","공유 범위를 확인해 주세요.");
        }
        for(Map<String,Object> r:(List<Map<String,Object>>)data.get("reservations"))if(!ids.get("trips").contains(r.get("tripId")))throw new IOException("Invalid import reservation parent");
        for(Map<String,Object> i:(List<Map<String,Object>>)data.get("invitations"))if(!ids.get("trips").contains(i.get("tripId")) || !ids.get("users").contains(i.get("creatorId")) || i.get("usedBy")!=null && !ids.get("users").contains(i.get("usedBy")))throw new IOException("Invalid import invitation relation");
        Set<String> active=new HashSet<>();
        for(Map<String,Object> a:(List<Map<String,Object>>)data.get("attachments")) {
            if(!ids.get("reservations").contains(a.get("reservationId")))throw new IOException("Invalid import attachment parent");
            if(((Number)a.get("deleted")).intValue()==0) {
                Map<String,Object> file=files.get(a.get("id"));if(file==null || ((Number)file.get("size")).longValue()!=((Number)a.get("size")).longValue())throw new IOException("Import original mismatch");
                FileValidation.metadata(java.net.URLEncoder.encode((String)a.get("name"),StandardCharsets.UTF_8).replace("+","%20"),(String)a.get("mime"));
                FileValidation.validate(directory.resolve((String)file.get("path")),(String)a.get("mime"));active.add((String)a.get("id"));
            } else if(a.get("name")!=null || a.get("mime")!=null || a.get("size")!=null)throw new IOException("Unscrubbed import tombstone");
        }
        if(!active.equals(files.keySet()))throw new IOException("Foreign manifest originals refused");
        for(Map<String,Object> r:(List<Map<String,Object>>)data.get("idempotency")) {
            String type=(String)r.get("resourceType"),table=switch(type) {case "trip","invitation","membership"->"trips";case "task"->"tasks";case "reservation"->"reservations";case "attachment"->"attachments";default->null;};
            if(!ids.get("users").contains(r.get("actorId")) || table==null || !ids.get(table).contains(r.get("resourceId")))throw new IOException("Invalid imported receipt relation");
        }
    }
    void insert(String table,Map<String,Object> row,Map<String,Map<String,Object>> files) {
        Map<String,Object> values=converted(table,row,files);
        List<String> columns=values.keySet().stream().map(k->k.replaceAll("([a-z])([A-Z])","$1_$2").toLowerCase(Locale.ROOT)).toList();
        List<Object> params=values.values().stream().map(v->v instanceof String s?MutationService.utf8(s):v).toList();
        db.update("INSERT INTO "+table+"("+String.join(",",columns)+") VALUES("+String.join(",",Collections.nCopies(columns.size(),"?"))+")",params.toArray());
    }
    Map<String,Object> converted(String table,Map<String,Object> row,Map<String,Map<String,Object>> files) {
        if(!row.keySet().equals(new HashSet<>(FIELDS.get(table))))throw new IllegalArgumentException("Import fields mismatch");
        if(row.containsKey("version"))Input.version(row.get("version"));
        if(table.equals("users") && (!(row.get("salt") instanceof String salt) || !salt.matches("[0-9a-f]{32}") || !(row.get("passwordHash") instanceof String hash) || !hash.matches("[0-9a-f]{128}")))throw new IllegalArgumentException("Invalid legacy credential");
        Map<String,Object> values=new LinkedHashMap<>(row);
        if(table.equals("users")) {values.put("credential",AuthenticationService.legacyCredential((String)values.remove("salt"),(String)values.remove("passwordHash")));}
        if(table.equals("idempotency"))values.put("responseText",values.remove("response"));
        if(table.equals("tasks"))values.put("deleted",((Number)values.get("deleted")).intValue()!=0);
        if(table.equals("attachments")) {
            boolean deleted=((Number)values.remove("deleted")).intValue()!=0;values.put("state",deleted?"deleted":"ready");
            Map<String,Object> f=files.get(row.get("id"));if(!deleted && f==null)throw new IllegalArgumentException("Missing import file");
            values.put("storageKey",deleted?null:f.get("key"));values.put("sha256",deleted?null:f.get("sha256"));
        }
        values.replaceAll((k,v)->v instanceof String s?MutationService.utf8(s):v);return values;
    }
    @SuppressWarnings("unchecked") void verify(Map<String,Object> data,Map<String,Map<String,Object>> files) throws IOException {
        Set<String> expectedKeys=new HashSet<>();files.values().forEach(f->expectedKeys.add((String)f.get("key")));
        try(var paths=Files.list(storage.objects)){Set<String> actualKeys=new HashSet<>();for(Path p:paths.toList())actualKeys.add(p.getFileName().toString());if(!actualKeys.equals(expectedKeys))throw new IOException("Foreign import target original refused");}
        for(String table:TABLES)if(db.queryForObject("SELECT count(*) FROM "+table,Long.class)!=((List<?>)data.get(table)).size())throw new IOException("Imported count divergence");
        for(String table:TABLES)for(Map<String,Object> row:(List<Map<String,Object>>)data.get(table)) {
            Map<String,Object> expected=converted(table,row,files);
            String where;Object[] ids;
            switch(table) {
                case "memberships"->{where="trip_id=? AND user_id=?";ids=new Object[]{row.get("tripId"),row.get("userId")};}
                case "idempotency"->{where="actor_id=? AND key=?";ids=new Object[]{row.get("actorId"),row.get("key")};}
                case "invitations"->{where="token_hash=?";ids=new Object[]{row.get("tokenHash")};}
                default->{where="id=?";ids=new Object[]{row.get("id")};}
            }
            Map<String,Object> actual=Sql.one(db,"SELECT * FROM "+table+" WHERE "+where,ids);
            if(table.equals("users") && actual!=null && !Long.valueOf(1).equals(actual.remove("account_version")))
                throw new IOException("Imported account default diverged");
            if(table.equals("reservations") && actual!=null &&
               (actual.remove("cancel_by_local")!=null || actual.remove("cancel_by_zone")!=null))
                throw new IOException("Imported cancellation default diverged");
            if(table.equals("memberships") && actual!=null) {
                if(!Long.valueOf(0).equals(actual.remove("read_through")))throw new IOException("Imported read position diverged");
                if(!Long.valueOf(0).equals(actual.remove("rejoin_after")))throw new IOException("Imported exit default diverged");
                if(!Long.valueOf(1).equals(actual.remove("archive_version")) || !Boolean.FALSE.equals(actual.remove("archived"))
                    || !Boolean.FALSE.equals(actual.remove("departed")))throw new IOException("Imported archive defaults diverged");
                if(((Number)actual.get("version")).longValue()!=1)throw new IOException("Imported membership default diverged");
                actual.remove("version");
            }
            if(table.equals("invitations") && actual!=null) {
                if(!(actual.get("id") instanceof String) || ((Number)actual.get("version")).longValue()!=1 || actual.get("revoked_at")!=null)throw new IOException("Imported invitation defaults diverged");
                if(!(actual.remove("issue_order") instanceof Long order) || order<=0)throw new IOException("Imported invitation order missing");
                actual.remove("id");actual.remove("version");actual.remove("revoked_at");
            }
            if(actual==null || !MutationService.json(Sql.publicRow(actual),true).equals(MutationService.json(expected,true)))throw new IOException("Imported record divergence");
        }
        for(Map<String,Object> row:(List<Map<String,Object>>)data.get("idempotency")) {
            Map<String,Object> actual=Sql.one(db,"SELECT fingerprint,response_text FROM idempotency WHERE actor_id=? AND key=?",row.get("actorId"),row.get("key"));
            if(actual==null || !actual.get("fingerprint").equals(row.get("fingerprint")) || !actual.get("response_text").equals(row.get("response")))throw new IOException("Imported receipt divergence");
        }
        for(Map<String,Object> f:files.values())try(FileChannel c=storage.open((String)f.get("key"),((Number)f.get("size")).longValue())){storage.verify(c,((Number)f.get("size")).longValue(),(String)f.get("sha256"));}
    }
}

// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import jakarta.servlet.http.*;
import java.io.*;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class AttachmentService {
    final JdbcTemplate db;final MutationService mutations;final AuthenticationService auth;
    final ReservationService reservations;final FileStorage storage;
    static final String META="id,reservation_id,name,mime,size,version,created_at";
    AttachmentService(JdbcTemplate db,MutationService mutations,AuthenticationService auth,ReservationService reservations,FileStorage storage) {
        this.db=db;this.mutations=mutations;this.auth=auth;this.reservations=reservations;this.storage=storage;
    }
    void authorize(String trip,String reservation,String actor,String mode,boolean lock) {reservations.get(trip,reservation,actor,mode,lock);}
    Map<String,Object> attachment(String reservation,String id,boolean deleted,boolean share) {
        Map<String,Object> row=Sql.one(db,"SELECT * FROM attachments WHERE reservation_id=? AND id=?"+(share?" FOR SHARE":""),reservation,id);
        if(row==null || !deleted && row.get("state").equals("deleted"))throw DomainFailure.notFound();return row;
    }
    Map<String,Object> metadata(Map<String,Object> row) {
        Map<String,Object> r=new LinkedHashMap<>();for(String f:META.split(","))r.put(f,row.get(f));return Sql.publicRow(r);
    }
    List<Map<String,Object>> list(String reservation,String actor) {
        List<Map<String,Object>> result=new ArrayList<>();
        for(Map<String,Object> row:db.queryForList("SELECT "+META+" FROM attachments WHERE reservation_id=? AND state='ready' ORDER BY created_at,id COLLATE \"C\"",reservation)) {
            Map<String,Object> meta=metadata(row),receipt=Sql.one(db,"SELECT key FROM idempotency WHERE actor_id=? AND resource_type='attachment' AND resource_id=? AND status=201 ORDER BY key COLLATE \"C\" LIMIT 1",actor,row.get("id"));
            meta.put("intentKey",receipt==null?null:receipt.get("key"));result.add(meta);
        }
        return result;
    }
    MutationService.Reply upload(HttpServletRequest request,AuthenticationService.Session session,String trip,String reservation,String path) throws IOException {
        authorize(trip,reservation,session.userId(),"write",false);
        FileValidation.Metadata meta=FileValidation.metadata(request.getHeader("X-File-Name"),request.getHeader("Content-Type"));
        String key=MutationService.key(request.getHeader("Idempotency-Key"));
        if(request.getContentLengthLong()>FileValidation.MAX)throw FileValidation.tooLarge();
        if(!storage.receives.tryAcquire())throw new DomainFailure(429,"UPLOAD_BUSY","동시에 2개까지 전송할 수 있어요. 잠시 후 다시 시도해 주세요.");
        FileStorage.Staged stage=null;
        try {
            stage=storage.receive(request.getInputStream(),request.getContentLengthLong());
            FileValidation.validate(stage.path(),meta.mime());storage.hook.accept("validated");
            FileStorage.Staged received=stage;
            Object raw=Input.map("name",meta.name(),"mime",meta.mime(),"size",received.size(),"sha256",received.sha256());
            String fingerprint=MutationService.fingerprint("POST",path,raw);
            MutationService.Reply result=mutations.transaction(()->{
                mutations.lockKey(session.userId(),key);auth.current(session,true,false);
                authorize(trip,reservation,session.userId(),"write",true);
                MutationService.Reply previous=mutations.previous(session.userId(),key,fingerprint,"POST");
                if(previous!=null)return previous;
                long used=db.queryForObject("SELECT active_bytes FROM storage_usage WHERE id=1 FOR UPDATE",Long.class);
                Sql.one(db,"SELECT id FROM reservations WHERE id=? FOR UPDATE",reservation);
                if(db.queryForObject("SELECT count(*) FROM attachments WHERE reservation_id=? AND state='ready'",Long.class,reservation)>=10)throw new DomainFailure(409,"FILE_LIMIT","예약당 첨부자료는 최대 10개예요.");
                if(used+received.size()>storage.maxBytes)throw new DomainFailure(507,"STORAGE_FULL","저장 공간이 부족해요.");
                String objectKey;
                try {objectKey=storage.promote(received);}catch(IOException e){throw storage.fail();}
                String id=Sql.id();long now=System.currentTimeMillis();
                db.update("INSERT INTO attachments(id,reservation_id,name,mime,size,storage_key,sha256,created_at,state) VALUES(?,?,?,?,?,?,?,?,'ready')",id,reservation,meta.name(),meta.mime(),received.size(),objectKey,received.sha256(),now);
                db.update("UPDATE storage_usage SET active_bytes=active_bytes+? WHERE id=1",received.size());
                MutationService.Reply reply=MutationService.Reply.of(201,Map.of("attachment",metadata(attachment(reservation,id,false,false))),"attachment",id);
                storage.hook.accept("beforeReceipt");mutations.save(session.userId(),key,fingerprint,reply);storage.hook.accept("beforeCommit");return reply;
            });
            storage.hook.accept("afterCommit");
            if(result.replay()) {
                Files.deleteIfExists(received.path());
                return replay(session,trip,reservation,key,fingerprint,result);
            }
            return result;
        } finally {
            // A promoted file is no longer at this stage path. Never unlink an original on uncertain COMMIT.
            if(stage!=null)Files.deleteIfExists(stage.path());storage.receives.release();
        }
    }
    record Opened(Map<String,Object> row,FileChannel channel) implements AutoCloseable {public void close() throws IOException {channel.close();}}
    Opened lockedOpen(AuthenticationService.Session session,String trip,String reservation,String id,boolean replay,String key,String fingerprint) {
        storage.hook.accept("beforeLocks");
        // The transaction can fail after its callback returns; retain ownership until it succeeds.
        FileChannel[] pendingChannel=new FileChannel[1];
        try {
            return mutations.transaction(()->{
                if(key!=null)mutations.lockKey(session.userId(),key);
                auth.current(session,true,false);authorize(trip,reservation,session.userId(),replay?"write":"read",true);
                if(key!=null)mutations.previous(session.userId(),key,fingerprint,"POST");
                Map<String,Object> row=attachment(reservation,id,replay,true);
                if(row.get("state").equals("deleted"))throw DomainFailure.deleted();
                FileChannel c=storage.open((String)row.get("storage_key"),((Number)row.get("size")).longValue());
                pendingChannel[0]=c;
                auth.current(session,true,false);storage.healthy();return new Opened(row,c);
            });
        } catch(RuntimeException|Error failure) {
            if(pendingChannel[0]!=null)try{pendingChannel[0].close();}catch(IOException cleanup){failure.addSuppressed(cleanup);}
            throw failure;
        }
    }
    MutationService.Reply replay(AuthenticationService.Session session,String trip,String reservation,String key,String fingerprint,MutationService.Reply previous) throws IOException {
        contentPermit();
        try(Opened opened=lockedOpen(session,trip,reservation,previous.id(),true,key,fingerprint)) {
            storage.hook.accept("afterOpen");Map<String,Object> row=opened.row();
            storage.verify(opened.channel(),((Number)row.get("size")).longValue(),(String)row.get("sha256"));
            return mutations.transaction(()->{
                mutations.lockKey(session.userId(),key);auth.current(session,true,false);authorize(trip,reservation,session.userId(),"write",true);
                MutationService.Reply current=mutations.previous(session.userId(),key,fingerprint,"POST");
                Map<String,Object> latest=attachment(reservation,previous.id(),true,true);
                if(latest.get("state").equals("deleted"))throw DomainFailure.deleted();
                for(String f:List.of("id","version","storage_key","size","sha256"))if(!Objects.equals(latest.get(f),row.get(f)))throw storage.fail();
                storage.healthy();return current;
            });
        } finally {storage.contents.release();}
    }
    void contentPermit() {if(!storage.contents.tryAcquire())throw new DomainFailure(429,"CONTENT_BUSY","자료 요청이 많아요. 잠시 후 다시 시도해 주세요.");}
    void content(HttpServletRequest request,HttpServletResponse response,AuthenticationService.Session session,String trip,String reservation,String id) throws IOException {
        boolean preadmitted=Boolean.TRUE.equals(request.getAttribute("yeomoa.contentPermit"));
        if(!preadmitted)contentPermit();
        try(Opened opened=lockedOpen(session,trip,reservation,id,false,null,null)) {
            storage.hook.accept("afterOpen");Map<String,Object> row=opened.row();long size=((Number)row.get("size")).longValue();
            Range range=range(request.getHeader("Range"),size);
            boolean head=request.getMethod().equals("HEAD");
            if(!head && (range==null || range.valid()))storage.verify(opened.channel(),size,(String)row.get("sha256"));
            storage.healthy();
            WebConfiguration.RequestBudget.checkCurrent();
            boolean download="1".equals(request.getParameter("download"));String mime=(String)row.get("mime");
            response.setHeader("Content-Type",mime);response.setHeader("Cache-Control","private, no-store");response.setHeader("Content-Disposition",disposition((String)row.get("name"),download));response.setHeader("Accept-Ranges","bytes");
            if(mime.equals("application/pdf") && !download) {
                response.setHeader("X-Frame-Options","SAMEORIGIN");response.setHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'self'; sandbox allow-same-origin");
            } else response.setHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'none'; sandbox");
            if(range!=null && !range.valid()) {response.setStatus(416);response.setHeader("Content-Range","bytes */"+size);response.setContentLengthLong(0);return;}
            long start=range==null?0:range.start(),end=range==null?size-1:range.end();
            response.setStatus(range==null?200:206);response.setContentLengthLong(end-start+1);
            if(range!=null)response.setHeader("Content-Range","bytes "+start+"-"+end+"/"+size);
            if(head)return;
            storage.hook.accept("beforeStream");
            FileChannel c=opened.channel();c.position(start);ByteBuffer buffer=ByteBuffer.allocate(65536);long left=end-start+1;
            var output=response.getOutputStream();
            while(left>0) {
                WebConfiguration.RequestBudget.checkCurrent();
                buffer.clear();buffer.limit((int)Math.min(buffer.capacity(),left));int n;
                try {n=c.read(buffer);if(n<0)throw new EOFException();}catch(IOException e){storage.degraded.set(true);throw e;}
                output.write(buffer.array(),0,n);left-=n;
            }
        } finally {if(!preadmitted)storage.contents.release();}
    }
    MutationService.Reply delete(AuthenticationService.Session session,String trip,String reservation,String id,String path,String key,Object raw) {
        Map<String,Object> b=Input.object(raw,List.of("version"));long version=Input.version(b.get("version"));
        MutationService.Reply result=mutations.mutate(session,key,"DELETE",path,raw,()->{authorize(trip,reservation,session.userId(),"write",true);attachment(reservation,id,true,false);},()->{
            db.queryForObject("SELECT active_bytes FROM storage_usage WHERE id=1 FOR UPDATE",Long.class);
            Sql.one(db,"SELECT id FROM reservations WHERE id=? FOR UPDATE",reservation);
            Map<String,Object> a=Sql.one(db,"SELECT * FROM attachments WHERE id=? AND reservation_id=? FOR UPDATE",id,reservation);
            if(a==null || a.get("state").equals("deleted"))throw DomainFailure.notFound();
            Input.changed(db.update("UPDATE attachments SET state='deleted',name=NULL,mime=NULL,size=NULL,storage_key=NULL,sha256=NULL,version=version+1 WHERE id=? AND version=? AND state='ready' AND version<9007199254740991",id,version));
            db.update("UPDATE storage_usage SET active_bytes=active_bytes-? WHERE id=1",a.get("size"));
            db.update("UPDATE idempotency SET response_text=? WHERE resource_type='attachment' AND resource_id=? AND status=201",MutationService.json(Map.of("deleted",true)),id);
            db.update("INSERT INTO file_garbage VALUES(?,?)",a.get("storage_key"),System.currentTimeMillis());storage.hook.accept("deleteBeforeReceipt");
            return MutationService.Reply.of(200,Map.of("deleted",true),"attachment",id);
        });
        storage.drainGarbage();return result;
    }
    record Range(long start,long end,boolean valid) {}
    static Range range(String header,long size) {
        if(header==null || header.isEmpty())return null;
        var m=java.util.regex.Pattern.compile("bytes=([0-9]*)-([0-9]*)").matcher(header);
        if(!m.matches() || m.group(1).isEmpty() && m.group(2).isEmpty())return new Range(0,0,false);
        try {
            long start,end;
            if(m.group(1).isEmpty()) {long suffix=Long.parseLong(m.group(2));if(suffix<1 || suffix>9007199254740991L)return new Range(0,0,false);start=Math.max(0,size-suffix);end=size-1;}
            else {start=Long.parseLong(m.group(1));end=m.group(2).isEmpty()?size-1:Long.parseLong(m.group(2));}
            return new Range(start,Math.min(end,size-1),start<=9007199254740991L && end<=9007199254740991L && start<size && end>=start);
        } catch(NumberFormatException e) {return new Range(0,0,false);}
    }
    static String disposition(String name,boolean download) {
        String ascii=name.replaceAll("[^A-Za-z0-9._ -]","_").replaceFirst("^[ .]+","");if(ascii.isEmpty())ascii="attachment";
        String encoded=URLEncoder.encode(name,StandardCharsets.UTF_8).replace("+","%20").replace("*","%2A");
        return (download?"attachment":"inline")+"; filename=\""+ascii+"\"; filename*=UTF-8''"+encoded;
    }
}

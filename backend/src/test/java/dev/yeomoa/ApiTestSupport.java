package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

abstract class ApiTestSupport {
    static final class CommitFaults {static final AtomicBoolean acknowledgementLost=new AtomicBoolean();}
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    @Autowired FileStorage storage;
    @Autowired MutationService mutations;
    @Autowired PreparationService tasks;
    @Autowired StaticAssets assets;
    @Autowired LegacyImport importer;
    @Autowired @org.springframework.beans.factory.annotation.Qualifier("security") org.springframework.boot.web.servlet.FilterRegistrationBean<?> admission;
    final JsonMapper json=JsonMapper.builder().build();
    String origin() {return "http://127.0.0.1:"+port;}
    @BeforeEach void reset() throws Exception {
        if(!System.getenv("YEOMOA_JDBC_URL").endsWith("/yeomoa_test") || !System.getenv("YEOMOA_NAMESPACE").endsWith("-test"))throw new IllegalStateException("Dedicated synthetic test target required");
        storage.hook=p->{};auth.hook=p->{};CommitFaults.acknowledgementLost.set(false);storage.keySource=FileStorage::randomKey;storage.degraded.set(false);storage.hashBudgetNanos=TimeUnit.SECONDS.toNanos(5);
        if(admission!=null)((WebConfiguration.Admission)admission.getFilter()).requestBudgetNanos=WebConfiguration.RequestBudget.DEFAULT_NANOS;
        db.execute("TRUNCATE users,trips CASCADE");db.execute("TRUNCATE import_runs,file_garbage");db.update("UPDATE storage_usage SET active_bytes=0");
        for(Path dir:List.of(storage.objects,storage.stages))try(var list=Files.list(dir)){for(Path p:list.toList())Files.delete(p);}
    }
    record Result(int status,Map<String,Object> data,byte[] bytes,HttpHeaders headers) {
        @SuppressWarnings("unchecked") Map<String,Object> item(String key) {return (Map<String,Object>)data.get(key);}
        String id(String key) {return (String)item(key).get("id");}
    }
    class Client {
        final HttpClient http;
        Client() {http=HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(3)).build();}
        Client(String local) throws Exception {http=HttpClient.newBuilder().localAddress(InetAddress.getByName(local)).connectTimeout(java.time.Duration.ofSeconds(3)).build();}
        String cookie="",csrf="",id;
        Result call(String method,String path,Object body,String key,Map<String,String> overrides) throws Exception {
            byte[] bytes=body==null?new byte[0]:body instanceof byte[] b?b:MutationService.json(body).getBytes(StandardCharsets.UTF_8);
            Map<String,String> headers=new LinkedHashMap<>(Map.of("Origin",origin(),"Cookie",cookie,"X-CSRF-Token",csrf));
            if(body!=null)headers.put("Content-Type",body instanceof byte[]?"image/png":"application/json");if(key!=null)headers.put("Idempotency-Key",key);headers.putAll(overrides);
            HttpRequest.Builder b=HttpRequest.newBuilder(URI.create(origin()+path)).timeout(java.time.Duration.ofSeconds(10)).method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofByteArray(bytes));headers.forEach(b::header);
            HttpResponse<byte[]> response=http.send(b.build(),HttpResponse.BodyHandlers.ofByteArray());
            response.headers().firstValue("set-cookie").ifPresent(c->cookie=c.split(";")[0]);
            Map<String,Object> parsed=new LinkedHashMap<>();if(response.body().length>0 && response.headers().firstValue("content-type").orElse("").contains("application/json"))parsed=json.readValue(response.body(),Map.class);
            if(parsed.get("csrf") instanceof String s)csrf=s;
            return new Result(response.statusCode(),parsed,response.body(),response.headers());
        }
        Result get(String path) throws Exception {return call("GET",path,null,null,Map.of());}
        Result write(String method,String path,Object body,String key) throws Exception {return call(method,path,body,key,Map.of());}
        Result write(String method,String path,Object body) throws Exception {return write(method,path,body,Sql.id());}
        Result upload(String path,byte[] bytes,String key,String mime,String name) throws Exception {return call("POST",path,bytes,key,Map.of("Content-Type",mime,"X-File-Name",URLEncoder.encode(name,StandardCharsets.UTF_8).replace("+","%20")));}
    }
    Map<String,Object> expense(String payer, List<String> participants, String currency, Object amount, int version) {
        return Input.map("title","저녁 식사","spentOn","2026-03-14","category","food","payerId",payer,
            "participantIds",participants,"currency",currency,"amount",amount,"version",version);
    }
    @SuppressWarnings("unchecked")
    List<Map<String,Object>> rows(Map<String,Object> data,String key) {
        return (List<Map<String,Object>>)data.get(key);
    }

    Client actor(String role,String trip) throws Exception {
        Client c=new Client();c.id=Sql.id();String raw=auth.token();c.cookie="yeomoa_session="+raw;c.csrf=auth.token();
        db.update("INSERT INTO users VALUES(?,?,?,?)",c.id,"u"+c.id,c.id,auth.dummy);
        db.update("INSERT INTO sessions VALUES(?,?,?,?)",AuthenticationService.digest(raw),c.id,c.csrf,System.currentTimeMillis()+3600000);
        if(trip!=null)db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,?)",trip,c.id,role);return c;
    }
    final Map<String,Object> tripBody=Input.map("name","가상 여행","destination","가상 도시","startDate",null,"endDate",null);
    final Map<String,Object> taskBody=Input.map("name","가상 준비","status","todo","scope","shared","dueDate",null,"assigneeId",null);
    Map<String,Object> plan(long version,String day,String title) {return Input.map("version",version,"day",day,"title",title,"placeId",null,"localTime",null,"zone",null,"durationMinutes",null);}
    @SuppressWarnings("unchecked") List<Map<String,Object>> plans(Client c,String path) throws Exception {return (List<Map<String,Object>>)c.get(path).data().get("entries");}
    String planId(Client c,String path,int index) throws Exception {return (String)plans(c,path).get(index).get("id");}
    static byte[] overflowPng() throws IOException {
        // A tiny compressed stream must never satisfy a declared pass whose byte count exceeds long.
        return png(1_073_753_409L,2_147_460_478L,16,6,0,new byte[64_878]);
    }
    static byte[] png(long width,long height,int depth,int color,int interlace,byte[] decoded) throws IOException {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);
        out.write(HexFormat.of().parseHex("89504e470d0a1a0a"));ByteArrayOutputStream header=new ByteArrayOutputStream();DataOutputStream h=new DataOutputStream(header);
        h.writeInt((int)width);h.writeInt((int)height);h.write(new byte[]{(byte)depth,(byte)color,0,0,(byte)interlace});pngChunk(out,"IHDR",header.toByteArray());
        if(color==3)pngChunk(out,"PLTE",new byte[]{0,0,0});
        ByteArrayOutputStream compressed=new ByteArrayOutputStream();try(var deflate=new java.util.zip.DeflaterOutputStream(compressed)){deflate.write(decoded);}
        pngChunk(out,"IDAT",compressed.toByteArray());pngChunk(out,"IEND",new byte[0]);return bytes.toByteArray();
    }
    static void pngChunk(DataOutputStream out,String type,byte[] bytes) throws IOException {
        byte[] name=type.getBytes(StandardCharsets.US_ASCII);out.writeInt(bytes.length);out.write(name);out.write(bytes);
        java.util.zip.CRC32 crc=new java.util.zip.CRC32();crc.update(name);crc.update(bytes);out.writeInt((int)crc.getValue());
    }
    Socket heldJson(Client c,String path,int size,String key) throws Exception {
        Socket socket=new Socket("127.0.0.1",port);socket.setSoTimeout(5000);
        String headers="POST "+path+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\nOrigin: "+origin()+"\r\nCookie: "+c.cookie+"\r\nX-CSRF-Token: "+c.csrf+"\r\nIdempotency-Key: "+key+"\r\nContent-Type: application/json\r\nContent-Length: "+size+"\r\nConnection: close\r\n\r\n";
        socket.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));socket.getOutputStream().flush();return socket;
    }
    String trip(Client c) throws Exception {Result r=c.write("POST","/api/trips",tripBody);assertEquals(201,r.status(),r.data().toString());return r.id("trip");}
    String reservation(Client c,String trip) throws Exception {Result r=c.write("POST","/api/trips/"+trip+"/reservations",Map.of("title","가상 예약","type","stay"));assertEquals(201,r.status(),r.data().toString());return r.id("reservation");}
    String path(String trip,String reservation) {return "/api/trips/"+trip+"/reservations/"+reservation+"/attachments";}
    static Map<String,Object> with(Map<String,Object> source,Object... pairs) {Map<String,Object> m=new LinkedHashMap<>(source);m.putAll(Input.map(pairs));return m;}

}

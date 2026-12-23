// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class MutationService {
    final JdbcTemplate db;
    final TransactionTemplate transactions;
    final AuthenticationService authentication;
    final TripService trips;
    MutationService(JdbcTemplate db, PlatformTransactionManager manager, AuthenticationService authentication, TripService trips) {
        this.db=db; this.transactions=new TransactionTemplate(manager);
        this.transactions.setIsolationLevel(2); this.transactions.setTimeout(3);
        this.authentication=authentication; this.trips=trips;
    }
    <T> T transaction(Supplier<T> work) {
        WebConfiguration.RequestBudget.checkCurrent();
        return transactions.execute(status -> {
            WebConfiguration.RequestBudget.checkCurrent();
            T result=work.get();WebConfiguration.RequestBudget.checkCurrent();return result;
        });
    }
    void lockKey(String actor, String key) {
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,actor+":"+key);
    }
    static String key(String key) {
        if(key==null || !key.matches("[a-zA-Z0-9_-]{16,100}")) throw new DomainFailure(400,"IDEMPOTENCY_KEY","변경 요청의 재시도 키가 필요해요.");
        return key;
    }
    Reply mutate(AuthenticationService.Session session, String key, String method, String path, Object raw,
                 Runnable authorize, Supplier<Reply> action) {
        key(key); String fingerprint=fingerprint(method,path,raw);
        return transaction(() -> {
            lockKey(session.userId(),key);
            authentication.current(session,true,false);
            authorize.run();
            Reply previous=previous(session.userId(),key,fingerprint,method);
            if(previous!=null) return previous;
            WebConfiguration.RequestBudget.checkCurrent();
            Reply result=action.get();
            save(session.userId(),key,fingerprint,result);
            return result;
        });
    }
    Reply previous(String actor, String key, String fingerprint, String method) {
        Map<String,Object> p=Sql.one(db,"SELECT * FROM idempotency WHERE actor_id=? AND key=?",actor,key);
        if(p==null) return null;
        if(!p.get("fingerprint").equals(fingerprint)) throw new DomainFailure(409,"IDEMPOTENCY_CONFLICT","같은 재시도 키로 다른 내용을 저장할 수 없어요.");
        String type=(String)p.get("resource_type"), id=(String)p.get("resource_id");
        authorizeResource(actor,type,id,method);
        String text=(String)p.get("response_text");
        // Solo deletion scrubs stored trip response bodies. The receipt still proves completion.
        if(type.equals("trip-exit"))text=json(Map.of("left",true));
        if(type.equals("profile"))text=json(Map.of("user",authentication.user(actor)));
        if(type.equals("invitation"))text=trips.replayInvitation(actor,text);
        if(type.equals("member-role"))text=trips.replayMemberRole(id,actor,text);
        if(type.equals("membership"))text=json(Input.map("tripId",id,"role",trips.member(id,actor,"read",true)));
        return new Reply(((Number)p.get("status")).intValue(),text,type,id,true);
    }
    void authorizeResource(String actor,String type,String id,String method) {
        switch(type) {
            case "profile" -> { if (!actor.equals(id)) throw DomainFailure.notFound(); }
            case "trip-deletion", "trip-exit" -> { /* Actor-scoped receipts return only a completion flag. */ }
            case "history-read", "archive", "atlas", "admin-transfer" -> trips.member(id,actor,"read",true);
            case "itinerary", "expenses", "task-template" -> trips.member(id,actor,"write",true);
            case "place" -> {
                Map<String,Object> row=Sql.one(db,"SELECT trip_id,deleted FROM places WHERE id=?",id);
                if(row==null)throw DomainFailure.notFound();
                trips.member((String)row.get("trip_id"),actor,"write",true);
                if(Boolean.TRUE.equals(row.get("deleted")) && !method.equals("DELETE"))throw DomainFailure.notFound();
            }
            case "invitation", "invitation-revocation", "member-role", "member-removal" -> trips.member(id,actor,"admin",true);
            case "trip", "membership" -> trips.member(id,actor,type.equals("membership") ? "read" : "write",true);
            case "task" -> {
                Map<String,Object> row=Sql.one(db,"SELECT trip_id,creator_id,scope FROM tasks WHERE id=?",id);
                if(row==null) throw DomainFailure.notFound();
                trips.member((String)row.get("trip_id"),actor,"write",true);
                if(row.get("scope").equals("private") && !row.get("creator_id").equals(actor)) throw DomainFailure.notFound();
            }
            case "reservation", "attachment" -> {
                Map<String,Object> row=Sql.one(db,type.equals("reservation") ? "SELECT trip_id FROM reservations WHERE id=?" :
                    "SELECT r.trip_id,a.state FROM attachments a JOIN reservations r ON r.id=a.reservation_id WHERE a.id=?",id);
                if(row==null) throw DomainFailure.notFound();
                trips.member((String)row.get("trip_id"),actor,"write",true);
                if(type.equals("attachment") && row.get("state").equals("deleted") && !method.equals("DELETE")) throw DomainFailure.deleted();
            }
            default -> throw DomainFailure.notFound();
        }
    }
    void save(String actor,String key,String fingerprint,Reply r) {
        String stored = switch (r.type()) {
            case "profile" -> "{}"; // reloaded from the active account on replay
            case "member-role" -> json(Map.of("member",Map.of("id",TripService.roleTarget(r.text()))));
            default -> r.text();
        };
        db.update("INSERT INTO idempotency VALUES(?,?,?,?,?,?,?)",actor,key,fingerprint,r.status(),stored,r.type(),r.id());
    }
    static String fingerprint(String method,String path,Object body) {
        return sha(json(Arrays.asList(method,path,body),true).getBytes(StandardCharsets.UTF_8));
    }
    static String sha(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    static String json(Object value) { return json(value,false); }
    // JSON.stringify uses UTF16 sorting and does not escape HTML, slashes or valid Unicode pairs.
    static String json(Object value,boolean canonical) {
        if(value==null) return "null";
        if(value instanceof String s) return quote(s);
        if(value instanceof Boolean) return value.toString();
        if(value instanceof Number n) {
            double d=n.doubleValue();
            if(!Double.isFinite(d)) return "null";
            if(d==0) return "0";
            if(d==Math.rint(d) && Math.abs(d)<1e21) return new java.math.BigDecimal(d).toBigInteger().toString();
            return Double.toString(d).replace("E-","e-").replace("E","e+").replace(".0e","e");
        }
        if(value instanceof Map<?,?> map) {
            List<String> keys=map.keySet().stream().map(Object::toString).collect(java.util.stream.Collectors.toCollection(ArrayList::new));
            if(canonical) Collections.sort(keys);
            List<String> indices=keys.stream().filter(MutationService::arrayIndex).sorted(Comparator.comparingLong(Long::parseLong)).toList();
            keys.removeAll(indices); keys.addAll(0,indices);
            return "{"+String.join(",",keys.stream().map(k->quote(k)+":"+json(map.get(k),canonical)).toList())+"}";
        }
        if(value instanceof Collection<?> list) return "["+String.join(",",list.stream().map(v->json(v,canonical)).toList())+"]";
        throw new IllegalArgumentException("Non JSON value");
    }
    private static boolean arrayIndex(String s) {
        if(!s.matches("0|[1-9][0-9]{0,9}")) return false;
        return Long.parseLong(s)<4294967295L;
    }
    static String quote(String s) {
        StringBuilder b=new StringBuilder("\"");
        for(int i=0;i<s.length();i++) {
            char c=s.charAt(i);
            switch(c) {
                case '"' -> b.append("\\\""); case '\\' -> b.append("\\\\");
                case '\b' -> b.append("\\b"); case '\f' -> b.append("\\f"); case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r"); case '\t' -> b.append("\\t");
                default -> {
                    if(Character.isHighSurrogate(c) && i+1<s.length() && Character.isLowSurrogate(s.charAt(i+1))) b.append(c).append(s.charAt(++i));
                    else if(c<32 || Character.isSurrogate(c)) b.append(String.format("\\u%04x",(int)c));
                    else b.append(c);
                }
            }
        }
        return b.append('"').toString();
    }
    static String utf8(String text) {
        if(text==null) return null;
        StringBuilder out=new StringBuilder();
        for(int i=0;i<text.length();i++) {
            char c=text.charAt(i);
            if(Character.isHighSurrogate(c) && i+1<text.length() && Character.isLowSurrogate(text.charAt(i+1))) out.append(c).append(text.charAt(++i));
            else out.append(Character.isSurrogate(c) ? '\ufffd' : c);
        }
        return out.toString();
    }
    record Reply(int status,String text,String type,String id,boolean replay) {
        static Reply of(int status,Object body,String type,String id) { return new Reply(status,json(body),type,id,false); }
    }
}

final class Sql {
    private Sql() {}
    static Map<String,Object> one(JdbcTemplate db,String sql,Object... args) {
        List<Map<String,Object>> rows=db.queryForList(sql,args); return rows.isEmpty()?null:rows.getFirst();
    }
    static Map<String,Object> publicRow(Map<String,Object> row) {
        Map<String,Object> result=new LinkedHashMap<>();
        row.forEach((key,value)->{
            StringBuilder camel=new StringBuilder(); boolean upper=false;
            for(char c:key.toCharArray()) { if(c=='_') upper=true; else {camel.append(upper?Character.toUpperCase(c):c);upper=false;} }
            result.put(camel.toString(),value);
        });
        return result;
    }
    static String id() {return UUID.randomUUID().toString();}
}

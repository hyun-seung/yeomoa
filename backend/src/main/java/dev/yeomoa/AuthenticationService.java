// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.Semaphore;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.scrypt.SCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AuthenticationService {
    final JdbcTemplate db;
    final TransactionTemplate transactions;
    final SCryptPasswordEncoder passwords=new SCryptPasswordEncoder(32768,8,1,64,32);
    final Semaphore passwordSlots=new Semaphore(4);
    final SecureRandom random=new SecureRandom();
    final java.util.concurrent.atomic.AtomicLong lookups=new java.util.concurrent.atomic.AtomicLong();
    volatile java.util.function.Consumer<String> hook=point->{};
    final String dummy=legacyCredential("0".repeat(32),"0".repeat(128));
    AuthenticationService(JdbcTemplate db,PlatformTransactionManager manager) {this.db=db;transactions=new TransactionTemplate(manager);}
    record Session(String hash,String userId,String csrf,long expiry) {}
    record Login(Map<String,Object> body,String cookie) {}
    String token() {byte[] b=new byte[32]; random.nextBytes(b);return Base64.getUrlEncoder().withoutPadding().encodeToString(b);}
    static String digest(String s) {return MutationService.sha(s.getBytes(StandardCharsets.UTF_8));}
    static String legacyCredential(String salt,String hexHash) {
        return "$f0801$"+Base64.getEncoder().encodeToString(salt.getBytes(StandardCharsets.UTF_8))+"$"+Base64.getEncoder().encodeToString(HexFormat.of().parseHex(hexHash));
    }
    Session find(HttpServletRequest request) {
        String cookie=request.getHeader("Cookie");
        if(cookie==null) return null;
        for(String part:cookie.split(";")) {
            if(part.trim().startsWith("yeomoa_session=")) {
                String raw=part.trim().substring(15);
                if(!raw.matches("[A-Za-z0-9_-]{43}")) return null;
                return lookup(digest(raw),false,false);
            }
        }
        return null;
    }
    Session lookup(String hash,boolean lock,boolean update) {
        lookups.incrementAndGet();
        Map<String,Object> r=Sql.one(db,"SELECT * FROM sessions WHERE token_hash=?"+(lock ? update?" FOR UPDATE":" FOR SHARE":""),hash);
        if(r==null || ((Number)r.get("expires_at")).longValue()<=System.currentTimeMillis()) return null;
        return new Session(hash,(String)r.get("user_id"),(String)r.get("csrf"),((Number)r.get("expires_at")).longValue());
    }
    Session current(Session old,boolean lock,boolean update) {
        Session s=old==null?null:lookup(old.hash(),lock,update);
        if(s==null || !Objects.equals(s.userId(),old.userId()) || !s.csrf().equals(old.csrf())) throw DomainFailure.expired();
        return s;
    }
    void csrf(HttpServletRequest request,Session s) {
        if(s==null) throw DomainFailure.expired();
        String supplied=request.getHeader("X-CSRF-Token");
        if(supplied==null || !supplied.matches("[A-Za-z0-9_-]{43}") || !MessageDigest.isEqual(supplied.getBytes(StandardCharsets.UTF_8),s.csrf().getBytes(StandardCharsets.UTF_8)))
            throw new DomainFailure(403,"CSRF","보안 확인에 실패했어요. 페이지를 새로고침해 주세요.");
    }
    Map<String,Object> user(String id) {
        if(id==null) return null;
        Map<String,Object> u=Sql.one(db,"SELECT id,username,display_name,account_version FROM users WHERE id=?",id);
        return u==null?null:Sql.publicRow(u);
    }
    Login session(Session existing) {
        return transactions.execute(status -> {
            if(existing!=null) {
                Session s=current(existing,true,false);
                return new Login(Input.map("user",user(s.userId()),"csrf",s.csrf()),null);
            }
            return newSession(null,null);
        });
    }
    Login newSession(String actor,String oldHash) {
        if(oldHash!=null) db.update("DELETE FROM sessions WHERE token_hash=?",oldHash);
        db.update("DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? ORDER BY token_hash FOR UPDATE SKIP LOCKED LIMIT 100)",System.currentTimeMillis());
        String raw=token(),csrf=token(); int seconds=actor==null?3600:604800;
        db.update("INSERT INTO sessions VALUES(?,?,?,?)",digest(raw),actor,csrf,System.currentTimeMillis()+seconds*1000L);
        return new Login(Input.map("user",user(actor),"csrf",csrf),cookie(raw,seconds));
    }
    Login authenticate(Session session,Object body,boolean register) {
        Map<String,Object> b=Input.object(body,register?List.of("username","password","displayName"):List.of("username","password"));
        if(!(b.get("username") instanceof String name) || !name.matches("[a-zA-Z0-9_-]{3,40}")) throw new DomainFailure(400,"INVALID_USERNAME","아이디는 영문·숫자·밑줄·하이픈 3~40자로 입력해 주세요.");
        String username=((String)b.get("username")).toLowerCase(Locale.ROOT);
        if(!(b.get("password") instanceof String p) || p.length()<10 || p.length()>128) throw new DomainFailure(400,"INVALID_PASSWORD","비밀번호는 10~128자로 입력해 주세요.");
        String password=MutationService.utf8((String)b.get("password"));
        String display=register?Input.text(b.get("displayName"),"표시 이름",30):null;
        if(!passwordSlots.tryAcquire()) throw new DomainFailure(429,"AUTH_BUSY","로그인 요청이 많아요. 잠시 후 다시 시도해 주세요.");
        try {
            Map<String,Object> found=register?null:Sql.one(db,"SELECT id,credential FROM users WHERE username=?",username);
            String encoded=register?passwords.encode(password):null;
            if(!register && (!passwords.matches(password,found==null?dummy:(String)found.get("credential")) || found==null)) throw new DomainFailure(401,"INVALID_CREDENTIALS","아이디 또는 비밀번호를 확인해 주세요.");
            hook.accept("passwordComplete");
            return transactions.execute(status -> {
                // A concurrent rotation or withdrawal must supersede an already verified old password.
                if (!register && Sql.one(db,"SELECT id FROM users WHERE id=? AND credential=? FOR SHARE",
                        found.get("id"),found.get("credential")) == null)
                    throw new DomainFailure(401,"INVALID_CREDENTIALS","아이디 또는 비밀번호를 확인해 주세요.");
                current(session,true,true); // UPDATE from the outset: never upgrade a reader's session SHARE lock.
                String id;
                if(register) {
                    id=Sql.id();
                    int n=db.update("INSERT INTO users VALUES(?,?,?,?) ON CONFLICT(username) DO NOTHING",id,username,display,encoded);
                    if(n==0) throw new DomainFailure(409,"USERNAME_TAKEN","이미 사용 중인 아이디예요. 가입을 시도했다면 로그인을 확인해 주세요.");
                } else id=(String)found.get("id");
                return newSession(id,session.hash());
            });
        } finally {passwordSlots.release();}
    }
    void logout(Session session,Object body) {
        Input.object(body,List.of());
        transactions.executeWithoutResult(status->{current(session,true,true);db.update("DELETE FROM sessions WHERE token_hash=?",session.hash());});
    }
    static String cookie(String raw,int seconds) {return "yeomoa_session="+raw+"; Path=/; HttpOnly; SameSite=Strict; Max-Age="+seconds;}
}

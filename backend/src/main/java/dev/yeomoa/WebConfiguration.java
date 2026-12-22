// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;

@Configuration
public class WebConfiguration {
    record MapsSettings(boolean enabled,String browserKey,String mapId,boolean activationReady,String termsUrl,String privacyUrl) {
        boolean ready() {return enabled && activationReady && browserKey.matches("[A-Za-z0-9_-]{20,200}") && mapId.matches("[a-fA-F0-9]{8,64}") && !mapId.equals("DEMO_MAP_ID") && publicUrl(termsUrl) && publicUrl(privacyUrl);}
        static boolean publicUrl(String value) {try {java.net.URI uri=java.net.URI.create(value);return "https".equals(uri.getScheme()) && uri.getHost()!=null && uri.getUserInfo()==null;}catch(IllegalArgumentException e){return false;}}
        Map<String,Object> client() {return ready()?Map.of("enabled",true,"browserKey",browserKey,"mapId",mapId,"termsUrl",termsUrl,"privacyUrl",privacyUrl):Map.of("enabled",false);}
    }
    @Bean MapsSettings mapsSettings(@Value("${yeomoa.maps.enabled}") boolean enabled,@Value("${yeomoa.maps.browser-key}") String key,@Value("${yeomoa.maps.map-id}") String mapId,@Value("${yeomoa.maps.activation-ready}") boolean ready,@Value("${yeomoa.maps.terms-url}") String terms,@Value("${yeomoa.maps.privacy-url}") String privacy) {return new MapsSettings(enabled,key,mapId,ready,terms,privacy);}
    @Bean static org.springframework.beans.factory.config.BeanPostProcessor transactionDeadline() {
        return new org.springframework.beans.factory.config.BeanPostProcessor() {
            @Override public Object postProcessAfterInitialization(Object bean,String name) {
                if(bean instanceof org.springframework.transaction.ConfigurableTransactionManager manager)manager.addListener(new org.springframework.transaction.TransactionExecutionListener() {
                    @Override public void beforeBegin(org.springframework.transaction.TransactionExecution transaction) {RequestBudget.checkCurrent();}
                    @Override public void afterBegin(org.springframework.transaction.TransactionExecution transaction,Throwable failure) {
                        RequestBudget budget=RequestBudget.current.get();
                        if(failure==null && budget!=null)org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(new org.springframework.transaction.support.TransactionSynchronization() {
                            @Override public void beforeCommit(boolean readOnly) {budget.check();}
                        });
                    }
                });
                return bean;
            }
        };
    }
    @Bean WebServerFactoryCustomizer<TomcatServletWebServerFactory> requestLimits() {
        return factory->factory.addConnectorCustomizers(connector->{
            connector.setProperty("disableUploadTimeout","false");
            connector.setProperty("connectionUploadTimeout","60000");
            connector.setProperty("maxHeaderCount","40");
            connector.setProperty("maxSwallowSize","0");
        });
    }
    @Bean(initMethod="migrate") Flyway schema(DataSource datasource) {
        return Flyway.configure().dataSource(datasource).locations("classpath:db/migration").cleanDisabled(true).load();
    }
    @Bean(destroyMethod="close") FileStorage storage(Flyway schema,JdbcTemplate db,
        @Value("${yeomoa.storage.root}") Path root,@Value("${yeomoa.storage.namespace}") String namespace,
        @Value("${yeomoa.storage.max-bytes}") long max,@Value("${yeomoa.storage.min-free-bytes}") long free) throws IOException {
        if(System.getenv("YEOMOA_IMPORT_MANIFEST")==null && db.queryForObject("SELECT count(*) FROM import_runs WHERE phase<>'complete'",Long.class)>0)throw new IOException("Incomplete offline import refuses web startup");
        return new FileStorage(root,namespace,max,free,db);
    }
    @Bean FilterRegistrationBean<Filter> security(AuthenticationService auth,FileStorage storage,MapsSettings maps) {
        Admission admission=new Admission(auth,storage,maps);FilterRegistrationBean<Filter> registration=new FilterRegistrationBean<>(admission);registration.setOrder(-100);
        registration.setAsyncSupported(true);registration.setDispatcherTypes(DispatcherType.REQUEST,DispatcherType.ASYNC);return registration;
    }
    static final class RequestBudget {
        static final String ATTRIBUTE="yeomoa.requestBudget";
        static final long DEFAULT_NANOS=TimeUnit.SECONDS.toNanos(70);
        static final ThreadLocal<RequestBudget> current=new ThreadLocal<>();
        final long until;volatile boolean aborted;
        RequestBudget(long nanos) {until=System.nanoTime()+nanos;}
        long remaining() {return until-System.nanoTime();}
        void check() {if(aborted || remaining()<=0)throw timeout();}
        static void checkCurrent() {RequestBudget b=current.get();if(b!=null)b.check();}
        static DomainFailure timeout() {return new DomainFailure(408,"REQUEST_TIMEOUT","요청 시간이 초과되었어요. 다시 시도해 주세요.");}
    }
    static final class Admission implements Filter {
        final AuthenticationService auth;final FileStorage storage;final MapsSettings maps;final Limiter limiter=new Limiter();
        volatile long requestBudgetNanos=RequestBudget.DEFAULT_NANOS;
        Admission(AuthenticationService auth,FileStorage storage,MapsSettings maps) {this.auth=auth;this.storage=storage;this.maps=maps;}
        @Override public void doFilter(ServletRequest input,ServletResponse output,FilterChain chain) throws IOException,ServletException {
            HttpServletRequest request=(HttpServletRequest)input;HttpServletResponse response=(HttpServletResponse)output;
            request.setAttribute("yeomoa.response",response);
            response.setHeader("X-Content-Type-Options","nosniff");response.setHeader("Referrer-Policy","no-referrer");response.setHeader("X-Frame-Options","DENY");
            response.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
            if(maps.ready() && List.of("/","/index.html").contains(request.getRequestURI()) && List.of("GET","HEAD").contains(request.getMethod())) {
                String nonce=Base64.getEncoder().encodeToString(java.security.SecureRandom.getSeed(24));request.setAttribute("yeomoa.nonce",nonce);
                response.setHeader("Referrer-Policy","strict-origin");
                response.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self' 'nonce-"+nonce+"' https://maps.googleapis.com https://maps.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' blob: https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com data:; connect-src 'self' https://*.googleapis.com https://*.gstatic.com https://*.google.com; font-src 'self' https://fonts.gstatic.com; worker-src 'self' blob:; frame-src 'self' blob: https://*.google.com; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
            }
            boolean contentOwned=false;
            RequestBudget budget=(RequestBudget)request.getAttribute(RequestBudget.ATTRIBUTE);
            if(budget==null) {budget=new RequestBudget(requestBudgetNanos);request.setAttribute(RequestBudget.ATTRIBUTE,budget);}
            RequestBudget.current.set(budget);
            try {
                budget.check();
                // Only the original dispatch owns admission, session lookup and rate counters.
                if(request.getDispatcherType()==DispatcherType.ASYNC) {chain.doFilter(request,response);return;}
                String host=request.getHeader("Host");
                if(host==null || !host.matches("(127\\.0\\.0\\.1|localhost|\\[::1\\])(:[0-9]{1,5})?") || host.contains(":") && !host.endsWith("]") && (Integer.parseInt(host.substring(host.lastIndexOf(':')+1))<1 || Integer.parseInt(host.substring(host.lastIndexOf(':')+1))>65535))throw new DomainFailure(403,"HOST","로컬 주소로 접속해 주세요.");
                if(request.getRequestURI().startsWith("/api/")) {
                    String method=request.getMethod();boolean unsafe=!List.of("GET","HEAD").contains(method);
                    String ip=request.getRemoteAddr();
                    if(unsafe) {
                        String site=request.getHeader("Sec-Fetch-Site");
                        if(!("http://"+host).equals(request.getHeader("Origin")) || site!=null && !List.of("same-origin","none").contains(site))throw new DomainFailure(403,"ORIGIN","같은 로컬 주소에서 다시 요청해 주세요.");
                    }
                    if(!unsafe && request.getRequestURI().matches("/api/trips/[a-zA-Z0-9-]+/reservations/[a-zA-Z0-9-]+/attachments/[a-zA-Z0-9-]+/content")) {
                        if(!storage.contents.tryAcquire())throw new DomainFailure(429,"CONTENT_BUSY","자료 요청이 많아요. 잠시 후 다시 시도해 주세요.");
                        contentOwned=true;request.setAttribute("yeomoa.contentPermit",true);
                    }
                    AuthenticationService.Session session=auth.find(request);
                    if(session!=null && session.userId()!=null) {limiter.check("ip:"+ip,120000,60000);limiter.check("actor:"+session.userId(),600,60000);}
                    else limiter.check("anon:"+ip,600,60000);
                    request.setAttribute("yeomoa.session",session);
                    if(unsafe)auth.csrf(request,session);
                    String path=request.getRequestURI();
                    if(path.equals("/api/session") && method.equals("GET") && session==null)limiter.check("session:"+ip,60,60000);
                    if(unsafe && session!=null && session.userId()!=null &&
                        (path.equals("/api/account/password") || path.equals("/api/account")))
                        limiter.check("reauth:"+session.userId(),10,900000);
                    if(List.of("/api/register","/api/login").contains(path) && method.equals("POST"))limiter.check("auth:"+ip,20,900000);
                }
                chain.doFilter(request,response);
            } catch(DomainFailure e) {ApiErrorAdvice.write(response,e,request.getMethod().equals("HEAD"));}
            finally {RequestBudget.current.remove();if(contentOwned)storage.contents.release();}
        }
    }
    static final class Limiter {
        record Counter(long until,int count) {}
        final Map<String,Counter> counters=new HashMap<>();
        synchronized void check(String key,int limit,long window) {
            long now=System.currentTimeMillis();counters.entrySet().removeIf(e->e.getValue().until()<=now);
            Counter old=counters.get(key);
            if(old==null && counters.size()>=10000)throw limited();
            Counter next=new Counter(old==null?now+window:old.until(),old==null?1:old.count()+1);counters.put(key,next);
            if(next.count()>limit)throw limited();
        }
        DomainFailure limited() {return new DomainFailure(429,"RATE_LIMIT","요청이 너무 많아요. 잠시 후 다시 시도해 주세요.");}
    }
}

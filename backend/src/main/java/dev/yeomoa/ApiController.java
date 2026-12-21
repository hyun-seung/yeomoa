// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import jakarta.servlet.http.*;
import jakarta.servlet.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.json.JsonMapper;

@RestController
public class ApiController implements org.springframework.boot.webmvc.error.ErrorController {
    final AuthenticationService auth;final TripService trips;final PreparationService tasks;
    final ReservationService reservations;final AttachmentService files;final MutationService mutations;final PlaceService places;final ItineraryService itinerary;
    final WebConfiguration.MapsSettings maps;
    final HistoryService history;
    final JsonMapper json=JsonMapper.builder().enable(tools.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    static final Pattern TRIP=Pattern.compile("/api/trips/([a-zA-Z0-9-]+)(?:/(tasks|members|invitations)(?:/([a-zA-Z0-9-]+))?)?");
    static final Pattern RESERVATION=Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/reservations(?:/([a-zA-Z0-9-]+)(/attachments(?:/([a-zA-Z0-9-]+)(/content)?)?)?)?");
    static final Pattern PLACE=Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/places(?:/([a-zA-Z0-9-]+))?");
    static final Pattern ITINERARY=Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/itinerary(?:/([a-zA-Z0-9-]+))?");
    static final Pattern HISTORY=Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/history");
    ApiController(AuthenticationService auth,TripService trips,PreparationService tasks,ReservationService reservations,AttachmentService files,MutationService mutations,PlaceService places,ItineraryService itinerary,WebConfiguration.MapsSettings maps,HistoryService history) {
        this.auth=auth;this.trips=trips;this.tasks=tasks;this.reservations=reservations;this.files=files;this.mutations=mutations;this.places=places;this.itinerary=itinerary;
        this.maps=maps;this.history=history;
    }
    @RequestMapping("/error") void containerError(HttpServletRequest request,HttpServletResponse response) throws IOException {
        if(request.getDispatcherType()!=jakarta.servlet.DispatcherType.ERROR)throw DomainFailure.notFound();
        Object code=request.getAttribute("jakarta.servlet.error.status_code");int status=code instanceof Integer i?i:500;
        DomainFailure failure=status==408?new DomainFailure(408,"UPLOAD_TIMEOUT","전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요."):
            status==404?DomainFailure.notFound():new DomainFailure(status>=400 && status<600?status:500,"INTERNAL","요청 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.");
        ApiErrorAdvice.write(response,failure,request.getMethod().equals("HEAD"));
    }
    @RequestMapping("/**") void handle(HttpServletRequest request,HttpServletResponse response) throws IOException {
        try {route(request,response);}catch(BodyPending pending) { /* Container callbacks own the bounded input until redispatch. */ }
    }
    void route(HttpServletRequest request,HttpServletResponse response) throws IOException {
        WebConfiguration.RequestBudget.checkCurrent();
        String path=request.getRequestURI(),method=request.getMethod();
        if(!path.startsWith("/api/")) {staticFile(path,method,request,response);return;}
        AuthenticationService.Session session=(AuthenticationService.Session)request.getAttribute("yeomoa.session");
        if(method.equals("GET") && path.equals("/api/session")) {
            AuthenticationService.Login result=auth.session(session);if(result.cookie()!=null)response.setHeader("Set-Cookie",result.cookie());send(response,200,sessionBody(result));return;
        }
        if(method.equals("POST") && List.of("/api/login","/api/register").contains(path)) {
            boolean register=path.equals("/api/register");AuthenticationService.Login result=auth.authenticate(session,body(request),register);
            response.setHeader("Set-Cookie",result.cookie());send(response,register?201:200,sessionBody(result));return;
        }
        if(session==null || session.userId()==null)throw DomainFailure.expired();String actor=session.userId();
        if(path.equals("/api/maps-config") && method.equals("GET")) {send(response,200,read(session,maps::client));return;}
        if(method.equals("POST") && path.equals("/api/logout")) {auth.logout(session,body(request));response.setHeader("Set-Cookie",AuthenticationService.cookie("",0));send(response,200,Map.of("loggedOut",true));return;}
        if(path.equals("/api/trips")) {
            if(method.equals("GET")) {send(response,200,read(session,()->Map.of("trips",trips.list(actor))));return;}
            if(method.equals("POST")) {
                Object raw=body(request);TripService.TripInput in=trips.input(raw,false);
                send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,()->{},()->trips.create(actor,in)),false);return;
            }
        }
        if(path.equals("/api/invitations/accept") && method.equals("POST")) {
            Object raw=body(request);Map<String,Object> b=Input.object(raw,List.of("token"));
            if(!(b.get("token") instanceof String token) || !token.matches("[A-Za-z0-9_-]{43}"))throw DomainFailure.notFound();
            send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,()->trips.invitation(token,actor,true),()->trips.accept(token,actor)),true);return;
        }
        Matcher changes=HISTORY.matcher(path);
        if(changes.matches() && method.equals("GET")) {
            send(response,200,read(session,()->{
                trips.member(changes.group(1),actor,"read",true);
                for(var parameter:request.getParameterMap().entrySet())
                    if(!List.of("limit","cursor").contains(parameter.getKey()) || parameter.getValue().length!=1)throw HistoryService.invalidPage();
                return history.list(changes.group(1),actor,request.getParameter("limit"),request.getParameter("cursor"));
            }));return;
        }
        Matcher schedule=ITINERARY.matcher(path);
        if(schedule.matches()) {itinerary(request,response,session,path,method,schedule);return;}
        Matcher p=PLACE.matcher(path);
        if(p.matches()) {place(request,response,session,path,method,p);return;}
        Matcher r=RESERVATION.matcher(path);
        if(r.matches()) {reservation(request,response,session,path,method,r);return;}
        Matcher m=TRIP.matcher(path);if(!m.matches())throw DomainFailure.notFound();
        String trip=m.group(1),collection=m.group(2),id=m.group(3);
        if(method.equals("GET")) {
            Object result=read(session,()->{
                trips.member(trip,actor,"read",true);
                if(collection==null)return Map.of("trip",trips.get(trip,actor));
                if(collection.equals("members") && id==null)return Map.of("members",trips.members(trip,actor));
                if(collection.equals("invitations") && id==null)return Map.of("invitations",trips.pendingInvitations(trip,actor));
                if(collection.equals("tasks"))return id==null?tasks.list(trip,actor):Map.of("task",tasks.visible(tasks.get(trip,id,actor,"read",false,true)));
                throw DomainFailure.notFound();
            });send(response,200,result);return;
        }
        // Route access precedes bounded input and is checked again after it in the mutation transaction.
        trips.member(trip,actor,List.of("invitations","members").contains(collection==null?"":collection)?"admin":"write",false);
        if("tasks".equals(collection) && id!=null)tasks.get(trip,id,actor,"write",true,false);
        Object raw=body(request);String key=request.getHeader("Idempotency-Key");MutationService.Reply result;
        if(collection==null && method.equals("PUT")) {
            result=mutations.mutate(session,key,method,path,raw,()->trips.member(trip,actor,"write",true),()->trips.update(actor,trip,trips.input(raw,true)));
        } else if("tasks".equals(collection) && (method.equals("POST") && id==null || method.equals("PUT") && id!=null)) {
            result=mutations.mutate(session,key,method,path,raw,()->{trips.member(trip,actor,"write",false);if(id!=null)tasks.get(trip,id,actor,"write",true,false);},()->{
                PreparationService.TaskInput in=tasks.input(raw,id!=null);tasks.authorize(trip,id,actor,in);
                return id==null?tasks.create(trip,actor,in):tasks.update(trip,id,actor,in);
            });
        } else if("tasks".equals(collection) && method.equals("DELETE") && id!=null) {
            result=mutations.mutate(session,key,method,path,raw,()->tasks.authorize(trip,id,actor,null),()->tasks.delete(trip,id,actor,raw));
        } else if("members".equals(collection) && id!=null && method.equals("PUT")) {
            result=mutations.mutate(session,key,method,path,raw,()->trips.managedMember(trip,actor,id),()->trips.changeMemberRole(trip,actor,id,raw));
        } else if("invitations".equals(collection) && id==null && method.equals("POST")) {
            result=mutations.mutate(session,key,method,path,raw,()->trips.member(trip,actor,"admin",true),()->trips.invite(trip,actor,raw,auth));
        } else if("invitations".equals(collection) && id!=null && method.equals("DELETE")) {
            result=mutations.mutate(session,key,method,path,raw,()->{trips.member(trip,actor,"admin",true);trips.managedInvitation(trip,id);},()->trips.revokeInvitation(trip,id,raw));
        } else throw DomainFailure.notFound();send(response,result,false);
    }
    <T> T read(AuthenticationService.Session session,java.util.function.Supplier<T> action) {return mutations.transaction(()->{auth.current(session,true,false);return action.get();});}
    Map<String,Object> sessionBody(AuthenticationService.Login result) {
        Map<String,Object> body=new LinkedHashMap<>(result.body());
        body.put("features",Map.of("places",true,"itinerary",true,"maps",true,"invitationManagement",true,"memberRoles",true,"history",true));return body;
    }
    void itinerary(HttpServletRequest request,HttpServletResponse response,AuthenticationService.Session session,String path,String method,Matcher match) throws IOException {
        String trip=match.group(1),id=match.group(2),actor=session.userId();
        if(method.equals("GET") && id==null) {send(response,200,read(session,()->itinerary.list(trip,actor)));return;}
        if(!(method.equals("POST") && id==null || method.equals("PUT") && id!=null || method.equals("DELETE") && id!=null && !id.equals("order")))throw DomainFailure.notFound();
        itinerary.authorize(trip,id,actor,null,false);
        Object raw=body(request);
        send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,
            ()->itinerary.authorize(trip,id,actor,raw,true),
            ()->method.equals("DELETE")?itinerary.delete(trip,id,actor,raw):"order".equals(id)?itinerary.reorder(trip,actor,raw):itinerary.save(trip,id,actor,raw)),false);
    }
    void place(HttpServletRequest request,HttpServletResponse response,AuthenticationService.Session session,String path,String method,Matcher match) throws IOException {
        String trip=match.group(1),id=match.group(2),actor=session.userId();
        if(method.equals("GET")) {
            send(response,200,read(session,()->id==null?Map.of("places",places.list(trip,actor)):Map.of("place",places.get(trip,id,actor))));return;
        }
        if(!(method.equals("POST") && id==null || List.of("PUT","DELETE").contains(method) && id!=null))throw DomainFailure.notFound();
        places.authorize(trip,id,actor,"write",false);
        Object raw=body(request);
        send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,
            ()->places.authorize(trip,id,actor,"write",true),
            ()->method.equals("DELETE")?places.delete(trip,id,raw):places.save(trip,id,actor,places.input(raw,id!=null))),false);
    }
    void reservation(HttpServletRequest request,HttpServletResponse response,AuthenticationService.Session session,String path,String method,Matcher m) throws IOException {
        String trip=m.group(1),reservation=m.group(2),attachmentPath=m.group(3),id=m.group(4),content=m.group(5),actor=session.userId();
        boolean reading=List.of("GET","HEAD").contains(method);
        if(attachmentPath!=null) {
            if(content!=null && reading) {files.content(request,response,session,trip,reservation,id);return;}
            files.authorize(trip,reservation,actor,reading?"read":"write",false);
            if(reading) {
                Object result=read(session,()->{files.authorize(trip,reservation,actor,"read",true);return id==null?Map.of("attachments",files.list(reservation,actor)):Map.of("attachment",files.metadata(files.attachment(reservation,id,false,false)));});
                send(response,200,result);return;
            }
            if(method.equals("POST") && id==null) {send(response,files.upload(request,session,trip,reservation,path),false);return;}
            if(method.equals("DELETE") && id!=null && content==null) {
                files.attachment(reservation,id,true,false);Object raw=body(request);
                send(response,files.delete(session,trip,reservation,id,path,request.getHeader("Idempotency-Key"),raw),false);return;
            }
            throw DomainFailure.notFound();
        }
        if(method.equals("GET")) {
            send(response,200,read(session,()->reservation==null?Map.of("reservations",reservations.list(trip,actor)):Map.of("reservation",reservations.get(trip,reservation,actor,"read",true))));return;
        }
        if(!(method.equals("POST") && reservation==null || method.equals("PUT") && reservation!=null))throw DomainFailure.notFound();
        if(reservation==null)trips.member(trip,actor,"write",false);else reservations.get(trip,reservation,actor,"write",false);
        Object raw=body(request);Map<String,Object> in=reservations.input(raw,reservation!=null);
        send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,()->{if(reservation==null)trips.member(trip,actor,"write",true);else reservations.get(trip,reservation,actor,"write",true);},()->reservations.save(trip,reservation,actor,in)),false);
    }
    Object body(HttpServletRequest request) throws IOException {
        String type=request.getContentType();if(type==null || !type.matches("(?is)^application/json(?:\\s*;.*)?$"))throw new DomainFailure(415,"JSON_REQUIRED","JSON 요청이 필요해요.");
        if(request.getContentLengthLong()>16384)throw new DomainFailure(413,"BODY_TOO_LARGE","입력이 너무 커요.");
        JsonInput input=(JsonInput)request.getAttribute("yeomoa.jsonInput");
        if(input==null) {
            files.storage.hook.accept("jsonInput");
            input=new JsonInput(request,(HttpServletResponse)request.getAttribute("yeomoa.response"));
            request.setAttribute("yeomoa.jsonInput",input);input.start();throw new BodyPending();
        }
        byte[] b=input.body();
        try {return json.readValue(new String(b,StandardCharsets.UTF_8),Object.class);}catch(tools.jackson.core.JacksonException e){throw new DomainFailure(400,"INVALID_JSON","입력 형식을 확인해 주세요.");}
    }
    static final class BodyPending extends RuntimeException {BodyPending(){super(null,null,false,false);}}
    static final class JsonInput implements ReadListener,AsyncListener {
        final HttpServletRequest request;final HttpServletResponse response;
        final WebConfiguration.RequestBudget budget;final byte[] bytes=new byte[16385];
        AsyncContext async;ServletInputStream stream;int size;boolean finished,dispatched,closed;DomainFailure failure;
        JsonInput(HttpServletRequest request,HttpServletResponse response) {
            this.request=request;this.response=response;budget=(WebConfiguration.RequestBudget)request.getAttribute(WebConfiguration.RequestBudget.ATTRIBUTE);
        }
        void start() throws IOException {
            budget.check();async=request.startAsync();async.addListener(this);
            async.setTimeout(Math.max(1,java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(budget.remaining())));
            stream=request.getInputStream();stream.setReadListener(this);
        }
        @Override public synchronized void onDataAvailable() throws IOException {
            if(finished)return;
            try {
                while(stream.isReady() && !stream.isFinished()) {
                    budget.check();int n=stream.read(bytes,size,bytes.length-size);
                    if(n<0)break;size+=n;
                    if(size>16384) {fail(new DomainFailure(413,"BODY_TOO_LARGE","입력이 너무 커요."));return;}
                }
            }catch(DomainFailure e){fail(e);}
        }
        @Override public synchronized void onAllDataRead() throws IOException {
            if(finished)return;
            try {budget.check();finished=true;dispatched=true;async.dispatch();}catch(DomainFailure e){fail(e);}
        }
        synchronized byte[] body() {budget.check();if(failure!=null)throw failure;if(!dispatched)throw new IllegalStateException("Input not complete");return Arrays.copyOf(bytes,size);}
        void fail(DomainFailure e) throws IOException {
            if(closed)return;closed=true;
            finished=true;failure=e;budget.aborted=true;Arrays.fill(bytes,(byte)0);
            try {response.setHeader("Connection","close");ApiErrorAdvice.write(response,e,false);}finally {async.complete();}
        }
        @Override public synchronized void onTimeout(AsyncEvent event) throws IOException {fail(WebConfiguration.RequestBudget.timeout());}
        @Override public synchronized void onError(Throwable cause) {
            try {fail(new DomainFailure(500,"INTERNAL","저장소 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요."));}catch(IOException disconnected) { /* Completion still releases the container's input cycle. */ }
        }
        @Override public void onError(AsyncEvent event) {onError(event.getThrowable());}
        @Override public synchronized void onComplete(AsyncEvent event) {finished=true;closed=true;Arrays.fill(bytes,(byte)0);request.removeAttribute("yeomoa.jsonInput");}
        @Override public void onStartAsync(AsyncEvent event) {throw new IllegalStateException("Only one input cycle is supported");}
    }
    static void send(HttpServletResponse r,int status,Object body) throws IOException {text(r,status,MutationService.json(body));}
    static void send(HttpServletResponse r,MutationService.Reply reply,boolean invitationAccept) throws IOException {
        if(reply.replay() && !invitationAccept)r.setHeader("Idempotency-Replayed","true");text(r,reply.status(),reply.text());
    }
    static void text(HttpServletResponse r,int status,String text) throws IOException {WebConfiguration.RequestBudget.checkCurrent();r.setStatus(status);r.setHeader("Cache-Control","no-store");r.setContentType("application/json; charset=utf-8");r.getOutputStream().write(text.getBytes(StandardCharsets.UTF_8));}
    void staticFile(String path,String method,HttpServletRequest request,HttpServletResponse response) throws IOException {
        String resource=switch(path) {case "/","/index.html"->"static/index.html";case "/app.css"->"static/app.css";case "/app.js"->"static/app.js";case "/maps.js"->"static/maps.js";case "/tokyo.webp"->"static/tokyo.webp";case "/sky.webp"->"static/sky.webp";case "/places.webp"->"static/places.webp";case "/assets/brand/yeomoa-icon.png"->"static/assets/brand/yeomoa-icon.png";default->null;};
        if(resource==null || !List.of("GET","HEAD").contains(method))throw DomainFailure.notFound();
        ClassPathResource file=new ClassPathResource(resource);response.setHeader("Cache-Control","no-store");
        if(resource.endsWith(".html")) {
            String nonce=Objects.toString(request.getAttribute("yeomoa.nonce"),"");
            String html=file.getContentAsString(StandardCharsets.UTF_8).replace("<!--maps-script-->","<script src=\"maps.js\" defer></script>");
            if(!nonce.isEmpty())html=html.replace("<script ","<script nonce=\""+nonce+"\" ").replace("</head>","<style nonce=\""+nonce+"\"></style></head>");
            byte[] bytes=html.getBytes(StandardCharsets.UTF_8);response.setContentType("text/html; charset=utf-8");response.setContentLengthLong(bytes.length);
            if(!method.equals("HEAD"))response.getOutputStream().write(bytes);return;
        }
        response.setContentType(resource.endsWith(".html")?"text/html; charset=utf-8":resource.endsWith(".css")?"text/css; charset=utf-8":resource.endsWith(".js")?"text/javascript; charset=utf-8":resource.endsWith(".webp")?"image/webp":"image/png");response.setContentLengthLong(file.contentLength());
        if(!method.equals("HEAD"))try(InputStream input=file.getInputStream()){input.transferTo(response.getOutputStream());}
    }
}

final class DomainFailure extends RuntimeException {
    final int status;final String code;
    DomainFailure(int status,String code,String message) {super(message,null,false,false);this.status=status;this.code=code;}
    static DomainFailure notFound(){return new DomainFailure(404,"NOT_FOUND","항목을 찾을 수 없거나 접근할 수 없어요.");}
    static DomainFailure expired(){return new DomainFailure(401,"AUTH_EXPIRED","로그인이 필요하거나 세션이 만료되었어요.");}
    static DomainFailure deleted(){return new DomainFailure(410,"FILE_DELETED","이 자료는 삭제되었어요. 다시 업로드해도 복구되지 않아요.");}
}
@RestControllerAdvice
class ApiErrorAdvice {
    @ExceptionHandler(Exception.class) void error(Exception e,HttpServletRequest request,HttpServletResponse response) throws IOException {
        if(response.isCommitted())return;
        DomainFailure failure=e instanceof DomainFailure d?d:new DomainFailure(500,"INTERNAL","저장소 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.");
        write(response,failure,request.getMethod().equals("HEAD"));
    }
    static void write(HttpServletResponse response,DomainFailure failure,boolean head) throws IOException {
        if(response.isCommitted())return;
        response.resetBuffer();response.setStatus(failure.status);response.setHeader("Cache-Control","no-store");response.setContentType("application/json; charset=utf-8");
        byte[] b=MutationService.json(Map.of("error",Map.of("code",failure.code,"message",failure.getMessage()))).getBytes(StandardCharsets.UTF_8);
        response.setContentLengthLong(head?0:b.length);if(!head)response.getOutputStream().write(b);
    }
}

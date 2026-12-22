package dev.yeomoa;

import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ItineraryService {
    // A whole day of UUIDs must fit inside the existing 16KiB JSON budget.
    static final int MAX_ENTRIES=300;
    static final List<String> FIELDS=List.of("title","day","placeId","localTime","zone","durationMinutes","version");
    final JdbcTemplate db;
    final TripService trips;
    final ReservationService reservations;
    final HistoryService history;
    ItineraryService(JdbcTemplate db,TripService trips,ReservationService reservations,HistoryService history) {this.db=db;this.trips=trips;this.reservations=reservations;this.history=history;}

    void authorize(String trip,String id,String actor,Object raw,boolean lock) {
        trips.member(trip,actor,"write",lock);
        if(id!=null && !id.equals("order"))entry(trip,id);
        // Receipt replay also validates every supplied reference against the current trip.
        if(raw instanceof Map<?,?> body) {
            Object place=body.get("placeId");
            if(place!=null && !place.equals(""))place(trip,reference(place),lock);
            if(body.get("ids") instanceof List<?> ids) {
                if(ids.size()>MAX_ENTRIES)throw limit();
                for(Object value:ids)entry(trip,reference(value));
            }
        }
    }
    Map<String,Object> entry(String trip,String id) {
        Map<String,Object> row=Sql.one(db,"SELECT * FROM itinerary_entries WHERE trip_id=? AND id=?",trip,id);
        if(row==null)throw DomainFailure.notFound();return row;
    }
    Map<String,Object> place(String trip,String id,boolean lock) {
        Map<String,Object> row=Sql.one(db,"SELECT id,name,deleted FROM places WHERE trip_id=? AND id=?"+(lock?" FOR SHARE":""),trip,id);
        if(row==null)throw DomainFailure.notFound();return row;
    }
    static String reference(Object value) {
        if(!(value instanceof String id) || !id.matches("[a-zA-Z0-9-]{1,100}"))throw DomainFailure.notFound();return id;
    }
    Map<String,Object> list(String trip,String actor) {
        trips.member(trip,actor,"read",true);
        Map<String,Object> revision=Sql.one(db,"SELECT version FROM itinerary_versions WHERE trip_id=? FOR SHARE",trip);
        if(revision==null)throw DomainFailure.notFound();
        List<Map<String,Object>> entries=db.queryForList("SELECT e.id,e.day,e.title,e.place_id,e.place_name,e.local_time,e.zone,e.duration_minutes,e.position,p.name AS current_place_name,p.deleted AS place_deleted FROM itinerary_entries e LEFT JOIN places p ON p.trip_id=e.trip_id AND p.id=e.place_id WHERE e.trip_id=? AND NOT e.deleted ORDER BY e.day,e.position",trip).stream().map(Sql::publicRow).toList();
        return Input.map("version",revision.get("version"),"entries",entries,"reservations",reservations.list(trip,actor));
    }
    long lockVersion(String trip,Object raw) {
        long expected=Input.version(raw);
        Map<String,Object> row=Sql.one(db,"SELECT version FROM itinerary_versions WHERE trip_id=? FOR UPDATE",trip);
        if(row==null)throw DomainFailure.notFound();
        if(((Number)row.get("version")).longValue()!=expected || expected==9007199254740991L)Input.changed(0);
        return expected;
    }
    MutationService.Reply complete(String trip,long version,int status) {
        Input.changed(db.update("UPDATE itinerary_versions SET version=version+1 WHERE trip_id=? AND version=?",trip,version));
        return MutationService.Reply.of(status,Map.of("version",version+1),"itinerary",trip);
    }
    static String day(Object value) {
        String day=Input.date(value);
        if(day==null)throw new DomainFailure(400,"DAY_REQUIRED","일정을 넣을 날짜를 선택해 주세요.");return day;
    }
    record Plan(String title,String day,String placeId,String time,String zone,Integer duration,long version) {}
    static void validateLocalTime(String day,String time,String zone) {
        if((time==null)!=(zone==null))throw new DomainFailure(400,"PAIRED_TIME","시각과 IANA 타임존을 함께 입력하거나 모두 비워 주세요.");
        if(time!=null) {
            if(!time.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"))throw new DomainFailure(400,"INVALID_LOCAL_TIME","현지 시각은 HH:mm으로 입력해 주세요.");
            if(!ZoneId.getAvailableZoneIds().contains(zone))throw new DomainFailure(400,"INVALID_ZONE","Asia/Seoul 같은 정확한 IANA 타임존을 입력해 주세요.");
            // A civil clock value in a DST gap does not identify a real time. Overlaps remain local, with no inferred instant.
            if(ZoneId.of(zone).getRules().getValidOffsets(LocalDateTime.parse(day+"T"+time)).isEmpty())throw new DomainFailure(400,"INVALID_LOCAL_TIME","이 타임존에서 존재하지 않는 현지 시각이에요. 시각을 바꿔 주세요.");
        }
    }
    Plan input(Object raw) {
        Map<String,Object> body=Input.object(raw,FIELDS);
        String title=Input.text(body.get("title"),"일정 이름",100),day=day(body.get("day"));
        String placeId=body.get("placeId")==null || body.get("placeId").equals("")?null:reference(body.get("placeId"));
        String time=Input.optional(body.get("localTime"),"현지 시각",5),zone=Input.optional(body.get("zone"),"IANA 타임존",100);
        validateLocalTime(day,time,zone);
        Integer duration=null;
        if(body.get("durationMinutes")!=null) {
            Object value=body.get("durationMinutes");
            if(!(value instanceof Number n) || !Double.isFinite(n.doubleValue()) || n.doubleValue()!=Math.rint(n.doubleValue()) || n.doubleValue()<1 || n.doubleValue()>1440)throw new DomainFailure(400,"INVALID_DURATION","소요 시간은 1~1440분의 정수로 입력해 주세요.");
            duration=((Number)value).intValue();
        }
        return new Plan(title,day,placeId,time,zone,duration,Input.version(body.get("version")));
    }
    List<String> ids(String trip,String day) {
        return db.queryForList("SELECT id FROM itinerary_entries WHERE trip_id=? AND day=? AND NOT deleted ORDER BY position",String.class,trip,day);
    }
    void order(String trip,List<String> ids) {
        for(int i=0;i<ids.size();i++)db.update("UPDATE itinerary_entries SET position=? WHERE trip_id=? AND id=? AND NOT deleted",i,trip,ids.get(i));
    }
    MutationService.Reply save(String trip,String id,String actor,Object raw) {
        Plan in=input(raw);long version=lockVersion(trip,in.version());
        Map<String,Object> old=id==null?null:entry(trip,id);
        if(old!=null && Boolean.TRUE.equals(old.get("deleted")))throw DomainFailure.notFound();
        String name=null;
        if(in.placeId()!=null) {
            Map<String,Object> p=place(trip,in.placeId(),true);
            boolean same=old!=null && Objects.equals(old.get("place_id"),in.placeId());
            if(Boolean.TRUE.equals(p.get("deleted")) && !same)throw new DomainFailure(409,"PLACE_DELETED","삭제된 장소는 새로 배치할 수 없어요. 다른 장소나 독립 일정을 선택해 주세요.");
            name=same?(String)old.get("place_name"):(String)p.get("name");
        }
        if(id==null) {
            if(db.queryForObject("SELECT count(*) FROM itinerary_entries WHERE trip_id=? AND NOT deleted",Integer.class,trip)>=MAX_ENTRIES)throw limit();
            id=Sql.id();
            db.update("INSERT INTO itinerary_entries(id,trip_id,creator_id,day,title,place_id,place_name,local_time,zone,duration_minutes,position,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",id,trip,actor,in.day(),in.title(),in.placeId(),name,in.time(),in.zone(),in.duration(),ids(trip,in.day()).size(),System.currentTimeMillis());
        } else {
            String oldDay=(String)old.get("day");
            int position=oldDay.equals(in.day())?((Number)old.get("position")).intValue():ids(trip,in.day()).size();
            db.update("UPDATE itinerary_entries SET day=?,title=?,place_id=?,place_name=?,local_time=?,zone=?,duration_minutes=?,position=? WHERE trip_id=? AND id=?",in.day(),in.title(),in.placeId(),name,in.time(),in.zone(),in.duration(),position,trip,id);
            if(!oldDay.equals(in.day()))order(trip,ids(trip,oldDay));
        }
        MutationService.Reply reply=complete(trip,version,old==null?201:200);
        List<HistoryService.Field> changed=old==null?List.of():changes(old,in);
        if(old==null || !changed.isEmpty())history.append(trip,actor,old==null?HistoryService.Event.ITINERARY_CREATED:
            changed.contains(HistoryService.Field.DAY)?HistoryService.Event.ITINERARY_MOVED:HistoryService.Event.ITINERARY_UPDATED,null,id,null,changed);
        return reply;
    }
    static List<HistoryService.Field> changes(Map<String,Object> old,Plan in) {
        List<HistoryService.Field> fields=new ArrayList<>();
        if(!Objects.equals(old.get("title"),in.title()))fields.add(HistoryService.Field.IDENTITY);
        if(!Objects.equals(old.get("day"),in.day()))fields.add(HistoryService.Field.DAY);
        if(!Objects.equals(old.get("place_id"),in.placeId()))fields.add(HistoryService.Field.PLACE);
        if(!Objects.equals(old.get("local_time"),in.time()) || !Objects.equals(old.get("zone"),in.zone()))fields.add(HistoryService.Field.TIMING);
        if(!Objects.equals(old.get("duration_minutes"),in.duration()))fields.add(HistoryService.Field.DURATION);
        return fields;
    }
    MutationService.Reply delete(String trip,String id,String actor,Object raw) {
        Map<String,Object> body=Input.object(raw,List.of("version"));long version=lockVersion(trip,body.get("version"));
        Map<String,Object> row=entry(trip,id);if(Boolean.TRUE.equals(row.get("deleted")))throw DomainFailure.notFound();
        db.update("UPDATE itinerary_entries SET deleted=true,position=NULL WHERE trip_id=? AND id=?",trip,id);
        order(trip,ids(trip,(String)row.get("day")));MutationService.Reply reply=complete(trip,version,200);
        history.append(trip,actor,HistoryService.Event.ITINERARY_DELETED,null,id,null,List.of());return reply;
    }
    MutationService.Reply reorder(String trip,String actor,Object raw) {
        Map<String,Object> body=Input.object(raw,List.of("version","day","ids"));String day=day(body.get("day"));
        if(!(body.get("ids") instanceof List<?> values) || values.size()>MAX_ENTRIES)throw new DomainFailure(400,"INVALID_ORDER","해당 날짜의 전체 순서를 보내 주세요.");
        List<String> desired=values.stream().map(ItineraryService::reference).toList();long version=lockVersion(trip,body.get("version"));
        List<String> current=ids(trip,day);
        if(desired.size()!=current.size() || new HashSet<>(desired).size()!=desired.size() || !new HashSet<>(current).equals(new HashSet<>(desired)))throw new DomainFailure(409,"VERSION_CONFLICT","일정 구성이 달라졌어요. 최신 순서를 확인해 주세요.");
        order(trip,desired);MutationService.Reply reply=complete(trip,version,200);
        if(!current.equals(desired))history.append(trip,actor,HistoryService.Event.ITINERARY_REORDERED,null,null,day,List.of(HistoryService.Field.ORDER));
        return reply;
    }
    static DomainFailure limit() {return new DomainFailure(409,"ITINERARY_LIMIT","여행당 일정은 최대 300개예요.");}
}

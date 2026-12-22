package dev.yeomoa;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class HistoryService {
    final JdbcTemplate db;
    final TripService trips;
    HistoryService(JdbcTemplate db,TripService trips) {this.db=db;this.trips=trips;}

    enum Event {
        RESERVATION_CREATED("reservation.created"), RESERVATION_UPDATED("reservation.updated"), RESERVATION_CANCELLED("reservation.cancelled"),
        ITINERARY_CREATED("itinerary.created"), ITINERARY_UPDATED("itinerary.updated"), ITINERARY_MOVED("itinerary.moved"),
        ITINERARY_DELETED("itinerary.deleted"), ITINERARY_REORDERED("itinerary.reordered");
        final String code;
        Event(String code) {this.code=code;}
    }
    enum Field {
        IDENTITY("identity"), BOOKING_STATUS("booking_status"), PAYMENT_STATUS("payment_status"), BOOKING_DETAILS("booking_details"),
        TIMING("timing"), COST("cost"), DAY("day"), PLACE("place"), DURATION("duration"), ORDER("order");
        final String code;
        Field(String code) {this.code=code;}
    }
    void lock(String trip,boolean shared) {
        if(!TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("History requires a transaction");
        // Writers take this last and retain it through commit. Reads cannot pass an uncommitted append.
        db.queryForObject("SELECT pg_advisory_xact_lock"+(shared?"_shared":"")+"(hashtextextended(?,7))",Object.class,"trip-history:"+trip);
    }
    void append(String trip,String actor,Event event,String reservation,String entry,String day,List<Field> fields) {
        lock(trip,false);
        String groups="{"+String.join(",",fields.stream().map(f->f.code).toList())+"}";
        db.update("INSERT INTO trip_history(trip_id,actor_id,occurred_at,event_code,reservation_id,entry_id,day,field_groups) VALUES(?,?,?,?,?,?,?,?::text[])",trip,actor,System.currentTimeMillis(),event.code,reservation,entry,day,groups);
    }
    record Cursor(long upper,long before) {}
    static DomainFailure invalidPage() {return new DomainFailure(400,"INVALID_HISTORY_PAGE","변경 이력의 조회 조건이 올바르지 않아요. 처음부터 다시 열어 주세요.");}
    static int limit(String value) {
        if(value==null)return 30;
        if(!value.matches("[1-9][0-9]?") || Integer.parseInt(value)>50)throw invalidPage();
        return Integer.parseInt(value);
    }
    static String cursor(String trip,long upper,long before) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(("1:"+trip+":"+upper+":"+before).getBytes(StandardCharsets.UTF_8));
    }
    static Cursor parse(String trip,String value) {
        if(value==null)return null;
        if(value.length()>400 || !value.matches("[A-Za-z0-9_-]+"))throw invalidPage();
        try {
            String decoded=new String(Base64.getUrlDecoder().decode(value),StandardCharsets.UTF_8);
            String[] parts=decoded.split(":",-1);
            if(parts.length!=4 || !parts[0].equals("1") || !parts[1].equals(trip) || !parts[2].matches("[1-9][0-9]{0,18}") || !parts[3].matches("[1-9][0-9]{0,18}"))throw invalidPage();
            long upper=Long.parseLong(parts[2]),before=Long.parseLong(parts[3]);
            if(before>upper || !cursor(trip,upper,before).equals(value))throw invalidPage();
            return new Cursor(upper,before);
        } catch(IllegalArgumentException e) {throw invalidPage();}
    }
    Map<String,Object> list(String trip,String actor,String rawLimit,String rawCursor) {
        trips.member(trip,actor,"read",true);
        int limit=limit(rawLimit);Cursor page=parse(trip,rawCursor);
        lock(trip,true);
        long upper;
        if(page==null)upper=db.queryForObject("SELECT coalesce(max(id),0) FROM trip_history WHERE trip_id=?",Long.class,trip);
        else {
            for(long anchor:new long[]{page.upper(),page.before()})
                if(!Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM trip_history WHERE trip_id=? AND id=?)",Boolean.class,trip,anchor)))throw invalidPage();
            upper=page.upper();
        }
        List<Map<String,Object>> rows=db.query("""
            SELECT h.id,h.occurred_at,h.event_code,h.reservation_id,h.entry_id,h.day,h.field_groups,
              m.user_id AS member_id,u.display_name,r.title AS reservation_title,e.title AS entry_title
            FROM trip_history h
            LEFT JOIN memberships m ON m.trip_id=h.trip_id AND m.user_id=h.actor_id AND NOT m.departed
            LEFT JOIN users u ON u.id=m.user_id
            LEFT JOIN reservations r ON r.trip_id=h.trip_id AND r.id=h.reservation_id
            LEFT JOIN itinerary_entries e ON e.trip_id=h.trip_id AND e.id=h.entry_id AND NOT e.deleted
            WHERE h.trip_id=? AND h.id<=? AND (?::bigint IS NULL OR h.id<?::bigint)
            ORDER BY h.id DESC LIMIT ?
            """,(rs,n)->{
                String reservation=rs.getString("reservation_id"),entry=rs.getString("entry_id"),day=rs.getString("day");
                String kind=reservation!=null?"reservation":entry!=null?"itinerary":"day";
                String title=reservation!=null?rs.getString("reservation_title"):rs.getString("entry_title");
                String state=day!=null?"day":title!=null?"current":"unavailable";
                String label=day!=null?day+" 일정":title!=null?title:reservation!=null?"확인할 수 없는 예약":"삭제되었거나 확인할 수 없는 일정";
                java.sql.Array array=rs.getArray("field_groups");List<String> fields;
                try {fields=List.of((String[])array.getArray());}finally {array.free();}
                return Input.map("id",Long.toString(rs.getLong("id")),"eventCode",rs.getString("event_code"),"occurredAt",Instant.ofEpochMilli(rs.getLong("occurred_at")).toString(),
                    "actor",Input.map("id",rs.getString("member_id"),"displayName",Objects.requireNonNullElse(rs.getString("display_name"),"이전 동행자")),
                    "subject",Input.map("kind",kind,"id",reservation!=null?reservation:entry,"day",day,"label",label,"labelState",state),"fieldGroups",fields);
            },trip,upper,page==null?null:page.before(),page==null?null:page.before(),limit+1);
        boolean more=rows.size()>limit;
        if(more)rows=new ArrayList<>(rows.subList(0,limit));
        String next=more?cursor(trip,upper,Long.parseLong((String)rows.getLast().get("id"))):null;
        return Input.map("events",rows,"nextCursor",next);
    }
}

// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.time.ZoneId;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ReservationService {
    final JdbcTemplate db; final TripService trips; final HistoryService history;
    static final String SELECT="SELECT r.*,(SELECT count(*) FROM attachments a WHERE a.reservation_id=r.id AND a.state='ready') AS file_count FROM reservations r";
    static final List<String> FIELDS=List.of("title","type","bookingStatus","paymentStatus","provider","confirmationNumber","startLocal","startZone","endLocal","endZone","amount","currency","cancelByLocal","cancelByZone");
    static final Set<String> ZONES=new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
    static {ZONES.addAll(ZoneId.getAvailableZoneIds());ZONES.addAll(List.of("UTC","EST","MST","HST"));}
    ReservationService(JdbcTemplate db,TripService trips,HistoryService history) {this.db=db;this.trips=trips;this.history=history;}
    Map<String,Object> input(Object raw,boolean editing) {
        List<String> fields=new ArrayList<>(FIELDS);if(editing) fields.add("version");
        Map<String,Object> b=Input.object(raw,fields),r=new LinkedHashMap<>();
        r.put("title",Input.text(b.get("title"),"예약 이름",100));
        r.put("type",Input.choice(b.get("type"),List.of("flight","stay","transport","tour","other"),"INVALID_TYPE","예약 종류를 선택해 주세요."));
        r.put("bookingStatus",Input.choice(Input.defaultValue(b,"bookingStatus","pending"),List.of("pending","confirmed","cancelled"),"INVALID_BOOKING_STATUS","예약 상태를 확인해 주세요."));
        r.put("paymentStatus",Input.choice(Input.defaultValue(b,"paymentStatus","unpaid"),List.of("unpaid","paid","on-arrival","refunded"),"INVALID_PAYMENT_STATUS","결제 상태를 확인해 주세요."));
        r.put("provider",Input.optional(b.get("provider"),"예약처",100));r.put("confirmationNumber",Input.optional(b.get("confirmationNumber"),"예약번호",100));
        if (b.containsKey("cancelByLocal") != b.containsKey("cancelByZone"))
            throw new DomainFailure(400,"PAIRED_TIME","취소 기한과 타임존을 함께 입력하거나 지워 주세요.");
        for(String end:List.of("start","end","cancelBy")) {
            if (editing && end.equals("cancelBy") && !b.containsKey("cancelByLocal")) continue;
            Object local=empty(b.get(end+"Local")),zone=empty(b.get(end+"Zone"));
            if((local==null)!=(zone==null)) throw new DomainFailure(400,"PAIRED_TIME","현지 날짜·시각과 IANA 타임존을 함께 입력해 주세요.");
            if(local!=null) {
                if(!(local instanceof String s) || !s.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]")) throw new DomainFailure(400,"INVALID_LOCAL_TIME","현지 시각은 YYYY-MM-DDTHH:mm으로 입력해 주세요.");
                Input.date(((String)local).substring(0,10));
                if(!(zone instanceof String z) || z.length()>100 || !z.matches("[A-Za-z_]+(?:/[A-Za-z0-9_+\\-]+)*")) throw new DomainFailure(400,"INVALID_ZONE","Asia/Seoul 같은 IANA 타임존을 입력해 주세요.");
                if(!ZONES.contains((String)zone))throw new DomainFailure(400,"INVALID_ZONE","알려진 IANA 타임존을 입력해 주세요.");
                if (end.equals("cancelBy") && ScheduleReminders.resolve(s,z)==null)
                    throw new DomainFailure(400,"INVALID_LOCAL_TIME","선택한 시간대에 없거나 두 번 발생하는 취소 시각이에요. 예약처의 기한과 시간대를 확인해 주세요.");
            }
            r.put(end+"Local",local);r.put(end+"Zone",zone);
        }
        Object amount=empty(b.get("amount")),currency=empty(b.get("currency"));
        if((amount==null)!=(currency==null)) throw new DomainFailure(400,"PAIRED_AMOUNT","금액과 원 통화를 함께 입력해 주세요.");
        if(amount!=null && (!(amount instanceof String s) || s.length()>60 || !s.matches("(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?"))) throw new DomainFailure(400,"INVALID_AMOUNT","금액은 음수가 아닌 십진수 문자열로 입력해 주세요.");
        if(currency!=null && (!(currency instanceof String s) || !s.matches("[A-Z]{3}"))) throw new DomainFailure(400,"INVALID_CURRENCY","통화는 KRW, USD 같은 대문자 3자로 입력해 주세요.");
        r.put("amount",amount);r.put("currency",currency);if(editing)r.put("version",Input.version(b.get("version")));return r;
    }
    static Object empty(Object v) {return "".equals(v)?null:v;}
    Map<String,Object> get(String trip,String id,String actor,String mode,boolean lock) {
        trips.member(trip,actor,mode,lock);
        Map<String,Object> r=Sql.one(db,SELECT+" WHERE r.trip_id=? AND r.id=?",trip,id);
        if(r==null) throw DomainFailure.notFound();return Sql.publicRow(r);
    }
    List<Map<String,Object>> list(String trip,String actor) {
        trips.member(trip,actor,"read",true);
        return db.queryForList(SELECT+" WHERE r.trip_id=? ORDER BY r.created_at,r.id COLLATE \"C\"",trip).stream().map(Sql::publicRow).toList();
    }
    MutationService.Reply save(String trip,String id,String actor,Map<String,Object> in) {
        boolean editing=id!=null;if(!editing)id=Sql.id();
        Map<String,Object> old=editing?Sql.one(db,"SELECT * FROM reservations WHERE trip_id=? AND id=? FOR UPDATE",trip,id):null;
        if(editing && old==null)throw DomainFailure.notFound();
        // Old clients omit both fields. Preserve the locked version on unrelated edits.
        if (editing && !in.containsKey("cancelByLocal")) {
            in=new LinkedHashMap<>(in);
            in.put("cancelByLocal",old.get("cancel_by_local"));
            in.put("cancelByZone",old.get("cancel_by_zone"));
        }
        List<HistoryService.Field> changed=editing?changes(old,in):List.of();
        List<Object> params=new ArrayList<>();for(String f:FIELDS)params.add(in.get(f));
        if(editing) {
            params.add(id);params.add(trip);params.add(in.get("version"));
            Input.changed(db.update("UPDATE reservations SET title=?,type=?,booking_status=?,payment_status=?,provider=?,confirmation_number=?,start_local=?,start_zone=?,end_local=?,end_zone=?,amount=?,currency=?,cancel_by_local=?,cancel_by_zone=?,version=version+1 WHERE id=? AND trip_id=? AND version=? AND version<9007199254740991",params.toArray()));
        } else {
            params.add(id);params.add(trip);params.add(System.currentTimeMillis());
            db.update("INSERT INTO reservations(title,type,booking_status,payment_status,provider,confirmation_number,start_local,start_zone,end_local,end_zone,amount,currency,cancel_by_local,cancel_by_zone,id,trip_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",params.toArray());
        }
        if(!editing || !changed.isEmpty()) {
            HistoryService.Event event=!editing?HistoryService.Event.RESERVATION_CREATED:
                changed.contains(HistoryService.Field.BOOKING_STATUS) && "cancelled".equals(in.get("bookingStatus"))?HistoryService.Event.RESERVATION_CANCELLED:HistoryService.Event.RESERVATION_UPDATED;
            history.append(trip,actor,event,id,null,null,changed);
        }
        return MutationService.Reply.of(editing?200:201,Map.of("reservation",get(trip,id,actor,"read",true)),"reservation",id);
    }
    static List<HistoryService.Field> changes(Map<String,Object> old,Map<String,Object> in) {
        Map<String,Object> before=Sql.publicRow(old);EnumSet<HistoryService.Field> changed=EnumSet.noneOf(HistoryService.Field.class);
        for(String field:FIELDS) {
            Object a=before.get(field),b=in.get(field);
            boolean same=field.equals("amount") && a!=null && b!=null?new java.math.BigDecimal(a.toString()).compareTo(new java.math.BigDecimal(b.toString()))==0:Objects.equals(a,b);
            if(!same)changed.add(switch(field) {
                case "title","type" -> HistoryService.Field.IDENTITY;
                case "bookingStatus" -> HistoryService.Field.BOOKING_STATUS;
                case "paymentStatus" -> HistoryService.Field.PAYMENT_STATUS;
                case "provider","confirmationNumber" -> HistoryService.Field.BOOKING_DETAILS;
                case "amount","currency" -> HistoryService.Field.COST;
                default -> HistoryService.Field.TIMING;
            });
        }
        return List.copyOf(changed);
    }
}

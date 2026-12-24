package dev.yeomoa;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class PlaceService {
    final JdbcTemplate db;
    final TripService trips;
    static final List<String> CATEGORIES=List.of("food","cafe","stay","sight","shopping","other");
    static final String SELECT = """
        SELECT p.id,p.trip_id,p.creator_id,p.name,p.category,p.address,p.google_place_id,
               p.version,p.created_at,u.display_name AS creator_name,
               m.version AS member_version, coalesce(mine.selected,false) AS voted,
               coalesce(mine.version,1) AS vote_version,
               (SELECT count(*) FROM place_votes v
                WHERE v.trip_id=p.trip_id AND v.place_id=p.id AND v.selected) AS vote_count
        FROM places p JOIN users u ON u.id=p.creator_id
        JOIN memberships m ON m.trip_id=p.trip_id AND m.user_id=? AND NOT m.departed
        LEFT JOIN place_votes mine ON mine.trip_id=p.trip_id AND mine.place_id=p.id AND mine.user_id=m.user_id
        """;

    PlaceService(JdbcTemplate db,TripService trips) {this.db=db;this.trips=trips;}

    record PlaceInput(String name,String category,String address,long version,boolean linkSupplied,String googlePlaceId) {}
    PlaceInput input(Object raw,boolean editing) {
        Map<String,Object> body=Input.object(raw,editing?List.of("name","category","address","version","googlePlaceId"):List.of("name","category","address","googlePlaceId"));
        String name=Input.text(body.get("name"),"장소 이름",100);
        String category=Input.choice(body.containsKey("category")?body.get("category"):"other",CATEGORIES,"INVALID_CATEGORY","장소 종류를 확인해 주세요.");
        Object address=body.get("address");
        if(address instanceof String s && Input.trim(s).isEmpty() && !s.matches("(?s).*[\\x00-\\x1f\\x7f].*"))address=null;
        Object googleId=body.get("googlePlaceId");
        if(googleId!=null && (!(googleId instanceof String s) || !s.matches("[A-Za-z0-9_-]{1,255}")))throw new DomainFailure(400,"INVALID_GOOGLE_PLACE_ID","Google 장소 연결을 다시 선택해 주세요.");
        return new PlaceInput(name,category,Input.optional(address,"주소",200),editing?Input.version(body.get("version")):0,body.containsKey("googlePlaceId"),(String)googleId);
    }
    void authorize(String trip,String id,String actor,String mode,boolean lock) {
        trips.member(trip,actor,mode,lock);
        // Deleted rows remain addressable only for receipt authorization; normal reads hide them.
        if(id!=null && Sql.one(db,"SELECT id FROM places WHERE trip_id=? AND id=?",trip,id)==null)throw DomainFailure.notFound();
    }
    Map<String,Object> get(String trip,String id,String actor) {
        trips.member(trip,actor,"read",true);
        Map<String,Object> row=Sql.one(db,SELECT+" WHERE p.trip_id=? AND p.id=? AND NOT p.deleted",actor,trip,id);
        if(row==null)throw DomainFailure.notFound();
        return Sql.publicRow(row);
    }
    List<Map<String,Object>> list(String trip,String actor) {
        trips.member(trip,actor,"read",true);
        return db.queryForList(SELECT+" WHERE p.trip_id=? AND NOT p.deleted ORDER BY p.created_at,p.id COLLATE \"C\"",actor,trip).stream().map(Sql::publicRow).toList();
    }
    MutationService.Reply vote(String trip, String id, String actor, Object raw) {
        var body = Input.object(raw,List.of("voted","voteVersion","memberVersion","version"));
        if (!(body.get("voted") instanceof Boolean voted))
            throw new DomainFailure(400,"INVALID_VOTE","투표 여부를 확인해 주세요.");
        long voteVersion = Input.version(body.get("voteVersion"));
        long placeVersion = Input.version(body.get("version"));
        long memberVersion = Input.version(body.get("memberVersion"));
        // The caller already holds the membership lock. A rejoin cannot reuse an old ballot.
        if (memberVersion != trips.membershipVersion(trip,actor)) Input.changed(0);
        var place = Sql.one(db,"SELECT version FROM places WHERE trip_id=? AND id=? AND NOT deleted FOR SHARE",trip,id);
        if (place == null) throw DomainFailure.notFound();
        if (placeVersion != (long)place.get("version")) Input.changed(0);

        int changed = voteVersion == 1
            ? db.update("""
                INSERT INTO place_votes(trip_id,place_id,user_id,selected,version) VALUES(?,?,?,?,2)
                ON CONFLICT DO NOTHING
                """,trip,id,actor,voted)
            : db.update("""
                UPDATE place_votes SET selected=?,version=version+1
                WHERE trip_id=? AND place_id=? AND user_id=? AND version=? AND version<9007199254740991
                """,voted,trip,id,actor,voteVersion);
        Input.changed(changed);
        // Counts are read from the live list, never replayed from a vote receipt.
        return MutationService.Reply.of(200,Map.of("saved",true),"place",id);
    }
    MutationService.Reply save(String trip,String id,String actor,PlaceInput input) {
        boolean editing=id!=null;
        if(editing) {
            Input.changed(db.update("UPDATE places SET name=?,category=?,address=?,google_place_id=CASE WHEN ? THEN ? ELSE google_place_id END,version=version+1 WHERE trip_id=? AND id=? AND NOT deleted AND version=? AND version<9007199254740991",
                input.name(),input.category(),input.address(),input.linkSupplied(),input.googlePlaceId(),trip,id,input.version()));
        } else {
            id=Sql.id();
            db.update("INSERT INTO places(id,trip_id,creator_id,name,category,address,google_place_id,created_at) VALUES(?,?,?,?,?,?,?,?)",id,trip,actor,input.name(),input.category(),input.address(),input.googlePlaceId(),System.currentTimeMillis());
        }
        return MutationService.Reply.of(editing?200:201,Map.of("place",get(trip,id,actor)),"place",id);
    }
    MutationService.Reply delete(String trip,String id,Object raw) {
        Map<String,Object> body=Input.object(raw,List.of("version"));
        long version=Input.version(body.get("version"));
        Input.changed(db.update("UPDATE places SET deleted=true,version=version+1 WHERE trip_id=? AND id=? AND NOT deleted AND version=? AND version<9007199254740991",trip,id,version));
        db.update("DELETE FROM place_votes WHERE trip_id=? AND place_id=?",trip,id);
        return MutationService.Reply.of(200,Map.of("deleted",true),"place",id);
    }
}

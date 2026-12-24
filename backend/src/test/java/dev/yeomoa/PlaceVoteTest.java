package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;

@YeomoaIntegration
class PlaceVoteTest extends ApiTestSupport {
    private Map<String,Object> ballot(boolean selected, int version) {
        return Map.of("voted",selected,"voteVersion",version,"version",1,"memberVersion",1);
    }

    private String add(Client owner, String path) throws Exception {
        return path + "/" + owner.write("POST",path,Map.of("name","산책로")).id("place");
    }

    @Test void scopedBallotsNeverChangeTheSharedPlaceOrRevealVoters() throws Exception {
        var owner=actor(null,null);
        String id=trip(owner), base="/api/trips/"+id+"/places", place=add(owner,base), vote=place+"/vote";
        var editor=actor("editor",id);
        var viewer=actor("viewer",id);
        var outsider=actor(null,null);
        assertEquals(true,viewer.get("/api/session").item("features").get("placeVotes"));
        assertEquals(403,viewer.write("PUT",vote,ballot(true,1)).status());
        assertEquals(404,outsider.write("PUT",vote,ballot(true,1)).status());
        assertEquals(404,owner.write("PUT",vote.replace(id,trip(owner)),ballot(true,1)).status());
        assertEquals(404,owner.get(vote).status());
        assertEquals(404,owner.write("DELETE",vote,ballot(true,1)).status());
        var bad=new java.util.HashMap<>(ballot(true,1));
        bad.put("userId",editor.id);
        assertEquals(400,owner.write("PUT",vote,bad).status());
        bad.remove("userId");
        bad.put("voted","true");
        assertEquals(400,owner.write("PUT",vote,bad).status());
        assertEquals(200,editor.write("PUT",vote,ballot(true,1)).status());
        var other=viewer.get(place).item("place");
        assertEquals(false,other.get("voted"));
        assertEquals(1,other.get("voteCount"));
        assertEquals(1,other.get("voteVersion"));
        assertEquals(1,other.get("version"));
        assertFalse(viewer.get(base).data().toString().contains(editor.id));
        assertEquals(true,editor.get(place).item("place").get("voted"));
        assertEquals(2,editor.get(place).item("place").get("voteVersion"));
        assertEquals(200,owner.write("PUT",place,Map.of("name","다른 장소","version",1)).status());
        assertEquals(409,owner.write("PUT",vote,ballot(true,1)).status());
    }

    @Test void simultaneousMembersAndStaleSameAccountWrite() throws Exception {
        var owner=actor(null,null);
        String id=trip(owner), place=add(owner,"/api/trips/"+id+"/places"), vote=place+"/vote";
        var editor=actor("editor",id);
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var a=pool.submit(()->owner.write("PUT",vote,ballot(true,1)).status());
            var b=pool.submit(()->editor.write("PUT",vote,ballot(true,1)).status());
            var c=pool.submit(()->editor.write("PUT",vote,ballot(true,1)).status());
            assertEquals(200,a.get());
            assertEquals(List.of(200,409),java.util.stream.Stream.of(b.get(),c.get()).sorted().toList());
        }
        assertEquals(2,owner.get(place).item("place").get("voteCount"));
        assertEquals(200,editor.write("PUT",vote,ballot(false,2)).status());
        assertEquals(409,editor.write("PUT",vote,ballot(true,1)).status());
        assertEquals(1,owner.get(place).item("place").get("voteCount"));
        assertEquals(3,editor.get(place).item("place").get("voteVersion"));
    }

    @Test void downgradePreservesVoteButRejectsNewWritesAndReplay() throws Exception {
        var owner = actor(null,null);
        String id = trip(owner), base = "/api/trips/"+id, place = add(owner,base+"/places");
        var editor = actor("editor",id);
        String vote = place+"/vote", key = Sql.id();
        assertEquals(200,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(200,owner.write("PUT",base+"/members/"+editor.id,Map.of("version",1,"role","viewer")).status());
        assertEquals(403,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(403,editor.write("PUT",vote,ballot(false,2)).status());
        assertEquals(1,editor.get(place).item("place").get("voteCount"));
        assertEquals(1,owner.get(place).item("place").get("voteCount"));
    }

    @Test void removalClearsOnlyTheRemovedMembersVotesInThatTrip() throws Exception {
        var owner = actor(null,null);
        String id = trip(owner), base = "/api/trips/"+id, place = add(owner,base+"/places");
        var editor = actor("editor",id);
        String vote = place+"/vote", key = Sql.id();
        String other = add(editor,"/api/trips/"+trip(editor)+"/places");
        assertEquals(200,owner.write("PUT",vote,ballot(true,1)).status());
        assertEquals(200,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(200,editor.write("PUT",other+"/vote",ballot(true,1)).status());
        assertEquals(2,owner.get(place).item("place").get("voteCount"));
        assertEquals(200,owner.write("POST",base+"/remove-member",
            Map.of("memberId",editor.id,"version",1,"adminVersion",1)).status());
        assertEquals(404,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(1,owner.get(place).item("place").get("voteCount"));
        assertEquals(true,owner.get(place).item("place").get("voted"));
        assertEquals(true,editor.get(other).item("place").get("voted"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM place_votes WHERE trip_id=? AND user_id=?",
            Integer.class,id,editor.id));
    }

    @Test void accountWithdrawalClearsActiveAndWithdrawnBallots() throws Exception {
        var owner = actor(null,null);
        String id = trip(owner), path = "/api/trips/"+id+"/places", place = add(owner,path);
        var editor = actor("editor",id);
        String pass = Sql.id(), key = Sql.id(), vote = place+"/vote", other = add(owner,path)+"/vote";
        db.update("UPDATE users SET credential=? WHERE id=?",auth.passwords.encode(pass),editor.id);
        assertEquals(200,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(200,editor.write("PUT",other,ballot(true,1)).status());
        assertEquals(200,editor.write("PUT",other,ballot(false,2)).status());
        assertEquals(200,editor.write("DELETE","/api/account",Map.of("version",1,"currentPassword",pass,
            "managed",List.of(),"confirm","회원 탈퇴")).status());
        assertEquals(401,editor.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(0,owner.get(place).item("place").get("voteCount"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM place_votes WHERE user_id=?",Integer.class,editor.id));
    }

    @Test void replayChecksCurrentAccessAndNeverRestoresAnOldVote() throws Exception {
        var owner=actor(null,null);
        String id=trip(owner), base="/api/trips/"+id, place=add(owner,base+"/places"), vote=place+"/vote", key=Sql.id();
        var editor=actor("editor",id);
        assertEquals(200,editor.write("PUT",vote,ballot(true,1),key).status());
        assertTrue(editor.write("PUT",vote,ballot(true,1),key).headers().firstValue("Idempotency-Replayed").isPresent());
        assertEquals(409,editor.write("PUT",vote,ballot(false,2),key).status());
        assertEquals(200,editor.write("POST",base+"/leave",Map.of("version",1)).status());
        assertEquals(0,owner.get(place).item("place").get("voteCount"));
        assertEquals(404,editor.write("PUT",vote,ballot(true,1),key).status());
        var invite=owner.write("POST",base+"/invitations",Map.of("role","editor")).item("invitation");
        assertTrue(editor.write("POST","/api/invitations/accept",Map.of("token",invite.get("token"))).status()<300);
        assertEquals(409,editor.write("PUT",vote,ballot(true,1)).status());
        assertEquals(false,editor.get(place).item("place").get("voted"));
        assertEquals(200,owner.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(200,owner.write("DELETE",place,Map.of("version",1)).status());
        assertEquals(404,owner.write("PUT",vote,ballot(true,1),key).status());
        assertEquals(404,owner.write("PUT",vote,ballot(true,1)).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM place_votes",Integer.class));
    }
}

package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;

/** Rehearse the deployed V7 boundary using synthetic rows and the actual migrations. */
@YeomoaIntegration
class ReleaseUpgradeTest extends ApiTestSupport {
    private Flyway migrateTo(String schema, String version) {
        return Flyway.configure().dataSource(db.getDataSource())
            .schemas(schema).defaultSchema(schema).locations("classpath:db/migration")
            .target(version).load();
    }

    private void seedV7(String schema) throws Exception {
        migrateTo(schema, "7").migrate();
        String prefix = schema + ".";
        db.update("INSERT INTO " + prefix + "users VALUES ('owner','owner','합성 관리자','dummy'),('viewer','viewer','합성 동행','dummy')");
        db.update("INSERT INTO " + prefix + "sessions VALUES ('synthetic-session','owner','synthetic-csrf',4102444800000)");
        db.update("INSERT INTO " + prefix + "trips(id,name,destination,start_date,end_date,version,created_at) VALUES ('trip','합성 여행','서울','2030-01-02','2030-01-03',7,0)");
        db.update("INSERT INTO " + prefix + "memberships(trip_id,user_id,role,version) VALUES ('trip','owner','admin',2),('trip','viewer','viewer',3)");
        db.update("INSERT INTO " + prefix + "tasks(id,trip_id,creator_id,name,status,due_date,assignee_id,scope,version,created_at) VALUES ('shared','trip','owner','공동 준비','progress','2030-01-01','viewer','shared',4,0),('private','trip','owner','개인 준비','done',NULL,NULL,'private',5,1)");
        db.update("INSERT INTO " + prefix + "places(id,trip_id,creator_id,name,version,created_at) VALUES ('place','trip','owner','직접 저장한 장소',3,0)");
        db.update("INSERT INTO " + prefix + "itinerary_versions VALUES ('trip',6)");
        db.update("INSERT INTO " + prefix + "itinerary_entries(id,trip_id,creator_id,day,title,place_id,place_name,position,created_at) VALUES ('entry','trip','owner','2030-01-02','방문 예정','place','직접 저장한 장소',0,0)");
        db.update("INSERT INTO " + prefix + "reservations(id,trip_id,title,type,booking_status,payment_status,amount,currency,version,created_at) VALUES ('booking','trip','합성 숙소','stay','confirmed','paid','123.45','USD',8,0)");
        byte[] original = java.nio.file.Files.readAllBytes(java.nio.file.Path.of("/fixtures/예약 확인.pdf"));
        String sha256 = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(original));
        db.update("INSERT INTO " + prefix + "attachments(id,reservation_id,name,mime,size,storage_key,sha256,created_at,state) VALUES ('file','booking','합성.pdf','application/pdf',?,repeat('a',64),?,0,'ready')", original.length, sha256);
        db.update("UPDATE " + prefix + "storage_usage SET active_bytes=?", original.length);
        db.update("INSERT INTO " + prefix + "invitations(token_hash,trip_id,creator_id,role,expires_at) VALUES ('synthetic-invite','trip','owner','editor',4102444800000)");
        db.update("INSERT INTO " + prefix + "idempotency VALUES ('owner','synthetic-key',repeat('c',64),201,'{}','reservation','booking')");
        db.update("INSERT INTO " + prefix + "trip_history(trip_id,actor_id,occurred_at,event_code,reservation_id,field_groups) VALUES ('trip','owner',0,'reservation.created','booking','{identity}')");
    }

    // Keep only V7 columns so newly added defaults cannot conceal a change to old values.
    private Map<String, List<Map<String, Object>>> snapshot(String schema) {
        Map<String, List<Map<String, Object>>> result = new LinkedHashMap<>();
        List<String> tables = db.queryForList("SELECT table_name FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE' AND table_name<>'flyway_schema_history' ORDER BY table_name", String.class, schema);
        for (String table : tables) {
            result.put(table, db.queryForList("SELECT * FROM " + schema + "." + table));
        }
        return result;
    }

    private void assertOriginalRows(String schema, Map<String, List<Map<String, Object>>> before) {
        before.forEach((table, rows) -> {
            List<Map<String, Object>> current = db.queryForList("SELECT * FROM " + schema + "." + table);
            assertEquals(rows.size(), current.size(), table);
            for (Map<String, Object> row : rows) {
                // PostgreSQL JDBC Array wrappers are connection-specific, compare their values.
                assertTrue(current.stream().anyMatch(candidate -> row.entrySet().stream().allMatch(entry ->
                    equivalent(entry.getValue(), candidate.get(entry.getKey())))), table + " changed a V7 row");
            }
        });
    }

    private boolean equivalent(Object expected, Object actual) {
        try {
            if (expected instanceof java.sql.Array left && actual instanceof java.sql.Array right) {
                return java.util.Arrays.deepEquals((Object[]) left.getArray(), (Object[]) right.getArray());
            }
            return java.util.Objects.equals(expected, actual);
        } catch (java.sql.SQLException error) {
            throw new AssertionError(error);
        }
    }

    private void assertLatest(String schema) {
        var latest = migrateTo(schema, "latest");
        latest.validate();
        assertEquals(0, latest.migrate().migrationsExecuted);
        assertEquals(16, db.queryForObject("SELECT count(*) FROM " + schema + ".flyway_schema_history WHERE success AND version IS NOT NULL", Integer.class));
        assertEquals(2, db.queryForObject("SELECT count(*) FROM " + schema + ".memberships WHERE NOT departed AND NOT archived AND rejoin_after=0 AND read_through=1", Integer.class));
        assertEquals(1, db.queryForObject("SELECT count(*) FROM " + schema + ".users WHERE id='owner' AND account_version=1", Integer.class));
        assertEquals(1, db.queryForObject("SELECT count(*) FROM " + schema + ".reservations WHERE cancel_by_local IS NULL AND cancel_by_zone IS NULL", Integer.class));
        for (String table : List.of("atlas_marks", "expenses", "expense_shares", "settlements", "trip_budgets", "place_votes", "personal_task_templates")) {
            assertEquals(0, db.queryForObject("SELECT count(*) FROM " + schema + "." + table, Integer.class), table);
        }
        // New history must not collide with the preserved identity sequence.
        Long next = db.queryForObject("INSERT INTO " + schema + ".trip_history(trip_id,actor_id,occurred_at,event_code,reservation_id,field_groups) VALUES ('trip','owner',1,'reservation.updated','booking','{identity}') RETURNING id", Long.class);
        assertTrue(next > 1);
    }

    @Test void v7ToLatestPreservesDataDefaultsAndReplay() throws Exception {
        String old = "rehearsal_v7", upgraded = "rehearsal_v16";
        boolean exported = false;
        try {
            seedV7(old);
            seedV7(upgraded);
            var before = snapshot(upgraded);
            assertEquals(9, migrateTo(upgraded, "latest").migrate().migrationsExecuted);
            assertOriginalRows(upgraded, before);
            assertLatest(upgraded);
            // Only the dedicated --upgrade runner keeps schemas for pg_dump/restore.
            exported = "1".equals(System.getenv("YEOMOA_REHEARSAL_EXPORT"));
        } finally {
            if (!exported) {
                db.execute("DROP SCHEMA IF EXISTS " + old + " CASCADE");
                db.execute("DROP SCHEMA IF EXISTS " + upgraded + " CASCADE");
            }
        }
    }

    @Test void failedV12RollsBackItsDDLAndCanResumeWithoutRepair() throws Exception {
        String schema = "rehearsal_failure";
        try {
            seedV7(schema);
            var before = snapshot(schema);
            // V12 updates existing memberships. Fail inside that SQL transaction.
            db.execute("CREATE FUNCTION " + schema + ".reject_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic migration failure'; END $$");
            db.execute("CREATE TRIGGER synthetic_failure BEFORE UPDATE ON " + schema + ".memberships FOR EACH ROW EXECUTE FUNCTION " + schema + ".reject_update()");
            assertThrows(FlywayException.class, () -> migrateTo(schema, "latest").migrate());
            assertEquals("11", db.queryForObject("SELECT version FROM " + schema + ".flyway_schema_history WHERE success AND version IS NOT NULL ORDER BY installed_rank DESC LIMIT 1", String.class));
            assertEquals(0, db.queryForObject("SELECT count(*) FROM information_schema.columns WHERE table_schema=? AND table_name='memberships' AND column_name='read_through'", Integer.class, schema));
            assertOriginalRows(schema, before);
            db.execute("DROP TRIGGER synthetic_failure ON " + schema + ".memberships");
            db.execute("DROP FUNCTION " + schema + ".reject_update()");
            assertEquals(5, migrateTo(schema, "latest").migrate().migrationsExecuted);
            assertOriginalRows(schema, before);
            assertLatest(schema);
        } finally {
            db.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
        }
    }
}

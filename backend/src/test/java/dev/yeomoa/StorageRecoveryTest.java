// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(classes={YeomoaApplication.class,ApiIntegrationTest.CommitFaultConfiguration.class},webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"yeomoa.storage.min-free-bytes=0"})
class StorageRecoveryTest {
    @Test void pngParserUsesDeclaredRowsPassesAndSmallValidControls() throws Exception {
        Path file=Files.createTempFile("png-parser-",".png");
        try {
            for(int[] mode:new int[][]{{1,0},{2,0},{4,0},{8,0},{16,0},{8,2},{16,2},{1,3},{2,3},{4,3},{8,3},{8,4},{16,4},{8,6},{16,6}}) {
                int samples=switch(mode[1]) {case 2->3;case 4->2;case 6->4;default->1;};
                Files.write(file,ApiIntegrationTest.png(1,1,mode[0],mode[1],0,new byte[1+(samples*mode[0]+7)/8]));assertDoesNotThrow(()->FileValidation.validate(file,"image/png"));
            }
            // A 1x2 Adam7 grayscale image declares two two-byte rows in separate nonempty passes.
            Files.write(file,ApiIntegrationTest.png(1,2,8,0,1,new byte[4]));assertDoesNotThrow(()->FileValidation.validate(file,"image/png"));
            for(int size:List.of(0,1,2,3,5)) {
                Files.write(file,ApiIntegrationTest.png(1,2,8,0,1,new byte[size]));assertEquals("INVALID_FILE",assertThrows(DomainFailure.class,()->FileValidation.validate(file,"image/png")).code);
            }
            Files.write(file,ApiIntegrationTest.png(0xffffffffL,0xffffffffL,16,6,0,new byte[1]));assertThrows(DomainFailure.class,()->FileValidation.validate(file,"image/png"));
            Files.write(file,ApiIntegrationTest.overflowPng());assertEquals("INVALID_FILE",assertThrows(DomainFailure.class,()->FileValidation.validate(file,"image/png")).code);
            Files.write(file,ApiIntegrationTest.png(10_000,10_000,8,0,0,new byte[1]));assertThrows(DomainFailure.class,()->FileValidation.validate(file,"image/png"));
        } finally {Files.deleteIfExists(file);}
    }
    public static class CorruptionProcess {
        public static void main(String[] args) throws Exception {
            if(!"yes".equals(System.getenv("YEOMOA_CORRUPTION_TEST_OPT_IN")) || args.length!=1 || !args[0].matches("[0-9a-f]{64}"))throw new IllegalArgumentException("Explicit isolated corruption fixture required");
            Path file=Path.of(System.getenv("YEOMOA_STORAGE_ROOT")).resolve("objects").resolve(args[0]);
            try(FileChannel channel=FileChannel.open(file,StandardOpenOption.READ,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)) {
                long middle=channel.size()/2;ByteBuffer byteValue=ByteBuffer.allocate(1);channel.read(byteValue,middle);byteValue.array()[0]^=1;byteValue.clear();channel.write(byteValue,middle);channel.force(true);
            }
            System.out.println("Same-length synthetic external write flushed.");
        }
    }
    public static class ImportProcess {
        public static void main(String[] args) throws Exception {
            if(!"yes".equals(System.getenv("YEOMOA_IMPORT_TEST_OPT_IN")))throw new IllegalArgumentException("Explicit isolated process fixture required");
            var app=new org.springframework.boot.SpringApplication(YeomoaApplication.class);app.setWebApplicationType(org.springframework.boot.WebApplicationType.NONE);
            try(var context=app.run()) {
                FileStorage storage=context.getBean(FileStorage.class);
                if(args.length==1 && args[0].equals("crash"))storage.hook=p->{if(p.equals("importFile"))Runtime.getRuntime().halt(73);};
                context.getBean(LegacyImport.class).run(Path.of(System.getenv("YEOMOA_IMPORT_MANIFEST")));
                System.out.println("Actual offline import and consistency verification complete.");
            }
        }
    }
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    @Autowired FileStorage storage;
    @Autowired MutationService mutations;
    @Autowired PreparationService tasks;
    ApiIntegrationTest f;
    @BeforeEach void setup() throws Exception {f=new ApiIntegrationTest();f.port=port;f.db=db;f.auth=auth;f.storage=storage;f.mutations=mutations;f.tasks=tasks;f.reset();}
    @AfterEach void release() {storage.hook=p->{};}
    record Fixture(ApiIntegrationTest.Client reader,ApiIntegrationTest.Client admin,String trip,String reservation,String path,String id,String key,byte[] bytes,String storageKey) {
        String content(){return path+"/"+id+"/content";}
    }
    Fixture fixture() throws Exception {
        var admin=f.actor(null,null);String trip=f.trip(admin),reservation=f.reservation(admin,trip),path=f.path(trip,reservation);var reader=f.actor("editor",trip);
        byte[] bytes=Files.readAllBytes(Path.of("/fixtures/예약 확인.pdf"));String key=Sql.id();var r=reader.upload(path,bytes,key,"application/pdf","synthetic.pdf");assertEquals(201,r.status());String id=r.id("attachment");
        return new Fixture(reader,admin,trip,reservation,path,id,key,bytes,db.queryForObject("SELECT storage_key FROM attachments WHERE id=?",String.class,id));
    }
    static void await(CountDownLatch latch) {try {if(!latch.await(4,TimeUnit.SECONDS))throw new AssertionError("Test hook deadline");}catch(InterruptedException e){Thread.currentThread().interrupt();throw new AssertionError(e);}}
    void noReaderTransaction() {
        assertEquals(0,db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND state='idle in transaction'",Integer.class));
        assertEquals(0,((com.zaxxer.hikari.HikariDataSource)db.getDataSource()).getHikariPoolMXBean().getActiveConnections());
    }
    void competingSql(Fixture x,String kind) {
        switch(kind) {
            case "member"->db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",x.trip(),x.reader().id);
            case "role"->db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",x.trip(),x.reader().id);
            case "session"->db.update("DELETE FROM sessions WHERE user_id=?",x.reader().id);
            default->throw new IllegalArgumentException();
        }
    }
    @ParameterizedTest @ValueSource(strings={"member:GET","role:GET","session:GET","member:HEAD","role:HEAD","session:HEAD"}) void shareLocksHeldThroughOpenBlockRealNonkeyRevocation(String input) throws Exception {
        String kind=input.split(":")[0],method=input.split(":")[1];
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("beforeOpen") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->x.reader().call(method,x.content(),null,null,Map.of()));await(held);
            Future<?> revoke=pool.submit(()->competingSql(x,kind));
            long until=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(600);boolean blocked=false;
            while(System.nanoTime()<until) {if(db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0",Integer.class)>0){blocked=true;break;}Thread.onSpinWait();}
            assertTrue(blocked,"pg_blocking_pids must observe real SHARE conflict");assertFalse(revoke.isDone());release.countDown();
            assertArrayEquals(method.equals("HEAD")?new byte[0]:x.bytes(),read.get().bytes());revoke.get();
            assertEquals(kind.equals("session")?401:kind.equals("role")?200:404,x.reader().get(x.content()).status());
            if(kind.equals("role"))assertEquals(403,x.reader().upload(x.path(),x.bytes(),x.key(),"application/pdf","synthetic.pdf").status());
        } finally {release.countDown();}
    }
    @Test void deleteWaitsBeforeOpenThenSameDescriptorSurvivesUnlink() throws Exception {
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("beforeOpen") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->x.reader().get(x.content()));await(held);
            Future<ApiIntegrationTest.Result> delete=pool.submit(()->x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)));
            long until=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(600);boolean blocked=false;
            while(System.nanoTime()<until)if(db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0",Integer.class)>0){blocked=true;break;}
            assertTrue(blocked);release.countDown();assertArrayEquals(x.bytes(),read.get().bytes());assertEquals(200,delete.get().status());assertFalse(Files.exists(storage.object(x.storageKey())));
        } finally {release.countDown();}
    }
    @ParameterizedTest @ValueSource(strings={"member","role","session","delete"}) void descriptorOpenedFirstReleasesDatabaseBeforeHeldHash(String kind) throws Exception {
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("afterOpen") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->x.reader().call("GET",x.content(),null,null,Map.of("Range","bytes=0-7")));await(held);noReaderTransaction();
            if(kind.equals("delete"))assertEquals(200,x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)).status());else competingSql(x,kind);
            release.countDown();var r=read.get();assertEquals(206,r.status());assertArrayEquals(Arrays.copyOf(x.bytes(),8),r.bytes());
            if(!kind.equals("role"))assertEquals(kind.equals("session")?401:404,x.reader().get(x.content()).status());
        } finally {release.countDown();}
    }
    @ParameterizedTest @ValueSource(strings={"member","role","session","delete"}) void winningMutationDeniesNewOpenEvenBeforeDelayedUnlink(String kind) throws Exception {
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();long opened=storage.openCount.get();
        storage.hook=p->{if(p.equals("beforeLocks") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->kind.equals("role")?x.reader().upload(x.path(),x.bytes(),x.key(),"application/pdf","synthetic.pdf"):x.reader().get(x.content()));await(held);
            if(kind.equals("delete"))db.update("UPDATE attachments SET state='deleted',name=NULL,mime=NULL,size=NULL,storage_key=NULL,sha256=NULL,version=version+1 WHERE id=?",x.id());else competingSql(x,kind);
            assertTrue(Files.exists(storage.object(x.storageKey())));release.countDown();assertEquals(kind.equals("session")?401:kind.equals("role")?403:404,read.get().status());assertEquals(opened,storage.openCount.get());
            if(!kind.equals("role"))for(String method:List.of("GET","HEAD"))assertEquals(kind.equals("session")?401:404,x.reader().call(method,x.content(),null,null,Map.of("Range","bytes=0-0")).status());
            assertEquals(opened,storage.openCount.get());
        } finally {release.countDown();}
    }
    @ParameterizedTest @ValueSource(strings={"member","role","session","delete"}) void uploadReplayFinalAuthorizationAfterWholeHash(String kind) throws Exception {
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("beforeHash") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> replay=pool.submit(()->x.reader().upload(x.path(),x.bytes(),x.key(),"application/pdf","synthetic.pdf"));await(held);noReaderTransaction();
            if(kind.equals("delete"))assertEquals(200,x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)).status());else competingSql(x,kind);
            release.countDown();assertEquals(kind.equals("delete")?410:kind.equals("session")?401:kind.equals("role")?403:404,replay.get().status());
        } finally {release.countDown();}
    }
    @ParameterizedTest @ValueSource(strings={"whole","range","replay"}) void stableSameLengthCorruptionIsDetectedBeforeSuccessAndLatchesHead(String kind) throws Exception {
        Fixture x=fixture();Path object=storage.object(x.storageKey());byte[] corrupt=x.bytes().clone();corrupt[corrupt.length/2]^=1;Files.write(object,corrupt);FileStorage.forceFile(object);
        long hashed=storage.hashBytes.get();assertEquals(200,x.reader().call("HEAD",x.content(),null,null,Map.of()).status());assertEquals(hashed,storage.hashBytes.get());
        var result=kind.equals("replay")?x.reader().upload(x.path(),x.bytes(),x.key(),"application/pdf","synthetic.pdf"):x.reader().call("GET",x.content(),null,null,kind.equals("range")?Map.of("Range","bytes=0-0"):Map.of());
        assertEquals(503,result.status());assertTrue(storage.degraded.get());assertEquals(x.bytes().length,storage.hashBytes.get()-hashed);
        assertEquals(503,x.reader().call("HEAD",x.content(),null,null,Map.of()).status());assertEquals(1,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
        assertEquals(200,x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)).status());assertEquals(404,x.reader().get(x.content()).status());assertEquals(410,x.reader().upload(x.path(),x.bytes(),x.key(),"application/pdf","synthetic.pdf").status());
    }
    @Test void ninthVerificationPermitIsNonqueuedAndHashBudgetFailsClosed() throws Exception {
        Fixture x=fixture();storage.contents.acquire(8);long opens=storage.openCount.get(),lookups=auth.lookups.get();
        try {assertEquals(429,x.reader().get(x.content()).status());assertEquals(opens,storage.openCount.get());assertEquals(lookups,auth.lookups.get());}finally {storage.contents.release(8);}
        storage.hashBudgetNanos=1;assertEquals(503,x.reader().get(x.content()).status());assertTrue(storage.degraded.get());
    }
    @ParameterizedTest @ValueSource(strings={"promoted","beforeReceipt","beforeCommit","deleteBeforeReceipt"}) void transactionFaultNeverPublishesMissingBytesOrLosesTombstoneAtomicity(String point) throws Exception {
        Fixture x=fixture();AtomicBoolean once=new AtomicBoolean();storage.hook=p->{if(p.equals(point) && once.compareAndSet(false,true))throw new IllegalStateException("synthetic fault");};
        if(point.equals("deleteBeforeReceipt")) {
            assertEquals(500,x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)).status());assertEquals("ready",db.queryForObject("SELECT state FROM attachments WHERE id=?",String.class,x.id()));assertArrayEquals(x.bytes(),x.reader().get(x.content()).bytes());
        } else {
            String key=Sql.id();assertEquals(500,x.reader().upload(x.path(),x.bytes(),key,"application/pdf","synthetic.pdf").status());assertEquals(1,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM idempotency WHERE key=?",Integer.class,key));storage.hook=p->{};assertEquals(201,x.reader().upload(x.path(),x.bytes(),key,"application/pdf","synthetic.pdf").status());
        }
    }
    @Test void storageNamespaceFencingAuditDetectsSameLengthAndRemovesOnlyOrphans() throws Exception {
        Fixture x=fixture();assertThrows(IOException.class,()->new FileStorage(storage.root,"yeomoa-spring-developer1-test",storage.maxBytes,0,db));
        Path alternate=Files.createTempDirectory("yeomoa-spring-audit-");Files.createDirectories(alternate.resolve("objects"));Files.createDirectories(alternate.resolve("stages"));Files.writeString(alternate.resolve("owner"),"yeomoa-spring-audit-test");
        byte[] corrupt=x.bytes().clone();corrupt[corrupt.length/2]^=1;Files.write(alternate.resolve("objects").resolve(x.storageKey()),corrupt);
        assertThrows(DomainFailure.class,()->new FileStorage(alternate,"yeomoa-spring-audit-test",storage.maxBytes,0,db));
        Files.write(alternate.resolve("objects").resolve(x.storageKey()),x.bytes());String orphan=FileStorage.randomKey();Files.write(alternate.resolve("objects").resolve(orphan),new byte[]{1});
        try(FileStorage restored=new FileStorage(alternate,"yeomoa-spring-audit-test",storage.maxBytes,0,db)) {assertFalse(Files.exists(restored.object(orphan)));assertFalse(restored.degraded.get());}
        try(var walk=Files.walk(alternate)){for(Path p:walk.sorted(Comparator.reverseOrder()).toList())Files.delete(p);}
    }
    @ParameterizedTest @ValueSource(strings={"short","long","io"}) void descriptorSizeEofAndIoFailuresRefuseHeadersAndBoundReads(String kind) throws Exception {
        Fixture x=fixture();long before=storage.hashBytes.get();AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("beforeHash") && once.compareAndSet(false,true))try {
            if(kind.equals("short"))try(var c=FileChannel.open(storage.object(x.storageKey()),StandardOpenOption.WRITE)){c.truncate(1);}
            else if(kind.equals("long"))Files.write(storage.object(x.storageKey()),new byte[]{1},StandardOpenOption.APPEND);
            else Thread.currentThread().interrupt();
        } catch(IOException e){throw new UncheckedIOException(e);}};
        assertEquals(503,x.reader().get(x.content()).status());assertTrue(storage.hashBytes.get()-before<=x.bytes().length+1L);assertTrue(storage.degraded.get());
    }
    @Test void externalWriterAfterHashIsExplicitResidualRatherThanImpossibleGuarantee() throws Exception {
        Fixture x=fixture();byte[] changed=x.bytes().clone();changed[changed.length/2]^=1;AtomicBoolean once=new AtomicBoolean();
        storage.hook=p->{if(p.equals("afterHash") && once.compareAndSet(false,true))try{Files.write(storage.object(x.storageKey()),changed);FileStorage.forceFile(storage.object(x.storageKey()));}catch(IOException e){throw new UncheckedIOException(e);}};
        var result=x.reader().get(x.content());assertEquals(200,result.status());assertArrayEquals(changed,result.bytes());assertFalse(storage.degraded.get());
    }
    @Test void collidingOpaqueAllocationCannotReplaceExistingOriginal() throws Exception {
        Fixture x=fixture();AtomicInteger calls=new AtomicInteger();storage.keySource=()->calls.getAndIncrement()==0?x.storageKey():FileStorage.randomKey();
        var result=x.reader().upload(x.path(),x.bytes(),Sql.id(),"application/pdf","new.pdf");assertEquals(201,result.status());assertTrue(calls.get()>=2);assertArrayEquals(x.bytes(),Files.readAllBytes(storage.object(x.storageKey())));
    }
    @ParameterizedTest @ValueSource(strings={"logout","rotation"}) void actualSessionWritersWaitWithoutLockUpgrade(String kind) throws Exception {
        Fixture x=fixture();String password="synthetic-rotation-password";db.update("UPDATE users SET credential=? WHERE id=?",auth.passwords.encode(password),x.reader().id);String oldCookie=x.reader().cookie;
        CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();storage.hook=p->{if(p.equals("beforeOpen") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->x.reader().get(x.content()));await(held);
            Future<ApiIntegrationTest.Result> change=pool.submit(()->kind.equals("logout")?x.reader().write("POST","/api/logout",Map.of()):x.reader().write("POST","/api/login",Map.of("username","u"+x.reader().id,"password",password)));
            long until=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(800);boolean blocked=false;while(System.nanoTime()<until)if(db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0",Integer.class)>0){blocked=true;break;}
            assertTrue(blocked);release.countDown();assertArrayEquals(x.bytes(),read.get().bytes());assertEquals(200,change.get().status());assertEquals(401,x.reader().call("GET",x.content(),null,null,Map.of("Cookie",oldCookie)).status());
        } finally {release.countDown();}
    }
    @Test void heldDeliveryOwnsNoConnectionAndOpenedDescriptorSurvivesDelete() throws Exception {
        Fixture x=fixture();CountDownLatch held=new CountDownLatch(1),release=new CountDownLatch(1);AtomicBoolean once=new AtomicBoolean();storage.hook=p->{if(p.equals("beforeStream") && once.compareAndSet(false,true)){held.countDown();await(release);}};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<ApiIntegrationTest.Result> read=pool.submit(()->x.reader().get(x.content()));await(held);noReaderTransaction();assertEquals(200,x.admin().write("DELETE",x.path()+"/"+x.id(),Map.of("version",1)).status());noReaderTransaction();release.countDown();assertArrayEquals(x.bytes(),read.get().bytes());assertEquals(404,x.reader().get(x.content()).status());
        } finally {release.countDown();}
    }
    @Test void realCommitWithLostAcknowledgementRetainsBytesAndRetriesWithoutDuplication() throws Exception {
        Fixture x=fixture();String key=Sql.id();AtomicBoolean once=new AtomicBoolean();storage.hook=p->{if(p.equals("beforeCommit") && once.compareAndSet(false,true))ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);};
        assertEquals(500,x.reader().upload(x.path(),x.bytes(),key,"application/pdf","unknown-commit.pdf").status());
        assertEquals(1,db.queryForObject("SELECT count(*) FROM idempotency WHERE key=?",Integer.class,key));assertEquals(2,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
        String id=db.queryForObject("SELECT resource_id FROM idempotency WHERE key=?",String.class,key),object=db.queryForObject("SELECT storage_key FROM attachments WHERE id=?",String.class,id);assertArrayEquals(x.bytes(),Files.readAllBytes(storage.object(object)));
        storage.hook=p->{};var replay=x.reader().upload(x.path(),x.bytes(),key,"application/pdf","unknown-commit.pdf");assertEquals(201,replay.status());assertEquals("true",replay.headers().firstValue("idempotency-replayed").orElseThrow());assertEquals(id,replay.id("attachment"));assertEquals(2,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
    }
}

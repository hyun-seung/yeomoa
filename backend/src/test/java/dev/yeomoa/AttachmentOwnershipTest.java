package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.support.*;

class AttachmentOwnershipTest {
    @TempDir Path root;
    enum Boundary { AFTER_OPEN, AFTER_ACTION, BEFORE_COMMIT, COMMIT }

    static class Transactions extends AbstractPlatformTransactionManager {
        Boundary boundary;
        @Override protected Object doGetTransaction() {return new Object();}
        @Override protected void doBegin(Object tx,TransactionDefinition definition) {}
        @Override protected void prepareForCommit(DefaultTransactionStatus status) {
            if(boundary==Boundary.BEFORE_COMMIT)WebConfiguration.RequestBudget.current.get().aborted=true;
        }
        @Override protected void doCommit(DefaultTransactionStatus status) {
            if(boundary==Boundary.COMMIT)throw new TransactionSystemException("Synthetic commit failure");
        }
        @Override protected void doRollback(DefaultTransactionStatus status) {}
    }
    static class Auth extends AuthenticationService {
        Runnable afterOpen=()->{};
        int checks;
        Auth(Transactions tx) {super(null,tx);}
        @Override Session current(Session session,boolean lock,boolean update) {
            if(++checks==2)afterOpen.run();
            return session;
        }
    }
    static class Storage extends FileStorage {
        FileChannel opened;
        Storage(Path root) throws IOException {super(root,"yeomoa-spring-ownership-test",20_000_000,0,null);}
        @Override void audit() {}
        @Override FileChannel open(String key,long size) {return opened=super.open(key,size);}
    }
    static class Attachments extends AttachmentService {
        final Map<String,Object> row;
        Attachments(MutationService mutations,Auth auth,Storage storage,String key) {
            super(null,mutations,auth,null,storage);
            row=Map.of("state","ready","storage_key",key,"size",1L);
        }
        @Override void authorize(String trip,String reservation,String actor,String mode,boolean lock) {}
        @Override Map<String,Object> attachment(String reservation,String id,boolean deleted,boolean share) {return row;}
    }
    @AfterEach void clearBudget() {WebConfiguration.RequestBudget.current.remove();}

    @ParameterizedTest @EnumSource(Boundary.class)
    void failedEnclosingTransactionClosesOpenedDescriptor(Boundary boundary) throws Exception {
        Transactions tx=new Transactions();tx.boundary=boundary;
        WebConfiguration.transactionDeadline().postProcessAfterInitialization(tx,"ownershipTransactions");
        Auth auth=new Auth(tx);
        RuntimeException callbackFailure=new IllegalStateException("Synthetic post-open failure");
        auth.afterOpen=()->{
            if(boundary==Boundary.AFTER_OPEN)throw callbackFailure;
            if(boundary==Boundary.AFTER_ACTION)WebConfiguration.RequestBudget.current.get().aborted=true;
        };
        try(Storage storage=new Storage(root)) {
            String key="1".repeat(64);Files.write(storage.object(key),new byte[]{1});
            Attachments service = new Attachments(new MutationService(null, tx, auth, null, null),auth,storage,key);
            WebConfiguration.RequestBudget.current.set(new WebConfiguration.RequestBudget(TimeUnit.SECONDS.toNanos(5)));
            try {
                RuntimeException failure=assertThrows(RuntimeException.class,()->service.lockedOpen(session(),"trip","reservation","attachment",false,null,null));
                if(boundary==Boundary.AFTER_OPEN)assertSame(callbackFailure,failure);
                else if(boundary==Boundary.COMMIT)assertInstanceOf(TransactionSystemException.class,failure);
                else assertEquals("REQUEST_TIMEOUT",assertInstanceOf(DomainFailure.class,failure).code);
                assertNotNull(storage.opened);assertFalse(storage.opened.isOpen(),"The caller never received ownership after a failed transaction");
            } finally {if(storage.opened!=null)storage.opened.close();}
        }
    }
    @Test void successfulTransactionTransfersOpenDescriptorToCaller() throws Exception {
        Transactions tx=new Transactions();Auth auth=new Auth(tx);
        try(Storage storage=new Storage(root)) {
            String key="2".repeat(64);Files.write(storage.object(key),new byte[]{1});
            Attachments service = new Attachments(new MutationService(null, tx, auth, null, null),auth,storage,key);
            try(var opened=service.lockedOpen(session(),"trip","reservation","attachment",false,null,null)) {
                assertSame(storage.opened,opened.channel());assertTrue(opened.channel().isOpen());
                assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            }
            assertFalse(storage.opened.isOpen());
        }
    }
    @ParameterizedTest @ValueSource(strings={"DEGRADED","SIZE_MISMATCH","HEALTH_ERROR","SUCCESS"})
    void acquisitionOwnsDescriptorUntilSuccessfulReturn(String mode) throws Exception {
        // A separate JVM keeps descriptor counts independent of Spring/HTTP connection cleanup.
        String classpath=System.getProperty("surefire.test.class.path",System.getProperty("java.class.path"));
        Process process=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),"-cp",classpath,
            AcquisitionProcess.class.getName(),root.resolve("acquisition").toString(),mode).redirectErrorStream(true).start();
        try {
            assertTrue(process.waitFor(8,TimeUnit.SECONDS),"Acquisition check must terminate");
            String output=new String(process.getInputStream().readAllBytes(),StandardCharsets.UTF_8);
            assertEquals(0,process.exitValue(),output);
        } finally {
            if(process.isAlive()){process.destroyForcibly();assertTrue(process.waitFor(3,TimeUnit.SECONDS));}
        }
    }
    public static class AcquisitionProcess {
        public static void main(String[] args) throws Exception {
            String mode=args[1];
            var os=(com.sun.management.UnixOperatingSystemMXBean)ManagementFactory.getOperatingSystemMXBean();
            os.getOpenFileDescriptorCount();FileStorage.unavailable();
            class AcquisitionStorage extends Storage {
                boolean errorAfterOpen;
                final AssertionError original=new AssertionError("Synthetic post-open health failure");
                AcquisitionStorage(Path path) throws IOException {super(path);}
                @Override void healthy() {
                    if(errorAfterOpen && openCount.get()==1)throw original;
                    super.healthy();
                }
            }
            try(AcquisitionStorage storage=new AcquisitionStorage(Path.of(args[0]))) {
                String key="3".repeat(64);Files.write(storage.object(key),new byte[]{1});
                try(FileChannel warmup=storage.open(key,1)){} // Warm class loading before measuring.
                storage.openCount.set(0);storage.errorAfterOpen=mode.equals("HEALTH_ERROR");
                if(mode.equals("DEGRADED"))storage.hook=p->{if(p.equals("beforeOpen"))storage.degraded.set(true);};
                long before=os.getOpenFileDescriptorCount();Throwable observed=null;FileChannel channel=null;
                try {
                    try {channel=storage.open(key,mode.equals("SIZE_MISMATCH")?2:1);}
                    catch(DomainFailure|AssertionError failure){observed=failure;}
                    long delta=os.getOpenFileDescriptorCount()-before;
                    if(storage.openCount.get()!=1)throw new AssertionError("Expected one real original open");
                    if(mode.equals("SUCCESS")) {
                        if(observed!=null || channel==null || !channel.isOpen() || delta!=1)throw new AssertionError("Successful acquisition did not transfer ownership");
                    } else {
                        if(mode.equals("HEALTH_ERROR")) {
                            if(observed!=storage.original)throw new AssertionError("Original Error was not preserved");
                        } else if(!(observed instanceof DomainFailure failure) || !failure.code.equals("STORAGE_UNAVAILABLE") || !storage.degraded.get())throw new AssertionError("Expected unchanged503/degraded behavior");
                        if(delta!=0)throw new AssertionError("Failed acquisition left an unowned descriptor: "+delta);
                    }
                } finally {if(channel!=null)channel.close();}
                if(os.getOpenFileDescriptorCount()!=before)throw new AssertionError("Caller cleanup did not restore descriptor count");
            }
            System.out.println(mode+": acquisition ownership verified");
        }
    }
    static AuthenticationService.Session session() {return new AuthenticationService.Session("synthetic","synthetic","synthetic",Long.MAX_VALUE);}
}

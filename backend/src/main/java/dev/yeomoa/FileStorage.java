// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.Consumer;
import org.springframework.jdbc.core.JdbcTemplate;

public class FileStorage implements AutoCloseable {
    final Path root,objects,stages;
    final long maxBytes,minFree;
    final JdbcTemplate db;
    final FileChannel ownerChannel;
    final FileLock ownerLock;
    final AtomicBoolean degraded=new AtomicBoolean();
    final Semaphore receives=new Semaphore(2),contents=new Semaphore(8);
    final ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor(r->{Thread t=new Thread(r,"file-deadline");t.setDaemon(true);return t;});
    // Package-private observation seams have no HTTP bindings and are only assigned by integration tests.
    volatile Consumer<String> hook=point->{};
    volatile long hashBudgetNanos=Duration.ofSeconds(5).toNanos();
    final AtomicLong hashBytes=new AtomicLong(),openCount=new AtomicLong();
    volatile java.util.function.Supplier<String> keySource=FileStorage::randomKey;
    FileStorage(Path root,String namespace,long maxBytes,long minFree,JdbcTemplate db) throws IOException {
        this.root=root.toAbsolutePath().normalize();this.db=db;this.maxBytes=maxBytes;this.minFree=minFree;
        if(!namespace.matches("yeomoa-spring-[a-zA-Z0-9_-]{3,80}") || maxBytes<20_000_000 || minFree<0 || this.root.toString().contains("yeomoa.sqlite")) throw new IllegalArgumentException("Invalid candidate storage configuration");
        Files.createDirectories(this.root);privateDirectory(this.root);
        Path marker=this.root.resolve("owner");
        if(!Files.exists(marker,LinkOption.NOFOLLOW_LINKS)) {
            try(var paths=Files.list(this.root)) {if(paths.findAny().isPresent()) throw new IOException("Unowned nonempty storage refused");}
            Files.writeString(marker,namespace,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);privateFile(marker);forceFile(marker);forceDirectory(this.root);
        }
        if(Files.isSymbolicLink(marker) || !Files.readString(marker).equals(namespace))throw new IOException("Storage ownership mismatch");
        ownerChannel=FileChannel.open(this.root.resolve("owner.lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);
        privateFile(this.root.resolve("owner.lock"));
        try {ownerLock=ownerChannel.tryLock();}catch(OverlappingFileLockException e){ownerChannel.close();throw new IOException("Storage already owned");}
        if(ownerLock==null){ownerChannel.close();throw new IOException("Storage already owned");}
        objects=this.root.resolve("objects");stages=this.root.resolve("stages");
        try {
            Files.createDirectories(objects);Files.createDirectories(stages);privateDirectory(objects);privateDirectory(stages);
            // Prove the exact mount supports required promotion and directory durability before serving.
            Path probe=stage();Path moved=objects.resolve(unusedKey());
            Files.move(probe,moved,StandardCopyOption.ATOMIC_MOVE);forceDirectory(objects);Files.delete(moved);forceDirectory(objects);
            audit();
        } catch(IOException|RuntimeException e) {ownerLock.release();ownerChannel.close();deadlines.shutdownNow();throw e;}
    }
    static void privateDirectory(Path p) throws IOException {
        if(Files.isSymbolicLink(p) || !Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS))throw new IOException("Unsafe storage directory");
        Files.setPosixFilePermissions(p,PosixFilePermissions.fromString("rwx------"));
    }
    static void privateFile(Path p) throws IOException {Files.setPosixFilePermissions(p,PosixFilePermissions.fromString("rw-------"));}
    static void forceFile(Path p) throws IOException {try(FileChannel c=FileChannel.open(p,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){c.force(true);}}
    static void forceDirectory(Path p) throws IOException {try(FileChannel c=FileChannel.open(p,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){c.force(true);}}
    static String randomKey() {byte[] b=new byte[32];new SecureRandom().nextBytes(b);return HexFormat.of().formatHex(b);}
    Path object(String key) {
        if(key==null || !key.matches("[0-9a-f]{64}"))throw new IllegalArgumentException("Unsafe storage key");return objects.resolve(key);
    }
    Path stage() throws IOException {
        Path p=stages.resolve(randomKey());Files.createFile(p,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));return p;
    }
    void healthy() {if(degraded.get())throw unavailable();}
    DomainFailure fail() {degraded.set(true);return unavailable();}
    static DomainFailure unavailable() {return new DomainFailure(503,"STORAGE_UNAVAILABLE","자료 저장소를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.");}
    void capacity(long additional) throws IOException {
        long usable=Files.getFileStore(root).getUsableSpace();
        if(usable<minFree+additional)throw new DomainFailure(507,"STORAGE_FULL","저장 공간이 부족해요.");
        long bytes=0;
        for(Path dir:List.of(objects,stages))try(var paths=Files.list(dir)) {
            for(Path p:paths.toList()) {if(Files.isSymbolicLink(p) || !Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw fail();bytes=Math.addExact(bytes,Files.size(p));}
        }
        if(bytes+additional>maxBytes+40_000_000L)throw new DomainFailure(507,"STORAGE_FULL","저장 공간이 부족해요.");
    }
    record Staged(Path path,long size,String sha256) {}
    Staged receive(InputStream input,long declared) throws IOException {
        if(declared>FileValidation.MAX)throw FileValidation.tooLarge();capacity(20_000_000L*(3-receives.availablePermits()));
        Path p=stage();boolean complete=false;
        try(FileChannel out=FileChannel.open(p,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)) {
            MessageDigest digest=messageDigest();byte[] buffer=new byte[65536];long size=0,until=System.nanoTime()+Duration.ofSeconds(60).toNanos();
            ScheduledFuture<?> close=deadlines.schedule(()->{try{input.close();}catch(IOException ignored){}},60,TimeUnit.SECONDS);
            try {
                for(int n;(n=receiveRead(input,buffer,until))!=-1;) {
                    if(System.nanoTime()>until)throw new DomainFailure(408,"UPLOAD_TIMEOUT","전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.");
                    size+=n;if(size>FileValidation.MAX)throw FileValidation.tooLarge();digest.update(buffer,0,n);ByteBuffer b=ByteBuffer.wrap(buffer,0,n);while(b.hasRemaining())out.write(b);
                }
                if(System.nanoTime()>until)throw new DomainFailure(408,"UPLOAD_TIMEOUT","전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.");
                if(declared>=0 && size!=declared)throw new DomainFailure(400,"UPLOAD_INTERRUPTED","전송이 중단되었어요. 같은 파일로 다시 시도해 주세요.");
                out.force(true);complete=true;return new Staged(p,size,HexFormat.of().formatHex(digest.digest()));
            } finally {close.cancel(false);}
        } finally {if(!complete)Files.deleteIfExists(p);}
    }
    int receiveRead(InputStream input,byte[] buffer,long until) throws IOException {
        try {return input.read(buffer);}
        catch(IOException e) {
            if(System.nanoTime()>=until)throw new DomainFailure(408,"UPLOAD_TIMEOUT","전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.");
            throw new DomainFailure(400,"UPLOAD_INTERRUPTED","전송이 중단되었어요. 같은 파일로 다시 시도해 주세요.");
        }
    }
    String unusedKey() throws IOException {
        for(int n=0;n<16;n++){String key=keySource.get();if(!Files.exists(object(key),LinkOption.NOFOLLOW_LINKS))return key;}throw new IOException("Original key allocation failed");
    }
    synchronized String promote(Staged stage) throws IOException {
        // ATOMIC_MOVE alone permits replacement on Unix. Namespace ownership plus serialized key allocation excludes it.
        healthy();capacity(0);String key=unusedKey();Files.move(stage.path(),object(key),StandardCopyOption.ATOMIC_MOVE);forceDirectory(objects);forceDirectory(stages);hook.accept("promoted");return key;
    }
    FileChannel open(String key,long expected) {
        healthy();FileChannel channel=null;boolean handedOff=false;
        try {
            hook.accept("beforeOpen");Path p=object(key);
            if(!Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(p))throw new IOException("Missing or nonregular original");
            channel=FileChannel.open(p,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS);openCount.incrementAndGet();
            if(channel.size()!=expected)throw new IOException("Original size mismatch");healthy();handedOff=true;return channel;
        } catch(IOException e) {throw fail();}
        finally {
            // Runtime failures (including a newly degraded store) also precede ownership transfer.
            if(!handedOff && channel!=null)try{channel.close();}catch(IOException ignored){}
        }
    }
    void verify(FileChannel channel,long size,String expected) {
        healthy();if(size<1 || size>FileValidation.MAX)throw fail();long started=System.nanoTime(),budget=hashBudgetNanos;
        ScheduledFuture<?> close=deadlines.schedule(()->{try{channel.close();}catch(IOException ignored){}},budget,TimeUnit.NANOSECONDS);
        try {
            hook.accept("beforeHash");MessageDigest digest=messageDigest();ByteBuffer buffer=ByteBuffer.allocate(65536);long total=0;channel.position(0);
            while(total<size) {
                if(System.nanoTime()-started>budget)throw new IOException("Hash deadline");
                buffer.clear();buffer.limit((int)Math.min(buffer.capacity(),size-total));int n=channel.read(buffer);
                if(n<0)throw new EOFException();total+=n;hashBytes.addAndGet(n);buffer.flip();digest.update(buffer);hook.accept("hashChunk");
            }
            buffer.clear();buffer.limit(1);int extra=channel.read(buffer);if(extra>0) {hashBytes.incrementAndGet();throw new IOException("Original grew");}
            if(size>FileValidation.MAX || System.nanoTime()-started>budget || channel.size()!=size || !HexFormat.of().formatHex(digest.digest()).equals(expected))throw new IOException("Original integrity mismatch");
            channel.position(0);hook.accept("afterHash");
        } catch(IOException e) {throw fail();} finally {close.cancel(false);}
    }
    static MessageDigest messageDigest() {try{return MessageDigest.getInstance("SHA-256");}catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);}}
    void audit() throws IOException {
        Set<String> ready=new HashSet<>();long total=0;
        for(Map<String,Object> a:db.queryForList("SELECT storage_key,size,sha256 FROM attachments WHERE state='ready'")) {
            String key=(String)a.get("storage_key");long size=((Number)a.get("size")).longValue();
            try(FileChannel c=open(key,size)){verify(c,size,(String)a.get("sha256"));}
            ready.add(key);total+=size;
        }
        db.update("UPDATE storage_usage SET active_bytes=? WHERE id=1",total);
        for(Path directory:List.of(stages,objects))try(var paths=Files.list(directory)) {
            for(Path p:paths.toList()) {
                String key=p.getFileName().toString();
                if(!key.matches("[0-9a-f]{64}") || Files.isSymbolicLink(p) || !Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw new IOException("Unexpected storage object");
                if(directory.equals(stages) || !ready.contains(key) && System.getenv("YEOMOA_IMPORT_MANIFEST")==null)Files.delete(p);
            }
            forceDirectory(directory);
        }
        drainGarbage();capacity(0);
    }
    void drainGarbage() {
        for(Map<String,Object> r:db.queryForList("SELECT storage_key FROM file_garbage ORDER BY storage_key")) {
            String key=(String)r.get("storage_key");
            try {hook.accept("beforeUnlink");Files.deleteIfExists(object(key));forceDirectory(objects);db.update("DELETE FROM file_garbage WHERE storage_key=?",key);}
            catch(IOException e) {degraded.set(true);return;}
        }
    }
    @Override public void close() throws IOException {deadlines.shutdownNow();ownerLock.release();ownerChannel.close();}
}

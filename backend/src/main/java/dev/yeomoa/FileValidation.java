// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import java.io.*;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.*;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;

public final class FileValidation {
    static final long MAX=20_000_000;
    private FileValidation() {}
    record Metadata(String name,String mime) {}
    static Metadata metadata(String encoded,String mime) {
        String name;
        try {
            if(encoded==null) throw new IllegalArgumentException();
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            for(int i=0;i<encoded.length();) {
                if(encoded.charAt(i)=='%') {
                    if(i+2>=encoded.length()) throw new IllegalArgumentException();
                    out.write(Integer.parseInt(encoded.substring(i+1,i+3),16));i+=3;
                } else {
                    int cp=encoded.codePointAt(i);out.writeBytes(new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8));i+=Character.charCount(cp);
                }
            }
            name=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(out.toByteArray())).toString();
        } catch(IllegalArgumentException|CharacterCodingException e) {throw new DomainFailure(400,"INVALID_FILENAME","파일 이름을 확인해 주세요.");}
        if(Input.trim(name).isEmpty() || name.length()>180 || name.matches("(?s).*[\\x00-\\x1f\\x7f-\\x9f/\\\\].*")) throw new DomainFailure(400,"INVALID_FILENAME","파일 이름은 경로·제어 문자 없이 1~180자로 사용해 주세요.");
        String extension=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        List<String> extensions=switch(mime==null?"":mime) {case "image/jpeg"->List.of("jpg","jpeg");case "image/png"->List.of("png");case "image/webp"->List.of("webp");case "application/pdf"->List.of("pdf");default->List.of();};
        if(!extensions.contains(extension)) throw new DomainFailure(415,"UNSUPPORTED_FILE","JPEG·PNG·WebP·PDF만 올릴 수 있어요. HEIC/HEIF는 지원 형식으로 변환해 주세요.");
        return new Metadata(name,mime);
    }
    static void validate(Path path,String mime) throws IOException {
        try(FileChannel channel=FileChannel.open(path,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)) {
            long size=channel.size();if(size==0) throw new DomainFailure(400,"EMPTY_FILE","빈 파일은 올릴 수 없어요.");
            if(size>MAX) throw tooLarge();
            Reader r=new Reader(channel);
            boolean valid=switch(mime) {case "image/png"->png(r);case "image/jpeg"->jpeg(r);case "image/webp"->webp(r);case "application/pdf"->pdf(r);default->false;};
            if(!valid) throw invalid();
        } catch(IndexOutOfBoundsException|DataFormatException e) {throw invalid();}
    }
    static DomainFailure invalid() {return new DomainFailure(415,"INVALID_FILE","파일 내용이 손상되었거나 형식과 맞지 않아요. JPEG·PNG·WebP·PDF 원본을 확인해 주세요.");}
    static DomainFailure tooLarge() {return new DomainFailure(413,"FILE_TOO_LARGE","파일당 최대 20MB(20,000,000바이트)예요.");}
    static boolean png(Reader r) throws IOException,DataFormatException {
        if(r.size<57 || !HexFormat.of().formatHex(r.bytes(0,8)).equals("89504e470d0a1a0a")) return false;
        long offset=8;boolean header=false,end=false,data=false,palette=false;List<long[]> parts=new ArrayList<>();
        while(offset+12<=r.size) {
            long length=r.u32(offset,false);String type=r.ascii(offset+4,4);
            if(length>r.size-offset-12) return false;
            CRC32 crc=new CRC32();long pos=offset+4,left=length+4;
            while(left>0) {byte[] b=r.bytes(pos,(int)Math.min(65536,left));crc.update(b);pos+=b.length;left-=b.length;}
            if(crc.getValue()!=r.u32(offset+8+length,false)) return false;
            if(!header) {
                if(!type.equals("IHDR") || length!=13 || r.u32(offset+8,false)==0 || r.u32(offset+12,false)==0 || r.u8(offset+18)!=0 || r.u8(offset+19)!=0 || r.u8(offset+20)>1) return false;
                int depth=r.u8(offset+16),color=r.u8(offset+17);
                List<Integer> depths=switch(color) {case 0->List.of(1,2,4,8,16);case 2,4,6->List.of(8,16);case 3->List.of(1,2,4,8);default->List.of();};
                if(!depths.contains(depth)) return false;header=true;
            } else if(type.equals("IHDR")) return false;
            if(type.equals("IDAT")) {data=true;parts.add(new long[]{offset+8,length});}
            if(type.equals("PLTE")) {if(length==0 || length%3!=0 || length>768 || data)return false;palette=true;}
            offset+=length+12;
            if(type.equals("IEND")) {end=length==0 && offset==r.size;break;}
        }
        if(!end || !data) return false;
        long width=r.u32(16,false),height=r.u32(20,false);int depth=r.u8(24),color=r.u8(25);
        if(color==3 && !palette)return false;
        int samples=switch(color) {case 0,3->1;case 2->3;case 4->2;case 6->4;default->0;};
        int[][] passes=r.u8(28)==0?new int[][]{{0,0,1,1}}:new int[][]{{0,0,8,8},{4,0,8,8},{0,4,4,8},{2,0,4,4},{0,2,2,4},{1,0,2,2},{0,1,1,2}};
        List<long[]> rows=new ArrayList<>();long expected=0;
        for(int[] p:passes) {
            long w=Math.max(0,(width-p[0]+p[2]-1)/p[2]),h=Math.max(0,(height-p[1]+p[3]-1)/p[3]);
            if(w>0 && h>0) {
                long remaining=80_000_000-expected;
                // Bound a row before forming the pass product, then consume only the remaining budget.
                long bitsPerPixel=(long)samples*depth;
                if(w>(remaining-1)*8/bitsPerPixel)return false;
                long stride=1+(w*bitsPerPixel+7)/8;
                if(h>remaining/stride)return false;
                expected+=stride*h;rows.add(new long[]{stride,h});
            }
        }
        if(expected>80_000_000)return false;
        Inflater inflater=new Inflater();byte[] out=new byte[65536];long produced=0,rowLeft=0,rowsLeft=0;int pass=0;
        try {
            for(long[] part:parts) {
                long pos=part[0],left=part[1];
                while(left>0) {
                    byte[] input=r.bytes(pos,(int)Math.min(65536,left));pos+=input.length;left-=input.length;inflater.setInput(input);
                    while(!inflater.needsInput() && !inflater.finished()) {
                        int n=inflater.inflate(out);if(n==0 && !inflater.needsInput() && !inflater.finished())return false;
                        if(produced+n>expected)return false;
                        for(int i=0;i<n;i++) {
                            if(rowLeft==0) {
                                if(rowsLeft==0) {if(pass>=rows.size())return false;rowsLeft=rows.get(pass)[1];rowLeft=rows.get(pass++)[0];}
                                else rowLeft=rows.get(pass-1)[0];
                                if((out[i]&255)>4)return false;rowsLeft--;
                            }
                            rowLeft--;
                        }
                        produced+=n;
                    }
                }
            }
            return produced==expected && rowLeft==0 && rowsLeft==0 && pass==rows.size() && inflater.finished();
        } finally {inflater.end();}
    }
    static boolean jpeg(Reader r) throws IOException {
        if(r.size<30 || r.u8(0)!=255 || r.u8(1)!=216)return false;
        long offset=2;boolean frame=false,scan=false;
        while(offset<r.size) {
            if(r.u8(offset++)!=255)return false;
            while(r.u8(offset)==255)offset++;
            int marker=r.u8(offset++);if(marker==217)return frame && scan && offset==r.size;
            if(marker==0 || marker==216 || offset+2>r.size)return false;
            int length=r.u16(offset,false);if(length<2 || offset+length>r.size)return false;
            if(marker==192 || marker==193 || marker==194) {
                if(length<11 || r.u16(offset+3,false)==0 || r.u16(offset+5,false)==0 || length!=8+3*r.u8(offset+7))return false;frame=true;
            }
            offset+=length;
            if(marker==218) {
                if(!frame || length<6)return false;long start=offset;
                while(offset<r.size-1) {
                    if(r.u8(offset)!=255) {offset++;continue;}
                    int next=r.u8(offset+1);if(next==0 || next>=208 && next<=215) {offset+=2;continue;}break;
                }
                if(offset==start)return false;scan=true;
            }
        }
        return false;
    }
    static boolean webp(Reader r) throws IOException {
        if(r.size<26 || !r.ascii(0,4).equals("RIFF") || !r.ascii(8,4).equals("WEBP") || r.u32(4,true)!=r.size-8)return false;
        long offset=12;boolean image=false;
        while(offset+8<=r.size) {
            String type=r.ascii(offset,4);long size=r.u32(offset+4,true),start=offset+8;if(size>r.size-start)return false;
            if(type.equals("VP8 ")) {
                if(size<10 || (r.u8(start)&1)!=0 || !HexFormat.of().formatHex(r.bytes(start+3,3)).equals("9d012a") || (r.u16(start+6,true)&16383)==0 || (r.u16(start+8,true)&16383)==0)return false;
                long partition=(r.u8(start)|(r.u8(start+1)<<8)|(r.u8(start+2)<<16))>>>5;if(partition==0 || partition>size-10)return false;image=true;
            }
            if(type.equals("VP8L")) {if(size<6 || r.u8(start)!=47 || r.u8(start+4)>>>5!=0)return false;image=true;}
            offset=start+size+(size%2);
        }
        return image && offset==r.size;
    }
    static boolean pdf(Reader r) throws IOException {
        if(!r.ascii(0,(int)Math.min(16,r.size)).matches("(?s)^%PDF-(?:1\\.[0-7]|2\\.0)(?:\\r?\\n|\\r).*"))return false;
        int tailSize=(int)Math.min(r.size,8192);String tail=r.ascii(r.size-tailSize,tailSize);
        Matcher end=Pattern.compile("startxref\\s+([0-9]+)\\s+%%EOF\\s*$").matcher(tail);if(!end.find())return false;
        long offset;try {offset=Long.parseLong(end.group(1));}catch(NumberFormatException e){return false;}
        if(offset<8 || offset>=r.size-tailSize+end.start())return false;
        boolean obj=false,catalog=false,pages=false,objstm=false,root=false,xrefstream=false;String carry="";
        for(long pos=0;pos<r.size;pos+=65536) {
            String s=carry+r.ascii(pos,(int)Math.min(65536,r.size-pos));
            obj|=Pattern.compile("\\b[0-9]+\\s+[0-9]+\\s+obj\\b").matcher(s).find();
            catalog|=Pattern.compile("/Type\\s*/Catalog\\b").matcher(s).find();pages|=Pattern.compile("/Type\\s*/Pages\\b").matcher(s).find();objstm|=Pattern.compile("/Type\\s*/ObjStm\\b").matcher(s).find();
            if(pos+65536>=offset) {root|=Pattern.compile("/Root\\s+[0-9]+\\s+[0-9]+\\s+R").matcher(s).find();xrefstream|=Pattern.compile("/Type\\s*/XRef\\b").matcher(s).find();}
            carry=s.substring(Math.max(0,s.length()-1024));
        }
        String start=r.ascii(offset,(int)Math.min(1024,r.size-offset));
        return obj && (catalog && pages || objstm) && (start.matches("(?s)^xref\\s.*") && root || start.matches("(?s)^[0-9]+\\s+[0-9]+\\s+obj\\s*<<.*") && xrefstream);
    }
    static final class Reader {
        final FileChannel channel;final long size;long cachedAt=-1;byte[] cached=new byte[65536];int cachedSize;
        Reader(FileChannel channel) throws IOException {this.channel=channel;size=channel.size();}
        int u8(long pos) throws IOException {
            if(pos<0 || pos>=size)throw new IndexOutOfBoundsException();
            if(pos<cachedAt || pos>=cachedAt+cachedSize) {cachedAt=pos;ByteBuffer b=ByteBuffer.wrap(cached);cachedSize=channel.read(b,pos);}
            return cached[(int)(pos-cachedAt)]&255;
        }
        int u16(long p,boolean le) throws IOException {return le?u8(p)|(u8(p+1)<<8):(u8(p)<<8)|u8(p+1);}
        long u32(long p,boolean le) throws IOException {return le?(long)u16(p,true)|((long)u16(p+2,true)<<16):((long)u16(p,false)<<16)|u16(p+2,false);}
        byte[] bytes(long pos,int n) throws IOException {
            if(pos<0 || n<0 || pos+n>size)throw new IndexOutOfBoundsException();
            byte[] b=new byte[n];ByteBuffer dst=ByteBuffer.wrap(b);while(dst.hasRemaining()){int got=channel.read(dst,pos+dst.position());if(got<0)throw new EOFException();}return b;
        }
        String ascii(long pos,int n) throws IOException {return new String(bytes(pos,n),StandardCharsets.ISO_8859_1);}
    }
}

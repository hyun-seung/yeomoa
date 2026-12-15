import {randomUUID} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {reject, object, version} from './domain.mjs';
import {digest} from './security.mjs';

export const MAX_FILE_BYTES = 20_000_000;
export const MAX_FILES = 10;
const MAX_UPLOADS = 2;
const formats = {'image/jpeg':['jpg','jpeg'], 'image/png':['png'], 'image/webp':['webp'], 'application/pdf':['pdf']};
const metadataColumns = 'id,reservationId,name,mime,size,version,createdAt';
const invalidFile = () => reject(415,'INVALID_FILE','파일 내용이 손상되었거나 형식과 맞지 않아요. JPEG·PNG·WebP·PDF 원본을 확인해 주세요.');

export function fileMetadata(encodedName, mime) {
  let name;
  try { name = decodeURIComponent(encodedName); } catch { reject(400,'INVALID_FILENAME','파일 이름을 확인해 주세요.'); }
  if (typeof encodedName !== 'string' || !name.trim() || name.length > 180 || /[\u0000-\u001f\u007f-\u009f/\\]/u.test(name)) reject(400,'INVALID_FILENAME','파일 이름은 경로·제어 문자 없이 1~180자로 사용해 주세요.');
  const extension = name.split('.').at(-1).toLowerCase();
  if (!formats[mime]?.includes(extension)) reject(415,'UNSUPPORTED_FILE','JPEG·PNG·WebP·PDF만 올릴 수 있어요. HEIC/HEIF는 지원 형식으로 변환해 주세요.');
  return {name,mime};
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function validPng(bytes) {
  if (bytes.length < 57 || !bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return false;
  let offset=8, header=false, end=false, data=false, palette=false;
  const compressed=[];
  while (offset+12 <= bytes.length) {
    const length=bytes.readUInt32BE(offset), type=bytes.toString('ascii',offset+4,offset+8);
    if (length > bytes.length-offset-12 || crc32(bytes.subarray(offset+4,offset+8+length)) !== bytes.readUInt32BE(offset+8+length)) return false;
    if (!header) {
      if (type !== 'IHDR' || length !== 13 || !bytes.readUInt32BE(offset+8) || !bytes.readUInt32BE(offset+12) || bytes[offset+18] !== 0 || bytes[offset+19] !== 0 || bytes[offset+20] > 1) return false;
      const depth=bytes[offset+16], color=bytes[offset+17];
      if (!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[color]?.includes(depth)) return false;
      header=true;
    } else if (type === 'IHDR') return false;
    if (type === 'IDAT') { data=true; compressed.push(bytes.subarray(offset+8,offset+8+length)); }
    if (type === 'PLTE') { if (!length || length%3 || length>768 || data) return false; palette=true; }
    offset += length+12;
    if (type === 'IEND') { end=length===0 && offset===bytes.length; break; }
  }
  if (!end || !data) return false;
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20),depth=bytes[24],color=bytes[25];
  if (color===3 && !palette) return false;
  const samples=({0:1,2:3,3:1,4:2,6:4})[color];
  const passes=bytes[28]===0 ? [[0,0,1,1]] : [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
  const rows=passes.map(([x,y,dx,dy]) => ({width:Math.max(0,Math.ceil((width-x)/dx)),height:Math.max(0,Math.ceil((height-y)/dy))})).filter(pass => pass.width && pass.height);
  const expected=rows.reduce((sum,pass) => sum+(1+Math.ceil(pass.width*samples*depth/8))*pass.height,0);
  if (expected>80_000_000) return false;
  try {
    const decoded=inflateSync(Buffer.concat(compressed),{maxOutputLength:expected});
    if (decoded.length!==expected) return false;
    let cursor=0;
    for (const pass of rows) for (let row=0;row<pass.height;row++) {
      if (decoded[cursor]>4) return false;
      cursor+=1+Math.ceil(pass.width*samples*depth/8);
    }
    return true;
  } catch { return false; }
}

function validJpeg(bytes) {
  if (bytes.length < 30 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset=2, frame=false, scan=false;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker=bytes[offset++];
    if (marker === 0xd9) return frame && scan && offset===bytes.length;
    if (marker === 0 || marker === 0xd8 || offset+2 > bytes.length) return false;
    const length=bytes.readUInt16BE(offset);
    if (length < 2 || offset+length > bytes.length) return false;
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      if (length < 11 || !bytes.readUInt16BE(offset+3) || !bytes.readUInt16BE(offset+5) || length !== 8+3*bytes[offset+7]) return false;
      frame=true;
    }
    offset += length;
    if (marker === 0xda) {
      if (!frame || length < 6) return false;
      const start=offset;
      while (offset < bytes.length-1) {
        if (bytes[offset] !== 0xff) { offset++; continue; }
        const next=bytes[offset+1];
        if (next===0 || next >= 0xd0 && next <= 0xd7) { offset+=2; continue; }
        break;
      }
      if (offset===start) return false;
      scan=true;
    }
  }
  return false;
}

function validWebp(bytes) {
  if (bytes.length < 26 || bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WEBP' || bytes.readUInt32LE(4)!==bytes.length-8) return false;
  let offset=12, image=false;
  while (offset+8 <= bytes.length) {
    const type=bytes.toString('ascii',offset,offset+4), size=bytes.readUInt32LE(offset+4), start=offset+8;
    if (size > bytes.length-start) return false;
    if (type==='VP8 ') {
      if (size<10 || (bytes[start]&1)!==0 || !bytes.subarray(start+3,start+6).equals(Buffer.from('9d012a','hex')) || !(bytes.readUInt16LE(start+6)&0x3fff) || !(bytes.readUInt16LE(start+8)&0x3fff)) return false;
      const partition=bytes.readUIntLE(start,3) >>> 5;
      if (!partition || partition > size-10) return false;
      image=true;
    }
    if (type==='VP8L') {
      if (size<6 || bytes[start]!==0x2f || bytes[start+4]>>>5) return false;
      image=true;
    }
    offset=start+size+(size%2);
  }
  return image && offset===bytes.length;
}

function validPdf(bytes) {
  const source=bytes.toString('latin1');
  if (!/^%PDF-1\.[0-7](?:\r?\n|\r)/.test(source) && !/^%PDF-2\.0(?:\r?\n|\r)/.test(source)) return false;
  const end=/startxref\s+(\d+)\s+%%EOF\s*$/.exec(source);
  if (!end || !/\b\d+\s+\d+\s+obj\b/.test(source) || !(/\/Type\s*\/Catalog\b/.test(source) && /\/Type\s*\/Pages\b/.test(source) || /\/Type\s*\/ObjStm\b/.test(source))) return false;
  const offset=Number(end[1]);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= end.index) return false;
  const xref=source.slice(offset);
  return /^xref\s/.test(xref) && /trailer\s*<<[\s\S]*?\/Root\s+\d+\s+\d+\s+R/.test(xref) ||
    /^\d+\s+\d+\s+obj\s*<<[\s\S]*?\/Type\s*\/XRef\b/.test(xref);
}

export function validateFile(bytes, mime) {
  if (!bytes.length) reject(400,'EMPTY_FILE','빈 파일은 올릴 수 없어요.');
  if (bytes.length > MAX_FILE_BYTES) reject(413,'FILE_TOO_LARGE','파일당 최대 20MB(20,000,000바이트)예요.');
  const valid = {'image/png':validPng,'image/jpeg':validJpeg,'image/webp':validWebp,'application/pdf':validPdf}[mime];
  if (!valid || !valid(bytes)) invalidFile();
}

// Event listeners avoid buffering an unbounded body or destroying the socket before a 413 response.
async function receiveFile(request) {
  const length=request.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length)>MAX_FILE_BYTES)) reject(413,'FILE_TOO_LARGE','파일당 최대 20MB(20,000,000바이트)예요.');
  return new Promise((resolve,rejectReceive) => {
    const chunks=[];
    let size=0;
    const cleanup=() => { request.off('data',data); request.off('end',end); request.off('aborted',abort); request.off('error',abort); clearTimeout(timer); };
    const fail=error => { cleanup(); request.resume(); rejectReceive(error); };
    const error=(status,code,message) => { try { reject(status,code,message); } catch (reason) { fail(reason); } };
    const data=chunk => {
      size+=chunk.length;
      if (size>MAX_FILE_BYTES) { error(413,'FILE_TOO_LARGE','파일당 최대 20MB(20,000,000바이트)예요.'); return; }
      chunks.push(chunk);
    };
    const abort=() => error(400,'UPLOAD_INTERRUPTED','전송이 중단되었어요. 같은 파일로 다시 시도해 주세요.');
    const end=() => {
      cleanup();
      if (!request.complete || length !== undefined && Number(length)!==size) { abort(); return; }
      resolve(Buffer.concat(chunks,size));
    };
    const timer=setTimeout(() => error(408,'UPLOAD_TIMEOUT','전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.'), 60_000);
    request.on('data',data); request.once('end',end); request.once('aborted',abort); request.once('error',abort);
  });
}

function disposition(name, download) {
  const ascii=name.replace(/[^A-Za-z0-9._ -]/g,'_').replace(/^[ .]+/,'') || 'attachment';
  const encoded=encodeURIComponent(name).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function byteRange(header, size) {
  if (!header) return null;
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !match[1] && !match[2]) return false;
  let start, end;
  if (!match[1]) { const suffix=Number(match[2]); if (!Number.isSafeInteger(suffix) || suffix<1) return false; start=Math.max(0,size-suffix); end=size-1; }
  else { start=Number(match[1]); end=match[2] ? Number(match[2]) : size-1; }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>=size || end<start) return false;
  return {start,end:Math.min(end,size-1)};
}

export function createAttachmentRoutes(db, {json,readBody,reservation,notFound,conflict,mutation}) {
  let receiving=0;
  return async (request,response,path,actorId,{tripId,reservationId,attachmentId,contentPath}) => {
    const method=request.method;
    const write=!['GET','HEAD'].includes(method);
    const authorize = () => reservation(tripId,reservationId,actorId,write ? 'write' : 'read');
    const file=(includeDeleted=false) => {
      authorize();
      const row=db.prepare(`SELECT ${metadataColumns},deleted FROM attachments WHERE id=? AND reservationId=?`).get(attachmentId,reservationId);
      if (!row || row.deleted && !includeDeleted) notFound();
      return row;
    };
    authorize();
    if (['GET','HEAD'].includes(method)) {
      if (!attachmentId) {
        const attachments=db.prepare(`SELECT ${metadataColumns} FROM attachments WHERE reservationId=? AND deleted=0 ORDER BY createdAt,id`).all(reservationId);
        for (const attachment of attachments) attachment.intentKey=db.prepare("SELECT key FROM idempotency WHERE actorId=? AND resourceType='attachment' AND resourceId=? AND status=201").get(actorId,attachment.id)?.key ?? null;
        return json(response,200,{attachments});
      }
      const attachment=file();
      delete attachment.deleted;
      if (!contentPath) return json(response,200,{attachment});
      const download=new URL(request.url,'http://localhost').searchParams.get('download')==='1';
      response.setHeader('Content-Type',attachment.mime);
      response.setHeader('Cache-Control','private, no-store');
      response.setHeader('Content-Disposition',disposition(attachment.name,download));
      response.setHeader('Accept-Ranges','bytes');
      // Only native PDF content may be framed by this app; app/auth pages retain DENY.
      if (attachment.mime==='application/pdf' && !download) {
        response.setHeader('X-Frame-Options','SAMEORIGIN');
        response.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'self'; sandbox allow-same-origin");
      } else response.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
      const range=byteRange(request.headers.range,attachment.size);
      if (range===false) { response.writeHead(416,{'Content-Range':`bytes */${attachment.size}`,'Content-Length':'0'}); response.end(); return; }
      const start=range?.start ?? 0, end=range?.end ?? attachment.size-1;
      response.setHeader('Content-Length',end-start+1);
      if (range) response.setHeader('Content-Range',`bytes ${start}-${end}/${attachment.size}`);
      response.writeHead(range ? 206 : 200);
      // Fetch only the authorized byte slice; HEAD never loads the BLOB.
      response.end(method==='HEAD' ? undefined : db.prepare('SELECT substr(bytes,?,?) AS bytes FROM attachments WHERE id=? AND reservationId=? AND deleted=0').get(start+1,end-start+1,attachmentId,reservationId).bytes);
      return;
    }
    if (method==='POST' && !attachmentId) {
      const metadata=fileMetadata(request.headers['x-file-name'],request.headers['content-type']);
      if (typeof request.headers['idempotency-key']!=='string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(request.headers['idempotency-key'])) reject(400,'IDEMPOTENCY_KEY','변경 요청의 재시도 키가 필요해요.');
      if (receiving>=MAX_UPLOADS) reject(429,'UPLOAD_BUSY','동시에 2개까지 전송할 수 있어요. 잠시 후 다시 시도해 주세요.');
      receiving++;
      try {
        const bytes=await receiveFile(request);
        validateFile(bytes,metadata.mime);
        const body={...metadata,size:bytes.length,sha256:digest(bytes)};
        const result=mutation(db,request,actorId,path,body,authorize,() => {
          if (db.prepare('SELECT count(*) AS count FROM attachments WHERE reservationId=? AND deleted=0').get(reservationId).count>=MAX_FILES) reject(409,'FILE_LIMIT','예약당 첨부자료는 최대 10개예요.');
          const id=randomUUID();
          db.prepare('INSERT INTO attachments (id,reservationId,name,mime,size,bytes,createdAt) VALUES (?,?,?,?,?,?,?)').run(id,reservationId,metadata.name,metadata.mime,bytes.length,bytes,Date.now());
          return {status:201,body:{attachment:db.prepare(`SELECT ${metadataColumns} FROM attachments WHERE id=?`).get(id)},resourceType:'attachment',resourceId:id};
        });
        return json(response,result.status,result.body,result.replay ? {'Idempotency-Replayed':'true'} : {});
      } finally { receiving--; }
    }
    if (method==='DELETE' && attachmentId && !contentPath) {
      file(true);
      const body=await readBody(request);
      object(body,['version']); version(body.version);
      const result=mutation(db,request,actorId,path,body,() => file(true),() => {
        file();
        const changed=db.prepare('UPDATE attachments SET deleted=1,name=NULL,mime=NULL,size=NULL,bytes=NULL,version=version+1 WHERE id=? AND reservationId=? AND version=? AND deleted=0').run(attachmentId,reservationId,body.version);
        if (!changed.changes) conflict();
        db.prepare("UPDATE idempotency SET response=? WHERE resourceType='attachment' AND resourceId=? AND status=201").run(JSON.stringify({deleted:true}),attachmentId);
        return {status:200,body:{deleted:true},resourceType:'attachment',resourceId:attachmentId};
      });
      return json(response,result.status,result.body,result.replay ? {'Idempotency-Replayed':'true'} : {});
    }
    notFound();
  };
}

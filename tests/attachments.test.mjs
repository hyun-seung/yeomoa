import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {spawn} from 'node:child_process';
import {deflateSync} from 'node:zlib';
import {createApp} from '../server/index.mjs';
import {newSession} from '../server/security.mjs';
import {MAX_FILE_BYTES} from '../server/attachments.mjs';

function crc32(bytes) { let crc=0xffffffff; for (const byte of bytes) { crc^=byte; for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0); } return (crc^0xffffffff)>>>0; }
function pngChunk(name,data) { const result=Buffer.alloc(data.length+12); result.writeUInt32BE(data.length); result.write(name,4); data.copy(result,8); result.writeUInt32BE(crc32(result.subarray(4,-4)),result.length-4); return result; }
function png(value=0) {
  const header=Buffer.alloc(13); header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),pngChunk('IDAT',deflateSync(Buffer.from([0,value,50,100,255]))),pngChunk('IEND',Buffer.alloc(0))]);
}
function jpeg() {
  const segment=(marker,data) => { const header=Buffer.from([255,marker,0,0]);header.writeUInt16BE(data.length+2,2);return Buffer.concat([header,data]); };
  const table=id => Buffer.from([id,1,...Array(15).fill(0),0]);
  return Buffer.concat([Buffer.from([255,216]),segment(0xdb,Buffer.from([0,...Array(64).fill(1)])),segment(0xc0,Buffer.from([8,0,1,0,1,1,1,0x11,0])),segment(0xc4,Buffer.concat([table(0),table(0x10)])),segment(0xda,Buffer.from([1,1,0,0,63,0])),Buffer.from([0x3f,255,217])]);
}
function webp() {
  // A public nonpersonal one-pixel WebP bitstream, assembled into its RIFF container.
  const payload=Buffer.from('3001009d012a010001000ec0fe25a400037000000000','hex');
  const bytes=Buffer.alloc(20+payload.length);bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WEBPVP8 ',8);bytes.writeUInt32LE(payload.length,16);payload.copy(bytes,20);return bytes;
}
function pdf() {
  let source='%PDF-1.4\n'; const offsets=[0];
  const content='BT /F1 12 Tf 20 100 Td (SYNTHETIC ONLY) Tj ET\n';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${content.length} >>\nstream\n${content}endstream`];
  objects.forEach((body,index) => {offsets.push(Buffer.byteLength(source));source+=`${index+1} 0 obj\n${body}\nendobj\n`;});
  const start=Buffer.byteLength(source);source+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(source);
}
const examples=[['pixel.png','image/png',png()],['pixel.jpg','image/jpeg',jpeg()],['pixel.webp','image/webp',webp()],['예약 확인.pdf','application/pdf',pdf()]];

async function fixture(t) {
  const directory=await mkdtemp(join(tmpdir(),'yeomoa-files-')), dbPath=join(directory,'test.sqlite');
  let app,child,origin;
  const start=async () => {app=createApp({dbPath});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');origin=`http://127.0.0.1:${app.server.address().port}`;};
  const stop=async () => {if(app){app.server.closeAllConnections();await app.close();app=null;}if(child){const ended=once(child,'exit');child.kill('SIGTERM');await ended;child=null;}};
  await start();
  t.after(async () => {await stop();await rm(directory,{recursive:true,force:true});});
  const f={get server(){return app.server;},get db(){return app.db;},get origin(){return origin;},
    async restartProcess(){
      await stop();
      const url=pathToFileURL(resolve('server/index.mjs')).href;
      child=spawn(process.execPath,['--input-type=module','-e',`import {createApp} from ${JSON.stringify(url)};const app=createApp({dbPath:${JSON.stringify(dbPath)}});app.server.listen(0,'127.0.0.1',()=>console.log(app.server.address().port));process.on('SIGTERM',()=>app.close().then(()=>process.exit(0)));`],{stdio:['ignore','pipe','pipe']});
      const output=await once(child.stdout,'data'); origin='http://127.0.0.1:'+String(output[0]).trim();
    },
    client(){
      const id=randomUUID();f.db.prepare('INSERT INTO users VALUES (?,?,?,?,?)').run(id,id,'가상 파일 검증 계정','test-salt','test-hash');
      const session=newSession(f.db,id),cookie=session.cookie.split(';')[0];
      const client={id,get headers(){return {Cookie:cookie,Origin:origin,'X-CSRF-Token':session.csrf};},
        async call(path,{method='GET',body,raw,key=randomUUID(),headers={}}={}) {
          const response=await fetch(origin+path,{method,headers:{...client.headers,'Idempotency-Key':key,...(body===undefined ? {} : {'Content-Type':'application/json'}),...headers},...(raw!==undefined ? {body:raw} : body!==undefined ? {body:JSON.stringify(body)} : {})});
          const bytes=Buffer.from(await response.arrayBuffer());
          return {status:response.status,headers:response.headers,data:bytes.length && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(bytes.toString()) : bytes};
        },
        upload(path,example=examples[0],key=randomUUID(),headers={}){return client.call(path,{method:'POST',raw:example[2],key,headers:{'Content-Type':example[1],'X-File-Name':encodeURIComponent(example[0]),...headers}});}
      };return client;
    }};
  f.admin=f.client();
  const trip=(await f.admin.call('/api/trips',{method:'POST',body:{name:'가상 여행',destination:'가상 도시'}})).data.trip;
  const reservations=`/api/trips/${trip.id}/reservations`;
  const item=(await f.admin.call(reservations,{method:'POST',body:{title:'가상 예약',type:'stay'}})).data.reservation;
  Object.assign(f,{tripId:trip.id,reservationId:item.id,path:reservations+'/'+item.id+'/attachments',reservationPath:reservations+'/'+item.id});
  return f;
}

function rawUpload(f, {headers={}, timeoutMs=10_000}={}) {
  const req=httpRequest(f.origin+f.path,{
    method:'POST', signal:AbortSignal.timeout(timeoutMs),
    headers:{...f.admin.headers,'Content-Type':'image/png','X-File-Name':'pixel.png','Idempotency-Key':randomUUID(),...headers}
  });
  const result=once(req,'response').then(async ([response])=>{
    const parts=[];
    for await (const part of response) parts.push(part);
    return {status:response.statusCode,data:Buffer.concat(parts)};
  }).finally(()=>req.destroy());
  return {req,result};
}

// Start one request at a time so the next server request belongs to this client.
// The server must actually be receiving the body before we interrupt or probe capacity.
async function partialUpload(f,headers={}) {
  const started=Promise.withResolvers();
  f.server.once('request',incoming=>{
    incoming.once('data',()=>started.resolve(incoming));
  });
  const upload=rawUpload(f,{headers});
  upload.req.write(png().subarray(0,8));
  const incoming=await Promise.race([started.promise,upload.result.then(({status})=>{
    throw new Error('Upload finished before the first chunk: '+status);
  })]);
  return {...upload,incoming};
}

test('valid PNG/JPEG/WebP/PDF preserve exact bytes, metadata/count and separate-process restart, plus safe range/HEAD/PDF/download headers',async t => {
  const f=await fixture(t), files=[], keys=examples.map(() => randomUUID());
  for(const example of examples) {
    const uploaded=await f.admin.upload(f.path,example,keys[files.length]);
    assert.equal(uploaded.status,201,JSON.stringify(uploaded.data)); files.push(uploaded.data.attachment);
    assert.equal(uploaded.data.attachment.size,example[2].length);
    const url=f.path+'/'+uploaded.data.attachment.id+'/content';
    const content=await f.admin.call(url);
    assert.equal(content.status,200);assert.deepEqual(content.data,example[2]);assert.equal(content.headers.get('content-type'),example[1]);
    assert.equal(content.headers.get('x-content-type-options'),'nosniff');assert.equal(content.headers.get('cache-control'),'private, no-store');
    assert.match(content.headers.get('content-disposition'),/filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    const download=await f.admin.call(url+'?download=1');assert.deepEqual(download.data,example[2]);assert.match(download.headers.get('content-disposition'),/^attachment;/);
    assert.equal(download.headers.get('x-frame-options'),'DENY');
    const head=await f.admin.call(url,{method:'HEAD'});assert.equal(head.data.length,0);assert.equal(Number(head.headers.get('content-length')),example[2].length);
    for(const [range,start,end] of [['bytes=0-7',0,7],['bytes=4-',4,example[2].length-1],['bytes=-8',example[2].length-8,example[2].length-1],['bytes=0-999999',0,example[2].length-1]]) {
      const part=await f.admin.call(url,{headers:{Range:range}});assert.equal(part.status,206);assert.deepEqual(part.data,example[2].subarray(start,end+1));assert.equal(part.headers.get('content-range'),`bytes ${start}-${end}/${example[2].length}`);
    }
    for(const range of ['bytes=99999-','bytes=3-2','bytes=0-1,4-5','bytes=-0','items=0-1','bytes=-']) {
      const response=await f.admin.call(url,{headers:{Range:range}});assert.equal(response.status,416);assert.equal(response.headers.get('content-range'),`bytes */${example[2].length}`);assert.equal(response.data.length,0);
    }
    if(example[1]==='application/pdf') {assert.equal(content.headers.get('x-frame-options'),'SAMEORIGIN');assert.match(content.headers.get('content-security-policy'),/frame-ancestors 'self'; sandbox allow-same-origin/);}
  }
  assert.equal((await f.admin.call(f.reservationPath)).data.reservation.fileCount,4);
  assert.equal((await f.admin.call(f.reservationPath)).data.reservation.bookingStatus,'pending');
  assert.equal((await f.admin.call(f.reservationPath)).data.reservation.paymentStatus,'unpaid');
  const before=(await f.admin.call(f.path)).data;
  for(let restart=0;restart<2;restart++) {
    await f.restartProcess();
    assert.deepEqual((await f.admin.call(f.path)).data,before);
    for(let i=0;i<files.length;i++) {
      assert.deepEqual((await f.admin.call(f.path+'/'+files[i].id+'/content')).data,examples[i][2]);
      assert.deepEqual((await f.admin.upload(f.path,examples[i],keys[i])).data.attachment,files[i]);
    }
  }
});

test('server rejects empty, oversized, malformed/truncated, type spoof, unsupported extensions and unsafe names with no rows',async t => {
  const f=await fixture(t);
  const bad=[['empty.png','image/png',Buffer.alloc(0),400],['fake.png','image/png',Buffer.from('<svg></svg>'),415],['x.html','text/html',Buffer.from('<html>'),415],['x.svg','image/svg+xml',Buffer.from('<svg/>'),415],['x.exe','application/octet-stream',png(),415],['x.heic','image/heic',png(),415],['x.jpg','image/jpeg',png(),415],['x.png','image/jpeg',jpeg(),415],['x.pdf','application/pdf',Buffer.from('%PDF-1.4\n%%EOF'),415],['x.webp','image/webp',webp().subarray(0,22),415],['x.jpg','image/jpeg',jpeg().subarray(0,-2),415],['x.png','image/png',png().subarray(0,-1),415],['../pixel.png','image/png',png(),400],['x\\pixel.png','image/png',png(),400],['bad\n.png','image/png',png(),400],['x'.repeat(181)+'.png','image/png',png(),400]];
  const corrupt=png();corrupt[42]^=1;bad.push(['corrupt.png','image/png',corrupt,415]);
  for(const [name,mime,bytes,status] of bad) {const result=await f.admin.upload(f.path,[name,mime,bytes]);assert.equal(result.status,status,name);}
  const invalidName=await f.admin.upload(f.path,examples[0],randomUUID(),{'X-File-Name':'%ZZ'});assert.equal(invalidName.status,400);
  const huge=rawUpload(f,{headers:{'Content-Length':MAX_FILE_BYTES+1}});
  huge.req.flushHeaders();assert.equal((await huge.result).status,413);huge.req.destroy();
  assert.equal((await f.admin.call(f.path)).data.attachments.length,0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM attachments').get().n,0);
  const small=png(), padding=Buffer.alloc(MAX_FILE_BYTES-small.length-12,65);padding[1]=0;
  const exact=Buffer.concat([small.subarray(0,-12),pngChunk('tEXt',padding),small.subarray(-12)]);
  assert.equal(exact.length,20_000_000);
  const atLimit=await f.admin.upload(f.path,['at-limit.png','image/png',exact]);assert.equal(atLimit.status,201);
  assert.deepEqual((await f.admin.call(f.path+'/'+atLimit.data.attachment.id+'/content')).data,exact);
});

test('binary upload uses current auth/origin/CSRF, viewer read-only, foreign trip/reservation IDs and replay never leak',async t => {
  const f=await fixture(t), viewer=f.client(), editor=f.client(), outsider=f.client();
  for(const [client,role] of [[viewer,'viewer'],[editor,'editor']]) f.db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(f.tripId,client.id,role);
  const key=randomUUID(), uploaded=await editor.upload(f.path,examples[3],key), file=uploaded.data.attachment;
  assert.equal(uploaded.status,201);
  const detail=f.path+'/'+file.id, content=detail+'/content';
  for(const path of [f.reservationPath,f.path,detail,content,content+'?download=1']) {
    assert.equal((await viewer.call(path)).status,200);assert.equal((await outsider.call(path)).status,404);
    assert.equal((await outsider.call(path,{method:'HEAD'})).status,404);
    assert.equal((await outsider.call(path,{headers:{Range:'bytes=0-1'}})).status,404);
  }
  const anonymous=await fetch(f.origin+content);assert.equal(anonymous.status,401);
  assert.equal((await viewer.upload(f.path)).status,403);
  assert.equal((await viewer.call(detail,{method:'DELETE',body:{version:1}})).status,403);
  const other=(await outsider.call('/api/trips',{method:'POST',body:{name:'다른 여행',destination:'다른 도시'}})).data.trip;
  const otherReservation=(await outsider.call(`/api/trips/${other.id}/reservations`,{method:'POST',body:{title:'다른 예약',type:'other'}})).data.reservation;
  for(const path of [`/api/trips/${other.id}/reservations/${f.reservationId}/attachments/${file.id}/content`,`/api/trips/${other.id}/reservations/${otherReservation.id}/attachments/${file.id}/content`,f.path.replace(f.reservationId,otherReservation.id)+'/'+file.id]) assert.equal((await outsider.call(path)).status,404);
  for(const headers of [{Origin:'http://foreign.invalid'},{'X-CSRF-Token':''},{Cookie:''},{'Sec-Fetch-Site':'cross-site'}]) assert.ok([401,403].includes((await f.admin.upload(f.path,examples[0],randomUUID(),headers)).status));
  f.db.prepare("UPDATE memberships SET role='viewer' WHERE tripId=? AND userId=?").run(f.tripId,editor.id);
  assert.equal((await editor.upload(f.path,examples[3],key)).status,403);
  f.db.prepare('DELETE FROM memberships WHERE tripId=? AND userId=?').run(f.tripId,editor.id);
  assert.equal((await editor.upload(f.path,examples[3],key)).status,404);
  assert.equal((await editor.call(content)).status,404);
  f.db.prepare('UPDATE sessions SET expiresAt=0 WHERE userId=?').run(editor.id);
  assert.equal((await editor.upload(f.path,examples[3],key)).status,401);
});

test('lost-response upload intent replays once with matching bytes/name and rejects key/name/body/route conflicts; deleted upload never resurrects',async t => {
  const f=await fixture(t), key=randomUUID();
  // Close without reading the successful response body, as with an uncertain late cancellation.
  await new Promise((done,fail) => {
    const request=httpRequest(f.origin+f.path,{method:'POST',headers:{...f.admin.headers,'Content-Type':'image/png','X-File-Name':'pixel.png','Idempotency-Key':key}},response => {assert.equal(response.statusCode,201);request.destroy();done();});
    request.on('error',fail);request.end(png());
  });
  const first=await f.admin.upload(f.path,examples[0],key);
  for(let retry=0;retry<3;retry++) {const replay=await f.admin.upload(f.path,examples[0],key);assert.deepEqual(replay.data,first.data);assert.equal(replay.headers.get('idempotency-replayed'),'true');}
  assert.equal((await f.admin.call(f.path)).data.attachments.length,1);
  assert.equal((await f.admin.call(f.path)).data.attachments[0].intentKey,key);
  assert.equal((await f.admin.upload(f.path,['renamed.png','image/png',png()],key)).status,409);
  assert.equal((await f.admin.upload(f.path,['pixel.png','image/png',png(100)],key)).status,409);
  const another=(await f.admin.call(`/api/trips/${f.tripId}/reservations`,{method:'POST',body:{title:'다른 예약',type:'flight'}})).data.reservation;
  assert.equal((await f.admin.upload(`/api/trips/${f.tripId}/reservations/${another.id}/attachments`,examples[0],key)).status,409);
  const row=first.data.attachment, detail=f.path+'/'+row.id;
  const oldDelete=await f.admin.call(detail,{method:'DELETE',body:{version:2}});assert.equal(oldDelete.status,409);
  assert.deepEqual((await f.admin.call(detail+'/content')).data,png());
  const deleteKey=randomUUID();
  assert.equal((await f.admin.call(detail,{method:'DELETE',body:{version:1},key:deleteKey})).status,200);
  assert.equal((await f.admin.call(detail,{method:'DELETE',body:{version:1},key:deleteKey})).status,200);
  assert.equal((await f.admin.call(detail+'/content')).status,404);assert.equal((await f.admin.call(detail)).status,404);
  assert.equal((await f.admin.call(f.reservationPath)).data.reservation.fileCount,0);
  const tombstone=f.db.prepare('SELECT name,mime,size,bytes,version FROM attachments WHERE id=?').get(row.id);
  assert.deepEqual({...tombstone},{name:null,mime:null,size:null,bytes:null,version:2});
  assert.equal((await f.admin.upload(f.path,examples[0],key)).status,410);
  assert.equal((await f.admin.call(f.path)).data.attachments.length,0);
  const stored=f.db.prepare('SELECT response FROM idempotency WHERE actorId=? AND key=?').get(f.admin.id,key).response;
  assert.ok(stored.length<1000);assert.ok(!stored.includes(png().toString('base64')));
  assert.equal((await f.admin.upload(f.path)).status,201);
  f.db.prepare('DELETE FROM reservations WHERE id=?').run(f.reservationId);
  assert.equal((await f.admin.upload(f.path,examples[0],key)).status,404);
});

test('chunked body one byte over the limit returns 413 without storing a row',async t => {
  const f=await fixture(t);
  const {req,result}=rawUpload(f);
  // Avoid writing more data after the server can already reject the request.
  req.write(Buffer.alloc(MAX_FILE_BYTES));
  req.end(Buffer.alloc(1));
  const response=await result;
  assert.equal(response.status,413);
  assert.equal(JSON.parse(response.data).error.code,'FILE_TOO_LARGE');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM attachments').get().n,0);
});

test('interrupted transfer releases capacity and two partial uploads reject a third',async t => {
  const f=await fixture(t);
  const interrupted=await partialUpload(f,{'Content-Length':png().length});
  const aborted=once(interrupted.incoming,'aborted',{signal:AbortSignal.timeout(5000)});
  const reset=assert.rejects(interrupted.result,{code:'ECONNRESET'});
  interrupted.req.destroy();
  await Promise.all([aborted,reset]);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM attachments').get().n,0);

  const pending=[];
  try {
    pending.push(await partialUpload(f));
    pending.push(await partialUpload(f));
    // Fail before the two occupied slots time out and become available again.
    const third=rawUpload(f,{timeoutMs:5_000});
    third.req.end(png());
    const busy=await third.result;
    assert.equal(busy.status,429);
    assert.equal(JSON.parse(busy.data).error.code,'UPLOAD_BUSY');
    for (const {req} of pending) req.end(png().subarray(8));
    const completed=await Promise.all(pending.map(upload=>upload.result));
    assert.deepEqual(completed.map(r=>r.status),[201,201]);
  } finally {
    for (const {req} of pending) req.destroy();
    await Promise.allSettled(pending.map(upload=>upload.result));
  }
  assert.equal((await f.admin.call(f.path)).data.attachments.length,2);
});

test('concurrent uploads cannot cross 10 active files; CAS deletion removes bytes and frees a slot',async t => {
  const f=await fixture(t);
  for(let index=0;index<9;index++) assert.equal((await f.admin.upload(f.path)).status,201);
  const race=await Promise.all([f.admin.upload(f.path),f.admin.upload(f.path)]);
  assert.deepEqual(race.map(result => result.status).sort(),[201,409]);
  const files=(await f.admin.call(f.path)).data.attachments;
  assert.equal(files.length,10);assert.equal((await f.admin.upload(f.path)).data.error.code,'FILE_LIMIT');
  const target=files[0], path=f.path+'/'+target.id;
  f.db.prepare('UPDATE attachments SET version=2 WHERE id=?').run(target.id);
  assert.equal((await f.admin.call(path,{method:'DELETE',body:{version:1}})).status,409);
  assert.equal((await f.admin.call(path+'/content')).status,200);
  const deletes=await Promise.all([1,2].map(() => f.admin.call(path,{method:'DELETE',body:{version:2}})));
  assert.deepEqual(deletes.map(result => result.status).sort(),[200,404]);
  assert.equal((await f.admin.call(path+'/content')).status,404);
  assert.equal((await f.admin.call(f.path)).data.attachments.length,9);
  assert.equal((await f.admin.upload(f.path)).status,201);
});

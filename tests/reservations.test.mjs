import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/index.mjs';
import {newSession} from '../server/security.mjs';
import {reservationInput} from '../server/reservations.mjs';

async function fixture(t) {
  const directory=await mkdtemp(join(tmpdir(),'yeomoa-reservations-'));
  const dbPath=join(directory,'test.sqlite');
  let app,origin;
  const start=async () => { app=createApp({dbPath}); app.server.listen(0,'127.0.0.1'); await once(app.server,'listening'); origin=`http://127.0.0.1:${app.server.address().port}`; };
  await start();
  t.after(async () => { await app.close(); await rm(directory,{recursive:true,force:true}); });
  return {get db(){return app.db;},async restart(){await app.close();await start();},
    client() {
      const id=randomUUID();
      app.db.prepare('INSERT INTO users VALUES (?,?,?,?,?)').run(id,id,'가상 검증 계정','test-salt','test-hash');
      const session=newSession(app.db,id), cookie=session.cookie.split(';')[0];
      return {id,async call(path,{method='GET',body,key=randomUUID()}={}) {
        const response=await fetch(origin+path,{method,headers:{Cookie:cookie,Origin:origin,'X-CSRF-Token':session.csrf,'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined ? {} : {body:JSON.stringify(body)})});
        return {status:response.status,data:await response.json()};
      }};
    }};
}
const minimal={title:'검증용 항공',type:'flight'};
const tripBody={name:'가상 여행',destination:'가상 도시'};
const extras={...minimal,bookingStatus:'confirmed',paymentStatus:'on-arrival',provider:'가상 예약처',confirmationNumber:'SYNTHETIC-ONLY',startLocal:'2028-02-29T23:50',startZone:'Asia/Seoul',endLocal:'2028-02-29T08:00',endZone:'America/Los_Angeles',amount:'9007199254740993.000000000000001',currency:'USD'};

test('reservation inputs preserve precise strings and distinct states, calendar/local time/IANA/pairs reject invalid data',() => {
  const result=reservationInput(extras);
  assert.equal(result.amount,extras.amount); assert.equal(result.startLocal,extras.startLocal); assert.equal(result.endLocal,extras.endLocal);
  assert.equal(result.bookingStatus,'confirmed'); assert.equal(result.paymentStatus,'on-arrival');
  const defaults=reservationInput(minimal);
  assert.equal(defaults.bookingStatus,'pending'); assert.equal(defaults.paymentStatus,'unpaid'); assert.equal(defaults.provider,null);
  for (const body of [{...minimal,title:''},{...minimal,type:'hotel'},{...minimal,note:'x'},
    {...minimal,bookingStatus:'done'},{...minimal,paymentStatus:'confirmed'},
    {...extras,startLocal:'2027-02-29T12:00'},{...extras,startLocal:'2028-02-29T24:00'},
    {...extras,startLocal:'2028-02-29T12:60'},{...extras,startLocal:'2028-02-29'},
    {...extras,startZone:'Mars/Olympus'},{...extras,startZone:'+09:00'},{...extras,startZone:null},
    {...minimal,endZone:0},{...extras,amount:0.1},{...extras,amount:'-1'},{...extras,amount:'1e8'},
    {...extras,amount:'01.3'},{...extras,amount:'.5'},{...extras,amount:'NaN'},{...extras,currency:'usd'},
    {...extras,currency:null},{...minimal,version:1}]) assert.throws(() => reservationInput(body));
  assert.equal(reservationInput({...minimal,amount:'0.00',currency:'KRW'}).amount,'0.00');
});

test('HTTP reservations create/list/detail/edit are trip scoped, optional, persist and do not change tasks',async t => {
  const f=await fixture(t), a=f.client();
  const trip=(await a.call('/api/trips',{method:'POST',body:tripBody})).data.trip;
  const tasksPath=`/api/trips/${trip.id}/tasks`, path=`/api/trips/${trip.id}/reservations`;
  const task=(await a.call(tasksPath,{method:'POST',body:{name:'가상 항공 구매',status:'todo'}})).data.task;
  assert.deepEqual((await a.call(path)).data.reservations,[]);
  const key=randomUUID(), first=await a.call(path,{method:'POST',body:extras,key});
  assert.equal(first.status,201); assert.equal(first.data.reservation.fileCount,0);
  assert.deepEqual((await a.call(path,{method:'POST',body:extras,key})).data,first.data);
  assert.equal((await a.call(path,{method:'POST',body:{...extras,title:'다름'},key})).status,409);
  const id=first.data.reservation.id;
  const update=await a.call(path+'/'+id,{method:'PUT',body:{...minimal,type:'stay',title:'가상 숙소',version:1}});
  assert.equal(update.status,200); assert.equal(update.data.reservation.version,2);
  assert.equal(update.data.reservation.startLocal,null);
  assert.equal((await a.call(tasksPath+'/'+task.id)).data.task.status,'todo');
  await f.restart();
  assert.equal((await a.call(path+'/'+id)).data.reservation.title,'가상 숙소');
  assert.equal((await a.call(path)).data.reservations.length,1);
});

test('reservation HTTP denies guessed IDs/viewer writes and rechecks membership before replay; atomic CAS retains winner',async t => {
  const f=await fixture(t), admin=f.client(), viewer=f.client(), editor=f.client(), outsider=f.client();
  const trip=(await admin.call('/api/trips',{method:'POST',body:tripBody})).data.trip;
  f.db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(trip.id,viewer.id,'viewer');
  f.db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(trip.id,editor.id,'editor');
  const path=`/api/trips/${trip.id}/reservations`, key=randomUUID();
  const item=(await admin.call(path,{method:'POST',body:minimal,key})).data.reservation;
  assert.equal((await viewer.call(path)).status,200);
  assert.equal((await viewer.call(path+'/'+item.id)).status,200);
  for (const client of [viewer,outsider]) {
    assert.equal((await client.call(path,{method:'POST',body:minimal})).status,client===viewer ? 403 : 404);
    assert.equal((await client.call(path+'/'+item.id,{method:'PUT',body:{...minimal,version:1}})).status,client===viewer ? 403 : 404);
  }
  assert.equal((await outsider.call(path+'/'+item.id)).status,404);
  const other=(await outsider.call('/api/trips',{method:'POST',body:tripBody})).data.trip;
  assert.equal((await outsider.call(`/api/trips/${other.id}/reservations/${item.id}`)).status,404);
  const results=await Promise.all([admin,editor].map((client,index) => client.call(path+'/'+item.id,{method:'PUT',body:{...minimal,title:'동시 변경 '+index,version:1}})));
  assert.deepEqual(results.map(result => result.status).sort(),[200,409]);
  assert.equal((await admin.call(path+'/'+item.id)).data.reservation.title,results.find(result => result.status===200).data.reservation.title);
  f.db.prepare("UPDATE memberships SET role='viewer' WHERE tripId=? AND userId=?").run(trip.id,admin.id);
  assert.equal((await admin.call(path,{method:'POST',body:minimal,key})).status,403);
  f.db.prepare('DELETE FROM memberships WHERE tripId=? AND userId=?').run(trip.id,admin.id);
  assert.equal((await admin.call(path,{method:'POST',body:minimal,key})).status,404);
});

test('schema version 1 upgrade retains original account/session/trip/task/idempotency data',async t => {
  const f=await fixture(t), a=f.client();
  const key=randomUUID();
  const trip=(await a.call('/api/trips',{method:'POST',body:tripBody,key})).data.trip;
  const task=(await a.call(`/api/trips/${trip.id}/tasks`,{method:'POST',body:{name:'기존 준비',scope:'private'}})).data.task;
  // The legacy tables are unchanged: remove only the new empty relations to produce v1.
  f.db.exec('DROP TABLE attachments; DROP TABLE reservations; PRAGMA user_version=1;');
  await f.restart();
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version,2);
  assert.equal((await a.call(`/api/trips/${trip.id}/tasks/${task.id}`)).data.task.name,'기존 준비');
  assert.deepEqual((await a.call('/api/trips',{method:'POST',body:tripBody,key})).data.trip,trip);
  assert.equal((await a.call(`/api/trips/${trip.id}/reservations`,{method:'POST',body:minimal})).status,201);
});

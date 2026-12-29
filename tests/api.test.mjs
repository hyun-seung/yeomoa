import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {once} from 'node:events';
import {randomUUID, randomBytes} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createServer as reserveSocket} from 'node:net';
import {spawn} from 'node:child_process';
import {createApp} from '../server/index.mjs';
import {digest} from '../server/security.mjs';

const presentation = await readFile(new URL('../public/presentation.js', import.meta.url), 'utf8');
const scripts = ['reminders.js', 'preparation.js', 'pending.js', 'itinerary.js', 'places.js', 'home.js', 'travel.js', 'dialogs.js', 'history.js', 'invitations.js', 'members.js', 'attachments.js', 'reservations.js', 'session.js', 'auth.js', 'navigation.js', 'account.js', 'trip-list.js', 'trip-screens.js', 'app-shell.js', 'place-view.js', 'trip-view.js', 'trip-forms.js', 'conflicts.js', 'permissions.js', 'app.js'];
const sources = await Promise.all(scripts.map(name => readFile(new URL('../public/'+name, import.meta.url), 'utf8')));
const client = [presentation, ...sources].join('\n');

async function fixture(t) {
  const directory = await mkdtemp(pathJoin(tmpdir(), 'yeomoa-test-'));
  const dbPath = pathJoin(directory, 'test.sqlite');
  let app;
  let origin;
  async function start() {
    app = createApp({dbPath});
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    origin = `http://127.0.0.1:${app.server.address().port}`;
  }
  await start();
  t.after(async () => { await app.close(); await rm(directory, {recursive:true,force:true}); });
  const f = {get db() {return app.db;}, get origin() {return origin;}, dbPath,
    async restart() { await app.close(); await start(); }};
  f.client = () => {
    let cookie = '';
    let csrf = '';
    const client = {
      get cookie() {return cookie;}, get csrf() {return csrf;},
      async call(path, {method='GET',body,key,headers={},cookie:overrideCookie} = {}) {
        const response = await fetch(origin + path, {method,headers:{
          Cookie:overrideCookie ?? cookie, ...(method !== 'GET' ? {Origin:origin,'X-CSRF-Token':csrf,'Content-Type':'application/json'} : {}),
          ...(key ? {'Idempotency-Key':key} : {}), ...headers,
        }, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
        const setCookie = response.headers.get('set-cookie');
        if (setCookie) cookie = setCookie.split(';')[0];
        const data = await response.json();
        if (data.csrf) csrf = data.csrf;
        return {status:response.status, data, headers:response.headers};
      },
      async register(username) {
        await client.call('/api/session');
        const password = randomBytes(24).toString('base64url');
        const result = await client.call('/api/register', {method:'POST',body:{username,displayName:username,password}});
        assert.equal(result.status, 201);
        return {id:result.data.user.id, username, password};
      },
      async write(path, body, method='POST', key=randomUUID()) {return client.call(path, {method,body,key});},
    };
    return client;
  };
  return f;
}

const tripBody = {name:'검증용 여행', destination:'검증 도시', startDate:null, endDate:null};
const taskBody = {name:'준비 확인', status:'todo', scope:'shared', dueDate:null, assigneeId:null};
async function trip(client, body=tripBody) {
  const result = await client.write('/api/trips', body);
  assert.equal(result.status, 201);
  return result.data.trip;
}
async function task(client, tripId, body=taskBody) {
  const result = await client.write(`/api/trips/${tripId}/tasks`, body);
  assert.equal(result.status, 201);
  return result.data.task;
}
async function join(admin, guest, tripId, role='editor') {
  const result = await admin.write(`/api/trips/${tripId}/invitations`, {role});
  assert.equal(result.status, 201);
  const accepted = await guest.write('/api/invitations/accept', {token:result.data.invitation.token});
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.role, role);
  return result.data.invitation.token;
}

test('auth: anonymous rejection, salted scrypt, token hashes, CSRF, same origin, login and logout invalidation', async t => {
  const f = await fixture(t);
  const a = f.client();
  assert.equal((await a.call('/api/trips')).status, 401);
  await a.call('/api/session');
  assert.equal((await a.call('/api/register', {method:'POST',body:{},headers:{'X-CSRF-Token':''}})).status, 403);
  const account = await a.register('alpha');
  const raw = a.cookie.split('=')[1];
  const user = f.db.prepare('SELECT * FROM users WHERE id=?').get(account.id);
  assert.notEqual(user.passwordHash, account.password);
  assert.equal(user.passwordHash.length,128);
  assert.equal(user.salt.length,32);
  const b=f.client(); await b.call('/api/session');
  const second=await b.call('/api/register',{method:'POST',body:{username:'bravo',displayName:'bravo',password:account.password}});
  assert.equal(second.status,201);
  const secondHash=f.db.prepare('SELECT salt,passwordHash FROM users WHERE id=?').get(second.data.user.id);
  assert.notEqual(secondHash.salt,user.salt);
  assert.notEqual(secondHash.passwordHash,user.passwordHash);
  assert.ok(f.db.prepare('SELECT 1 FROM sessions WHERE tokenHash=?').get(digest(raw)));
  assert.equal(f.db.prepare('SELECT 1 FROM sessions WHERE tokenHash=?').get(raw), undefined);
  const session = await a.call('/api/session');
  assert.equal(session.data.user.id, account.id);
  for (const headers of [{'X-CSRF-Token':'x'}, {'X-CSRF-Token':'é'.repeat(43)}, {Origin:'http://foreign.invalid'}, {Origin:''}, {'Sec-Fetch-Site':'cross-site'}]) {
    assert.equal((await a.call('/api/trips', {method:'POST',body:tripBody,key:randomUUID(),headers})).status, 403);
  }
  const oldCookie = a.cookie;
  const logout = await a.call('/api/logout',{method:'POST',body:{}});
  assert.equal(logout.status,200);
  assert.match(logout.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=0/);
  assert.equal((await a.call('/api/trips', {cookie:oldCookie})).status,401);
  await a.call('/api/session');
  assert.equal((await a.call('/api/login',{method:'POST',body:{username:account.username,password:'incorrect-test-value'}})).status,401);
  const login = await a.call('/api/login',{method:'POST',body:{username:account.username,password:account.password}});
  assert.equal(login.status,200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.deepEqual((await a.call('/api/trips')).data.trips,[]);
  f.db.prepare('UPDATE sessions SET expiresAt=0').run();
  assert.equal((await a.call('/api/trips')).status,401);
});

test('empty DB, trip date contracts, updates and actual server/SQLite reopen persistence', async t => {
  const f = await fixture(t);
  assert.equal(f.db.prepare('SELECT count(*) n FROM users').get().n,0);
  const a = f.client();
  await a.register('alpha');
  assert.deepEqual((await a.call('/api/trips')).data.trips,[]);
  const undated = await trip(a);
  assert.equal(undated.startDate,null);
  for (const dates of [{startDate:'2027-02-29',endDate:'2027-03-01'}, {startDate:'2028-02-29'}, {startDate:'2028-03-01',endDate:'2028-02-29'}]) {
    assert.equal((await a.write('/api/trips',{...tripBody,...dates})).status,400);
  }
  const dated = await trip(a,{...tripBody,startDate:'2028-02-29',endDate:'2028-03-01'});
  const update = await a.write(`/api/trips/${dated.id}`,{...tripBody,name:'변경 여행',startDate:'2028-02-29',endDate:'2028-02-29',version:dated.version},'PUT');
  assert.equal(update.status,200);
  const todo = await task(a,dated.id);
  assert.equal(todo.assigneeId,null);
  assert.equal((await a.call(`/api/trips/${dated.id}`)).data.trip.version,2);
  await f.restart();
  const reopened = await a.call(`/api/trips/${dated.id}`);
  assert.equal(reopened.status,200);
  assert.equal(reopened.data.trip.name,'변경 여행');
  assert.equal(reopened.data.trip.startDate,'2028-02-29');
  assert.equal((await a.call(`/api/trips/${dated.id}/tasks`)).data.tasks[0].id,todo.id);
  assert.equal((await a.call('/api/trips')).data.trips.length,2);
});

test('tasks support four states, optional fields, valid members, private scope and finite completion', async t => {
  const f = await fixture(t);
  const a = f.client(), b = f.client();
  await a.register('alpha');
  const userB = await b.register('bravo');
  const tr = await trip(a);
  assert.deepEqual((await a.call(`/api/trips/${tr.id}/tasks`)).data.completion,{done:0,total:0,percent:0});
  await task(a,tr.id,{...taskBody,status:'na'});
  assert.equal((await a.call(`/api/trips/${tr.id}/tasks`)).data.completion.percent,0);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks`,{...taskBody,assigneeId:userB.id})).status,400);
  await join(a,b,tr.id);
  for (const status of ['todo','progress','done']) await task(a,tr.id,{...taskBody,status,assigneeId:userB.id,dueDate:'2028-02-29'});
  const list = (await a.call(`/api/trips/${tr.id}/tasks`)).data;
  assert.equal(list.tasks.length,4);
  assert.deepEqual(list.completion,{done:1,total:3,percent:33});
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks`,{...taskBody,dueDate:'2027-02-29'})).status,400);
  const change = await a.write(`/api/trips/${tr.id}/tasks/${list.tasks[0].id}`,{...taskBody,status:'done',version:1},'PUT');
  assert.equal(change.status,200);
  assert.equal(change.data.task.assigneeId,null);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks/${list.tasks[0].id}`,{version:2},'DELETE')).status,200);
  assert.equal((await a.call(`/api/trips/${tr.id}/tasks/${list.tasks[0].id}`)).status,404);
});

test('membership isolation and private tasks do not grant access to their chosen assignee', async t => {
  const f = await fixture(t);
  const a=f.client(), b=f.client(), stranger=f.client();
  await a.register('alpha');
  const userB = await b.register('bravo');
  await stranger.register('charlie');
  const tr = await trip(a), other = await trip(stranger);
  const shared = await task(a,tr.id);
  for (const path of [`/api/trips/${tr.id}`,`/api/trips/${tr.id}/tasks`,`/api/trips/${tr.id}/members`,`/api/trips/${tr.id}/tasks/${shared.id}`]) assert.equal((await b.call(path)).status,404);
  assert.equal((await b.write(`/api/trips/${tr.id}`,{...tripBody,version:1},'PUT')).status,404);
  await join(a,b,tr.id);
  const privateTask = await task(a,tr.id,{...taskBody,name:'개인 준비',scope:'private',assigneeId:userB.id});
  const bTasks = (await b.call(`/api/trips/${tr.id}/tasks`)).data.tasks;
  assert.deepEqual(bTasks.map(item=>item.id),[shared.id]);
  for (const method of ['GET','PUT','DELETE']) {
    const result = method === 'GET' ? await b.call(`/api/trips/${tr.id}/tasks/${privateTask.id}`) : await b.write(`/api/trips/${tr.id}/tasks/${privateTask.id}`,method === 'PUT' ? {...taskBody,version:1} : {version:1},method);
    assert.equal(result.status,404);
    assert.equal(JSON.stringify(result.data).includes('개인 준비'),false);
  }
  assert.equal((await a.call(`/api/trips/${other.id}/tasks/${privateTask.id}`)).status,404);
  assert.equal((await b.write(`/api/trips/${tr.id}/invitations`,{role:'editor'})).status,403);
  assert.equal((await b.write(`/api/trips/${tr.id}/tasks/${shared.id}`,{...taskBody,scope:'private',version:1},'PUT')).status,403);
  assert.equal((await b.write(`/api/trips/${tr.id}/tasks/${shared.id}`,{...taskBody,status:'progress',version:1},'PUT')).status,200);
  assert.equal((await stranger.write(`/api/trips/${tr.id}/tasks`,taskBody)).status,404);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks`,{...taskBody,creatorId:userB.id})).status,400);
});

test('single-use expiring invitations and server-owned viewer permissions', async t => {
  const f=await fixture(t);
  const a=f.client(), b=f.client(), c=f.client();
  await a.register('alpha'); await b.register('bravo'); await c.register('charlie');
  const tr=await trip(a), todo=await task(a,tr.id);
  assert.equal((await a.write(`/api/trips/${tr.id}/invitations`,{role:'admin'})).status,400);
  const raw=await join(a,b,tr.id,'viewer');
  assert.ok(f.db.prepare('SELECT 1 FROM invitations WHERE tokenHash=?').get(digest(raw)));
  assert.equal((await c.write('/api/invitations/accept',{token:raw})).status,404);
  for (const [path,body,method] of [
    [`/api/trips/${tr.id}`,{...tripBody,version:1},'PUT'],
    [`/api/trips/${tr.id}/tasks`,taskBody,'POST'],
    [`/api/trips/${tr.id}/tasks/${todo.id}`,{...taskBody,version:1},'PUT'],
    [`/api/trips/${tr.id}/tasks/${todo.id}`,{version:1},'DELETE'],
    [`/api/trips/${tr.id}/invitations`,{role:'editor'},'POST'],
  ]) assert.equal((await b.write(path,body,method)).status,403);
  assert.equal((await b.call(`/api/trips/${tr.id}/tasks`)).status,200);
  const expired=await a.write(`/api/trips/${tr.id}/invitations`,{role:'editor'});
  f.db.prepare('UPDATE invitations SET expiresAt=0 WHERE tokenHash=?').run(digest(expired.data.invitation.token));
  assert.equal((await c.write('/api/invitations/accept',{token:expired.data.invitation.token})).status,410);
  const invite=await a.write(`/api/trips/${tr.id}/invitations`,{role:'editor'});
  assert.equal((await c.write('/api/invitations/accept',{token:invite.data.invitation.token,role:'admin'})).status,400);
});

test('concurrent old-version trip/task updates and deletion are rejected without losing newer data', async t => {
  const f=await fixture(t); const a=f.client(),b=f.client();
  await a.register('alpha'); await b.register('bravo');
  const tr=await trip(a); await join(a,b,tr.id);
  const [one,two]=await Promise.all([
    a.write(`/api/trips/${tr.id}`,{...tripBody,name:'편집 A',version:1},'PUT'),
    b.write(`/api/trips/${tr.id}`,{...tripBody,name:'편집 B',version:1},'PUT'),
  ]);
  assert.deepEqual([one.status,two.status].sort(),[200,409]);
  const winner=(one.status===200?one:two).data.trip;
  assert.equal((await a.call(`/api/trips/${tr.id}`)).data.trip.name,winner.name);
  const todo=await task(a,tr.id);
  assert.equal((await b.write(`/api/trips/${tr.id}/tasks/${todo.id}`,{...taskBody,name:'최신 항목',version:1},'PUT')).status,200);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks/${todo.id}`,{...taskBody,name:'오래된 입력',version:1},'PUT')).status,409);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks/${todo.id}`,{version:1},'DELETE')).status,409);
  const latest=(await a.call(`/api/trips/${tr.id}/tasks/${todo.id}`)).data.task;
  assert.equal(latest.name,'최신 항목');
  assert.equal(latest.version,2);
  assert.equal((await a.write(`/api/trips/${tr.id}/tasks/${todo.id}`,{version:2},'DELETE')).status,200);
});

test('persisted idempotency binds actor, route, method and payload, and does not cache errors', async t => {
  const f=await fixture(t); const a=f.client(); await a.register('alpha');
  const key=randomUUID();
  const [first,retry]=await Promise.all([a.write('/api/trips',tripBody,'POST',key),a.write('/api/trips',tripBody,'POST',key)]);
  assert.equal(first.status,201); assert.equal(retry.status,201);
  assert.equal(first.data.trip.id,retry.data.trip.id);
  assert.equal((await a.call('/api/trips')).data.trips.length,1);
  assert.equal((await a.write('/api/trips',{...tripBody,name:'다른 의도'},'POST',key)).status,409);
  const path=`/api/trips/${first.data.trip.id}/tasks`, taskKey=randomUUID();
  const created=await a.write(path,taskBody,'POST',taskKey);
  assert.equal(created.status,201);
  const target=path+'/'+created.data.task.id;
  const updateKey=randomUUID(), updateBody={...taskBody,status:'done',version:1};
  assert.equal((await a.write(target,updateBody,'PUT',updateKey)).status,200);
  assert.equal((await a.write(target,updateBody,'PUT',updateKey)).data.task.version,2);
  assert.equal((await a.write(path,taskBody,'POST',key)).status,409);
  const errorKey=randomUUID();
  assert.equal((await a.write(target,{...taskBody,version:1},'PUT',errorKey)).status,409);
  assert.equal(f.db.prepare('SELECT 1 FROM idempotency WHERE key=?').get(errorKey),undefined);
  const deleteKey=randomUUID();
  assert.equal((await a.write(target,{version:2},'DELETE',deleteKey)).status,200);
  await f.restart();
  assert.equal((await a.write(target,{version:2},'DELETE',deleteKey)).status,200);
  assert.equal((await a.write('/api/trips',tripBody,'POST',key)).data.trip.id,first.data.trip.id);
  const createReplay=await a.write(path,taskBody,'POST',taskKey);
  assert.equal(createReplay.data.task.id,created.data.task.id);
  assert.equal((await a.call(path)).data.tasks.length,0);
});

test('replay rechecks current visibility, membership and mutation role', async t => {
  const f=await fixture(t); const a=f.client(), b=f.client();
  await a.register('alpha'); const userB=await b.register('bravo');
  const tr=await trip(a); await join(a,b,tr.id);
  const path=`/api/trips/${tr.id}/tasks`, shared=await task(a,tr.id);
  const key=randomUUID(), body={...taskBody,status:'progress',version:1};
  assert.equal((await b.write(path+'/'+shared.id,body,'PUT',key)).status,200);
  assert.equal((await a.write(path+'/'+shared.id,{...taskBody,scope:'private',version:2},'PUT')).status,200);
  assert.equal((await b.write(path+'/'+shared.id,body,'PUT',key)).status,404);
  const createKey=randomUUID();
  assert.equal((await b.write(path,taskBody,'POST',createKey)).status,201);
  f.db.prepare("UPDATE memberships SET role='viewer' WHERE tripId=? AND userId=?").run(tr.id,userB.id);
  assert.equal((await b.write(path,taskBody,'POST',createKey)).status,403);
  f.db.prepare('DELETE FROM memberships WHERE tripId=? AND userId=?').run(tr.id,userB.id);
  assert.equal((await b.write(path,taskBody,'POST',createKey)).status,404);
});

test('allowlisted static paths, traversal protection, security headers and request size limits', async t => {
  const f=await fixture(t);
  const index=await fetch(f.origin+'/');
  assert.equal(index.status,200);
  assert.match(index.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(index.headers.get('referrer-policy'),'no-referrer');
  const html = await index.text();
  assert.match(html,/Yeomoa/);
  assert.match(html, /src="presentation\.js"[^]*src="app\.js"/);
  for (const name of [...scripts, 'collaboration.css', 'planning.css', 'travel.css']) {
    const path = '/' + name;
    assert.ok(html.includes('"'+name+'"'));
    const response = await fetch(f.origin+path);
    const head = await fetch(f.origin+path, {method:'HEAD'});
    assert.equal(response.status,200);
    assert.equal(head.status,200);
    assert.equal((await head.arrayBuffer()).byteLength,0);
    assert.equal(await response.text(),await readFile(new URL('../public/'+name,import.meta.url),'utf8'));
  }
  const helpers = await fetch(f.origin + '/presentation.js');
  assert.match(helpers.headers.get('content-type'), /^text\/javascript/);
  assert.equal(await helpers.text(), presentation);
  assert.equal((await fetch(f.origin + '/public/presentation.js')).status, 404);
  for(const path of ['/offline.html','/offline.js','/sw.js']) {
    const response=await fetch(f.origin+path), head=await fetch(f.origin+path,{method:'HEAD'});
    assert.equal(response.status,200);assert.equal(head.status,200);
    assert.equal((await head.arrayBuffer()).byteLength,0);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal((await fetch(f.origin+path,{method:'POST'})).status,404);
  }
  for (const name of ['tokyo','sky','places']) {
    const path=`/${name}.webp`;
    const expected=await readFile(new URL(`../public/${name}.webp`,import.meta.url));
    const get=await fetch(f.origin+path),head=await fetch(f.origin+path,{method:'HEAD'});
    for (const response of [get,head]) {
      assert.equal(response.status,200);
      assert.equal(response.headers.get('content-type'),'image/webp');
      assert.equal(response.headers.get('x-content-type-options'),'nosniff');
      assert.equal(response.headers.get('cache-control'),'no-store');
    }
    assert.deepEqual(Buffer.from(await get.arrayBuffer()),expected);
    assert.equal((await head.arrayBuffer()).byteLength,0);
    assert.equal((await fetch(f.origin+path,{method:'POST'})).status,404);
  }
  for (const path of ['/unknown.webp','/public/sky.webp','/sky.webp/extra','/sky.webp.bak','/.local/yeomoa.sqlite','/server/api.mjs','/AGENTS.md','/preview/app.html','/../README.md','/%2e%2e/.local/yeomoa.sqlite','/assets/brand/../../README.md']) {
    const status=await new Promise((resolve,reject) => {
      const req=httpRequest(f.origin,{path},res=>{res.resume();resolve(res.statusCode);});
      req.on('error',reject);req.end();
    });
    assert.equal(status,404);
  }
  assert.equal((await fetch(f.origin+'/assets/brand/yeomoa-icon.png')).status,200);
  const foreignHost = await new Promise((resolve,reject) => {
    const req=httpRequest(f.origin,{headers:{Host:'foreign.invalid'}},res=>{res.resume();resolve(res.statusCode);});
    req.on('error',reject);req.end();
  });
  assert.equal(foreignHost,403);
  const a=f.client(); await a.register('alpha');
  assert.equal((await a.write('/api/trips',{...tripBody,name:'x'.repeat(17000)})).status,413);
  assert.equal((await a.call('/api/trips',{method:'POST',body:tripBody,headers:{'Content-Type':'text/plain'},key:randomUUID()})).status,415);
});

test('separate Node process restart preserves sessions, trip/task data and successful creation keys', {timeout:20000}, async t => {
  const directory=await mkdtemp(pathJoin(tmpdir(),'yeomoa-process-test-'));
  const socket=reserveSocket(); socket.listen(0,'127.0.0.1'); await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  let child;
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const exited=once(child,'exit'); child.kill('SIGTERM'); await exited;
  }
  t.after(async()=>{await stop();await rm(directory,{recursive:true,force:true});});
  async function start() {
    child=spawn(process.execPath,['server/index.mjs'],{cwd:new URL('../',import.meta.url),env:{...process.env,PORT:String(port),YEOMOA_DB:pathJoin(directory,'process.sqlite')},stdio:['ignore','pipe','pipe']});
    await new Promise((resolve,reject)=>{
      let output='';
      child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.includes('Yeomoa local development:'))resolve();});
      child.once('error',reject);
      child.once('exit',code=>reject(new Error(`Test server exited before readiness (${code})`)));
      child.stderr.resume();
    });
  }
  let cookie='', csrf='';
  async function call(path,body,key) {
    const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{Cookie:cookie,...(body?{Origin:origin,'X-CSRF-Token':csrf,'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const setCookie=response.headers.get('set-cookie');if(setCookie)cookie=setCookie.split(';')[0];
    const data=await response.json();if(data.csrf)csrf=data.csrf;
    return {status:response.status,data};
  }
  await start();
  await call('/api/session');
  assert.equal((await call('/api/register',{username:'process-user',displayName:'검증 사용자',password:randomBytes(24).toString('base64url')})).status,201);
  const tripKey=randomUUID(),taskKey=randomUUID();
  const created=await call('/api/trips',tripBody,tripKey);assert.equal(created.status,201);
  const path=`/api/trips/${created.data.trip.id}/tasks`;
  const createdTask=await call(path,taskBody,taskKey);assert.equal(createdTask.status,201);
  await stop();await start();
  assert.equal((await call('/api/session')).data.user.username,'process-user');
  assert.equal((await call('/api/trips')).data.trips.length,1);
  assert.equal((await call(path)).data.tasks[0].id,createdTask.data.task.id);
  assert.equal((await call('/api/trips',tripBody,tripKey)).data.trip.id,created.data.trip.id);
  assert.equal((await call(path,taskBody,taskKey)).data.task.id,createdTask.data.task.id);
  assert.equal((await call(path)).data.tasks.length,1);
});

test('authentication attempts are bounded before expensive password work', async t => {
  const f=await fixture(t); const a=f.client();await a.call('/api/session');
  for(let attempt=0;attempt<20;attempt++) assert.equal((await a.call('/api/login',{method:'POST',body:{}})).status,400);
  const limited=await a.call('/api/login',{method:'POST',body:{}});
  assert.equal(limited.status,429);
  assert.equal(limited.data.error.code,'RATE_LIMIT');
});

// Exercise the shipped dialog handlers with a deferred list request, without a browser or real links.
async function invitationDialogFixture() {
  const source=client;
  const control=()=>({dataset:{},querySelector:control,disabled:false,classList:{toggle(){}},focus(){this.focused=true;}});
  const submit=control(),refresh=control(),input=control(),error={},status={};
  const result={dataset:{},hidden:true,replaceChildren(){this.innerHTML='';},insertAdjacentHTML(){},
    querySelector(){return this.innerHTML.includes('inviteLink')?input:null;}};
  const list={replaceChildren(){this.innerHTML='';},querySelector(){return {querySelector:control};}};
  const section={dataset:{},isConnected:true,setAttribute(){},querySelectorAll:()=>[refresh],
    querySelector:s=>s==='.invitation-list'?list:s==='.invitation-status'?status:s.includes('refresh-invitations')?refresh:null};
  const form={id:'invite-form',insertAdjacentHTML(){},dataset:{tripId:'t'},isConnected:true,elements:{role:{value:'viewer'}},
    setAttribute(){},querySelectorAll:()=>[submit],querySelector:s=>s==='#invite-result'?result:s==='.form-error'?error:submit};
  const dialog={open:true,addEventListener(){},querySelector:s=>s==='.pending-invitations'?section:section.querySelector(s)};
  const row=id=>({id,version:1,role:'viewer',expiresAt:Date.now()+60000});
  const ctx={posts:0,deleteKeys:[],response:{invitations:[row('a'),row('b')]}};
  const ui=runInNewContext(source.replace('void start();','')+`
    state.trip={id:'t',role:'admin'};
    state.invitationManagementEnabled=true;
    invitations
  `,{window:{addEventListener(){}},document:{querySelector:()=>dialog,addEventListener(){}},
    location:{hash:'#trip/t/home',origin:'https://example.invalid'},crypto:{randomUUID},setTimeout(){},clearTimeout(){},
    fetch:async (path,{method,headers})=>{
      if(method==='GET')return {ok:true,json:()=>ctx.response};
      if(method==='DELETE'){
        ctx.deleteKeys.push(headers['Idempotency-Key']);
        throw new Error('lost response');
      }
      ctx.posts++;
      return {ok:true,json:async()=>({invitation:{...row('new'),token:'synthetic'}})};
    }});
  const item=id=>({closest:()=>({dataset:{invitationId:id},querySelector:control})});
  return {
    ctx,submit,refresh,result,input,error,
    load:()=>ui.active?ui.actions['refresh-invitations']():ui.mount(form),
    create:()=>ui.submitInvite(form),
    revoke:()=>ui.actions['confirm-revoke-invitation'](item('a')),
    dismiss:()=>ui.actions['dismiss-revoke-invitation'](item('a')),
    confirm:id=>ui.actions['revoke-invitation'](item(id)),
    ids:()=>Array.from(list.innerHTML.matchAll(/data-invitation-id="([^"]+)"/g),match=>match[1])
  };
}

function assertSameRetry(keys) {
  assert.equal(keys.length,2);
  assert.ok(keys[0]);
  assert.equal(keys[1],keys[0]);
}

test('an unresolved cancellation cannot erase a different new invitation or steal focus',async()=>{
  const ui=await invitationDialogFixture();
  await ui.load();
  await ui.revoke();
  await ui.create();
  assert.equal(ui.ctx.posts,1);
  assert.equal(ui.result.hidden,false);
  assert.equal(ui.result.dataset.invitationId,'new');
  assert.ok(ui.input.focused);
  assert.ok(!ui.error.textContent);
  await ui.confirm('a');
  await ui.revoke();
  assertSameRetry(ui.ctx.deleteKeys);
  assert.equal(ui.result.hidden,false);
  await ui.confirm('new');
  assert.equal(ui.result.hidden,true);
});

test('returning from a retry preserves the old intent and allows a new share',async()=>{
  const ui=await invitationDialogFixture();
  await ui.load();
  await ui.revoke();
  await ui.dismiss();
  await ui.create();
  assert.equal(ui.result.hidden,false);
  assert.ok(ui.input.focused);
  assert.deepEqual(ui.ids(),['a','b','new']);
  await ui.confirm('a');
  await ui.revoke();
  assertSameRetry(ui.ctx.deleteKeys);
});

test('initial and refresh reads finish before creation, with no dropped rows or stuck buttons',async()=>{
  const ui=await invitationDialogFixture();
  for(const fail of [true,false,false]){
    const response=ui.ctx.response;
    const deferred=Promise.withResolvers();
    ui.ctx.response=deferred.promise;
    const loading=ui.load();
    assert.ok(ui.refresh.disabled && ui.submit.disabled);
    await ui.create();
    assert.equal(ui.ctx.posts,0);
    if(fail)deferred.reject(new Error('offline'));
    else deferred.resolve(response);
    await loading;
    ui.ctx.response=response;
    assert.equal(ui.refresh.disabled,false);
    assert.equal(ui.submit.disabled,fail);
  }
  await ui.create();
  assert.equal(ui.ctx.posts,1);
  assert.deepEqual(ui.ids(),['a','b','new']);
  assert.equal(ui.refresh.disabled,false);
  assert.equal(ui.submit.disabled,false);
});

test('home bookings use each local calendar and resolved zones, keep unknown times, and exclude cancellation',async()=>{
  const maps=await readFile(new URL('../public/maps.js',import.meta.url),'utf8');
  const fixed=Date.parse('2026-12-19T00:30:00Z');
  class Clock extends Date {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}}
  const context={Date:Clock,Intl,URL};
  const result=runInNewContext(maps+'\n'+presentation+`
    const {upcomingReservations, prettyDate} = YeomoaPresentation;
    const reservations=[
      {id:'la-today',bookingStatus:'confirmed',startLocal:'2026-12-18T18:00',startZone:'America/Los_Angeles'},
      {id:'tokyo-today',bookingStatus:'confirmed',startLocal:'2026-12-19T10:00',startZone:'Asia/Tokyo'},
      {id:'tokyo-past',bookingStatus:'confirmed',startLocal:'2026-12-18T23:59',startZone:'Asia/Tokyo'},
      {id:'cancelled',bookingStatus:'cancelled',startLocal:'2026-12-19T00:01',startZone:'UTC'},
      {id:'undecided',bookingStatus:'pending',startLocal:null,startZone:null}
    ];
    const ordered=upcomingReservations(reservations, YeomoaMaps.uniqueInstant).map(row=>row.id);
    const other=[{id:'unsupported',bookingStatus:'pending',startLocal:'2026-12-18T10:00',startZone:'SystemV/EST5'}];
    ({ordered,unsupported:upcomingReservations(other, YeomoaMaps.uniqueInstant).map(row=>row.id),yearOne:prettyDate('0001-01-01',true)})
  `,context);
  assert.deepEqual(Array.from(result.ordered),['tokyo-today','la-today','undecided']);
  assert.deepEqual(Array.from(result.unsupported),['unsupported']);
  assert.match(result.yearOne,/^1\. 1\. 1/);
});

test('a denied trip collection clears access through the gateway, a missing item does not', async () => {
  const gateway = await readFile(new URL('../scripts/mac-mini/gateway.conf.in',import.meta.url),'utf8');
  const [,local,proxied] = gateway.match(/sub_filter '(\/api\/)' '([^']+)'/);
  for (const prefix of [local,proxied]) {
    const stub = {addEventListener(){}};
    let lost = 0, status = 404;
    const request = runInNewContext(client.replace('void start();','').replaceAll(local,prefix)+`
      state.trip={id:'t',role:'editor'};
      state.historyEnabled=true;
      historyAccessLost=onLost;
      api
    `, {window:stub,document:{...stub,querySelector:()=>stub},location:{hash:'#trip/t/map'},
      onLost:()=>lost++,fetch:async()=>({ok:false,status,json:async()=>({error:{}})})});
    for (const path of ['other/places','t/places/p','t/itinerary/i','other/expenses','t/expenses/entry']) {
      await assert.rejects(request(prefix+'trips/'+path),{status:404});
    }
    assert.equal(lost,0);
    for (const path of ['t/places','t/itinerary']) {
      await assert.rejects(request(prefix+'trips/'+path),{status:404});
    }
    assert.equal(lost,2);
    const expenses = prefix+'trips/t/expenses';
    status = 503;
    await assert.rejects(request(expenses),{status});
    assert.equal(lost,2);
    for (status of [403,404]) {
      const previous = lost;
      await assert.rejects(request(expenses),{status});
      assert.equal(lost,previous+1,`${expenses} · ${status}`);
    }
  }
});

// Exercise the real XHR, permission refresh, queue and delete handlers without a live account.
async function attachmentRoleFixture() {
  const source=client;
  const body={};
  const cancel={focus(){ctx.document.activeElement=cancel;}};
  const submit={disabled:false,dataset:{},classList:{toggle(){}}};
  const error={}, list={contains:()=>false};
  const form={id:'file-delete-form',isConnected:true,dataset:{tripId:'t',reservationId:'r',fileId:'f',version:'1'},
    setAttribute(){},querySelectorAll:()=>[submit],
    querySelector:s=>s==='.form-error'?error:s==='[data-action=close]'?cancel:submit};
  const dialog={open:false,addEventListener(){},querySelectorAll:()=>[form],querySelector:s=>s==='.form-error'?error:null};
  const ctx={role:'viewer',deletes:0,posts:0};
  ctx.document={body,activeElement:body,addEventListener(){},
    querySelector:s=>s==='#upload-queue'?list:s==='#attachment-list'?null:dialog};
  const saved=new Map();
  const sessionStorage={
    getItem:key=>saved.get(key), setItem:(key,value)=>saved.set(key,value), removeItem:key=>saved.delete(key),
  };
  const denied={error:{code:'READ_ONLY',message:'열람자는 변경할 수 없어요.'}};
  class Upload {
    upload={};
    open(){}
    setRequestHeader(){}
    send(){ctx.posts++;this.status=403;this.responseText=JSON.stringify(denied);this.onload();}
  }
  const ui=runInNewContext(source.replace('void start();','')+`
    state.trip={id:'t',role:'editor'};
    state.user={id:'u'};
    state.reservation={id:'r',type:'stay',title:'숙소',bookingStatus:'confirmed',paymentStatus:'paid'};
    state.attachments=[];
    renderShell=()=>{};
    ({state,selectFiles:attachments.selectFiles,reset:attachments.reset,refreshTripPermissions,remove:()=>attachments.confirmFileDelete(form)})
  `,{form,sessionStorage,XMLHttpRequest:Upload,window:{addEventListener(){}},document:ctx.document,
    location:{hash:'#trip/t/bookings/r'},crypto:{randomUUID},
    fetch:async(path,{method})=>{
      if(method==='DELETE'){ctx.deletes++;return {ok:false,status:403,json:async()=>denied};}
      if(path==='/api/trips/t' && ctx.offline)throw new Error('offline');
      return {ok:true,json:async()=>path==='/api/trips/t'?{trip:{id:'t',role:ctx.role}}:{attachments:[]}};
    }});
  return {ctx,submit,cancel,dialog,list,...ui,
    queuedKeys:()=>JSON.parse(saved.get('yeomoa-upload:u:t:r')||'[]').map(entry=>entry.key)
  };
}

test('attachment upload denial pauses the queue and hides retries until editing is restored',async()=>{
  const ui=await attachmentRoleFixture();
  ui.ctx.offline=true;
  const upload=ui.selectFiles(['a.png','b.png'].map(name=>({name,type:'image/png',size:70,lastModified:1})));
  const keys=ui.queuedKeys();
  assert.equal(new Set(keys).size,2);
  await upload;
  assert.equal(ui.state.trip.role,'viewer');
  assert.equal(ui.ctx.posts,1);
  assert.doesNotMatch(ui.list.innerHTML,/retry-upload|전송 대기 중/);
  ui.ctx.offline=false;
  ui.ctx.role='editor';
  await ui.refreshTripPermissions();
  assert.deepEqual(ui.queuedKeys(),keys);
  assert.equal(ui.ctx.posts,1);
  assert.equal(ui.list.innerHTML.match(/retry-upload/g)?.length,2);
  ui.reset('other');
  assert.deepEqual(ui.queuedKeys(),keys);
  ui.reset('t');
  assert.deepEqual(ui.queuedKeys(),[]);
});

test('open file deletion locks on downgrade and on 403, including after busy cleanup',async()=>{
  const ui=await attachmentRoleFixture();
  ui.dialog.open=true;
  // Role updates can run before the browser blurs the disabled submitter.
  ui.ctx.document.activeElement=ui.submit;
  await ui.refreshTripPermissions();
  assert.equal(ui.submit.disabled,true);
  assert.equal(ui.ctx.document.activeElement,ui.cancel);
  await ui.remove();
  assert.equal(ui.ctx.deletes,0);
  ui.ctx.role='editor';
  await ui.refreshTripPermissions();
  assert.equal(ui.submit.disabled,false);
  ui.ctx.role='viewer';
  ui.ctx.document.activeElement=ui.ctx.document.body;
  await ui.remove();
  assert.equal(ui.submit.disabled,true);
  assert.equal(ui.ctx.document.activeElement,ui.cancel);
  await ui.remove();
  assert.equal(ui.ctx.deletes,1);
  ui.ctx.role='editor';
  await ui.refreshTripPermissions();
  assert.equal(ui.submit.disabled,false);
});

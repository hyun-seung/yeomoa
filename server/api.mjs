import {randomUUID} from 'node:crypto';
import {AppError, reject, object, tripInput, taskInput, version, completion} from './domain.mjs';
import {transaction} from './database.mjs';
import {credentials, hashPassword, verifyPassword, findSession, newSession, sessionCookie, sameOrigin, requireCsrf, digest, token, rateLimiter} from './security.mjs';
import {createReservationRoutes} from './reservations.mjs';

const notFound = () => reject(404, 'NOT_FOUND', '항목을 찾을 수 없거나 접근할 수 없어요.');
const conflict = () => reject(409, 'VERSION_CONFLICT', '다른 변경이 먼저 저장되었어요. 입력을 유지한 채 최신 내용을 확인해 주세요.');

function membership(db, tripId, actorId, mode = 'read') {
  const member = db.prepare('SELECT role FROM memberships WHERE tripId = ? AND userId = ?').get(tripId, actorId);
  if (!member) notFound();
  if (mode === 'write' && member.role === 'viewer') reject(403, 'READ_ONLY', '열람자는 변경할 수 없어요.');
  if (mode === 'admin' && member.role !== 'admin') reject(403, 'ADMIN_ONLY', '관리자만 초대할 수 있어요.');
  return member;
}

function accessibleTask(db, tripId, taskId, actorId, mode = 'read', includeDeleted = false) {
  membership(db, tripId, actorId, mode);
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND tripId = ?').get(taskId, tripId);
  if (!task || (!includeDeleted && task.deleted) || (task.scope === 'private' && task.creatorId !== actorId)) notFound();
  return task;
}

function checkAssignee(db, tripId, assigneeId) {
  if (assigneeId && !db.prepare('SELECT 1 FROM memberships WHERE tripId = ? AND userId = ?').get(tripId, assigneeId)) {
    reject(400, 'INVALID_ASSIGNEE', '담당자는 현재 여행 참여자여야 해요.');
  }
}

function publicTask(task) {
  const {deleted, ...visible} = task;
  return visible;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

// Replay is checked only after current permissions. Tombstones allow an authorized retry of a successful delete.
function mutation(db, request, actorId, path, body, authorize, action) {
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) reject(400, 'IDEMPOTENCY_KEY', '변경 요청의 재시도 키가 필요해요.');
  const fingerprint = digest(JSON.stringify([request.method, path, canonical(body)]));
  return transaction(db, () => {
    authorize();
    const previous = db.prepare('SELECT * FROM idempotency WHERE actorId = ? AND key = ?').get(actorId, key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) reject(409, 'IDEMPOTENCY_CONFLICT', '같은 재시도 키로 다른 내용을 저장할 수 없어요.');
      if (previous.resourceType === 'trip') membership(db, previous.resourceId, actorId, 'write');
      if (previous.resourceType === 'task') {
        const task = db.prepare('SELECT tripId FROM tasks WHERE id = ?').get(previous.resourceId);
        if (!task) notFound();
        accessibleTask(db, task.tripId, previous.resourceId, actorId, 'write', true);
      }
      if (previous.resourceType === 'reservation') {
        const reservation = db.prepare('SELECT tripId FROM reservations WHERE id=?').get(previous.resourceId);
        if (!reservation) notFound();
        membership(db,reservation.tripId,actorId,'write');
      }
      if (previous.resourceType === 'attachment') {
        const attachment = db.prepare('SELECT r.tripId,a.deleted FROM attachments a JOIN reservations r ON r.id=a.reservationId WHERE a.id=?').get(previous.resourceId);
        if (!attachment) notFound();
        membership(db,attachment.tripId,actorId,'write');
        if (attachment.deleted && request.method !== 'DELETE') reject(410,'FILE_DELETED','이 자료는 삭제되었어요. 다시 업로드해도 복구되지 않아요.');
      }
      return {status: previous.status, body: JSON.parse(previous.response), replay: true};
    }
    const result = action();
    db.prepare('INSERT INTO idempotency VALUES (?,?,?,?,?,?,?)').run(actorId, key, fingerprint, result.status, JSON.stringify(result.body), result.resourceType, result.resourceId);
    return result;
  });
}

async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) reject(415, 'JSON_REQUIRED', 'JSON 요청이 필요해요.');
  if (Number(request.headers['content-length']) > 16 * 1024) reject(413, 'BODY_TOO_LARGE', '입력이 너무 커요.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16 * 1024) reject(413, 'BODY_TOO_LARGE', '입력이 너무 커요.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { reject(400, 'INVALID_JSON', '입력 형식을 확인해 주세요.'); }
}

export function json(response, status, body, headers = {}) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers});
  response.end(JSON.stringify(body));
}

export function createApi(db) {
  const rate = rateLimiter();
  const reservations = createReservationRoutes(db,{json,readBody,membership,notFound,conflict,mutation});
  let hashing = 0;
  return async (request, response, path) => {
    try {
      const method = request.method;
      const unsafe = !['GET', 'HEAD'].includes(method);
      rate(request.socket.remoteAddress, 600, 60_000);
      if (unsafe) sameOrigin(request);
      let session = findSession(db, request);
      if (method === 'GET' && path === '/api/session') {
        let cookie;
        if (!session) {
          rate(`session:${request.socket.remoteAddress}`, 60, 60_000);
          const fresh = newSession(db);
          cookie = fresh.cookie;
          session = {csrf: fresh.csrf, userId: null};
        }
        const user = session.userId ? db.prepare('SELECT id,username,displayName FROM users WHERE id = ?').get(session.userId) : null;
        return json(response, 200, {user, csrf: session.csrf}, cookie ? {'Set-Cookie': cookie} : {});
      }
      if (unsafe) requireCsrf(request, session);
      if (method === 'POST' && ['/api/register', '/api/login'].includes(path)) {
        rate(`auth:${request.socket.remoteAddress}`, 20, 15 * 60_000);
        const registration = path === '/api/register';
        const input = credentials(await readBody(request), registration);
        if (hashing >= 4) reject(429, 'AUTH_BUSY', '로그인 요청이 많아요. 잠시 후 다시 시도해 주세요.');
        hashing++;
        let user;
        try {
          if (registration) {
            const password = await hashPassword(input.password);
            user = transaction(db, () => {
              if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(input.username)) reject(409, 'USERNAME_TAKEN', '이미 사용 중인 아이디예요. 가입을 시도했다면 로그인을 확인해 주세요.');
              const id = randomUUID();
              db.prepare('INSERT INTO users VALUES (?,?,?,?,?)').run(id, input.username, input.displayName, password.salt, password.passwordHash);
              return {id, username: input.username, displayName: input.displayName};
            });
          } else {
            const found = db.prepare('SELECT * FROM users WHERE username = ?').get(input.username);
            if (!await verifyPassword(input.password, found)) reject(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호를 확인해 주세요.');
            user = {id: found.id, username: found.username, displayName: found.displayName};
          }
        } finally { hashing--; }
        const fresh = transaction(db, () => newSession(db, user.id, session.tokenHash));
        return json(response, registration ? 201 : 200, {user, csrf: fresh.csrf}, {'Set-Cookie': fresh.cookie});
      }
      if (!session?.userId) reject(401, 'AUTH_EXPIRED', '로그인이 필요하거나 세션이 만료되었어요.');
      const actorId = session.userId;
      if (method === 'POST' && path === '/api/logout') {
        object(await readBody(request), []);
        db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(session.tokenHash);
        return json(response, 200, {loggedOut: true}, {'Set-Cookie': sessionCookie('', 0)});
      }
      if (method === 'GET' && path === '/api/trips') {
        const trips = db.prepare('SELECT t.*,m.role FROM trips t JOIN memberships m ON m.tripId=t.id WHERE m.userId=? ORDER BY t.createdAt DESC,t.id').all(actorId);
        return json(response, 200, {trips});
      }
      // Raw uploads pass authentication, same-origin and CSRF before their bounded binary reader.
      if (/^\/api\/trips\/[^/]+\/reservations(?:\/|$)/.test(path)) return await reservations(request,response,path,actorId);
      const body = unsafe ? await readBody(request) : null;
      if (path === '/api/trips' && method === 'POST') {
        const input = tripInput(body);
        const result = mutation(db, request, actorId, path, body, () => {}, () => {
          const id = randomUUID();
          db.prepare('INSERT INTO trips (id,name,destination,startDate,endDate,createdAt) VALUES (?,?,?,?,?,?)').run(id, input.name, input.destination, input.startDate, input.endDate, Date.now());
          db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(id, actorId, 'admin');
          return {status: 201, body: {trip: {...db.prepare('SELECT * FROM trips WHERE id=?').get(id), role: 'admin'}}, resourceType: 'trip', resourceId: id};
        });
        return json(response, result.status, result.body, result.replay ? {'Idempotency-Replayed': 'true'} : {});
      }
      if (path === '/api/invitations/accept' && method === 'POST') {
        object(body, ['token']);
        if (typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) notFound();
        const result = mutation(db, request, actorId, path, body, () => {
          const invitation = db.prepare('SELECT * FROM invitations WHERE tokenHash=?').get(digest(body.token));
          if (!invitation || (invitation.usedBy && invitation.usedBy !== actorId)) notFound();
          // A consumed invitation is only replayable by its acceptor while membership still exists.
          if (invitation.usedBy) membership(db, invitation.tripId, actorId);
          else {
            if (invitation.expiresAt <= Date.now()) reject(410, 'INVITE_EXPIRED', '초대가 만료되었어요. 새 링크를 요청해 주세요.');
            membership(db, invitation.tripId, invitation.creatorId, 'admin');
          }
        }, () => {
          const invitation = db.prepare('SELECT * FROM invitations WHERE tokenHash=?').get(digest(body.token));
          if (invitation.usedBy) reject(409, 'INVITE_USED', '이미 사용한 초대예요. 내 여행에서 확인해 주세요.');
          if (db.prepare('SELECT 1 FROM memberships WHERE tripId=? AND userId=?').get(invitation.tripId, actorId)) reject(409, 'ALREADY_MEMBER', '이미 참여한 여행이에요.');
          db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(invitation.tripId, actorId, invitation.role);
          db.prepare('UPDATE invitations SET usedBy=? WHERE tokenHash=? AND usedBy IS NULL').run(actorId, digest(body.token));
          return {status: 200, body: {tripId: invitation.tripId, role: invitation.role}, resourceType: 'membership', resourceId: invitation.tripId};
        });
        return json(response, result.status, result.body);
      }
      const match = /^\/api\/trips\/([a-zA-Z0-9-]+)(?:\/(tasks|members|invitations)(?:\/([a-zA-Z0-9-]+))?)?$/.exec(path);
      if (!match) notFound();
      const [, tripId, collection, taskId] = match;
      if (method === 'GET') {
        const member = membership(db, tripId, actorId);
        if (!collection) return json(response, 200, {trip: {...db.prepare('SELECT * FROM trips WHERE id=?').get(tripId), role: member.role}});
        if (collection === 'members' && !taskId) {
          const members = db.prepare('SELECT u.id,u.displayName,m.role FROM memberships m JOIN users u ON u.id=m.userId WHERE m.tripId=? ORDER BY u.displayName,u.id').all(tripId);
          return json(response, 200, {members});
        }
        if (collection === 'tasks' && taskId) return json(response, 200, {task: publicTask(accessibleTask(db, tripId, taskId, actorId))});
        if (collection === 'tasks') {
          const tasks = db.prepare("SELECT * FROM tasks WHERE tripId=? AND deleted=0 AND (scope='shared' OR creatorId=?) ORDER BY createdAt,id").all(tripId, actorId).map(publicTask);
          return json(response, 200, {tasks, completion: completion(tasks)});
        }
        notFound();
      }
      const authorize = () => taskId && collection === 'tasks'
        ? accessibleTask(db, tripId, taskId, actorId, 'write', true)
        : membership(db, tripId, actorId, collection === 'invitations' ? 'admin' : 'write');
      const result = mutation(db, request, actorId, path, body, authorize, () => {
        if (!collection && method === 'PUT') {
          const input = tripInput(body, true);
          const changed = db.prepare('UPDATE trips SET name=?,destination=?,startDate=?,endDate=?,version=version+1 WHERE id=? AND version=?').run(input.name, input.destination, input.startDate, input.endDate, tripId, input.version);
          if (!changed.changes) conflict();
          return {status: 200, body: {trip: {...db.prepare('SELECT * FROM trips WHERE id=?').get(tripId), role: membership(db, tripId, actorId).role}}, resourceType: 'trip', resourceId: tripId};
        }
        if (collection === 'tasks' && method === 'POST' && !taskId) {
          const input = taskInput(body);
          checkAssignee(db, tripId, input.assigneeId);
          const id = randomUUID();
          db.prepare('INSERT INTO tasks (id,tripId,creatorId,name,status,dueDate,assigneeId,scope,createdAt) VALUES (?,?,?,?,?,?,?,?,?)').run(id, tripId, actorId, input.name, input.status, input.dueDate, input.assigneeId, input.scope, Date.now());
          return {status: 201, body: {task: publicTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(id))}, resourceType: 'task', resourceId: id};
        }
        if (collection === 'tasks' && taskId && ['PUT', 'DELETE'].includes(method)) {
          const task = accessibleTask(db, tripId, taskId, actorId, 'write');
          if (method === 'DELETE') {
            object(body, ['version']);
            const changed = db.prepare('UPDATE tasks SET deleted=1,version=version+1 WHERE id=? AND version=? AND deleted=0').run(task.id, version(body.version));
            if (!changed.changes) conflict();
            return {status: 200, body: {deleted: true}, resourceType: 'task', resourceId: task.id};
          }
          const input = taskInput(body, true);
          checkAssignee(db, tripId, input.assigneeId);
          // Only the creator can change a shared task to private; an editor cannot hide someone else's task.
          if (input.scope !== task.scope && task.creatorId !== actorId) reject(403, 'CREATOR_ONLY', '공유 범위는 작성자만 변경할 수 있어요.');
          const changed = db.prepare('UPDATE tasks SET name=?,status=?,dueDate=?,assigneeId=?,scope=?,version=version+1 WHERE id=? AND version=? AND deleted=0').run(input.name, input.status, input.dueDate, input.assigneeId, input.scope, task.id, input.version);
          if (!changed.changes) conflict();
          return {status: 200, body: {task: publicTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(task.id))}, resourceType: 'task', resourceId: task.id};
        }
        if (collection === 'invitations' && !taskId && method === 'POST') {
          object(body, ['role']);
          if (!['editor', 'viewer'].includes(body.role)) reject(400, 'INVALID_ROLE', '편집자 또는 열람자를 선택해 주세요.');
          const raw = token();
          const expiresAt = Date.now() + 24 * 3600 * 1000;
          db.prepare('INSERT INTO invitations VALUES (?,?,?,?,?,NULL)').run(digest(raw), tripId, actorId, body.role, expiresAt);
          return {status: 201, body: {invitation: {token: raw, role: body.role, expiresAt}}, resourceType: 'invitation', resourceId: tripId};
        }
        notFound();
      });
      return json(response, result.status, result.body, result.replay ? {'Idempotency-Replayed': 'true'} : {});
    } catch (error) {
      const known = error instanceof AppError;
      // Never include request bodies, URLs, SQLite messages, credentials or tokens in logs/responses.
      if (response.destroyed) return;
      if (!request.complete) {
        response.setHeader('Connection','close');
        request.resume();
      }
      json(response, known ? error.status : 500, {error: {code: known ? error.code : 'INTERNAL', message: known ? error.message : '저장소 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.'}});
    }
  };
}

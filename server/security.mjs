import {randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {reject, object, text} from './domain.mjs';

const scrypt = promisify(scryptCallback);
const SCRYPT_OPTIONS = {N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024};
export const token = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');

export function credentials(body, registration) {
  object(body, registration ? ['username', 'password', 'displayName'] : ['username', 'password']);
  if (typeof body.username !== 'string' || !/^[a-zA-Z0-9_-]{3,40}$/.test(body.username)) reject(400, 'INVALID_USERNAME', '아이디는 영문·숫자·밑줄·하이픈 3~40자로 입력해 주세요.');
  if (typeof body.password !== 'string' || body.password.length < 10 || body.password.length > 128) reject(400, 'INVALID_PASSWORD', '비밀번호는 10~128자로 입력해 주세요.');
  return {username: body.username.toLowerCase(), password: body.password,
    ...(registration ? {displayName: text(body.displayName, '표시 이름', 30)} : {})};
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, SCRYPT_OPTIONS);
  return {salt, passwordHash: hash.toString('hex')};
}

export async function verifyPassword(password, user) {
  // Unknown accounts still do the expensive derivation and the same length comparison.
  const salt = user?.salt ?? '0'.repeat(32);
  const actual = await scrypt(password, salt, 64, SCRYPT_OPTIONS);
  const expected = Buffer.from(user?.passwordHash ?? '0'.repeat(128), 'hex');
  return timingSafeEqual(actual, expected) && Boolean(user);
}

export function sessionCookie(value, seconds) {
  return `yeomoa_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
}

export function findSession(db, request) {
  const cookie = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('yeomoa_session='))?.slice(15);
  if (!cookie || !/^[A-Za-z0-9_-]{43}$/.test(cookie)) return null;
  return db.prepare('SELECT * FROM sessions WHERE tokenHash = ? AND expiresAt > ?').get(digest(cookie), Date.now()) ?? null;
}

export function newSession(db, userId = null, oldHash = null) {
  const raw = token();
  const csrf = token();
  const seconds = userId ? 7 * 24 * 3600 : 3600;
  if (oldHash) db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(oldHash);
  db.prepare('DELETE FROM sessions WHERE expiresAt <= ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(digest(raw), userId, csrf, Date.now() + seconds * 1000);
  return {csrf, cookie: sessionCookie(raw, seconds)};
}

export function sameOrigin(request) {
  const expected = `http://${request.headers.host}`;
  if (request.headers.origin !== expected || !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(expected)) {
    reject(403, 'ORIGIN', '같은 로컬 주소에서 다시 요청해 주세요.');
  }
  if (request.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(request.headers['sec-fetch-site'])) reject(403, 'ORIGIN', '다른 출처의 요청은 허용하지 않아요.');
}

export function requireCsrf(request, session) {
  if (!session) reject(401, 'AUTH_EXPIRED', '세션이 만료되었어요. 다시 로그인해 주세요.');
  const supplied = request.headers['x-csrf-token'];
  if (typeof supplied !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(session.csrf))) {
    reject(403, 'CSRF', '보안 확인에 실패했어요. 페이지를 새로고침해 주세요.');
  }
}

export function rateLimiter() {
  const counters = new Map();
  return (key, limit, windowMs) => {
    const now = Date.now();
    for (const [id, value] of counters) if (value.until <= now) counters.delete(id);
    const entry = counters.get(key) ?? {count: 0, until: now + windowMs};
    entry.count++;
    counters.set(key, entry);
    if (entry.count > limit) reject(429, 'RATE_LIMIT', '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.');
  };
}

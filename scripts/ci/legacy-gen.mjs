import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from '../../server/index.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';

if (!process.argv[2]) throw new Error('Temporary fixture directory required');
const output = pathToFileURL(process.argv[2] + '/');
const root = new URL('./', output),
  legacy = new URL('legacy/', root);
mkdirSync(legacy, { mode: 0o700, recursive: true });
const app = createApp({ dbPath: fileURLToPath(new URL('source.sqlite', legacy)) });
app.server.listen(0, '127.0.0.1');
await once(app.server, 'listening');
const origin = 'http://127.0.0.1:' + app.server.address().port,
  requests = [],
  vectors = [];
function client() {
  let cookie = '',
    csrf = '';
  return {
    id: null,
    async call(path, body, method = 'POST', record = false) {
      const key = randomUUID();
      const response = await fetch(origin + path, {
        method,
        headers: {
          Cookie: cookie,
          Origin: origin,
          'X-CSRF-Token': csrf,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const data = await response.json();
      csrf = data.csrf || csrf;
      if (record) requests.push({ actorId: this.id, method, path, body, key, status: response.status });
      if (response.status >= 400) throw new Error('Synthetic fixture request failed ' + response.status);
      return data;
    },
  };
}
const accounts = [];
for (let i = 0; i < 4; i++) {
  const c = client(),
    username = 'ivlegacy' + i,
    password = randomBytes(24).toString('base64url');
  await c.call('/api/session', null, 'GET');
  const data = await c.call('/api/register', { username, password, displayName: '가상 이관 ' + i });
  c.id = data.user.id;
  const user = app.db.prepare('SELECT * FROM users WHERE id=?').get(c.id);
  vectors.push({
    id: c.id,
    username,
    password,
    credential:
      '$f0801$' +
      Buffer.from(user.salt).toString('base64') +
      '$' +
      Buffer.from(user.passwordHash, 'hex').toString('base64'),
  });
  accounts.push(c);
}
const a = accounts[0],
  trip = (await a.call('/api/trips', { name: '가상 이관 여행', destination: '가상 도시' }, 'POST', true))
    .trip;
for (let i = 1; i < 3; i++) {
  const invitation = (
    await a.call(`/api/trips/${trip.id}/invitations`, { role: i === 1 ? 'editor' : 'viewer' })
  ).invitation;
  await accounts[i].call('/api/invitations/accept', { token: invitation.token });
}
// Include a still-pending old receipt in the replay vectors.
await a.call(`/api/trips/${trip.id}/invitations`, { role: 'viewer' }, 'POST', true);
await a.call(`/api/trips/${trip.id}/tasks`, { name: '가상 준비', scope: 'shared' }, 'POST', true);
const reservation = (
  await a.call(
    `/api/trips/${trip.id}/reservations`,
    { title: '가상 예약', type: 'stay', amount: '1.00', currency: 'KRW' },
    'POST',
    true,
  )
).reservation;
const original = readFileSync(new URL('fixtures/pixel.png', root));
app.db
  .prepare('INSERT INTO attachments(id,reservationId,name,mime,size,bytes,createdAt) VALUES(?,?,?,?,?,?,?)')
  .run(randomUUID(), reservation.id, 'pixel.png', 'image/png', original.length, original, Date.now());
writeFileSync(new URL('vectors.json', legacy), JSON.stringify(vectors), { mode: 0o600 });
writeFileSync(new URL('requests.json', legacy), JSON.stringify(requests), { mode: 0o600 });
await app.close();
console.log(
  'Fresh synthetic SQLite fixture: four accounts, pending old receipt, memberships, preparation and reservation.',
);

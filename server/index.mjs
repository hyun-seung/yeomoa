import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {openDatabase} from './database.mjs';
import {createApi, json} from './api.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const staticFiles = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['public/index.html', 'text/html; charset=utf-8']],
  ['/presentation.js', ['public/presentation.js', 'text/javascript; charset=utf-8']],
  ['/reminders.js', ['public/reminders.js', 'text/javascript; charset=utf-8']],
  ['/preparation.js', ['public/preparation.js', 'text/javascript; charset=utf-8']],
  ['/pending.js', ['public/pending.js', 'text/javascript; charset=utf-8']],
  ['/itinerary.js', ['public/itinerary.js', 'text/javascript; charset=utf-8']],
  ['/home.js', ['public/home.js', 'text/javascript; charset=utf-8']],
  ['/travel.js', ['public/travel.js', 'text/javascript; charset=utf-8']],
  ['/dialogs.js', ['public/dialogs.js', 'text/javascript; charset=utf-8']],
  ['/history.js', ['public/history.js', 'text/javascript; charset=utf-8']],
  ['/invitations.js', ['public/invitations.js', 'text/javascript; charset=utf-8']],
  ['/members.js', ['public/members.js', 'text/javascript; charset=utf-8']],
  ['/attachments.js', ['public/attachments.js', 'text/javascript; charset=utf-8']],
  ['/reservations.js', ['public/reservations.js', 'text/javascript; charset=utf-8']],
  ['/places.js', ['public/places.js', 'text/javascript; charset=utf-8']],
  ['/auth.js', ['public/auth.js', 'text/javascript; charset=utf-8']],
  ['/place-view.js', ['public/place-view.js', 'text/javascript; charset=utf-8']],
  ['/trip-view.js', ['public/trip-view.js', 'text/javascript; charset=utf-8']],
  ['/trip-forms.js', ['public/trip-forms.js', 'text/javascript; charset=utf-8']],
  ['/conflicts.js', ['public/conflicts.js', 'text/javascript; charset=utf-8']],
  ['/permissions.js', ['public/permissions.js', 'text/javascript; charset=utf-8']],
  ['/app-shell.js', ['public/app-shell.js', 'text/javascript; charset=utf-8']],
  ['/trip-screens.js', ['public/trip-screens.js', 'text/javascript; charset=utf-8']],
  ['/trip-list.js', ['public/trip-list.js', 'text/javascript; charset=utf-8']],
  ['/account.js', ['public/account.js', 'text/javascript; charset=utf-8']],
  ['/navigation.js', ['public/navigation.js', 'text/javascript; charset=utf-8']],
  ['/session.js', ['public/session.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/offline.html', ['public/offline.html', 'text/html; charset=utf-8']],
  ['/offline.js', ['public/offline.js', 'text/javascript; charset=utf-8']],
  ['/sw.js', ['public/sw.js', 'text/javascript; charset=utf-8']],
  ['/tokyo.webp', ['public/tokyo.webp', 'image/webp']],
  ['/sky.webp', ['public/sky.webp', 'image/webp']],
  ['/places.webp', ['public/places.webp', 'image/webp']],
  ['/app.css', ['public/app.css', 'text/css; charset=utf-8']],
  ['/collaboration.css', ['public/collaboration.css', 'text/css; charset=utf-8']],
  ['/planning.css', ['public/planning.css', 'text/css; charset=utf-8']],
  ['/travel.css', ['public/travel.css', 'text/css; charset=utf-8']],
  ['/assets/brand/yeomoa-icon.png', ['assets/brand/yeomoa-icon.png', 'image/png']],
]);

export function createApp({dbPath = resolve(root, '.local/yeomoa.sqlite')} = {}) {
  const db = openDatabase(dbPath);
  const api = createApi(db);
  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(request.headers.host ?? '')) return json(response, 403, {error: {code: 'HOST', message: '로컬 주소로 접속해 주세요.'}});
    const path = request.url?.split('?')[0];
    if (path?.startsWith('/api/')) return api(request, response, path);
    const file = staticFiles.get(path);
    if (!file || !['GET', 'HEAD'].includes(request.method)) return json(response, 404, {error: {code: 'NOT_FOUND', message: '페이지를 찾을 수 없어요.'}});
    try {
      const data = await readFile(resolve(root, file[0]));
      response.writeHead(200, {'Content-Type': file[1], 'Cache-Control': 'no-store'});
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch { json(response, 500, {error: {code: 'STATIC_ERROR', message: '화면을 불러오지 못했어요.'}}); }
  });
  server.requestTimeout = 70_000;
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 40;
  return {server, db, close: () => new Promise((resolveClose, rejectClose) => {
    server.close(error => {
      if (error) return rejectClose(error);
      db.close();
      resolveClose();
    });
    server.closeIdleConnections();
  })};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = process.env.PORT === undefined ? 4174 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535');
  const app = createApp({dbPath: process.env.YEOMOA_DB ? resolve(process.env.YEOMOA_DB) : undefined});
  app.server.listen(port, '127.0.0.1', () => console.log(`Yeomoa local development: http://127.0.0.1:${port}`));
  const shutdown = () => app.close().then(() => process.exit(0), () => process.exit(1));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

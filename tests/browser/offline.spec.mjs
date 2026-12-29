import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pass, unlock, select, save, rawVault } from './offline-helpers.mjs';

test.use({serviceWorkers:'allow'});
test.setTimeout(90000);
async function seed(context, baseURL, info) {
  const api = context.request;
  const session = await (await api.get('/api/session')).json();
  const register = await api.post('/api/register',{headers:{Origin:baseURL,'X-CSRF-Token':session.csrf},data:{username:'of-' + randomUUID(),password:randomUUID(),displayName:'합성 동행'}});
  expect(register.ok()).toBeTruthy();
  const auth = await register.json();
  const headers = {Origin:baseURL,'X-CSRF-Token':auth.csrf};
  const post = async (url,data,extra={}) => {
    const response = await api.post(url,{headers:{...headers,'Idempotency-Key':randomUUID(),...extra},data});
    expect(response.ok(),await response.text()).toBeTruthy(); return response.json();
  };
  const trip = (await post('/api/trips',{name:'부산 오프라인 여행',destination:'부산',startDate:'2030-10-05',endDate:'2030-10-06'})).trip;
  const second = (await post('/api/trips',{name:'제주 다음 여행',destination:'제주',startDate:null,endDate:null})).trip;
  const base = '/api/trips/' + trip.id;
  await post(base + '/tasks',{name:'충전기 챙기기',status:'done',scope:'private',dueDate:'2030-10-04',assigneeId:null});
  const reservation = (await post(base + '/reservations',{title:'바닷가 숙소',type:'stay',bookingStatus:'confirmed',paymentStatus:'unpaid',startLocal:'2030-10-05T15:00',startZone:'Asia/Seoul',endLocal:'2030-10-06T11:00',endZone:'Asia/Seoul',amount:'9007199254740993.000000000000001',currency:'KRW'})).reservation;
  const place = (await post(base + '/places',{name:'직접 적은 바닷길',category:'sight',address:'부산 합성 주소',googlePlaceId:'synthetic_google_id_excluded'})).place;
  const itinerary = await (await api.get(base + '/itinerary')).json();
  await post(base + '/itinerary',{version:itinerary.version,title:'바닷길 산책',day:'2030-10-05',placeId:place.id,localTime:'17:00',zone:'Asia/Seoul',durationMinutes:30});
  const fixtureDir = info.outputPath('synthetic');
  const generated = spawnSync(process.execPath,['scripts/ci/fixture-gen.mjs',fixtureDir]);
  expect(generated.status,generated.stderr.toString()).toBe(0);
  const files = [];
  for (const [filename,mime] of [['pixel.png','image/png'],['sample.pdf','application/pdf'],['unselected.png','image/png']]) {
    const source = filename === 'unselected.png' ? 'pixel.png' : filename === 'sample.pdf' ? '예약 확인.pdf' : filename;
    const data = await readFile(path.join(fixtureDir,'fixtures',source));
    const file = (await post(base + '/reservations/' + reservation.id + '/attachments',data,{'Content-Type':mime,'X-File-Name':encodeURIComponent(filename)})).attachment;
    files.push({...file,data});
  }
  return {trip,second,reservation,files,headers};
}
async function screenshot(page,info,name) {
  const folder = process.env.YEOMOA_FRONTEND_EVIDENCE;
  if (folder) {
    await mkdir(folder,{recursive:true,mode:0o700});
    await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});
    await page.screenshot({path:path.join(folder,info.project.name + '-' + name + '.png'),fullPage:true});
  }
}

test('기기 저장, 실패 시 사본 보존, 실제 오프라인 닫기·재열기와 선택 파일, 삭제·로그아웃',async ({context,page,baseURL},info) => {
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const data = await seed(context,baseURL,info);
  await page.goto('/#trip/' + data.trip.id + '/home');
  await expect(page.locator('#save-offline-trip')).toBeVisible();
  const initialViewport=page.viewportSize();await page.setViewportSize({width:320,height:844});
  expect(await page.locator('.app-header .logo span').evaluate(node=>node.getBoundingClientRect().height)).toBeLessThan(40);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await screenshot(page,info,'trip-320');await page.setViewportSize(initialViewport);
  await page.locator('#save-offline-trip').click();
  await expect(page.locator('script[src*="maps"]')).toHaveCount(0);
  await expect(page.locator('#offline-status')).toContainText('오프라인 화면 준비 완료');
  await unlock(page);
  await expect(page.getByRole('combobox',{name:'저장할 여행',exact:true})).toBeVisible();
  await select(page,data.trip.id,data.files.slice(0,2));await save(page);
  const first = await rawVault(page);
  expect(Object.keys(first.envelope).sort()).toEqual(['ciphertext','iv','salt','version']);
  const raw = JSON.stringify(first);
  for (const value of ['부산','충전기',data.trip.id,data.reservation.id,'pixel.png',pass,'합성 동행','synthetic_google']) expect(raw).not.toContain(value);
  await select(page,data.second.id);await save(page);
  expect((await rawVault(page)).envelope.salt).not.toBe(first.envelope.salt);
  await select(page,data.trip.id,[data.files[0]]);
  await page.route('**/attachments/*/content',route=>route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}}),{times:1});
  const beforeFailure = await rawVault(page);
  await page.getByRole('button',{name:'선택 내용으로 이 기기에 저장'}).click();
  await expect(page.locator('[data-file-status]').first()).toContainText('실패');
  expect(await rawVault(page)).toEqual(beforeFailure);
  await expect(page.locator('.offline-copy')).toHaveCount(2);
  await screenshot(page,info,'save-failure');
  // A successful online root refresh must remain the real authenticated application.
  await page.goto('/#trip/' + data.trip.id + '/home');await page.reload();
  await expect(page.locator('#save-offline-trip')).toBeVisible();
  await expect(page.locator('#offline-reader')).toHaveCount(0);
  await context.setOffline(true);await page.close();
  const cold = await context.newPage();cold.on('pageerror',error=>errors.push(error.message));
  await cold.goto('/#trip/' + data.trip.id + '/bookings');
  await unlock(cold,'wrong-offline-passphrase');
  await expect(cold.locator('#offline-status')).toContainText('비밀번호가 맞지');
  await unlock(cold);
  await expect(cold.locator('#offline-detail')).toContainText('충전기 챙기기');
  for (const value of ['예약 확정','미결제','2030-10-05T15:00','Asia/Seoul','9007199254740993.000000000000001','직접 적은 바닷길','바닷길 산책']) await expect(cold.locator('#offline-detail')).toContainText(value);
  await expect(cold.locator('#offline-detail')).not.toContainText('unselected.png');
  await expect(cold.locator('.offline-image')).toBeVisible();
  expect(await cold.locator('.offline-image').evaluate(img=>img.naturalWidth)).toBe(1);
  for (const file of data.files.slice(0,2)) {
    const pending = cold.waitForEvent('download');
    await cold.locator('#offline-detail li').filter({has:cold.getByText(file.name,{exact:true})}).getByRole('link',{name:'내려받기'}).click();
    const download=await pending;
    expect(await readFile(await download.path())).toEqual(file.data);
  }
  const cached = await cold.evaluate(async()=>Promise.all((await caches.keys()).map(async name=>({name,urls:(await (await caches.open(name)).keys()).map(request=>new URL(request.url).pathname)}))));
  expect(cached.flatMap(row=>row.urls).sort()).toEqual(['/app.css','/offline.html','/offline.js']);
  await screenshot(cold,info,'cold-offline');
  expect(await cold.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  cold.once('dialog',dialog=>dialog.accept());
  await cold.locator(`[data-offline="delete"][data-id="${data.second.id}"]`).click();
  await expect(cold.locator('.offline-copy')).toHaveCount(1);
  await cold.reload();await unlock(cold);await expect(cold.locator('.offline-copy')).toHaveCount(1);
  await context.setOffline(false);await cold.goto('/');
  await cold.locator('[data-action="account"]').click();
  await cold.locator('[data-action="logout"]').click();
  await expect(cold.getByRole('heading',{name:'로그인',exact:true})).toBeVisible();
  expect((await rawVault(cold)).envelope).toBeUndefined();
  expect(errors).toEqual([]);
});

async function checkAccessRefresh(page, tripId) {
  await page.goto('/#trip/' + tripId + '/prep');
  await expect(page.locator('#content')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#content')).toContainText('충전기 챙기기');
  const saved = await rawVault(page);
  expect(saved.envelope).toBeDefined();
  const url = '**/api/trips/' + tripId;
  const denied = {status: 404, json: {error: {code: 'NOT_FOUND'}}};
  for (const suffix of ['', '/members']) {
    const blocked = Promise.withResolvers();
    await page.route(url + suffix, route => blocked.resolve(route), {times: 1});
    const earlier = page.evaluate(path => path ? loadResource('members') : refreshTripPermissions(), suffix);
    const route = await blocked.promise;
    try {
      await page.evaluate(() => refreshTripPermissions());
    } finally {
      await route.fulfill(denied);
      await earlier;
    }
    expect(await rawVault(page)).toEqual(saved);
    await expect(page.locator('#content')).toContainText('충전기 챙기기');
    if (suffix) {
      const retry = '[data-action="retry-resource"][data-resource="members"]';
      const loaded = page.waitForResponse(response => response.url().endsWith('/api/trips/' + tripId + suffix) && response.ok());
      await page.locator('#content').locator(retry).click();
      await loaded;
      await expect(page.locator(retry)).toHaveCount(0);
      await expect(page.locator('#content')).not.toContainText('동행 불러오는 중이에요.');
      expect(await rawVault(page)).toEqual(saved);
    }
  }

  await page.route(url, route => route.fulfill(denied), {times: 1});
  await page.evaluate(() => refreshTripPermissions());
  await expect(page.locator('#content')).toContainText('이 여행을 열 수 없어요');
  await expect.poll(() => rawVault(page)).toEqual({generation: saved.generation + 1});
}

test('새 계정·알려진 접근 상실·다른 탭의 삭제가 저장본과 늦은 저장을 차단',async ({context,page,baseURL},info) => {
  const data=await seed(context,baseURL,info);
  await page.goto('/offline.html');
  await expect(page.locator('#offline-status')).toContainText('오프라인 화면 준비 완료');
  await unlock(page);await select(page,data.trip.id,[data.files[0]]);await save(page);
  await select(page,data.trip.id,[data.files[0]]);
  let release,started;
  const waiting = new Promise(resolve=>{started=resolve;});
  await page.route('**/attachments/*/content',async route=>{started();await new Promise(resolve=>{release=resolve;});await route.fulfill({status:403,json:{error:{code:'FORBIDDEN'}}});},{times:1});
  await page.getByRole('button',{name:'선택 내용으로 이 기기에 저장'}).click();await waiting;
  const other=await context.newPage();await other.goto('/offline.html');
  other.once('dialog',dialog=>dialog.accept());await other.locator('[data-offline="erase"]').click();
  await expect(page.locator('#offline-unlock')).toBeVisible();
  await expect.poll(async()=>!!(await rawVault(other)).envelope).toBe(false);
  await unlock(page);await select(page,data.trip.id);await save(page);
  const replacement=await rawVault(page);
  const late=page.waitForResponse('**/attachments/*/content');release();await late;
  expect(await rawVault(page)).toEqual(replacement);
  await page.route('**/api/trips/' + data.trip.id,route=>route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}}),{times:1});
  await page.locator('[data-offline="open"]').click();
  await expect(page.locator('#offline-status')).toContainText('접근할 수 없는 여행');
  expect((await rawVault(page)).envelope).toBeUndefined();
  await unlock(page);await select(page,data.trip.id);await save(page);
  await checkAccessRefresh(other, data.trip.id);
  await expect(page.locator('#offline-unlock')).toBeVisible();
  await unlock(page);await select(page,data.trip.id);await save(page);
  // A different authenticated identity is detected before a saved name is shown.
  await context.request.post('/api/logout',{headers:data.headers,data:{}});
  const session=await(await context.request.get('/api/session')).json();
  const registered=await context.request.post('/api/register',{headers:{Origin:baseURL,'X-CSRF-Token':session.csrf},data:{username:'sw-'+randomUUID(),password:randomUUID(),displayName:'다른 합성 계정'}});
  expect(registered.ok()).toBeTruthy();
  await page.reload();await unlock(page);
  await expect(page.locator('#offline-status')).toContainText('계정이 달라');
  await expect(page.locator('.offline-copy')).toHaveCount(0);
  expect((await rawVault(page)).envelope).toBeUndefined();
});

test('기기 저장 공간을 사용할 수 없어도 온라인 앱과 로그아웃을 계속 사용',async ({context,page,baseURL},info) => {
  await seed(context,baseURL,info);
  await page.addInitScript(() => {Object.defineProperty(window,'indexedDB',{value:{open(){throw new DOMException('Synthetic denied','SecurityError');}},configurable:true});});
  await page.goto('/');
  await expect(page.locator('#content')).toContainText('부산 오프라인 여행');
  await page.locator('[data-action="account"]').click();await page.locator('[data-action="logout"]').click();
  await expect(page.getByRole('heading',{name:'로그인',exact:true})).toBeVisible();
  await expect(page.locator('#toast')).toContainText('브라우저 사이트 데이터');
});

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { exerciseToday } from '../browser/today-helpers.mjs';

const prefix = '/yeomoa/api';
test.use({ timezoneId: 'Asia/Tokyo' });

async function register(context, baseURL) {
  const api = context.request;
  const session = await api.get(prefix + '/session');
  expect(session.status()).toBe(200);
  let { csrf } = await session.json();
  async function post(path, data, method='POST') {
    const response = await api.fetch(path, {method,
      data, headers: { Origin: baseURL, 'X-CSRF-Token': csrf, 'Idempotency-Key': randomUUID() }
    });
    expect(response.ok(), path + ' returned ' + response.status()).toBe(true);
    return response.json();
  }
  ({ csrf } = await post(prefix + '/register', {
    username: 'qa-' + randomUUID(), password: randomUUID(), displayName: '여행자'
  }));
  const cookie = (await context.cookies()).find(c => c.name === 'yeomoa_session');
  expect(cookie?.path).toBe(prefix + '/');
  expect(cookie.secure && cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe('Strict');
  return post;
}

test('게이트웨이의 요약 모듈과 API 경로', async ({ request }) => {
  const home = await request.get('/home.js');
  const head = await request.head('/home.js');
  for (const response of [home, head]) {
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/javascript/);
  }
  expect((await head.body()).length).toBe(0);
  const source = await readFile(new URL('../../public/home.js', import.meta.url));
  expect((await home.body()).equals(source)).toBe(true);
  for (const file of ['travel.css','travel.js','expense-export.js',
    'atlas-regions.js','atlas-map.js','expense-split.js','expense-view.js']) {
    const response = await request.get('/'+file);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(await readFile(new URL('../../public/'+file, import.meta.url),'utf8'));
  }
  const dialogs = await request.get('/dialogs.js');
  const session = await request.get('/session.js');
  expect(session.status()).toBe(200);
  expect(await session.text()).toBe((await readFile(new URL('../../public/session.js', import.meta.url), 'utf8')).replaceAll('/api/', '/yeomoa/api/'));
  for (const file of ['auth.js', 'navigation.js', 'account.js', 'trip-list.js', 'trip-screens.js', 'app-shell.js', 'place-view.js', 'trip-view.js', 'trip-forms.js', 'conflicts.js', 'permissions.js']) {
    const response = await request.get('/' + file);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe((await readFile(new URL('../../public/' + file, import.meta.url), 'utf8')).replaceAll('/api/', '/yeomoa/api/'));
  }
  expect(dialogs.status()).toBe(200);
  expect(await dialogs.text()).toBe(await readFile(new URL('../../public/dialogs.js', import.meta.url), 'utf8'));
  expect((await request.get('/api/session')).status()).toBe(404);
  for (const file of ['app', 'pending', 'preparation', 'itinerary', 'members', 'invitations', 'history', 'reservations', 'attachments']) {
    const script = await request.get('/' + file + '.js');
    expect(script.status()).toBe(200);
    expect(await script.text()).toContain(prefix + '/');
  }
});

test('동행에서 만든 초대를 변경 이력에서 돌아온 뒤 취소한다', async ({ page, context, baseURL }) => {
  const post = await register(context, baseURL);
  const { trip } = await post(prefix + '/trips', {
    name: '동행 초대', destination: '강릉', startDate: null, endDate: null
  });
  await page.goto('/#trip/' + trip.id + '/home');
  await page.locator('[data-action=people]:visible').first().click();
  const dialog = page.locator('dialog[open]');
  const status = dialog.locator('.invitation-status');
  const share = dialog.locator('#invite-result input');
  await expect(dialog.locator('.member-role-status')).toContainText('현재 권한');
  await expect(status).toContainText('최신 목록');
  await dialog.locator('#invite-form [type=submit]').click();
  await expect(share).toBeVisible();
  await dialog.locator('[data-action=open-history]').click();
  await dialog.locator('[data-action=back-people]').click();
  await expect(share).toBeVisible();
  await dialog.locator('[data-action=revoke-invitation]').click();
  await dialog.locator('[data-action=confirm-revoke-invitation]').click();
  await expect(status).toContainText('초대를 취소했어요');
  await expect(share).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('인증 후 오늘 일정과 다음 목적지, 예약 이동 및 조회 재시도', async ({ context, baseURL }, info) => {
  const post = await register(context, baseURL);
  await exerciseToday(context, post, info, prefix);
});

test('준비 템플릿을 적용하고 새로고침 후 확인', async ({ page, context, baseURL }) => {
  const post = await register(context, baseURL);
  const { trip } = await post(prefix + '/trips', {
    name: '봄 여행', destination: '강릉', startDate: null, endDate: null
  });
  await page.goto('/#trip/' + trip.id + '/prep');
  const templates = page.locator('[data-action=task-templates]').first();
  await templates.click();
  const form = page.locator('#template-form');
  await form.getByText('전체 해제', { exact: true }).click();
  await form.locator('[value="충전기 챙기기"]').check();
  await form.locator('[type=submit]').click();
  const tasks = page.locator('li.task');
  await expect(tasks).toHaveCount(1);
  await page.reload();
  await expect(tasks).toHaveText([/충전기 챙기기/]);
  await templates.click();
  await page.locator('dialog[open] [data-library]').click();
  await expect(page.locator('dialog[open] .library-empty')).toBeVisible();
});

test('예약 PDF 업로드와 미리보기 범위 요청, 원본 다운로드', async ({ page, context, baseURL }) => {
  const post = await register(context, baseURL);
  const { trip } = await post(prefix + '/trips', {
    name: '예약 확인', destination: '부산', startDate: null, endDate: null
  });
  const { reservation } = await post(prefix + '/trips/' + trip.id + '/reservations', {
    title: '테스트 숙소', type: 'stay', bookingStatus: 'confirmed', paymentStatus: 'unpaid'
  });
  await page.setContent('<p>Synthetic reservation</p>');
  const pdf = await page.pdf();
  await page.goto('/#trip/' + trip.id + '/bookings/' + reservation.id);
  await page.locator('#file-picker').setInputFiles({
    name: '예약 확인.pdf', mimeType: 'application/pdf', buffer: pdf
  });
  const link = page.locator('.attachment-list a[download]');
  await expect(link).toHaveAttribute('href', /^\/yeomoa\/api\/.+\/content\?download=1$/);
  const content = new URL(await link.getAttribute('href'), baseURL).pathname;
  const range = await context.request.get(content, { headers: { Range: 'bytes=0-63' } });
  expect(range.status()).toBe(206);
  expect(range.headers()['content-range']).toBe('bytes 0-63/' + pdf.length);
  expect((await range.body()).equals(pdf.subarray(0, 64))).toBe(true);
  const download = page.waitForEvent('download');
  await link.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('예약 확인.pdf');
  expect((await readFile(await file.path())).equals(pdf)).toBe(true);
});

for (const { resource, tab, action, field, label, list } of [
  { resource: 'places', tab: 'map', action: 'place', field: 'name', label: '서울역', list: 'places' },
  { resource: 'itinerary', tab: 'schedule', action: 'plan', field: 'title', label: '기차 타기', list: 'entries' }
]) {
  test(resource + ' 저장 응답 유실 후 새로고침과 중복 없는 재확인', async ({ page, context, baseURL }) => {
    const post = await register(context, baseURL);
    const { trip } = await post(prefix + '/trips', {
      name: '기차 여행', destination: '서울', startDate: '2030-03-25', endDate: '2030-03-26'
    });
    const path = prefix + '/trips/' + trip.id + '/' + resource;
    const keys = [];
    await page.route(path, async route => {
      const req = route.request();
      if (req.method() !== 'POST') return route.continue();
      keys.push(await req.headerValue('idempotency-key'));
      if (keys.length > 1) return route.continue();
      // Complete the real write. Lose only the browser's copy of its response.
      const saved = await route.fetch();
      expect(saved.ok()).toBe(true);
      await route.abort();
    });
    await page.goto('/#trip/' + trip.id + '/' + tab);
    await page.locator('[data-action=add-' + action + ']').first().click();
    const form = page.locator('dialog[open] form');
    const submit = form.locator('button.primary[type=submit]');
    await form.locator('[name=' + field + ']').fill(label);
    await submit.click();
    await expect(form).toHaveAttribute('data-pending', 'true');
    await expect(submit).toBeFocused();
    await page.reload();
    const resume = page.locator('[data-action=resume-' + action + ']');
    await resume.click();
    await expect(submit).toHaveText('같은 요청 다시 확인');
    await submit.click();
    await expect(form).toHaveCount(0);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1] === keys[0]).toBe(true);
    await page.reload();
    await expect(page.locator('[data-action=add-' + action + ']').first()).toBeVisible();
    await expect(resume).toHaveCount(0);
    const data = await (await context.request.get(path)).json();
    expect(data[list].map(row => row[field])).toEqual([label]);

    // Simulate a lost edit response and a downgrade before the retry.
    // The permission refresh also fails, so the 403 must stand on its own.
    await page.locator('[data-action=edit-' + action + ']').first().click();
    const draft = label + ' 변경';
    await form.locator('[name=' + field + ']').fill(draft);
    const methods = [];
    await page.route(prefix + '/trips/' + trip.id, route => route.abort());
    await page.route(path + '/' + data[list][0].id, route => {
      methods.push(route.request().method());
      if (methods.length === 1) return route.abort();
      return route.fulfill({status:403,json:{error:{code:'READ_ONLY',message:'열람자 권한'}}});
    });
    await submit.press('Enter');
    await expect(form).toHaveAttribute('data-pending','true');
    await expect(submit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(form.locator('.form-error')).toContainText('열람자 권한');
    await expect(form.locator('[name=' + field + ']')).toHaveValue(draft);
    await expect(submit).toBeDisabled();
    await expect(form.locator('[data-action=delete-' + action + ']')).toBeDisabled();
    await expect(form.locator('[name=operation]')).toBeDisabled();
    await expect(form.locator('[data-action=close]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(form).toHaveCount(0);
    expect(methods).toEqual(['PUT','PUT']);
  });
}

test('여행·준비 충돌 비교 후 입력과 초점을 유지하고, 응답이 끊기면 같은 저장을 재시도한다', async ({page, context, baseURL}) => {
  const post = await register(context, baseURL);
  const dates = {startDate:null, endDate:null};
  const {trip} = await post(prefix + '/trips', {name:'기존 여행', destination:'부산', ...dates});
  const tripPath = prefix + '/trips/' + trip.id;
  const details = {status:'todo', scope:'shared', dueDate:null, assigneeId:null};
  const {task} = await post(tripPath + '/tasks', {name:'기존 할 일', ...details});
  const taskPath = tripPath + '/tasks/' + task.id;

  async function compare(form, path, remote, draft) {
    const input = form.locator('[name=name]');
    const submit = form.locator('button.primary[type=submit]');
    await input.fill(draft);
    await post(path, remote, 'PUT');
    await submit.click();
    await expect(form.locator('[data-action=latest]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(form.locator('.conflict-box')).toContainText(remote.name);
    await expect(input).toHaveValue(draft);
    await expect(form).toHaveAttribute('data-version', String(remote.version));
    await expect(form.locator('[data-action=adopt-version]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(draft);
    await expect(form).toHaveAttribute('data-version', String(remote.version + 1));
    return submit;
  }

  await page.goto('/#trip/' + trip.id + '/home');
  await page.locator('[data-action=edit-trip]:visible').first().click();
  const tripSave = await compare(page.locator('#trip-form'), tripPath, {
    name:'다른 편집자의 여행', destination:'부산', version:trip.version, ...dates,
  }, '내 여행 이름');
  await tripSave.click();
  await expect(page.locator('.trip-name h1')).toHaveText('내 여행 이름');

  await page.goto('/#trip/' + trip.id + '/prep');
  await page.locator('li.task [data-action=edit-task]').click();
  const form = page.locator('#task-form');
  const taskSave = await compare(form, taskPath, {
    name:'다른 편집자의 준비', version:task.version, ...details,
  }, '나의 준비');
  const attempts = [];
  await page.route(taskPath, async route => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.continue();
    attempts.push({key:request.headers()['idempotency-key'], body:request.postData()});
    if (attempts.length > 1) return route.continue();
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort();
  });
  await taskSave.click();
  await expect(form.locator('.form-error')).toContainText('같은 입력');
  await taskSave.click();
  await expect(page.locator('li.task')).toHaveText([/나의 준비/]);
  expect(attempts).toHaveLength(2);
  expect(attempts[0].key).toBeTruthy();
  expect(attempts[1]).toEqual(attempts[0]);
  const saved = await context.request.get(taskPath);
  expect((await saved.json()).task.version).toBe(task.version + 2);

  // After a failed DELETE, another Enter must not submit a PUT.
  await page.locator('li.task [data-action=edit-task]').click();
  await form.locator('[name=name]').fill('미저장 입력');
  await form.locator('[data-action=delete-task]').press('Enter');
  const methods = [];
  await page.route(taskPath, route => {
    methods.push(route.request().method());
    return route.abort();
  });
  await form.locator('[name=operation]').press('Enter');
  await expect(form.locator('[data-action=cancel-delete]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(form.locator('.delete-confirm')).toBeHidden();
  await expect(form.locator('[data-action=delete-task]')).toBeFocused();
  await expect(form.locator('[name=name]')).toHaveValue('미저장 입력');
  expect(methods).toEqual(['DELETE']);
});

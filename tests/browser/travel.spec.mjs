import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('계정 관리, 여행 생성·복제·보관·삭제, 준비와 예약·일정 변경 이력', async ({ page, baseURL },info) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  const action = name => page.locator(`[data-action="${name}"]:visible`).first().click();
  const fill = (name, value) => page.locator(`form:visible [name="${name}"]`).fill(value);
  const save = () => page.locator('dialog form button[type="submit"].primary').click();
  const tab = name => page.locator(`nav:visible a[href$="/${name}"]`).click();

  await page.goto('/');
  await action('auth-switch');
  await fill('displayName', '테스트 동행');
  await fill('username', 'ci-' + randomUUID());
  const password=randomUUID();
  await fill('password', password);
  await page.getByRole('button', { name: '가입하고 시작하기' }).click();
  await action('create-trip');
  await fill('name', '부산 주말 여행');
  await fill('destination', '부산');
  await page.locator('[name="undecided"]').uncheck();
  await fill('startDate', '2030-10-05');
  await fill('endDate', '2030-10-06');
  await save();
  await expect(page).toHaveURL(/\/home$/);

  await test.step('구버전 준비 목록에서는 템플릿을 숨기고 수동 추가를 유지한다', async () => {
    const templates=page.locator('[data-action=task-templates]');
    await expect(templates).toBeVisible();
    const tasks='/api/trips/*/tasks';
    // Only simulate the older GET response. Writes still go to the packaged server.
    const legacyList=async route=>{
      if (route.request().method()!=='GET') return route.fallback();
      const response=await route.fetch();
      const data=await response.json();
      expect(data.templates).toBeInstanceOf(Array);
      delete data.templates;
      await route.fulfill({response,json:data});
    };
    await page.route(tasks,legacyList);
    try {
      await page.reload();
      await expect(page.locator('#content .progress')).toBeVisible();
      await expect(templates).toHaveCount(0);
      await tab('prep');
      await expect(page.locator('.focus .progress')).toBeVisible();
      await expect(templates).toHaveCount(0);
      await action('add-task');
      await fill('name','충전기 챙기기');
      await save();
      const manual=page.locator('li.task').filter({hasText:'충전기 챙기기'});
      await expect(manual).toBeVisible();
      await page.reload();
      await expect(manual).toBeVisible();
      await expect(templates).toHaveCount(0);
    } finally {
      await page.unroute(tasks,legacyList);
    }
    await page.reload();
    await expect(templates).toBeVisible();
  });

  await exerciseTemplates(page,info,action,save);
  await test.step('출발일 충돌 후 최신 날짜로 다시 선택해 한 번만 추가한다', () =>
    exerciseDepartureChange(page,action,save));

  await tab('bookings');
  await action('add-reservation');
  await fill('title', '바닷가 숙소');
  await save();
  await expect(page.locator('#file-picker')).toBeAttached();
  await tab('schedule');
  await action('add-plan');
  await fill('title', '해변 산책');
  await save();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await tab('home');
  await action('people');
  await expect(page.locator('.member-roles [role="status"]')).toContainText('현재 권한');
  await expect(page.locator('.invitation-status')).toContainText('최신 목록');
  await page.route('**/history?*', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await action('open-history');
  await expect(page.locator('.history-status')).toContainText('불러오지 못했어요');
  await action('retry-history');
  const rows = page.locator('[data-history-id]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('해변 산책');
  await expect(rows.nth(1)).toContainText('바닷가 숙소');
  await action('back-people');
  await expect(page.locator('[data-action="open-history"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#trips');
  const capture = async name => {
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    if (!process.env.LIFECYCLE_ARTIFACTS) return;
    await expect(page.locator('#toast.visible')).toHaveCount(0,{timeout:6500});
    await page.screenshot({
      path: `${process.env.LIFECYCLE_ARTIFACTS}/${info.project.name}-${name}.png`, fullPage:name==='trips'
    });
  };
  await action('account');
  await capture('settings');
  await action('profile-edit');
  await fill('displayName','산책하는 모아');
  await save();
  await expect(page.locator('.product-intro')).toContainText('산책하는 모아');
  await action('trip-manage');
  const option = kind => page.locator(`dialog [data-kind="${kind}"]`).click();
  await option('archive');
  await save();
  await expect(page.locator('[data-filter="archive"]')).toHaveAttribute('aria-pressed','true');
  await action('trip-manage');
  await expect(page.locator('dialog [data-kind="archive"]')).toHaveText('보관 해제');
  await option('archive');
  await save();
  await expect(page.locator('[data-filter="all"]')).toHaveAttribute('aria-pressed','true');
  await action('trip-manage');
  await option('copy');
  await fill('name','부산 다시 가기');
  await fill('startDate','2020-02-28');
  await save();
  await expect(page).toHaveURL(/\/home$/);
  await tab('prep');
  await expect(page.getByText('충전기 챙기기', {exact:true})).toBeVisible();
  await page.goto('/#trips');
  await expect(page.locator('.trip-card')).toHaveCount(2);
  await capture('trips');
  await page.locator('[data-filter="past"]').click();
  await expect(page.locator('.trip-card')).toHaveCount(1);
  await expect(page.locator('.trip-card')).toContainText('부산 다시 가기');
  await action('trip-manage');
  await capture('manage');
  await option('delete');
  await fill('name','잘못된 확인');
  await save();
  await expect(page.locator('dialog .form-error')).toContainText('정확히');
  await fill('name','부산 다시 가기');
  await save();
  await expect(page.locator('dialog')).not.toBeVisible();
  await expect(page.locator('[data-filter="past"]')).toContainText('0');
  await action('account');
  await action('withdraw-preview');
  await expect(page.locator('dialog .delete-warning')).toContainText('부산 주말 여행');
  await expect(page.locator('dialog .delete-warning')).not.toContainText('부산 다시 가기');
  if (info.project.name==='mobile') {
    await page.setViewportSize({width:320,height:680});
    await capture('withdraw');
    await page.locator('dialog input[type=checkbox]').check();
    await fill('currentPassword',password);
    await fill('confirm','회원 탈퇴');
    await page.route('**/api/account', route=>route.fulfill({status:413,json:{error:{code:'BODY_TOO_LARGE'}}}),{times:1});
    await save();
    await expect(page.locator('dialog .form-error')).toContainText('탈퇴가 처리되지 않았어요');
    await expect(page.locator('dialog [name=currentPassword]')).toHaveValue('');
    await fill('currentPassword',password);
    await save();
    await expect(page.locator('.auth-panel')).toContainText('탈퇴가 완료');
  } else {
    await page.keyboard.press('Escape');
    await action('account');
    await action('password-edit');
    const replacement = randomUUID();
    await fill('currentPassword',password);
    await fill('newPassword',replacement);
    await fill('repeat',randomUUID());
    await save();
    await expect(page.locator('dialog .form-error')).toContainText('서로 달라요');
    await fill('repeat',replacement);
    await save();
    await expect(page.locator('.auth-panel')).toContainText('새 비밀번호로 로그인');
  }
  expect(errors).toEqual([]);
});

async function exerciseTemplates(page,info,action,save) {
  const before=page.viewportSize();
  if (info.project.name==='mobile') await page.setViewportSize({width:320,height:700});
  await action('task-templates');
  const form=page.locator('#template-form');
  const charger=form.locator('[value="충전기 챙기기"]');
  await expect(charger).toBeDisabled();
  await form.locator('[name=scope]').selectOption('private');
  await expect(charger).toBeEnabled();
  await form.locator('[name=scope]').selectOption('shared');
  await form.getByText('출장',{exact:true}).click();
  await expect(form.getByText('출장 승인 받기')).toBeVisible();
  await form.getByText('해외여행',{exact:true}).click();
  await expect(form.getByText('여권 챙기기')).toBeVisible();
  await form.getByText('국내여행',{exact:true}).click();
  await form.locator('[name=dates]').check();
  const dialog=page.locator('dialog[open]');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.TEMPLATE_ARTIFACTS) await page.screenshot({
    path:process.env.TEMPLATE_ARTIFACTS+'/'+info.project.name+'.png',animations:'disabled'
  });
  const last=form.locator('[name=item]').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ratio:1});
  expect(await last.evaluate(el=>el.getBoundingClientRect().bottom<=el.form.querySelector('[type=submit]').getBoundingClientRect().top)).toBe(true);
  await last.uncheck();
  await form.getByText('전체 선택').click();
  await form.getByText('전체 해제').click();
  await expect(form.locator('[type=submit]')).toBeDisabled();
  await form.locator('[value="숙소 예약하기"]').check();
  await expect(form.locator('[type=submit]')).toHaveText('1개 추가하기');
  const keys=[];
  await page.route('**/task-templates',async route=>{
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length===1) {
      const response=await route.fetch();
      expect(response.status()).toBe(200);
      return route.abort();
    }
    return route.continue();
  },{times:2});
  await save();
  await expect(form.locator('.form-error')).toContainText('같은 입력');
  await save();
  await expect(dialog).toHaveCount(0);
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0],keys[0]]);
  await page.reload();
  await expect(page.locator('li.task')).toHaveCount(2);
  await expect(page.locator('li.task').filter({hasText:'숙소 예약하기'}).locator('time')).toHaveAttribute('datetime','2030-09-21');
  await action('task-templates');
  await expect(form.locator('[value="숙소 예약하기"]')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.setViewportSize(before);
}

async function exerciseDepartureChange(page,action,save) {
  const form=page.locator('#template-form');
  const submit=form.locator('[type=submit]');
  const transport='교통편 예매하기';
  const selectTransport=async due=>{
    await action('task-templates');
    await form.locator('[name=dates]').check();
    await form.getByText('전체 해제').click();
    const row=form.locator('label').filter({hasText:transport});
    await row.getByRole('checkbox').check();
    await expect(row.locator('time')).toHaveAttribute('datetime',due);
    await expect(submit).toHaveText('1개 추가하기');
  };
  await selectTransport('2030-09-21');
  // Change the actual trip in another tab while the first tab still has its old preview.
  const other=await page.context().newPage();
  try {
    await other.goto(page.url().replace(/\/prep$/, '/home'));
    await other.locator('[data-action=edit-trip]').click();
    await other.locator('#trip-form [name=startDate]').fill('2030-10-04');
    await other.locator('#trip-form [type=submit]').click();
    await expect(other.locator('dialog[open]')).toHaveCount(0);
  } finally {
    await other.close();
  }
  const conflict=page.waitForResponse('**/task-templates');
  await save();
  const response=await conflict;
  expect(response.status()).toBe(409);
  expect((await response.json()).error.code).toBe('DEPARTURE_CHANGED');
  await expect(form.locator('.form-error')).toContainText('출발일이 바뀌었어요');
  await expect(submit).toBeDisabled();
  await form.locator('[name=dates]').uncheck();
  await expect(submit).toBeDisabled();
  await form.getByRole('button',{name:'여행 새로고침'}).click();
  await expect(form).toHaveCount(0);
  const tasks=page.locator('li.task');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.filter({hasText:transport})).toHaveCount(0);
  await selectTransport('2030-09-20');
  await save();
  await expect(tasks).toHaveCount(3);
  await page.reload();
  await expect(tasks).toHaveCount(3);
  await expect(tasks.filter({hasText:transport}).locator('time')).toHaveAttribute('datetime','2030-09-20');
  await expect(tasks.filter({hasText:'숙소 예약하기'}).locator('time')).toHaveAttribute('datetime','2030-09-21');
}

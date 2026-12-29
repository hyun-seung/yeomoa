import { randomUUID } from 'node:crypto';
import { exerciseLegacyTasks, exerciseTemplates, exerciseDepartureChange } from './template-helpers.mjs';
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
  const tab = async name => {
    const more = page.locator('#mobile-nav [data-action="more"]');
    // After cloning, the URL changes before the mobile menu has rendered.
    if (name==='prep' && info.project.name==='mobile') {
      await more.click();
      return page.locator('dialog[open] a[href$="/prep"]').click();
    }
    return page.locator(`nav:visible a[href$="/${name}"]`).click();
  };

  await page.goto('/');
  await fill('username','focus-test');
  await fill('password',randomUUID());
  await page.route('/api/login',route=>route.fulfill({
    status:401, json:{error:{code:'INVALID_CREDENTIALS',message:'로그인 정보 확인'}}
  }),{times:1});
  await page.locator('#auth-form [type=submit]').press('Enter');
  await expect(page.locator('#auth-form [name=password]')).toBeFocused();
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

  await test.step('구버전 준비 목록에서는 템플릿을 숨기고 수동 추가를 유지한다', () =>
    exerciseLegacyTasks(page,{tab,action,fill,save}));
  await test.step('준비 템플릿 선택과 응답 유실 후 재시도', () =>
    exerciseTemplates(page,info,action,save));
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
  const query = page.getByRole('searchbox',{name:'여행 이름 또는 여행지 검색'});
  const filter = key => page.locator(`.trip-filters [data-filter="${key}"]`);
  await test.step('보관함 검색 결과는 다른 분류로 섞이지 않고 바로 열 수 있다', async () => {
    await filter('all').click();
    await query.fill('주말');
    await expect(query).toBeFocused();
    await expect(page.locator('.trip-card')).toHaveCount(0);
    await expect(filter('archive')).toContainText('1');
    await page.getByRole('button',{name:'보관함 보기'}).click();
    await expect(filter('archive')).toBeFocused();
    await expect(query).toHaveValue('주말');
    await expect(page.locator('.trip-card')).toContainText('부산 주말 여행');
  });
  await action('trip-manage');
  await expect(page.locator('dialog [data-kind="archive"]')).toHaveText('보관 해제');
  await option('archive');
  await save();
  await expect(page.locator('[data-filter="all"]')).toHaveAttribute('aria-pressed','true');
  await expect(query).toHaveValue('주말');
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
  await expect(query).toHaveValue('');
  await capture('trips');
  await test.step('복제 후 검색 초기화, 검색 결과 분류와 지우기', async () => {
    const viewport = page.viewportSize();
    if (info.project.name==='mobile') await page.setViewportSize({width:320,height:680});
    await query.fill('  다시  부산 ');
    await expect(page.locator('.trip-card')).toHaveCount(1);
    await expect(filter('past')).toContainText('1');
    await expect(filter('active')).toContainText('0');
    await capture('search');
    await filter('active').click();
    await page.getByRole('button',{name:'내 목록 보기'}).click();
    await expect(query).toHaveValue('  다시  부산 ');
    await expect(page.locator('.trip-card')).toContainText('부산 다시 가기');
    await query.fill('없는 여행 <>&"');
    await expect(page.locator('#trip-results')).toContainText('검색 결과가 없어요.');
    await page.getByRole('button',{name:'검색어 지우기'}).click();
    await expect(query).toBeFocused();
    await expect(query).toHaveValue('');
    await expect(page.locator('.trip-card')).toHaveCount(2);
    if (info.project.name==='mobile') await page.setViewportSize(viewport);
  });
  await filter('past').click();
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

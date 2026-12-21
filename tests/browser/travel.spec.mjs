import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('여행 생성, 준비 저장, 예약 및 일정 변경 이력', async ({ page, baseURL }) => {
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
  await fill('password', randomUUID());
  await page.getByRole('button', { name: '가입하고 시작하기' }).click();
  await action('create-trip');
  await fill('name', '부산 주말 여행');
  await fill('destination', '부산');
  await page.locator('[name="undecided"]').uncheck();
  await fill('startDate', '2030-10-05');
  await fill('endDate', '2030-10-06');
  await save();
  await expect(page).toHaveURL(/\/home$/);

  await tab('prep');
  await action('add-task');
  await fill('name', '충전기 챙기기');
  await save();
  await expect(page.getByText('충전기 챙기기', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('충전기 챙기기', { exact: true })).toBeVisible();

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
  expect(errors).toEqual([]);
});

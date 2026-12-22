import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('예약 첨부 전송 취소 후 같은 키로 재시도하고 응답이 유실돼도 한 건만 표시한다', async ({ page, context, baseURL }) => {
  const api = context.request;
  const session = await (await api.get('/api/session')).json();
  const headers = { Origin: baseURL, 'X-CSRF-Token': session.csrf };
  async function post(url, data) {
    const response = await api.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(response.ok(), url).toBeTruthy();
    return response.json();
  }
  const account = await post('/api/register', {
    username: 'qa-' + randomUUID(), password: randomUUID(), displayName: '첨부 테스트'
  });
  headers['X-CSRF-Token'] = account.csrf;
  const { trip } = await post('/api/trips', {
    name: '예약 확인', destination: '부산', startDate: null, endDate: null
  });
  const { reservation } = await post('/api/trips/' + trip.id + '/reservations', {
    title: '테스트 숙소', type: 'stay', bookingStatus: 'confirmed', paymentStatus: 'unpaid'
  });
  const path = '/api/trips/' + trip.id + '/reservations/' + reservation.id + '/attachments';
  const files = async () => {
    const response = await api.get(path);
    expect(response.status()).toBe(200);
    return (await response.json()).attachments;
  };

  await page.goto('/#trip/' + trip.id + '/bookings/' + reservation.id);
  const cancel = page.locator('[data-action="cancel-upload"]');
  const retry = page.locator('[data-action="retry-upload"]');
  const keys = [];
  // Hold only this page's first upload, with no auxiliary listener or sleep.
  const gate = Promise.withResolvers();
  const handle = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length === 1) {
      await gate.promise;
    } else {
      // Let Spring persist it but drop the acknowledgement to the browser.
      const response = await route.fetch();
      expect(response.status()).toBe(201);
    }
    await route.abort();
  };
  await page.route(path, handle);
  try {
    const buffer = await page.locator('.logo').screenshot({ type: 'png' });
    await page.locator('#file-picker').setInputFiles({ name: '숙소.png', mimeType: 'image/png', buffer });
    await expect.poll(() => keys.length).toBe(1);
    await cancel.click();
    gate.resolve();
    await expect(retry).toBeEnabled();
    expect(await files()).toHaveLength(0);
    await retry.click();
    await expect(page.locator('#attachment-list li')).toHaveCount(1);
    await expect(page.locator('#upload-queue')).toContainText('저장 완료');
    await expect(retry).toHaveCount(0);
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
    const saved = await files();
    expect(saved).toHaveLength(1);
    expect(saved[0].intentKey).toBe(keys[0]);
    await page.reload();
    await expect(page.locator('#file-count')).toHaveText('1 / 10개');
    await expect(page.locator('#attachment-list')).toContainText('숙소.png');
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

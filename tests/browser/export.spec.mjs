import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

async function expectOrderNumbersToFit(sheet, media) {
  const overflow = await sheet.locator('.order').evaluateAll(badges => badges
    .filter(b => b.scrollHeight > b.clientHeight || b.scrollWidth > b.clientWidth ||
      b.getBoundingClientRect().right > b.nextElementSibling.getBoundingClientRect().left)
    .map(b => b.textContent));
  expect(overflow, media).toEqual([]);
}

test('PDF 순번 칸은 일정이 100개 이상인 날짜에서만 넓어진다', async ({page, isMobile}) => {
  // Keep the two-digit day between two three-digit days at the 300-entry trip limit.
  const days = [['2030-04-03',100], ['2030-04-04',99], ['2030-04-05',101]];
  const trip = {name:'봄 여행',destination:'교토',startDate:'2030-04-03',endDate:'2030-04-05'};
  const entries = days.flatMap(([day, length]) => Array.from({length}, (_, i) => ({
    day, title:'산책 '+(i+1), localTime:'10:00', zone:'Asia/Tokyo'
  })));
  await page.route('/api/trips/mixed-days/itinerary/export', route =>
    route.fulfill({json:{trip,entries,reservations:[]}}));
  if (isMobile) await page.setViewportSize({width:320,height:740});
  await page.goto('/export.html#trip/mixed-days/schedule');
  const sheet = page.locator('#sheet');
  await expect(sheet.locator('.day li:last-child > .order')).toHaveText(['100','99','101']);

  for (const media of ['screen','print']) {
    await page.emulateMedia({media});
    await expectOrderNumbersToFit(sheet, media);
    // Measure the actual start of the time column, independent of CSS units and fonts.
    const columns = await sheet.locator('.day').evaluateAll(days => days.map(day => {
      const offsets = Array.from(day.querySelectorAll('.order + .stamp'), stamp =>
        stamp.getBoundingClientRect().left - stamp.parentElement.getBoundingClientRect().left);
      return [...new Set(offsets)];
    }));
    expect(columns.map(c => c.length), media).toEqual([1, 1, 1]);
    expect(columns[0][0], media).toBeGreaterThan(columns[1][0]);
    expect(columns[2], media).toEqual(columns[0]);
  }
});

test('일정·예약 PDF 미리보기와 출력 직전 변경·권한 확인', async ({page,context,baseURL}, info) => {
  test.setTimeout(60000);
  const api = context.request;
  let csrf = (await (await api.get('/api/session')).json()).csrf;
  async function post(path, data) {
    const result = await api.post(path, {data,headers:{
      Origin:baseURL, 'X-CSRF-Token':csrf, 'Idempotency-Key':randomUUID()
    }});
    expect(result.ok(),path).toBeTruthy();
    return result.json();
  }
  const account = await post('/api/register', {username:'pdf-'+randomUUID(), password:randomUUID(), displayName:'테스트 동행'});
  csrf = account.csrf;
  const {trip} = await post('/api/trips', {name:'교토에서 보내는 봄', destination:'교토 · 오사카',
    startDate:'2030-04-03',endDate:'2030-04-05'});
  const base = '/api/trips/' + trip.id;
  const path = base + '/itinerary/export';
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === baseURL) return route.fallback();
    errors.push('external request');
    return route.abort();
  });
  await page.addInitScript(() => {
    window.printCount = 0;
    window.print = () => { window.printCount++; };
  });
  const sheet = page.locator('#sheet');
  const print = page.locator('#print');
  const notice = page.locator('#notice');
  const output = process.env.YEOMOA_PDF_ARTIFACTS;
  await page.goto('/#trip/'+trip.id+'/home');
  await page.locator('.export-link').click();
  await expect(notice).toContainText('표시할 일정이나 예약이 없어요');
  await expect(print).toBeDisabled();
  await page.locator('#back').click();

  const place = (await post(base+'/places',{name:'가모가와 강변'})).place;
  await post(base+'/itinerary',{day:'2030-04-03',title:'벚꽃길 산책',placeId:place.id,
    localTime:'16:00',zone:'Asia/Tokyo',durationMinutes:60,version:1});
  await post(base+'/itinerary',{day:'2030-04-03',title:'시장 구경과 점심',localTime:'12:30',zone:'Asia/Tokyo',version:2});
  await post(base+'/itinerary',{day:'2030-04-04',title:'아라시야마 대나무 숲',version:3});
  await post(base+'/reservations',{title:'인천 → 간사이',type:'flight',bookingStatus:'confirmed',
    startLocal:'2030-04-03T08:35',startZone:'Asia/Seoul',endLocal:'2030-04-03T10:25',endZone:'Asia/Tokyo',
    confirmationNumber:'HIDDEN-CODE',provider:'HIDDEN-AGENCY',amount:'9123.45',currency:'USD'});
  await post(base+'/reservations',{title:'히가시야마 료칸',type:'stay',bookingStatus:'confirmed',
    startLocal:'2030-04-03T15:00',startZone:'Asia/Tokyo',endLocal:'2030-04-05T11:00',endZone:'Asia/Tokyo'});
  await post(base+'/reservations',{title:'다도 체험',type:'tour'});
  await post(base+'/reservations',{title:'취소한 버스',type:'transport',bookingStatus:'cancelled'});
  await page.goto('/#trip/'+trip.id+'/schedule');
  await expect(page.locator('.export-link')).toHaveAttribute('href','export.html#trip/'+trip.id+'/schedule');
  await page.locator('.export-link').click();
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.day h3')).toHaveText(['2030.04.03 (수)','2030.04.04 (목)','2030.04.05 (금)','날짜 미정']);
  await expect(sheet.locator('.day').first().locator('li:not(.booking) strong')).toHaveText(['벚꽃길 산책','시장 구경과 점심']);
  await expect(sheet).toContainText('가모가와 강변');
  await expect(sheet).toContainText('Asia/Seoul');
  await expect(sheet).toContainText('Asia/Tokyo');
  await expect(sheet).toContainText('체크아웃');
  await expect(sheet).toContainText('예약 3건');
  await expect(sheet).not.toContainText(/HIDDEN|9123|취소한 버스/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (output) await page.screenshot({path:join(output,info.project.name+'.png'),fullPage:true});
  await page.locator('#cancelled').check();
  await expect(sheet).toContainText('취소한 버스');
  await page.locator('#cancelled').uncheck();
  await page.locator('#bookings').uncheck();
  await expect(sheet).not.toContainText('간사이');
  await page.locator('#plans').uncheck();
  await expect(print).toBeDisabled();
  await page.locator('#bookings').check();
  await expect(sheet).not.toContainText('벚꽃길 산책');
  await page.locator('#plans').check();
  await print.click();
  await expect.poll(() => page.evaluate(()=>window.printCount)).toBe(1);
  await page.emulateMedia({media:'print'});
  await expect(page.locator('aside')).toBeHidden();
  await expect(page.locator('.bar')).toBeHidden();
  await expect(sheet).toBeVisible();
  if (info.project.name === 'desktop') {
    const pdf = await page.pdf({preferCSSPageSize:true,printBackground:true,
      path:output ? join(output,'yeomoa-trip.pdf') : undefined});
    expect(pdf.subarray(0,5).toString()).toBe('%PDF-');
  }
  await page.emulateMedia({media:'screen'});

  await post(base+'/itinerary',{day:'2030-04-01',title:'<여행 전> & 준비',version:4});
  await print.press('Enter');
  await expect(notice).toContainText('내용이 바뀌었어요');
  await expect(print).toBeFocused();
  await expect(sheet).toContainText('여행 기간 밖');
  await expect(sheet).toContainText('<여행 전> & 준비');
  expect(await page.evaluate(()=>window.printCount)).toBe(1);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(()=>window.printCount)).toBe(2);
  const long = '동행과함께걷는봄날의교토'.repeat(8);
  await post(base+'/itinerary',{day:'2030-04-05',title:long,version:5});
  await page.reload();
  await expect(sheet).toContainText(long);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (info.project.name === 'desktop') {
    // Stress pagination with synthetic repetitions. No extra writes to the trip.
    await page.route(path, async route => {
      const response = await route.fetch();
      const data = await response.json();
      data.entries = Array.from({length:32}, (_,i) => ({...data.entries.at(-1),title:(i+1)+'번 '+long}));
      await route.fulfill({response,json:data});
    }, {times:1});
    await page.reload();
    await expect(sheet).toContainText('32번 '+long);
    await page.emulateMedia({media:'print'});
    await expect(page.locator('aside')).toBeHidden();
    const pdf = await page.pdf({preferCSSPageSize:true,path:output ? join(output,'long.pdf') : undefined});
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThan(1);
    await page.emulateMedia({media:'screen'});
  }

  // Simulate a full day and a keyboard user navigating away during the refresh.
  const back = page.locator('#back');
  await page.route(path, async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.entries = Array.from({length:300}, (_,i) => ({
      day:'2030-04-04', title:'교토 산책 '+(i+1), localTime:'10:00', zone:'Asia/Tokyo'
    }));
    await back.focus();
    await route.fulfill({response,json:data});
  }, {times:1});
  await print.press('Enter');
  await expect(sheet.locator('.order').last()).toHaveText('300');
  await expect(back).toBeFocused();
  if (info.project.name === 'mobile') await page.setViewportSize({width:320,height:740});
  for (const media of ['screen','print']) {
    await page.emulateMedia({media});
    await expectOrderNumbersToFit(sheet, media);
  }
  if (output && info.project.name === 'desktop') {
    await page.pdf({preferCSSPageSize:true,path:join(output,'orders.pdf')});
  }
  await page.emulateMedia({media:'screen'});
  await page.route(path, route=>route.fulfill({json:{trip,entries:[],reservations:[]}}),{times:1});
  await print.press('Enter');
  await expect(print).toBeDisabled();
  await expect(page.locator('#plans')).toBeFocused();
  await expect(notice).toContainText('표시할 일정이나 예약이 없어요');
  await page.reload();
  await expect(sheet).toBeVisible();
  await page.route(path, route=>route.fulfill({status:503,json:{}}),{times:1});
  await print.press('Enter');
  await expect(sheet).toBeEmpty();
  await expect(print).toBeDisabled();
  await expect(page.locator('#retry')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  await expect(print).toBeFocused();
  await page.route(path, route=>route.fulfill({status:404,json:{}}),{times:1});
  await print.click();
  await expect(notice).toContainText('열람 권한');
  await expect(back).toBeFocused();
  await expect(sheet).toBeEmpty();
  await expect(print).toBeDisabled();
  expect(await page.evaluate(()=>window.printCount)).toBe(0);
  expect(errors).toEqual([]);
});

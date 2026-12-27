import {expect} from '@playwright/test';
import {join} from 'node:path';
import {downloadLedger} from './expense-export-helpers.mjs';

// Reuse the authenticated places test context to stay within the sign-up limit.
export async function exerciseToday(context, owner, info, apiPrefix='/api') {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.route(url=>url.origin!==info.project.use.baseURL, route=>{
    errors.push('unexpected external request');
    return route.abort();
  });
  try {
    const day='2030-03-26';
    const {trip}=await owner(apiPrefix+'/trips',{name:'도쿄 봄 여행',destination:'일본 · 도쿄',startDate:'2030-03-25',endDate:'2030-03-28'});
    const base=apiPrefix+'/trips/'+trip.id, home='/#trip/'+trip.id+'/home';
    const {place}=await owner(base+'/places',{name:'구라마에 커피',address:'도쿄 구라마에',category:'cafe'});
    const {reservation}=await owner(base+'/reservations',{title:'삿포로행 항공편',type:'flight',
      cancelByLocal:'2030-03-18T18:00',cancelByZone:'Asia/Tokyo',
      startLocal:day+'T18:30',startZone:'Asia/Tokyo',endLocal:day+'T19:50',endZone:'Asia/Tokyo'});
    for (const [i,[title,localTime]] of [['센소지','09:00'],['구라마에 커피','11:30'],['시장 점심','13:00'],['강변 산책','15:00'],['기념품 고르기',null]].entries()) {
      await owner(base+'/itinerary',{day,title,localTime,zone:localTime?'Asia/Tokyo':null,placeId:i===1?place.id:null,version:i+1});
    }
    const ledger = async () => (await context.request.get(base+'/expenses')).json();
    const {members, version} = await ledger();
    await owner(base+'/budgets/JPY',{version,amount:'120000'},'PUT');
    await owner(base+'/expenses',{version:(await ledger()).version,title:'숙박',spentOn:day,category:'stay',
      amount:'73800',currency:'JPY',payerId:members[0].id,participantIds:[members[0].id]});
    const {points} = await (await context.request.get(base+'/atlas')).json();
    const {sourceKey,revision} = points.find(p=>p.label==='센소지');
    await owner(base+'/atlas',{sourceKey,revision,visited:true,region:'JPN',version:0},'PUT');
    // The isolated test context uses the Tokyo calendar for this trip.
    const tokyo = Date.parse(day+'T10:50:00+09:00');
    // Stay on the same screen across two deadlines, without refreshing the data.
    const {reservation:later}=await owner(base+'/reservations',{title:'전망대',type:'tour',
      cancelByLocal:'2030-03-18T18:54',cancelByZone:'Asia/Tokyo',startLocal:'2030-03-25T19:00',startZone:'Asia/Tokyo'});
    const before = Date.parse('2030-03-18T17:59:00+09:00');
    await page.clock.install({time:new Date(before-10000)});
    await page.clock.pauseAt(new Date(before));
    await page.goto(home);
    const cutoff=page.locator('.cancel-cutoff');
    await expect(cutoff).toContainText('삿포로행 항공편');
    await expect(page.locator('#content')).not.toHaveAttribute('aria-busy','true');
    await cutoff.focus();
    await page.clock.fastForward(2*60000);
    await expect(cutoff).toHaveAttribute('href',`#trip/${trip.id}/bookings/${later.id}`);
    await expect(cutoff).toContainText('18:54');
    await expect(cutoff).toBeFocused();
    await page.clock.fastForward(54*60000);
    await expect(cutoff).toHaveCount(0);
    await expect(page.getByRole('link',{name:'다가오는 예약 전체 보기'})).toBeFocused();

    await page.clock.setSystemTime(new Date(tokyo));
    await page.reload();
    await expect(page.locator('.stub')).toContainText('2일차');
    const panel=page.locator('.today-home');
    await expect(panel.locator('.next-name')).toContainText('40분 후');
    await expect(panel.locator('.is-next')).toContainText('구라마에 커피');
    await expect(panel.locator('.next-place')).toContainText('도쿄 구라마에');
    const url=new URL(await panel.getByRole('link',{name:/길찾기/}).getAttribute('href'));
    expect(url.hostname).toBe('www.google.com');
    expect(url.searchParams.get('destination')).toContain('구라마에 커피');
    await expect(panel).toContainText('시각 미확정 1개');
    const capture=async suffix=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      if(process.env.TODAY_ARTIFACTS)await page.screenshot({path:join(process.env.TODAY_ARTIFACTS,info.project.name+suffix+'.png'),animations:'disabled'});
    };
    await expect(page.locator('.trip-budget')).toContainText('73,800 JPY');
    await expect(page.locator('.trip-budget')).toContainText('61.5% 사용');
    await capture('-today');
    if(info.project.name==='mobile'){
      await page.setViewportSize({width:320,height:640});
      await capture('-small');
      expect(await page.evaluate(()=>document.querySelector('.next-links').getBoundingClientRect().bottom <=
        document.querySelector('#mobile-nav').getBoundingClientRect().top)).toBe(true);
    }
    const quick = async name => {
      await page.getByRole('button',{name:'빠른 추가'}).click();
      await page.getByRole('dialog').getByRole('link',{name}).click();
    };
    await quick('일정 추가');
    await expect(page.locator('dialog[open] #itinerary-form [name=day]')).toHaveValue(day);
    // Reproduce the previous sheet's deferred close even on slower responses.
    await page.locator('dialog[open]').dispatchEvent('close',{bubbles:false,cancelable:false});
    await expect(page.locator('dialog[open] #itinerary-form [name=day]')).toHaveValue(day);
    await expect(page).toHaveURL(/\/schedule$/);
    await page.keyboard.press('Escape');
    await quick('할 일 추가');
    await expect(page.locator('dialog[open] #task-form')).toBeVisible();
    await page.keyboard.press('Escape');
    await quick('지출 추가');
    await expect(page.locator('dialog[open] [name=amount]')).toBeVisible();
    await expect(page).toHaveURL(/expenses\.html#trip\/[a-z0-9-]+$/);
    await page.goto(home);
    const openDestination = async () => {
      await panel.locator('.next-place').click();
      await expect(page.locator('#maps-day')).toHaveValue(day);
      const card=page.locator('#place-'+place.id);
      await expect(card).toContainText(day+' 일정 · 2');
      await page.clock.runFor(50);
      await expect(card).toBeFocused();
    };
    await openDestination();
    await page.locator('#maps-day').fill('2030-03-25');
    await page.locator('#place-search').fill('제주');
    await page.locator('[data-action="place-filter"][data-value="sight"]').click();
    await page.goto(home);
    await panel.waitFor();
    await page.locator('nav:visible a[href$="/map"]').click();
    await expect(page.locator('#place-search')).toHaveValue('제주');
    await expect(page.locator('#place-'+place.id)).toHaveCount(0);
    await page.goto(home);
    await openDestination();
    await expect(page.locator('#place-search')).toHaveValue('');
    await expect(page.locator('[data-action="place-filter"][data-value="all"]')).toHaveAttribute('aria-pressed','true');
    await page.goto(home);
    await panel.getByRole('link',{name:'오늘 일정 전체 보기'}).click();
    await expect(page.locator('#itinerary-day')).toHaveValue(day);
    await page.goto(home);
    await panel.locator('.is-next').click();
    await page.locator('.timeline li').first().waitFor();
    await page.clock.runFor(50); // Focus runs on the next animation frame.
    await expect(page.locator('.timeline li:focus')).toContainText('구라마에 커피');
    await page.goto(home);
    await panel.getByText('예약 자료',{exact:true}).click();
    await expect(page).toHaveURL(/\/bookings$/);
    await page.route(base+'/itinerary',route=>route.fulfill({status:503,json:{}}),{times:1});
    await page.goto(home);
    await panel.getByRole('button',{name:/다시 불러오기/}).click();
    await expect(panel.locator('.is-next')).toContainText('구라마에 커피');
    await expect(page.locator('#content')).not.toHaveAttribute('aria-busy','true');
    const directions=panel.getByRole('link',{name:/길찾기/});
    await directions.focus();
    const original=await directions.elementHandle();
    await page.clock.fastForward(40*60000);
    await expect(panel.locator('.next-name')).toContainText('지금');
    await expect(directions).toBeFocused();
    expect(await original.evaluate(link=>link.isConnected)).toBe(true);
    await original.dispose();

    // When directions disappear, Enter must not accidentally open the next appointment.
    await page.clock.fastForward(60000);
    await expect(panel.locator('.is-next')).toContainText('시장 점심');
    const title=panel.getByRole('heading',{name:'시장 점심'});
    await expect(title).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(panel.locator('.next-links .primary')).toBeFocused();

    // Revisit the same minute as a tab returning from the background.
    const wakeAt=async minutes=>{
      await page.clock.setSystemTime(new Date(tokyo+minutes*60000));
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    };
    await wakeAt(40);
    const first=panel.locator('.today-row').filter({hasText:'센소지'});
    await first.focus();
    await wakeAt(41);
    await expect(first).toHaveCount(0);
    const all=panel.getByRole('link',{name:'오늘 일정 전체 보기'});
    await expect(all).toBeFocused();

    // A row that stays in the window must keep focus, even when its URL also
    // appears on the next appointment card.
    const lunch=panel.locator('.today-row').filter({hasText:'시장 점심'});
    await lunch.focus();
    await wakeAt(40);
    await expect(lunch).toBeFocused();
    await wakeAt(41);
    await expect(lunch).toBeFocused();
    const outside=page.locator('#save-offline-trip');
    await outside.focus();
    await wakeAt(40);
    await expect(outside).toBeFocused();
    // The same booking opens from both ends. Keep the arrival selected as
    // the five visible rows shift forward after lunch.
    await wakeAt(41);
    const flight=panel.locator(`.today-row[href="#trip/${trip.id}/bookings/${reservation.id}"]`);
    const arrival=flight.filter({hasText:'도착'});
    await expect(flight).toHaveCount(2);
    await expect(flight.first()).toContainText('출발');
    await arrival.focus();
    await wakeAt(131);
    await expect(panel.locator('.is-next')).toContainText('강변 산책');
    await expect(flight).toHaveCount(2);
    await expect(arrival).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp('/bookings/'+reservation.id+'$'));
    await page.clock.fastForward(24*3600000);
    await page.goto(home);
    await expect(panel).toContainText('오늘 등록된 일정이 없어요');
    await page.clock.fastForward(2*24*3600000);
    await expect(page.locator('.stub')).toContainText('여행 완료');
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.moments .place')).toHaveCount(1);
    await expect(page.locator('.moments')).toContainText('센소지');
    await expect(page.locator('.settlement')).toContainText('정산 완료');
    await capture('-after');
    await page.getByRole('link',{name:'동행 정산 전체 보기'}).click();
    await expect(page.locator('[data-act=balance]')).toHaveClass(/selected/);
    await page.locator('[data-act=export]').click();
    const csv=await downloadLedger(page,'csv');
    expect(csv).toContain('"JPY","예산","120000"');
    expect(csv).toContain('"JPY","지출","73800"');
    // A retryable outage keeps the rest of the summary. A denied collection clears it.
    await page.route(base+'/expenses',route=>route.fulfill({status:503,json:{}}),{times:1});
    await page.goto(home);
    await expect(page.locator('.moments')).toContainText('센소지');
    const retry = page.locator('[data-resource="expenses"]');
    await expect(retry).toBeVisible();
    await page.route(base+'/expenses',route=>route.fulfill({status:404,json:{}}),{times:1});
    await retry.click();
    await expect(page.locator('#content')).toContainText('이 여행을 열 수 없어요.');
    await expect(page.locator('.moments,.ticket,.trip-budget,.booking')).toHaveCount(0);

    await page.clock.setFixedTime(new Date('2030-03-13T10:50:00+09:00'));
    await page.reload();
    await expect(page.locator('.stub')).toContainText('D−12');
    await expect(page.locator('.trip-budget,.moments,.today-home')).toHaveCount(0);
    await expect(page.locator('.party')).toContainText('동행 1명');
    await expect(page.locator('.cancel-cutoff')).toContainText('2030-03-18 18:00');
    await capture('-before');

    expect(errors).toEqual([]);
  } finally { await page.close(); }
}

import {expect} from '@playwright/test';
import {join} from 'node:path';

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
    const {reservation}=await owner(base+'/reservations',{title:'도쿄 타워',type:'tour',startLocal:day+'T18:30',startZone:'Asia/Tokyo'});
    for (const [i,[title,localTime]] of [['센소지','09:00'],['구라마에 커피','11:30'],['시장 점심','13:00'],['강변 산책','15:00'],['기념품 고르기',null]].entries()) {
      await owner(base+'/itinerary',{day,title,localTime,zone:localTime?'Asia/Tokyo':null,placeId:i===1?place.id:null,version:i+1});
    }
    // The isolated test context uses the Tokyo calendar for this trip.
    const tokyo = Date.parse(day+'T10:50:00+09:00');
    await page.clock.install({time:new Date(tokyo-10000)});
    await page.clock.pauseAt(new Date(tokyo));
    await page.goto(home);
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
    await capture('-today');
    if(info.project.name==='mobile'){
      await page.setViewportSize({width:320,height:640});
      await capture('-small');
      expect(await page.evaluate(()=>document.querySelector('.next-links').getBoundingClientRect().bottom <=
        document.querySelector('#mobile-nav').getBoundingClientRect().top)).toBe(true);
    }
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
    await page.clock.fastForward(40*60000);
    await expect(panel.locator('.next-name')).toContainText('지금');
    await page.clock.fastForward(60000);
    await expect(panel.locator('.is-next')).toContainText('시장 점심');
    await panel.locator('.today-row').filter({hasText:'도쿄 타워'}).click();
    await expect(page).toHaveURL(new RegExp('/bookings/'+reservation.id+'$'));
    await page.clock.fastForward(24*3600000);
    await page.goto(home);
    await expect(panel).toContainText('오늘 등록된 일정이 없어요');
    await page.clock.fastForward(2*24*3600000);
    await expect(page.locator('.stub')).toContainText('여행 완료');
    await expect(panel).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}

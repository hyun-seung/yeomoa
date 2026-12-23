import { expect } from '@playwright/test';

// Reuse two authenticated test accounts, keeping a separate trip and page.
export async function exerciseReminders({context, baseURL, info, owner, ownerApi, viewer}) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const {trip} = await owner.post('/api/trips',{name:'서울 나들이',destination:'서울',startDate:null,endDate:null});
    const base = '/api/trips/'+trip.id;
    const {invitation} = await owner.post(base+'/invitations',{role:'viewer'});
    await viewer.post('/api/invitations/accept',{token:invitation.token});
    const checkedAt = (await (await ownerApi.get(base)).json()).reminders.checkedAt;
    const seoul = minutes => new Date(checkedAt+(540+minutes)*60000).toISOString().slice(0,16);
    const [day,localTime] = seoul(20).split('T');
    await owner.post(base+'/itinerary',{day,localTime,zone:'Asia/Seoul',title:'경복궁 산책',version:1});
    const {reservation} = await owner.post(base+'/reservations',{
      title:'한옥 스테이',type:'stay',startZone:'Asia/Seoul',startLocal:seoul(48)
    });
    const schedule = '/#trip/'+trip.id+'/schedule';
    await page.goto(schedule);
    const panel = page.locator('#reminders');
    const lead = page.getByLabel('일정 리마인더',{exact:true});
    const bubble = page.locator('#trip-alerts');
    await expect(lead).toHaveValue('30');
    await expect(panel).toContainText('경복궁 산책');
    await expect(panel).toContainText(localTime+' 현지 · Asia/Seoul');
    await expect(panel).not.toContainText('한옥 스테이');
    const unread = await bubble.getAttribute('aria-label');
    await lead.selectOption('10');
    await expect(panel).toBeHidden();
    await lead.selectOption('60');
    await page.reload();
    await expect(lead).toHaveValue('60');
    await panel.locator('summary').click();
    await expect(panel).toContainText('한옥 스테이 · 체크인');
    if (process.env.REMINDER_ARTIFACTS) await page.screenshot({
      path:process.env.REMINDER_ARTIFACTS+'/'+info.project.name+'.png',animations:'disabled'
    });
    if (info.project.name==='mobile') await page.setViewportSize({width:320,height:700});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await panel.getByText('한옥 스테이 · 체크인').click();
    await expect(page).toHaveURL(baseURL+'/#trip/'+trip.id+'/bookings/'+reservation.id);
    await expect(page.locator('#content')).toContainText('한옥 스테이');
    await panel.getByText('경복궁 산책 · 일정').click();
    await expect(page.locator('#itinerary-day')).toHaveValue(day);
    await expect(page.locator('[id^="plan-"]:focus')).toHaveCount(1);
    await lead.selectOption('0');
    await page.reload();
    await expect(lead).toHaveValue('0');
    await expect(panel).toBeHidden();
    await lead.selectOption('30');
    await expect(panel).toContainText('경복궁 산책');
    await expect(bubble).toHaveAttribute('aria-label',unread);
    await page.goto('/#trips');
    await expect(panel).toBeEmpty();
    await page.goto('/#trip/'+trip.id+'/bookings/missing');
    await expect(page.locator('#content')).toContainText('이 예약을 열 수 없어요');
    await expect(panel).toBeVisible();
    await page.route(base+'/tasks',route=>route.fulfill({status:404,json:{}}),{times:1});
    await page.goto('/#trip/'+trip.id+'/prep');
    await expect(page.locator('#content')).toContainText('이 여행을 열 수 없어요');
    await expect(panel).toBeEmpty();
    // Revoke access between the real trip response and the itinerary read.
    const {members,selfVersion} = await (await ownerApi.get(base+'/members')).json();
    const member = members.find(row=>row.id===viewer.id);
    await page.route(base+'/itinerary',async route=>{
      await owner.post(base+'/remove-member',{memberId:member.id,version:member.version,adminVersion:selfVersion});
      await route.continue();
    },{times:1});
    const response = page.waitForResponse(base+'/itinerary');
    await page.goto(schedule);
    expect((await response).status()).toBe(404);
    await expect(panel).toBeEmpty();
    await expect(page.locator('#content')).toContainText('이 여행을 열 수 없어요');
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}

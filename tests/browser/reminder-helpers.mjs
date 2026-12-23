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
    await exerciseDeadlines({page,context,baseURL,info,owner,ownerApi,base,trip,seoul});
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
    await expect(page.locator('#deadlines')).toBeEmpty();
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}

async function exerciseDeadlines({page,context,baseURL,info,owner,ownerApi,base,trip,seoul}) {
  const today = await page.evaluate(()=>window.YeomoaPresentation.localToday());
  await owner.post(base+'/tasks',{name:'내 여권 정보',dueDate:today,scope:'private'});
  await owner.post(base+'/tasks',{name:'승차권 확인',dueDate:today,status:'progress'});
  await owner.post(base+'/tasks',{name:'이미 마친 일',dueDate:today,status:'done'});
  await owner.post(base+'/tasks',{name:'지난 준비',dueDate:'2020-01-02'});
  const bookings = '/#trip/'+trip.id+'/bookings';
  const author = await context.browser().newContext({
    baseURL,storageState:await ownerApi.storageState(),viewport:page.viewportSize()
  });
  try {
    const editor = await author.newPage();
    await editor.goto(bookings);
    const reminders = editor.locator('#deadlines');
    await expect(reminders).toContainText('내 여권 정보');
    await editor.locator('[data-action=add-reservation]').click();
    const form = editor.locator('#reservation-form');
    await form.locator('[name=title]').fill('시티 투어');
    await form.locator('[name=type]').selectOption('tour');
    await form.locator('.cancel-options summary').click();
    await form.locator('[name=cancelByLocal]').fill(seoul(36*60));
    await form.locator('[type=submit]').click();
    await expect(form.locator('.form-error')).toContainText('기준 시간대');
    await form.locator('[name=cancelByZone]').fill('Asia/Seoul');
    await form.locator('[type=submit]').click();
    await expect(editor.locator('.reservation-info')).toContainText('취소 기한');
    await editor.locator('[data-action=edit-reservation]').click();
    await expect(form.locator('[name=cancelByZone]')).toHaveValue('Asia/Seoul');
    await expect(form.locator('[name=cancelByLocal]')).toHaveValue(seoul(36*60));
  } finally {await author.close();}

  await page.goto(bookings);
  const panel=page.locator('#deadlines');
  const choice=page.getByLabel('마감 알림',{exact:true});
  await expect(choice).toHaveValue('1');
  await expect(panel).toContainText('오늘 마감');
  await expect(panel).not.toContainText('내 여권 정보');
  await expect(panel).not.toContainText('이미 마친 일');
  await expect(panel).not.toContainText('시티 투어');
  await choice.selectOption('3');
  await page.reload();
  await expect(choice).toHaveValue('3');
  await expect(panel).toContainText('시티 투어 · 취소 기한');
  await expect(panel.locator('a').first()).toContainText('오늘 마감');
  await panel.locator('summary').click();
  if (process.env.DEADLINE_ARTIFACTS) await page.screenshot({
    path:process.env.DEADLINE_ARTIFACTS+'/'+info.project.name+'.png',animations:'disabled'
  });
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await panel.getByText('승차권 확인',{exact:true}).click();
  await expect(page.locator('li.task:focus')).toContainText('승차권 확인');
  await expect(page.locator('[data-action=task-templates]')).toHaveCount(0);
  await choice.selectOption('0');
  await expect(panel).toBeHidden();
  const overdue=page.locator('li.task').filter({hasText:'지난 준비'}).locator('time[datetime="2020-01-02"]');
  await expect(overdue).toBeVisible();
  await expect(overdue).toHaveText('2020-01-02 · 기한 지남');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.locator('#reminders')).toBeVisible();
  await choice.selectOption('3');
  await panel.locator('summary').click();
  await panel.getByText('시티 투어 · 취소 기한').click();
  await expect(page.locator('.reservation-info')).toContainText('Asia/Seoul');
}

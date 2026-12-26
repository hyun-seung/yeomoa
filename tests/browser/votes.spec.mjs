import {exerciseToday} from './today-helpers.mjs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {test, expect} from '@playwright/test';

test.use({timezoneId:'Asia/Tokyo'});

test('장소 투표 · 동행자 집계와 인기순, 응답 유실, 오래된 표, 일정 연결', async ({page,context,browser,baseURL}, info) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function register(api, displayName) {
    let csrf = (await (await api.get('/api/session')).json()).csrf;
    async function write(path, data, method='POST') {
      const response = await api.fetch(path, {method, data, headers:{
        Origin:baseURL, 'X-CSRF-Token':csrf, 'Idempotency-Key':randomUUID()
      }});
      expect(response.ok(),path+' '+response.status()).toBeTruthy();
      return response.json();
    }
    csrf = (await write('/api/register',{username:'v-'+randomUUID(),password:randomUUID(),displayName})).csrf;
    return write;
  }
  const owner = await register(context.request,'수민');
  const {trip} = await owner('/api/trips',{name:'제주 한 바퀴',destination:'제주',startDate:null,endDate:null});
  const base = '/api/trips/'+trip.id;
  const url = '/#trip/'+trip.id+'/map';
  const path = base+'/places';
  const {place:a} = await owner(path,{name:'협재 해수욕장',category:'sight'});
  const {place:b} = await owner(path,{name:'돌담 & 커피',category:'cafe',address:'제주 애월읍'});
  const other = await browser.newContext({baseURL});
  const reader = await browser.newContext({baseURL});
  try {
    async function joinTrip(ctx, name, role) {
      const write = await register(ctx.request,name);
      const {invitation} = await owner(base+'/invitations',{role});
      await write('/api/invitations/accept',{token:invitation.token});
      return write;
    }
    const editor = await joinTrip(other,'서준','editor');
    const firstVote = {version:1,voted:true,memberVersion:1,voteVersion:1};
    await editor(path+'/'+b.id+'/vote',firstVote,'PUT');
    await page.goto(url);
    const card = place => page.locator('#place-'+place.id);
    const vote = place => card(place).locator('.place-vote');
    const titles = page.locator('.place-info h2');
    await expect(titles).toHaveText([a.name,b.name]);
    await page.locator('[data-sort="popular"]').click();
    await expect(titles).toHaveText([b.name,a.name]);
    await page.locator('[data-action="place-filter"][data-value="sight"]').click();
    await expect(titles).toHaveText([a.name]);
    await page.locator('[data-action="place-filter"][data-value="all"]').click();
    await page.locator('#place-search').fill('애월');
    await expect(titles).toHaveText([b.name]);
    await page.locator('[data-action="clear-places"]').first().click();
    await expect(titles).toHaveText([b.name,a.name]);
    await page.route('**/'+b.id+'/vote',async route=>{
      await route.fetch();
      await route.abort();
    },{times:1});
    await vote(b).click();
    await page.locator('[data-action="retry-vote"]').click();
    await expect(vote(b)).toHaveAttribute('aria-pressed','true');
    await expect(vote(b)).toContainText('2표');
    await expect(page.locator('[data-action="retry-vote"]')).toHaveCount(0);
    expect(await page.locator('#toast.visible').count()).toBe(0);
    await expect(vote(a)).toContainText('0표');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(page.locator('#place-status')).toContainText(b.name+' 2표');
    if (process.env.YEOMOA_PDF_ARTIFACTS) await page.locator('.places-panel').screenshot({
      style:'.app-header, .mobile-nav, .skip { visibility: hidden; }',
      path:join(process.env.YEOMOA_PDF_ARTIFACTS,'vote-'+info.project.name+'.png')
    });
    if (info.project.name === 'mobile') {
      await page.setViewportSize({width:320,height:700});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.setViewportSize({width:390,height:844});
    }
    await owner(path+'/'+a.id+'/vote',firstVote,'PUT');
    const conflict = page.waitForResponse(r=>r.url().endsWith('/'+a.id+'/vote') && r.status()===409);
    await vote(a).click();
    await conflict;
    await expect(vote(a)).toHaveAttribute('aria-pressed','true');
    await vote(b).click();
    await expect(vote(b)).toHaveAttribute('aria-pressed','false');
    await expect(titles).toHaveText([a.name,b.name]);
    await page.reload();
    await expect(vote(b)).toContainText('1표');
    await expect(vote(a)).toHaveAttribute('aria-pressed','true');
    await card(a).locator('[data-action="plan-place"]').click();
    await expect(page.locator('#itinerary-form [name="title"]')).toHaveValue(a.name);
    await page.locator('#itinerary-form button.primary[type="submit"]').click();
    await expect(page.locator('#itinerary-form')).toBeHidden();
    await expect(card(a)).toContainText('일정 · 1');
    await page.goto('/#trip/'+trip.id+'/schedule');
    await expect(page.locator('.timeline-card h3')).toHaveText(a.name);
    await page.locator('[data-action="next-day"]').click();
    await expect(page.locator('.timeline-card')).toHaveCount(0);
    await page.locator('[data-action="previous-day"]').click();
    await expect(page.locator('.timeline-card h3')).toHaveText(a.name);
    await page.route('**/api/session',async route => {
      const response = await route.fetch();
      const json = await response.json();
      delete json.features.placeVotes;
      await route.fulfill({response,json});
    },{times:1});
    await page.goto(url);
    await page.reload();
    await expect(titles).toHaveText([a.name,b.name]);
    await expect(page.locator('.vote-toolbar, .place-vote')).toHaveCount(0);
    await joinTrip(reader,'나리','viewer');
    const view = await reader.newPage();
    await view.goto(url);
    await expect(view.locator('.place-score')).toHaveCount(2);
    await expect(view.locator('.place-score').first()).toContainText('1표');
    await expect(view.locator('.place-vote')).toHaveCount(0);

    // Another editor changes the day's stop while the voter is still on the map tab.
    const mapRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/maps-config') || new URL(request.url()).origin !== baseURL)
        mapRequests.push(request.url());
    });
    await page.reload();
    const route = page.locator('.day-route');
    await route.locator('summary').click();
    await route.locator('[data-route-mode]').selectOption('walking');
    await expect(route.locator('.route-legs strong')).toContainText(a.name);
    const renamed = '협재 북쪽 산책로';
    await editor(path+'/'+a.id,{version:a.version,name:renamed,category:'sight',googlePlaceId:'synthetic_stop'},'PUT');
    await vote(b).click();
    await expect(vote(b)).toContainText('2표');
    await expect(card(a).locator('h2')).toHaveText(renamed);
    await expect(route.locator('.route-legs strong')).toBeVisible();
    await expect(route.locator('.route-legs strong')).toContainText(renamed);
    await expect(route.locator('[data-route-mode]')).toHaveValue('walking');
    const option = page.locator('[data-map="saved"] option[value="'+a.id+'"]');
    await expect(option).toHaveText(renamed);
    const original = await option.elementHandle();
    await vote(b).click();
    await expect(vote(b)).toContainText('1표');
    expect(await original.evaluate(element => element.isConnected)).toBe(true);
    await editor(path+'/'+a.id,{version:a.version+1},'DELETE');
    await vote(b).click();
    await expect(vote(b)).toContainText('2표');
    await expect(card(a)).toHaveCount(0);
    await expect(option).toHaveCount(0);
    await expect(route.locator('.route-legs')).toHaveCount(0);
    await expect(route.locator('.route-skipped')).toContainText('길찾기 제외');
    expect(mapRequests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await other.close();
    await reader.close();
  }
  await test.step('여행 중 요약과 오늘 일정 이동',()=>exerciseToday(context,owner,info));
});

import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { unlock, select, save, rawVault } from './offline-helpers.mjs';

// One isolated group covers historical balances, then rejoins with the original roles.
export async function exerciseMemberExit({page,browser,baseURL,info,owner,payer,third,trip,ledger,paid}) {
  const base='/api/trips/'+trip.id;
  const home='/#trip/'+trip.id+'/home';
  const capture=async (target,name)=>{
    const form=target.locator('#member-exit-form');
    expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    if (process.env.EXIT_ARTIFACTS) await target.screenshot({
      path:process.env.EXIT_ARTIFACTS+'/'+info.project.name+'-'+name+'.png',animations:'disabled'
    });
  };
  const rejoin=async role=>{
    const {invitation}=await owner.post(base+'/invitations',{role});
    await payer.post('/api/invitations/accept',{token:invitation.token});
  };
  const action=(target,name)=>target.locator(`[data-action="${name}"]:visible`).first().click();
  const open=async ()=>{
    await action(page,'people');
    await expect(page.locator('.member-role-status')).toContainText('현재 권한');
    await expect(page.locator('.invitation-status')).toContainText('최신 목록');
  };
  await page.goto(home);
  await open();
  await expect(page.locator('[data-action="leave-trip"]')).toHaveCount(0);
  const row=page.locator(`[data-member-id="${payer.id}"]`);
  const remove=row.locator('[data-action="remove-member"]');
  await remove.click();
  const consent=page.locator('#member-exit-form [name=confirm]');
  const commit=page.locator('#member-exit-form [type=submit]');
  await expect(commit).toBeDisabled();
  await expect(page.locator('.exit-summary')).toContainText('하늘');
  await action(page,'cancel-exit');
  await expect(remove).toBeFocused();
  await remove.click();
  await consent.check();
  await capture(page,'remove');
  const pending=await owner.post(base+'/invitations',{role:'editor'});
  await test.step('이전 이력이 먼저 도착해도 동행 제외 응답이 알림 창을 닫는다',async()=>{
    const removed=await browser.newContext({baseURL,storageState:await third.storageState(),
      viewport:page.viewportSize(),serviceWorkers:'block'});
    try {
      const viewer=await removed.newPage();
      await viewer.goto(home);
      await viewer.locator('.ticket').waitFor();
      // Both responses come from Spring. Control only when the page may consume them.
      await viewer.evaluate(base=>{
        const original=window.fetch.bind(window);
        const historyGate=Promise.withResolvers(), accessGate=Promise.withResolvers();
        window.deliverHistory=historyGate.resolve;
        window.deliverAccess=accessGate.resolve;
        window.fetch=async (url,options)=>{
          const response=await original(url,options);
          if (url.startsWith(base+'/history?')) await historyGate.promise;
          if (url===base) await accessGate.promise;
          return response;
        };
      },base);
      const historyResponse=viewer.waitForResponse('**/history?*');
      await viewer.locator('#trip-alerts').click();
      expect((await historyResponse).status()).toBe(200);
      await commit.click();
      await expect(page.locator('dialog')).not.toBeVisible();
      const accessResponse=viewer.waitForResponse(base);
      await viewer.evaluate(()=>window.dispatchEvent(new Event('focus')));
      expect((await accessResponse).status()).toBe(404);
      await viewer.evaluate(()=>window.deliverHistory());
      await expect(viewer.locator('.history-list')).toBeVisible();
      await viewer.evaluate(()=>window.deliverAccess());
      await expect(viewer.locator('dialog')).not.toBeVisible();
      await expect(viewer.locator('#content')).toContainText('이 여행을 열 수 없어요');
      await expect(viewer.locator('#trip-alerts')).toBeHidden();
    } finally {await removed.close();}
  });
  expect((await third.get(base+'/expenses')).status()).toBe(404);
  expect((await ledger()).summary).toEqual(paid.summary);
  await open();
  await expect(row).toHaveCount(0);
  await page.keyboard.press('Escape');
  const denied=await third.post('/api/invitations/accept',{
    headers:{Origin:baseURL,'X-CSRF-Token':(await (await third.get('/api/session')).json()).csrf,'Idempotency-Key':randomUUID()},
    data:{token:pending.invitation.token}
  });
  expect(denied.status()).toBe(410);
  await rejoin('viewer');
  const guest=await browser.newContext({baseURL,serviceWorkers:'allow',storageState:await third.storageState(),
    viewport:info.project.name==='mobile'?{width:320,height:650}:{width:1440,height:900}});
  try {
    const memberPage=await guest.newPage();
    await memberPage.goto(home);
    await action(memberPage,'people');
    await expect(memberPage.locator('[data-action="remove-member"]')).toHaveCount(0);
    await action(memberPage,'leave-trip');
    const leave=memberPage.locator('#member-exit-form');
    const submit=leave.locator('[type=submit]');
    await expect(submit).toBeDisabled();
    await leave.locator('[name=confirm]').check();
    await capture(memberPage,'leave');
    const keys=[];
    await memberPage.route(base+'/leave',async route=>{
      keys.push(route.request().headers()['idempotency-key']);
      const response=await route.fetch();
      expect(response.status()).toBe(200);
      if (keys.length===1) return route.abort();
      return route.fulfill({response});
    },{times:2});
    await submit.click();
    await expect(submit).toHaveText('같은 요청 확인');
    await submit.click();
    await expect(memberPage).toHaveURL(/#trips$/);
    await expect(memberPage.locator('.empty')).toContainText('아직 여행이 없어요');
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0],keys[0]]);
    expect((await third.get(base)).status()).toBe(404);
    expect((await ledger()).summary).toEqual(paid.summary);
    await rejoin('viewer');
    await test.step('나가기 응답 전에 목록으로 돌아가도 보관함을 비운다',()=>
      leaveAfterSaving(memberPage,trip.id));
  } finally {await guest.close();}
  await rejoin('editor');
}

async function leaveAfterSaving(page,tripId) {
  await page.goto('/offline.html');
  await expect(page.locator('#offline-status')).toContainText('오프라인 화면 준비 완료');
  await unlock(page);
  await select(page,tripId);
  await save(page);
  const saved=await rawVault(page);
  expect(saved.envelope).toBeTruthy();

  await page.goto('/#trips');
  await page.locator(`.trip-card[href="#trip/${tripId}/home"]`).click();
  await page.locator('[data-action="people"]:visible').first().click();
  await page.locator('[data-action="leave-trip"]').click();
  const form=page.locator('#member-exit-form');
  await form.locator('[name=confirm]').check();
  const path='/api/trips/'+tripId+'/leave';
  const committed=Promise.withResolvers();
  const release=Promise.withResolvers();
  await page.route(path,async route=>{
    const response=await route.fetch();
    committed.resolve(response.status());
    await release.promise;
    await route.fulfill({response});
  },{times:1});
  try {
    await form.locator('[type=submit]').click();
    expect(await committed.promise).toBe(200);
    await page.goBack();
    await expect(page.locator('.empty')).toContainText('아직 여행이 없어요');
    expect(await rawVault(page)).toEqual(saved);
  } finally {
    release.resolve();
  }
  await expect.poll(async()=>(await rawVault(page)).envelope).toBeUndefined();
  await expect(page).toHaveURL(/#trips$/);
  await expect(page.locator('.empty')).toContainText('아직 여행이 없어요');
}

export async function exerciseAlerts(page,trip,editor,info) {
  const base='/api/trips/'+trip.id;
  const snap=async name=>{
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if (process.env.ALERT_ARTIFACTS) await page.screenshot({
      path:process.env.ALERT_ARTIFACTS+'/'+info.project.name+'-'+name+'.png',animations:'disabled'
    });
  };
  await page.goto('/#trips');
  await expect(page.locator('.trip-badge')).toContainText('새 변경 2건');
  await snap('trips');
  await page.locator('.trip-card').click();
  const bell=page.locator('#trip-alerts');
  await expect(bell).toHaveAccessibleName('읽지 않은 변경 2건');
  await editor.post(base+'/reservations',{title:'부산역 출발 KTX',type:'stay'});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(bell).toHaveAccessibleName('읽지 않은 변경 3건');
  await expect(page.locator('#toast.visible')).toHaveCount(0,{timeout:6500});
  await snap('header');
  await bell.click();
  const unread=page.locator('.history-list .unread');
  await expect(unread).toHaveCount(3);
  await expect(unread.first()).toContainText('부산역 출발 KTX');
  await expect(unread.last()).toContainText('여행에 참여했어요');
  expect(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await snap('alerts');
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await expect(bell).toHaveAccessibleName('읽지 않은 변경 3건');
  await bell.click();
  await expect(unread).toHaveCount(3);
  await editor.post(base+'/reservations',{title:'해운대 숙소',type:'stay'});
  const keys=[];
  await page.route(base+'/history/read',async route=>{
    keys.push(route.request().headers()['idempotency-key']);
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    if (keys.length===1) return route.abort();
    return route.fulfill({response});
  },{times:2});
  const mark=page.locator('[data-action=mark-read]');
  await mark.click();
  await expect(mark).toHaveText('다시 읽음 처리');
  await mark.click();
  await expect(unread).toHaveCount(1);
  await expect(unread).toContainText('해운대 숙소');
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(bell).toHaveText('1');
  await mark.click();
  await expect(page.locator('.read-summary')).toContainText('모두 확인');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(bell).toHaveAccessibleName('변경 알림');
  await page.goto('/#trips');
  await expect(page.locator('.trip-card')).toBeVisible();
  await expect(page.locator('.trip-badge')).toBeHidden();
}

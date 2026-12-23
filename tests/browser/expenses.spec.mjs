import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { exerciseReminders } from './reminder-helpers.mjs';
import { unlock, select, save, rawVault } from './offline-helpers.mjs';

test('여행 경비 공유, 응답 유실과 충돌, 통화별 부분 정산, 관리자 인계와 탈퇴', async ({page,context,baseURL,playwright,browser}, info) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  async function register(api, displayName) {
    let csrf = (await (await api.get('/api/session')).json()).csrf;
    const post = async (path,data) => {
      const res = await api.post(path,{headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()},data});
      expect(res.ok(),path).toBeTruthy();
      return res.json();
    };
    const password = randomUUID();
    const account = await post('/api/register',{username:'ex-'+randomUUID(),password,displayName});
    csrf = account.csrf;
    return {post,id:account.user.id,password};
  }
  const owner = await register(context.request,'서연');
  const {trip} = await owner.post('/api/trips',{name:'부산 바다 여행',destination:'부산',startDate:null,endDate:null});
  const base = '/api/trips/'+trip.id;
  const other = await playwright.request.newContext({baseURL});
  try {
    const member = await register(other,'민준');
    const {invitation} = await owner.post(base+'/invitations',{role:'viewer'});
    await member.post('/api/invitations/accept',{token:invitation.token});
    const act = name=>page.locator('[data-act="'+name+'"]:visible').first().click();
    const submit = ()=>page.locator('form button[type=submit]').click();
    const field = name=>page.locator('form [name="'+name+'"]');
    const snap = async name=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      if (process.env.EXPENSE_ARTIFACTS) await page.screenshot({path:process.env.EXPENSE_ARTIFACTS+'/'+info.project.name+'-'+name+'.png'});
    };
    const mobile = info.project.name==='mobile';
    const ledger = async ()=>(await other.get(base+'/expenses')).json();
    await page.goto('/#trip/'+trip.id+'/home');
    await page.locator('.expense-link').click();
    await expect(page.locator('#book')).toContainText('함께 쓴 돈');
    await act('add');
    await field('title').fill('해변 저녁 식사');
    await field('amount').fill('36000');
    await expect(page.locator('.person b').first()).toHaveText('18,000원');
    await snap('form');
    await page.route(base+'/expenses',async route=>{
      const result=await route.fetch();
      expect(result.status()).toBe(201);
      await route.abort();
    },{times:1});
    await submit();
    await expect(page.locator('.warning')).toContainText('저장 여부');
    await expect(page.locator('#notice')).not.toContainText('지출을 추가했어요.');
    await submit();
    await expect(page.locator('.ticket')).toContainText('18,000원');
    expect((await ledger()).expenses).toHaveLength(1);
    await page.locator('summary').first().click();
    await act('edit');
    await field('amount').fill('38000');
    await owner.post(base+'/expenses',{title:'공항 버스',spentOn:'2026-04-02',payerId:member.id,category:'transport',
      participantIds:[owner.id,member.id],currency:'USD',amount:'10.01',version:2});
    await submit();
    await expect(page.locator('.warning')).toContainText('다른 변경');
    await act('compare');
    await expect(field('amount')).toHaveValue('38000');

    // The PUT succeeds, but the session read and then the ledger read fail.
    // Retrying the refresh must never submit a second write.
    const writes = [];
    const trackWrites = request=>{
      if (request.method()!=='GET' && new URL(request.url()).pathname.startsWith(base+'/')) {
        writes.push(request.method());
      }
    };
    page.on('request',trackWrites);
    await page.route('/api/session',route=>route.abort(),{times:1});
    await page.route(base+'/expenses',route=>route.fulfill({status:503,json:{}}),{times:1});
    await submit();
    const notice = page.locator('#notice');
    const refresh = notice.getByRole('button',{name:'다시 불러오기'});
    for (let attempt=0;attempt<2;attempt++) {
      await expect(notice).toContainText('지출을 수정했어요.');
      await expect(notice).toContainText('경비를 불러오지 못했어요.');
      await expect(page.locator('#book')).toBeEmpty();
      await expect(page.locator('dialog')).not.toBeVisible();
      await refresh.click();
    }
    await expect(page.locator('.ticket')).toContainText('38,000원');
    await expect(notice).toHaveText('지출을 수정했어요.');
    page.off('request',trackWrites);
    expect(writes).toEqual(['PUT']);
    await act('refresh');
    await expect(notice).toBeEmpty();
    await page.locator('[data-id="USD"]').click();
    await expect(page.locator('.ticket')).toContainText('10.01 USD');
    await page.locator('[data-id="KRW"]').click();
    await snap('expenses');
    if (mobile) await act('balance');
    await expect(page.locator('.transfer strong')).toHaveText('19,000원');
    await act('pay');
    await field('amount').fill('9000');
    writes.length = 0;
    page.on('request',trackWrites);
    await page.route(base+'/expenses',route=>route.abort(),{times:1});
    await submit();
    await expect(notice).toContainText('송금 내역을 기록했어요.');
    await expect(notice).toContainText('경비를 불러오지 못했어요.');
    await refresh.click();
    await expect(page.locator('.ticket')).toContainText('10,000원');
    page.off('request',trackWrites);
    expect(writes).toEqual(['POST']);
    expect((await ledger()).settlements).toHaveLength(1);
    await snap('balance');
    await page.reload();
    if (mobile) await act('balance');
    await expect(page.locator('.transfer strong').first()).toHaveText('10,000원');
    await act('pay');
    await submit();
    await expect(page.locator('.done')).toBeVisible();
    await page.locator('.transfer').filter({hasText:'10,000원'}).getByRole('button',{name:'기록 취소'}).click();
    await submit();
    // A history row remains visible during reload. Only the new suggestion has a pay button.
    const restored = page.locator('.transfer').filter({has:page.locator('[data-act="pay"]')});
    await expect(restored.locator('strong')).toHaveText('10,000원');
    if (mobile) {
      await page.setViewportSize({width:320,height:650});
      await snap('small');
      await act('list');
    }
    await page.locator('summary').first().click();
    await act('delete');
    await submit();
    await expect(page.locator('.ticket')).toContainText('보낼 돈');
    const saved=await ledger();
    expect(saved.expenses).toHaveLength(1);
    expect(saved.settlements).toHaveLength(1);
    expect(saved.summary[0].suggestions[0].senderId).toBe(owner.id);
    const third = await playwright.request.newContext({baseURL});
    try {
      const payer = await register(third,'하늘');
      const invite = await owner.post(base+'/invitations',{role:'editor'});
      await payer.post('/api/invitations/accept',{token:invite.invitation.token});
      await payer.post(base+'/expenses',{title:'택시 요금',spentOn:'2026-04-04',payerId:payer.id,category:'transport',
        participantIds:[owner.id],currency:'KRW',amount:'2000',version:saved.version});
      await page.reload();
      if (mobile) await act('balance');
      await act('pay');
      const original = await field('recipientId').inputValue();
      const target = original===payer.id ? member.id : payer.id;
      await field('recipientId').selectOption(target);
      await expect(field('amount')).toHaveValue('');
      await field('amount').fill('99999');
      await submit();
      await expect(page.locator('.warning')).toContainText('보낼 금액');
      await field('amount').fill('1000');
      await submit();
      await expect(page.locator('dialog')).not.toBeVisible();
      const paid = await ledger();
      expect(paid.settlements.some(t=>t.recipientId===target && t.senderId===owner.id && t.amount==='1000')).toBe(true);
      await test.step('동행 변경 알림과 읽음 경계',()=>exerciseAlerts(page,trip,payer,info));
      await test.step('관리자의 동행 제외, 새 초대와 열람자의 여행 나가기',()=>
        exerciseMemberExit({page,browser,baseURL,info,owner,payer,third,trip,ledger,paid}));
      await test.step('여행 리마인더 · 현지 시각, 설정 저장, 일정·예약 이동, 동행 제외',()=>
        exerciseReminders({context,baseURL,info,owner:payer,ownerApi:third,viewer:owner}));
    } finally { await third.dispose(); }
    const reader = await browser.newContext({baseURL,storageState:await other.storageState()});
    try {
      const read = await reader.newPage();
      await read.goto('/expenses.html#trip/'+trip.id);
      await expect(read.getByText('열람 전용')).toBeVisible();
      await expect(read.locator('.panel')).toHaveCount(2);
      await expect(read.locator('[data-act=add],[data-act=edit],[data-act=pay],[data-act=undo],[data-act=delete]')).toHaveCount(0);

      const before = await ledger();
      // Reuse the same synthetic group. Transfer without withdrawal, then return control.
      await page.goto('/#trip/'+trip.id+'/home');
      const action = name=>page.locator(`[data-action="${name}"]:visible`).first().click();
      const open = async ()=>{
        await action('people');
        await expect(page.locator('.member-role-status')).toContainText('현재 권한');
        await expect(page.locator('.invitation-status')).toContainText('최신 목록');
        await action('open-transfer');
      };
      const transfer = page.locator('#transfer-form');
      const choice=transfer.locator('[name=successor]');
      const check=transfer.locator('[name=confirm]');
      const commit=transfer.locator('[type=submit]');
      const renameMember=async (displayName,version)=>{
        const {csrf}=await (await other.get('/api/session')).json();
        const response=await other.put('/api/account/profile',{
          headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()},
          data:{displayName,version}
        });
        expect(response.status()).toBe(200);
      };
      await renameMember('하늘',1);
      await open();
      await expect(choice).toHaveValue('');
      await expect(commit).toBeDisabled();
      await choice.selectOption(member.id);
      await expect(commit).toBeDisabled();
      await check.check();
      await expect(commit).toBeEnabled();
      const namesakes=choice.locator('option').filter({hasText:'하늘'});
      await expect(namesakes).toHaveCount(2);
      await expect(transfer.locator('.transfer-confirm')).toContainText(member.id);
      const second = await namesakes.filter({hasText:'편집자'}).getAttribute('value');
      await choice.selectOption(second);
      await expect(check).not.toBeChecked();
      await expect(commit).toBeDisabled();
      await action('back-transfer');
      await expect(page.locator('[data-action=open-transfer]')).toBeFocused();
      await renameMember('민준',2);
      await action('open-transfer');
      await expect(choice).toHaveValue('');
      await choice.selectOption(member.id);
      await check.check();
      const change=await context.request.put(base+'/members/'+member.id,{
        headers:{Origin:baseURL,'X-CSRF-Token':(await (await context.request.get('/api/session')).json()).csrf,'Idempotency-Key':randomUUID()},
        data:{role:'editor',version:1}
      });
      expect(change.status()).toBe(200);
      await commit.click();
      await expect(page.locator('#toast')).toContainText('상태가 바뀌었어요');
      expect((await ledger()).trip.role).toBe('editor');
      await open();
      await choice.selectOption(member.id);
      await check.check();
      await expect(transfer).toContainText('민준 님에게');
      await expect(transfer.locator('.transfer-confirm p')).toBeHidden();
      expect(await transfer.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
      await expect(commit).toBeEnabled();
      await expect(commit).toBeInViewport({ratio:1});
      if (process.env.TRANSFER_ARTIFACTS) await page.screenshot({
        path:process.env.TRANSFER_ARTIFACTS+'/'+info.project.name+'-transfer.png',animations:'disabled'
      });
      const transferKeys=[];
      await page.route(base+'/admin-transfer',async route=>{
        transferKeys.push(route.request().headers()['idempotency-key']);
        const response=await route.fetch();
        expect(response.status()).toBe(200);
        if(transferKeys.length===1) return route.abort();
        expect(response.headers()['idempotency-replayed']).toBe('true');
        return route.fulfill({response});
      },{times:2});
      await commit.click();
      await expect(commit).toHaveText('같은 요청 다시 확인');
      await expect(choice).toBeDisabled();
      await commit.click();
      await expect(page.locator('dialog')).not.toBeVisible();
      expect(transferKeys[0]).toBeTruthy();
      expect(transferKeys).toEqual([transferKeys[0],transferKeys[0]]);
      await action('people');
      await expect(page.locator('.member-list')).toContainText('민준');
      await expect(page.locator('[data-action=open-transfer], #invite-form')).toHaveCount(0);
      await page.keyboard.press('Escape');
      const transferred=await ledger();
      expect(transferred.trip.role).toBe('admin');
      expect(transferred.summary).toEqual(before.summary);
      await member.post(base+'/admin-transfer',{successorId:owner.id,adminVersion:3,successorVersion:2});

      await page.goto('/#trips');
      await page.locator('[data-action=trip-manage]').click();
      await expect(page.locator('dialog [data-kind=delete]')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.locator('[data-action=account]').click();
      await page.locator('[data-action=withdraw-preview]').click();
      const select = page.locator('select[data-handover]');
      await expect(select).toHaveValue('');
      await expect(page.locator('dialog .delete-warning')).toHaveCount(0);
      await expect(select.locator('option').filter({hasText:'민준'})).toHaveText('민준');
      await select.selectOption(member.id);
      if (process.env.LIFECYCLE_ARTIFACTS) await page.screenshot({
        path:process.env.LIFECYCLE_ARTIFACTS+'/'+info.project.name+'-handover.png'
      });
      await page.locator('dialog input[name=currentPassword]').fill(owner.password);
      await page.locator('dialog input[name=confirm]').fill('회원 탈퇴');
      await page.locator('dialog button[type=submit]').click();
      await expect(page.locator('.auth-panel')).toContainText('탈퇴가 완료');
      const after = await ledger();
      expect(after.trip.role).toBe('admin');
      expect(after.summary).toEqual(before.summary);
      expect(after.members.map(m=>m.id)).not.toContain(owner.id);
      await read.reload();
      await expect(read.locator('#book')).toContainText('탈퇴한 동행');
      await expect(read.locator('[data-act=add]').first()).toBeVisible();
      await expect(read.locator('[data-act=edit]')).toHaveCount(0);
    } finally { await reader.close(); }
    expect(errors).toEqual([]);
  } finally { await other.dispose(); }
});

// One isolated group covers historical balances, then rejoins with the original roles.
async function exerciseMemberExit({page,browser,baseURL,info,owner,payer,third,trip,ledger,paid}) {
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

async function exerciseAlerts(page,trip,editor,info) {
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

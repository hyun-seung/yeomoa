import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('여행 경비 공유, 응답 유실과 충돌, 통화별 부분 정산과 취소', async ({page,context,baseURL,playwright,browser}, info) => {
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  async function register(api, displayName) {
    let csrf = (await (await api.get('/api/session')).json()).csrf;
    const post = async (path,data) => {
      const res = await api.post(path,{headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()},data});
      expect(res.ok(),path).toBeTruthy();
      return res.json();
    };
    const account = await post('/api/register',{username:'ex-'+randomUUID(),password:randomUUID(),displayName});
    csrf = account.csrf;
    return {post,id:account.user.id};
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
    await submit();
    await expect(page.locator('.ticket')).toContainText('38,000원');
    await page.locator('[data-id="USD"]').click();
    await expect(page.locator('.ticket')).toContainText('10.01 USD');
    await page.locator('[data-id="KRW"]').click();
    await snap('expenses');
    if (mobile) await act('balance');
    await expect(page.locator('.transfer strong')).toHaveText('19,000원');
    await act('pay');
    await field('amount').fill('9000');
    await submit();
    await expect(page.locator('.ticket')).toContainText('10,000원');
    await snap('balance');
    await page.reload();
    if (mobile) await act('balance');
    await expect(page.locator('.transfer strong').first()).toHaveText('10,000원');
    await act('pay');
    await submit();
    await expect(page.locator('.done')).toBeVisible();
    await act('undo');
    await submit();
    await expect(page.locator('.transfer strong').first()).toBeVisible();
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
    } finally { await third.dispose(); }
    const reader = await browser.newContext({baseURL,storageState:await other.storageState()});
    try {
      const read = await reader.newPage();
      await read.goto('/expenses.html#trip/'+trip.id);
      await expect(read.getByText('열람 전용')).toBeVisible();
      await expect(read.locator('.panel')).toHaveCount(2);
      await expect(read.locator('[data-act=add],[data-act=edit],[data-act=pay],[data-act=undo],[data-act=delete]')).toHaveCount(0);
    } finally { await reader.close(); }
    expect(errors).toEqual([]);
  } finally { await other.dispose(); }
});

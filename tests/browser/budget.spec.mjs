import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { downloadLedger } from './expense-export-helpers.mjs';

test('차등 분담, 개인별 정산액과 통화별 예산 · 유실과 충돌', async ({page,context,browser,baseURL}, info) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  async function register(api, displayName) {
    let csrf = (await (await api.get('/api/session')).json()).csrf;
    const post = async (path,data) => {
      const result = await api.post(path,{headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()},data});
      expect(result.ok(),path).toBeTruthy();
      return result.json();
    };
    const user = await post('/api/register',{username:'bg-'+randomUUID(),password:randomUUID(),displayName});
    csrf = user.csrf;
    return {post,id:user.user.id};
  }
  const owner = await register(context.request,'서연');
  const {trip} = await owner.post('/api/trips',{name:'제주에서 보낸 주말',destination:'제주',startDate:null,endDate:null});
  const base = '/api/trips/'+trip.id;
  const other = await browser.newContext({baseURL});
  try {
    const guest = await register(other.request,'민준');
    const {invitation} = await owner.post(base+'/invitations',{role:'viewer'});
    await guest.post('/api/invitations/accept',{token:invitation.token});
    const act = name=>page.locator(`[data-act="${name}"]:visible`).first().click();
    const submit = ()=>page.locator('form button[type=submit]').click();
    const field = name=>page.locator(`form [name="${name}"]`);
    const budget = page.locator('.budget');
    const snap = async name=>{
      expect(await page.evaluate(()=>[document.documentElement,document.querySelector('dialog[open]')].filter(Boolean)
        .every(e=>e.scrollWidth<=e.clientWidth))).toBe(true);
      if (process.env.EXPENSE_ARTIFACTS) await page.screenshot({path:process.env.EXPENSE_ARTIFACTS+'/'+info.project.name+'-'+name+'.png'});
    };
    const url = '/expenses.html#trip/'+trip.id;
    await page.goto(url);
    await act('budget');
    await expect(page.locator('[data-act=export]')).toHaveCount(0);
    await field('amount').fill('40000');
    await submit();
    await expect(budget).toContainText('남은 예산 40,000원');
    await act('add');
    await field('title').fill('흑돼지 저녁');
    await field('amount').fill('30000');
    await page.locator('.modes label').filter({hasText:'비율 분담'}).click();
    const guestRow = page.locator('.person').filter({hasText:'민준'});
    const weight = guestRow.locator('[data-weight]');
    const expenseWrites = [];
    const trackWrite = request=>{
      if (request.method()==='POST' && new URL(request.url()).pathname===base+'/expenses') expenseWrites.push(request);
    };
    page.on('request',trackWrite);
    await weight.fill('10000');
    await expect(weight).toHaveValue('10000');
    await expect(weight).toHaveAttribute('aria-invalid','true');
    await submit();
    await expect(page.locator('.warning')).toContainText('9,999');
    await expect(page.getByText('비율은 1부터 9,999까지 정수로 입력해 주세요.',{exact:true}).filter({visible:true})).toHaveCount(1);
    expect(await weight.evaluate(input=>input.scrollWidth<=input.clientWidth)).toBe(true);
    await expect(guestRow.locator('b')).toBeEmpty();
    expect(expenseWrites).toHaveLength(0);
    page.off('request',trackWrite);
    await snap('invalid-weight');
    await weight.fill('9999');
    await expect(weight).not.toHaveAttribute('aria-invalid','true');
    await expect(guestRow.locator('b')).toHaveText('29,997원');
    await weight.fill('2');
    await expect(guestRow.locator('b')).toHaveText('20,000원');
    await snap('weighted');
    await page.route(base+'/expenses',async route=>{
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    },{times:1});
    await submit();
    await expect(page.locator('form .warning')).toContainText('저장 여부');
    await submit();
    await expect(budget).toContainText('75% 사용');
    await expect(budget).toContainText('남은 예산 10,000원');
    await expect(page.locator('.ticket')).toContainText('20,000원');
    await snap('budget');
    await page.reload();
    await page.locator('summary').first().click();
    await act('edit');
    await expect(guestRow.locator('[data-weight]')).toHaveValue('2');
    await page.locator('.modes label').filter({hasText:'금액 직접'}).click();
    await guestRow.locator('[data-exact]').fill('18000');
    await submit();
    await expect(page.locator('.warning')).toContainText('2,000원');
    await page.locator('.person').filter({hasText:'서연'}).locator('[data-exact]').fill('12000');
    await submit();
    await expect(page.locator('.ticket')).toContainText('18,000원');
    await act('budget');
    await field('amount').fill('25000');
    const ledger = async ()=>(await other.request.get(base+'/expenses')).json();
    const current = await ledger();
    expect(current.expenses).toHaveLength(1);
    expect(current.expenses[0].shares).toEqual({[owner.id]:'12000',[guest.id]:'18000'});
    expect(current.summary[0].suggestions[0].amount).toBe('18000');
    await owner.post(base+'/expenses',{title:'기념품',spentOn:'2026-12-23',category:'shopping',payerId:owner.id,
      participantIds:[owner.id],currency:'KRW',amount:'1000',version:current.version});
    await submit();
    await act('compare');
    await expect(page.locator('.warning')).toContainText('40,000원');
    await expect(page.locator('.warning')).toContainText('31,000원');
    await expect(field('amount')).toHaveValue('25000');
    await submit();
    await expect(budget).toContainText('6,000원 초과');
    const viewer = await other.newPage();
    await viewer.goto(url);
    await expect(viewer.locator('.budget')).toContainText('6,000원 초과');
    await expect(viewer.locator('.budget button')).toHaveCount(0);
    await act('add-budget');
    await field('currency').selectOption('USD');
    await field('amount').fill('20.05');
    await submit();
    await expect(budget).toContainText('남은 예산 20.05 USD');
    await act('add');
    await field('title').fill('공항 버스');
    await field('amount').fill('20.05');
    await page.locator('.modes label').filter({hasText:'비율 분담'}).click();
    await guestRow.locator('[data-weight]').fill('2');
    await expect(guestRow.locator('b')).toHaveText('13.37 USD');
    await submit();
    await expect(budget).toContainText('예산 전액 사용');
    await test.step('통화별 미리보기와 CSV·JSON 실제 파일 저장', async ()=>{
      await act('export');
      const preview = page.locator('.export-preview');
      await expect(preview).toContainText('31,000원');
      await expect(preview).toContainText('20.05 USD');
      await snap('export');
      const all = JSON.parse(await downloadLedger(page,'json'));
      expect(all.trip).toBe(trip.name);
      expect(all.currencies.map(c=>c.currency)).toEqual(['KRW','USD']);
      expect(all.currencies[1].expenses[0].shares).toContainEqual({person:'민준',amount:'13.37',weight:'2'});
      expect(JSON.stringify(all)).not.toContain(owner.id);
      await act('export');
      await field('scope').selectOption('USD');
      await expect(preview).not.toContainText('KRW');
      await page.route(base+'/expenses',route=>route.fulfill({status:503,json:{}}),{times:1});
      await submit();
      await expect(page.locator('.warning')).toContainText('다시 시도');
      const csv=await downloadLedger(page,'csv');
      expect(csv.charCodeAt(0)).toBe(0xfeff);
      expect(csv).toContain('"USD","지출","20.05"');
      expect(csv).toContain('"분담","13.37","민준"');
      expect(csv).not.toContain('KRW');
    });
    await page.locator('summary').first().click();
    await act('delete');
    await submit();
    await expect(budget).toContainText('남은 예산 20.05 USD');
    if (info.project.name==='mobile') await page.setViewportSize({width:320,height:720});
    await act('export');
    await field('scope').selectOption('USD');
    await expect(page.locator('.export-preview')).toContainText('지출 0건');
    await expect(page.locator('.export-preview')).toContainText('예산 20.05 USD');
    await snap('export-budget');
    const budgetOnly = JSON.parse(await downloadLedger(page,'json'));
    expect(budgetOnly.currencies).toEqual([{currency:'USD',budget:'20.05',total:'0',expenses:[],settlements:[],balances:[]}]);
    await page.locator('.codes [data-id=KRW]').click();
    await expect(budget).toContainText('124% 사용');
    await snap('over');
    await act('budget');
    await act('clear-budget');
    await submit();
    await expect(budget).toContainText('예산 설정');
    await expect(page.locator('.ticket')).toContainText('31,000원');
    expect((await ledger()).budgets).toEqual({USD:'20.05'});

    // Both editors have the same expense open when one of its participants leaves.
    const stale = await context.newPage();
    await stale.goto(url);
    for (const editor of [page,stale]) {
      await editor.locator('summary').filter({hasText:'흑돼지 저녁'}).click();
      await editor.locator('[data-act=edit]:visible').click();
      await editor.locator('form [name=title]').fill('저장하면 안 되는 변경');
    }
    const beforeExit = await ledger();
    const original = beforeExit.expenses.find(e=>e.title==='흑돼지 저녁');
    const {selfVersion} = await (await other.request.get(base+'/members')).json();
    await guest.post(base+'/leave',{version:selfVersion});
    const expectLocked = async editor=>{
      await expect(editor.locator('.warning')).toContainText('탈퇴한 동행이 포함된 지출은 수정할 수 없어요');
      await expect(editor.locator('form [type=submit]')).toBeHidden();
      await expect(editor.locator('form button:enabled')).toHaveText(['닫기']);
      await expect(editor.locator('form [data-act=close]')).toBeInViewport();
      await editor.locator('form [data-act=close]').click();
      await editor.locator('summary').filter({hasText:'흑돼지 저녁'}).click();
      await expect(editor.locator('details[open]')).toContainText('수정할 수 없어요');
      await expect(editor.locator('details[open] [data-act=edit]')).toHaveCount(0);
    };
    const rejected = page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/expenses/'+original.id));
    await submit();
    expect((await (await rejected).json()).error.code).toBe('HISTORICAL_EXPENSE');
    await expect(page.locator('form [type=submit]')).toBeHidden();
    await snap('departed');
    await expectLocked(page);

    // A newer ledger version can mask the departure behind a normal version conflict.
    await owner.post(base+'/expenses',{title:'교통비',spentOn:'2026-12-23',category:'transport',payerId:owner.id,
      participantIds:[owner.id],currency:'KRW',amount:'100',version:beforeExit.version});
    await stale.locator('form [type=submit]').click();
    await stale.locator('[data-act=compare]').click();
    await expectLocked(stale);
    const afterExit = await (await context.request.get(base+'/expenses')).json();
    expect(afterExit.expenses.find(e=>e.id===original.id)).toEqual(original);
    expect(afterExit.version).toBe(beforeExit.version+1);
    await stale.close();
    expect(errors).toEqual([]);
  } finally { await other.close(); }
});

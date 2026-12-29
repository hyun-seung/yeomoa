import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('내 템플릿 저장 재시도, 다른 여행에 적용, 충돌과 삭제',async ({page,context,baseURL},info)=>{
  test.setTimeout(60000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const api=context.request;
  const library='/api/my-task-templates';
  const get=async path=>(await api.get(path)).json();
  let csrf=(await get('/api/session')).csrf;
  async function write(path,data,method='POST'){
    const res=await api.fetch(path,{method,data,headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()}});
    expect(res.ok(),path).toBeTruthy();
    return res.json();
  }
  csrf=(await write('/api/register',{username:'pt-'+randomUUID(),password:randomUUID(),displayName:'나래'})).csrf;
  const trip=async name=>(await write('/api/trips',{name,destination:'강릉',startDate:null,endDate:null})).trip.id;
  const source=await trip('여름 캠핑'),target=await trip('가을 캠핑');
  await write('/api/trips/'+source+'/tasks',{name:'침낭 챙기기',status:'done',dueDate:'2026-10-01',scope:'private'});
  const dialog=page.locator('dialog[open]');
  const click=selector=>dialog.locator(selector).click();
  const submit=()=>click('button[type=submit]');
  const templates=()=>page.locator('[data-action=task-templates]').first().click();
  const mine=async()=>{await templates();await click('[data-library]');};
  const snap=async name=>{
    expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth && document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(process.env.TEMPLATE_ARTIFACTS) await page.screenshot({path:process.env.TEMPLATE_ARTIFACTS+'/'+info.project.name+'-'+name+'.png'});
  };
  if(info.project.name==='mobile')await page.setViewportSize({width:320,height:680});
  await page.goto('/#trip/'+source+'/prep');
  await mine();
  await expect(dialog.locator('.library-empty')).toBeVisible();
  await click('[data-create]');
  await dialog.locator('[name=title]').fill('캠핑 준비');
  await click('[data-import]');
  const names=dialog.locator('textarea');
  await expect(names).toHaveValue('침낭 챙기기');
  await names.fill('침낭 챙기기\n침낭 챙기기');
  await submit();
  await expect(dialog.locator('.form-error')).toContainText('두 번');
  await names.fill('침낭 챙기기\n랜턴 충전하기\n물 & 간식');
  await expect(dialog.locator('.form-error')).toBeEmpty();
  await expect(dialog.locator('[type=submit]')).toBeInViewport({ratio:1});
  await snap('editor');
  const keys=[];
  const intercept=async route=>{
    if(route.request().method()!=='POST')return route.continue();
    keys.push(route.request().headers()['idempotency-key']);
    if(keys.length===1){
      expect((await route.fetch()).status()).toBe(201);
      return route.abort();
    }
    return route.continue();
  };
  await page.route(library,intercept);
  await submit();
  await expect(dialog.locator('.form-error')).toContainText('같은 입력');
  await submit();
  await expect(dialog.locator('.library-rows section')).toHaveCount(1);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  await page.unroute(library,intercept);
  await snap('library');
  await click('[data-use]');
  await expect(dialog.locator('[value="침낭 챙기기"]')).toBeDisabled();
  const scope=dialog.locator('[name=scope]');
  const selected=()=>dialog.locator('[name=item]:checked').evaluateAll(items=>items.map(item=>item.value));
  await dialog.locator('[value="물 & 간식"]').uncheck();
  await scope.selectOption('shared');
  expect(await selected()).toEqual(['랜턴 충전하기']);
  await scope.selectOption('private');
  expect(await selected()).toEqual(['랜턴 충전하기']);
  await click('.template-toggle');
  await click('.template-toggle');
  expect(await selected()).toEqual([]);
  await scope.selectOption('shared');
  expect(await selected()).toEqual([]);
  await expect(dialog.locator('[type=submit]')).toBeDisabled();
  await dialog.locator('[value="물 & 간식"]').check();
  await submit();
  await expect(page.locator('li.task')).toHaveCount(2);
  const added=(await get('/api/trips/'+source+'/tasks')).tasks.filter(task=>task.scope==='shared');
  expect(added.map(task=>task.name)).toEqual(['물 & 간식']);
  await mine();
  await click('[data-use]');
  await scope.selectOption('shared');
  await expect(dialog.locator('[value="물 & 간식"]')).toBeDisabled();
  await scope.selectOption('private');
  expect(await selected()).toEqual(['랜턴 충전하기']);
  await click('[data-action=close]');
  await expect(page.locator('[data-action=task-templates]').first()).toBeFocused();
  await page.goto('/#trip/'+target+'/prep');
  await expect(page.locator('li.task')).toHaveCount(0);
  await mine();
  await click('[data-use]');
  await expect(dialog.locator('[name=scope]')).toHaveValue('private');
  await dialog.locator('[value="물 & 간식"]').uncheck();
  await snap('apply');
  await submit();
  await expect(page.locator('li.task')).toHaveCount(2);
  const list=async()=>(await get('/api/trips/'+target+'/tasks')).tasks;
  for(const task of await list())expect(task).toMatchObject({status:'todo',scope:'private',dueDate:null,assigneeId:null});
  await mine();
  await click('[data-use]');
  await expect(dialog.locator('[value="침낭 챙기기"]')).toBeDisabled();
  await dialog.locator('[name=scope]').selectOption('shared');
  await expect(dialog.locator('[value="침낭 챙기기"]')).toBeEnabled();
  expect(await selected()).toEqual(['물 & 간식']);
  const original=(await get(library)).templates[0];
  const update={version:original.version,title:'수정된 목록',names:['새 할 일']};
  await write(library+'/'+original.id,update,'PUT');
  await submit();
  await expect(dialog.locator('.form-error')).toContainText('템플릿이 바뀌었');
  await expect(dialog.locator('[type=submit]')).toBeDisabled();
  await click('[data-library]');
  await expect(dialog.locator('h3')).toHaveText(update.title);
  await click('[data-edit]');
  await names.fill('새 할 일\n안전 장비');
  await submit();
  await expect(dialog.locator('.library-rows p')).toContainText('안전 장비');
  await click('[data-remove]');
  await submit();
  await expect(dialog.locator('.library-empty')).toBeVisible();
  expect((await get(library)).templates).toHaveLength(0);
  expect(await list()).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('내 템플릿에서 계정 변경, 늦은 응답과 다른 탭 로그아웃을 분리한다',async({page,context,baseURL})=>{
  test.setTimeout(60000);
  const library='/api/my-task-templates',api=context.request;
  let csrf;
  const post=async(path,data)=>{
    const result=await api.post(path,{data,headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()}});
    expect(result.ok(),path+' '+result.status()).toBeTruthy();
    return result.json();
  };
  async function register(displayName){
    csrf=(await (await api.get('/api/session')).json()).csrf;
    csrf=(await post('/api/register',{username:'pt-'+randomUUID(),password:randomUUID(),displayName})).csrf;
    await post(library,{title:displayName+' 전용',names:[displayName+' 준비물']});
  }
  await register('가을');
  const {trip}=await post('/api/trips',{name:'함께 가는 여행',destination:'서울',startDate:null,endDate:null});
  const {invitation}=await post('/api/trips/'+trip.id+'/invitations',{role:'editor'});
  const url='/#trip/'+trip.id+'/prep';
  async function openPicker(tab){
    await tab.goto(url);
    await tab.locator('[data-action=task-templates]').first().click();
  }
  const mine=tab=>tab.locator('dialog [data-library]').click();
  async function cleared(tab){
    await expect(tab.locator('#auth-form')).toBeVisible();
    await expect(tab.locator('dialog[open],.my-templates,#personal-template-form,#template-form')).toHaveCount(0);
    await expect(tab.locator('body')).not.toContainText(/(가을|겨울) (전용|준비물)/);
  }
  await openPicker(page);
  const ordinary = await context.newPage();
  await ordinary.goto(url);
  await expect(ordinary.locator('#save-offline-trip')).toBeVisible();
  await mine(page);
  await page.locator('[data-edit]').click();
  await expect(page.locator('textarea')).toHaveValue('가을 준비물');

  const delayed=await context.newPage(),stale=await context.newPage();
  await openPicker(stale);
  await openPicker(delayed);
  const response=Promise.withResolvers(),resume=Promise.withResolvers();
  await delayed.route(library,async route=>{
    const result=await route.fetch();
    response.resolve();
    await resume.promise;
    await route.fulfill({response:result});
  });
  await mine(delayed);
  await response.promise;
  await expect(delayed.locator('[data-create]')).toBeDisabled();

  // Change the shared cookie without an app notification. The response in flight still belongs to A.
  await post('/api/logout',{});
  await register('겨울');
  await post('/api/invitations/accept',{token:invitation.token});
  resume.resolve();
  await cleared(delayed);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await cleared(page);
  await ordinary.evaluate(() => window.dispatchEvent(new Event('focus')));
  await cleared(ordinary);
  await mine(stale);
  await cleared(stale);
  await delayed.close();

  // Reload under B, then log out in a separate real app tab while the selection stays open.
  await page.reload();
  await page.locator('[data-action=task-templates]').first().click();
  await mine(page);
  await expect(page.locator('.library-rows h3')).toHaveText('겨울 전용');
  await page.locator('[data-use]').click();
  await expect(page.locator('#template-form')).toContainText('겨울 준비물');
  await ordinary.reload();
  await expect(ordinary.locator('#save-offline-trip')).toBeVisible();
  const ledger = await context.newPage(), atlas = await context.newPage();
  await ledger.goto('/expenses.html#trip/' + trip.id);
  await expect(ledger.locator('#book')).not.toBeEmpty();
  await atlas.goto('/atlas.html');
  await expect(atlas.locator('main')).toBeVisible();
  await stale.goto('/');
  // Lose only the response after a real logout commits. Recheck without another write.
  let logoutCount = 0;
  await stale.route('**/api/logout', async route => {
    logoutCount++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort();
  });
  await stale.locator('[data-action=account]').click();
  await stale.locator('[data-action=logout]').click();
  await expect(stale.locator('#auth-form')).toBeVisible();
  expect(logoutCount).toBe(1);
  await cleared(page);
  for (const tab of [ordinary, ledger, atlas]) {
    await cleared(tab);
    await tab.close();
  }
  await stale.close();
});

import { expect } from '@playwright/test';

export async function exerciseLegacyTasks(page,{tab,action,fill,save}) {
  const templates=page.locator('[data-action=task-templates]');
  await expect(templates).toBeVisible();
  const tasks='/api/trips/*/tasks';
  // Only simulate the older GET response. Writes still go to the packaged server.
  const legacyList=async route=>{
    if (route.request().method()!=='GET') return route.fallback();
    const response=await route.fetch();
    const data=await response.json();
    expect(data.templates).toBeInstanceOf(Array);
    delete data.templates;
    await route.fulfill({response,json:data});
  };
  await page.route(tasks,legacyList);
  try {
    await page.reload();
    await expect(page.locator('#content .progress')).toBeVisible();
    await expect(templates).toHaveCount(0);
    await tab('prep');
    await expect(page.locator('.focus .progress')).toBeVisible();
    await expect(templates).toHaveCount(0);
    await action('add-task');
    await fill('name','충전기 챙기기');
    await save();
    const manual=page.locator('li.task').filter({hasText:'충전기 챙기기'});
    await expect(manual).toBeVisible();
    await manual.locator('[data-action=edit-task]').click();
    await action('delete-task');
    await action('cancel-delete');
    await expect(page.locator('[data-action=delete-task]')).toBeFocused();
    const edited = page.waitForRequest(req => req.url().includes('/tasks/') && ['PUT','DELETE'].includes(req.method()));
    await page.locator('#task-form [name=name]').press('Enter');
    expect((await edited).method()).toBe('PUT');
    await expect(page.locator('#task-form')).toHaveCount(0);
    await page.reload();
    await expect(manual).toBeVisible();
    await expect(templates).toHaveCount(0);
  } finally {
    await page.unroute(tasks,legacyList);
  }
  await page.reload();
  await expect(templates).toBeVisible();
}

export async function exerciseTemplates(page,info,action,save) {
  const before=page.viewportSize();
  if (info.project.name==='mobile') await page.setViewportSize({width:320,height:700});
  await action('task-templates');
  const form=page.locator('#template-form');
  const charger=form.locator('[value="충전기 챙기기"]');
  await expect(charger).toBeDisabled();
  await form.locator('[name=scope]').selectOption('private');
  await expect(charger).toBeEnabled();
  await form.locator('[name=scope]').selectOption('shared');
  await form.getByText('출장',{exact:true}).click();
  await expect(form.getByText('출장 승인 받기')).toBeVisible();
  await form.getByText('해외여행',{exact:true}).click();
  await expect(form.getByText('여권 챙기기')).toBeVisible();
  await form.getByText('국내여행',{exact:true}).click();
  await form.locator('[name=dates]').check();
  const dialog=page.locator('dialog[open]');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.TEMPLATE_ARTIFACTS) await page.screenshot({
    path:process.env.TEMPLATE_ARTIFACTS+'/'+info.project.name+'.png',animations:'disabled'
  });
  const last=form.locator('[name=item]').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ratio:1});
  expect(await last.evaluate(el=>el.getBoundingClientRect().bottom<=el.form.querySelector('[type=submit]').getBoundingClientRect().top)).toBe(true);
  await last.uncheck();
  await form.getByText('전체 선택').click();
  await form.getByText('전체 해제').click();
  await expect(form.locator('[type=submit]')).toBeDisabled();
  await form.locator('[value="숙소 예약하기"]').check();
  await expect(form.locator('[type=submit]')).toHaveText('1개 추가하기');
  const keys=[];
  const dropFirst=async route=>{
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length===1) {
      const response=await route.fetch();
      expect(response.status()).toBe(200);
      return route.abort();
    }
    return route.continue();
  };
  await page.route('**/task-templates',dropFirst);
  try {
    await save();
    await expect(form.locator('.form-error')).toContainText('같은 입력');
    await save();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('li.task')).toHaveCount(2);
  } finally {
    await page.unroute('**/task-templates',dropFirst);
  }
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0],keys[0]]);
  await page.reload();
  await expect(page.locator('li.task')).toHaveCount(2);
  await expect(page.locator('li.task').filter({hasText:'숙소 예약하기'}).locator('time')).toHaveAttribute('datetime','2030-09-21');
  await action('task-templates');
  await expect(form.locator('[value="숙소 예약하기"]')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.setViewportSize(before);
}

export async function exerciseDepartureChange(page,action,save) {
  const form=page.locator('#template-form');
  const submit=form.locator('[type=submit]');
  const transport='교통편 예매하기';
  const selectTransport=async due=>{
    await action('task-templates');
    await form.locator('[name=dates]').check();
    await form.getByText('전체 해제').click();
    const row=form.locator('label').filter({hasText:transport});
    await row.getByRole('checkbox').check();
    await expect(row.locator('time')).toHaveAttribute('datetime',due);
    await expect(submit).toHaveText('1개 추가하기');
  };
  await selectTransport('2030-09-21');
  // Change the actual trip in another tab while the first tab still has its old preview.
  const other=await page.context().newPage();
  try {
    await other.goto(page.url().replace(/\/prep$/, '/home'));
    await other.locator('[data-action=edit-trip]').click();
    await other.locator('#trip-form [name=startDate]').fill('2030-10-04');
    await other.locator('#trip-form [type=submit]').click();
    await expect(other.locator('dialog[open]')).toHaveCount(0);
  } finally {
    await other.close();
  }
  const conflict=page.waitForResponse('**/task-templates');
  await save();
  const response=await conflict;
  expect(response.status()).toBe(409);
  expect((await response.json()).error.code).toBe('DEPARTURE_CHANGED');
  await expect(form.locator('.form-error')).toContainText('출발일이 바뀌었어요');
  await expect(submit).toBeDisabled();
  await form.locator('[name=dates]').uncheck();
  await expect(submit).toBeDisabled();
  await form.getByRole('button',{name:'여행 새로고침'}).click();
  await expect(form).toHaveCount(0);
  const tasks=page.locator('li.task');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.filter({hasText:transport})).toHaveCount(0);
  await selectTransport('2030-09-20');
  await save();
  await expect(tasks).toHaveCount(3);
  await page.reload();
  await expect(tasks).toHaveCount(3);
  await expect(tasks.filter({hasText:transport}).locator('time')).toHaveAttribute('datetime','2030-09-20');
  await expect(tasks.filter({hasText:'숙소 예약하기'}).locator('time')).toHaveAttribute('datetime','2030-09-21');
}

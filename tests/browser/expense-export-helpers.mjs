import {readFile} from 'node:fs/promises';
import {expect} from '@playwright/test';

export async function downloadLedger(page,format) {
  await page.locator('dialog [value='+format+']').check();
  const [file] = await Promise.all([
    page.waitForEvent('download',{timeout:8000}),
    page.getByRole('button',{name:'파일 다운로드'}).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^Yeomoa-여행경비-(전체|[A-Z]{3})-\d{4}-\d{2}-\d{2}\.(json|csv)$/);
  expect(file.suggestedFilename()).toMatch(new RegExp('\\.'+format+'$'));
  await expect(page.locator('dialog')).not.toBeVisible();
  return readFile(await file.path(),'utf8');
}

export async function checkExportGuards(page,base) {
  const open = () => page.locator('[data-act=export]').click();
  const submit = () => page.getByRole('button',{name:'파일 다운로드'}).click();
  let downloads=0;
  const count=()=>downloads++;
  page.on('download',count);
  for (const change of ['version','name']) {
    await open();
    await page.route(base+'/expenses',async route=>{
      const json=await (await route.fetch()).json();
      if (change==='version') json.version++;
      else json.members[0].displayName='바뀐 이름';
      await route.fulfill({json});
    },{times:1});
    await submit();
    await expect(page.locator('#notice')).toContainText('최신 내역을 확인');
    await expect(page.locator('dialog')).not.toBeVisible();
    await page.reload();
  }

  await open();
  let release;
  const hold = new Promise(resolve=>{release=resolve;});
  await page.route(base+'/expenses',async route=>{
    await hold;
    await route.continue().catch(()=>{});
  },{times:1});
  const sent=page.waitForRequest(r=>r.url().endsWith(base+'/expenses'));
  await submit();
  await sent;
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).not.toBeVisible();
  release();

  await open();
  await page.route(base+'/expenses',route=>route.fulfill({status:403,body:''}),{times:1});
  await submit();
  await expect(page.locator('#notice')).toContainText('권한');
  await expect(page.locator('#book')).toBeEmpty();
  await page.reload();
  await open();
  await page.route('**/api/session',async route=>{
    const json=await (await route.fetch()).json();
    json.user.id='other-account';
    await route.fulfill({json});
  },{times:1});
  await submit();
  await expect(page.locator('#notice')).toContainText('권한');
  await expect(page.locator('#book')).toBeEmpty();
  expect(downloads).toBe(0);
  page.off('download',count);
}

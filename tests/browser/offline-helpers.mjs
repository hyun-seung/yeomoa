import { expect } from '@playwright/test';

export const pass = 'synthetic-offline-passphrase';
export async function unlock(page, password=pass) {
  await expect(page.getByRole('button',{name:'보관함 열기 · 처음 저장'})).toBeEnabled();
  await page.getByLabel('기기 저장 비밀번호',{exact:true}).fill(password);
  await page.locator('[name="consent"]').check();
  await page.getByRole('button',{name:'보관함 열기 · 처음 저장'}).click();
}
export async function select(page,id,files=[]) {
  await page.getByRole('combobox',{name:'저장할 여행',exact:true}).selectOption(id);
  await page.getByRole('button',{name:'저장할 자료 선택'}).click();
  await expect(page.locator('#offline-save')).toBeVisible();
  for (const file of files) await page.locator(`[name="file"][value="${file.id}"]`).check();
}
export async function save(page) {
  await page.getByRole('button',{name:'선택 내용으로 이 기기에 저장'}).click();
  await expect(page.locator('#offline-status')).toContainText('저장 완료');
}
export async function rawVault(page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('yeomoa-offline-v1');
    const db = await new Promise((resolve,reject) => {request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const tx = db.transaction('vault'), read = tx.objectStore('vault').get('state');
    return new Promise(resolve => {tx.oncomplete=()=>{db.close();resolve(read.result);};});
  });
}

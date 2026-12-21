import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('여행 동선과 비공개 방문 지도, 횟수와 재시도', async ({page,context,baseURL},info)=>{
  const api=context.request;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(new URL(req.url()).origin!==baseURL)errors.push('외부 호출');});
  const token=(await (await api.get('/api/session')).json()).csrf;
  const auth=await api.post('/api/register',{headers:{Origin:baseURL,'X-CSRF-Token':token},
    data:{username:'at-'+randomUUID(),password:randomUUID(),displayName:'지도 테스트'}});
  expect(auth.ok()).toBeTruthy();
  const csrf=(await auth.json()).csrf;
  async function write(path,data,method='POST'){
    const result=await api.fetch(path,{method,data,headers:{Origin:baseURL,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()}});
    expect(result.ok(),path).toBeTruthy();
    return result.json();
  }
  const create=async(name,destination)=>(await write('/api/trips',{name,destination,startDate:null,endDate:null})).trip.id;
  await page.goto('/atlas.html');
  await expect(page.locator('#status')).toContainText('여행을 만들면');
  const first=await create('동해안 <가을> 여행','강원');
  const path='/api/trips/'+first;
  for(const [index,title] of ['서울역','강릉','속초','저녁 <산책>'].entries()){
    await write(path+'/itinerary',{title,day:'2030-10-0'+(index+1),version:index+1,placeId:null,zone:null,localTime:null,durationMinutes:null});
  }
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click();
  const snap=async name=>{
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(process.env.ATLAS_ARTIFACTS)await page.screenshot({path:process.env.ATLAS_ARTIFACTS+'/'+info.project.name+'-'+name+'.png',animations:'disabled'});
  };
  const record=async i=>{
    await page.locator('#panel [data-step="'+i+'"]').click();
    await act('visit');
    await expect(page.locator('#info .visited')).toBeVisible();
  };
  await page.goto('/atlas.html#world');
  await page.reload();
  await expect(page.locator('#info')).toContainText('아직 방문 기록이 없어요');
  await page.goto('/#trip/'+first+'/home');
  await page.locator('.atlas-link').click();
  await expect(page.locator('.trip-name')).toHaveText('동해안 <가을> 여행');
  await expect(page.locator('.pin')).toHaveCount(3);
  await snap('route');
  await page.locator('#panel [data-step="3"]').click();
  await act('locate');
  await page.locator('#where').selectOption('26');
  await page.getByRole('button',{name:'위치만 저장'}).click();
  await expect(page.locator('.pin')).toHaveCount(4);
  await page.reload();
  await expect(page.locator('.pin')).toHaveCount(4);
  await expect(page.locator('.summary')).toContainText('0 / 4');
  await act('past');
  await expect(page.locator('#info')).toContainText('아직 방문 기록이 없어요');
  await act('route');
  await record(0);
  await record(1);
  await record(2);
  await page.locator('#panel [data-step="3"]').click();
  await act('visit');
  await expect(page.locator('#info .visited')).toBeVisible();
  await page.reload();
  await expect(page.locator('.summary')).toContainText('4 / 4');
  await act('past');
  await act('korea');
  await expect(page.locator('#panel [data-code="42"]')).toContainText('1회 여행 · 방문 기록 2건');
  await expect(page.locator('#paper .grade-1')).toHaveCount(3);

  for(const [i,region] of ['42','42','11','USA','USA','CAN','JPN','FRA','AUS'].entries()){
    const id=await create('추억 '+i,'여행지');
    await write('/api/trips/'+id+'/atlas',{sourceKey:'destination',region,visited:true,version:0,revision:'1'},'PUT');
  }
  await page.reload();
  await expect(page.locator('#paper [data-code="42"]')).toHaveClass(/grade-3/);
  await snap('korea');
  await page.locator('#panel [data-code="42"]').click();
  await act('in');
  const transform=await page.locator('#paper g').getAttribute('transform');
  await act('uniform');
  await expect(page.locator('#paper .uniform')).toHaveCount(3);
  await expect(page.locator('#paper g')).toHaveAttribute('transform',transform);
  await expect(page.locator('#info')).toContainText('강원');
  await act('count');
  await act('world');
  await expect(page.locator('#paper [data-code="KOR"]')).toHaveClass(/grade-4/);
  await snap('world');
  if(info.project.name==='mobile'){
    await page.setViewportSize({width:320,height:720});
    await snap('small');
  }
  await page.locator('#panel [data-code="KOR"]').click();
  await act('see');
  await page.getByRole('button',{name:/동해안/}).click();
  await expect(page.locator('.trip-name')).toContainText('동해안');
  await page.locator('#panel [data-step="1"]').click();
  let lost=false;
  await page.route('**/atlas',async route=>{
    if(route.request().method()==='PUT'&&!lost){
      lost=true;
      await route.fetch();
      return route.abort();
    }
    await route.continue();
  });
  await act('visit');
  await act('retry');
  await expect(page.locator('.summary')).toContainText('3 / 4');
  await page.locator('#panel [data-step="2"]').click();
  const marks=(await (await api.get('/api/atlas')).json()).marks;
  const mark=marks.find(m=>m.label==='속초');
  await write(path+'/atlas',{sourceKey:mark.sourceKey,region:null,visited:false,version:mark.version},'PUT');
  await act('visit');
  await expect(page.locator('#status')).toContainText('다른 변경');
  await act('reload');
  await expect(page.locator('.summary')).toContainText('2 / 4');
  await page.goto('/#trips');
  await page.locator('.atlas-link').click();
  await expect(page.locator('#paper [data-code="KOR"]')).toHaveClass(/grade-4/);
  const duplicated=await create('제주 여행','제주도');
  for(const name of ['바다 카페','해변 산책']){
    await write('/api/trips/'+duplicated+'/places',{name,category:'other',address:'제주특별자치도 제주시'});
  }
  await page.goto('/#trip/'+duplicated+'/map');
  await page.locator('.atlas-link').click();
  await page.locator('[data-cluster]').click();
  await page.locator('dialog').getByRole('button',{name:/바다 카페/}).click();
  await expect(page.locator('#info')).toContainText('바다 카페');
  await act('visit');
  await expect(page.locator('#info .visited')).toBeVisible();
  await act('past');
  await act('korea');
  await expect(page.locator('#paper [data-code="49"]')).toHaveClass(/grade-1/);
  expect(errors).toEqual([]);
});

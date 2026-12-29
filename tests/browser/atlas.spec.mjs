import {readFile} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('여행 동선과 비공개 방문 지도, 횟수와 재시도', async ({page,context,baseURL},info)=>{
  test.setTimeout(60000);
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
  const canvas = page.locator('#map');
  const layer = page.locator('#paper g');
  const initial = await layer.getAttribute('transform');
  await canvas.press('=');
  await expect(page.locator('[data-act=out]')).toBeEnabled();
  const zoomed = await layer.getAttribute('transform');
  expect(zoomed).not.toBe(initial);
  await canvas.press('ArrowRight');
  await expect(layer).not.toHaveAttribute('transform', zoomed);
  await act('fit');
  await expect(layer).toHaveAttribute('transform', initial);
  await expect(page.locator('[data-act=out]')).toBeDisabled();
  await page.locator('#panel [data-step="3"]').click();
  await act('locate');
  await page.locator('#where').selectOption('26');
  await page.getByRole('button',{name:'위치만 저장'}).click();
  await expect(page.locator('.pin')).toHaveCount(4);
  await page.reload();
  await expect(page.locator('.pin')).toHaveCount(4);
  await expect(page.locator('.summary')).toContainText('0 / 4');
  await expect(page.locator('[data-act=export]')).toHaveCount(0);
  await act('past');
  await expect(page.locator('#info')).toContainText('아직 방문 기록이 없어요');
  await act('route');
  await record(0);
  await act('export');
  expect(JSON.parse(await downloadVisits(page,'json'))).toEqual({visits:[
    {trip:'동해안 <가을> 여행',tripStart:null,tripEnd:null,country:'대한민국',province:'서울',place:'서울역'}
  ]});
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
  await act('export');
  const only=page.locator('#visit-export [name=only]');
  await expect(only).toBeChecked();
  await only.uncheck();
  await expect(page.locator('#visit-export [type=submit]')).toHaveText('7건 다운로드');
  await only.check();
  await expect(page.locator('#visit-export [type=submit]')).toHaveText('4건 다운로드');
  await snap('export');
  const selected=JSON.parse(await downloadVisits(page,'json')).visits;
  expect(selected).toHaveLength(4);
  expect(selected.every(x=>x.province==='강원')).toBe(true);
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
  await page.locator('[data-act=visit]').press('Enter');
  await expect(page.locator('[data-act=retry]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.summary')).toContainText('3 / 4');
  await expect(page.locator('[data-act=visit]')).toBeFocused();
  await page.locator('#panel [data-step="2"]').click();
  const marks=(await (await api.get('/api/atlas')).json()).marks;
  const mark=marks.find(m=>m.label==='속초');
  await act('export');
  await expect(page.locator('#visit-export [type=submit]')).toHaveText('3건 다운로드');
  await write(path+'/atlas',{sourceKey:mark.sourceKey,region:null,visited:false,version:mark.version},'PUT');
  await page.locator('#visit-export [type=submit]').click();
  await expect(page.locator('#visit-export [role=status]')).toContainText('기록이 바뀌었어요');
  await act('close');
  await act('visit');
  await expect(page.locator('#status')).toContainText('다른 변경');
  await expect(page.locator('[data-act=reload]')).toBeFocused();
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
  const pin = page.locator('[data-cluster]');
  for (const label of [/해변 산책/, /바다 카페/]) {
    await pin.press('Enter');
    await page.locator('dialog').getByRole('button',{name:label}).press('Enter');
    await expect(pin).toBeFocused();
    await expect(pin).toHaveAccessibleName(label);
    await page.keyboard.press('ArrowDown');
    await expect(pin).toBeFocused();
    await page.keyboard.press('=');
    await expect(pin).toBeFocused();
  }
  await expect(page.locator('#info')).toContainText('바다 카페');
  await expect(page.locator('[data-cluster]')).toHaveAccessibleName(/2개 지점 선택, 바다 카페/);
  await act('visit');
  await expect(page.locator('#info .visited')).toBeVisible();
  await act('past');
  await act('korea');
  await expect(page.locator('#paper [data-code="49"]')).toHaveClass(/grade-1/);
  expect(errors).toEqual([]);
});

async function downloadVisits(page,format){
  await expect(page.locator('#visit-export [type=submit]')).toBeEnabled();
  await page.locator('#visit-export [value='+format+']').check();
  const [file]=await Promise.all([
    page.waitForEvent('download'),
    page.locator('#visit-export [type=submit]').click()
  ]);
  expect(file.suggestedFilename()).toMatch(new RegExp('^Yeomoa-방문기록-.*\\.'+format+'$'));
  return readFile(await file.path(),'utf8');
}

test('내보내기 범위, 원문, 통신 실패, 취소, 계정 변경',async ({page,isMobile})=>{
  // A deterministic substitute complements the live visits in the map flow.
  const trip={id:'local-id',name:'=1+2,"여행"',startDate:'2031-01-02',endDate:'2031-01-03'};
  const point={tripId:trip.id,version:1,visited:true};
  const data={userId:'current',trips:[trip],marks:[
    {...point,sourceKey:'one',region:'11',label:'@서울, "숲"'},
    {...point,sourceKey:'two',region:'11',label:'@서울, "숲"'},
    {...point,sourceKey:'three',region:'JPN',label:'교토'},
    {...point,sourceKey:'four',region:'42',label:'미방문',visited:false}
  ]};
  let outcome='ok',downloads=0;
  page.on('download',()=>downloads++);
  await page.route('/api/session',r=>r.fulfill({json:{user:{id:'current'}}}));
  await page.route('/api/atlas',async r=>{
    if(outcome==='retry')return r.abort();
    if(outcome==='wait')return r.fulfill({json:await delayed});
    return r.fulfill({json:outcome==='account'?{...data,userId:'other'}:data});
  });
  if(isMobile)await page.setViewportSize({width:320,height:680});
  await page.goto('/atlas.html');
  const open=()=>page.locator('[data-act=export]').click();
  const submit=page.locator('#visit-export [type=submit]');
  await open();
  await expect(submit).toHaveText('3건 다운로드');
  const csv=await downloadVisits(page,'csv');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  const lines=csv.split('\r\n');
  expect(lines).toHaveLength(5);
  expect(lines[1]).toBe(`"'=1+2,""여행""","2031-01-02","2031-01-03","대한민국","서울","'@서울, ""숲"""`);
  expect(lines[2]).toBe(lines[1]);
  expect(lines[3]).toContain('"일본","","교토"');
  await page.locator('[data-act=korea]').click();
  await open();
  await expect(submit).toHaveText('2건 다운로드');
  outcome='retry';
  await submit.click();
  await expect(page.locator('#visit-export [role=status]')).toContainText('다시 시도');
  outcome='ok';
  const json=JSON.parse(await downloadVisits(page,'json'));
  const record={trip:trip.name,tripStart:trip.startDate,tripEnd:trip.endDate,country:'대한민국',province:'서울',place:'@서울, "숲"'};
  expect(json).toEqual({visits:[record,record]});

  let release;
  const delayed=new Promise(resolve=>{release=resolve;});
  await open();
  await expect(submit).toBeEnabled();
  outcome='wait';
  const requested=page.waitForRequest('**/api/atlas');
  await submit.click();
  await requested;
  await page.locator('[data-act=close]').click();
  release(data);
  await expect(page.locator('dialog')).not.toBeVisible();
  outcome='ok';
  await open();
  await expect(submit).toBeEnabled();
  outcome='account';
  await submit.click();
  await expect(page.locator('#status')).toContainText('접근할 수 없어요');
  outcome='ok';
  await page.reload();
  await expect(page.locator('[data-act=export]')).toBeVisible();
  outcome='account';
  await open();
  await expect(page.locator('#status')).toContainText('접근할 수 없어요');
  await expect(page.locator('.visit-preview')).toHaveCount(0);
  await expect(page.locator('#points > *, #paper > *')).toHaveCount(0);
  expect(downloads).toBe(2);
});

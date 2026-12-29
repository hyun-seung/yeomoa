'use strict';

const paths={
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16M15 5v16',
 globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
 reset:'M3 11a9 9 0 1 1 3 8M3 4v7h7',plus:'M5 12h14M12 5v14',minus:'M5 12h14',fit:'M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 close:'M6 6l12 12M18 6L6 18',down:'M6 9l6 6 6-6',next:'M9 6l6 6-6 6',arrow:'M4 12h16m-6-6 6 6-6 6',check:'M4 12l5 5L20 6',
 pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 mountain:'M2 19 9 6l5 9 3-5 5 9ZM6 12l3 2 3-2',
 wave:'M2 7q2 3 5 0t5 0 5 0 5 0 M2 12q2 3 5 0t5 0 5 0 5 0M2 17q2 3 5 0t5 0 5 0 5 0'
};
const icon=(n,cls='')=>'<svg class="ico '+cls+'" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[n]+'"/></svg>';
const $=id=>document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
const dialog = document.querySelector('dialog');
const regions = globalThis.createYeomoaAtlasRegions(geography.countries);
const {provinces, nameOf, countryCode} = regions;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const main=document.querySelector('main');
let mode='world', trips=[], marks=[], rows=[], trip, actor, csrf;
globalThis.watchYeomoaStandalone(() => ({id:actor, csrf}));
let step=0,region='',timer,busy=false;
let byCount=true;
const grades=['1회','2회','3회','4회 이상'];
const shade=r=>byCount?'grade-'+Math.min(r.ids.size,grades.length):'uniform';
const byFrequency=(a,b)=>b.ids.size-a.ids.size||b.visits.length-a.visits.length;
function legend(){
  if(isTrip())return '<span class="done"><i class="dot"></i>방문</span><span><i class="dot"></i>예정</span><span>점선은 일정 순서</span>';
  if(!byCount)return '<span><i class="swatch uniform"></i>다녀온 곳</span><span><i class="swatch blank"></i>기록 없음</span>';
  return grades.map((label,i)=>`<span><i class="swatch grade-${i+1}"></i>${label}</span>`).join('');
}

const isTrip=()=>mode==='route';
const korea=()=>mode==='korea';
const groups = () => regions.groupVisits(marks, korea());
const viewport = globalThis.createYeomoaAtlasMap({
  $, icon, esc, geography, regions,
  getScene: () => !trip || main.hidden ? null : {
    mode, trip, rows, step, region, byCount, shade, groups: groups(),
  },
});

function dates(t){return t.startDate?t.startDate+' – '+t.endDate:'날짜 미정';}

function header(){
  document.body.dataset.mode=mode;
  $('back').href=isTrip()?'/#trip/'+encodeURIComponent(trip.id)+'/home':'/#trips';
  $('back').textContent=isTrip()?'여행 요약으로':'내 여행으로';
  const g=groups();
  for(const el of document.querySelectorAll('nav button')){
    if(el.dataset.act===(isTrip()?'route':'past'))el.setAttribute('aria-current','page');
    else el.removeAttribute('aria-current');
  }
  $('intro').innerHTML=isTrip()?`
    <div class="ticket ${/도쿄|tokyo/i.test(trip.destination)?'':'other'}"><div class="over">${esc(trip.destination)}</div>
      <h1><button class="trip-name" data-act="pick" aria-haspopup="dialog">${esc(trip.name)}${icon('down')}</button></h1>
      <p>${esc(dates(trip))}</p></div>
    <div class="summary"><span>방문 완료 &nbsp;<b>${rows.filter(r=>r.visited).length} / ${rows.length}</b></span>
    <div class="progress">${rows.map(r=>'<i class="'+(r.visited?'filled':'')+'"></i>').join('')}</div></div>`:
    `<div class="history"><div class="over">MY TRAVEL MAP</div><h1>내 여행 기록</h1>
    <div class="tabs">${[['world','세계'],['korea','대한민국']].map(([id,name])=>`<button data-act="${id}" class="${mode===id?'on':''}" aria-pressed="${mode===id}">${name}</button>`).join('')}</div>
    <div class="stats"><span><b>${g.length}</b>${korea()?'개 시도':'개국'}</span><span><b>${g.reduce((n,r)=>n+r.visits.length,0)}</b>건 방문</span></div>
    <div class="palette" role="group" aria-label="지도 색상 기준">
      <span>지도 색상</span>
      <button data-act="uniform" aria-pressed="${!byCount}"><i class="swatch uniform"></i>방문 여부</button>
      <button data-act="count" aria-pressed="${byCount}"><i class="swatch ramp"></i>여행 횟수</button>
    </div></div>`;
  $('key').innerHTML=legend();
}

function renderPanel(){
  const g=groups();
  if(byCount)g.sort(byFrequency);
  const content=isTrip()?rows.map((r,i)=>`<li><button class="row ${i===step?'active':''} ${r.visited?'done':''}" data-step="${i}" aria-pressed="${step===i}">
    <span class="n">${i+1}</span><span><strong>${esc(r.label)}</strong><small>${esc(r.detail)} · ${nameOf(r.code)}</small></span>
    ${r.visited?'<span class="pill">방문 완료</span>':icon('next')}</button></li>`).join(''):
    g.map(r=>`<li><button class="row ${region===r.code?'active':''}" data-code="${r.code}" aria-pressed="${region===r.code}">
    <span class="flag-icon"><i class="swatch ${shade(r)}"></i></span><span><strong>${esc(r.name)}</strong>
    <small>${r.ids.size}회 여행 · 방문 기록 ${r.visits.length}건</small></span>${icon('next')}</button></li>`).join('');
  $('panel').innerHTML=`<div class="between"><h2>${isTrip()?'여행 지점':korea()?'다녀온 지역':'다녀온 나라'}</h2>
    <small>${isTrip()?'전체 '+rows.length+'곳':byCount?'여행 횟수순':'직접 표시한 곳'}</small></div><ol>${content||'<li class="empty">여행 동선에서 다녀온 곳을 표시해 주세요.</li>'}</ol>
    <div class="bottom">
      ${(isTrip()?rows.some(r=>r.visited):g.length)?`<button data-act="export">${icon('download')} 기록 내보내기</button>`:''}
      <button data-act="${isTrip()?'past':'route'}">${isTrip()?'내 여행 기록 보기':'여행 동선 보기'} ${icon('arrow')}</button></div>`;
  const active=document.querySelector('.row.active');
  if(active){
    const list=active.closest('ol');
    if(list.scrollHeight>list.clientHeight)list.scrollTop=Math.max(0,active.offsetTop-list.offsetTop-76);
  }
}
function card(){
  if(isTrip()){
    const r=rows[step];
    $('info').innerHTML=`<div class="card"><div class="thumb">${icon('pin')}</div><div><small>${esc(r.detail)} · ${nameOf(r.code)}</small>
      <strong>${esc(r.label)}</strong>${r.visited?'<p>나만 보는 기록</p>':'<button class="edit-location" data-act="locate">'+(r.code?'위치 변경':'위치 지정')+'</button>'}</div>
      <button class="${r.visited?'visited':''}" data-act="visit" aria-pressed="${r.visited}">${icon(r.visited?'check':'plus')}${r.visited?'방문 완료':'다녀왔어요'}</button></div>`;
  }else{
    const pool=groups(),g=pool.find(r=>r.code===region);
    const best=pool.sort(byFrequency)[0];
    const message=best?`<div class="card"><div class="thumb">${icon('map')}</div><div><small>가장 많이 찾은 ${korea()?'지역':'나라'}</small><strong>${best.name} · ${best.ids.size}회 여행</strong><p>방문 기록 ${best.visits.length}건</p></div><button data-code="${best.code}">지도에서 보기</button></div>`:
      '<div class="card"><div><strong>아직 방문 기록이 없어요</strong><p>다녀온 곳을 직접 표시해 보세요.</p></div><button data-act="route">여행 선택</button></div>';
    $('info').innerHTML=g?`<div class="card"><div class="thumb">${icon(korea()?'pin':'globe')}</div><div>
      <small>${g.ids.size}회 여행 · 방문 기록 ${g.visits.length}건</small><strong>${g.name}</strong><p>${esc([...g.places].join(' · '))}</p></div>
      <button data-act="see">여행 보기${icon('next')}</button></div>`:message;
  }
}
function openDialog(title,html){
  $('picker').innerHTML=`<div class="between"><h2 id="pick-title">${esc(title)}</h2><button class="round" data-act="close" aria-label="닫기">${icon('close')}</button></div>`+html;
  if(!dialog.open)dialog.showModal();
  $('picker').scrollTop=0;
}
// Keep internal comparison keys separate from the fields written to a file.
function visitSnapshot(data,scope){
  const available=new Map(data.trips.map(t=>[t.id,t]));
  const versions=[],visits=[];
  for(const mark of data.marks){
    const t=available.get(mark.tripId);
    if(!mark.visited||!t)continue;
    if(scope.tripId&&scope.tripId!==t.id)continue;
    if(scope.domestic&&!provinces[mark.region])continue;
    const country=countryCode(mark.region);
    if(scope.area&&scope.area!==(scope.domestic?mark.region:country))continue;
    versions.push([t.id,mark.sourceKey,mark.version]);
    visits.push({
      trip:t.name,tripStart:t.startDate,tripEnd:t.endDate,
      country:nameOf(country),province:provinces[mark.region]?.[0]??null,place:mark.label
    });
  }
  return {versions,visits};
}

function visitFile(visits,format){
  if(format==='json'){
    return new Blob([JSON.stringify({visits},null,2)+'\n'],{type:'application/json;charset=utf-8'});
  }
  const cell=value=>{
    const text=String(value??'');
    // Quoting alone still allows spreadsheet applications to interpret formulas.
    const prefix=/^[\s\p{Cf}]*[=+@＝＋－＠-]/u.test(text)?"'":'';
    return '"'+prefix+text.replaceAll('"','""')+'"';
  };
  const lines=visits.map(v=>[v.trip,v.tripStart,v.tripEnd,v.country,v.province,v.place].map(cell).join(','));
  return new Blob(['\uFEFF여행 이름,여행 시작일,여행 종료일,국가·지역,국내 시도,방문 장소\r\n',lines.join('\r\n'),'\r\n'],
    {type:'text/csv;charset=utf-8'});
}

function exportVisits(){
  const scope={tripId:isTrip()?trip.id:null,domestic:korea(),area:''};
  const area=isTrip()?'':region;
  const title=korea()?'대한민국 전체':'세계 전체';
  openDialog('방문 기록 내보내기',`
    <form id="visit-export">
      <div class="visit-preview">
        <strong></strong>
        <ol aria-label="저장할 방문 기록" tabindex="0"></ol>
      </div>
      ${area?`<label><input type="checkbox" name="only" checked> ${esc(nameOf(area))}만 내보내기</label>`:''}
      <fieldset><legend>파일 형식</legend>
        <label><input type="radio" name="format" value="csv" checked>CSV <small>엑셀용</small></label>
        <label><input type="radio" name="format" value="json">JSON <small>원문 보관용</small></label>
      </fieldset>
      <p>내가 방문 완료로 표시한 장소와 여행 이름·기간이 저장돼요. 파일을 공유할 때 주의하세요.</p>
      <div role="status"></div>
      <button type="submit" class="primary">${icon('download')} <span></span></button>
    </form>`);
  const form=$('visit-export');
  const button=form.querySelector('button'),message=form.querySelector('[role=status]');
  const controls=form.querySelectorAll('input');
  let snapshot,source;
  function preview(){
    scope.area=form.elements.only?.checked?area:'';
    snapshot=visitSnapshot(source,scope);
    const count=snapshot.visits.length;
    form.querySelector('strong').textContent=scope.tripId?source.trips.find(t=>t.id===scope.tripId).name:
      scope.area?nameOf(scope.area):title;
    form.querySelector('ol').innerHTML=snapshot.visits.map(v=>
      `<li><b>${esc(v.place)}</b><small>${esc(v.province||v.country)}${scope.tripId?'':' · '+esc(v.trip)}</small></li>`).join('');
    button.querySelector('span').textContent=count+'건 다운로드';
    button.disabled=!count;
    message.textContent=count?'':'저장할 방문 기록이 없어요. 지도를 새로고침해 주세요.';
  }
  if(area)form.elements.only.onchange=preview;
  const controller=new AbortController();
  dialog.addEventListener('close',()=>{controller.abort();form.remove();},{once:true});
  const active=()=>dialog.open&&form.isConnected&&!controller.signal.aborted&&!main.hidden;
  async function checkRecords(){
    const format=form.elements.format.value;
    if(!source)button.querySelector('span').textContent='목록 확인 중';
    button.disabled=true;
    controls.forEach(el=>el.disabled=true);
    message.textContent='최신 방문 기록을 확인하고 있어요.';
    try{
      const latest=await request('/api/atlas',null,null,controller.signal);
      if(!active())return;
      if(!actor||latest.userId!==actor||(scope.tripId&&!latest.trips.some(t=>t.id===scope.tripId))){
        fail({status:403});return;
      }
      if(!source){
        source=latest;
        controls.forEach(el=>el.disabled=false);
        preview();
        return;
      }
      const fresh=visitSnapshot(latest,scope);
      if(JSON.stringify(fresh)!==JSON.stringify(snapshot)){
        message.innerHTML='방문 기록이 바뀌었어요. 최신 목록을 확인해 주세요. '+retryLink;
        button.hidden=true;
        return;
      }
      const a=document.createElement('a');
      a.download='Yeomoa-방문기록-'+new Intl.DateTimeFormat('sv-SE').format(new Date())+'.'+format;
      a.href=URL.createObjectURL(visitFile(fresh.visits,format));
      try{a.click();}finally{setTimeout(()=>URL.revokeObjectURL(a.href),30000);}
      dialog.close();
      say(fresh.visits.length+'건 다운로드를 요청했어요.');
    }catch(error){
      if(!active())return;
      if([401,403,404].includes(error.status)){fail(error);return;}
      message.textContent='저장하지 못했어요. 연결 상태를 확인한 뒤 다시 시도해 주세요.';
      if(source)controls.forEach(el=>el.disabled=false);
      else button.querySelector('span').textContent='목록 다시 불러오기';
      button.disabled=false;
    }
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!button.disabled&&active())void checkRecords();
  };
  void checkRecords();
}

function picker(only){
  const record=only?groups().find(r=>r.code===region):null;
  openDialog(record?record.name+' 여행 기록':'여행 선택',trips.map((t,i)=>record&&!record.ids.has(t.id)?'':
    `<button class="row" data-trip="${i}"><span class="flag-icon">${icon('map')}</span><span><strong>${esc(t.name)}</strong><small>${esc(dates(t))}</small></span>${icon(t.id===trip?.id&&!only?'check':'next')}</button>`).join(''));
}
function chooseLocation(visit=false){
  const options=table=>Object.keys(table).filter(code=>code!=='KOR').sort((a,b)=>nameOf(a).localeCompare(nameOf(b),'ko'))
    .map(code=>`<option value="${code}" ${code===rows[step].code?'selected':''}>${esc(nameOf(code))}</option>`).join('');
  openDialog(visit?'방문 지역 선택':'일정 위치 지정',`<p>${visit?"방문 기록은 나만 볼 수 있어요.":"위치만 지정하면 여행 횟수에 포함되지 않아요. 나만 보는 지도에 표시돼요."}</p>
    <form id="record" data-visit="${visit}"><label>시도 또는 국가<select required id="where">
    <option value="">지역을 선택하세요</option><optgroup label="대한민국">${options(provinces)}</optgroup>
    <optgroup label="해외">${options(geography.countries)}</optgroup></select></label>
    <button class="primary">${visit?"다녀왔어요":"위치만 저장"}</button></form>`);
  $('where').focus();
}

function render(){
  header();renderPanel();card();viewport.paint();
}
function say(message){
  clearTimeout(timer);$('announce').textContent=message;
  timer=setTimeout(()=>$('announce').textContent='',2300);
}
function changeMode(target){
  mode=target;region='';viewport.reset();
  history.replaceState(null,'',isTrip()?'#trip/'+trip.id:'#'+mode);say('');render();
  if(window.innerWidth<=815)window.scrollTo({top:0,behavior:'instant'});
}
function status(message,action=''){
  main.hidden=true;dialog.close();
  $('status').hidden=false;
  $('status').innerHTML='<h1>'+esc(message)+'</h1>'+action;
}
const retryLink='<button class="primary" data-act="reload">다시 불러오기</button>';
const home='<a class="primary" href="/#trips">내 여행으로</a>';
async function request(url,body,key,signal){
  const timeout = AbortSignal.timeout(body ? 75000 : 20000);
  const response=await fetch(url,{signal:signal ? AbortSignal.any([signal, timeout]) : timeout,cache:'no-store',...(body?{
    method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':key},
    body:JSON.stringify(body)
  }:{})});
  const data=await response.json();
  if(!response.ok)throw Object.assign(new Error(data.error?.message||'요청을 처리하지 못했어요.'),{status:response.status});
  if(data.userId&&data.userId!==actor)throw Object.assign(new Error('다른 계정으로 로그인했어요.'),{status:401});
  return data;
}
function fail(error){
  if([401,403,404].includes(error.status)){
    trips=[];marks=[];rows=[];actor=trip=null;
    viewport.reset();
    for(const id of ['intro','panel','info','points','paper','picker'])$(id).replaceChildren();
    status('여행에 접근할 수 없어요. 로그인과 참여 상태를 확인해 주세요.',home);
  }else status('여행 지도를 불러오지 못했어요.',retryLink);
}
async function loadTrip(t,selectedKey){
  busy=true;status('여행 지점을 불러오는 중이에요.');
  try{
    const data=await request('/api/trips/'+encodeURIComponent(t.id)+'/atlas');
    trip=t;rows=regions.makeRows(data.points, marks, trip.id);
    step=Math.max(0,rows.findIndex(p=>p.sourceKey===selectedKey));
    main.hidden=false;$('status').hidden=true;
    changeMode('route');
    if(selectedKey && !main.inert && document.activeElement === document.body)
      document.querySelector('[data-act=visit]')?.focus({preventScroll:true});
  }catch(error){fail(error);}
  finally{busy=false;}
}
async function start(){
  busy=true;
  try{
    const session=await request('/api/session');
    if(!session.user){status('로그인 후 여행 기록을 볼 수 있어요.',home);return;}
    actor=session.user.id;csrf=session.csrf;
    const data=await request('/api/atlas');
    trips=data.trips;marks=data.marks;
    if(!trips.length){status('여행을 만들면 여기에 동선이 표시돼요.',home);return;}
    if(location.hash.startsWith('#trip/')){
      const t=trips.find(t=>'#trip/'+t.id===location.hash);
      if(!t){status('이 여행을 열 수 없어요.',home);return;}
      await loadTrip(t);return;
    }
    trip=trips[0];main.hidden=false;$('status').hidden=true;
    changeMode(location.hash==='#korea'?'korea':'world');
  }catch(error){fail(error);}
  finally{busy=false;}
}

let pending;
async function save(regionCode,again=false,visited=!!regionCode){
  if(busy)return;
  const row=rows[step];
  if(!again)pending={key:crypto.randomUUID(),body:{sourceKey:row.sourceKey,region:regionCode,visited,version:row.version,revision:row.revision}};
  busy=true;main.inert=true;
  dialog.close();say('방문 기록을 저장하고 있어요.');
  try{
    await request('/api/trips/'+encodeURIComponent(trip.id)+'/atlas',pending.body,pending.key);
    const data=await request('/api/atlas');
    marks=data.marks;trips=data.trips;
    if(!trips.some(t=>t.id===trip.id))throw Object.assign(new Error(),{status:404});
    const confirmed=pending.body.visited;
    pending=null;
    await loadTrip(trip,row.sourceKey);
    if(!main.hidden){
      say(confirmed?'내 방문 기록에 저장했어요.':regionCode?'내 지도에 위치를 지정했어요.':'방문 표시를 취소했어요.');
    }
  }catch(error){
    say('');
    if([401,403,404].includes(error.status))fail(error);
    else if(error.status===409){
      pending=null;
      status('다른 변경이 먼저 저장됐어요. 최신 기록을 확인해 주세요.',retryLink);
    }else{
      status('저장 결과를 확인하지 못했어요.','<button class="primary" data-act="retry">같은 요청 재시도</button> '+retryLink);
    }
  }finally{
    main.inert=false;
    busy=false;
    // The visit button cannot receive focus while its parent is inert.
    if (document.activeElement === document.body) {
      if (main.hidden) $('status').querySelector('button,a')?.focus();
      else main.querySelector('[data-act=visit]')?.focus({preventScroll:true});
    }
  }
}

document.addEventListener('submit',e=>{
  if(e.target.id!=='record')return;
  e.preventDefault();save($('where').value,false,e.target.dataset.visit==='true');
});
document.addEventListener('click',e=>{
  if(viewport.suppressClick()||busy)return;
  const el=e.target.closest('[data-act],[data-code],[data-trip],[data-step],[data-cluster]');
  if(!el)return;
  const d=el.dataset;
  if(d.act==='reload'){location.reload();return;}
  if(d.act==='retry'&&pending){save(pending.body.region,true);return;}
  if(main.hidden)return;
  if(d.trip!==undefined){
    const next=trips[Number(d.trip)];
    const selected=groups().find(r=>r.code===region)?.visits.find(v=>v.tripId===next.id);
    loadTrip(next,selected?.sourceKey);return;
  }
  if(d.cluster!==undefined){
    const indices=viewport.cluster(Number(d.cluster));
    openDialog('같은 위치의 지점',indices.map(i=>
      `<button class="row" data-step="${i}"><span class="n">${i+1}</span><span><strong>${esc(rows[i].label)}</strong><small>${esc(rows[i].detail)} · ${rows[i].visited?'방문 완료':'예정'}</small></span></button>`).join(''));
    return;
  }
  if(d.step!==undefined||d.code){
    if(dialog.open)dialog.close();
    say('');
    const area=el.closest('#panel')?'#panel':'#points';
    const key=isTrip()?Number(d.step):d.code;
    if(isTrip())step=key;else region=key;
    viewport.center(key);renderPanel();card();viewport.paint();
    if(e.detail===0){
      // The selected button can be a single point, a grouped pin or a region.
      const selected = document.querySelector(area+' [aria-pressed="true"]');
      (selected || $('map')).focus({preventScroll:true});
    }else if(area==='#panel'&&window.innerWidth<=815)document.querySelector('.canvas').scrollIntoView({block:'center'});
    return;
  }
  switch(d.act){
    case 'route':if(rows.length)changeMode('route');else picker(false);break;
    case 'past':changeMode('world');break;
    case 'uniform':case 'count':
      byCount=d.act==='count';
      header();renderPanel();viewport.paint();
      document.querySelector('.palette [aria-pressed=true]').focus({preventScroll:true});
      break;
    case 'world':case 'korea':changeMode(d.act);document.querySelector('.tabs .on').focus({preventScroll:true});break;
    case 'export':exportVisits();break;
    case 'pick':picker(false);break;
    case 'see':picker(true);break;
    case 'close':dialog.close();break;
    case 'in':viewport.magnify(1.45);break;
    case 'out':viewport.magnify(1/1.45);break;
    case 'fit':viewport.fit();break;

    case 'locate':chooseLocation();break;
    case 'visit':{
      const row=rows[step];
      if(row.visited)save(null);
      else if(!row.code||row.code==='KOR')chooseLocation(true);
      else save(row.code);
      break;
    }
  }
});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
window.addEventListener('pagehide',()=>{main.hidden=true;dialog.close();});
start();

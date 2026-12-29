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
const paper=$('paper'), points=$('points'), map=$('map'), dialog=document.querySelector('dialog');

const provinces = {
  '11':['서울',126.98,37.56], '26':['부산',129.07,35.17], '27':['대구',128.6,35.87],
  '28':['인천',126.69,37.46], '29':['광주',126.85,35.16], '30':['대전',127.38,36.35],
  '31':['울산',129.31,35.54], '41':['경기',127.4,37.4], '42':['강원',128.35,37.72],
  '43':['충북',127.86,36.8], '44':['충남',126.82,36.58], '45':['전북',127.14,35.75],
  '46':['전남',126.99,34.92], '47':['경북',128.85,36.36], '48':['경남',128.12,35.34],
  '49':['제주',126.55,33.38], '50':['세종',127.28,36.5]
};
const locations={...geography.countries,...provinces};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nameOf=code=>locations[code]?.[0]||'위치 미정';
const anchor=code=>locations[code].slice(1,3);
const countryCode=code=>provinces[code]?'KOR':code;
const main=document.querySelector('main');
let mode='world', trips=[], marks=[], rows=[], trip, actor, csrf;
globalThis.watchYeomoaStandalone(() => ({id:actor, csrf}));
let step=0,region='',zoom=1,shiftX=0,shiftY=0,timer,busy=false;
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
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

// City centres are indicative. Only a user-confirmed region code is written.
const cities = [
  ['42','강릉',128.9,37.75],['42','속초',128.59,38.21],['42','춘천',127.73,37.88],
  ['47','경주',129.22,35.84],['47','포항',129.34,36.02],['47','안동',128.73,36.56],
  ['45','전주',127.15,35.82],['45','군산',126.74,35.97],['46','여수',127.66,34.76],
  ['46','목포',126.39,34.81],['46','순천',127.49,34.95],['48','통영',128.44,34.85],
  ['48','거제',128.62,34.88],['48','창원',128.68,35.23],['41','수원',127.03,37.27],
  ['41','가평',127.51,37.83],['44','천안',127.15,36.81],['43','청주',127.49,36.64],
  ['49','서귀포',126.56,33.25],['49','애월',126.32,33.46],['49','성산일출봉',126.94,33.46],
  ['JPN','도쿄|tokyo|東京',139.77,35.68],['JPN','요코하마',139.64,35.46],['JPN','가마쿠라',139.5,35.31],
  ['JPN','하코네',139.03,35.2],['JPN','교토|kyoto',135.77,35.01],['JPN','오사카|osaka',135.5,34.69],
  ['JPN','후쿠오카',130.4,33.59],['JPN','삿포로',141.35,43.06],['FRA','파리|paris',2.35,48.86],
  ['GBR','런던|london',-.13,51.51],['USA','뉴욕|new york',-74,40.71],['USA','하와이',-157.86,21.31],
  ['USA','로스앤젤레스',-118.24,34.05],['USA','샌프란시스코',-122.42,37.77],['ITA','로마',12.49,41.9],
  ['ESP','바르셀로나',2.17,41.39],['ESP','마드리드',-3.7,40.42],['AUS','시드니',151.21,-33.86],
  ['TWN','타이베이',121.56,25.04],['THA','방콕',100.5,13.75],['VNM','다낭',108.2,16.05],
  ['VNM','하노이',105.85,21.03],['IDN','발리',115.2,-8.41]
];
const aliases = new Map();
for(const [code,[name,x,y,en]] of Object.entries(locations)){
  for(const term of [name,en].filter(Boolean))aliases.set(term.toLowerCase(),{code,x,y});
}
for(const [term,code] of Object.entries({서울특별시:'11',부산광역시:'26',대구광역시:'27',인천광역시:'28',광주광역시:'29',대전광역시:'30',울산광역시:'31',세종특별자치시:'50',경기도:'41',강원도:'42',강원특별자치도:'42',충청북도:'43',충청남도:'44',전라북도:'45',전북특별자치도:'45',전라남도:'46',경상북도:'47',경상남도:'48',제주도:'49',제주특별자치도:'49',seoul:'11',busan:'26',jeju:'49',한국:'KOR',대만:'TWN',usa:'USA'})){
  const [x,y]=anchor(code);aliases.set(term,{code,x,y});
}
for(const [code,terms,x,y] of cities)for(const term of terms.split('|'))aliases.set(term,{code,x,y,city:true});
function locate(text){
  const value=(text||'').toLowerCase().trim();
  if(aliases.has(value))return aliases.get(value);
  const matches=value.split(/[^\p{L}]+/u).map(word=>aliases.get(word)||aliases.get(word.replace(/(역|시|공항)$/,''))).filter(Boolean);
  const local=matches.filter(p=>p.city||provinces[p.code]);
  if(new Set(matches.map(p=>countryCode(p.code))).size>1||new Set(local.map(p=>p.code)).size>1)return null;
  return local.find(p=>p.city)||local[0]||matches[0];
}

function groups(){
  const result=new Map();
  for(const mark of marks){
    if(!mark.visited || korea()&&!provinces[mark.region])continue;
    const code=korea()?mark.region:countryCode(mark.region);
    if(!result.has(code))result.set(code,{code,name:nameOf(code),ids:new Set(),places:new Set(),visits:[]});
    const r=result.get(code);
    r.ids.add(mark.tripId);r.places.add(mark.label);r.visits.push(mark);
  }
  return [...result.values()];
}

function dates(t){return t.startDate?t.startDate+' – '+t.endDate:'날짜 미정';}
function makeRows(points){
  const mine=marks.filter(m=>m.tripId===trip.id);
  const saved=new Map(mine.map(m=>[m.sourceKey,m]));
  const live=new Set(points.map(p=>p.sourceKey));
  const archived=mine.filter(m=>m.visited&&!live.has(m.sourceKey)).map(m=>({...m,section:3}));
  return [...points.filter(p=>p.section!==2||points.length===1||saved.get(p.sourceKey)?.region),...archived].map(p=>{
    const mark=saved.get(p.sourceKey);
    const guess=locate(p.hint)||locate(p.label);
    const code=mark?.region||guess?.code;
    const coords=code&&(guess?.code===code?[guess.x,guess.y]:anchor(code));
    return {...p,code,coords,visited:!!mark?.visited,version:mark?.version||0,
      label:mark?.visited?mark.label:p.label,detail:p.day||['일정','저장 장소','여행지','이전 방문'][p.section]};
  });
}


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

const backdrop=[
 ['사이타마',139.65,35.87],['나리타',140.32,35.78],['지바',140.12,35.61],['기사라즈',139.917,35.38],['하치오지',139.34,35.655],['고후',138.57,35.67],
 ['야마나시현',138.74,35.82,1],['가나가와현',139.205,35.415,1],['시즈오카현',138.56,35.14,1],['시즈오카',138.39,34.97],['아타미',139.07,35.09],['도쿄만',139.817,35.482,2],['사가미만',139.397,35.104,2],['태평양',140.37,34.95,2],['후지산',138.728,35.363,3],
 ['대전',127.38,36.35],['대구',128.6,35.87],['청주',127.49,36.64],['광주',126.89,35.1],['원주',127.95,37.34],['수원',127.028,37.26],['안동',128.73,36.56],['춘천',127.73,37.88],['전주',127.16,35.82],['부산',129.07,35.14],['서해',124.8,36.18,2],['동해',130.52,36.71,2],['남해',128.3,33.95,2],['한라산',126.53,33.36,3]
];
const path=(shape,cls,attr='')=>'<path class="'+cls+'" d="'+shape+'" '+attr+' />';
let baseId='',bounds;
function paint(){
  const w=map.clientWidth,h=map.clientHeight,small=w<530;
  if(!w||!h||!trip||main.hidden)return;
  const g=groups(),world=mode==='world';
  const located=rows.filter(r=>r.coords);
  const destination=locate(trip.destination);
  if(!located.length&&destination)located.push({code:destination.code,coords:[destination.x,destination.y]});
  const domestic=located.length&&located.every(r=>provinces[r.code]);
  const tokyo=located.length&&located.every(r=>r.coords[0]>137&&r.coords[0]<141&&r.coords[1]>34&&r.coords[1]<37);
  const detailed=korea()||isTrip()&&(domestic||tokyo);
  let cx=0,cy=13,aspect=.87,scale=Math.min((w-24)/360/aspect,(h-160)/148);
  if(isTrip()&&located.length){
    const xs=located.map(r=>r.coords[0]),ys=located.map(r=>r.coords[1]);
    const [x1,x2,y1,y2]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
    cx=(x1+x2)/2;cy=(y1+y2)/2;
    aspect=Math.cos(cy*Math.PI/180);
    const margin=small?Math.min(140,w*.41):Math.min(244,w*.35);
    const minSpan=detailed ? 0.8 : 8;
    scale=Math.min((w-margin)/Math.max(minSpan,x2-x1)/aspect,(h-(small?224:302))/Math.max(minSpan,y2-y1));
  }else if(korea()){
    cx=127.74;cy=35.925;aspect=.806;
    scale=Math.min((w-68)/(6.9*aspect),(h-(small?156:193))/5.8);
  }
  map.classList.toggle('zoomed',zoom>1);scale*=zoom;
  const sx=scale*aspect,sy=scale;
  const baseY=h/2-(small?20:34);
  const x0=w/2+shiftX-cx*sx,y0=baseY+shiftY+cy*sy;
  const xy=(lon,lat)=>[x0+lon*sx,y0-lat*sy];
  const clusters=new Map();
  if(isTrip())rows.forEach((row,i)=>{
    if(!row.coords)return;
    const key=row.coords.join(',');
    if(!clusters.has(key))clusters.set(key,[]);
    clusters.get(key).push(i);
  });
  const representative=indices=>indices.includes(step)?step:indices[0];
  const pins=isTrip()?[...clusters.values()].map(indices=>{
    const i=representative(indices),r=rows[i];
    const label=r.label.length>10?r.label.slice(0,9)+'…':r.label;
    return [...r.coords,['above','after','before','below'][i%4],label,i,indices];
  }):
    g.map(r=>[...anchor(r.code),['11','29','45','49'].includes(r.code)?'before':'after',r.name,r.code]);
  const id=[mode,trip.id,region,byCount,detailed].join(':');
  if(baseId!==id){
    baseId=id;
    const areas=table=>Object.entries(table).map(([code,d])=>{
      const entry=g.find(r=>r.code===code);
      return entry&&!isTrip()?path(d,'area hit '+shade(entry)+(code===region?' selected':''),'data-code="'+code+'"'):path(d,isTrip()?'land':'area');
    }).join('');
    let shapes='';
    if(detailed){
      shapes=path(geography.context,'land')+areas(geography.kr);
      if(isTrip())shapes+=path(geography.urban,'urban')+path(geography.roads,'road');
    }else shapes=areas(geography.world);
    // Do not imply travel between unscheduled places or across a missing point.
    const line=isTrip()?rows.map((r,i)=>{
      if(!r.coords||r.section!==0)return '';
      const [x,y]=r.coords;
      return (rows[i-1]?.coords?'L':'M')+[x*1000,-y*1000].join(',');
    }).join(''):'';
    const grid=world?path(Array.from({length:27},(_,i)=>'M'+(i-13)*30000+',-300000v600000').join('')+Array.from({length:21},(_,i)=>'M-390000,'+(i-10)*30000+'h780000').join(''),'graticule'):'';
    paper.innerHTML='<g fill-rule="evenodd">'+grid+shapes+(line?path(line,'under')+path(line,'line'):'')+'</g>';
  }
  paper.firstElementChild.setAttribute('transform','matrix('+[sx/1000,0,0,sy/1000,x0,y0].join(' ')+')');
  bounds={w,h,sx,sy,xy,pins,baseY};
  const screen=pins.map(([a,b])=>xy(a,b));
  const selected=key=>isTrip()?step===key:region===key;
  const labels=[],pad=world?8:small?16:22;
  const boxes=screen.map(([x,y])=>[x-pad,y-pad,x+pad,y+pad]);
  const fits=([l,t,r,b])=>l>=4&&r<w-3&&t>=3&&b<h-4&&!boxes.some(([a,c,d,e])=>l<d&&r>a&&t<e&&b>c);
  for(const el of [$('key'),document.querySelector('.zoom')]){
    boxes.push([el.offsetLeft-3,el.offsetTop-3,el.offsetLeft+el.clientWidth+3,el.offsetTop+el.clientHeight+3]);
  }
  if($('info').children.length)boxes.push([(w-$('info').offsetWidth)/2-4,h-$('info').offsetHeight-(small?25:34),(w+$('info').offsetWidth)/2+4,h]);
  pins.map((p,i)=>i).sort((a,b)=>Number(selected(pins[b][4]))-Number(selected(pins[a][4]))).forEach(i=>{
    const [, ,side,name,key]=pins[i],[x,y]=screen[i];
    if(x < -15 || x>w+15 || y < -15 || y>h+15)return;
    const count=isTrip()?0:g[i].ids.size;
    const grouped=isTrip()&&pins[i][5].length>1;
    const caption=grouped?name+' 외 '+(pins[i][5].length-1):byCount&&count>1&&(!world||!small)?name+' '+count+'회':name;
    const width=Math.min(10,caption.length)*(small?12:14)+(small?16:22),sp=small?21:25;
    let pos,show=false;
    const prefer=world&&small?({KOR:'above',JPN:'below',VNM:'before',AUS:'before'}[key]||side):side;
    for(const dir of [prefer,'before','after','above','below']){
      const l=dir==='before'?x-sp-width:dir==='after'?x+sp:x-width/2;
      const t=dir==='above'?y-sp-27:dir==='below'?y+sp:y-13;
      const rect=[l-1,t-1,l+width+1,t+(small?25:29)];
      if(fits(rect)){pos=dir;show=true;boxes.push(rect);break;}
    }
    // On a phone the two close pairs share a longitude. Label them on opposite sides.
    if(world&&small&&zoom===1&&!shiftX&&!shiftY&&g.length<=8){
      const stack={JPN:'below',KOR:'above',FRA:'above',ESP:'below',VNM:'before',AUS:'before',CAN:'above',USA:'below'};
      if(stack[key]){pos=stack[key];show=true;}
    }
    const active=selected(key),visited=isTrip()&&rows[key].visited;
    const pinName=isTrip()?rows[key].label:name;
    labels.push(`<button data-${grouped?'cluster':isTrip()?'step':'code'}="${key}" style="left:${x}px;top:${y}px" class="pin ${pos||''} ${active?'selected':''} ${visited?'done':''} ${isTrip()?'':'flag '+shade(g[i])}" aria-label="${grouped?pins[i][5].length+'개 지점 선택, ':''}${esc(pinName)} ${isTrip()?(key+1)+'번 '+(visited?'방문 완료':'예정'):count+'회 여행'}" aria-pressed="${active}"><b>${isTrip()?key+1:''}</b>${show?'<span>'+esc(caption)+'</span>':''}</button>`);
  });
  if(isTrip()&&!pins.length){
    const where=destination?esc(trip.destination)+' 주변':'위치를 확인해 주세요';
    labels.push(`<div class="unmapped"><strong>${where}</strong><small>아래에서 다녀온 지역을 선택해 주세요.</small></div>`);
  }
  if(world&&!small)for(const [label,lng,lat] of [['태평양',-132,-14],['대서양',-35,8],['인도양',76,-18]]){
    const [x,y]=xy(lng,lat);if(fits([x-35,y-9,x+35,y+9]))labels.push(`<span class="tag sea" style="left:${x}px;top:${y}px">${label}</span>`);
  }
  if(detailed)for(const [label,x,y,type] of backdrop){
    const [u,v]=xy(x,y),half=(label.length+1)*8;
    if(screen.some(p=>distance([u,v],p)<40)||!fits([u-half,v-13,u+half,v+13]))continue;
    labels.push(`<span style="left:${u}px;top:${v}px" class="tag ${type===2?'sea':type===1?'region':''}">${type===3?icon('mountain'):''}${label}</span>`);
    boxes.push([u-half,v-13,u+half,v+13]);
  }
  points.innerHTML=labels.join('');
  document.querySelector('[data-act="in"]').disabled=zoom>=5;
  document.querySelector('[data-act="out"]').disabled=zoom<=1;
}

function restore(){zoom=1;shiftX=shiftY=0;}
function render(){
  header();renderPanel();card();paint();
}
function say(message){
  clearTimeout(timer);$('announce').textContent=message;
  timer=setTimeout(()=>$('announce').textContent='',2300);
}
function center(key){
  const {pins,xy,w,h,baseY}=bounds;
  const pin=pins.find(p=>key===p[4]||p[5]?.includes(key));
  if(!pin)return;
  const [a,b]=pin;
  const [x,y]=xy(a,b);
  if(zoom>1||x<28||x>w-28||y<55||y>h-115){shiftX+=w/2-x;shiftY+=baseY-y;}
}
function changeMode(target){
  mode=target;region='';baseId='';
  history.replaceState(null,'',isTrip()?'#trip/'+trip.id:'#'+mode);say('');restore();render();
  if(window.innerWidth<=815)window.scrollTo({top:0,behavior:'instant'});
}
function magnify(factor,x=0,y=0){
  const next=Math.min(5,Math.max(1,zoom*factor));
  shiftX=x+(shiftX-x)*next/zoom;shiftY=y+(shiftY-y)*next/zoom;
  zoom=next;if(zoom===1)restore();paint();
}
function move(x,y){
  if(!bounds)return;
  const {w,h}=bounds;
  shiftX=Math.min(w*.42*zoom,Math.max(-w*.42*zoom,shiftX+x));
  shiftY=Math.min(h*.38*zoom,Math.max(-h*.38*zoom,shiftY+y));paint();
}
let drag,suppress=false;
map.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  suppress=false;drag={x:e.clientX,y:e.clientY,id:e.pointerId};
});
map.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  const x=e.clientX-drag.x,y=e.clientY-drag.y;
  if(!suppress&&Math.hypot(x,y)<5)return;
  if(e.pointerType==='touch'&&zoom===1)return;
  map.setPointerCapture(e.pointerId);suppress=true;map.classList.add('moving');
  drag.x=e.clientX;drag.y=e.clientY;move(x,y);
});
function endDrag(){drag=null;map.classList.remove('moving');setTimeout(()=>suppress=false,0)}
for(const ev of ['pointerup','pointercancel','lostpointercapture'])map.addEventListener(ev,endDrag);
map.addEventListener('keydown',e=>{
  const delta={ArrowLeft:[24,0],ArrowRight:[-24,0],ArrowUp:[0,24],ArrowDown:[0,-24]}[e.key];
  if(delta){move(...delta);e.preventDefault();}
  if(['+','=','-'].includes(e.key)){magnify(e.key==='-'?.7:1.45);e.preventDefault();}
});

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
    trips=[];marks=[];rows=[];actor=trip=bounds=null;
    for(const id of ['intro','panel','info','points','paper','picker'])$(id).replaceChildren();
    status('여행에 접근할 수 없어요. 로그인과 참여 상태를 확인해 주세요.',home);
  }else status('여행 지도를 불러오지 못했어요.',retryLink);
}
async function loadTrip(t,selectedKey){
  busy=true;status('여행 지점을 불러오는 중이에요.');
  try{
    const data=await request('/api/trips/'+encodeURIComponent(t.id)+'/atlas');
    trip=t;rows=makeRows(data.points);
    step=Math.max(0,rows.findIndex(p=>p.sourceKey===selectedKey));
    main.hidden=false;$('status').hidden=true;
    changeMode('route');
    if(selectedKey)document.querySelector('[data-act=visit]').focus({preventScroll:true});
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
      document.querySelector('[data-act=visit]').focus({preventScroll:true});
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
  }finally{main.inert=false;busy=false;}
}

document.addEventListener('submit',e=>{
  if(e.target.id!=='record')return;
  e.preventDefault();save($('where').value,false,e.target.dataset.visit==='true');
});
document.addEventListener('click',e=>{
  if(suppress||busy)return;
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
    const indices=bounds.pins.find(p=>p[4]===Number(d.cluster))[5];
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
    center(key);renderPanel();card();paint();
    if(e.detail===0)document.querySelector(area+' [data-'+(isTrip()?'step':'code')+'="'+key+'"]')?.focus({preventScroll:true});
    if(area==='#panel'&&window.innerWidth<=815)document.querySelector('.canvas').scrollIntoView({block:'center'});
    return;
  }
  switch(d.act){
    case 'route':if(rows.length)changeMode('route');else picker(false);break;
    case 'past':changeMode('world');break;
    case 'uniform':case 'count':
      byCount=d.act==='count';
      header();renderPanel();paint();
      document.querySelector('.palette [aria-pressed=true]').focus({preventScroll:true});
      break;
    case 'world':case 'korea':changeMode(d.act);document.querySelector('.tabs .on').focus({preventScroll:true});break;
    case 'export':exportVisits();break;
    case 'pick':picker(false);break;
    case 'see':picker(true);break;
    case 'close':dialog.close();break;
    case 'in':magnify(1.45);break;
    case 'out':magnify(1/1.45);break;
    case 'fit':restore();paint();break;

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
new ResizeObserver(()=>{restore();paint();}).observe(map);
start();

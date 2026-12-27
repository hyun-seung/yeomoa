'use strict';
const $=s=>document.querySelector(s);
const escapeText=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const glyph={
  home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  day:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2M7 17h2',
  pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  book:'M4 5h16q1 0 1 1v4a2 2 0 0 0 0 4v4q0 1-1 1H4q-1 0-1-1v-4a2 2 0 0 0 0-4V6q0-1 1-1M15 5v2m0 4v2m0 4v2',
  prep:'M8 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M8 3h8v4H8zM8 14l3 3 5-6',
  money:'M20 9V7H6a2 2 0 0 1 0-4h11v4M4 5v13q0 2 2 2h14v-4M21 11h-5a2.5 2.5 0 0 0 0 5h5ZM16 13.5h.1',
  people:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 20v-1q0-4 7-4t7 4v1M17 5a3.5 3.5 0 0 1 0 7M19 15q3 1 3 5',
  more:'M4 12h.1m7.9 0h.1m7.9 0h.1',
  bell:'M4 18h16l-2-3V9a6 6 0 0 0-12 0v6zM10 21q2 2 4 0',
  down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',plus:'M5 12h14M12 5v14',x:'m6 6 12 12M6 18 18 6',
  check:'m5 12 4.6 4.6L19 7',edit:'m4 15 12-12 5 5-12 12-6 1Zm10-10 5 5',
  plane:'M22 2c-2-1-4 1-5 2l-4 4-9-2-2 2 8 4-4 5-3-1-1 1 5 5 1-1-1-3 5-4 4 8 2-2-2-9 4-4c1-1 3-3 2-5Z',
  bed:'M3 19V5m0 10h18v4m0-4v-4a2 2 0 0 0-2-2h-7v6M8 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  train:'M5 5q0-2 7-2t7 2v11q0 2-2 2H7q-2 0-2-2ZM5 6h14m-14 6h14m-7-6v6m-4 3h.5m7 0h.5M9 18l-3 4m9-4 3 4',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  go:'M21 3 3 10l8 3 3 8 7-18Z',walk:'M14 5a1.6 1.6 0 1 1 0-3.2A1.6 1.6 0 1 1 14 5ZM5 12l2-3 5-2 4 5h4M12 7l-2 7 5 3 1 5M10 14l-2 4-4 3',
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  coffee:'M3 9h14v5q0 6-7 6t-7-6ZM17 10h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2',
  heart:'M12 21C-8 8 6-1 12 7c6-8 20 1 0 14Z',
  map:'m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16',
  arrow:'M4 12h16m-6-6 6 6-6 6',file:'M6 3h8l5 5v13H5V3ZM14 3v6h5M9 13h6m-6 4h6'
};
const icon=k=>`<svg class="ico ${k}" viewBox="0 0 24 24" aria-hidden="true"><path d="${glyph[k]}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
const portrait=i=>`<svg class="face" aria-hidden="true" viewBox="0 0 40 40">
<circle cx="20" cy="20" r="20" fill="${['#ffddba','#d6e2ff','#fee0e1'][i]}"/>
<path d="${['M8 25Q5 6 20 6Q35 6 32 25L26 28H14Z','M6 30Q4 5 20 5Q37 5 34 30L26 34H12Z','M10 26Q3 19 8 12Q10 4 20 7Q31 3 33 15L30 25Z'][i]}" fill="#402f2a"/>
<path d="M8 36Q20 21 32 36Q20 44 8 36" fill="${['#126657','#a34c37','#596a94'][i]}"/>
<ellipse cx="20" cy="20" rx="10.4" ry="11" fill="#ffcca4"/>
<path d="${i===0?'M9 19Q13 18 17 12Q21 17 31 17L29 11L20 7L11 11Z':i===1?'M9 17H21L22 13L23 17H31L29 10L20 7L11 10Z':'M9 19Q22 19 25 13L31 17L29 10L20 7L11 10Z'}" fill="#402f2a"/>
<path d="M16 20v1m8-1v1m-6 4q2 2 4 0" fill="none" stroke="#48291c" stroke-width="1.5" stroke-linecap="round"/></svg>`;
$('#self').innerHTML=portrait(0);
const tabs={home:'요약',day:'일정',pin:'장소',book:'예약',prep:'준비',money:'경비',people:'동행'};
const places=[
  ['센소지','아사쿠사','명소'],['구라마에 커피','구라마에','카페'],['메구로강 벚꽃길','나카메구로','산책'],['도쿄 타워','미나토','명소'],
  ['시부야 스크램블','시부야','명소'],['츠키지 스시','츠키지','맛집'],['도쿄역','마루노우치','명소'],['가마쿠라 해변','가마쿠라','산책']
];
const bookings=[
  ['plane','인천 → 도쿄 나리타','3.25 (목) 09:10','대한항공 KE703 · 11:35 도착','항공권'],
  ['train','나리타 익스프레스','3.25 (목) 12:45','나리타 공항 → 시부야','승차권'],
  ['bed','시부야 스트림 호텔','3.25 (목) 15:00','3박 · 3.28 (일) 체크아웃','숙박 확인서'],
  ['plane','도쿄 나리타 → 인천','3.28 (일) 18:20','대한항공 KE704 · 21:00 도착','항공권']
];
const team=['지우','하린','민준'], days=['3.25 목','3.26 금','3.27 토','3.28 일'];
const scenarios=[0,1,2].map(i=>({
  day:[0,1,3][i],seen:false, favorites:new Set([1,2]),starredOnly:false,
  tasks:['여행자 보험 가입','엔화 환전','eSIM 구매','비짓 재팬 웹 등록','기내용 짐 챙기기','여권 유효기간 확인','항공권 예약','숙소 예약','공항철도 예약','교통카드 준비'].map((name,j)=>({name,done:i!==0||j>4,due:[13,15,18,22,24][j]})),
  expenses:[['숙박비',54000,1],['공항철도',9800,0],['저녁 식사',10000,2],['기념품',12200,0],['점심 식사',7000,1],['교통비',6000,2]].slice(0,[1,3,6][i]),
  schedule:[
    [['09:10',0],['12:45',1],['15:00',2],['16:30',4]],
    [['09:00',0],['11:30',1],['13:00',5],['15:00',2],['18:30',3]],
    [['10:00',7]],[['12:00',6],['18:20',3]]
  ].map((rows,d)=>rows.map(([time,id],j)=>({time,id,booking:(d===0&&j<3)||(d===3&&j===1)})))
}));
let phase=1, title='도쿄 봄 여행', timer;
const state=()=>scenarios[phase], page=()=>Object.hasOwn(tabs,location.hash.slice(1))?location.hash.slice(1):'home';
const photo=i=>`<span aria-hidden="true" class="photo" style="background-position:${i%4*100/3}% ${i<4?0:100}%"></span>`;
const yen=n=>'¥'+n.toLocaleString('en-US');
const trail=icon('right');
const heading=(title,dest='',suffix='')=>`<div class="heading"><h2>${title}${suffix}</h2>${dest?`<a href="#${dest}">전체 보기 ${trail}</a>`:''}</div>`;
function ticket(){
  return `<div class="scene ${title.length>11?'long':''}"><div class="country"><i></i>일본 · 도쿄</div>
    <h1><button data-do="rename" aria-label="${escapeText(title)} 이름 수정">${escapeText(title)} ${icon('edit')}</button></h1>
    <div class="date">${icon('day')}2027. 3. 25 (목) – 3. 28 (일)<span>3박 4일</span></div>
    <a class="party" href="#people"><span>${team.map((_,i)=>portrait(i)).join('')}</span>동행 3명 ${trail}</a></div>
    <div class="stub"><div class="flight">ICN ${icon('plane')} NRT</div>
    <span>${['출발까지','여행 중','여행 완료'][phase]}</span><strong>${['D-12','DAY 2','4일'][phase]}</strong>
    <div class="code"></div></div>`;
}
function map(zoom=false){
  return `${zoom?'<div class="route">':'<button data-do="route" class="route" aria-label="센소지에서 구라마에 커피까지 예시 경로 확대">'}
    <svg viewBox="0 0 540 218" preserveAspectRatio="none" aria-hidden="true">
      <path d="M342 42L272 69L282 96L230 116L235 131L148 165" stroke="white" fill="none" stroke-width="11" stroke-linejoin="round"/>
      <path d="M342 42L272 69L282 96L230 116L235 131L148 165" stroke="#00765a" fill="none" stroke-width="5.5" stroke-dasharray="5 9" stroke-linecap="round"/>
    </svg><small class="area a">다와라마치</small><small class="area b">아즈마바시</small>
    <small class="area c">구라마에</small><small class="area d">예시 경로</small>
    <span class="start"></span><b class="origin">센소지</b>
    <span class="marker">${icon('coffee')}</span><b class="target">구라마에 커피</b><span class="expand-control">${icon('expand')}</span>
  ${zoom?'</div>':'</button>'}`;
}
// The preview clock is fixed at 10:50 on day two.
const upcoming=()=>state().schedule[1].find(row=>row.time>='10:50');
function next(){
  const row=upcoming();
  if(row.name){
    const [hr,min]=row.time.split(':').map(Number);
    const wait=hr*60+min-650;
    return `<section class="card next"><div class="nextbody"><div class="over">${icon('clock')}다음 일정 <small>도쿄 현지 10:50</small></div>
      <h2>${escapeText(row.name)} <em>${wait?wait+'분 후':'지금'}</em></h2>
      <p>${row.time} · 직접 추가한 일정</p>
      <div class="actions"><button class="fill" data-do="detail" data-id="1-${state().schedule[1].indexOf(row)}">일정 보기</button><button class="line" data-do="files">${icon('book')}예약 자료</button></div></div></section>`;
  }
  return `<section class="card next">${map()}<div class="nextbody"><div class="over">${icon('go')} 다음 목적지 <small>도쿄 현지 10:50</small></div>
    <h2>구라마에 커피 <em>40분 후</em></h2>
    <p>${icon('clock')}11:30 방문 예정 <i></i>${icon('walk')}도보 18분 · 1.4km</p>
    <div class="actions"><button class="fill" data-do="route">${icon('go')}길찾기</button>
    <button class="line" data-do="files">${icon('book')}예약 자료</button></div></div></section>`;
}
function timeline(overview=false){
  const d=overview?1:state().day;
  const rows=state().schedule[d];
  const today=phase===1&&d===1;
  return `<section class="card plan">${overview?heading('오늘 일정','day','<small>3.26 (금)</small>'):heading('여행 일정')}
    ${overview?'':`<div class="days">${days.map((date,i)=>`<button data-do="day" data-id="${i}" aria-pressed="${d===i}">${i+1}일차 <small>${date}</small></button>`).join('')}</div>`}
    <ol>${rows.map((r,n)=>{
      const b=bookings[r.id], p=places[r.id];
      const past=phase===2||(phase===1&&(d===0||today&&r.time<'10:50'));
      const active=today&&r===upcoming();
      const [name,desc]=r.name?[escapeText(r.name),'직접 추가']:r.booking?[b[1],b[3]]:[p[0],p[1]+' · '+p[2]];
      return `<li class="${active?'current':past?'past':''}">
        <button data-do="${r.name?'detail':r.booking?'booking':'place'}" data-id="${r.name?d+'-'+n:r.id}">
        <time>${r.time}</time><span class="point">${past?icon('check'):''}</span>
        ${r.name||r.booking?`<span class="block">${icon(r.booking?b[0]:'day')}</span>`:photo(r.id)}
        <span class="caption"><strong>${name}</strong><small>${desc}</small></span>
        ${active?'<em>다음</em>':''}${trail}</button></li>`;
    }).join('')}</ol>
    <button class="add" data-do="plan">${icon('plus')} 일정 추가</button></section>`;
}
function budget(full=false){
  const sum=state().expenses.reduce((v,row)=>v+row[1],0);
  const pct=Math.round(sum/120000*100);
  return `<section class="card budget"><div class="sum"><a href="#money"><span class="block">${icon('money')}</span><span>여행 경비<strong>${yen(sum)}</strong></span></a>
    <button class="line" data-do="spend">${icon('plus')} 지출 추가</button></div>
    <div class="track"><i style="width:${Math.min(pct,100)}%"></i></div>
    <div class="ratio"><strong>예산의 ${pct}% 사용</strong><span>총 ${yen(120000)}</span></div>
    ${full?`<div class="ledger">${heading('지출 내역')}${state().expenses.map(([name,cost,who])=>`<div class="row"><span class="caption"><strong>${escapeText(name)}</strong><small>${team[who]} 결제 · 3인 균등</small></span><b>${yen(cost)}</b></div>`).join('')}</div>`:''}</section>`;
}
function settlement(){
  const paid=team.map((_,i)=>state().expenses.reduce((v,[,n,p])=>v+(p===i?n:0),0));
  const total=paid.reduce((a,b)=>a+b,0);
  return `<section class="card">${heading('동행 정산',page()!=='money'?'money':'')}<p class="hint">총 ${yen(total)} · 3명 균등 분담</p>${team.map((n,i)=>{
    const net=paid[i]-Math.floor(total/3)-(i<total%3?1:0);
    return `<div class="row">${portrait(i)}<strong>${n}</strong><span class="end">${net?yen(Math.abs(net))+(net>0?' 받을 금액':' 보낼 금액'):'정산 완료'}</span></div>`;
  }).join('')}</section>`;
}
function tasks(short=false){
  const items=state().tasks, count=items.filter(t=>t.done).length;
  return `<section class="card tasks">${heading('출발 전 할 일',short?'prep':'',`<small>${count} / ${items.length}</small>`)}
    <div class="track"><i style="width:${100*count/items.length}%"></i></div>
    ${items.map((t,i)=>short&&i>=5?'':`<label class="row"><input data-task="${i}" type="checkbox" ${t.done?'checked':''}><span>${escapeText(t.name)}</span>${t.due&&!t.done?`<small class="end">3.${t.due}까지</small>`:''}</label>`).join('')}
    <button class="add" data-do="task">${icon('plus')} 할 일 추가</button></section>`;
}
const bookingRows=()=>bookings.map(([symbol,name,date],i)=>`<button class="row" data-do="booking" data-id="${i}"><span class="block">${icon(symbol)}</span><span class="caption"><strong>${name}</strong><small>${date}</small></span>${trail}</button>`).join('');
function documents(short=false){
  return `<section class="card">${heading('예약 자료',short?'book':'')}${phase===0?`<button class="notice" data-do="booking" data-id="2">${icon('clock')}숙소 무료 취소 · 3.16 오후 6시까지 ${trail}</button>`:''}${bookingRows()}</section>`;
}
function gallery(after=false,expanded=false){
  const all=places.map((_,i)=>i);
  const ids=after?[4,0,1,5,2,3,7,6]:all.filter(i=>!state().starredOnly||state().favorites.has(i));
  const pictures=`<div class="photos">${ids.map(i=>`<button data-do="place" data-id="${i}">${photo(i)}<strong>${places[i][0]}</strong><small>${places[i][1]}</small></button>`).join('')}</div>`;
  if(expanded)return pictures;
  const headingAfter=`<div class="heading"><h2>여행의 순간들<small>${ids.length}곳</small></h2><button data-do="visits">전체 보기 ${trail}</button></div>`;
  return `<section class="card gallery">${after?headingAfter:heading('저장한 장소','',`<small>${ids.length}곳</small>`)}
  ${after?'<p class="hint">3박 4일 동안 직접 방문한 곳이에요.</p>':`<div class="filters"><button data-do="filter" aria-pressed="${!state().starredOnly}">전체</button><button data-do="filter" data-id="1" aria-pressed="${state().starredOnly}">${icon('heart')} 즐겨찾기</button></div>`}
  ${pictures}${ids.length?'':'<p class="hint">장소를 열어 즐겨찾기에 추가해 보세요.</p>'}</section>`;
}
function members(){
  return `<section class="card">${heading('함께하는 동행')}${team.map((n,i)=>`<div class="row">${portrait(i)}<strong>${n}${i===0?' (나)':''}</strong><small class="end">${['관리자','편집자','열람자'][i]}</small></div>`).join('')}<button data-do="news" class="add">${icon('bell')}동행 소식</button></section>`;
}
const cols=(a,b)=>`<div class="grid"><div>${a}</div><div>${b}</div></div>`;
function render(){
  const key=page();
  $('title').textContent='Yeomoa · '+title+' · '+tabs[key];
  document.querySelectorAll('[data-do=phase]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.id===phase));
  $('[data-do=news]').classList.toggle('unread',!state().seen);
  $('#ticket').innerHTML=ticket();
  $('nav').innerHTML=Object.entries(tabs).map(([k,label],i)=>`<a href="#${k}" ${k===key?'aria-current="page"':''} class="${i>=4?'extra':''}">${icon(k)}${label}</a>`).join('')+`<button data-do="more" class="more ${['money','prep','people'].includes(key)?'on':''}">${icon('more')}더보기</button>`;
  const pages={
    home:()=>phase===0?cols(tasks(true),documents(true)):phase===1?`<div class="grid today">${timeline(true)}${next()}${budget()}</div>`:cols(gallery(true),settlement()+budget()),
    day:()=>cols(timeline(),state().day===1&&phase===1?next():documents(true)),
    people:()=>cols(members(),settlement()),money:()=>cols(budget(true),settlement()),
    prep:()=>cols(tasks(),documents(true)),book:()=>cols(documents(),timeline()),pin:()=>gallery()
  };
  $('#content').innerHTML=pages[key]();
}
const dialog=$('dialog');
const action=(key,label,ico,id='')=>`<button class="row" data-do="${key}" data-id="${id}">${icon(ico)}${label}${trail}</button>`;
const navRow=k=>`<a class="row" href="#${k}">${icon(k)}${tabs[k]}${trail}</a>`;
function sheet(name,body){
  dialog.innerHTML=`<div class="heading"><h2 id="sheet-title">${name}</h2><button data-do="close" aria-label="닫기" autofocus>${icon('x')}</button></div>${body}`;
  if(!dialog.open)dialog.showModal();
  else dialog.querySelector('button').focus();
  dialog.scrollTop=0;
}
function toast(text){
  clearTimeout(timer);
  $('#toast').textContent=text;
  timer=setTimeout(()=>$('#toast').textContent='',2500);
}
const field=(label,type='text',opts='')=>`<label>${label}<input name="value" type="${type}" required maxlength="40" ${opts}></label>`;
function form(key,title,body){
  sheet(title,`<form data-form="${key}">${body}<button type="submit" class="fill">${key==='rename'?'저장':'추가하기'}</button></form>`);
  dialog.querySelector('input').focus();
}
function doAction(key,id){
  const s=state(), n=Number(id);
  if(key==='plan'&&page()==='home'&&phase===1)s.day=1;
  switch(key){
    case 'visits':sheet('방문한 장소',gallery(true,true));break;
    case 'phase':
      clearTimeout(timer);$('#toast').textContent='';
      phase=n;state().day=[0,1,3][n];location.hash='home';render();window.scrollTo(0,0);break;
    case 'day':case 'filter':
      if(key==='day')s.day=n;else s.starredOnly=!!n;
      render();
      document.querySelector(`[data-do="${key}"][aria-pressed="true"]`)?.focus({preventScroll:true});break;
    case 'news':
      s.seen=true;$('[data-do=news]').classList.remove('unread');
      sheet('동행 소식',`<div class="row">${portrait(phase===1?2:1)}<span class="caption"><strong>${['하린이 숙소 취소 기한을 추가했어요.','민준이 메구로강 벚꽃길을 추천했어요.','하린이 숙박비를 등록했어요.'][phase]}</strong><small>${phase===1?'10분 전':'어제'}</small></span></div>`+navRow(['book','pin','money'][phase]));break;
    case 'account':sheet('지우 · 내 여행',navRow('people')+action('news','동행 소식','bell')+action('about','시안 안내','file'));break;
    case 'trips':sheet('내 여행',`<a class="row" href="#home">${photo(3)}<span class="caption"><strong>${escapeText(title)}</strong><small>2027. 3. 25 – 3. 28</small></span>${trail}</a>`+action('rename','여행 이름 수정','edit'));break;
    case 'more':sheet('더보기',navRow('prep')+navRow('money')+navRow('people')+action('news','동행 소식','bell')+action('quick','빠른 추가','plus')+action('trips','내 여행','home'));break;
    case 'quick':sheet('빠른 추가',action('plan','일정 추가','day')+action('spend','지출 추가','money')+action('task','할 일 추가','prep'));break;
    case 'files':sheet('예약 자료',bookingRows());break;
    case 'booking':{
      const [symbol,name,date,detail,doc]=bookings[n];
      sheet(name,`<div class="pass">${icon(symbol)}<b>${date}</b><p>${detail}</p><b>예약 확정 · ${n===2?'현장 결제':'결제 완료'}</b></div>`+action('document',doc+' 보기','file',n));break;
    }
    case 'document':sheet(bookings[n][4],`<div class="pass paper"><small>Yeomoa · 견본</small><h2>${bookings[n][1]}</h2><p>${bookings[n][2]}</p><p>${bookings[n][3]}</p><div class="code"></div></div><p class="hint">시안용 자료로 실제 탑승이나 체크인에 사용할 수 없어요.</p>`+action('files','다른 예약 자료','book'));break;
    case 'place':{
      const [name,area,kind]=places[n];
      sheet(name,`<div class="place">${photo(n)}<b>${area} · ${kind}</b></div>`+
        (n===1&&phase===1?action('route','센소지에서 길찾기','go'):'')+
        action('favorite',s.favorites.has(n)?'즐겨찾기 해제':'즐겨찾기 추가','heart',n)+action('plan','일정에 추가','day',n));break;
    }
    case 'favorite':
      if(s.favorites.has(n))s.favorites.delete(n);else s.favorites.add(n);
      dialog.close();render();toast(s.favorites.has(n)?'즐겨찾기에 추가했어요.':'즐겨찾기에서 뺐어요.');break;
    case 'route':
      sheet('도보 길찾기',`<div class="zoom">${map(true)}</div><p class="hint">예시 경로 · 실제 위치를 사용하지 않아요.</p>
      <div class="row">${icon('pin')}센소지 <small class="end">출발</small></div><div class="row">${icon('walk')}스미다강을 따라 남쪽으로 <small class="end">1.4km</small></div><div class="row">${icon('coffee')}구라마에 커피 <small class="end">도보 18분</small></div>`);break;
    case 'detail':{
      const [d,j]=id.split('-'),r=s.schedule[d][j];
      sheet(escapeText(r.name),`<p class="hint">${days[d]} · ${r.time} · 도쿄 현지 시각</p>`+action('remove','추가한 일정 삭제','x',id));break;
    }
    case 'remove':{
      const [d,j]=id.split('-');s.schedule[d].splice(j,1);dialog.close();render();toast('추가한 일정을 삭제했어요.');break;
    }
    case 'rename':form(key,'여행 이름 수정',field('여행 이름','text',`value="${escapeText(title)}"`));break;
    case 'task':form(key,'준비할 일 추가',field('할 일','text','placeholder="예: 충전기 챙기기"'));break;
    case 'plan':
      form(key,'일정 추가',field('일정 이름','text',`value="${id?places[n][0]:''}"`)+`<label>날짜<select name="day">${days.map((date,i)=>`<option value="${i}" ${s.day===i?'selected':''}>${date}</option>`).join('')}</select></label><label>시간 · 도쿄 현지 시각<input name="time" type="time" required value="16:00"></label>`);break;
    case 'spend':
      form(key,'지출 추가',field('지출 이름','text','placeholder="예: 점심 식사"')+'<label>금액 (JPY)<input type="number" inputmode="numeric" name="cost" min="1" max="99999999" required placeholder="0"></label><label>결제자<select name="who">'+team.map((n,i)=>`<option value="${i}">${n}</option>`).join('')+'</select></label><p class="hint">이 시안에서는 세 명이 똑같이 나눠요.</p>');break;
    case 'reset':sheet('시안을 초기화할까요?',`<p class="hint">추가한 예시 일정과 지출, 체크 상태가 모두 초기화돼요.</p><button class="fill" data-do="confirm">처음으로 되돌리기</button>`);break;
    case 'confirm':location.hash='home';location.reload();break;
    case 'about':sheet('Yeomoa v0.5',`<p class="hint">상단에서 여행 전·중·후를 선택해 각 시점의 화면을 비교해 보세요. 시점별 일정과 경비는 서로 독립적인 예시예요.</p><p class="hint">경로와 시간, 예약 자료는 가상의 정보예요. 실제 계정에 연결되지 않으며 새로고침하면 입력한 내용이 사라져요.</p>`);break;
    case 'close':dialog.close();break;
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-do]');
  if(el)doAction(el.dataset.do,el.dataset.id);
  if(e.target.closest('.today a[href="#day"]'))state().day=1;
  if(e.target.closest('a[href^="#"]'))dialog.close();
  if(e.target===dialog){
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  }
});
document.addEventListener('change',e=>{
  if(e.target.matches('[data-task]')){
    const {task}=e.target.dataset;
    state().tasks[task].done=e.target.checked;
    render();$(`[data-task="${task}"]`).focus({preventScroll:true});
  }
});
dialog.addEventListener('submit',e=>{
  e.preventDefault();
  const f=e.target, data=new FormData(f), name=data.get('value').trim(),s=state();
  if(!name){
    const input=f.querySelector('input');input.setCustomValidity('내용을 입력해 주세요.');input.reportValidity();
    input.oninput=()=>input.setCustomValidity('');return;
  }
  let dest=page(),message='저장했어요.';
  switch(f.dataset.form){
    case 'rename':title=name;break;
    case 'plan':
      s.day=Number(data.get('day'));s.schedule[s.day].push({name,time:data.get('time')});
      s.schedule[s.day].sort((a,b)=>a.time.localeCompare(b.time));dest='day';message='일정을 추가했어요.';break;
    case 'task':s.tasks.unshift({name,done:false});dest='prep';message='할 일을 추가했어요.';break;
    case 'spend':s.expenses.push([name,Number(data.get('cost')),Number(data.get('who'))]);dest='money';message='경비와 정산액에 반영했어요.';break;
  }
  dialog.close();if(page()!==dest)location.hash=dest;else render();toast(message);
});
window.addEventListener('hashchange',()=>{dialog.close();render();window.scrollTo(0,0);});
render();

const paths = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  prep: '<rect x="5" y="4" width="15" height="17" rx="3"/><path d="M9 4V2m6 2V2M9 10h7M9 15l2 2 5-5"/>',
  bookings: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 10h18m-13 5h4m4 0h1M8 3v4m8-4v4"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  schedule: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18m-13 5h.01m4 0h.01m4 0h.01"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plane: '<path d="m21 3-7 18-3-8-8-3zM11 13 21 3"/>',
  bed: '<path d="M3 20V7m18 13V9H3m0 8h18M7 9V5h10v4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  coffee: '<path d="M4 8h12v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zm12 0h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.pin}</svg>`;
const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const navigation = [['home','요약'],['prep','준비'],['bookings','예약'],['map','장소'],['schedule','일정']];
const statusNames = {todo:'할 일',progress:'진행 중',done:'완료',na:'해당 없음'};
const trips = [{id:'sample',name:'우리의 타이베이',city:'대만 · 타이베이',start:'2027-01-21',end:'2027-01-25',sample:true,tasks:[
  {id:1,name:'항공권 구매하기',owner:'',status:'done',due:'',scope:'공동'},
  {id:2,name:'숙소 예약하기',owner:'',status:'done',due:'',scope:'공동'},
  {id:3,name:'여행 동선 정하기',owner:'지우',status:'progress',due:'2027-01-10',scope:'공동'},
  {id:4,name:'여행자보험 가입하기',owner:'',status:'todo',due:'2027-01-15',scope:'공동'},
  {id:5,name:'eSIM 구매하기',owner:'',status:'todo',due:'2027-01-18',scope:'나만 보기'},
  {id:6,name:'국제운전면허증 준비하기',owner:'',status:'na',due:'',scope:'공동'},
]}];
const places = [
  {id:1,name:'시내 숙소',kind:'숙소',saved:'1일차 · 예정',detail:'체크인 14:00 · 체크아웃 11:00',x:39,y:68},
  {id:2,name:'모닝 찻집',kind:'카페',saved:'1일차 · 예정',detail:'예정 15:30 · 체류 1시간',x:62,y:39},
  {id:3,name:'강변 산책길',kind:'산책',saved:'1일차 · 예정',detail:'예정 17:00 · 체류 1시간',x:20,y:35},
  {id:4,name:'골목 우육면',kind:'식당',saved:'후보 · 날짜 미정',detail:'아직 일정에 넣지 않은 장소',x:73,y:77},
  {id:5,name:'작은 서점',kind:'쇼핑',saved:'후보 · 날짜 미정',detail:'아직 일정에 넣지 않은 장소',x:79,y:23},
];
let currentTripId = 'sample';
let taskFilter = 'all';
let placeFilter = 'all';
let selectedPlace = 2;
let selectedDay = 0;
let showOwners = false;
let toastTimer;
let dialogOpener;
const content = document.querySelector('#content');
const dialog = document.querySelector('#dialog');
const trip = () => trips.find(item => item.id === currentTripId);
const route = () => [...navigation.map(item=>item[0]),'trips'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
const dateShort = value => value ? value.slice(5).replace('-', '.') : '기한 없음';
const dateRange = item => item.start ? `${item.start.replaceAll('-','.')} — ${(item.start.slice(0,4)===item.end.slice(0,4)?item.end.slice(5):item.end).replaceAll('-','.')}` : '날짜 미정';
const progress = () => {
  const needed = trip().tasks.filter(task => task.status !== 'na');
  const done = needed.filter(task => task.status === 'done').length;
  return {total:needed.length,done,percent:needed.length ? Math.round(done/needed.length*100) : 0};
};
const pill = (text, style='') => `<span class="pill ${style}">${text}</span>`;
const link = (target,text) => `<a class="text-link" href="#${target}">${text}${icon('arrow')}</a>`;
const heading = (eyebrow,title,description,action='') => `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${escapeHTML(title)}</h1><p>${description}</p></div>${action}</div>`;

function taskRow(task, editable=false) {
  const metadata = [task.due?`${dateShort(task.due)}까지`:'',task.scope==='나만 보기'?'나만 보기':'',task.status==='na'?'준비율에서 제외':''].filter(Boolean).join(' · ');
  const body = `<strong>${escapeHTML(task.name)}</strong>${metadata?`<small>${metadata}</small>`:''}`;
  return `<li class="task-row ${task.status==='done'?'is-done':''}">
    <button class="task-check ${task.status==='done'?'done':''}" type="button" data-action="toggle-task" data-id="${task.id}" aria-label="${escapeHTML(task.name)} ${task.status==='done'?'할 일로 바꾸기':'완료로 바꾸기'}" aria-pressed="${task.status==='done'}" ${task.status==='na'?'disabled':''}><span>${task.status==='done'?icon('check'):''}</span></button>
    <div class="task-body">${editable?`<button class="task-edit" type="button" data-action="edit-task" data-id="${task.id}">${body}</button>`:body}</div>
    ${showOwners&&editable&&task.owner?`<span class="owner-tag">${escapeHTML(task.owner)}</span>`:''}
    <span class="task-state state-${task.status}">${statusNames[task.status]}</span>
  </li>`;
}
function progressBlock() {
  const p = progress();
  return `<div class="progress-overview"><strong>${p.done}<small> / ${p.total}개 완료</small></strong><span>${p.percent}%</span></div><div class="progress" role="progressbar" aria-label="준비 완료율" aria-valuenow="${p.percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${p.percent}%"></span></div>`;
}
function reservationCard(type,full=false) {
  const flight = type==='flight';
  return `<button class="reservation-card ${full?'full':''}" type="button" data-action="booking" data-type="${type}">
    <div class="reservation-top"><span class="icon-tile ${flight?'':'sand'}">${icon(flight?'plane':'bed')}</span><span><small>${flight?'FLIGHT · 항공':'STAY · 숙소'}</small><strong>${flight?'인천 → 타이베이':'시내 숙소 · 4박'}</strong></span><span class="reservation-arrow" aria-hidden="true">↗</span></div>
    <div class="reservation-date">${flight?'1월 21일 (목) · 09:00 출발':'1월 21일 — 1월 25일'}</div>
    <div class="reservation-status">${pill('예약 확정','green')}${pill(flight?'결제 완료':'현장 결제 예정',flight?'':'orange')}</div>
    ${full?`<div class="reservation-extra"><span>${flight?'도착 10:50 · 타이베이 현지 시각':'체크인 14:00 · 타이베이 현지 시각'}</span><strong>${flight?'KRW 380,000':'TWD 12,800'}</strong></div>`:''}
  </button>`;
}
function emptyState(title,description,action='',type='plane') {
  return `<div class="empty"><span class="empty-symbol">${icon(type)}</span><h2>${title}</h2><p>${description}</p>${action}</div>`;
}
function ticket(item) {
  return `<section class="trip-ticket">
    <div class="ticket-main"><div class="ticket-top"><span class="ticket-destination">${icon('pin')}${item.sample?'TAIPEI, TAIWAN':escapeHTML(item.city)}</span>${pill('준비 중','ticket-pill')}</div>
      <h2>${escapeHTML(item.name)}</h2><p>${dateRange(item)}${item.sample?' · 4박 5일':''}</p>
      <div class="ticket-route"><span class="airport">${item.sample?'ICN':'READY'}<small>${item.sample?'인천':'나의 출발'}</small></span><span class="flight-line">${icon('plane')}</span><span class="airport">${item.sample?'TPE':'GO'}<small>${item.sample?'타이베이':'새로운 여행'}</small></span></div>
    </div><div class="ticket-stub"><span>${item.sample?'출발까지':'다음 목적지'}</span><strong>${item.sample?'39<small>일</small>':'↗'}</strong><small>${item.sample?'D−39 · 시안 기준':'LET’S GO'}</small><span class="ticket-barcode" aria-hidden="true"></span></div>
  </section>`;
}
function renderHome() {
  const item = trip();
  const p = progress();
  const pending = item.tasks.filter(task=>['todo','progress'].includes(task.status)).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')).slice(0,3);
  const stats = [['prep',p.total-p.done,'남은 준비'],['bookings',item.sample?2:0,'예약'],['map',item.sample?5:0,'저장한 장소']];
  return heading('A LITTLE CLOSER TO YOUR TRIP',item.sample?'타이베이, 곧 만나요.':item.name,'떠나기 전 확인할 것들을 한곳에.',link('trips','내 여행'))+ticket(item)+
    `<div class="summary-grid">${stats.map(([target,count,label])=>`<a href="#${target}" class="summary-card"><span class="summary-icon">${icon(target)}</span><span><small>${label}</small><strong>${count}<span>${target==='prep'?'개':target==='bookings'?'건':'곳'}</span></strong></span>${icon('arrow')}</a>`).join('')}</div>
    <div class="home-grid"><section class="panel"><div class="section-heading"><div><span class="section-kicker">BEFORE YOU GO</span><h2>출발 전에 할 일</h2></div>${link('prep','전체 보기')}</div>
      ${pending.length?`<ul class="task-list">${pending.map(task=>taskRow(task)).join('')}</ul>`:emptyState(item.tasks.length?'필요한 준비를 마쳤어요.':'준비할 일을 추가해 보세요.','여행에 필요한 항목만 간단히 적어두세요.',link('prep','준비 화면으로'),'check')}
      <div class="home-progress">${progressBlock()}</div></section>
    <section class="panel reservation-panel"><div class="section-heading"><div><span class="section-kicker">ALL IN ONE PLACE</span><h2>다가오는 예약</h2></div>${link('bookings','전체 보기')}</div>${item.sample?reservationCard('flight')+reservationCard('hotel'):emptyState('아직 등록한 예약이 없어요.','항공과 숙소를 한곳에서 확인해요.',link('bookings','예약 화면으로'),'bookings')}</section></div>
    <a class="schedule-shortcut" href="#schedule"><span class="icon-tile">${icon('schedule')}</span><span><strong>하루의 동선을 한눈에</strong><small>${item.sample?'첫날 예정 · 숙소 → 찻집 → 강변':'모아둔 장소로 하루 일정을 정해요.'}</small></span>${icon('arrow')}</a>`;
}
function renderTrips() {
  return `<section class="product-intro"><span class="eyebrow">LESS PLANNING. MORE TRAVEL.</span><h1>여행 준비부터 일정까지,<br><em>한곳에서 가볍게.</em></h1><p>예약은 어디에, 다음 장소는 어디지?<br>흩어진 여행 정보를 모아, 떠나는 일에만 집중하세요.</p></section>
    <div class="section-heading trips-heading"><h2>나의 여행</h2><button class="primary" type="button" data-action="create-trip">${icon('plus')}여행 만들기</button></div>
    <div class="trip-grid">${trips.map(item=>`<button type="button" class="trip-card" data-action="open-trip" data-id="${item.id}"><div class="trip-cover"><span>${item.sample?'TAIPEI':'NEXT STOP'}</span><strong>${item.sample?'TPE':'GO.'}</strong><span class="cover-orbit" aria-hidden="true">${icon('plane')}</span>${pill('준비 중','ticket-pill')}</div><div class="trip-info"><h3>${escapeHTML(item.name)}</h3><p>${dateRange(item)}</p><span class="trip-card-link">여행 열기 ${icon('arrow')}</span></div></button>`).join('')}
    <button class="trip-add" type="button" data-action="create-trip"><span>${icon('plus')}</span><strong>다음 여행은 어디로?</strong><small>날짜가 정해지지 않아도 시작할 수 있어요.</small></button></div>
    <div class="product-features"><span>${icon('prep')}빠뜨림 없는 준비</span><span>${icon('bookings')}흩어지지 않는 예약</span><span>${icon('map')}한눈에 보이는 동선</span></div>`;
}
function renderPrep() {
  const filters=[['all','전체'],['todo','할 일'],['progress','진행 중'],['done','완료'],['na','해당 없음']];
  const tasks=trip().tasks.filter(task=>taskFilter==='all'||task.status===taskFilter);
  return heading('READY FOR TAKEOFF','준비는 간단하게.','필요한 것만 적고, 끝낸 일은 체크하세요.',`<button class="primary" type="button" data-action="add-task">${icon('plus')}준비 추가</button>`)+
    `<section class="prep-progress">${progressBlock()}<p>‘해당 없음’을 뺀 필요한 준비만 계산해요.</p></section>
    <section class="panel prep-panel"><div class="prep-toolbar"><div class="filter-row" aria-label="준비 상태 필터">${filters.map(([id,label])=>`<button type="button" class="chip" data-action="filter-task" data-filter="${id}" aria-pressed="${taskFilter===id}">${label}</button>`).join('')}</div><button type="button" class="secondary small-button" data-action="toggle-owners" aria-pressed="${showOwners}">${icon('people')}담당 ${showOwners?'숨기기':'보기'}</button></div>
    ${tasks.length?`<ul class="task-list">${tasks.map(task=>taskRow(task,true)).join('')}</ul>`:emptyState(trip().tasks.length?'이 상태의 항목은 없어요.':'첫 준비 항목을 추가해 보세요.','담당자를 정하지 않아도 추가할 수 있어요.','','prep')}
    <p class="hint">항목을 누르면 수정할 수 있어요. 담당 지정은 필요한 경우에만 추가해요.</p></section>`;
}
function renderBookings() {
  return heading('EVERY RESERVATION, TOGETHER','예약을 찾는 가장 빠른 곳.','항공·숙소·예약 자료를 한곳에서 확인하세요.',`<button class="primary" type="button" data-action="booking-plan">${icon('plus')}예약 추가</button>`)+
    `<div class="booking-grid">${trip().sample?reservationCard('flight',true)+reservationCard('hotel',true):emptyState('예약이 생기면 여기에 모아요.','수동 등록과 자료 첨부는 이후 연결해요.','','bookings')}</div>
    <div class="context-callout">${icon('info')}<p>예약 확정과 결제 완료는 따로 확인해요. 숙소는 예약이 끝났어도 현장 결제가 남아 있을 수 있어요.</p></div>`;
}
function renderMap() {
  if(!trip().sample) return heading('YOUR PLACES','가고 싶은 곳부터 모아요.','저장한 장소를 하루 일정으로 연결해요.')+emptyState('첫 번째 목적지를 기다려요.','장소 검색과 직접 추가는 이후 연결해요.',link('trips','가상 여행 살펴보기'),'map');
  const filtered=places.filter(place=>placeFilter==='all'||(placeFilter==='candidate'?place.saved.startsWith('후보'):place.kind==='카페'));
  const selected=filtered.find(place=>place.id===selectedPlace)||filtered[0];
  return heading('YOUR PLACES','가고 싶은 곳부터 모아요.','저장한 장소를 하루 일정으로 연결해요.',`<button class="primary" type="button" data-action="place-plan">${icon('plus')}장소 추가</button>`)+
    `<div class="filter-row" aria-label="장소 필터">${[['all','전체 5'],['cafe','카페 1'],['candidate','일정 미정 2']].map(([id,label])=>`<button type="button" class="chip" data-action="filter-place" data-filter="${id}" aria-pressed="${placeFilter===id}">${label}</button>`).join('')}</div>
    <div class="map-layout"><section class="map-board" aria-label="가상 장소의 위치 관계 개념도"><svg class="map-drawing" viewBox="0 0 600 420" preserveAspectRatio="none" aria-hidden="true"><rect width="600" height="420" fill="#edf0e7"/><path d="M-20 0C200 110 30 220 210 290S410 330 650 440" stroke="#c6dedb" stroke-width="65" fill="none"/><path d="M0 90 600 260M70 0 430 420M0 365 600 80M300 0 580 420" stroke="#fffef9" stroke-width="22"/><path d="M0 90 600 260M70 0 430 420M0 365 600 80M300 0 580 420" stroke="#dce2d5" stroke-width="1"/><rect x="235" y="60" width="63" height="45" rx="10" fill="#d3dfbf" transform="rotate(15 235 60)"/><rect x="398" y="275" width="90" height="65" rx="15" fill="#d3dfbf" transform="rotate(15 398 275)"/></svg><span class="map-label">위치 관계 개념도 · 실제 지도 아님</span>
    ${filtered.map(place=>`<button class="map-pin ${place.id===selected.id?'active':''}" type="button" data-action="select-place" data-id="${place.id}" style="left:${place.x}%;top:${place.y}%" aria-label="${place.name} 상세 보기" aria-pressed="${place.id===selected.id}"><span>${place.id}</span><small>${place.name}</small></button>`).join('')}<div class="map-legend">직접 작성한 가상 장소 · Google 지도 연동 전</div></section>
    <div class="place-side"><div class="place-list" aria-label="저장 장소 목록">${filtered.map(place=>`<button class="place-button" type="button" data-action="select-place" data-id="${place.id}" aria-pressed="${place.id===selected.id}"><span class="place-number">${place.id}</span><span><strong>${place.name}</strong><small>${place.kind} · ${place.saved}</small></span></button>`).join('')}</div></div></div>
    <section class="place-detail" aria-live="polite"><div>${pill(selected.saved,'green')}<h3>${selected.name}</h3><p>${selected.detail}</p></div>${link('schedule','일정에서 보기')}</section><p class="hint">가상 장소 · 영업 정보 미조회 · 저장 장소와 실제 방문은 따로 관리해요.</p>`;
}
function renderSchedule() {
  if(!trip().sample) return heading('A DAY, WELL PLANNED','하루의 동선을 한눈에.','고정된 예약과 방문할 장소를 순서대로 확인하세요.')+emptyState('아직 정한 일정이 없어요.','날짜가 미정이어도 장소부터 모을 수 있어요.',link('map','장소 모으기'),'schedule');
  const days=['목','금','토','일','월'];
  const rows=[['14:00','숙소 체크인','고정 예약','체크인 14:00 · Asia/Taipei','bed'],['15:30','모닝 찻집','시간 조정 가능','예상 체류 1시간 · 일정에 저장한 장소','coffee'],['17:00','강변 산책길','시간 조정 가능','예상 체류 1시간 · 일정에 저장한 장소','pin']];
  return heading('A DAY, WELL PLANNED','하루의 동선을 한눈에.','고정된 예약과 방문할 장소를 순서대로 확인하세요.',`<button class="primary" type="button" data-action="schedule-plan">${icon('plus')}일정 추가</button>`)+
    `<div class="day-tabs" aria-label="일정 날짜">${days.map((day,index)=>`<button class="day-tab" type="button" data-action="select-day" data-day="${index}" aria-pressed="${selectedDay===index}"><small>DAY ${index+1}</small><strong>1.${21+index}<span>${day}</span></strong></button>`).join('')}</div>
    <div class="schedule-layout"><section><div class="section-heading"><h2>${selectedDay+1}일차 <span>${selectedDay===0?'도착하는 날':'아직 여유로운 하루'}</span></h2><span class="timezone">타이베이 현지 시각</span></div>
    ${selectedDay===0?`<ol class="timeline">${rows.map(([time,name,status,detail,type],index)=>`<li><time datetime="2027-01-21T${time}:00+08:00">${time}</time><span class="timeline-line" aria-hidden="true"></span><article class="timeline-card"><span class="timeline-icon">${icon(type)}</span><div>${pill(status,status==='고정 예약'?'orange':'')}<h3>${name}</h3><p>${detail}</p>${type==='bed'?'<button class="text-link" type="button" data-action="booking" data-type="hotel">예약 보기 '+icon('arrow')+'</button>':link('map','장소 보기')}</div><span class="timeline-index" aria-hidden="true">0${index+1}</span></article></li>`).join('')}</ol>`:emptyState('아직 정한 일정이 없어요.','가고 싶은 장소를 모은 뒤 이 날짜에 배치해요.',link('map','모아둔 장소 보기'),'schedule')}</section>
    <aside class="panel day-overview"><span class="section-kicker">DAY ${selectedDay+1} OVERVIEW</span><h2>${selectedDay===0?'3개의 일정':'일정 없음'}</h2><div class="day-facts"><span>고정 예약<strong>${selectedDay===0?'1건':'0건'}</strong></span><span>방문 예정<strong>${selectedDay===0?'2곳':'0곳'}</strong></span><span>현지 시간대<strong>UTC+08:00</strong></span></div>${link('map','장소 지도 보기')}</aside></div>
    <p class="hint">Asia/Taipei · 예정 일정이에요. 일정에 넣었다는 이유로 방문 완료 처리하지 않아요.</p>`;
}
function render(focus=false) {
  const active=document.activeElement;
  const focusData=!focus&&active?.dataset.action?{data:JSON.stringify({...active.dataset}),className:active.classList[0]}:null;
  const screen=route();
  const label=navigation.find(([id])=>id===screen)?.[1]||'내 여행';
  document.title=`Yeomoa · ${label} · 시안 v0.2`;
  document.querySelector('#sidebar-trip').innerHTML=`${escapeHTML(trip().name)}<small>${dateRange(trip())}</small>`;
  const nav=navigation.map(([id,text])=>`<a class="nav-item ${screen===id?'active':''}" href="#${id}" ${screen===id?'aria-current="page"':''}>${icon(id)}<span>${text}</span></a>`).join('');
  document.querySelector('#desktop-nav').innerHTML=nav;
  document.querySelector('#mobile-nav').innerHTML=nav;
  document.querySelector('#mobile-nav').hidden=screen==='trips';
  document.body.classList.toggle('trip-list-view',screen==='trips');
  document.querySelector('#breadcrumb').innerHTML=screen==='trips'?'<span>여행 준비부터 일정까지, 한곳에.</span>':`<a href="#trips">내 여행</a><span>/</span><a href="#home">${escapeHTML(trip().name)}</a><span>/</span><span>${label}</span>`;
  document.querySelector('[aria-label="동행자와 공유 범위 보기"]').innerHTML=icon('people')+'<span>동행</span>';
  content.innerHTML=({home:renderHome,trips:renderTrips,prep:renderPrep,bookings:renderBookings,map:renderMap,schedule:renderSchedule}[screen])();
  if(focus){content.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}
  else if(focusData){[...content.querySelectorAll('[data-action]')].find(element=>JSON.stringify({...element.dataset})===focusData.data&&element.classList[0]===focusData.className)?.focus({preventScroll:true});}
}
function toast(message) {
  const element=document.querySelector('#toast');
  clearTimeout(toastTimer);element.textContent=message;element.classList.add('visible');
  toastTimer=setTimeout(()=>element.classList.remove('visible'),3300);
}
function showDialog(title,body) {
  dialogOpener=document.activeElement;
  document.querySelector('#dialog-content').innerHTML=`<h2 id="dialog-title">${title}</h2>${body}`;
  if(!dialog.open) dialog.showModal();
}
function closeDialog(){dialog.close();}
dialog.addEventListener('close',()=>{if(dialogOpener?.isConnected)dialogOpener.focus();});
function showGuide(){
  showDialog('여행 준비, 필요한 것에 집중해요.',`<p>이번 시안은 기능을 더하는 대신, 필요한 정보와 다음 행동이 먼저 보이게 다듬었어요.</p><ol class="guide-steps"><li><b>01</b><div><strong>노트·메모 화면 제외</strong><span>기록은 우선 범위에서 보류하고 준비·예약·장소·일정에 집중해요.</span></div></li><li><b>02</b><div><strong>예약을 바로 찾게</strong><span>준비 안에 있던 예약을 독립 메뉴로 꺼냈어요.</span></div></li><li><b>03</b><div><strong>담당은 선택 옵션으로</strong><span>지정 없이 추가하고, 필요할 때 항목의 추가 옵션에서 정해요.</span></div></li><li><b>04</b><div><strong>가볍고 간결한 영문 워드마크</strong><span>이름은 유지하고 상단은 첫 글자를 대문자로 쓴 Yeomoa로 정돈했어요. ‘여행 준비부터 일정까지, 한곳에.’로 앱의 역할을 전해요.</span></div></li></ol><div class="guide-note">가상 데이터 시안이에요. 입력은 탭 메모리에서만 유지되고 새로고침하면 사라져요. 실제 로그인·저장·공유·지도는 개발 전이에요.</div><div class="dialog-actions"><button class="primary" type="button" data-action="close">화면 살펴보기</button></div>`);
}
function showTripForm(){
  showDialog('다음 여행을 시작해요.',`<p>이름과 목적지만 정하면 돼요. 날짜는 나중에 넣어도 괜찮아요.</p><form id="trip-form"><div class="form-fields"><label>여행 이름<input name="name" required maxlength="60" placeholder="예: 우리의 봄 여행" autocomplete="off"></label><label>국가·도시<input name="city" required maxlength="60" placeholder="예: 일본 · 교토" autocomplete="off"></label><label class="check-label"><input type="checkbox" name="undecided" checked>날짜는 아직 미정이에요</label><div class="date-fields" hidden><label>시작일<input type="date" name="start" disabled></label><label>종료일<input type="date" name="end" disabled></label></div></div><p class="form-error" id="form-error" role="alert"></p><p class="form-footnote">시안 체험 · 새로고침하면 입력이 사라져요.</p><div class="dialog-actions"><button class="secondary" type="button" data-action="close">취소</button><button class="primary" type="submit">여행 만들기</button></div></form>`);
}
function showTaskForm(id){
  const task=trip().tasks.find(item=>item.id===id);
  const owners=trip().sample?['나','지우']:['나'];
  showDialog(task?'준비 항목 수정':'어떤 준비가 필요한가요?',`<p>준비할 일만 적으면 돼요. 담당자 지정은 선택이에요.</p><form id="task-form" data-id="${id||''}"><div class="form-fields"><label>준비할 일<input name="name" required maxlength="100" value="${escapeHTML(task?.name||'')}" placeholder="예: 여행자보험 가입하기"></label><div class="date-fields"><label>상태<select name="status">${Object.entries(statusNames).map(([value,label])=>`<option value="${value}" ${task?.status===value?'selected':''}>${label}</option>`).join('')}</select></label><label>기한 · 선택<input name="due" type="date" value="${task?.due||''}"></label></div><details class="extra-options"><summary>추가 옵션 <span>담당·공유 범위</span></summary><div class="extra-fields"><label>담당자 · 선택<select name="owner"><option value="">지정 안 함</option>${owners.map(owner=>`<option ${task?.owner===owner?'selected':''}>${owner}</option>`).join('')}</select></label><label>공유 범위<select name="scope"><option ${task?.scope==='공동'?'selected':''}>공동</option><option ${task?.scope==='나만 보기'?'selected':''}>나만 보기</option></select></label></div></details></div><p class="form-error" id="form-error" role="alert"></p><p class="form-footnote">시안 체험 · 실제 공유 권한은 아직 연결 전이에요.</p><div class="dialog-actions"><button class="secondary" type="button" data-action="close">취소</button><button class="primary" type="submit">${task?'수정':'추가'}하기</button></div></form>`);
}
function showBooking(type){
  const flight=type==='flight';
  showDialog(flight?'인천 → 타이베이':'시내 숙소 · 4박',`<p>가상 예약 상세 · 예약과 결제 상태를 따로 확인해요.</p>${pill('예약 확정','green')} ${pill(flight?'결제 완료':'현장 결제 예정','orange')}<dl class="details-list">${flight?'<dt>출발</dt><dd>2027.01.21 09:00<br>Asia/Seoul · UTC+09:00</dd><dt>도착</dt><dd>2027.01.21 10:50<br>Asia/Taipei · UTC+08:00</dd><dt>가상 금액</dt><dd>KRW 380,000</dd>':'<dt>체크인</dt><dd>2027.01.21 14:00</dd><dt>체크아웃</dt><dd>2027.01.25 11:00</dd><dt>현지 시각</dt><dd>Asia/Taipei · UTC+08:00</dd><dt>가상 금액</dt><dd>TWD 12,800</dd>'}<dt>공유 범위</dt><dd>이 여행의 참여자</dd><dt>첨부자료</dt><dd>등록된 파일 없음</dd></dl><div class="guide-note">화면 구성용 예시예요. 실제 예약·결제·파일 업로드는 연결 전이에요.</div>`);
}
const plans={
  'booking-plan':['예약을 한곳에 모아요.','항공·숙소·교통·투어를 직접 입력하고 예약 상태, 결제 상태, 첨부자료를 관리하는 기능을 계획해요. 현재는 가상 예약 카드와 상세를 볼 수 있어요.'],
  'place-plan':['가고 싶은 곳을 저장해요.','장소 검색, 지도 링크, 직접 핀 추가를 계획해요. 지금은 가상 장소의 핀·목록 선택과 필터를 체험할 수 있어요.'],
  'schedule-plan':['장소를 하루 일정으로 연결해요.','저장한 장소를 날짜에 배치하고 시간 미정 항목과 고정 예약을 구분해요. 현재는 첫날 일정 예시와 다른 날짜의 빈 화면을 볼 수 있어요.'],
};
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action]');if(!button)return;
  const action=button.dataset.action;
  if(action==='close')return closeDialog();
  if(action==='guide')return showGuide();
  if(action==='create-trip')return showTripForm();
  if(action==='open-trip'){currentTripId=button.dataset.id;taskFilter='all';selectedDay=0;location.hash='home';render(true);return;}
  if(action==='add-task')return showTaskForm();
  if(action==='edit-task')return showTaskForm(Number(button.dataset.id));
  if(action==='toggle-owners'){showOwners=!showOwners;render();return;}
  if(action==='filter-task'){taskFilter=button.dataset.filter;render();return;}
  if(action==='toggle-task'){
    const task=trip().tasks.find(item=>item.id===Number(button.dataset.id));
    if(!task||task.status==='na')return;
    task.status=task.status==='done'?'todo':'done';render();
    content.querySelector(`[data-action="toggle-task"][data-id="${task.id}"]`)?.focus({preventScroll:true});
    toast(`${task.name} · ${statusNames[task.status]}`);return;
  }
  if(action==='filter-place'){placeFilter=button.dataset.filter;render();return;}
  if(action==='select-place'){selectedPlace=Number(button.dataset.id);render();return;}
  if(action==='select-day'){selectedDay=Number(button.dataset.day);render();return;}
  if(action==='booking')return showBooking(button.dataset.type);
  if(action==='people')return showDialog('함께 준비하는 여행',`<p>${trip().sample?'나와 지우, 가상 참여자 2명':'가상 사용자 나 1명'}의 여행이에요. 참여자 초대와 공유는 이후 연결해요.</p><dl class="details-list"><dt>나</dt><dd>관리자 · 여행과 참여자 관리</dd>${trip().sample?'<dt>지우</dt><dd>편집자 · 공동 준비와 일정 편집</dd>':''}<dt>준비 담당</dt><dd>필수 아님 · 항목의 추가 옵션에서 선택</dd></dl><div class="guide-note">담당 지정과 여행 접근 권한은 별개예요. 실제 서비스에서는 여행별 권한과 동시 수정 충돌을 검증해요.</div>`);
  if(plans[action])return showDialog(plans[action][0],`<p>${plans[action][1]}</p><div class="dialog-actions"><button class="primary" type="button" data-action="close">확인</button></div>`);
});
document.addEventListener('change',event=>{
  if(event.target.name==='undecided'){
    const fields=document.querySelector('#trip-form .date-fields');
    fields.hidden=event.target.checked;
    fields.querySelectorAll('input').forEach(input=>{input.disabled=event.target.checked;input.required=!event.target.checked;});
  }
});
document.addEventListener('submit',event=>{
  if(!['trip-form','task-form'].includes(event.target.id))return;
  event.preventDefault();const form=event.target;const data=new FormData(form);
  const name=String(data.get('name')||'').trim();
  const fail=message=>{document.querySelector('#form-error').textContent=message;};
  if(!name)return fail('이름을 입력해 주세요.');
  if(form.id==='trip-form'){
    const city=String(data.get('city')||'').trim();if(!city)return fail('국가·도시를 입력해 주세요.');
    const undecided=data.has('undecided');const start=undecided?'':String(data.get('start')||'');const end=undecided?'':String(data.get('end')||'');
    if(!undecided&&(!start||!end))return fail('시작일과 종료일을 함께 입력해 주세요.');
    if(start&&end<start)return fail('종료일은 시작일과 같거나 이후여야 해요.');
    currentTripId=`draft-${Date.now()}`;trips.push({id:currentTripId,name,city,start,end,tasks:[]});
    closeDialog();location.hash='home';render(true);toast('임시 여행을 만들었어요. 새로고침하면 사라져요.');
  }else{
    const id=Number(form.dataset.id);const task=trip().tasks.find(item=>item.id===id);
    const values={name,owner:String(data.get('owner')||''),status:String(data.get('status')),due:String(data.get('due')||''),scope:String(data.get('scope')||'공동')};
    if(task)Object.assign(task,values);else trip().tasks.push({id:Date.now(),...values});
    taskFilter='all';closeDialog();render();toast(`준비 항목을 ${task?'수정':'추가'}했어요.`);
  }
});
window.addEventListener('hashchange',()=>render(true));
render();

'use strict';

// Independent sample dates. Switching time should not mark a user's checklist as done.
let phase=1;
const scenarios=[tasks.slice(), ...[1,2].map(()=>tasks.map(t=>({...t,status:2})))];
const initialDay=[0,1,3];
// Actual visits in the example remain independent of later itinerary changes.
const visited=[
  [4,25,26,30],[0,26,78,12],[1,26,71,31],[5,26,55,56],
  [2,26,19,52],[3,26,36,60],[7,27,13,85],[6,28,50,32]
];
const updates=[
  ['하린','숙소 무료 취소 기한을 추가했어요.','어제'],
  ['민준','메구로강 벚꽃길을 일정에 추가했어요.','10분 전'],
  ['하린','숙박비를 정산에 추가했어요.','어제']
];
const seen=new Set();
Object.assign(paths,{
  compass:'M21 3 3 10l8 3 3 8 7-18Z',
  walk:'M14 5a1.6 1.6 0 1 1 0-3.2A1.6 1.6 0 1 1 14 5ZM5 12l2-3 5-2 4 5h4M12 7l-2 7 5 3 1 5M10 14l-2 4-4 3',
  wallet:'M19 8V4H6a3 3 0 0 0 0 6h15v11H6a3 3 0 0 1-3-3V7M21 14h-5v3h5',
  bell:'M4 18h16l-2-3V9a6 6 0 0 0-12 0v6zM10 21q2 2 4 0',
  map:'m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16',
  cup:'M3 5h14v6a7 7 0 0 1-14 0ZM17 6h1a4 4 0 1 1 0 8h-2M3 21h16',
  expand:'M5 10V5h5m4 0h5v5m0 4v5h-5m-4 0H5v-5',
  chart:'M11 3a9 9 0 1 0 10 10H11ZM15 2v7h7a9 9 0 0 0-7-7Z'
});
function changePhase(id){
  scenarios[phase]=tasks.slice();
  phase=id;
  tasks.splice(0,tasks.length,...scenarios[id]);
  day=initialDay[id];filter=category=0;
  if(page==='home')render();else location.hash='home';
  window.scrollTo(0,0);
  document.querySelector('.stages [aria-pressed=true]').focus({preventScroll:true});
}
function departureView(){
  const visible=tasks.slice(0,5);
  return `<div class="columns">
    <section class="card">${section('prep','출발 전 할 일')}${progress()}
      <div class="tasks">${visible.map(task).join('')}</div>
      <button data-act="task" class="add">${icon('plus')} 할 일 추가</button>
    </section>
    <section class="card">${section('book','다가오는 예약')}
      <button class="deadline" data-act="booking" data-id="2">${icon('clock')} 숙소 무료 취소 · 3.16 오후 6시까지 ${icon('right')}</button>
      <div class="bookings">${bookings.slice(0,3).map(booking).join('')}</div>
      <a class="add" href="#day" data-act="first">${icon('day')} 첫날 일정 보기 ${icon('right')}</a>
    </section></div>`;
}
function routeMap(interactive=true){
  const tag=interactive?'button':'div';
  return `<${tag} class="street-map" ${interactive?'data-act="directions"':'role="img"'} aria-label="센소지에서 구라마에 커피까지 예시 경로 보기">
    <svg viewBox="0 0 540 210" preserveAspectRatio="none" aria-hidden="true">
      <path class="outline" d="M338 54L284 73L299 114L222 140L215 119L147 143"/>
      <path class="track" d="M338 54L284 73L299 114L222 140L215 119L147 143"/>
    </svg>
    <span class="from-point"><span>센소지</span></span>
    <span class="to-point"><i>${icon('cup')}</i><span>구라마에 커피</span></span>
    ${interactive?`<span class="expand">${icon('expand')}</span>`:''}<span class="example">예시 경로</span>
  </${tag}>`;
}
function timeline(){
  const items=route[1],next=items.findIndex(([time])=>time>'10:50');
  return `<section class="card today"><div class="section">
      <h2>${icon('day')}오늘의 일정 <span>${items.length}</span></h2>
      <a href="#day" data-act="today">전체 보기 ${icon('right')}</a></div>
    <div class="events">${items.map(([time,,id],i)=>`
      <button class="event ${i===next?'upcoming':i<next?'past':''}" data-act="place" data-id="${id}">
        <time>${time}</time><span class="rail"><i>${i<next?icon('check'):''}</i></span>
        ${picture(id)}<span class="grow"><b>${places[id][0]}</b><small>${places[id][2]} · ${places[id][1]}</small></span>
        ${i===next?chip('다음','green'):''}${icon('right')}
      </button>`).join('')}</div>
    </section>`;
}
function todayView(){
  const [time,,id]=route[1].find(([time])=>time>'10:50');
  const [hh,mm]=time.split(':').map(Number);
  const known=id===1&&time==='11:30'&&route[1].findIndex(item=>item[0]>'10:50')===1;
  return `<div class="columns current">
    <section class="card destination">
      <div class="next-head"><span>${icon('compass')} 다음 목적지</span><time>3.26 (금) · 현지 10:50</time></div>
      <div class="next-name"><h2>${places[id][0]}</h2>${chip((hh*60+mm-650)+'분 후','peach')}</div>
      <div class="facts">${icon('clock')}${time} 방문 예정 ${known?`<i></i>${icon('walk')}도보 18분 · 1.4 km`:`<i></i>${esc(places[id][2])}`}</div>
      ${known?routeMap():`<button class="destination-photo" data-act="place" data-id="${id}">${picture(id)}</button>`}
      <div class="actions">
        <button class="primary" data-act="${known?'directions':'place'}" data-id="${id}">${icon('compass')}${known?'길찾기':'장소 보기'}</button>
        <button class="outline-btn" data-act="files">${icon('book')}예약 자료</button>
      </div></section>
    ${timeline()}
  </div>`;
}
function money(amount){return '¥'+amount.toLocaleString('en-US');}
const spent=[46000,73800,123600];
function returnView(){
  return `<div class="columns memories"><section class="card">
    <div class="section"><h2>${icon('map')}다녀온 곳 <span>${visited.length}</span></h2><button data-act="visits">지도 보기 ${icon('right')}</button></div>
    <button data-act="visits" class="mem-photo">${picture(2)}<span>메구로강 벚꽃길<small>3.26 (금) · 나카메구로</small></span></button>
    <div class="memory-strip">${[0,1,3].map(id=>`<button data-act="place" data-id="${id}" aria-label="${places[id][0]}">${picture(id)}</button>`).join('')}
      <button data-act="visits" aria-label="방문 기록 4곳 더 보기">${picture(4)}<span>+4</span></button></div>
    </section>
    <section class="card"><div class="section"><h2>${icon('wallet')}여행 경비와 정산</h2><button data-act="cost">상세 보기 ${icon('right')}</button></div>
      <div class="cost-overview"><div class="ring"><b>69%</b></div>
        <div><small>전체 지출</small><h3>${money(spent[phase])}</h3><small>예산 ¥180,000 중</small></div></div>
      <div class="balance"><span>내 부담액</span><b>¥41,200</b></div>
      <div class="balance"><span>내가 결제한 금액</span><b>¥62,400</b></div>
      <div class="balance final"><span>내가 받을 금액</span><b>¥21,200</b></div>
      <button data-act="settle" class="primary wide">정산 내역 보기 ${icon('arrow')}</button></section></div>`;
}
function shortcut(key,act,title,subtitle,extra=''){
  return `<button class="shortcut" data-act="${act}"><span class="tile ${key}">${icon(key)}</span><span class="grow"><small>${title}</small><b>${subtitle}</b></span>${extra}${icon('right')}</button>`;
}
function home(){
  const [name,action]=updates[phase];
  const moneyLink=phase===2?shortcut('map','visits','내 방문 지도','3박 4일 · 8곳 방문'):shortcut('wallet','cost','여행 경비',money(spent[phase])+' 사용',`<progress value="${spent[phase]}" max="180000" aria-label="예산 사용액"></progress>`);
  return ticket()+[departureView,todayView,returnView][phase]()+`
    <section class="shortcuts" aria-label="여행 바로가기">
      ${moneyLink}
      ${shortcut('bell','updates','동행 소식',name+' · '+action,seen.has(phase)?'':'<span class="unread" aria-label="읽지 않음"></span>')}
    </section>
    ${phase===2?'':`<section class="saved">${section('pin','저장한 장소',places.length)}<div class="gallery">${places.slice(0,4).map(place).join('')}</div></section>`}`;
}
function overviewAction(act,id){
  switch(act){
    case 'first':day=0;return;
    case 'today':day=1;return;
    case 'directions':
      modal('센소지 → 구라마에 커피',`<div class="walk-summary">${icon('walk')} 도보 약 18분 · 1.4 km</div>
        ${routeMap(false)}
        <p>10:50에 출발하면 11:08 도착 예정이에요. 방문 예정 시각까지 22분 여유가 있어요.</p>
        <p class="note">시안용 예시 경로와 예상 시간입니다. 실제 길 안내는 제공하지 않아요.</p>
        <button type="button" data-act="close" class="primary wide">확인</button>`);return;
    case 'files':
      return modal('예약 자료',`<p>여행에 저장한 자료 4개</p>${[2,3,0,1].map(i=>`<button type="button" class="booking" data-act="file" data-id="${i}"><span class="tile ${bookings[i][0]}">${icon(bookings[i][0])}</span><span class="grow"><b>${bookings[i][1]}</b><small>${bookings[i][5]}.pdf</small></span>${icon('right')}</button>`).join('')}`);
    case 'cost':{
      const n=spent[phase];
      return modal(phase===2?'경비 상세':'여행 경비',`<div class="bill"><small>${phase===2?'3박 4일 · 3명 · 8곳 방문':'도쿄 · 3명'}</small><h3>${money(n)}</h3>
        <progress aria-label="경비 사용액" value="${n}" max="180000"></progress>예산 ¥180,000 중 ${money(180000-n)} 남음</div>
        ${['교통','숙소','식비·기타'].map((item,i)=>`<div class="balance"><span>${item}</span><b>${money([[46000,0,0],[46000,21000,6800],[46000,63000,14600]][phase][i])}</b></div>`).join('')}
        ${phase===2?'<button type="button" data-act="settle" class="primary wide">정산 내역 보기</button>':''}`);
    }
    case 'settle':return modal('내가 받을 금액',`<div class="bill"><small>3명 균등 분담 · 1인 ¥41,200</small><h3>¥21,200</h3></div>
      ${['하린','민준'].map((name,i)=>`<div class="person"><span class="avatar a${i+1}">${name[0]}</span>${name} → 지우 (나)<b>${i?'¥18,000':'¥3,200'}</b></div>`).join('')}<p>예시 지출로 계산한 금액이에요. 실제 송금은 이루어지지 않아요.</p>`);
    case 'updates':{
      seen.add(phase);render();
      const [name,action,when]=updates[phase];
      return modal('동행 소식',`<div class="person"><span class="avatar a${team.indexOf(name)}">${name[0]}</span>${name}<small>${when}</small></div><p>${action}</p>
        <button class="primary wide" type="button" data-act="${['booking','show-day','cost'][phase]}" data-id="2">${['예약 보기','일정 보기','경비 보기'][phase]}</button>`);
    }
    case 'show-day':day=1;return navigate('day');
    case 'visits':return visitMap();
    case 'marker':return highlightVisit(id);
  }
}
function visitMap(){
  modal('다녀온 곳 · 8곳',`
    <div class="visit-map">
      <svg viewBox="0 0 360 260" preserveAspectRatio="none" aria-hidden="true">
        <path fill="#b0dbef" d="M360 155L277 168 263 195 249 184 244 201 217 178 223 163 198 152 177 176 187 210 164 260H360Z"/>
        <path d="M286 0Q332 74 261 125L230 184" fill="none" stroke="#b0dbef" stroke-width="11"/>
        <path d="M86 82C30 4 222 -10 212 95S116 216 86 82Z" stroke="#fff" stroke-width="6" fill="none"/>
        <path d="M86 82C30 4 222 -10 212 95S116 216 86 82Z" stroke="#a1bea0" stroke-dasharray="4 3" stroke-width="3" fill="none"/>
        <path fill="#b7dbb6" d="M130 78l22-6 20 22-24 33-24-13Z"/>
      </svg>
      ${visited.map(([id,,x,y],i)=>`<button type="button" data-act="marker" data-id="${i}" aria-label="${i+1}. ${places[id][0]}" style="left:${x}%;top:${y}%">${i+1}</button>`).join('')}
      <span>도쿄만</span>
    </div>
    <p class="note">숫자를 누르면 방문한 장소가 보여요. 위치는 예시입니다.</p>
    <div class="visit-info" aria-live="polite"></div>
    <div class="visit-nav"><button type="button" data-act="marker">${icon('back')} 이전</button>
      <b></b><button type="button" data-act="marker">다음 ${icon('arrow')}</button></div>`);
  highlightVisit(0);
}
function highlightVisit(index){
  const [id,date]=visited[index];
  const [label,kind,district]=places[id];
  dialog.querySelectorAll('.visit-map button').forEach((button,i)=>button.setAttribute('aria-pressed',i===index));
  dialog.querySelector('.visit-info').innerHTML=`<div class="place-detail">${picture(id)}<div><b>${label}</b><p>3월 ${date}일 · ${district} · ${kind}</p></div></div>`;
  dialog.querySelector('.visit-nav b').textContent=(index+1)+' / '+visited.length;
  dialog.querySelectorAll('.visit-nav button').forEach((button,i)=>button.dataset.id=(index+(i?1:-1)+visited.length)%visited.length);
}
render();

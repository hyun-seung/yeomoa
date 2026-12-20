'use strict';
const $=s=>document.querySelector(s);
const paths={
  home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  prep:'M9 4H6a2 2 0 0 0-2 2v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8.5 14l2.5 2.5 5-5',
  book:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 5v2m0 4v2m0 4v2',
  pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  day:'M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM7 3v4m10-4v4M3 10h18',
  down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',plus:'M5 12h14M12 5v14',x:'m6 6 12 12M18 6 6 18',
  check:'m5 12 4.6 4.6L19 7',edit:'m4 15 12-12 5 5-12 12-6 1Zm10-10 5 5',
  clip:'m20 11-8.3 8.3a5.5 5.5 0 0 1-7.8-7.8l9-9a3.8 3.8 0 0 1 5.4 5.4l-9 9a2 2 0 0 1-2.8-2.8l8-8',
  plane:'M22 2c-2-1-4 1-5 2l-4 4-9-2-2 2 8 4-4 5-3-1-1 1 5 5 1-1-1-3 5-4 4 8 2-2-2-9 4-4c1-1 3-3 2-5Z',
  bed:'M3 19V5m0 10h18v4m0-4v-4a2 2 0 0 0-2-2h-7v6M8 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  train:'M5 5q0-3 7-3t7 3v11q0 2-2 2H7q-2 0-2-2ZM5 6h14m-14 6h14m-7-6v6m-4 3h.5m7 0h.5M9 18l-3 4m9-4 3 4',
  lock:'M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3',
  arrow:'M4 12h16m-6-6 6 6-6 6',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  bookmark:'M6 3h12v18l-6-4-6 4Z',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  back:'M20 12H4m6-6-6 6 6 6',bag:'M3 7h18v13H3ZM9 7V3h6v4M7 7v13M17 7v13'
};
const icon=k=>`<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const tabs={home:'요약',prep:'준비',book:'예약',pin:'장소',day:'일정'};
const statuses=['할 일','진행 중','완료','해당 없음'];
const team=['지우','하린','민준'];
const dialog=$('dialog');
const people=()=>team.map((n,i)=>`<span class="avatar a${i}">${n[0]}</span>`).join('');
const chip=(text,tone='')=>`<span class="chip ${tone}">${esc(text)}</span>`;
let trip='도쿄 봄 여행', page='home', filter=0, category=0, day=0, toastTimer;
const tasks=[
  ['여행자 보험 가입하기',0,13],['엔화 환전하기',1,15],['eSIM 구매하기',0,18],
  ['여권 유효기간 확인',2,0],['항공권 예약하기',2,0],['숙소 예약하기',2,0],['공항철도 시간 확인',2,0],
  ['비짓 재팬 웹 등록',0,22],['기내용 짐 챙기기',0,24],['교통카드 준비',2,0]
].map(([name,status,due])=>({name,status,due,owner:'',private:false}));
tasks[2].private=true;
const bookings=[
  ['plane','인천 → 도쿄 나리타','3.25 (목)','09:10','대한항공 KE703','항공권','결제 완료','11:35 도착 · 제1터미널'],
  ['train','나리타 익스프레스','3.25 (목)','12:45','나리타 공항 → 시부야','승차권','결제 완료','14:05 도착 · 시부야역'],
  ['bed','시부야 스트림 호텔','3.25 (목)','15:00','3박 · 3.28 (일) 체크아웃','숙박 확인서','현장 결제','도쿄 시부야구 · 객실 1개'],
  ['plane','도쿄 나리타 → 인천','3.28 (일)','18:20','대한항공 KE704','항공권','결제 완료','21:00 도착 · 제2터미널']
];
const places=[
  ['센소지','명소','아사쿠사'],['구라마에 커피','카페','구라마에'],['메구로강 벚꽃길','산책','나카메구로'],['도쿄 타워','명소','미나토'],
  ['시부야 스크램블','명소','시부야'],['츠키지 스시','맛집','츠키지'],['도쿄역','명소','마루노우치'],['가마쿠라 해변','산책','가마쿠라']
];
const days=['3.25 목','3.26 금','3.27 토','3.28 일'];
const route=[
  [['09:10','book',0],['12:45','book',1],['15:00','book',2],['16:30','pin',4],['18:30','pin',3]],
  [['09:00','pin',0],['11:30','pin',1],['15:00','pin',2]],
  [['10:00','pin',7]],
  [['10:00','pin',5],['12:00','pin',6],['18:20','book',3]]
];
function ticket(){
  return `<section class="ticket" aria-label="여행 정보">
    <div class="scene">
      <div class="where"><span class="flag"></span> 일본 · 도쿄</div>
      <div class="trip-name"><h1 class="${trip.length>9?'long':''}">${esc(trip)}</h1><button class="pen" data-act="edit" aria-label="여행 이름 수정">${icon('edit')}</button></div>
      <div class="dates">${icon('day')}2027. 3. 25 (목) – 3. 28 (일) <span>3박 4일</span></div>
      <button data-act="people" class="party"><span class="avatars" aria-hidden="true">${people()}</span>동행 3명 ${icon('right')}</button>
    </div>
    <div class="stub"><div class="air"><i></i>${icon('plane')}<i></i></div><div class="until">출발까지</div><strong>D-12</strong><div class="barcode"></div><div class="code">ICN – NRT</div></div>
  </section>`;
}
function section(key,label,count=''){
  return `<div class="section"><h2>${icon(key)}${label}${count?`<span>${count}</span>`:''}</h2><a href="#${key}" aria-label="${label} 전체 보기">전체 보기 ${icon('right')}</a></div>`;
}
function progress(){
  const total=tasks.filter(t=>t.status!==3).length, done=tasks.filter(t=>t.status===2).length;
  const percent=total?Math.round(done/total*100):0;
  return `<div class="progress"><b>${done}<span> / ${total} 완료</span></b><progress aria-label="준비 완료율" value="${percent}" max="100"></progress><strong>${percent}%</strong></div>`;
}
function task(t){
  const id=tasks.indexOf(t);
  const tag=t.status>1?'':t.due===13?chip('오늘','peach'):t.due?`<time>3.${t.due}까지</time>`:'';
  return `<div class="task ${t.status>1?'done':''}">
    <button data-act="tick" data-id="${id}" class="tick" aria-label="${esc(t.name)} 완료" aria-pressed="${t.status===2}" ${t.status===3?'disabled':''}><span>${t.status===2?icon('check'):t.status===3?'–':''}</span></button>
    <button data-act="task" data-id="${id}" class="task-name"><span>${esc(t.name)}</span>${t.private?'<span aria-label="나만 보기" role="img">'+icon('lock')+'</span>':''}${t.status===1?chip('진행 중','blue'):t.status===3?chip(statuses[3]):''}
    ${page==='prep'&&t.owner?chip(t.owner+' 담당'):''}<i></i>${tag}</button></div>`;
}
function booking(b,i){
  return `<button class="booking" data-act="booking" data-id="${i}">
    <span class="tile ${b[0]}">${icon(b[0])}</span><span class="grow"><b>${b[1]}</b><small>${b[2]} · ${b[3]}${page==='book'?' · '+b[4]:''}</small></span>
    <span class="meta">${page==='book'?chip(b[6]):''}${chip('예약 확정','green')}<small>${icon('clip')} 1</small></span>${icon('right')}</button>`;
}
function picture(i){return `<span class="photo" style="background-position:${i%4*100/3}% ${i<4?0:100}%"></span>`;}
function place(p,i){
  return `<button class="place" data-act="place" data-id="${i}"><span class="art">${picture(i)}</span><b>${p[0]}</b><small>${p[2]} · ${p[1]}</small></button>`;
}
function home(){
  return ticket()+`<div class="columns"><section class="card">${section('prep','출발 전 할 일')}${progress()}
    <div class="tasks">${tasks.slice(0,5).map(task).join('')}</div>
    <button data-act="task" class="add">${icon('plus')} 할 일 추가</button></section>
    <section class="card">${section('book','다가오는 예약')}<div class="bookings">${bookings.slice(0,3).map(booking).join('')}</div>
    <a class="add" href="#day" data-act="first">${icon('day')} 첫날 일정 보기 ${icon('right')}</a></section></div>
    <section class="saved">${section('pin','저장한 장소',places.length)}<div class="gallery">${places.slice(0,4).map(place).join('')}</div></section>`;
}
function header(label,action=''){
  return `<div class="intro"><div><a href="#home">${icon('back')} ${esc(trip)}</a><h1>${label}</h1></div>${action}</div>`;
}
function choices(labels,active,act){
  return `<div class="choices">${labels.map((label,i)=>`<button data-act="${act}" data-id="${i}" aria-pressed="${active===i}">${label}</button>`).join('')}</div>`;
}
function prep(){
  const filtered=tasks.filter(t=>[true,t.status<2,t.status===2,t.private][filter]);
  return header('출발 전 할 일',`<button class="primary" data-act="task">${icon('plus')} 할 일 추가</button>`)+
    `<section class="card focus">${progress()}${choices(['전체','남은 일','완료','나만 보기'],filter,'filter')}
    ${filtered.map(task).join('')||'<p class="empty">이 목록에 표시할 일이 없어요.</p>'}</section>`;
}
function book(){
  return header('예약과 첨부자료')+`<section class="card focus">${bookings.map(booking).join('')}</section>`;
}
function pin(){
  return header('저장한 장소')+choices(['전체','명소','카페','맛집','산책'],category,'category')+
    `<div class="gallery">${places.map((p,i)=>category===0||p[1]===['','명소','카페','맛집','산책'][category]?place(p,i):'').join('')}</div>`;
}
function schedule(){
  const items=route[day];
  return header('하루 일정',`<a href="#pin" class="primary">${icon('plus')} 장소 넣기</a>`)+
    choices(days,day,'day')+`<div class="card focus"><div class="section"><h2>${day+1}일차 <span>${items.length}개 일정</span></h2><small>일본 현지 시각</small></div>
    ${items.map(([time,type,id],i)=>{
      const fixed=type==='book', b=bookings[id];
      return `<button class="stop" data-act="${fixed?'booking':'place'}" data-id="${id}"><time>${time}</time><span class="dot">${i+1}</span>${fixed?`<span class="tile ${b[0]}">${icon(b[0])}</span>`:picture(id)}
      <span class="grow"><b>${fixed?b[1]:places[id][0]}</b><small>${fixed?'예약 · '+b[4]:places[id][2]+' · '+places[id][1]}</small></span>${icon('right')}</button>`;
    }).join('')}</div>`;
}
function render(){
  page=Object.hasOwn(tabs,location.hash.slice(1))?location.hash.slice(1):'home';
  document.title=`Yeomoa · ${trip} · ${tabs[page]}`;
  $('nav').innerHTML=Object.entries(tabs).map(([k,v])=>`<a href="#${k}" ${page===k?'aria-current="page"':''}>${icon(k)}${v}</a>`).join('');
  $('#main').innerHTML=({home,prep,book,pin,day:schedule})[page]();
}
function notify(text){
  const t=$('#toast');t.textContent=text;t.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2200);
}
function modal(title,html,save='',onSave){
  dialog.innerHTML=`<div class="section"><h2 id="title">${esc(title)}</h2><button data-act="close" aria-label="닫기">${icon('x')}</button></div>
  <form>${html}${save?`<button type="submit" class="primary wide">${save}</button>`:''}</form>`;
  const form=dialog.querySelector('form');
  form.onsubmit=e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    if(data.name!==undefined&&!data.name.trim()){form.elements.name.focus();return;}
    dialog.close();
    if(onSave)onSave(data);
  };
  if(!dialog.open)dialog.showModal();
  dialog.querySelector('input,select')?.focus();
}
function options(labels,val){
  return labels.map((label,i)=>`<option value="${i}" ${i===val?'selected':''}>${label}</option>`).join('');
}
function taskForm(id){
  const t=tasks[id]||{name:'',status:0,due:0,owner:'',private:false};
  modal(tasks[id]?'할 일 수정':'할 일 추가',`<label>할 일<input name="name" maxlength="60" required placeholder="예) 여행자 보험 가입" value="${esc(t.name)}"></label>
    <div class="pair"><label>상태<select name="status">${options(statuses,t.status)}</select></label>
    <label>기한<select name="due"><option value="0">기한 없음</option>${Array.from({length:13},(_,i)=>`<option value="${i+13}" ${t.due===i+13?'selected':''}>3월 ${i+13}일</option>`).join('')}</select></label></div>
    <details ${t.owner||t.private?'open':''}><summary>공개 범위 · 담당 선택</summary>
    <label class="inline"><input type="checkbox" name="private" ${t.private?'checked':''}> 나만 보기</label>
    <label>담당<select name="owner">${options(['지정 안 함',...team],team.indexOf(t.owner)+1)}</select></label></details>`,'저장하기',data=>{
      const next={name:data.name.trim(),status:+data.status,due:+data.due,private:!!data.private,owner:data.private?'':team[data.owner-1]||''};
      if(tasks[id])tasks[id]=next;else tasks.unshift(next);
      filter=0;render();notify('할 일을 저장했어요.');
    });
  const form=dialog.querySelector('form');
  const sync=()=>form.elements.owner.disabled=form.elements.private.checked;
  form.elements.private.onchange=sync;sync();
}
function placeDetail(id){
  const p=places[id];
  const visits=route.flatMap((list,index)=>list.filter(x=>x[1]==='pin'&&x[2]===id).map(x=>`${index+1}일차 · ${x[0]}`));
  modal(p[0],`<div class="place-detail">${picture(id)}<div><b>${p[2]} · ${p[1]}</b><p>${visits.join('<br>')||'아직 일정에 없어요.'}</p></div></div>
    <div class="pair"><label>방문 날짜<select name="day">${options(days,day)}</select></label><label>시작 시각<input type="time" required name="time" value="13:00"></label></div><p>선택한 날짜에 새 방문을 추가해요.</p>`,'일정에 추가',data=>{
      day=+data.day;
      if(route[day].some(x=>x[0]===data.time&&x[1]==='pin'&&x[2]===id))return notify('같은 시각에 이미 추가된 장소예요.');
      route[day].push([data.time,'pin',id]);route[day].sort((a,b)=>a[0].localeCompare(b[0]));
      navigate('day');notify('하루 일정에 추가했어요.');
    });
}
function navigate(key){
  dialog.close();
  if(page===key)render();else location.hash=key;
}
function bookingDetail(id){
  const [kind,name,date,time,detail,file,payment,info]=bookings[id];
  modal(name,`<div class="summary"><span class="tile ${kind}">${icon(kind)}</span><div><b>${detail}</b><small>${date} ${time} · 현지 시각</small></div></div>
    <p>${info}</p><div class="tags">${chip('예약 확정','green')}${chip(payment)}</div>
    <button type="button" class="file" data-act="file" data-id="${id}">${icon('clip')} ${file}.pdf ${icon('right')}</button>`);
}
function go(){dialog.close();render();window.scrollTo(0,0);$('#main').focus({preventScroll:true});}
window.addEventListener('hashchange',go);
$('.skip').onclick=e=>{e.preventDefault();$('#main').focus();};
dialog.addEventListener('click',e=>{
  const rect=dialog.getBoundingClientRect();
  if(e.target===dialog && (e.clientX<rect.left || e.clientX>rect.right || e.clientY<rect.top || e.clientY>rect.bottom))dialog.close();
});
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-act]');
  if(!btn)return;
  const id=Number(btn.dataset.id), act=btn.dataset.act;
  switch(act){
    case 'close':return dialog.close();
    case 'guide':return modal('Yeomoa 시안 v0.3','<p>2027년 3월 13일을 기준으로 만든 가상 여행이에요. 할 일을 체크하거나 예약을 열어 보고, 저장한 장소를 일정에 추가해 보세요.</p><p>실제 계정과 연결되지 않으며 새로고침하면 처음으로 돌아가요.</p>');
    case 'reset':return modal('처음으로 되돌릴까요?','<p>시안에서 변경한 내용이 사라져요.</p>','되돌리기',()=>{location.hash='home';location.reload();});
    case 'trips':return modal('내 여행',`<button type="button" class="file" data-act="home">${icon('bag')} ${esc(trip)} ${icon('right')}</button><p>시안에는 한 개의 예시 여행이 있어요.</p>`);
    case 'home':return navigate('home');
    case 'first':day=0;return;
    case 'people':return modal('함께하는 동행',team.map((n,i)=>`<div class="person"><span class="avatar a${i}">${n[0]}</span>${n}${i?'':' (나)'}<small>${['관리자','편집자','열람자'][i]}</small></div>`).join('')+'<p>관리자와 편집자는 여행을 수정할 수 있어요. 열람자는 공유한 정보와 예약 자료를 볼 수 있어요.</p>');
    case 'edit':return modal('여행 이름 수정',`<label>여행 이름<input name="name" value="${esc(trip)}" maxlength="22" required></label>`,'저장하기',d=>{trip=d.name.trim();render();});
    case 'task':return taskForm(id);
    case 'booking':return bookingDetail(id);
    case 'file':{
      const b=bookings[id];
      return modal(b[5]+' 미리보기',`<div class="sample-file">${icon(b[0])}<h3>${b[1]}</h3><p>${b[4]}<br>${b[2]} ${b[3]}<br>${b[7]}</p><strong>시안용 예시 · 사용 불가</strong></div><button type="button" class="add" data-act="booking" data-id="${id}">예약으로 돌아가기</button>`);
    }
    case 'place':return placeDetail(id);
    case 'tick':{
      const t=tasks[id];t.status=t.status===2?0:2;
      render();$(`.tick[data-id="${id}"]`)?.focus({preventScroll:true});
      notify(t.status===2?'완료로 표시했어요.':'할 일로 되돌렸어요.');return;
    }
    case 'day':day=id;break;
    case 'filter':filter=id;break;
    case 'category':category=id;break;
  }
  render();$(`[data-act="${act}"][data-id="${id}"]`)?.focus({preventScroll:true});
});
render();

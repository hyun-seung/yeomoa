const { icon, esc, departure, localToday, prettyDate, tripDates, upcomingReservations, historyRow } = globalThis.YeomoaPresentation;
const statusNames = {todo:'할 일', progress:'진행 중', done:'완료', na:'해당 없음'};
const roleNames = {admin:'관리자', editor:'편집자', viewer:'열람자'};
const bookingNames = {pending:'예약 대기',confirmed:'예약 확정',cancelled:'예약 취소'};
const paymentNames = {unpaid:'미결제',paid:'결제 완료','on-arrival':'현장 결제',refunded:'환불 완료'};
const reservationTypes = {flight:'항공',stay:'숙소',transport:'교통',tour:'투어',other:'기타'};
const placeCategories = {food:'식당',cafe:'카페',stay:'숙소',sight:'볼거리',shopping:'쇼핑',other:'기타'};
const navItems = [['home','요약'], ['prep','준비'], ['bookings','예약'], ['map','장소'], ['schedule','일정']];
const content = document.querySelector('#content');
const dialog = document.querySelector('#dialog');
const state = {user:null, csrf:'', trips:[], trip:null, tasks:[], members:[], places:[], placesEnabled:false, completion:{done:0,total:0,percent:0}, resources:{}};
let loadId = 0;
let identityId = 0;
let filter = 'all';
let showOwners = false;
let authMode = 'login';
let authNotice = '';
let opener;
let toastTimer;
const intents = new Map();
const uploadQueues = new Map();
let activeUpload;
let placeFilter = 'all';
let placeSearch = '';
let placesTrip;
const pendingPlaceWrites = new Map();
const pendingItineraryWrites = new Map();
let selectedDay = '';
let routeMode = 'auto';
let itineraryTrip;
let disposeMap;
let invitationDialog;
let invitationExpiryTimer;
const pendingInvitationRevocations = new Map();
let memberDialog;
let exitDialog;
let historyDialog;
let permissionSequence=0;
let unreadRevision=0;
const pendingMemberRoles=new Map();
function closeMap() {disposeMap?.();disposeMap=null;}

function currentRoute() {
  const hash = location.hash.slice(1);
  const invite = /^invite\/([A-Za-z0-9_-]{43})$/.exec(hash);
  if (invite) return {screen:'invite', token:invite[1]};
  const trip = /^trip\/([a-zA-Z0-9-]+)\/(home|prep|bookings|map|schedule)(?:\/([a-zA-Z0-9-]+))?$/.exec(hash);
  return trip ? {tripId:trip[1], screen:trip[2],taskId:trip[2]==='prep'?trip[3]:undefined,reservationId:trip[2]==='bookings' ? trip[3] : undefined,entryId:trip[2]==='schedule'?trip[3]:undefined} : {screen:'trips'};
}
const tripHref = screen => `#trip/${state.trip.id}/${screen}`;
const dateRange = trip => trip.startDate ? `${trip.startDate.replaceAll('-','.')} — ${trip.endDate.replaceAll('-','.')}` : '날짜 미정';
const canWrite = () => state.trip && state.trip.role !== 'viewer';
const button = (action, label, style='primary') => `<button type="button" class="${style}" data-action="${action}">${label}</button>`;
const heading = (kicker, title, description, action='') => `<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`;
const empty = (title, description, action='') => `<div class="empty"><span class="empty-symbol">${icon('plane')}</span><h2>${esc(title)}</h2><p>${esc(description)}</p>${action}</div>`;

async function api(path, {method='GET', body, key, signal} = {}) {
  const identity=identityId, view=loadId;
  let response;
  try {
    response = await fetch(path, {method, signal, credentials:'same-origin', cache:'no-store', headers:{
      ...(body !== undefined ? {'Content-Type':'application/json'} : {}),
      ...(method !== 'GET' ? {'X-CSRF-Token':state.csrf} : {}),
      ...(key ? {'Idempotency-Key':key} : {}),
    }, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
  } catch { throw Object.assign(new Error('연결을 확인해 주세요. 저장 결과가 불확실할 수 있어요. 같은 입력으로 다시 시도하면 중복 저장을 막아요.'), {code:'NETWORK'}); }
  let data;
  try { data = await response.json(); }
  catch { throw Object.assign(new Error('응답을 확인하지 못했어요. 같은 입력으로 다시 시도해 주세요.'), {code:'NETWORK'}); }
  if (!response.ok) {
    // A collection belongs to the trip itself. A missing individual booking
    // or attachment, however, does not establish loss of membership.
    if (identity===identityId && view===loadId && state.trip && state.historyEnabled &&
        method==='GET' && [403,404].includes(response.status) &&
        currentRoute().tripId===state.trip.id &&
        path.startsWith(`/api/trips/${state.trip.id}/`) &&
        /^\/api\/trips\/[^/]+\/(tasks|members|places|reservations|itinerary)$/.test(path)) {
      historyAccessLost();
    }
    if(identity===identityId&&view===loadId&&[401,403,404].includes(response.status)&&/\/trips\/[a-zA-Z0-9-]+$/.test(path)) void globalThis.YeomoaOffline?.clear().catch(()=>{});
    if (identity===identityId && view===loadId && (method!=='GET' || path!==`/api/trips/${state.trip?.id}`)) {
      handlePermissionDenial(path,data.error?.code);
    }
    throw Object.assign(new Error(data.error?.message || '요청에 실패했어요.'), {code:data.error?.code, status:response.status});
  }
  return data;
}

function intentKey(context, path, method, body) {
  const signature = JSON.stringify([state.user?.id, path, method, body]);
  if (intents.get(context)?.signature !== signature) intents.set(context, {signature, key:crypto.randomUUID()});
  return intents.get(context).key;
}

async function clearOfflineData() {
  try { await globalThis.YeomoaOffline?.clear(); }
  catch { toast('기기 저장본을 지우지 못했어요. 브라우저 사이트 데이터를 삭제해 주세요.'); }
}
function clearIdentity(purge=true) {
  if(purge)void clearOfflineData();
  discardHistory();
  closeMap();
  stopUpload();
  if (dialog.open) dialog.close();
  document.querySelector('#dialog-content').replaceChildren();
  try {if(state.user)sessionStorage.removeItem('yeomoa-places:'+state.user.id);}catch{}
  try {if(state.user)sessionStorage.removeItem('yeomoa-itinerary:'+state.user.id);}catch{}
  for (const key of uploadQueues.keys()) { try { sessionStorage.removeItem('yeomoa-upload:' + key); } catch {} }
  uploadQueues.clear();
  tripFilter='all';
  identityId++;
  loadId++;
  Object.assign(state, {user:null, trip:null, trips:[], tasks:[], members:[],places:[],placesEnabled:false,itineraryEnabled:false,itinerary:null,mapsEnabled:false,reservations:[],reservation:null,attachments:[],resources:{},completion:{done:0,total:0,percent:0}});
  intents.clear();
  pendingInvitationRevocations.clear();
  pendingMemberRoles.clear();
  memberDialog=null;permissionSequence++;
  state.memberRolesEnabled=false;
  state.adminTransferEnabled=false;
  state.memberExitEnabled=false;
  exitDialog=null;
  state.historyEnabled=false;
  state.changeAlerts=false;
  reminderLead=null;
  deadlineDays=null;
  state.invitationManagementEnabled=false;
  pendingPlaceWrites.clear(); placeFilter='all'; placeSearch=''; placesTrip=null;
  pendingItineraryWrites.clear();selectedDay='';routeMode='auto';itineraryTrip=null;
  filter = 'all';
  showOwners = false;
}

function expired(error) {
  if (error.code !== 'AUTH_EXPIRED') return false;
  clearIdentity();
  authNotice = '세션이 만료되었어요. 다시 로그인해 주세요.';
  content.removeAttribute('aria-busy');
  renderShell();
  renderAuth();
  return true;
}

function renderShell() {
  const trip=state.trip, screen=currentRoute().screen;
  if (state.changeAlerts && state.user) alertTimer??=setInterval(refreshAlerts,60000);
  else if (alertTimer) {clearInterval(alertTimer);alertTimer=null;}
  document.title=`Yeomoa · ${trip ? ({home:'여행 요약',prep:'준비',bookings:'예약',map:'장소',schedule:'일정'}[screen] || trip.name) : '내 여행'}`;
  document.body.classList.toggle('trip-list-view', !trip);
  const nav=trip ? navItems.map(([id,label]) => {
    const supported=(id!=='map'||state.placesEnabled)&&(id!=='schedule'||state.itineraryEnabled);
    return supported ? `<a class="nav-item" href="${tripHref(id)}" ${screen===id?'aria-current="page"':''}>${icon(id)}<span>${label}</span></a>` : `<button type="button" class="nav-item planned" disabled aria-label="${label} · 준비 중">${icon(id)}<span>${label}<small>준비 중</small></span></button>`;
  }).join('') : '';
  document.querySelector('#desktop-nav').innerHTML=nav;
  document.querySelector('#mobile-nav').innerHTML=nav;
  document.querySelector('#mobile-nav').hidden=!trip;
  const profile=document.querySelector('[data-action="account"]');
  profile.hidden=!state.user;
  profile.setAttribute('aria-label', `${state.user?.displayName || ''} · 내 계정`);
  profile.innerHTML=state.user ? `<span class="avatar">${esc(Array.from(state.user.displayName)[0])}</span>${icon('down')}` : '';
  let offlineLink=document.querySelector('#save-offline-trip');
  if(!offlineLink){offlineLink=document.createElement('a');offlineLink.id='save-offline-trip';offlineLink.className='secondary';profile.before(offlineLink);}
  offlineLink.hidden=!trip;
  offlineLink.href=trip?'/offline.html#save/'+trip.id:'/offline.html';
  offlineLink.textContent='기기에 저장';
  renderAlerts();
  if (!trip) setReminders(null);
}

const reminderOptions = new Map([[10,'10분 전'],[30,'30분 전'],[60,'1시간 전'],[180,'3시간 전'],[0,'끄기']]);
const reminderKey = () => 'yeomoa-reminder-lead:' + state.user.id;
const deadlineOptions = new Map([[1,'1일 전'],[3,'3일 전'],[0,'끄기']]);
const deadlineKey = () => 'yeomoa-deadline-days:' + state.user.id;
let deadlineDays = null;
let reminderLead = null;
let reminderWindow;

function storedChoice(key, options, fallback) {
  try {
    const value = localStorage.getItem(key);
    if (value !== null && options.has(Number(value))) return Number(value);
  } catch {}
  return fallback;
}

function setReminders(data) {
  if (!data && !reminderWindow) return;
  reminderWindow = Array.isArray(data?.items) ? {...data, received:performance.now()} : null;
  if (reminderWindow) {
    reminderLead ??= storedChoice(reminderKey(),reminderOptions,30);
    deadlineDays ??= storedChoice(deadlineKey(),deadlineOptions,1);
  }
  renderReminders();
}

function reminderSettings() {
  if (!reminderWindow) return '';
  const options = [...reminderOptions].map(([value,label]) =>
    `<option value="${value}" ${value === reminderLead ? 'selected' : ''}>${label}</option>`).join('');
  return `<div class="reminder-settings">
    <div><label for="reminder-lead">${icon('clock')} 일정 리마인더</label>
      <p id="reminder-help">이 브라우저에서 여행을 열어 두면 다가오는 일정과 예약을 알려드려요.</p></div>
    <select id="reminder-lead" aria-describedby="reminder-help">${options}</select>
  </div>`;
}

function deadlineSettings() {
  if (!reminderWindow?.taskDeadlines) return '';
  const options = [...deadlineOptions].map(([value,label]) =>
    `<option value="${value}" ${value===deadlineDays?'selected':''}>${label}</option>`).join('');
  return `<div class="reminder-settings">
    <div><label for="deadline-days">${icon('bell')} 마감 알림</label>
    <p id="deadline-help">이 브라우저에서 여행을 열면 준비 마감일과 예약 취소 기한을 함께 알려드려요.</p></div>
    <select id="deadline-days" aria-describedby="deadline-help">${options}</select>
  </div>`;
}

function taskDueLabel(day,today) {
  if (day<today) return '기한 지남';
  if (day===today) return '오늘 마감';
  if (day===shiftDay(today,1)) return '내일 마감';
  return prettyDate(day)+' 마감';
}

function deadlineLinks(now) {
  if (!deadlineDays || !reminderWindow?.taskDeadlines) return [];
  const cancellations = reminderWindow.cancelDeadlines.filter(item =>
    item.at>now && item.at<=now+deadlineDays*86400000);
  const today = localToday();
  const last = shiftDay(today,deadlineDays);
  const tasks = reminderWindow.taskDeadlines.filter(task=>task.dueDate<=last);
  // Keep current tasks ahead of a backlog, and show the most recent overdue dates first.
  const ordered = [...tasks.filter(task=>task.dueDate>=today), ...tasks.filter(task=>task.dueDate<today).reverse()];
  // Compare calendar days on this device without inventing an hour for a task.
  // Stable sorting leaves timed cutoffs first on the same day.
  const links = cancellations.map(item=>{
    const date = new Date(item.at);
    const day = date.getFullYear()*10000 + (date.getMonth()+1)*100 + date.getDate();
    return {day,html:reminderLink(item,now)};
  });
  for (const task of ordered.slice(0,5)) {
    const day = task.dueDate<today ? Number.MAX_SAFE_INTEGER : Number(task.dueDate.replaceAll('-',''));
    const html = `<a class="reminder-link" data-edge="task" href="${tripHref('prep')}/${encodeURIComponent(task.id)}">
      <span>${icon('prep')}${taskDueLabel(task.dueDate,today)}</span>
      <div><strong>${esc(task.name)}</strong>
      <small>준비 · ${esc(task.dueDate)}까지${task.scope==='private'?' · 나만 보기':''}</small></div>
      ${icon('right')}</a>`;
    links.push({day,html});
  }
  return links.sort((a,b)=>a.day-b.day).map(link=>link.html);
}

function reminderLink(item,now) {
  const plan = item.kind === 'plan';
  const href = tripHref(plan ? 'schedule' : 'bookings') + '/' + encodeURIComponent(item.id);
  const labels = item.kind === 'stay' ? ['체크인','체크아웃'] :
    ['flight','transport'].includes(item.kind) ? ['출발','도착'] : ['시작','종료'];
  const label = item.edge==='cancel' ? '취소 기한' : plan ? '일정' : labels[item.edge === 'start' ? 0 : 1];
  const minutes = Math.ceil((item.at - now) / 60000);
  const time = minutes < 60 ? minutes+'분' : Math.floor(minutes/60)+'시간'+(minutes%60 ? ' '+minutes%60+'분' : '');
  return `<a class="reminder-link" data-edge="${esc(item.edge)}" href="${href}">
    <span>${icon('clock')}${time} 후</span>
    <div><strong>${esc(item.title)} · ${label}</strong>
    <small>${esc(item.local.slice(5).replace('T',' '))} 현지 · ${esc(item.zone)}</small></div>
    ${icon('right')}</a>`;
}

function renderReminders() {
  const active = reminderWindow && state.trip && navigator.onLine;
  const now = active && reminderWindow.checkedAt + (performance.now() - reminderWindow.received);
  const items = active && reminderLead
    ? reminderWindow.items.filter(item => item.at > now && item.at <= now + reminderLead * 60000) : [];
  renderReminderPanel('#reminders','다가오는 일정',items.map(item=>reminderLink(item,now)));
  renderReminderPanel('#deadlines','마감 알림',active ? deadlineLinks(now) : []);
}

function renderReminderPanel(selector,title,links) {
  const panel = document.querySelector(selector);
  if (!panel) return;
  panel.hidden = !links.length;
  if (!links.length) {panel.textContent='';return;}
  const expanded = panel.querySelector('details')?.open;
  const focused = panel.contains(document.activeElement) && document.activeElement;
  panel.innerHTML = links[0] + (links.length > 1
    ? `<details ${expanded?'open':''}><summary>${title} ${links.length-1}건 더 보기</summary>${links.slice(1).join('')}</details>` : '');
  if (focused) {
    const same = [...panel.querySelectorAll('a')].find(link =>
      link.href === focused.href && link.dataset.edge === focused.dataset.edge);
    (same || panel.querySelector('summary') || panel.querySelector('a')).focus({preventScroll:true});
  }
}

function renderAlerts() {
  let bell=document.querySelector('#trip-alerts');
  if (!bell) {
    bell=document.createElement('button');
    bell.id='trip-alerts';
    bell.type='button';
    bell.dataset.action='alerts';
    document.querySelector('#save-offline-trip').after(bell);
  }
  bell.hidden=!state.trip || !state.changeAlerts;
  if (bell.hidden) {bell.replaceChildren();return;}
  const count=state.trip.unreadCount || 0;
  bell.title=count?'읽지 않은 변경 '+count+'건':'변경 알림';
  bell.setAttribute('aria-label',bell.title);
  bell.innerHTML=icon('bell')+(count?'<span>'+ (count>99?'99+':Number(count))+'</span>':'');
}

function applyUnread(count,announce=false) {
  if (!state.changeAlerts || !state.trip || !Number.isSafeInteger(count) || count<0) return;
  const previous=state.trip.unreadCount;
  state.trip.unreadCount=count;
  renderAlerts();
  if (announce && count>previous && !dialog.open) toast('동행자의 새 변경이 있어요. 상단 알림에서 확인해 주세요.');
}

function tripBadge(count) {
  return count>0?icon('bell')+' 새 변경 '+Number(count)+'건':'';
}

async function refreshAlerts() {
  if (!state.user || !state.changeAlerts || document.hidden || !navigator.onLine || dialog.open) return;
  if (state.trip) return refreshTripPermissions();
  if (currentRoute().screen!=='trips') return;
  const identity=identityId, view=loadId, sequence=++permissionSequence;
  try {
    const {trips}=await api('/api/trips');
    if (identity!==identityId || view!==loadId || sequence!==permissionSequence || dialog.open) return;
    const counts=new Map(trips.map(row=>[row.id,row.unreadCount]));
    for (const trip of state.trips) trip.unreadCount=counts.get(trip.id) || 0;
    for (const badge of content.querySelectorAll('[data-trip-unread]')) {
      const count=counts.get(badge.dataset.tripUnread) || 0;
      badge.innerHTML=tripBadge(count);
      badge.hidden=!count;
    }
  } catch (error) {
    if (identity===identityId && view===loadId && sequence===permissionSequence) expired(error);
  }
}
let alertTimer;


function renderAuth() {
  const register = authMode === 'register';
  content.innerHTML = heading('TRAVEL, SIMPLIFIED.', '함께 떠날 준비를 시작해요.', 'Yeomoa 계정으로 여행·준비·예약·장소를 모아 보세요.') +
    `<section class="panel auth-panel"><h2>${register ? '회원가입' : '로그인'}</h2><p class="hint">이 서버에서 사용하는 계정이에요. 비밀번호 찾기·이메일 인증은 제공하지 않아요.</p>${authNotice ? `<p class="notice" role="status">${esc(authNotice)}</p>` : ''}
      <form id="auth-form"><div class="form-fields">${register ? '<label>표시 이름<input name="displayName" required maxlength="30" autocomplete="nickname"></label>' : ''}
      <label>아이디<input name="username" required minlength="3" maxlength="40" pattern="(?:[a-zA-Z0-9_]|-)+" autocomplete="username" autocapitalize="none" spellcheck="false" aria-describedby="username-hint"></label><small id="username-hint">영문·숫자·밑줄·하이픈 3~40자</small>
      <label>비밀번호<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="${register ? 'new-password' : 'current-password'}" aria-describedby="password-hint"></label><small id="password-hint">10~128자</small></div>
      <p class="form-error" role="alert"></p><div class="dialog-actions"><button class="primary" type="submit">${register ? '가입하고 시작하기' : '로그인'}</button>${button('auth-switch', register ? '로그인으로' : '계정 만들기', 'secondary')}</div></form></section>`;
}

function tripTools() {
  const atlas = atlasLink(state.trip);
  if (!state.expensesEnabled) return atlas;
  return `<div class="trip-tools">${atlas}<a class="expense-link" href="expenses.html#trip/${encodeURIComponent(state.trip.id)}">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1 0-4m16 7h-5v5h5"/></svg>
    여행 경비와 정산 ${icon('arrow')}</a></div>`;
}

function atlasLink(trip) {
  if(!state.atlasEnabled)return '';
  const href=trip?'atlas.html#trip/'+encodeURIComponent(trip.id):'atlas.html#world';
  return `<a class="atlas-link" href="${href}">${icon('map')} ${trip?'여행 동선과 내 방문 기록':'내 여행 기록 지도'} ${icon('arrow')}</a>`;
}

function accountMenu() {
  const user = state.user;
  const identity = `<div class="account-heading"><span class="avatar">${esc(Array.from(user.displayName)[0])}</span>
    <div><strong>${esc(user.displayName)}</strong><small>${esc(user.username)}</small></div></div>`;
  const options = state.accountEnabled ? `<div class="manage-options">
    ${button('profile-edit',icon('edit')+'표시 이름 수정'+icon('right'),'manage-row')}
    ${button('password-edit',icon('lock')+'비밀번호 변경'+icon('right'),'manage-row')}
  </div>` : '';
  showDialog('내 계정',identity+options+`<div class="dialog-actions"><a class="secondary" href="#trips" data-action="close">내 여행</a>
    ${state.trip?button('people','동행 관리','secondary'):''}${button('logout','로그아웃','primary')}</div>
    ${state.accountEnabled?button('withdraw-preview','회원 탈퇴','withdraw-link'):''}`);
}

const currentPassword = '<label>현재 비밀번호<input name="currentPassword" type="password" autocomplete="current-password" required minlength="10" maxlength="128"></label>';
function accountForm(kind) {
  const profile = kind === 'profile';
  const title = profile ? '표시 이름 수정' : '비밀번호 변경';
  const intro = profile ? '동행자와 함께 보는 화면에 표시돼요. 로그인 아이디는 그대로 유지됩니다.' :
    '변경하면 이 기기를 포함한 모든 기기에서 로그아웃돼요. 이 브라우저의 오프라인 저장본도 지워져요.';
  const fields = profile ? `<label>표시 이름<input name="displayName" value="${esc(state.user.displayName)}" autocomplete="nickname" maxlength="30" required></label>` :
    currentPassword+`<label>새 비밀번호<input name="newPassword" type="password" required minlength="10" maxlength="128" autocomplete="new-password" placeholder="10~128자"></label>
      <label>새 비밀번호 확인<input name="repeat" type="password" required minlength="10" maxlength="128" autocomplete="new-password"></label>`;
  showDialog(title,`<p>${intro}</p><form data-account="${kind}" data-version="${state.user.accountVersion}">
    <div class="form-fields">${fields}</div>${formEnd(profile?'이름 저장':'변경하고 로그아웃')}</form>`);
}

async function withdrawalPreview() {
  showDialog('회원 탈퇴','<p id="withdraw-loading" role="status">여행과 동행자를 확인하고 있어요.</p>');
  const loading = dialog.querySelector('#withdraw-loading');
  try {
    const {user,managed} = await api('/api/account');
    if (!loading.isConnected || !dialog.open || state.user?.id!==user.id) return;
    const solo = managed.filter(t=>!t.others.length);
    const shared = managed.filter(t=>t.others.length);
    const successors = members => {
      const names = new Map();
      for (const m of members) names.set(m.displayName,(names.get(m.displayName)||0)+1);
      return members.map(m=>{
        const suffix = names.get(m.displayName)>1?' · '+m.id.slice(0,6):'';
        return `<option value="${esc(m.id)}">${esc(m.displayName+suffix)}</option>`;
      }).join('');
    };
    const handover = shared.map(t=>`<label>${esc(t.name)} · 새 관리자
      <select data-handover="${esc(t.id)}" required><option value="">동행자 선택</option>
      ${successors(t.others)}</select></label>`).join('');
    showDialog('회원 탈퇴',`<p>아이디와 비밀번호, 개인 준비 항목과 방문 기록, 이 브라우저의 오프라인 저장본을 삭제하고 모든 기기에서 로그아웃해요. 탈퇴 후에는 복구할 수 없어요.</p>
      <p>공동 여행의 예약·파일·일정·정산은 남고 이름은 ‘탈퇴한 동행’으로 바뀌어요. 다른 기기의 오프라인 사본은 직접 삭제해 주세요.</p>
      <form data-account="withdraw" data-version="${user.accountVersion}" class="destructive">
        <div class="form-fields">${shared.length?'<p class="hint">탈퇴 후 각 여행의 동행자와 초대를 관리할 사람을 선택해 주세요.</p>':''}${handover}
          ${solo.length?`<div class="delete-warning"><b>함께 삭제되는 나만의 여행 ${solo.length}개</b>
            <ul>${solo.map(t=>`<li>${esc(t.name)}</li>`).join('')}</ul>
            <label class="check-label"><input type="checkbox" required>여행과 예약 파일, 경비 기록을 모두 삭제합니다.</label></div>`:''}
          ${currentPassword}
          <label>확인을 위해 ‘회원 탈퇴’를 입력해 주세요<input name="confirm" autocomplete="off" required></label>
        </div>${formEnd('영구 탈퇴')}</form>`);
    dialog.querySelector('[data-account]').managed = managed;
  } catch(error) {
    if (loading.isConnected && !expired(error)) loading.textContent=error.message;
  }
}

async function saveAccount(form) {
  const kind = form.dataset.account;
  const identity = identityId;
  const fields = new FormData(form);
  const errorBox = form.querySelector('.form-error');
  const body = { version:Number(form.dataset.version) };
  if (kind==='profile') body.displayName = fields.get('displayName');
  else {
    body.currentPassword = fields.get('currentPassword');
    if (kind==='password') {
      body.newPassword = fields.get('newPassword');
      if (body.newPassword!==fields.get('repeat')) {
        errorBox.textContent='새 비밀번호가 서로 달라요.';
        form.elements.repeat.focus();
        return;
      }
    } else {
      body.confirm = fields.get('confirm');
      if (body.confirm!=='회원 탈퇴') { errorBox.textContent='회원 탈퇴를 정확히 입력해 주세요.';return; }
      const choices = new Map([...form.querySelectorAll('[data-handover]')].map(el=>[el.dataset.handover,el.value]));
      body.managed = form.managed.map(t=>({id:t.id,version:t.version,successor:choices.get(t.id)??null}));
    }
  }
  const path = kind==='withdraw'?'/api/account':'/api/account/'+kind;
  // Secret inputs must never become intent signatures or persistent retry records.
  const key = kind==='profile' ? intentKey('profile',path,'PUT',body) : undefined;
  setBusy(form,true);
  errorBox.textContent='';
  try {
    const result=await api(path,{method:kind==='withdraw'?'DELETE':'PUT',body,key});
    if (identity!==identityId) return;
    if (kind==='profile') {
      intents.delete('profile');
      state.user=result.user;
      if (form.isConnected) dialog.close();
      toast('표시 이름을 변경했어요.');
      await loadView();
    } else {
      clearIdentity(false);
      authMode='login';
      authNotice=kind==='withdraw'?'탈퇴가 완료됐어요.':'비밀번호를 변경했어요. 새 비밀번호로 로그인해 주세요.';
      history.replaceState(null,'','#trips');
      renderShell();
      renderAuth();
      await clearOfflineData();
    }
  } catch(error) {
    if(identity!==identityId || !form.isConnected || expired(error)) return;
    setBusy(form,false);
    if (error.status===409) {
      errorBox.innerHTML='계정이나 여행 정보가 바뀌었어요. 최신 내용을 확인한 뒤 다시 진행해 주세요. '+button('refresh-account','최신 정보 확인','secondary');
    } else if (kind==='withdraw' && error.status===413) {
      errorBox.textContent='관리 중인 여행의 인계 정보가 요청 크기 제한(16KB)을 넘었어요. 탈퇴가 처리되지 않았어요. 운영자에게 문의해 주세요.';
    } else if (error.code==='NETWORK' && kind!=='profile') {
      errorBox.innerHTML='변경 결과를 확인하지 못했어요. 로그인 상태를 다시 확인해 주세요. '+button('refresh-account','상태 확인','secondary');
    } else errorBox.textContent=error.message;
  } finally {
    form.querySelectorAll('input[type=password]').forEach(el=>el.value='');
  }
}

let tripFilter = 'all';
function tripList() {
  const today = localToday();
  const groups = {all:[],active:[],past:[],archive:[]};
  for (const trip of state.trips) {
    if (trip.archived) groups.archive.push(trip);
    else {
      groups.all.push(trip);
      groups[trip.endDate && trip.endDate<today ? 'past':'active'].push(trip);
    }
  }
  const labels = {all:'내 목록',active:'예정·진행',past:'지난 여행',archive:'보관함'};
  const tabs = state.tripManagement && state.trips.length ? `<div class="trip-filters" role="group" aria-label="여행 분류">
    ${Object.entries(labels).map(([key,label])=>`<button type="button" data-action="trip-filter" data-filter="${key}" aria-pressed="${tripFilter===key}">${label} <span>${groups[key].length}</span></button>`).join('')}</div>` : '';
  const trips = groups[tripFilter];
  const blank = !state.trips.length ? empty('아직 여행이 없어요.', '첫 여행의 이름과 목적지를 정해 보세요.') :
    tripFilter==='archive' ? empty('보관한 여행이 없어요.','여행 카드의 관리에서 내 목록만 정리할 수 있어요.') :
    empty('여기에 표시할 여행이 없어요.', '다른 분류를 선택하거나 새 여행을 만들어 보세요.');
  return tabs+(trips.length ? `<div class="trip-grid">${trips.map(trip => `<article class="trip-item">
    <a class="trip-card" href="#trip/${esc(trip.id)}/home"><div class="trip-cover"><span>${esc(trip.destination)}</span><strong>GO.</strong><span class="cover-orbit" aria-hidden="true">${icon('plane')}</span></div>
    <div class="trip-info"><h3>${esc(trip.name)}</h3><p>${esc(dateRange(trip))}</p>${state.changeAlerts?`<span class="trip-badge" data-trip-unread="${esc(trip.id)}" ${trip.unreadCount?'':'hidden'}>${tripBadge(trip.unreadCount)}</span>`:''}<span class="trip-card-link">여행 열기 ${icon('arrow')}</span></div></a>
    ${state.tripManagement?`<button type="button" class="trip-manage" data-action="trip-manage" data-id="${esc(trip.id)}" aria-label="${esc(trip.name)} 관리">관리</button>`:''}</article>`).join('')}</div>` : blank);
}

function tripManager(trip,kind) {
  if (!trip) return;
  const solo = trip.role==='admin' && trip.memberCount===1;
  const archiveLabel = trip.archived?'보관 해제':'보관하기';
  if (!kind) {
    const row = (key,symbol,label)=>`<button type="button" class="manage-row" data-action="trip-option" data-id="${esc(trip.id)}" data-kind="${key}">${icon(symbol)}${label}${icon('right')}</button>`;
    showDialog('여행 관리',`<p class="manage-summary"><strong>${esc(trip.name)}</strong><br>${esc(dateRange(trip))} · ${trip.memberCount}명</p>
      <div class="manage-options">${row('archive','bookmark',archiveLabel)}${row('copy','clip','여행 복제')}</div>
      <p class="hint">보관함은 나에게만 보여요. 보관해도 동행자의 목록과 권한은 그대로예요.</p>
      ${solo?`<button type="button" class="withdraw-link" data-action="trip-option" data-id="${esc(trip.id)}" data-kind="delete">여행 삭제</button>`:'<p class="hint">함께 쓰는 여행은 삭제할 수 없어요.</p>'}`);
    return;
  }
  const form = (title,fields,label)=>showDialog(title,`<form data-trip-manage="${kind}" data-id="${esc(trip.id)}" class="${kind==='delete'?'destructive':''}">
    <div class="form-fields">${fields}</div>${formEnd(label)}</form>`);
  if (kind==='archive') form(archiveLabel,`<p>‘${esc(trip.name)}’ 여행을 ${trip.archived?'내 여행 목록으로 다시 가져올까요?':'내 보관함으로 옮길까요? 언제든 다시 꺼낼 수 있어요.'}</p>`,archiveLabel);
  if (kind==='copy') form('여행 복제',`<p>공동 준비 항목과 내 개인 준비 항목, 장소와 일정을 새 여행에 복사해요. 완료 상태·담당·기한과 Google 연결은 초기화돼요.</p>
    <p class="hint">동행자, 예약과 파일, 경비, 방문 기록은 복사하지 않아요.</p>
    <label>새 여행 이름<input name="name" maxlength="60" required value="${esc(Array.from(trip.name).slice(0,56).join(''))} 복사본"></label>
    ${trip.startDate?`<label>새 출발일<input type="date" name="startDate" value="${esc(trip.startDate)}" required></label><small>여행 기간은 유지하고 일정 날짜를 함께 옮겨요.</small>`:'<small>날짜가 미정인 여행은 복제 후 기간을 정해 주세요.</small>'}`,'복제하기');
  if (kind==='delete' && solo) form('여행 삭제',`<div class="delete-warning">예약 파일, 준비 항목, 방문 기록과 경비를 모두 삭제해요. 복구할 수 없어요. 오프라인에 저장한 여행이라면 먼저 기기 보관함에서 이 여행만 지워 주세요. 남겨 두면 다음 권한 확인 때 보관함 전체가 지워질 수 있어요.</div>
    <label>확인을 위해 ‘${esc(trip.name)}’을 입력해 주세요<input name="name" autocomplete="off" required></label>`,'영구 삭제');
}

async function saveTripManagement(form) {
  const trip = state.trips.find(t=>t.id===form.dataset.id);
  const kind = form.dataset.tripManage;
  const identity = identityId;
  if (!trip) return;
  const fields = new FormData(form);
  const path = '/api/trips/'+trip.id+(kind==='delete'?'':'/'+kind);
  const method = {archive:'PUT',copy:'POST',delete:'DELETE'}[kind];
  const body = kind==='archive'?{archived:!trip.archived,version:trip.archiveVersion}:
    {version:trip.version,name:fields.get('name')};
  if (kind==='copy') body.startDate=fields.get('startDate');
  const context = 'manage:'+trip.id+':'+kind;
  const key = intentKey(context,path,method,body);
  setBusy(form,true);
  const box = form.querySelector('.form-error');
  box.textContent='';
  try {
    const result = await api(path,{method,body,key});
    if (identity!==identityId || !form.isConnected) return;
    intents.delete(context);
    dialog.close();
    if (kind==='copy') {
      tripFilter='all';
      toast('새 여행에 복제했어요.');
      location.hash='trip/'+result.trip.id+'/home';
    } else {
      if (kind==='archive') tripFilter=trip.archived?'all':'archive';
      toast(kind==='delete'?'여행을 삭제했어요.':trip.archived?'보관을 해제했어요.':'내 보관함에 옮겼어요.');
      await loadView();
    }
  } catch(error) {
    if (identity!==identityId || !form.isConnected || expired(error)) return;
    setBusy(form,false);
    box.textContent=error.message;
    if ([403,404,409].includes(error.status)) box.insertAdjacentHTML('beforeend',button('refresh-trips','목록 새로고침','secondary'));
  }
}

function renderTrips() {
  content.innerHTML = `<section class="product-intro"><span class="eyebrow">LESS PLANNING. MORE TRAVEL.</span><h1>여행 준비부터 일정까지,<br><em>한곳에서 가볍게.</em></h1><p>${esc(state.user.displayName)}님, 다음 여행은 어디로 떠나나요?<br>날짜가 정해지지 않아도 준비를 시작할 수 있어요.</p></section>
    ${atlasLink()}<div class="section-heading trips-heading"><h2>나의 여행</h2>${button('create-trip', icon('plus') + '여행 만들기')}</div>
    ${tripList()}<p class="hint">같은 서버에 접속한 동행자와 여행 정보를 함께 확인해요.</p>`;
}

const isTokyo=()=>/(^|[ ·,\/])(?:도쿄|Tokyo|東京)(?=$|[ ·,\/])/i.test(state.trip.destination);
function resourceMessage(name,label) {
  const resource=state.resources[name];
  if(!resource || resource.status==='ready')return '';
  return resource.status==='loading' ? `<p class="resource-status" role="status">${label} 불러오는 중이에요.</p>` : `<div class="resource-status resource-error" role="status"><p>${label}을 불러오지 못했어요. ${esc(resource.message)}</p><button type="button" class="text-link" data-action="retry-resource" data-resource="${name}">${label} 다시 불러오기 ${icon('arrow')}</button></div>`;
}
function ticket() {
  const trip=state.trip, d=departure(trip.startDate);
  const ready=state.resources.members?.status==='ready';
  return `<section class="ticket ${isTokyo()?'tokyo':'neutral'}" aria-label="여행 정보"><div class="scene">
    <div class="where">${isTokyo()?'<span class="flag" aria-hidden="true"></span>':icon('pin')}<span>${esc(trip.destination)}</span></div>
    <div class="trip-name"><h1 class="${trip.name.length>9?'long':''}">${esc(trip.name)}</h1>${canWrite()?'<button type="button" class="pen" data-action="edit-trip" aria-label="여행 정보 수정">'+icon('edit')+'</button>':''}</div>
    <div class="dates">${icon('schedule')}<div>${tripDates(trip)}</div></div>
    ${ready?`<button type="button" data-action="people" class="party"><span class="avatars" aria-hidden="true">${state.members.slice(0,3).map((m,i)=>`<span class="avatar a${i}">${esc(Array.from(m.displayName)[0])}</span>`).join('')}</span><span>동행 ${state.members.length}명</span>${icon('right')}</button>`:resourceMessage('members','동행')}
    </div><div class="stub"><div class="air" aria-hidden="true"><i></i>${icon('plane')}<i></i></div><div class="until">${d.label}</div><strong style="--count-length:${String(typeof d.number==='number'?d.detail:d.number).length}">${typeof d.number==='number'?d.detail:d.number}</strong><div class="barcode" aria-hidden="true"></div><div class="code">${trip.startDate?trip.startDate.replaceAll('-','.'):'날짜 미정'}</div></div></section>`;
}
function progressBlock() {
  const p=state.completion;
  return `<div class="progress"><b>${p.done}<span> / ${p.total} 완료</span></b><progress aria-label="준비 완료율 · 내가 볼 수 있는 항목 기준" value="${p.percent}" max="100"></progress><strong>${p.percent}%</strong></div>`;
}
function taskRow(task,editable) {
  const owner=state.members.find(m=>m.id===task.assigneeId);
  const day=task.dueDate, today=localToday();
  let due='';
  if (day && !['done','na'].includes(task.status)) {
    const urgent=day<=shiftDay(today,1);
    const label=urgent ? (day<today ? day+' · ' : '')+taskDueLabel(day,today) : Number(day.slice(5,7))+'.'+Number(day.slice(8))+'까지';
    due=`<time datetime="${day}" class="${urgent?'tag peach':''}">${label}</time>`;
  }
  const body=`<span>${esc(task.name)}</span>${task.scope==='private'?`<span role="img" aria-label="나만 보기">${icon('lock')}</span>`:''}${task.status==='progress'?'<span class="tag blue">진행 중</span>':task.status==='na'?'<span class="tag">해당 없음</span>':''}${showOwners&&owner?`<span class="tag owner-tag">${esc(owner.displayName)} 담당</span>`:''}<i></i>${due}`;
  return `<li tabindex="-1" id="task-${task.id}" class="task ${task.status==='done'?'done':''}"><button class="tick" type="button" data-action="toggle-task" data-id="${task.id}" aria-label="${esc(task.name)} · ${task.status==='done'?'할 일로 바꾸기':'완료로 바꾸기'}" aria-pressed="${task.status==='done'}" ${!canWrite()||task.status==='na'?'disabled':''}><span>${task.status==='done'?icon('check'):task.status==='na'?'–':''}</span></button>${canWrite()?`<button class="task-name" type="button" data-action="edit-task" data-id="${task.id}">${body}</button>`:`<div class="task-name">${body}</div>`}</li>`;
}
const section=(key,title,count='')=>`<div class="section"><h2>${icon(key)}${title}${count!==''?`<span>${count}</span>`:''}</h2><a href="${tripHref(key)}" aria-label="${title} 전체 보기">전체 보기 ${icon('right')}</a></div>`;
function bookingRow(item) {
  const type={flight:'plane',stay:'stay',transport:'train',tour:'pin',other:'bookings'}[item.type];
  const full=currentRoute().screen==='bookings';
  const start=item.startLocal ? `${prettyDate(item.startLocal.slice(0,10))} · ${item.startLocal.slice(11,16)}` : '일시 미정';
  return `<a class="booking" href="${tripHref('bookings')}/${item.id}"><span class="tile ${type}">${icon(type)}</span><span class="grow"><b>${esc(item.title)}</b><small title="${esc(item.startZone||'일시 미정')}">${esc(start)}${full&&item.provider?' · '+esc(item.provider):''}</small></span><span class="meta">${full?`<span class="tag">${paymentNames[item.paymentStatus]}</span>`:''}<span class="tag ${item.bookingStatus==='confirmed'?'green':''}">${bookingNames[item.bookingStatus]}</span><small aria-label="첨부 ${item.fileCount}개">${icon('clip')} ${item.fileCount}</small></span>${icon('right')}</a>`;
}
function placeArt(place) {
  // These are decorative illustrations, never provider photos or evidence of a visit.
  const known={'센소지':0,'메구로강 벚꽃길':2,'도쿄 타워':3,'시부야 스크램블':4,'도쿄역':6,'가마쿠라 해변':7};
  const i=place.category==='cafe'?1:isTokyo()?known[place.name]:undefined;
  return i===undefined?`<span class="art generic-art" aria-hidden="true">${icon(place.category)}</span>`:`<span class="art" aria-hidden="true"><span class="photo" style="background-position:${i%4*100/3}% ${i<4?0:100}%"></span></span>`;
}
function homePlace(place) {
  return `<a class="place" href="${tripHref('map')}/${place.id}" data-place-link="${place.id}">${placeArt(place)}<b>${esc(place.name)}</b><small>${esc([place.address,placeCategories[place.category]].filter(Boolean).join(' · '))}</small></a>`;
}
function renderTrip() {
  const prep=currentRoute().screen==='prep';
  const tasks=prep?state.tasks.filter(t=>filter==='all'||t.status===filter):state.tasks.slice(0,5);
  const ready=state.resources.tasks?.status==='ready';
  const readOnly=!canWrite()?'<p class="notice">열람 권한으로 보고 있어요. 여행과 공동 정보는 변경할 수 없어요.</p>':'';
  const taskList=resourceMessage('tasks','준비')+(ready?(tasks.length?`<ul class="tasks">${tasks.map(t=>taskRow(t,true)).join('')}</ul>`:empty(state.tasks.length?'이 상태의 항목은 없어요.':'준비할 일을 추가해 보세요.','담당자를 정하지 않아도 추가할 수 있어요.')):'');
  const templates=ready && canWrite() && state.resources.tasks.templates?.length ? button('task-templates',icon('prep')+'템플릿','secondary') : '';
  if(prep) {
    content.innerHTML=heading('', '출발 전 할 일','필요한 것만 적고, 끝낸 일은 체크하세요.',canWrite()?`<div class="prep-actions">${templates}${button('add-task',icon('plus')+'할 일 추가')}</div>`:'')+readOnly+deadlineSettings()+`<section class="panel focus">${ready?progressBlock():''}<div class="prep-toolbar"><div class="filter-row" aria-label="준비 상태 필터">${[['all','전체'],...Object.entries(statusNames)].map(([value,label])=>`<button class="chip" type="button" data-action="filter" data-value="${value}" aria-pressed="${filter===value}">${label}</button>`).join('')}</div><button class="secondary" type="button" data-action="owners" aria-pressed="${showOwners}">${icon('people')}담당 ${showOwners?'숨기기':'보기'}</button></div>${resourceMessage('members','동행')}${taskList}<p class="hint">내가 볼 수 있는 항목 기준 · ‘해당 없음’은 준비율에서 제외해요. 나만 보기 항목은 작성자만 볼 수 있어요.</p></section>`;
    return;
  }
  const bookings=upcomingReservations(state.reservations, globalThis.YeomoaMaps?.uniqueInstant), bookingsReady=state.resources.reservations?.status==='ready';
  content.innerHTML=readOnly+ticket()+tripTools()+`<div class="columns"><section class="panel">${section('prep','출발 전 할 일')}${ready?progressBlock():''}${taskList}${canWrite()?button('add-task',icon('plus')+'할 일 추가','add')+(!state.tasks.length&&templates?`<div class="prep-start">${templates}</div>`:''):`<a class="add" href="${tripHref('prep')}">준비 전체 보기 ${icon('right')}</a>`}</section><section class="panel">${section('bookings','다가오는 예약')}<div class="bookings">${resourceMessage('reservations','예약')}${bookingsReady?(bookings.length?bookings.map(bookingRow).join(''):empty('다가오는 예약이 없어요.','예약의 현지 날짜와 취소 상태를 기준으로 보여드려요.')):''}</div>${state.itineraryEnabled?`<a class="add" href="${tripHref('schedule')}" data-first-day="true">${icon('schedule')}첫날 일정 보기 ${icon('right')}</a>`:`<a class="add" href="${tripHref('bookings')}">예약 전체 보기 ${icon('right')}</a>`}</section></div>`+(state.placesEnabled?`<section class="saved">${section('map','저장한 장소',state.resources.places?.status==='ready'?state.places.length:'')}${resourceMessage('places','장소')}${state.resources.places?.status==='ready'?(state.places.length?`<div class="gallery">${state.places.slice(0,4).map(homePlace).join('')}</div>`:empty('첫 장소를 모아 보세요.','이름만 적어도 저장할 수 있어요.',`<a class="text-link" href="${tripHref('map')}">장소 열기 ${icon('right')}</a>`)):''}</section>`:'');
}

function renderPlaces() {
  closeMap();
  if(state.itinerary)chooseInitialDay();
  const pending=[...pendingPlaceWrites].filter(([context])=>context.startsWith(`place:${state.trip.id}:`));
  content.innerHTML=heading('YOUR PLACES','가고 싶은 곳부터 모아요.','날짜가 미정이어도 함께 모아두세요.',canWrite()?button('add-place',icon('plus')+'장소 추가'):'')+
    atlasLink(state.trip)+
    (!canWrite()?'<p class="notice">열람 권한이에요. 장소를 볼 수 있으며 추가·수정·삭제는 할 수 없어요.</p>':'')+
    (pending.length?`<div class="notice"><p>결과를 확인하지 못한 요청이 있어요. 같은 요청으로 다시 확인해 주세요.</p>${pending.map(([context,request])=>`<button type="button" class="secondary" data-action="resume-place" data-id="${esc(context.split(':').at(-1))}">${esc(request.draft.name)} · 결과 확인</button>`).join('')}</div>`:'')+
    (state.mapsEnabled&&state.itinerary?`<section class="maps-day"><label>길찾기할 날짜<input id="maps-day" type="date" min="0001-01-01" max="9999-12-31" required value="${selectedDay}"></label><a class="text-link" href="${tripHref('schedule')}">같은 날짜의 일정으로 ${icon('arrow')}</a></section>${YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,selectedDay,routeMode),selectedDay,routeMode)}`:'')+
    (state.mapsEnabled?'<section id="google-map-panel" class="panel google-map-panel" aria-label="선택형 Google 지도"></section>':'')+
    `<section class="panel places-panel"><div class="places-toolbar"><label class="place-search">저장한 장소 검색<input id="place-search" type="search" maxlength="200" placeholder="이름 또는 주소" value="${esc(placeSearch)}" aria-controls="place-results"></label>${button('clear-places','검색·필터 초기화','secondary')}<div class="filter-row" aria-label="장소 종류 필터">${[['all','전체'],...Object.entries(placeCategories)].map(([value,label])=>`<button class="chip" type="button" data-action="place-filter" data-value="${value}" aria-pressed="${placeFilter===value}">${label}</button>`).join('')}</div></div><p class="hint">직접 입력한 공동 장소예요. 일정에 여러 번 배치해도 장소는 그대로 보관해요. 실제 방문 기록과는 별개예요.</p><div id="place-results" aria-live="polite"></div></section>`;
  renderPlaceResults();
  if(state.mapsEnabled)disposeMap=YeomoaMaps.mount(document.querySelector('#google-map-panel'),{places:state.places,day:selectedDay,entries:state.itinerary?.entries||[],canWrite:canWrite(),config:async()=>{try{return await api('/api/maps-config');}catch(error){expired(error);throw error;}},onLink:(id,googleId)=>showPlaceForm(id,googleId)});
}

function renderPlaceResults() {
  const query=placeSearch.trim().toLocaleLowerCase('ko-KR');
  const rows=state.places.filter(place=>(placeFilter==='all'||place.category===placeFilter)&&(!query||[place.name,place.address||''].some(value=>value.toLocaleLowerCase('ko-KR').includes(query))));
  document.querySelector('#place-results').innerHTML=`<p class="hint" role="status">${rows.length}곳 표시 · 전체 ${state.places.length}곳</p>`+
    (rows.length?`<ul class="place-list">${rows.map(place=>`<li class="place-card" id="place-${place.id}" tabindex="-1"><div class="place-illustration">${placeArt(place)}</div><div class="place-info"><span class="section-kicker">${placeCategories[place.category]}</span><h2>${esc(place.name)}</h2><p class="place-address">${icon('pin')}${esc(place.address||'주소 미입력')}</p><small>저장한 사람 · ${esc(place.creatorName)} · 직접 입력${place.googlePlaceId?' · Google Place ID 연결':''}</small>${state.itinerary?`<small>${selectedDay} 일정 · ${state.itinerary.entries.filter(row=>row.day===selectedDay).map((row,i)=>row.placeId===place.id?i+1:null).filter(Boolean).join(', ')||'미배치'}</small>`:''}<div class="place-actions">${state.mapsEnabled?YeomoaMaps.placeLinks(place):`<a class="text-link" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent([place.name,place.address].filter(Boolean).join(' '))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(place.name)} · Google Maps에서 검색 (새 탭)">Google Maps에서 검색 ↗</a>`}${canWrite()&&state.itineraryEnabled?`<button type="button" class="secondary" data-action="plan-place" data-id="${place.id}">일정에 추가</button>`:''}${canWrite()?`<button type="button" class="secondary" data-action="edit-place" data-id="${place.id}" aria-label="${esc(place.name)} 수정">수정</button>`:''}</div></div></li>`).join('')}</ul>`:
      empty(state.places.length?'검색 조건에 맞는 장소가 없어요.':'첫 장소를 모아 보세요.',state.places.length?'이름·주소나 종류 필터를 바꿔 보세요.':'이름만 적어도 저장할 수 있어요.',state.places.length?button('clear-places','검색·필터 초기화','secondary'):canWrite()?button('add-place','장소 추가'):''));
}

const placeContext=(trip,id)=>`place:${trip}:${id||'new'}`;
function rememberPlaceWrites() {
  try {
    const key='yeomoa-places:'+state.user.id;
    if(pendingPlaceWrites.size)sessionStorage.setItem(key,JSON.stringify([...pendingPlaceWrites]));else sessionStorage.removeItem(key);
  } catch { /* This tab still retains the request when browser session storage is unavailable. */ }
}
function restorePlaceWrites() {
  if(!state.user)return;
  try {
    const saved=JSON.parse(sessionStorage.getItem('yeomoa-places:'+state.user.id)||'[]');
    for(const [context,request] of saved) {
      const prefix='/api/trips/';
      if(typeof context==='string'&&typeof request.path==='string'&&request.path.startsWith(prefix)&&/^[a-zA-Z0-9-]+\/places(?:\/[a-zA-Z0-9-]+)?$/.test(request.path.slice(prefix.length))&&['POST','PUT','DELETE'].includes(request.method)&&typeof request.key==='string'&&request.body&&request.draft)pendingPlaceWrites.set(context,request);
    }
  } catch { /* Invalid or unavailable browser storage does not replace server state. */ }
}
function showPlaceForm(id,googleId) {
  const pending=pendingPlaceWrites.get(placeContext(state.trip.id,id));
  const place={...(pending?.draft||state.places.find(row=>row.id===id)||{})};
  if(googleId&&!pending)place.googlePlaceId=googleId;
  showDialog(id?'장소 수정':'가고 싶은 곳을 저장해요.',`<p>이름만 입력하면 돼요. 함께 보는 장소 목록에 저장해요.</p><form id="place-form" data-trip-id="${state.trip.id}" data-place-id="${id||''}" data-version="${place.version||''}"><div class="form-fields"><label>장소 이름<input name="name" required maxlength="100" value="${esc(place.name)}" autocomplete="off"></label><label>종류 · 선택<select name="category">${Object.entries(placeCategories).map(([value,label])=>`<option value="${value}" ${value===(place.category||'other')?'selected':''}>${label}</option>`).join('')}</select></label><label>짧은 주소 · 선택<input name="address" maxlength="200" value="${esc(place.address)}" autocomplete="off"></label>${state.mapsEnabled?`<input type="hidden" name="googlePlaceId" value="${esc(place.googlePlaceId)}"><p class="hint" data-google-link>Google 연결: ${place.googlePlaceId?'연결됨':'없음'} · 이름·주소는 직접 입력한 값이에요.</p>${place.googlePlaceId?button('unlink-google','Google 연결 해제','secondary'):''}`:''}</div>${id?`<div class="delete-confirm" hidden><p>‘${esc(place.name)}’ 장소를 공동 목록에서 삭제할까요? 동행자에게도 보이지 않게 돼요.</p><button type="submit" class="secondary danger" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>`:''}${formEnd(id?'수정 저장':'저장하기',id?button('delete-place','삭제','text-link danger'):'')}</form>`);
  if(pending)lockPendingPlace(document.querySelector('#place-form'));
}

function lockPendingPlace(form) {
  form.dataset.pending='true';
  form.querySelectorAll('input,select,[data-action="delete-place"],.delete-confirm button').forEach(element=>{element.disabled=true;});
  form.querySelector('button.primary[type="submit"]').textContent='같은 요청 다시 확인';
  form.querySelector('.form-error').textContent='저장 결과를 확인하지 못했어요. 같은 요청을 다시 확인한 뒤 내용을 바꿀 수 있어요. 창을 닫아도 이 탭에서 다시 열어 확인할 수 있어요.';
}

async function savePlace(form,operation) {
  if(form.dataset.conflict==='true'){form.querySelector('.form-error').textContent='최신 내용을 확인하고 저장 기준을 직접 선택해 주세요.';return;}
  const identity=identityId,trip=form.dataset.tripId,id=form.dataset.placeId,context=placeContext(trip,id);
  let pending=pendingPlaceWrites.get(context);
  if(!pending) {
    const deleting=operation==='delete';
    const body=deleting?{version:Number(form.dataset.version)}:{name:form.elements.name.value,category:form.elements.category.value,address:form.elements.address.value,...(state.mapsEnabled?{googlePlaceId:form.elements.googlePlaceId.value||null}:{}),...(id?{version:Number(form.dataset.version)}:{})};
    const path=`/api/trips/${trip}/places`+(id?'/'+id:'');
    const method=deleting?'DELETE':id?'PUT':'POST';
    pending={path,method,body,key:intentKey(context,path,method,body),draft:{name:form.elements.name.value,category:form.elements.category.value,address:form.elements.address.value,googlePlaceId:form.elements.googlePlaceId?.value||null,version:form.dataset.version}};
  }
  pendingPlaceWrites.set(context,pending);rememberPlaceWrites();
  setBusy(form,true);
  try {
    await api(pending.path,pending);
    if(identity!==identityId)return;
    pendingPlaceWrites.delete(context);rememberPlaceWrites();intents.delete(context);
    if(!form.isConnected)return;
    setBusy(form,false);closeDialog();
    toast(pending.method==='DELETE'?'장소를 삭제했어요.':'장소를 저장했어요.');await loadView();
  } catch(error) {
    if(identity!==identityId)return;
    if(error.code==='NETWORK'||error.status>=500||error.code==='REQUEST_TIMEOUT') {
      if(form.isConnected){setBusy(form,false);lockPendingPlace(form);}
    } else {
      pendingPlaceWrites.delete(context);rememberPlaceWrites();
      if(!form.isConnected)return;
      setBusy(form,false);
      if(form.dataset.pending==='true') {
        form.dataset.pending='false';form.querySelectorAll('input,select,button').forEach(element=>{element.disabled=false;});
        form.querySelector('button.primary[type="submit"]').textContent=id?'수정 저장':'저장하기';
      }
      formError(form,error);
    }
  }
}

const itineraryPath = trip => `/api/trips/${trip}/itinerary`;
function rememberItineraryWrites() {
  try {
    const key='yeomoa-itinerary:'+state.user.id;
    if(pendingItineraryWrites.size)sessionStorage.setItem(key,JSON.stringify([...pendingItineraryWrites]));else sessionStorage.removeItem(key);
  } catch { /* The exact request remains in this tab when storage is unavailable. */ }
}
function restoreItineraryWrites() {
  if(!state.user)return;
  try {
    for(const [trip,request] of JSON.parse(sessionStorage.getItem('yeomoa-itinerary:'+state.user.id)||'[]')) {
      if(/^[a-zA-Z0-9-]+$/.test(trip)&&typeof request.path==='string'&&request.path.startsWith(itineraryPath(trip))&&/^(?:\/[a-zA-Z0-9-]+)?$/.test(request.path.slice(itineraryPath(trip).length))&&['POST','PUT','DELETE'].includes(request.method)&&typeof request.key==='string'&&request.body&&request.draft)pendingItineraryWrites.set(trip,request);
    }
  } catch { /* Browser storage is never treated as current server data. */ }
}
function shiftDay(day,delta) {
  const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+delta);
  const value=date.toISOString().slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!value.startsWith('0000')?value:null;
}
function itineraryDays() {
  return [...new Set([...state.itinerary.entries.map(row=>row.day),...state.itinerary.reservations.flatMap(row=>[row.startLocal?.slice(0,10),row.endLocal?.slice(0,10)]).filter(Boolean)])].sort();
}
function chooseInitialDay() {
  if(itineraryTrip!==state.trip.id) {selectedDay='';routeMode='auto';itineraryTrip=state.trip.id;}
  if(!selectedDay) {
    const now=new Date();
    selectedDay=state.trip.startDate||itineraryDays()[0]||`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  }
}
function planPlaceInfo(row) {
  if(!row.placeId)return '독립 일정';
  if(row.placeDeleted)return `삭제된 장소 · 배치 당시 ${row.placeName} · 일정은 유지돼요`;
  return row.currentPlaceName!==row.placeName?`배치 당시 ${row.placeName} · 현재 장소 이름 ${row.currentPlaceName}`:`저장 장소 · ${row.placeName}`;
}
function fixedReservations() {
  return state.itinerary.reservations.flatMap(row=>['start','end'].filter(edge=>row[edge+'Local']?.slice(0,10)===selectedDay).map(edge=>({row,edge,local:row[edge+'Local'],zone:row[edge+'Zone']}))).sort((a,b)=>a.local.localeCompare(b.local)||a.row.id.localeCompare(b.row.id)||a.edge.localeCompare(b.edge));
}
function renderSchedule() {
  closeMap();
  chooseInitialDay();
  const entries=state.itinerary.entries.filter(row=>row.day===selectedDay),fixed=fixedReservations(),pending=pendingItineraryWrites.get(state.trip.id);
  const outside=state.trip.startDate&&(selectedDay<state.trip.startDate||selectedDay>state.trip.endDate);
  const nearby=Array.from({length:7},(_,i)=>shiftDay(selectedDay,i-3)).filter(Boolean);
  const known=itineraryDays();
  const endpointLabel=(row,edge)=>row.type==='flight'?(edge==='start'?'출발':'도착'):edge==='start'?'시작':'종료';
  content.innerHTML=heading('A DAY, WELL PLANNED','하루의 동선을 한눈에.','고정된 예약과 직접 정한 하루의 순서를 확인하세요.',canWrite()?button('add-plan',icon('plus')+'일정 추가'):'')+
    atlasLink(state.trip)+reminderSettings()+
    (!canWrite()?'<p class="notice">열람 권한이에요. 일정과 예약을 볼 수 있으며 변경은 할 수 없어요.</p>':'')+
    (pending?`<div class="notice"><p>결과를 확인하지 못한 일정 요청이 있어요. 같은 요청을 다시 확인해 주세요.</p>${button('resume-plan','저장 결과 확인','secondary')}</div>`:'')+
    `<section class="date-navigation" aria-label="일정 날짜 선택"><div class="date-controls"><button class="secondary" type="button" data-action="previous-day" ${!shiftDay(selectedDay,-1)?'disabled':''} aria-label="이전 날짜">←</button><label>날짜 선택<input id="itinerary-day" type="date" min="0001-01-01" max="9999-12-31" value="${selectedDay}" required></label><button class="secondary" type="button" data-action="next-day" ${!shiftDay(selectedDay,1)?'disabled':''} aria-label="다음 날짜">→</button>${known.length?`<label>일정·예약 있는 날짜<select id="itinerary-known-day"><option value="">날짜로 바로 이동</option>${known.map(day=>`<option value="${day}">${day}${state.trip.startDate&&(day<state.trip.startDate||day>state.trip.endDate)?' · 여행 기간 밖':''}</option>`).join('')}</select></label>`:''}</div><div class="day-tabs" aria-label="선택일 앞뒤 날짜">${nearby.map(day=>`<button class="day-tab" type="button" data-action="select-day" data-day="${day}" aria-pressed="${day===selectedDay}"><small>${day.slice(0,4)}</small><strong>${day.slice(5).replace('-','.')}<span>${['일','월','화','수','목','금','토'][new Date(day+'T12:00:00Z').getUTCDay()]}</span></strong></button>`).join('')}</div></section>`+
    (!state.trip.startDate?`<p class="notice">여행 날짜는 미정이에요. 위에서 날짜를 골라 일정을 먼저 만들 수 있어요. ${canWrite()?button('edit-trip','여행 날짜 정하기','secondary'):''}</p>`:outside?'<p class="notice">여행 기간 밖의 날짜예요. 기존 일정과 예약은 날짜 변경 후에도 여기에 유지돼요.</p>':'')+
    `<details class="panel day-summary"><summary>${selectedDay} · 하루 요약 <strong>계획 ${entries.length}개 · 예약 시각 ${fixed.length}개</strong></summary><p class="hint">직접 정한 번호와 현지 시각이에요. 시각을 바꿔도 자동 정렬하지 않아요.</p>${entries.length?`<ol>${entries.map((row,index)=>`<li><button type="button" class="text-link" data-action="inspect-plan" data-id="${row.id}">${index+1}. ${esc(row.title)}</button><small>${esc(globalThis.YeomoaMaps?YeomoaMaps.timeLabel(row):row.localTime||'시각 미정')}</small><small>${esc(planPlaceInfo(row))}</small></li>`).join('')}</ol>`:'<p>이 날짜에 직접 정한 일정이 없어요.</p>'}<a class="text-link" href="${tripHref('map')}">${selectedDay} 지도·동선 보기 ${icon('arrow')}</a><p class="hint">고정 예약은 아래에서 별도로 확인해요. 번호에 넣거나 장소로 변환하지 않아요.</p></details>`+
    (globalThis.YeomoaMaps?YeomoaMaps.guidanceHtml(YeomoaMaps.scheduleGuidance(state.itinerary.entries,state.itinerary.reservations,selectedDay),id=>`${tripHref('schedule')}/${id}`,id=>`${tripHref('bookings')}/${id}`):'')+
    (state.mapsEnabled?YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,selectedDay,routeMode),selectedDay,routeMode):'')+
    `<div class="schedule-layout"><section><div class="section-heading"><h2>${selectedDay} <span>하루 일정</span></h2>${button('refresh-schedule','최신 내용 새로고침','secondary')}</div><section class="fixed-reservations" aria-labelledby="fixed-heading"><h3 id="fixed-heading">고정 예약 <small>${fixed.length}개 시각</small></h3><p class="hint">각 출발·도착 또는 시작·종료의 현지 날짜에 표시해요. 서로 다른 타임존의 시각을 시간순 동선으로 해석하지 마세요. 변경은 예약 상세에서 해요.</p>${fixed.length?`<ul class="fixed-list">${fixed.map(({row,edge,local,zone})=>`<li class="fixed-card ${row.bookingStatus==='cancelled'?'is-cancelled':''}"><div><span class="pill ${row.bookingStatus==='cancelled'?'':'orange'}">${row.bookingStatus==='cancelled'?'취소 · 진행하지 않는 예약':'고정 예약'} · ${bookingNames[row.bookingStatus]}</span><h4>${esc(row.title)} · ${endpointLabel(row,edge)}</h4><p><time datetime="${esc(local)}">${esc(local.replace('T',' '))}</time> · ${esc(zone)}</p>${row.startLocal&&row.endLocal?`<small>전체: ${esc(row.startLocal.replace('T',' '))} (${esc(row.startZone)}) → ${esc(row.endLocal.replace('T',' '))} (${esc(row.endZone)})</small>`:'<small>다른 끝의 시각은 미정이에요.</small>'}</div><a class="text-link" href="${tripHref('bookings')}/${row.id}">예약·자료 보기 ${icon('arrow')}</a></li>`).join('')}</ul>`:'<p class="hint">이 날짜에 고정된 예약 시각이 없어요.</p>'}</section><div class="section-heading"><h3>직접 정한 순서 <small>${entries.length}개</small></h3><span class="hint">시간 미정도 가능해요</span></div>${entries.length?`<ol class="timeline">${entries.map((row,index)=>`<li id="plan-${row.id}" tabindex="-1"><time>${row.localTime||'미정'}</time><span class="timeline-line" aria-hidden="true"></span><article class="timeline-card"><span class="timeline-icon">${icon(row.placeId?'pin':'schedule')}</span><div class="timeline-body"><span class="pill">조정 가능 · ${index+1}번째</span><h3>${esc(row.title)}</h3><p>${esc(planPlaceInfo(row))}</p><p>${row.zone?`현지 시각 · ${esc(row.zone)}`:'시간 미정'}${row.durationMinutes?` · ${row.durationMinutes}분`:''}</p>${state.mapsEnabled&&row.placeId&&!row.placeDeleted&&state.places.find(place=>place.id===row.placeId)?YeomoaMaps.placeLinks(state.places.find(place=>place.id===row.placeId)):''}${row.placeId&&!row.placeDeleted?`<a class="text-link" href="${tripHref('map')}">같은 날짜 지도 보기 ${icon('arrow')}</a>`:''}${canWrite()?`<div class="plan-actions"><button class="secondary" type="button" data-action="edit-plan" data-id="${row.id}" aria-label="${esc(row.title)} · 수정·날짜 이동">수정·날짜 이동</button><button class="secondary" type="button" data-action="plan-up" data-id="${row.id}" ${index===0?'disabled':''} aria-label="${esc(row.title)} · 위로">↑ 위로</button><button class="secondary" type="button" data-action="plan-down" data-id="${row.id}" ${index===entries.length-1?'disabled':''} aria-label="${esc(row.title)} · 아래로">↓ 아래로</button></div>`:''}</div></article></li>`).join('')}</ol>`:empty('아직 정한 일정이 없어요.','저장한 장소를 넣거나 이동·식사·휴식의 이름을 적어 보세요.',canWrite()?button('add-plan','이 날짜에 일정 추가','secondary'):'')}</section><aside class="panel day-overview"><span class="section-kicker">DAY OVERVIEW</span><h2>${entries.length}개의 계획</h2><p>직접 정한 순서는 시각을 바꿔도 유지돼요. 다른 날짜로 옮기면 그날 맨 뒤에 추가해요.</p><a class="text-link" href="${tripHref('map')}">모아둔 장소 보기 ${icon('arrow')}</a><p class="hint">예정 일정이에요. 장소를 삭제하거나 방문 완료로 바꾸지 않아요.</p></aside></div>`+
    `<details class="unscheduled-reservations"><summary>시각이 미정인 예약 ${state.itinerary.reservations.filter(row=>!row.startLocal&&!row.endLocal).length}개</summary><p class="hint">날짜에 배치하지 않아요. 시작이나 종료 시각을 예약 상세에서 정하면 해당 현지 날짜에 나타나요.</p>${state.itinerary.reservations.filter(row=>!row.startLocal&&!row.endLocal).map(row=>`<p><a class="text-link" href="${tripHref('bookings')}/${row.id}">${esc(row.title)} · ${bookingNames[row.bookingStatus]} · 예약·자료 보기</a></p>`).join('')}</details>`;
}
function showPlanForm(id,placeId,draft) {
  const pending=pendingItineraryWrites.get(state.trip.id);
  if(pending)return showPendingPlan(pending);
  const row={...(state.itinerary.entries.find(row=>row.id===id)||{}),...(draft||{})},place=state.places.find(row=>row.id===placeId);
  const selected=row.placeId||placeId||'';
  const options=state.places.map(place=>`<option value="${place.id}" ${place.id===selected?'selected':''}>${esc(place.name)}</option>`).join('');
  const unavailable=selected&&!state.places.some(place=>place.id===selected);
  showDialog(id?'일정 수정·날짜 이동':'하루에 일정을 더해요.',`<p>저장 장소를 다시 배치하거나 독립 일정을 만들어요. 시간을 정하면 현지 IANA 타임존도 직접 확인해 주세요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-entry-id="${id||''}" data-version="${state.itinerary.version}"><div class="form-fields"><label>일정 이름<input name="title" required maxlength="100" value="${esc(row.title||place?.name)}"></label><label>날짜<input name="day" type="date" min="0001-01-01" max="9999-12-31" required value="${row.day||selectedDay}"></label><label>저장 장소 · 선택<select name="placeId"><option value="">독립 일정 · 이동·식사·휴식 등</option>${unavailable?`<option value="${esc(selected)}" selected>삭제된 장소 · ${esc(row.placeName)}</option>`:''}${options}</select></label><p class="hint">장소 이름이 바뀌어도 일정 이름과 배치 당시 이름은 유지돼요. 연결을 바꿀 때 이름도 직접 확인하세요.</p><div class="date-fields"><label>현지 시각 · 선택<input name="localTime" type="time" value="${esc(row.localTime)}"></label><label>IANA 타임존 · 시각 입력 시 필수<input name="zone" maxlength="100" placeholder="Asia/Seoul" value="${esc(row.zone)}" autocomplete="off"></label></div><label>소요 시간 · 선택 (분)<input name="durationMinutes" type="number" min="1" max="1440" step="1" value="${row.durationMinutes||''}"></label></div>${id?`<div class="delete-confirm" hidden><p>이 예정 일정만 삭제할까요? 저장 장소와 예약은 유지돼요.</p><button class="secondary danger" type="submit" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>`:''}${formEnd(id?'수정 저장':'추가하기',id?button('delete-plan','일정 삭제','text-link danger'):'')}</form>`);
}
function desiredOrder(entries,id,direction) {
  const ids=entries.map(row=>row.id),index=ids.indexOf(id),next=index+direction;
  if(index<0||next<0||next>=ids.length)return null;
  [ids[index],ids[next]]=[ids[next],ids[index]];return ids;
}
function showPlanOrder(id,direction) {
  const pending=pendingItineraryWrites.get(state.trip.id);if(pending)return showPendingPlan(pending);
  const entries=state.itinerary.entries.filter(row=>row.day===selectedDay),ids=desiredOrder(entries,id,direction);if(!ids)return;
  showDialog('하루 순서 변경',`<p>‘${esc(entries.find(row=>row.id===id).title)}’을 ${direction<0?'위':'아래'}로 옮겨요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-mode="order" data-entry-id="${id}" data-direction="${direction}" data-day="${selectedDay}" data-ids="${esc(JSON.stringify(ids))}" data-version="${state.itinerary.version}"><ol>${ids.map(id=>`<li>${esc(entries.find(row=>row.id===id).title)}</li>`).join('')}</ol>${formEnd('이 순서 저장')}</form>`);
}
function showPendingPlan(pending) {
  showDialog('저장 결과를 다시 확인해요.',`<p>응답을 확인하지 못한 요청이에요. 입력을 바꾸지 않고 같은 키로 확인하므로 중복 저장을 막아요. 창을 닫거나 새로고침해도 이 탭에서 이어 확인할 수 있어요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-pending="true"><p>${esc(pending.draft.title||'하루 순서 변경')} · ${esc(pending.draft.day)}</p>${formEnd('같은 요청 다시 확인')}</form>`);
}
async function savePlan(form,operation) {
  if(form.dataset.conflict==='true'){form.querySelector('.form-error').textContent='최신 내용과 저장 기준을 직접 선택해 주세요.';return;}
  const trip=form.dataset.tripId,identity=identityId;
  let pending=pendingItineraryWrites.get(trip);
  if(!pending) {
    const id=form.dataset.entryId,ordering=form.dataset.mode==='order',deleting=operation==='delete';
    const body=ordering?{version:Number(form.dataset.version),day:form.dataset.day,ids:JSON.parse(form.dataset.ids)}:deleting?{version:Number(form.dataset.version)}:{version:Number(form.dataset.version),title:form.elements.title.value,day:form.elements.day.value,placeId:form.elements.placeId.value||null,localTime:form.elements.localTime.value||null,zone:form.elements.zone.value||null,durationMinutes:form.elements.durationMinutes.value?Number(form.elements.durationMinutes.value):null};
    const draft=ordering?{day:body.day,title:'하루 순서 변경'}:deleting?{title:form.elements.title.value,day:form.elements.day.value}:body;
    if(deleting)Object.assign(draft,{placeId:form.elements.placeId.value||null,localTime:form.elements.localTime.value||null,zone:form.elements.zone.value||null,durationMinutes:form.elements.durationMinutes.value?Number(form.elements.durationMinutes.value):null});
    pending={path:itineraryPath(trip)+(ordering?'/order':id?'/'+id:''),method:deleting?'DELETE':ordering||id?'PUT':'POST',body,key:crypto.randomUUID(),draft,entryId:id,direction:ordering?Number(form.dataset.direction):null};
  }
  pendingItineraryWrites.set(trip,pending);rememberItineraryWrites();setBusy(form,true);
  try {
    await api(pending.path,pending);
    if(identity!==identityId)return;
    pendingItineraryWrites.delete(trip);rememberItineraryWrites();
    if(pending.draft.day)selectedDay=pending.draft.day;
    if(form.isConnected){setBusy(form,false);closeDialog();}
    toast('일정을 저장했어요.');await loadView();
  } catch(error) {
    if(identity!==identityId)return;
    const uncertain=error.code==='NETWORK'||error.status>=500||error.code==='REQUEST_TIMEOUT';
    if(!uncertain){pendingItineraryWrites.delete(trip);rememberItineraryWrites();}
    if(!form.isConnected)return;
    setBusy(form,false);
    if(uncertain)showPendingPlan(pending);
    else if(form.dataset.pending==='true') {
      // A definitive rejection of a restored request keeps its draft available for explicit reapplication.
      if(expired(error))return;
      if(pending.path.endsWith('/order')) {
        showDialog('하루 순서 변경 충돌',`<form id="itinerary-form" data-trip-id="${trip}" data-mode="order" data-entry-id="${esc(pending.entryId)}" data-direction="${pending.direction}" data-day="${pending.body.day}" data-ids="${esc(JSON.stringify(pending.body.ids))}" data-version="${pending.body.version}"><p>요청한 날짜: ${pending.body.day} · 요청한 순서를 유지했어요. 최신 내용을 보고 같은 방향의 이동을 다시 준비하세요.</p>${formEnd('이 순서 저장')}</form>`);
        formError(document.querySelector('#itinerary-form'),error);
      } else {const id=pending.method==='POST'?null:pending.path.split('/').at(-1);showPlanForm(id,null,pending.draft);formError(document.querySelector('#itinerary-form'),error);}
    } else formError(form,error);
  }
}
async function latestPlan(form) {
  const identity=identityId;setBusy(form,true);
  try {
    const data=await api(itineraryPath(form.dataset.tripId));if(identity!==identityId||!form.isConnected)return;
    state.itinerary=data;form.dataset.latestVersion=data.version;
    const rows=data.entries,entry=rows.find(row=>row.id===form.dataset.entryId);
    const missing=form.dataset.entryId&&form.dataset.mode!=='order'&&!entry;
    const desired=form.dataset.mode==='order'?desiredOrder(rows.filter(row=>row.day===form.dataset.day),form.dataset.entryId,Number(form.dataset.direction)):null;
    if(desired)form.dataset.latestIds=JSON.stringify(desired);
    const box=form.querySelector('.conflict-box');box.hidden=false;
    box.innerHTML=`<h3>최신 일정 · 버전 ${data.version}</h3><p>내 입력은 유지했어요. 날짜와 순서를 비교한 뒤 직접 다시 저장하세요.</p><ul>${rows.map(row=>`<li>${esc(row.day)} · ${row.position+1}번째 · ${esc(row.title)} · ${esc(row.localTime||'시간 미정')} ${esc(row.zone||'')}${row.durationMinutes?` · ${row.durationMinutes}분`:''}<br>${esc(planPlaceInfo(row))}</li>`).join('')}</ul>${missing?'<p>이 일정은 삭제되었어요. 창을 닫고 새 일정으로 추가해 주세요.</p>':form.dataset.mode==='order'&&!desired?'<p>옮길 항목이나 이웃 순서가 달라졌어요. 창을 닫고 최신 순서에서 다시 선택해 주세요.</p>':button('adopt-plan-version',form.dataset.mode==='order'?'최신 순서에서 같은 방향 이동 준비':'이 버전 기준으로 내 입력 저장 준비','secondary')}`;
    form.querySelector('.form-error').textContent='';
  } catch(error){if(form.isConnected)formError(form,error);}
  finally{if(form.isConnected)setBusy(form,false);}
}

const reservationPath = () => `/api/trips/${state.trip.id}/reservations/${state.reservation.id}`;
const fileUrl = (file, download=false) => reservationPath() + '/attachments/' + file.id + '/content' + (download ? '?download=1' : '');
const fileSize = bytes => `${new Intl.NumberFormat('ko-KR').format(bytes)}바이트`;
const reservationBadges = item => `<div class="reservation-badges"><span class="pill">${reservationTypes[item.type]}</span><span class="pill green">${bookingNames[item.bookingStatus]}</span><span class="pill">${paymentNames[item.paymentStatus]}</span><span class="pill" data-file-count>파일 ${item.fileCount}개</span></div>`;

function renderReservations() {
  const item=state.reservation;
  const readOnly=canWrite() ? '' : '<p class="notice">열람 권한이에요. 예약과 자료를 볼 수 있으며 추가·수정·삭제는 할 수 없어요.</p>';
  if (!item) {
    content.innerHTML=heading('YOUR RESERVATIONS','예약도 한곳에.','예약 상태와 결제 상태를 따로 확인하세요.',canWrite() ? button('add-reservation',icon('plus')+'예약 추가') : '')+readOnly+deadlineSettings()+
      (state.reservations.length ? `<section class="panel focus reservation-rows" aria-label="예약 목록">${state.reservations.map(bookingRow).join('')}</section>` : empty('아직 예약이 없어요.','이름과 종류만 정하고, 예약 자료를 함께 모아 보세요.'));
    return;
  }
  const extras=[['예약처',item.provider],['예약번호',item.confirmationNumber],['시작 · 현지 시각',item.startLocal ? `${item.startLocal.replace('T',' ')} (${item.startZone})` : null],['종료 · 현지 시각',item.endLocal ? `${item.endLocal.replace('T',' ')} (${item.endZone})` : null],['취소 기한 · 현지 시각',item.cancelByLocal ? `${item.cancelByLocal.replace('T',' ')} (${item.cancelByZone})` : null],['금액 · 원 통화',item.amount!==null ? `${item.amount} ${item.currency}` : null]].filter(([,value]) => value);
  content.innerHTML=`<a class="text-link" href="${tripHref('bookings')}">← 예약 목록</a>`+heading('RESERVATION DETAILS',item.title,'예약과 결제 상태는 파일 업로드로 바뀌지 않아요.',canWrite() ? button('edit-reservation','예약 수정','secondary') : '')+readOnly+
    `<section class="panel reservation-info">${reservationBadges(item)}${extras.length ? `<dl class="reservation-facts">${extras.map(([label,value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '<p class="hint">예약처·현지 시각·금액은 필요할 때 수정에서 추가하세요.</p>'}</section>
    <section class="panel attachment-panel"><div class="section-heading"><div><span class="section-kicker">KEEP IT TOGETHER</span><h2>첨부자료 <span id="file-count">${state.attachments.length} / 10개</span></h2></div></div><p class="hint" id="file-help">JPEG·PNG·WebP·PDF · 파일당 최대 20MB(20,000,000바이트) · 예약당 최대 10개. HEIC/HEIF는 지원 형식으로 변환해 주세요.</p>
    ${canWrite() ? '<label class="upload-picker">여러 파일 선택<input id="file-picker" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" multiple aria-describedby="file-help"></label><p class="hint">한 번에 하나씩 전송해요. 전송 100% 후 서버 저장까지 기다려 주세요. 취소 시 결과가 불확실하면 같은 파일로 다시 확인하세요.</p>' : ''}
    <p id="file-error" class="form-error" role="alert"></p><ul id="upload-queue" class="upload-queue" aria-label="파일 전송 대기열"></ul><div id="attachment-list"></div><p class="hint">인증된 온라인 자료예요. 다운로드는 앱의 오프라인 저장 기능이 아니에요. 미리보기는 브라우저 지원에 따라 달라질 수 있어요.</p></section>`;
  renderAttachments(); renderQueue(); void runQueue();
}

function renderAttachments() {
  const container=document.querySelector('#attachment-list');
  if (!container) return;
  document.querySelector('#file-count').textContent=`${state.attachments.length} / 10개`;
  document.querySelectorAll('[data-file-count]').forEach(element => {element.textContent=`파일 ${state.attachments.length}개`;});
  container.innerHTML=state.attachments.length ? `<ul class="attachment-list">${state.attachments.map(file => `<li><div class="file-description"><strong>${esc(file.name)}</strong><small>${file.mime==='application/pdf' ? 'PDF' : file.mime.split('/')[1].toUpperCase()} · ${fileSize(file.size)} · ${esc(new Date(file.createdAt).toLocaleString('ko-KR'))}</small></div><div class="file-actions"><button type="button" class="secondary" data-action="preview-file" data-id="${file.id}">미리보기</button><a class="secondary" href="${fileUrl(file,true)}" download>다운로드</a>${canWrite() ? `<button type="button" class="text-link danger" data-action="delete-file" data-id="${file.id}">삭제</button>` : ''}</div></li>`).join('')}</ul>` : '<div class="empty"><h3>이 예약에 저장된 자료가 없어요.</h3><p>예약 확인서와 항공권을 여기서 관리하세요.</p></div>';
}

function showReservationForm(editing=false) {
  const item=editing ? state.reservation : {};
  const select=(name,values,value) => `<select name="${name}">${Object.entries(values).map(([key,label]) => `<option value="${key}" ${key===value ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  const field=(label,name,type='text',max=100) => `<label>${label}<input name="${name}" type="${type}" ${type==='text' ? `maxlength="${max}"` : ''} value="${esc(item[name])}" ${name==='amount' ? 'inputmode="decimal"' : ''}></label>`;
  const cutoff = reminderWindow?.cancelDeadlines || Object.hasOwn(item,'cancelByLocal')
    ? `<details class="extra-options cancel-options" ${item.cancelByLocal?'open':''}>
        <summary>취소 기한 <span>선택 · 마감 알림</span></summary>
        <div class="extra-fields">
          ${field('취소 기한 · 현지 날짜와 시각','cancelByLocal','datetime-local')}
          ${field('기준 시간대 · 예: Asia/Seoul','cancelByZone')}
          <p class="hint">예약처가 안내한 날짜와 시간대를 입력하세요. 자동으로 취소되지 않아요. 기한을 지우려면 두 칸을 모두 비워 주세요.</p>
        </div>
      </details>` : '';
  showDialog(editing ? '예약 정보 수정' : '예약을 모아 보세요.',`<p>이름과 종류만 입력하면 돼요. 나머지는 선택이에요.</p><form id="reservation-form" data-trip-id="${state.trip.id}" data-reservation-id="${item.id || ''}" data-version="${item.version || ''}"><div class="form-fields"><label>예약 이름<input name="title" required maxlength="100" value="${esc(item.title)}"></label><label>예약 종류${select('type',reservationTypes,item.type || 'flight')}</label>${cutoff}<details class="extra-options"><summary>추가 옵션 <span>상태·예약처·일시·금액</span></summary><div class="extra-fields"><label>예약 상태${select('bookingStatus',bookingNames,item.bookingStatus || 'pending')}</label><label>결제 상태${select('paymentStatus',paymentNames,item.paymentStatus || 'unpaid')}</label>${field('예약처 · 선택','provider')}${field('예약번호 · 선택','confirmationNumber')}${field('시작 · 현지 날짜와 시각','startLocal','datetime-local')}${field('시작 IANA 타임존 · 예: Asia/Seoul','startZone')}${field('종료 · 현지 날짜와 시각','endLocal','datetime-local')}${field('종료 IANA 타임존 · 예: America/Los_Angeles','endZone')}${field('금액 · 원 통화의 십진수','amount','text',60)}${field('통화 · 대문자 3자, 예: KRW','currency','text',3)}<p class="hint">현지 시각과 타임존, 금액과 통화는 각각 함께 입력하세요. 자동 환산·결제·예약 연동은 없어요.</p></div></details></div>${formEnd(editing ? '수정 저장' : '예약 만들기')}</form>`);
}

async function saveReservation(form) {
  if (form.dataset.conflict==='true') { form.querySelector('.form-error').textContent='최신 내용을 확인하고 저장 기준을 직접 선택해 주세요.'; return; }
  const identity=identityId, tripId=form.dataset.tripId, id=form.dataset.reservationId;
  const path=`/api/trips/${tripId}/reservations`+(id ? '/'+id : '');
  const body=Object.fromEntries(['title','type','bookingStatus','paymentStatus','provider','confirmationNumber','startLocal','startZone','endLocal','endZone','amount','currency'].map(key => [key,form.elements[key].value || null]));
  if (form.elements.cancelByLocal) {
    body.cancelByLocal=form.elements.cancelByLocal.value || null;
    body.cancelByZone=form.elements.cancelByZone.value.trim() || null;
    if (!!body.cancelByLocal !== !!body.cancelByZone) {
      form.querySelector('.cancel-options').open=true;
      form.querySelector('.form-error').textContent='취소 기한과 기준 시간대를 함께 입력해 주세요.';
      (body.cancelByLocal ? form.elements.cancelByZone : form.elements.cancelByLocal).focus();
      return;
    }
  }
  if (id) body.version=Number(form.dataset.version);
  const method=id ? 'PUT' : 'POST';
  const context='reservation:'+tripId+':'+(id || 'new');
  const key=intentKey(context,path,method,body);
  setBusy(form,true);
  try {
    const data=await api(path,{method,body,key});
    if (identity!==identityId || !form.isConnected) return;
    intents.delete(context); setBusy(form,false); closeDialog(); toast('예약을 저장했어요.');
    if (!id) location.hash=`trip/${tripId}/bookings/${data.reservation.id}`;
    else await loadView();
  } catch (error) { if (identity===identityId && form.isConnected) { setBusy(form,false); formError(form,error); } }
}

function queueContext() {
  const route=currentRoute();
  return state.user && route.reservationId ? `${state.user.id}:${route.tripId}:${route.reservationId}` : null;
}
function queue() {
  const context=queueContext();
  if (!context) return [];
  if (!uploadQueues.has(context)) {
    let entries=[];
    try {
      entries=JSON.parse(sessionStorage.getItem('yeomoa-upload:'+context) || '[]').filter(entry => entry && typeof entry.key==='string' && /^[A-Za-z0-9_-]{16,100}$/.test(entry.key) && typeof entry.name==='string' && typeof entry.type==='string' && Number.isSafeInteger(entry.size) && entry.size>0 && entry.size<=20_000_000).map(entry => ({...entry,status:'uncertain',message:'이전 전송 결과를 확인해 주세요. 같은 파일을 선택하면 같은 키로 재시도해요.',file:null,progress:0}));
    } catch {}
    uploadQueues.set(context,entries);
  }
  return uploadQueues.get(context);
}
function rememberQueue(context=queueContext()) {
  if (!context) return;
  // Per-tab intent metadata only, never file bytes. The server checks the digest on retry.
  const entries=(uploadQueues.get(context) || []).filter(entry => !['done','invalid','cancelled'].includes(entry.status)).map(({key,name,size,type,lastModified}) => ({key,name,size,type,lastModified}));
  try {
    if (entries.length) sessionStorage.setItem('yeomoa-upload:'+context,JSON.stringify(entries));
    else sessionStorage.removeItem('yeomoa-upload:'+context);
  } catch {}
}
function reconcileQueue() {
  for (const entry of queue()) {
    const saved=state.attachments.find(file => file.intentKey===entry.key);
    if (saved) { entry.status='done'; entry.message='저장 완료 · 서버에서 확인했어요.'; entry.fileId=saved.id; }
  }
  rememberQueue();
}
function renderQueue() {
  const container=document.querySelector('#upload-queue');
  if (!container) return;
  const focused=container.contains(document.activeElement) ? {...document.activeElement.dataset} : null;
  container.innerHTML=queue().map(entry => `<li><div class="file-description"><strong>${esc(entry.name)}</strong><small>${fileSize(entry.size)} · ${esc(entry.message)}</small>${['uploading','saving'].includes(entry.status) ? `<progress max="100" value="${entry.progress}" aria-label="${esc(entry.name)} 전송 ${entry.progress}%"></progress>` : ''}</div><div class="file-actions">${['queued','uploading','saving'].includes(entry.status) ? `<button type="button" class="secondary" data-action="cancel-upload" data-key="${entry.key}">전송 취소</button>` : canWrite() && ['failed','uncertain','cancelled'].includes(entry.status) ? `<button type="button" class="secondary" data-action="retry-upload" data-key="${entry.key}">${entry.file ? '다시 시도' : '같은 파일 선택'}</button>` : ''}</div></li>`).join('');
  if (focused) Array.from(container.querySelectorAll('button')).find(element => element.dataset.key===focused.key)?.focus({preventScroll:true});
}
function browserFileError(file) {
  if (!file.name.trim() || file.name.length>180 || /[\u0000-\u001f\u007f-\u009f/\\]/u.test(file.name)) return '파일 이름은 경로·제어 문자 없이 1~180자로 사용해 주세요.';
  if (file.size===0) return '빈 파일은 올릴 수 없어요.';
  if (file.size>20_000_000) return '파일당 최대 20MB(20,000,000바이트)예요.';
  const formats={'image/jpeg':['jpg','jpeg'],'image/png':['png'],'image/webp':['webp'],'application/pdf':['pdf']};
  if (!formats[file.type]?.includes(file.name.split('.').at(-1).toLowerCase())) return 'JPEG·PNG·WebP·PDF만 지원해요. HEIC/HEIF는 지원 형식으로 변환해 주세요.';
  return null;
}
function selectFiles(files) {
  const entries=queue();
  for (const file of files) {
    const existing=entries.find(entry => ['uncertain','failed','cancelled'].includes(entry.status) && entry.name===file.name && entry.size===file.size && entry.type===file.type && entry.lastModified===file.lastModified);
    const entry=existing || {key:crypto.randomUUID(),name:file.name,size:file.size,type:file.type,lastModified:file.lastModified};
    let error=browserFileError(file);
    const pending=entries.filter(row => ['queued','uploading','saving'].includes(row.status) && row!==entry).length;
    if (!error && !existing && state.attachments.length+pending>=10) error='예약당 최대 10개예요. 저장된 자료를 삭제한 뒤 다시 선택하세요.';
    Object.assign(entry,{file,progress:0,status:error ? 'invalid' : 'queued',message:error || '전송 대기 중'});
    if (!existing) entries.push(entry);
  }
  rememberQueue(); renderQueue(); void runQueue();
}
function stopUpload() {
  if (!activeUpload) return;
  const {entry,xhr,context}=activeUpload;
  entry.status='uncertain'; entry.message='전송 취소 · 저장 결과 확인이 필요해요. 같은 키로 다시 시도하세요.';
  activeUpload=null; rememberQueue(context); xhr.abort();
}
async function refreshFiles(context) {
  const route=currentRoute(), identity=identityId, view=loadId;
  const path=`/api/trips/${route.tripId}/reservations/${route.reservationId}/attachments`;
  const data=await api(path);
  if (context!==queueContext() || identity!==identityId || view!==loadId || !state.reservation) return;
  state.attachments=data.attachments;
  state.reservation.fileCount=data.attachments.length;
  reconcileQueue(); renderAttachments(); renderQueue();
}
async function runQueue() {
  if (activeUpload || !state.reservation || !canWrite()) return;
  const context=queueContext(), identity=identityId, view=loadId;
  const entry=queue().find(row => row.status==='queued' && row.file);
  if (!entry) return;
  const path=reservationPath()+'/attachments';
  const xhr=new XMLHttpRequest();
  const transfer={xhr,entry,context}; activeUpload=transfer;
  const current=() => identity===identityId && queueContext()===context && view===loadId;
  entry.status='uploading'; entry.message='전송 중 · 0%'; entry.progress=0; rememberQueue(context); renderQueue();
  await new Promise(resolve => {
    xhr.open('POST',path); xhr.timeout=65_000;
    xhr.setRequestHeader('Content-Type',entry.type); xhr.setRequestHeader('X-File-Name',encodeURIComponent(entry.name));
    xhr.setRequestHeader('X-CSRF-Token',state.csrf); xhr.setRequestHeader('Idempotency-Key',entry.key);
    xhr.upload.onprogress=event => {
      if (!current() || activeUpload!==transfer) return;
      entry.progress=event.lengthComputable ? Math.min(100,Math.round(event.loaded/event.total*100)) : 0;
      entry.message=`전송 중 · ${entry.progress}%`; renderQueue();
    };
    xhr.upload.onload=() => { if (current() && activeUpload===transfer) { entry.status='saving'; entry.progress=100; entry.message='전송 100% · 서버 저장 처리 중'; renderQueue(); } };
    xhr.onload=() => {
      if (!current() || activeUpload!==transfer) { resolve(); return; }
      let data;
      try { data=JSON.parse(xhr.responseText); } catch {}
      if (xhr.status>=200 && xhr.status<300 && data?.attachment) { entry.status='done'; entry.message='서버 저장 완료'; entry.fileId=data.attachment.id; }
      else if (!data) { entry.status='uncertain'; entry.message='응답을 확인하지 못했어요. 같은 키로 다시 시도해 주세요.'; }
      else {
        entry.status='failed'; entry.message=data.error?.message || '업로드에 실패했어요.';
        handlePermissionDenial(path,data.error?.code);
        if (data.error?.code==='AUTH_EXPIRED') { expired({code:'AUTH_EXPIRED'}); resolve(); return; }
      }
      rememberQueue(context); renderQueue(); resolve();
    };
    const uncertain=() => { if (current() && activeUpload===transfer) { entry.status='uncertain'; entry.message='취소·시간 초과 또는 연결 실패 · 저장 결과가 불확실해요. 같은 키로 다시 확인해 주세요.'; rememberQueue(context); renderQueue(); } resolve(); };
    xhr.onerror=uncertain; xhr.ontimeout=uncertain; xhr.onabort=uncertain;
    try { xhr.send(entry.file); } catch { uncertain(); }
  });
  if (activeUpload===transfer) activeUpload=null;
  if (!current()) return;
  try { await refreshFiles(context); }
  catch (error) { if (current() && !expired(error)) document.querySelector('#file-error').textContent=error.message; }
  if (current()) void runQueue();
}

async function previewFile(id) {
  const context=queueContext(), identity=identityId;
  try {
    const data=await api(reservationPath()+'/attachments/'+id);
    if (context!==queueContext() || identity!==identityId) return;
    const file=data.attachment;
    showDialog(file.name,`<p>브라우저의 이미지·PDF 보기 기능을 사용해요. 내용이 보이지 않거나 열기에 실패하면 다운로드해 확인해 주세요.</p><p class="preview-status" role="status">미리보기를 여는 중이에요. 문서가 실제로 표시되는지 확인해 주세요.</p>${file.mime==='application/pdf' ? `<iframe class="file-preview" title="${esc(file.name)} PDF 미리보기" src="${fileUrl(file)}"></iframe>` : `<img class="file-preview" alt="${esc(file.name)} 미리보기" src="${fileUrl(file)}">`}<div class="dialog-actions"><a class="secondary" href="${fileUrl(file,true)}" download>다운로드</a>${button('close','닫기','secondary')}</div>`);
    const preview=dialog.querySelector('.file-preview');
    preview.addEventListener('error',() => { if (preview.isConnected) { dialog.querySelector('.preview-status').textContent='미리보기를 열지 못했어요. 다운로드해 확인해 주세요.'; preview.hidden=true; } });
    preview.addEventListener('load',() => { if (preview.isConnected) dialog.querySelector('.preview-status').textContent=file.mime==='application/pdf' ? '문서가 표시되지 않으면 다운로드를 이용하세요. 브라우저의 PDF 지원에 따라 표시가 달라져요.' : '이미지 미리보기를 열었어요.'; });
  } catch (error) { if (context===queueContext() && !expired(error)) toast(error.message); }
}
function deleteFile(id) {
  const file=state.attachments.find(row => row.id===id);
  if (!file) return;
  showDialog('첨부자료를 삭제할까요?',`<p>${esc(file.name)}의 저장된 원본이 삭제돼요. 다른 동행자도 다시 열 수 없어요.</p><form id="file-delete-form" data-trip-id="${state.trip.id}" data-reservation-id="${state.reservation.id}" data-file-id="${id}" data-version="${file.version}">${formEnd('삭제 확정')}</form>`);
}
async function confirmFileDelete(form) {
  if (!canWrite() || state.trip.id!==form.dataset.tripId || state.reservation?.id!==form.dataset.reservationId) return;
  if (form.dataset.conflict==='true') { form.querySelector('.form-error').textContent='최신 자료 정보를 확인하고 삭제 기준을 선택해 주세요.'; return; }
  const context=queueContext(), identity=identityId;
  const path=`/api/trips/${form.dataset.tripId}/reservations/${form.dataset.reservationId}/attachments/${form.dataset.fileId}`;
  const body={version:Number(form.dataset.version)};
  const key=intentKey('delete-file:'+form.dataset.fileId,path,'DELETE',body);
  setBusy(form,true);
  try {
    await api(path,{method:'DELETE',body,key});
    if (context!==queueContext() || identity!==identityId || !form.isConnected) return;
    uploadQueues.set(context,queue().filter(entry => entry.fileId!==form.dataset.fileId)); rememberQueue(context);
    setBusy(form,false); closeDialog(); toast('첨부자료를 삭제했어요.'); await refreshFiles(context);
  } catch (error) { if (identity===identityId && form.isConnected) { setBusy(form,false); formError(form,error); } }
}

function renderInvite() {
  content.innerHTML = heading('TRAVEL TOGETHER', '동행 초대를 받았어요.', '참여하면 여행의 공동 정보를 볼 수 있어요. 링크는 24시간 동안 한 번 사용할 수 있어요.') +
    `<section class="panel auth-panel"><h2>여행에 참여할까요?</h2><p class="hint">${esc(state.user.displayName)} 계정으로 참여해요. 초대를 만든 관리자가 정한 편집자 또는 열람자 권한이 적용돼요.</p><form id="accept-form"><p class="form-error" role="alert"></p><div class="dialog-actions"><a class="secondary" href="#trips">나중에</a><button class="primary" type="submit">초대 수락하고 참여</button></div></form></section>`;
}

const resourcePaths={tasks:'/tasks',members:'/members',reservations:'/reservations',places:'/places'};
async function loadResource(name,view=loadId,identity=identityId) {
  const tripId=state.trip?.id;
  if(!tripId)return;
  state.resources[name]={status:'loading'};
  if(['home','prep'].includes(currentRoute().screen))renderTrip();
  try {
    const data=await api(`/api/trips/${tripId}${resourcePaths[name]}`);
    if(view!==loadId||identity!==identityId||state.trip?.id!==tripId)return;
    state[name]=data[name];
    if(name==='tasks')state.completion=data.completion;
    state.resources[name]={status:'ready'};
    if(name==='tasks')state.resources.tasks.templates=data.templates;
  } catch(error) {
    if(view!==loadId||identity!==identityId||state.trip?.id!==tripId)return;
    if(error.code==='AUTH_EXPIRED'){expired(error);return;}
    state[name]=[];
    state.resources[name]={status:'error',message:error.message};
  }
  if(view===loadId&&identity===identityId&&state.trip?.id===tripId&&['home','prep'].includes(currentRoute().screen))renderTrip();
}
async function loadView(focus=false) {
  discardHistory();
  closeMap();stopUpload();
  const id=++loadId, identity=identityId, route=currentRoute();
  Object.assign(state,{trip:null,tasks:[],members:[],reservations:[],reservation:null,attachments:[],places:[],itinerary:null,resources:{},completion:{done:0,total:0,percent:0}});
  if(placesTrip!==route.tripId){placeSearch='';placeFilter='all';placesTrip=route.tripId;}
  renderShell();content.removeAttribute('aria-busy');
  if(!state.user){renderAuth();return;}
  content.innerHTML='<div class="empty" role="status">여행 정보를 불러오는 중이에요.</div>';
  content.setAttribute('aria-busy','true');
  const current=()=>id===loadId&&identity===identityId;
  try {
    if(route.screen==='invite')renderInvite();
    else if(!route.tripId){const data=await api('/api/trips');if(!current())return;state.trips=data.trips;renderTrips();}
    else {
      const path=`/api/trips/${route.tripId}`;
      const data=await api(path);if(!current())return;
      state.trip=data.trip;setReminders(data.reminders);renderShell();
      if(['home','prep'].includes(route.screen)) {
        if (route.taskId) filter='all';
        const names=route.screen==='home'?['tasks','members','reservations',...(state.placesEnabled?['places']:[])]:['tasks','members'];
        names.forEach(name=>state.resources[name]={status:'loading'});renderTrip();
        await Promise.all(names.map(name=>loadResource(name,id,identity)));
        if (route.taskId && current()) requestAnimationFrame(()=>{
          if (current()) document.getElementById('task-'+route.taskId)?.focus();
        });
      } else if(route.screen==='schedule'&&state.itineraryEnabled) {
        const [plans,places]=await Promise.all([api(path+'/itinerary'),state.placesEnabled?api(path+'/places'):Promise.resolve({places:[]})]);
        if(!current())return;state.itinerary=plans;state.places=places.places;chooseInitialDay();
        const requested=plans.entries.find(row=>row.id===route.entryId);if(requested)selectedDay=requested.day;
        renderSchedule();if(requested)requestAnimationFrame(()=>{if(current())document.getElementById('plan-'+requested.id)?.focus();});
      } else if(route.screen==='schedule')content.innerHTML=empty('이 서버는 일정 저장을 지원하지 않아요.','일정 기능을 지원하는 Spring 버전에서 사용할 수 있어요.');
      else if(route.screen==='bookings') {
        if(route.reservationId) {
          const base=path+'/reservations/'+route.reservationId;
          const [detail,files]=await Promise.all([api(base),api(base+'/attachments')]);
          if(!current())return;state.reservation=detail.reservation;state.attachments=files.attachments;reconcileQueue();
        } else {const data=await api(path+'/reservations');if(!current())return;state.reservations=data.reservations;}
        renderReservations();
      } else if(route.screen==='map'&&state.placesEnabled) {
        const data=await api(path+'/places');if(!current())return;state.places=data.places;
        if(state.itineraryEnabled&&state.mapsEnabled){state.itinerary=await api(path+'/itinerary');if(!current())return;}
        renderPlaces();
        const placeId=location.hash.split('/')[3];
        if(state.places.some(p=>p.id===placeId))requestAnimationFrame(()=>{if(current())document.getElementById('place-'+placeId)?.focus();});
      } else content.innerHTML=empty('이 서버는 장소 저장을 지원하지 않아요.','장소 기능은 Spring 버전에서 사용할 수 있어요.');
    }
    if(current()){renderShell();if(focus){content.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}}
  } catch(error) {
    if(!current())return;
    if (route.reservationId && state.trip && [403,404].includes(error.status)) {
      setReminders(null);
      await refreshTripPermissions();
      if (!current()) return;
      content.innerHTML=empty('이 예약을 열 수 없어요.',error.message,
        `<a class="text-link" href="${tripHref('bookings')}">예약 목록으로</a>`);
      return;
    }
    if(!expired(error))content.innerHTML=empty(error.status===404?'이 여행을 열 수 없어요.':'불러오지 못했어요.',error.message,button('retry','다시 불러오기','secondary')+' <a class="text-link" href="#trips">내 여행으로</a>');
  } finally {if(current())content.removeAttribute('aria-busy');}
}

function showDialog(title, html) {
  discardHistory();
  opener = document.activeElement;
  document.querySelector('#dialog-content').innerHTML = `<h2 id="dialog-title">${esc(title)}</h2>${html}`;
  if(!dialog.open)dialog.showModal();
}
function closeDialog() {
  if (dialog.querySelector('[data-busy="true"]')) return;
  discardHistory();
  dialog.close();
}
dialog.addEventListener('cancel', event => { if (dialog.querySelector('[data-busy="true"]')) event.preventDefault(); });
dialog.addEventListener('close', () => {
  discardHistory();
  const refreshTransfer=memberDialog?.transfer?.pending && memberDialog.identity===identityId &&
    memberDialog.transfer.view===loadId && memberDialog.tripId===currentRoute().tripId;
  invitationDialog=null;
  memberDialog=null;
  clearTimeout(invitationExpiryTimer);
  const refreshExit=exitDialog?.uncertain && exitDialog.identity===identityId &&
    exitDialog.view===loadId && exitDialog.trip===currentRoute().tripId;
  exitDialog=null;
  if (refreshTransfer || refreshExit) void loadView(true);
  if (opener?.isConnected) opener.focus();
  else content.focus({preventScroll:true});
  document.querySelector('#dialog-content').replaceChildren();
});

const formEnd = (submitLabel, extra='') => `<p class="form-error" role="alert"></p><div class="conflict-box" hidden></div><div class="dialog-actions">${extra}${button('close','취소','secondary')}<button class="primary" type="submit">${submitLabel}</button></div>`;
function showTripForm(editing = false) {
  const trip = editing ? state.trip : null;
  showDialog(editing ? '여행 정보 수정' : '다음 여행을 시작해요.', `<p>이름과 목적지만 정하면 돼요. 날짜는 나중에 넣어도 괜찮아요.</p><form id="trip-form" data-trip-id="${trip?.id || ''}" data-version="${trip?.version || ''}"><div class="form-fields"><label>여행 이름<input name="name" required maxlength="60" value="${esc(trip?.name)}" autocomplete="off"></label><label>국가·도시<input name="destination" required maxlength="60" value="${esc(trip?.destination)}" autocomplete="off"></label><label class="check-label"><input type="checkbox" name="undecided" ${!trip?.startDate ? 'checked' : ''}>날짜는 아직 미정이에요</label><div class="date-fields" ${!trip?.startDate ? 'hidden' : ''}><label>시작일<input type="date" name="startDate" value="${trip?.startDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label><label>종료일<input type="date" name="endDate" value="${trip?.endDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label></div></div>${formEnd(editing ? '수정 저장' : '여행 만들기')}</form>`);
}

function syncTemplateSubmit(form) {
  const count=form.querySelectorAll('[name=item]:checked').length;
  const total=form.querySelectorAll('[name=item]:not([data-existing])').length;
  const submit=form.querySelector('[type=submit]');
  submit.disabled=!count || !canWrite() || form.dataset.busy==='true' || form.dataset.stale==='true';
  submit.textContent=count ? count+'개 추가하기' : '항목을 선택해 주세요';
  form.querySelector('output').textContent=total ? count+' / '+total+'개 선택' : '모두 추가된 항목이에요';
  const toggle=form.querySelector('.template-toggle');
  toggle.hidden=!total;
  toggle.textContent=count===total?'전체 해제':'전체 선택';
}

function showTaskTemplates() {
  const catalog=state.resources.tasks?.templates;
  if (!canWrite() || !catalog?.length) return;
  const {id,startDate}=state.trip;
  const canDate=startDate && shiftDay(startDate,-Math.max(...catalog.flatMap(t=>t.items.map(item=>item.daysBefore))));
  showDialog('준비 템플릿',`<p>필요한 일만 고르세요. 이미 있는 항목은 건너뛰어요.</p>
    <form id="template-form" data-trip-id="${id}">
      <div class="template-types" role="radiogroup" aria-label="여행 유형">
        ${catalog.map((t,i)=>`<label><input type="radio" name="preset" value="${esc(t.id)}" ${i?'':'checked'}>${esc(t.title)}</label>`).join('')}
      </div>
      <label class="template-scope">공유 범위<select name="scope"><option value="shared">동행과 함께</option><option value="private">나만 보기</option></select></label>
      <label class="template-date"><input type="checkbox" name="dates" ${canDate?'':'disabled'}>
        ${canDate?'출발일 기준 마감일 넣기':'출발일 기준 마감일을 사용할 수 없어요'}</label>
      <small>${canDate?'출발 '+prettyDate(startDate,true)+' · 추가한 마감일은 출발일을 바꿔도 유지돼요.':'여행 날짜를 정한 뒤 마감일을 넣을 수 있어요.'}</small>
      <div class="template-tools"><output aria-live="polite"></output><button class="template-toggle" type="button"></button></div>
      <div class="template-list"></div>
      <div class="template-footer"><p role="alert" class="form-error"></p><button type="submit" class="primary"></button></div>
    </form>`);
  const form=dialog.querySelector('#template-form');
  const list=form.querySelector('.template-list');
  const {preset,scope,dates}=form.elements;
  const excluded=new Set();
  function preview() {
    const existing=new Set(state.tasks.filter(t=>t.scope===scope.value).map(t=>t.name));
    const template=catalog.find(t=>t.id===preset.value);
    list.innerHTML=template.items.map(({name,daysBefore})=>{
      const skip=existing.has(name);
      const due=dates.checked ? shiftDay(startDate,-daysBefore) : null;
      return `<label><input type="checkbox" name="item" value="${esc(name)}" ${skip?'disabled data-existing':excluded.has(name)?'':'checked'}>
        <span>${esc(name)}</span>${skip?'<small>이미 있음</small>':due?`<time datetime="${due}">${due.slice(5).replace('-','.')}</time>`:''}</label>`;
    }).join('');
    list.scrollTop=0;
    syncTemplateSubmit(form);
  }
  function choose(input) {
    if (input.checked) excluded.delete(input.value);
    else excluded.add(input.value);
  }
  form.addEventListener('change',({target})=>{
    if(target.name==='item') {choose(target);syncTemplateSubmit(form);}
    else preview();
  });
  form.querySelector('.template-toggle').onclick=()=>{
    const select=!!list.querySelector('input:enabled:not(:checked)');
    list.querySelectorAll('input:enabled').forEach(input=>{input.checked=select;choose(input);});
    syncTemplateSubmit(form);
  };
  form.onsubmit=event=>{
    event.preventDefault();
    if (form.querySelector('[type=submit]').disabled || state.trip?.id!==id || !canWrite()) return;
    void saveTemplate(form,{template:preset.value,scope:scope.value,startDate:dates.checked?startDate:null,
      names:new FormData(form).getAll('item')});
  };
  preview();
}

async function saveTemplate(form,body) {
  const id=form.dataset.tripId, identity=identityId;
  const path=`/api/trips/${id}/task-templates`, context='templates:'+id;
  const current=()=>form.isConnected && dialog.open && identity===identityId && state.trip?.id===id;
  const errorBox=form.querySelector('.form-error');
  const key=intentKey(context,path,'POST',body);
  errorBox.textContent='';
  setBusy(form,true);
  try {
    const {created,skipped}=await api(path,{method:'POST',key,body});
    if (!current()) return;
    intents.delete(context);
    setBusy(form,false);
    closeDialog();
    filter='all';
    toast(`준비 항목 ${created}개를 추가했어요.`+(skipped?` 이미 있는 ${skipped}개는 건너뛰었어요.`:''));
    if (currentRoute().screen==='home') location.hash='trip/'+id+'/prep';
    else await loadView(true);
  } catch(error) {
    if (!current() || expired(error)) return;
    if (error.code==='DEPARTURE_CHANGED') {
      form.dataset.stale='true';
      errorBox.textContent=error.message+' ';
      const reload=document.createElement('button');
      reload.type='button';reload.textContent='여행 새로고침';reload.className='secondary';
      reload.onclick=()=>{closeDialog();void loadView(true);};
      errorBox.append(reload);
    } else errorBox.textContent=error.message;
    setBusy(form,false);
  }
}

function showTaskForm(taskId, nextStatus) {
  if(state.resources.members?.status!=='ready'){toast('동행 정보를 다시 불러온 뒤 준비를 수정해 주세요.');return;}
  const task = state.tasks.find(task => task.id === taskId);
  showDialog(task ? '준비 항목 수정' : '어떤 준비가 필요한가요?', `<p>준비할 일만 적으면 돼요. 담당자 지정은 선택이에요.</p><form id="task-form" data-trip-id="${state.trip.id}" data-task-id="${task?.id || ''}" data-version="${task?.version || ''}"><div class="form-fields"><label>준비할 일<input name="name" required maxlength="100" value="${esc(task?.name)}"></label><div class="date-fields"><label>상태<select name="status">${Object.entries(statusNames).map(([value,label]) => `<option value="${value}" ${value === (nextStatus || task?.status || 'todo') ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>기한 · 선택<input type="date" name="dueDate" value="${task?.dueDate || ''}"></label></div><details class="extra-options"><summary>추가 옵션 <span>담당·공유 범위</span></summary><div class="extra-fields"><label>담당자 · 선택<select name="assigneeId"><option value="">지정 안 함</option>${state.members.map(member => `<option value="${member.id}" ${member.id === task?.assigneeId ? 'selected' : ''}>${esc(member.displayName)} · ${roleNames[member.role]}</option>`).join('')}</select></label><label>공유 범위<select name="scope" ${task && task.creatorId !== state.user.id ? 'disabled' : ''}><option value="shared">공동</option><option value="private" ${task?.scope === 'private' ? 'selected' : ''}>나만 보기</option></select></label></div></details></div><p class="form-footnote">나만 보기 항목은 작성자만 볼 수 있어요. 담당을 지정해도 접근 권한은 생기지 않아요.</p>${task ? `<div class="delete-confirm" hidden><p>이 준비 항목을 삭제할까요?</p><button type="submit" class="secondary danger" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>` : ''}${formEnd(task ? '수정 저장' : '추가하기', task ? button('delete-task','삭제','text-link danger') : '')}</form>`);
  if (nextStatus) document.querySelector('#task-form').requestSubmit();
}

function showPeople(selfVersion) {
  showDialog('함께 준비하는 동행', `<p>공동 항목은 편집자가 함께 수정해요. 나만 보기 항목은 작성자만 볼 수 있어요.</p><ul class="member-list">${state.members.map(member => `<li><span>${esc(member.displayName)}${member.id === state.user.id ? ' · 나' : ''}</span><strong>${roleNames[member.role]}</strong></li>`).join('')}</ul>${state.trip.role === 'admin' ? `<form id="invite-form" data-trip-id="${state.trip.id}"><label>초대 권한<select name="role"><option value="editor">편집자 · 여행과 준비 수정</option><option value="viewer">열람자 · 공동 정보 보기</option></select></label><p class="hint">24시간 유효한 1회용 링크를 만들어요. 링크는 동행자에게 직접 전달해 주세요. 같은 서버 주소에 접속해야 해요.</p><p class="form-error" role="alert"></p><div id="invite-result" hidden></div><div class="dialog-actions"><button class="primary" type="submit">초대 링크 만들기</button></div></form>` : '<p class="hint">초대 링크는 관리자만 만들 수 있어요.</p>'}<div class="dialog-actions">${button('close','닫기','secondary')}</div>`);
  if(state.trip.role==='admin' && state.memberRolesEnabled) {
    dialog.querySelector('.member-list').outerHTML=`<section class="member-roles" aria-labelledby="member-roles-title"><div class="invitation-heading"><h3 id="member-roles-title">동행 권한</h3>${button('refresh-member-roles','권한 새로고침','secondary')}</div><p class="hint">편집자는 여행·준비·예약·파일·장소·일정을 수정해요. 열람자는 허용된 정보를 볼 수 있어요. 나만 보기와 담당 지정은 그대로 유지돼요. 아래 권한 변경은 편집자와 열람자에게만 적용돼요.</p><p class="member-role-status" role="status" aria-live="polite"></p><div class="member-role-list"></div></section>`;
    memberDialog={root:dialog.querySelector('.member-roles'),tripId:state.trip.id,identity:identityId,sequence:0,rows:[],ready:false,busy:false};
    void loadMemberRoles(memberDialog);
  }
  if(state.trip.role==='admin' && state.invitationManagementEnabled) {
    const form=dialog.querySelector('#invite-form');
    form.insertAdjacentHTML('afterend',`<section class="pending-invitations" aria-labelledby="pending-invitations-title"><div class="invitation-heading"><h3 id="pending-invitations-title">사용 가능한 초대</h3>${button('refresh-invitations','새로고침','secondary')}</div><p class="hint">초대 번호로 구분해요. 이전 링크는 다시 표시하지 않아요.</p><p class="invitation-status" role="status" aria-live="polite"></p><div class="invitation-list"></div></section>`);
    invitationDialog={form,tripId:state.trip.id,identity:identityId,sequence:0,rows:[],listReady:false};
    void loadInvitations(invitationDialog);
  }
  if (state.memberExitEnabled && state.trip.role!=='admin' && Number.isSafeInteger(selfVersion)) {
    dialog.querySelector('.member-list').insertAdjacentHTML('afterend',
      `<button type="button" class="exit-link" data-action="leave-trip" data-version="${selfVersion}">여행 나가기</button>`);
  }
  if(state.historyEnabled || state.adminTransferEnabled || state.memberExitEnabled) {
    const panel=document.createElement('section');
    panel.id='people-panel';
    panel.append(...document.querySelector('#dialog-content').childNodes);
    document.querySelector('#dialog-content').append(panel);
    if(state.historyEnabled)panel.insertAdjacentHTML('beforeend',`<div class="people-history">${button('open-history',icon('schedule')+'변경 이력','secondary')}</div>`);
  }
}

// Keep the connected people form intact: invitation tokens cannot be fetched again.
function discardHistory() {
  historyDialog?.controller?.abort();
  historyDialog=null;
}
function currentHistory(context) {
  return context && historyDialog===context && context.root.isConnected && dialog.open &&
    context.identity===identityId && context.view===loadId && state.historyEnabled &&
    context.tripId===state.trip?.id && context.role===state.trip.role && currentRoute().tripId===context.tripId;
}
function openHistory(direct=false) {
  const people=direct?null:document.querySelector('#people-panel');
  if(!state.historyEnabled || !state.trip || historyDialog)return;
  if (direct) {
    if (!state.changeAlerts || dialog.open) return;
    opener=document.activeElement;
  } else {
    if (!people || !dialog.open || people.hidden) return;
    if(people.querySelector('[aria-busy="true"], [data-busy="true"]')) {
      toast('동행 요청이 끝나면 변경 이력을 열어 주세요.');return;
    }
    people.querySelector('h2').id='people-dialog-title';
    people.hidden=true;people.inert=true;
  }
  const scroll=dialog.scrollTop;
  const root=document.createElement('section');
  root.className='history-view';
  root.innerHTML=`<h2 id="dialog-title" tabindex="-1">${direct?'변경 알림':'변경 이력'}</h2>
    <div class="history-heading"><span>${state.changeAlerts?'예약·일정·동행':'예약과 일정'} · 내 기기 시간</span>${button('refresh-history','새로고침','text-link')}</div>
    <div class="read-summary" hidden></div>
    <p class="history-note">항목 이름과 동행 이름은 현재 정보예요.</p><div class="history-results"></div>
    <div class="dialog-actions">${direct?button('close','닫기','secondary'):button('back-people','동행으로 돌아가기','secondary')}</div>`;
  const host=document.querySelector('#dialog-content');
  if(direct) {host.replaceChildren(root);dialog.showModal();}
  else host.append(root);
  const context={root,people,scroll,tripId:state.trip.id,role:state.trip.role,identity:identityId,view:loadId,events:[],cursor:null,busy:false,error:null};
  historyDialog=context;
  dialog.scrollTop=0;root.querySelector('h2').focus({preventScroll:true});
  void loadHistory(context);
}

async function markChangesRead(context) {
  if (!currentHistory(context) || context.busy || !context.unread || !context.events.length) return;
  const throughId=context.events[0].id;
  context.readKey??=crypto.randomUUID();
  context.busy=true;
  const control=context.root.querySelector('[data-action="mark-read"]');
  control.disabled=true;
  control.textContent='저장 중…';
  context.root.querySelector('[data-action="refresh-history"]').disabled=true;
  try {
    await api(`/api/trips/${context.tripId}/history/read`,{method:'PUT',key:context.readKey,body:{throughId}});
    if (!currentHistory(context))return;
    context.busy=false;
    await loadHistory(context,false,true);
    if (currentHistory(context)) toast('확인한 시점까지 읽음으로 표시했어요.');
  } catch(error) {
    if (!currentHistory(context) || expired(error)) return;
    if (error.status===403 || error.status===404) {historyAccessLost();return;}
    context.busy=false;
    control.disabled=false;
    control.textContent='다시 읽음 처리';
    context.root.querySelector('[data-action="refresh-history"]').disabled=false;
    context.root.querySelector('.read-summary strong').textContent='저장 결과를 확인하지 못했어요.';
    control.focus();
  }
}
function backToPeople() {
  const context=historyDialog;
  if(!currentHistory(context))return;
  discardHistory();context.root.remove();
  context.people.hidden=false;context.people.inert=false;
  context.people.querySelector('h2').id='dialog-title';
  context.people.querySelector('[data-action="open-history"]').focus({preventScroll:true});
  dialog.scrollTop=context.scroll;
}
function renderHistory(context,focusAction) {
  if(!currentHistory(context))return;
  const {events,busy,error}=context;
  context.root.querySelector('[data-action="refresh-history"]').disabled=busy;
  const summary=context.root.querySelector('.read-summary');
  summary.hidden=!state.changeAlerts || !events.length;
  if (!summary.hidden) {
    summary.innerHTML=context.unread
      ?`<strong>읽지 않은 변경 ${Number(context.unread)}건</strong>${button('mark-read','모두 읽음','secondary')}`
      :'<strong>새 변경을 모두 확인했어요</strong>';
    const mark=summary.querySelector('button');
    if (mark) mark.disabled=busy;
  }
  const results=context.root.querySelector('.history-results');
  results.setAttribute('aria-busy',String(busy));
  results.innerHTML=`${events.length?`<ol class="history-list" aria-label="최근 변경부터">${events.map(historyRow).join('')}</ol>`:''}<div class="history-status" role="status" aria-live="polite">${busy?(events.length?'이전 변경을 불러오는 중이에요.':'변경 이력을 불러오는 중이에요.'):error?esc(error):!events.length?'아직 기록된 변경이 없어요.':''}</div>${!busy&&error?button(context.invalidCursor?'refresh-history':'retry-history',context.invalidCursor?'처음부터 다시 불러오기':'다시 시도','secondary'):!busy&&context.cursor?button('older-history','이전 변경 더 보기','secondary'):''}`;
  if(focusAction) {
    const target=context.root.querySelector(`[data-action="${focusAction}"]`) || context.root.querySelector('#dialog-title');
    (target.disabled?context.root.querySelector('#dialog-title'):target).focus({preventScroll:true});
  }
}
function historyAccessLost() {
  void clearOfflineData();
  discardTripView();
}
function discardTripView() {
  const trip=state.trip?.id;
  discardHistory();stopUpload();closeMap();
  if(dialog.open)dialog.close();
  document.querySelector('#dialog-content').replaceChildren();
  memberDialog=null;invitationDialog=null;exitDialog=null;clearTimeout(invitationExpiryTimer);
  loadId++;permissionSequence++;
  Object.assign(state,{trip:null,trips:state.trips.filter(row=>row.id!==trip),tasks:[],members:[],reservations:[],reservation:null,attachments:[],places:[],itinerary:null,resources:{},completion:{done:0,total:0,percent:0}});
  pendingMemberRoles.clear();pendingInvitationRevocations.clear();intents.clear();
  for(const key of pendingPlaceWrites.keys())if(key.startsWith(`place:${trip}:`))pendingPlaceWrites.delete(key);
  pendingItineraryWrites.delete(trip);rememberPlaceWrites();rememberItineraryWrites();
  for(const key of uploadQueues.keys())if(key.startsWith(`${state.user.id}:${trip}:`)) {
    uploadQueues.delete(key);
    try{sessionStorage.removeItem('yeomoa-upload:'+key);}catch{}
  }
  renderShell();content.removeAttribute('aria-busy');
  content.innerHTML=empty('이 여행을 열 수 없어요.','현재 동행 권한을 확인할 수 없어요.','<a class="secondary" href="#trips">내 여행으로</a>');
  content.focus({preventScroll:true});
}
async function loadHistory(context,older=false,focus=false) {
  if(!currentHistory(context) || context.busy || older&&!context.cursor)return;
  context.busy=true;context.error=null;context.invalidCursor=false;context.failedOlder=older;
  if(!older){context.events=[];context.cursor=null;context.readKey=null;context.unread=0;}
  context.controller=new AbortController();
  renderHistory(context,focus?'refresh-history':null);
  try {
    const data=await api(`/api/trips/${context.tripId}/history?limit=30${older?'&cursor='+encodeURIComponent(context.cursor):''}`,{signal:context.controller.signal});
    if(!currentHistory(context))return;
    if(!Array.isArray(data.events) || !(data.nextCursor===null || typeof data.nextCursor==='string'))throw new Error('변경 이력 응답을 확인하지 못했어요.');
    if (!older && state.changeAlerts) {
      context.unread=data.unreadCount;
      unreadRevision++;
      applyUnread(data.unreadCount);
    }
    const known=new Set(context.events.map(row=>row.id));
    context.events=[...context.events,...data.events.filter(row=>{if(known.has(row.id))return false;known.add(row.id);return true;})];
    context.cursor=data.nextCursor;
  } catch(error) {
    if(!currentHistory(context))return;
    if(error.status===401){expired({...error,code:'AUTH_EXPIRED'});return;}
    if(error.status===403 || error.status===404){historyAccessLost();return;}
    context.invalidCursor=error.code==='INVALID_HISTORY_PAGE';
    if(context.invalidCursor){context.events=[];context.cursor=null;}
    context.error=context.invalidCursor?'이전 목록 위치를 확인할 수 없어요. 처음부터 다시 불러와 주세요.':'변경 이력을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
  } finally {
    if(currentHistory(context)) {
      context.busy=false;
      renderHistory(context,focus?(context.error?(context.invalidCursor?'refresh-history':'retry-history'):older?'older-history':'refresh-history'):null);
    }
  }
}

function currentMemberDialog(context) {
  return context && memberDialog===context && context.root.isConnected && dialog.open && context.identity===identityId && context.tripId===state.trip?.id && currentRoute().tripId===context.tripId;
}
function memberReference(row) {
  return `<strong>${esc(row.displayName)}</strong><small class="invitation-reference">동행 번호 ${esc(row.id)}</small>`;
}
function openMemberExit(trigger) {
  const people=trigger.closest('#people-panel');
  if (!state.memberExitEnabled || !people || people.hidden || !state.trip || exitDialog) return;
  if (people.querySelector('[aria-busy="true"],[data-busy="true"]')) {
    const status=people.querySelector('.member-role-status');
    if (status) status.textContent='동행 요청이 끝나면 다시 선택해 주세요.';
    return;
  }
  const removing=trigger.dataset.action==='remove-member';
  const userId=state.user.id;
  let body;
  let member;
  if (removing) {
    if (!currentMemberDialog(memberDialog) || !memberDialog.ready || state.trip.role!=='admin') return;
    const admin=memberDialog.rows.find(row=>row.id===userId && row.role==='admin');
    member=memberDialog.rows.find(row=>row.id===trigger.closest('[data-member-id]')?.dataset.memberId);
    if (!member || member.id===userId || member.role==='admin' || !Number.isSafeInteger(admin?.version)) return;
    body={memberId:member.id,version:member.version,adminVersion:admin.version};
  } else {
    if (state.trip.role==='admin') return;
    body={version:Number(trigger.dataset.version)};
  }
  if (!Number.isSafeInteger(body.version)) return;
  const form=document.createElement('form');
  form.id='member-exit-form';
  form.className='destructive';
  const label=removing?'동행에서 제외':'여행 나가기';
  const subject=removing?esc(member.displayName)+' 님을 동행에서 제외합니다.':'이 여행에서 나갑니다.';
  const detail=removing?'선택한 동행자는 이 여행을 더 이상 열 수 없어요. 다시 참여하려면 새 초대 링크가 필요해요.':
    '내 목록에서 여행이 사라지고 예약 파일도 열 수 없어요. 다시 참여하려면 새 초대 링크가 필요해요.';
  form.innerHTML=`<h2 id="dialog-title" tabindex="-1">${label}</h2>
    <div class="exit-summary"><strong>${esc(state.trip.name)}</strong>
    ${removing?`<div>${memberReference(member)}<span>현재 ${roleNames[member.role]}</span></div>`:''}</div>
    <p>${detail}</p>
    <p>담당 배정은 해제돼요. 공동 일정과 예약, 경비와 정산 기록은 그대로 남아요.</p>
    ${removing?'<p class="hint">이미 내려받은 파일이나 오프라인 사본은 원격으로 회수할 수 없어요.</p>':
      '<p class="hint">목록만 정리하려면 여행 카드에서 보관해 주세요. 나가면 이 브라우저의 오프라인 저장본이 다른 여행까지 모두 지워져요.</p>'}
    <label class="exit-confirm"><input type="checkbox" name="confirm" required><span>${subject}</span></label>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button('cancel-exit','돌아가기','secondary')}<button class="primary" type="submit" disabled>${label}</button></div>`;
  exitDialog={form,people,trigger,scroll:dialog.scrollTop,trip:state.trip.id,view:loadId,identity:identityId,
    removing,body,key:crypto.randomUUID(),uncertain:false};
  people.querySelector('h2').id='people-dialog-title';
  people.hidden=true;people.inert=true;
  people.after(form);
  dialog.scrollTop=0;
  form.querySelector('h2').focus({preventScroll:true});
  form.elements.confirm.addEventListener('change',()=>{
    form.querySelector('[type=submit]').disabled=!form.elements.confirm.checked;
  });
}

function cancelMemberExit() {
  if (!exitDialog || exitDialog.form.dataset.busy==='true') return;
  if (exitDialog.uncertain) {dialog.close();return;}
  const {form,people,trigger,scroll}=exitDialog;
  exitDialog=null;
  form.remove();
  people.hidden=false;people.inert=false;
  people.querySelector('h2').id='dialog-title';
  trigger.focus({preventScroll:true});
  dialog.scrollTop=scroll;
}

async function saveMemberExit(form) {
  const context=exitDialog;
  const current=()=>context && context===exitDialog && context.form===form && form.isConnected && dialog.open &&
    context.view===loadId && context.identity===identityId && state.trip?.id===context.trip && currentRoute().tripId===context.trip;
  if (!current() || !form.elements.confirm.checked) return;
  const {trip,removing,body,key}=context;
  const message=form.querySelector('.form-error');
  setBusy(form,true);
  message.textContent='동행 정보를 확인하고 있어요.';
  try {
    await api(`/api/trips/${trip}/${removing?'remove-member':'leave'}`,{method:'POST',body,key});
    // Acknowledged leave invalidates this session's vault even after Back closed the dialog.
    if (!removing && context.identity===identityId) void clearOfflineData();
    if (!current()) return;
    exitDialog=null;
    if (removing) {
      for (const slot of pendingMemberRoles.keys()) if (slot.startsWith(trip+':')) pendingMemberRoles.delete(slot);
      dialog.close();
      toast('동행에서 제외했어요.');
      await loadView(true);
    } else {
      discardTripView();
      tripFilter='all';
      location.hash='trips';
      toast('여행에서 나왔어요.');
    }
  } catch(error) {
    if (!current() || expired(error)) return;
    if (error.code==='NETWORK' || error.status>=500 || error.status===408) {
      context.uncertain=true;
      setBusy(form,false);
      form.elements.confirm.disabled=true;
      form.querySelector('[type=submit]').textContent='같은 요청 확인';
      form.querySelector('[data-action=cancel-exit]').textContent='닫고 새로고침';
      message.textContent='결과를 받지 못했어요. 같은 요청을 다시 확인하거나 권한을 새로고침해 주세요.';
      return;
    }
    exitDialog=null;
    if (!removing && error.status===404) {historyAccessLost();return;}
    dialog.close();
    toast([403,404,409].includes(error.status)?'동행 정보가 변경됐어요. 최신 권한을 확인해 주세요.':error.message);
    await loadView(true);
  }
}

function transferCandidates(context) {
  return context.rows.filter(row=>row.id!==state.user.id &&
    ['editor','viewer'].includes(row.role) && Number.isSafeInteger(row.version));
}

function openTransfer(context) {
  if (!state.adminTransferEnabled || !currentMemberDialog(context) || !context.ready || context.busy || context.transfer) return;
  const people=context.root.closest('#people-panel');
  if (!people || people.hidden) return;
  if (people.querySelector('[aria-busy="true"],[data-busy="true"]')) {
    context.root.querySelector('.member-role-status').textContent='동행 요청이 끝나면 관리자 인계를 열어 주세요.';
    return;
  }
  const self=context.rows.find(row=>row.id===state.user.id && row.role==='admin');
  const candidates=transferCandidates(context);
  if (!Number.isSafeInteger(self?.version) || !candidates.length) return;
  const names=new Map();
  for (const row of candidates) names.set(row.displayName,(names.get(row.displayName)||0)+1);
  const options=candidates.map(row=>{
    const duplicate=names.get(row.displayName)>1;
    return `<option value="${esc(row.id)}">${esc(row.displayName)} · ${roleNames[row.role]}${duplicate?' · '+esc(row.id.slice(0,8)):''}</option>`;
  }).join('');
  const form=document.createElement('form');
  form.id='transfer-form';
  form.innerHTML=`<h2 id="dialog-title" tabindex="-1">관리자 인계</h2>
    <p class="transfer-trip">${icon('plane')}<strong>${esc(state.trip.name)}</strong></p>
    <label>새 관리자<select name="successor" required><option value="">동행자를 선택해 주세요</option>${options}</select></label>
    <div class="transfer-details">
      <p>새 관리자가 초대와 권한을 관리해요. 나는 <strong>편집자</strong>로 남아 일정을 수정할 수 있어요.</p>
      <p>내 미사용 초대 링크는 모두 취소돼요. 인계 후에는 새 관리자만 권한을 돌려줄 수 있어요.</p>
    </div>
    <div class="transfer-confirm" hidden><p></p><label><input type="checkbox" required name="confirm"><span></span></label></div>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button('back-transfer','돌아가기','secondary')}<button type="submit" class="primary" disabled>관리자 넘기기</button></div>`;
  const transfer={form,people,scroll:dialog.scrollTop,self,candidates,view:loadId,pending:null};
  context.transfer=transfer;
  people.querySelector('h2').id='people-dialog-title';
  people.hidden=true;people.inert=true;
  people.after(form);
  dialog.scrollTop=0;
  form.querySelector('h2').focus({preventScroll:true});
  const select=form.elements.successor,check=form.elements.confirm,box=form.querySelector('.transfer-confirm');
  const submit=form.querySelector('[type=submit]');
  select.addEventListener('change',()=>{
    const row=candidates.find(m=>m.id===select.value);
    check.checked=false;
    submit.disabled=true;
    box.hidden=!row;
    if (!row) return;
    const reference=box.querySelector('p');
    reference.hidden=names.get(row.displayName)===1;
    reference.textContent='동행 번호 '+row.id;
    box.querySelector('span').textContent=row.displayName+' 님에게 관리자 권한을 넘길게요.';
  });
  check.addEventListener('change',()=>{submit.disabled=!check.checked || !select.value;});
}

function backFromTransfer(context) {
  if (!currentMemberDialog(context) || context.busy || !context.transfer) return;
  const {people,form,scroll,pending}=context.transfer;
  if (pending) {dialog.close();return;}
  context.transfer=null;
  form.remove();
  people.hidden=false;people.inert=false;
  people.querySelector('h2').id='dialog-title';
  people.querySelector('[data-action="open-transfer"]').focus({preventScroll:true});
  dialog.scrollTop=scroll;
}

async function saveTransfer(context,form) {
  if (!currentMemberDialog(context) || context.busy || context.transfer?.form!==form) return;
  const transfer=context.transfer;
  const current=()=>currentMemberDialog(context) && context.transfer===transfer && transfer.view===loadId;
  if (!current()) return;
  const next=transfer.candidates.find(m=>m.id===form.elements.successor.value);
  if (!next || !form.elements.confirm.checked) return;
  transfer.pending ??= {key:crypto.randomUUID(),method:'POST',body:{
    successorId:next.id,adminVersion:transfer.self.version,successorVersion:next.version
  }};
  context.busy=true;
  setBusy(form,true);
  const message=form.querySelector('.form-error');
  message.textContent='관리자 인계를 확인하고 있어요.';
  try {
    await api(`/api/trips/${context.tripId}/admin-transfer`,transfer.pending);
    if (!current()) return;
    context.transfer=null;
    dialog.close();
    toast('인계를 처리했어요. 동행에서 현재 권한을 확인해 주세요.');
    await loadView(true);
  } catch (error) {
    if (!current() || expired(error)) return;
    context.busy=false;
    setBusy(form,false);
    if (error.code==='NETWORK' || error.status>=500 || error.status===408) {
      form.elements.successor.disabled=true;
      form.elements.confirm.disabled=true;
      form.querySelector('[type=submit]').textContent='같은 요청 다시 확인';
      form.querySelector('[data-action="back-transfer"]').textContent='닫고 새로고침';
      message.textContent='인계 결과를 확인하지 못했어요. 같은 요청으로 다시 확인하거나 창을 닫아 권한을 새로고침해 주세요.';
    } else {
      context.transfer=null;
      dialog.close();
      toast(error.status===409?'권한이나 초대 상태가 바뀌었어요. 동행을 다시 열어 확인해 주세요.':error.message);
      await loadView(true);
    }
  }
}

function renderMemberRoles(context) {
  const list=context.root.querySelector('.member-role-list');
  list.innerHTML=`<ul class="member-role-rows">${context.rows.map(row=>`<li data-member-id="${esc(row.id)}"><div>${memberReference(row)}<span>현재 ${roleNames[row.role]}${row.id===state.user.id?' · 나':''}</span></div>${row.id!==state.user.id && row.role!=='admin'?`<div class="member-role-edit"><label>새 권한<select aria-label="${esc(row.displayName)} 새 권한"><option value="editor" ${row.role==='viewer'?'selected':''}>편집자</option><option value="viewer" ${row.role==='editor'?'selected':''}>열람자</option></select></label>${button('choose-member-role','변경 확인','secondary')}</div><div class="member-role-confirm" hidden></div>`:''}</li>`).join('')}</ul>`;
  if(!context.rows.some(row=>row.role!=='admin'&&row.id!==state.user.id))list.insertAdjacentHTML('beforeend','<p class="hint">권한을 변경할 동행이 없어요. 편집자나 열람자를 초대해 주세요.</p>');
  if (state.memberExitEnabled) {
    for (const edit of list.querySelectorAll('.member-role-edit')) {
      edit.insertAdjacentHTML('afterend',button('remove-member','동행에서 제외','exit-link'));
    }
  }
  if (state.adminTransferEnabled && transferCandidates(context).length) {
    list.insertAdjacentHTML('beforeend',`<div class="transfer-entry"><div><strong>관리자 인계</strong><p>편집자로 남아 함께 준비할 수 있어요.</p></div>${button('open-transfer','인계하기','secondary')}</div>`);
  }
  for(const row of context.rows) {
    const pending=pendingMemberRoles.get(`${context.tripId}:${row.id}`);
    if(pending)showMemberConfirmation(context,row,pending);
  }
}
async function loadMemberRoles(context,message='') {
  if(!currentMemberDialog(context) || context.busy)return;
  const sequence=++context.sequence;
  context.ready=false;
  context.root.setAttribute('aria-busy','true');
  context.root.querySelectorAll('button,select').forEach(control=>control.disabled=true);
  const status=context.root.querySelector('.member-role-status');
  status.textContent='현재 동행 권한을 불러오는 중이에요.';
  clearInvitationShare(dialog.querySelector('#invite-form'));
  try {
    const [data,trip]=await Promise.all([api(`/api/trips/${context.tripId}/members`),api(`/api/trips/${context.tripId}`)]);
    if(!currentMemberDialog(context) || sequence!==context.sequence)return;
    if(trip.trip.role!=='admin') {await refreshTripPermissions();return;}
    context.rows=data.members;state.members=data.members;context.ready=true;
    renderMemberRoles(context);
    status.textContent=message || '현재 권한이에요. 변경할 동행과 권한을 선택해 주세요.';
  } catch(error) {
    if(!currentMemberDialog(context) || sequence!==context.sequence || expired(error))return;
    context.root.querySelector('.member-role-list').replaceChildren();
    status.textContent=error.message+' 권한 새로고침으로 다시 확인해 주세요.';
  } finally {
    if(currentMemberDialog(context) && sequence===context.sequence) {
      context.root.setAttribute('aria-busy','false');
      context.root.querySelector('[data-action="refresh-member-roles"]').disabled=false;
    }
  }
}
function showMemberConfirmation(context,row,pending) {
  const item=context.root.querySelector(`[data-member-id="${row.id}"]`);
  if(!item?.querySelector('.member-role-confirm'))return;
  const confirm=item.querySelector('.member-role-confirm');
  const role=pending?.role || item.querySelector('select').value;
  if(!pending && role===row.role) {context.root.querySelector('.member-role-status').textContent='현재 권한과 다른 권한을 선택해 주세요.';return;}
  item.querySelector('.member-role-edit').hidden=true;
  confirm.hidden=false;confirm.dataset.role=role;
  confirm.innerHTML=`${memberReference(row)}<p>${roleNames[pending?.oldRole || row.role]} → <strong>${roleNames[role]}</strong> 변경을 저장할까요?</p><p class="hint">${role==='viewer'?'다음 요청부터 수정할 수 없고 허용된 정보는 계속 볼 수 있어요.':'공동 정보를 수정할 수 있어요. 관리자 권한은 주어지지 않아요.'}</p>${pending?'<p class="notice">이전 요청의 결과를 확인하지 못했어요. 같은 요청으로 결과를 확인한 뒤 현재 권한을 다시 불러와요.</p>':''}<p class="form-error" role="alert"></p><div class="dialog-actions">${button('save-member-role',pending?'같은 요청 결과 확인':'권한 변경 저장')}${button('cancel-member-role','돌아가기','secondary')}</div>`;
  clearInvitationShare(dialog.querySelector('#invite-form'));
  if(!pending)confirm.querySelector('button').focus();
}
async function saveMemberRole(context,row) {
  if(!currentMemberDialog(context) || !context.ready || context.busy)return;
  const item=context.root.querySelector(`[data-member-id="${row.id}"]`),slot=`${context.tripId}:${row.id}`;
  let pending=pendingMemberRoles.get(slot);
  if(!pending) {
    pending={role:item.querySelector('.member-role-confirm').dataset.role,version:row.version,oldRole:row.role,key:crypto.randomUUID()};
    pendingMemberRoles.set(slot,pending);
  }
  context.busy=true;context.sequence++;
  setBusy(context.root,true);
  context.root.querySelector('.member-role-status').textContent='권한 변경 결과를 확인하는 중이에요.';
  try {
    await api(`/api/trips/${context.tripId}/members/${row.id}`,{method:'PUT',body:{role:pending.role,version:pending.version},key:pending.key});
    if(!currentMemberDialog(context))return;
    pendingMemberRoles.delete(slot);
    context.busy=false;setBusy(context.root,false);
    await loadMemberRoles(context,'저장 요청을 처리했어요. 다시 조회한 현재 권한을 확인해 주세요.');
  } catch(error) {
    if(!currentMemberDialog(context) || expired(error))return;
    context.busy=false;setBusy(context.root,false);
    if(error.code==='NETWORK' || error.status>=500) {
      showMemberConfirmation(context,row,pending);
      item.querySelector('.form-error').textContent=error.message;
    } else {
      pendingMemberRoles.delete(slot);
      await loadMemberRoles(context,error.status===409?'다른 변경이 먼저 저장되었어요. 현재 권한을 확인한 뒤 변경을 다시 선택해 주세요.':error.message);
    }
  } finally {
    if(currentMemberDialog(context)) {
      context.busy=false;
      context.root.querySelector('[data-action="refresh-member-roles"]').focus();
    }
  }
}
function handlePermissionDenial(path,code) {
  if (code!=='READ_ONLY' && code!=='ADMIN_ONLY') return;
  const tripId=state.trip?.id;
  if (!tripId || currentRoute().tripId!==tripId) return;
  // A refused write is authoritative even if the follow-up read fails.
  if (code==='READ_ONLY' && (path===`/api/trips/${tripId}` || path.startsWith(`/api/trips/${tripId}/`))) applyTripRole('viewer');
  void refreshTripPermissions();
}

function applyTripRole(role) {
  if(state.trip.role===role)return;
  state.trip={...state.trip,role};
  if(role==='viewer' && ['uploading','saving'].includes(activeUpload?.entry.status))stopUpload();
  state.members=state.members.map(member=>{
    const current={...member,...(member.id===state.user?.id?{role}:{})};
    if(role!=='admin')delete current.version;
    return current;
  });
  renderShell();
  const route=currentRoute();
  if(['home','prep'].includes(route.screen))renderTrip();
  else if(route.screen==='bookings') {
    if (!canWrite() && route.reservationId) {
      for (const entry of queue()) {
        if (entry.status==='queued') {
          entry.status='failed';
          entry.message='권한 변경으로 전송을 멈췄어요. 편집 권한을 받으면 다시 시도해 주세요.';
        }
      }
      rememberQueue();
    }
    renderReservations();
  }
  else if(route.screen==='map' && state.placesEnabled)renderPlaces();
  else if(route.screen==='schedule' && state.itinerary)renderSchedule();
  if(dialog.open) {
    if(memberDialog || invitationDialog || historyDialog || exitDialog) {discardHistory();dialog.close();toast('현재 권한을 새로 확인했어요.');}
    else {
      dialog.querySelectorAll('form').forEach(syncRoleForm);
      const error=dialog.querySelector('.form-error');
      if(error)error.textContent=canWrite()?'편집 권한을 확인했어요. 입력을 확인하고 저장해 주세요.':'열람 권한으로 변경되었어요. 입력은 유지했지만 저장할 수 없어요.';
    }
  }
}

async function refreshTripPermissions() {
  // A newer history count supersedes this count, never the trip access decision.
  const revision=unreadRevision;
  const tripId=state.trip?.id,identity=identityId,view=loadId,sequence=++permissionSequence;
  if(!tripId)return;
  try {
    const data=await api(`/api/trips/${tripId}`);
    if(identity!==identityId || view!==loadId || sequence!==permissionSequence || state.trip?.id!==tripId || currentRoute().tripId!==tripId)return;
    if (revision===unreadRevision) applyUnread(data.trip.unreadCount,true);
    applyTripRole(data.trip.role);
    setReminders(data.reminders);
  } catch(error) {
    if(identity===identityId && view===loadId && sequence===permissionSequence && state.trip?.id===tripId) {
      if(state.historyEnabled && (error.status===403 || error.status===404))historyAccessLost();
      else if (!expired(error)) setReminders(null);
    }
  }
}
window.addEventListener('offline',renderReminders);
window.addEventListener('online',refreshAlerts);
window.addEventListener('focus',()=>{if(state.memberRolesEnabled && state.trip)void refreshTripPermissions();else void refreshAlerts();});

function currentInvitationDialog(context) {
  return context && invitationDialog===context && dialog.open && context.form.isConnected && context.identity===identityId && context.tripId===state.trip?.id && currentRoute().tripId===context.tripId;
}
function clearInvitationShare(form,invitationId) {
  const result=form?.querySelector('#invite-result');
  if(invitationId && result?.dataset.invitationId!==invitationId)return;
  clearTimeout(invitationExpiryTimer);
  if(result){result.replaceChildren();result.hidden=true;delete result.dataset.invitationId;}
}
function syncInvitationSubmit(context) {
  context.form.querySelector('button[type="submit"]').disabled=!context.listReady || context.form.dataset.busy==='true';
}
function invitationDescription(row) {
  return `<span class="invitation-reference">초대 번호 ${esc(row.id)}</span><span>${roleNames[row.role]} · <time datetime="${new Date(row.expiresAt).toISOString()}">${esc(new Date(row.expiresAt).toLocaleString('ko-KR'))}</time>까지</span>`;
}
function renderInvitations(context) {
  if(!currentInvitationDialog(context))return;
  const list=dialog.querySelector('.invitation-list');
  list.innerHTML=context.rows.length?`<ul>${context.rows.map(row=>`<li data-invitation-id="${esc(row.id)}"><div class="invitation-details">${invitationDescription(row)}</div>${button('revoke-invitation','초대 취소','secondary danger')}<div class="invitation-confirm" hidden></div></li>`).join('')}</ul>`:'<p class="hint">사용 가능한 초대가 없어요.</p>';
  for(const row of context.rows) {
    const item=list.querySelector(`[data-invitation-id="${row.id}"]`);
    const pending=pendingInvitationRevocations.get(row.id);
    if(pending?.dismissed)item.querySelector('[data-action="revoke-invitation"]').textContent='취소 결과 확인';
    else if(pending)showInvitationConfirmation(context,item,row,true);
  }
}
async function loadInvitations(context,message='') {
  if(!currentInvitationDialog(context))return;
  const sequence=++context.sequence;
  const section=dialog.querySelector('.pending-invitations'),status=section.querySelector('.invitation-status');
  context.listReady=false;
  syncInvitationSubmit(context);
  clearInvitationShare(context.form);
  section.setAttribute('aria-busy','true');
  section.querySelectorAll('button').forEach(button=>button.disabled=true);
  status.textContent='초대 목록을 불러오는 중이에요.';
  try {
    const data=await api(`/api/trips/${context.tripId}/invitations`);
    if(!currentInvitationDialog(context) || context.sequence!==sequence)return;
    context.rows=data.invitations;
    for(const [id,pending] of pendingInvitationRevocations)if(pending.tripId===context.tripId && !context.rows.some(row=>row.id===id))pendingInvitationRevocations.delete(id);
    renderInvitations(context);
    context.listReady=true;
    status.textContent=message || '최신 목록이에요. 사용·만료된 초대는 표시하지 않아요.';
  } catch(error) {
    if(!currentInvitationDialog(context) || context.sequence!==sequence)return;
    if(expired(error))return;
    context.rows=[];
    section.querySelector('.invitation-list').replaceChildren();
    status.textContent=error.message+' 새로고침으로 목록을 확인한 뒤 초대를 만들 수 있어요.';
  } finally {
    if(currentInvitationDialog(context) && context.sequence===sequence) {
      syncInvitationSubmit(context);
      section.setAttribute('aria-busy','false');
      section.querySelector('[data-action="refresh-invitations"]').disabled=false;
    }
  }
}
function showInvitationConfirmation(context,item,row,retrying=false) {
  clearInvitationShare(context.form,row.id);
  const confirmation=item.querySelector('.invitation-confirm');
  confirmation.hidden=false;
  confirmation.innerHTML=`<p>${retrying?'취소 결과를 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요.':'이 초대를 취소할까요? 이미 전달한 링크도 즉시 사용할 수 없게 돼요. 기존 참여자는 유지돼요.'}</p><div class="invitation-details">${invitationDescription(row)}</div><p class="form-error" role="alert"></p><div class="dialog-actions">${button('confirm-revoke-invitation',retrying?'같은 요청 재시도':'초대 취소 확정','secondary danger')}${button('dismiss-revoke-invitation','돌아가기','secondary')}</div>`;
  item.querySelector('[data-action="revoke-invitation"]').hidden=true;
  if(!retrying)confirmation.querySelector('button').focus();
}
async function revokeInvitation(context,item,row) {
  if(!currentInvitationDialog(context))return;
  const path=`/api/trips/${context.tripId}/invitations/${row.id}`;
  let pending=pendingInvitationRevocations.get(row.id);
  if(!pending){pending={tripId:context.tripId,version:row.version,key:crypto.randomUUID()};pendingInvitationRevocations.set(row.id,pending);}
  const section=dialog.querySelector('.pending-invitations');
  clearInvitationShare(context.form,row.id);
  setBusy(section,true);setBusy(context.form,true);
  try {
    await api(path,{method:'DELETE',body:{version:pending.version},key:pending.key});
    if(!currentInvitationDialog(context))return;
    pendingInvitationRevocations.delete(row.id);
    context.rows=context.rows.filter(value=>value.id!==row.id);
    renderInvitations(context);
    section.querySelector('.invitation-status').textContent='초대를 취소했어요. 전달한 링크도 사용할 수 없어요.';
    toast('초대를 취소했어요.');
  } catch(error) {
    if(!currentInvitationDialog(context))return;
    if(expired(error))return;
    if(error.code==='NETWORK' || error.status>=500) {
      showInvitationConfirmation(context,item,row,true);
      item.querySelector('.form-error').textContent=error.message;
      return;
    }
    pendingInvitationRevocations.delete(row.id);
    await loadInvitations(context,error.status===409?'초대가 변경되었거나 사용·만료되었어요. 최신 목록을 확인해 주세요.':error.message);
  } finally {
    if(currentInvitationDialog(context)) {
      setBusy(section,false);setBusy(context.form,false);
      syncInvitationSubmit(context);
      section.querySelector('[data-action="refresh-invitations"]').focus();
    }
  }
}

function syncRoleForm(form) {
  if(form.id==='template-form')return syncTemplateSubmit(form);
  if(!form.dataset.tripId || form.dataset.tripId!==state.trip?.id || !['trip-form','task-form','reservation-form','place-form','itinerary-form','file-delete-form'].includes(form.id))return;
  form.querySelectorAll('button[type="submit"]').forEach(control=>{
    if(!canWrite()) {control.dataset.roleBlocked='true';control.disabled=true;}
    else if(control.dataset.roleBlocked==='true') {delete control.dataset.roleBlocked;control.disabled=form.dataset.busy==='true';}
  });
}
function setBusy(form, busy) {
  form.dataset.busy = String(busy);
  form.setAttribute('aria-busy', String(busy));
  form.querySelectorAll('button,input,select').forEach(element => {
    if (busy) { element.dataset.wasDisabled = String(element.disabled); element.disabled = true; }
    else element.disabled = element.dataset.wasDisabled === 'true';
  });
  form.querySelector('button[type="submit"]')?.classList.toggle('saving', busy);
  syncRoleForm(form);
}

function formError(form, error) {
  form.querySelector('.form-error').textContent = error.message;
  expired(error);
  if (error.code === 'VERSION_CONFLICT') {
    form.dataset.conflict = 'true';
    const box = form.querySelector('.conflict-box');
    box.hidden = false;
    box.innerHTML = `<p>입력은 유지했어요. 최신 내용을 확인한 뒤 내 입력을 다시 저장할지 선택해 주세요.</p>${button('latest','최신 저장 내용 확인','secondary')}`;
  }
}

function tripBody(form) {
  return {name:form.elements.name.value, destination:form.elements.destination.value,
    startDate:form.elements.undecided.checked ? null : form.elements.startDate.value,
    endDate:form.elements.undecided.checked ? null : form.elements.endDate.value,
    ...(form.dataset.tripId ? {version:Number(form.dataset.version)} : {})};
}
function taskBody(form) {
  return {name:form.elements.name.value, status:form.elements.status.value, dueDate:form.elements.dueDate.value || null,
    assigneeId:form.elements.assigneeId.value || null, scope:form.elements.scope.value,
    ...(form.dataset.taskId ? {version:Number(form.dataset.version)} : {})};
}

async function saveDomainForm(form, operation) {
  if (form.dataset.conflict === 'true') { form.querySelector('.form-error').textContent = '최신 내용을 확인하고 다시 저장할 준비를 선택해 주세요.'; return; }
  const identity = identityId;
  const tripForm = form.id === 'trip-form';
  const tripId = form.dataset.tripId;
  const taskId = form.dataset.taskId;
  const deleting = operation === 'delete';
  const method = deleting ? 'DELETE' : (tripForm ? tripId : taskId) ? 'PUT' : 'POST';
  const path = tripForm ? '/api/trips' + (tripId ? '/' + tripId : '') : `/api/trips/${tripId}/tasks` + (taskId ? '/' + taskId : '');
  const body = deleting ? {version:Number(form.dataset.version)} : tripForm ? tripBody(form) : taskBody(form);
  const context = `${form.id}:${tripId || 'new'}:${taskId || 'new'}:${method}`;
  const key = intentKey(context, path, method, body);
  setBusy(form, true);
  form.querySelector('.form-error').textContent = '저장 중이에요…';
  try {
    const data = await api(path, {method, body, key});
    if (identity !== identityId || !form.isConnected) return;
    intents.delete(context);
    setBusy(form, false);
    closeDialog();
    toast(deleting ? '준비 항목을 삭제했어요.' : '저장했어요.');
    if (tripForm && !tripId) tripFilter='all';
    if (tripForm && !tripId) location.hash = `trip/${data.trip.id}/home`;
    else await loadView();
  } catch (error) {
    if (identity === identityId && form.isConnected) { setBusy(form, false); formError(form, error); }
  }
}

async function latest(form) {
  if(form.id==='itinerary-form')return latestPlan(form);
  const identity = identityId;
  const path = `/api/trips/${form.dataset.tripId}` + (form.id === 'place-form' ? '/places/'+form.dataset.placeId : form.id === 'task-form' ? '/tasks/' + form.dataset.taskId : form.dataset.reservationId ? '/reservations/'+form.dataset.reservationId+(form.dataset.fileId ? '/attachments/'+form.dataset.fileId : '') : '');
  setBusy(form, true);
  try {
    const data = await api(path);
    if (identity !== identityId || !form.isConnected) return;
    const item = data.place || data.task || data.trip || data.reservation || data.attachment;
    form.dataset.latestVersion = item.version;
    const box = form.querySelector('.conflict-box');
    const details=data.place ? `${esc(placeCategories[item.category])}<br>주소: ${esc(item.address || '미입력')}<br>Google Place ID: ${esc(item.googlePlaceId||'연결 없음')}` : data.reservation ? Object.entries(item).filter(([key]) => ['type','bookingStatus','paymentStatus','provider','confirmationNumber','startLocal','startZone','endLocal','endZone','cancelByLocal','cancelByZone','amount','currency'].includes(key)).map(([key,value]) => `${esc(({type:'종류',bookingStatus:'예약 상태',paymentStatus:'결제 상태',provider:'예약처',confirmationNumber:'예약번호',startLocal:'시작 현지 시각',startZone:'시작 타임존',endLocal:'종료 현지 시각',endZone:'종료 타임존',cancelByLocal:'취소 기한',cancelByZone:'취소 기준 시간대',amount:'금액',currency:'통화'})[key])}: ${esc(({type:reservationTypes,bookingStatus:bookingNames,paymentStatus:paymentNames})[key]?.[value] || value || '미입력')}`).join('<br>') : data.attachment ? `${esc(item.mime)} · ${fileSize(item.size)}` : data.task ? `${statusNames[item.status]} · ${item.dueDate || '기한 없음'} · ${item.scope === 'private' ? '나만 보기' : '공동'}<br>담당: ${esc(state.members.find(member => member.id === item.assigneeId)?.displayName || '지정 안 함')}` : `${esc(item.destination)}<br>${esc(dateRange(item))}`;
    box.innerHTML = `<h3>최신 저장 내용 · 버전 ${item.version}</h3><p>${esc(item.title || item.name)}<br>${details}</p><p>입력 칸은 바꾸지 않았어요. 최신 내용을 참고해 직접 수정한 뒤 저장하세요. 삭제를 원하면 최신 내용을 확인하고 삭제를 다시 선택하세요.</p>${button('adopt-version','이 버전 기준으로 내 입력 저장 준비','secondary')}`;
    form.querySelector('.form-error').textContent = '';
  } catch (error) { if (identity === identityId && form.isConnected) formError(form, error); }
  finally { if (form.isConnected) setBusy(form, false); }
}

async function submitAuth(form) {
  const registration = authMode === 'register';
  const body = {username:form.elements.username.value, password:form.elements.password.value,
    ...(registration ? {displayName:form.elements.displayName.value} : {})};
  setBusy(form, true);
  try {
    const session = await api('/api/session');
    state.csrf = session.csrf;
    const data = await api(registration ? '/api/register' : '/api/login', {method:'POST', body});
    await clearOfflineData();
    clearIdentity(false);
    state.user = data.user;
    state.csrf = data.csrf;
    state.placesEnabled=data.features?.places===true;
    state.itineraryEnabled=data.features?.itinerary===true;
    state.mapsEnabled=data.features?.maps===true&&!!globalThis.YeomoaMaps;
    state.invitationManagementEnabled=data.features?.invitationManagement===true;
    state.memberRolesEnabled=data.features?.memberRoles===true;
    state.adminTransferEnabled=data.features?.adminTransfer===true;
    state.memberExitEnabled=data.features?.memberExit===true;
    state.historyEnabled=data.features?.history===true;
    state.changeAlerts=state.historyEnabled && data.features?.changeAlerts===true;
    state.atlasEnabled=data.features?.atlas===true;
    state.accountEnabled=data.features?.accountManagement===true;
    state.tripManagement=data.features?.tripManagement===true;
    state.expensesEnabled=data.features?.expenses===true;
    restoreItineraryWrites();
    restorePlaceWrites();
    authMode = 'login';
    authNotice = '';
    await loadView(true);
  } catch (error) {
    if (form.isConnected) { setBusy(form, false); form.querySelector('.form-error').textContent = error.message; }
  }
}

async function submitInvite(form) {
  const identity = identityId;
  const accepting = form.id === 'accept-form';
  const management=!accepting && dialog.querySelector('.pending-invitations');
  if(management && (!currentInvitationDialog(invitationDialog) || !invitationDialog.listReady))return;
  const path = accepting ? '/api/invitations/accept' : `/api/trips/${form.dataset.tripId}/invitations`;
  const body = accepting ? {token:currentRoute().token} : {role:form.elements.role.value};
  const context = accepting ? 'accept:' + body.token : 'invite:' + form.dataset.tripId;
  const key = intentKey(context, path, 'POST', body);
  if(!accepting) {
    clearInvitationShare(form);
    form.querySelector('.form-error').textContent='';
  }
  if(management)setBusy(management,true);
  setBusy(form, true);
  try {
    const data = await api(path, {method:'POST', body, key});
    if (identity !== identityId || !form.isConnected || !accepting && (!dialog.open || currentRoute().tripId!==form.dataset.tripId)) return;
    intents.delete(context);
    if (accepting) {
      location.hash = `trip/${data.tripId}/home`;
      toast('여행에 참여했어요.');
    } else {
      const result = form.querySelector('#invite-result');
      result.hidden = false;
      result.innerHTML = `<label>초대 링크<input name="inviteLink" readonly value="${esc(location.origin + '/#invite/' + data.invitation.token)}"></label><p class="hint">${roleNames[data.invitation.role]} · ${esc(new Date(data.invitation.expiresAt).toLocaleString('ko-KR'))}까지 · 1회 사용</p>${button('copy-invite','링크 복사','secondary')}`;
      if(data.invitation.id) {
        result.dataset.invitationId=data.invitation.id;
        result.insertAdjacentHTML('afterbegin',`<p class="invitation-reference">초대 번호 ${esc(data.invitation.id)}</p>`);
        const current=invitationDialog;
        if(currentInvitationDialog(current)) {
          current.rows=[...current.rows.filter(row=>row.id!==data.invitation.id),{id:data.invitation.id,role:data.invitation.role,expiresAt:data.invitation.expiresAt,version:data.invitation.version}];
          renderInvitations(current);
          dialog.querySelector('.invitation-status').textContent='새 초대를 만들었어요. 초대 번호를 확인하고 링크를 직접 전달해 주세요.';
        }
      }
      invitationExpiryTimer=setTimeout(()=>clearInvitationShare(form),Math.max(0,data.invitation.expiresAt-Date.now()));
      form.querySelector('button[type="submit"]').textContent = '새 초대 링크 만들기';
      result.querySelector('input').focus();
    }
  } catch (error) {
    if (identity === identityId && form.isConnected) {
      if(!accepting && error.code==='INVITE_INACTIVE') {
        intents.delete(context);
        if(currentInvitationDialog(invitationDialog))await loadInvitations(invitationDialog);
      }
      formError(form, error);
    }
  }
  finally {
    if(form.isConnected)setBusy(form,false);
    if(management?.isConnected && currentInvitationDialog(invitationDialog)) {
      setBusy(management,false);
      syncInvitationSubmit(invitationDialog);
    }
  }
}

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 5000);
}

document.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  if (form.dataset.busy === 'true') return;
  if (form.id==='member-exit-form') return void saveMemberExit(form);
  if (form.id==='transfer-form') return void saveTransfer(memberDialog,form);
  if (form.dataset.account) return void saveAccount(form);
  if (form.dataset.tripManage) return void saveTripManagement(form);
  if (['trip-form','task-form'].includes(form.id)) void saveDomainForm(form, event.submitter?.value);
  if (form.id==='reservation-form') void saveReservation(form);
  if (form.id==='place-form') void savePlace(form,event.submitter?.value);
  if(form.id==='itinerary-form')void savePlan(form,event.submitter?.value);
  if (form.id==='file-delete-form') void confirmFileDelete(form);
  if (form.id === 'auth-form') void submitAuth(form);
  if (['invite-form','accept-form'].includes(form.id)) void submitInvite(form);
});
document.addEventListener('change', event => {
  if (['reminder-lead','deadline-days'].includes(event.target.id) && state.user) {
    const deadline = event.target.id==='deadline-days';
    const value = Number(event.target.value);
    if (deadline) deadlineDays=value;
    else reminderLead=value;
    renderReminders();
    try { localStorage.setItem(deadline ? deadlineKey() : reminderKey(),String(value)); }
    catch { toast('설정을 저장할 수 없어 이번 탭에만 적용했어요.'); }
    return;
  }
  if(event.target.matches('[data-route-mode]')) {
    routeMode=event.target.value;
    const old=event.target.closest('.day-route');
    old.outerHTML=YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,selectedDay,routeMode),selectedDay,routeMode);
    content.querySelector('.day-route').open=true;content.querySelector('[data-route-mode]')?.focus();
    return;
  }
  if(['itinerary-day','itinerary-known-day'].includes(event.target.id)) {
    if(/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)&&!event.target.value.startsWith('0000')){selectedDay=event.target.value;renderSchedule();content.querySelector('#itinerary-day')?.focus();}
    return;
  }
  if (event.target.id==='file-picker') { selectFiles(Array.from(event.target.files)); event.target.value=''; return; }
  if (event.target.name !== 'undecided') return;
  const fields = event.target.form.querySelector('.date-fields');
  fields.hidden = event.target.checked;
  fields.querySelectorAll('input').forEach(input => { input.disabled = event.target.checked; input.required = !event.target.checked; });
});
document.addEventListener('input',event=>{if(event.target.id==='place-search'){placeSearch=event.target.value;renderPlaceResults();}});
document.addEventListener('click', async event => {
  if (event.target.closest('.reminder-link')?.hash === location.hash && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    await loadView(true);
    return;
  }
  if(event.target.closest('.skip')){event.preventDefault();content.focus({preventScroll:true});return;}
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) {if(event.target.closest('[data-first-day]'))selectedDay=state.trip?.startDate||localToday();return;}
  const action = target.dataset.action;
  const form = target.closest('form');
  if (state.user && state.accountEnabled) {
    if (action==='profile-edit') accountForm('profile');
    if (action==='password-edit') accountForm('password');
    if (action==='withdraw-preview') void withdrawalPreview();
    if (action==='refresh-account') location.reload();
  }
  if (state.user && state.tripManagement) {
    if (action==='trip-filter') {
      tripFilter=target.dataset.filter;
      renderTrips();
      content.querySelector('.trip-filters [aria-pressed=true]').focus({preventScroll:true});
    }
    if (action==='trip-manage' || action==='trip-option') tripManager(state.trips.find(t=>t.id===target.dataset.id),target.dataset.kind);
    if (action==='refresh-trips') { closeDialog(); void loadView(true); }
  }
  if(action==='leave-trip' || action==='remove-member')openMemberExit(target);
  if(action==='cancel-exit')cancelMemberExit();
  if(action==='open-transfer')openTransfer(memberDialog);
  if(action==='back-transfer')backFromTransfer(memberDialog);
  if(action==='open-history')openHistory();
  if(action==='alerts')openHistory(true);
  if(action==='mark-read')void markChangesRead(historyDialog);
  if(action==='back-people')backToPeople();
  if(['refresh-history','older-history','retry-history'].includes(action))void loadHistory(historyDialog,action==='older-history'||action==='retry-history'&&historyDialog?.failedOlder,true);
  if(action==='refresh-member-roles')void loadMemberRoles(memberDialog);
  if(['choose-member-role','save-member-role','cancel-member-role'].includes(action)) {
    const context=memberDialog,item=target.closest('[data-member-id]');
    if(!currentMemberDialog(context) || !context.ready || context.busy || !item)return;
    const row=context.rows.find(value=>value.id===item.dataset.memberId);
    if(!row)return;
    if(action==='choose-member-role')showMemberConfirmation(context,row,pendingMemberRoles.get(`${context.tripId}:${row.id}`));
    if(action==='save-member-role')void saveMemberRole(context,row);
    if(action==='cancel-member-role') {
      item.querySelector('.member-role-confirm').hidden=true;
      item.querySelector('.member-role-edit').hidden=false;
      item.querySelector('[data-action="choose-member-role"]').focus();
    }
  }
  if(action==='refresh-invitations')void loadInvitations(invitationDialog);
  if(['revoke-invitation','confirm-revoke-invitation','dismiss-revoke-invitation'].includes(action)) {
    const context=invitationDialog,item=target.closest('[data-invitation-id]');
    if(!currentInvitationDialog(context) || !item)return;
    const row=context.rows.find(row=>row.id===item.dataset.invitationId);
    if(!row)return;
    const pending=pendingInvitationRevocations.get(row.id);
    if(action==='revoke-invitation') {
      showInvitationConfirmation(context,item,row,!!pending);
      if(pending)item.querySelector('.invitation-confirm button').focus();
    }
    if(action==='confirm-revoke-invitation')void revokeInvitation(context,item,row);
    if(action==='dismiss-revoke-invitation') {
      item.querySelector('.invitation-confirm').hidden=true;
      const back=item.querySelector('[data-action="revoke-invitation"]');
      if(pending){pending.dismissed=true;back.textContent='취소 결과 확인';}
      back.hidden=false;back.focus();
    }
    return;
  }
  if (action === 'close') closeDialog();
  if (action === 'retry') void loadView(true);
  if (action === 'auth-switch') { authMode = authMode === 'login' ? 'register' : 'login'; authNotice = ''; renderAuth(); content.querySelector('input')?.focus(); }
  if (action === 'create-trip') showTripForm();
  if (action === 'edit-trip' && canWrite()) showTripForm(true);
  if (action === 'task-templates') showTaskTemplates();
  if (action === 'add-task' && canWrite()) showTaskForm();
  if (action === 'edit-task' && canWrite()) showTaskForm(target.dataset.id);
  if (action === 'toggle-task' && canWrite()) {
    const task = state.tasks.find(task => task.id === target.dataset.id);
    if (task) showTaskForm(task.id, task.status === 'done' ? 'todo' : 'done');
  }
  if (action === 'account' && state.user) accountMenu();
  if (action === 'people' && state.trip) {
    const identity=identityId,view=loadId,trip=state.trip.id;
    const returnFocus=dialog.open?opener:target;
    target.disabled=true;
    try {
      const data=await api(`/api/trips/${trip}/members`);
      if(identity===identityId && view===loadId && state.trip?.id===trip) {
        const me=data.members.find(row=>row.id===state.user.id);
        if(me)applyTripRole(me.role);
        state.members=data.members;
        state.resources.members={status:'ready'};
        showPeople(data.selfVersion);
        opener=returnFocus;
      }
    }
    catch(error){
      if(identity!==identityId || view!==loadId || expired(error))return;
      if(error.status===404 || error.status===403)historyAccessLost();
      else toast(error.message);
    }
    finally{if(target.isConnected)target.disabled=false;}
  }
  if(action==='retry-resource' && Object.hasOwn(resourcePaths,target.dataset.resource)) {
    const view=loadId,identity=identityId;
    await loadResource(target.dataset.resource);
    if(view===loadId&&identity===identityId)content.focus({preventScroll:true});
  }
  if (action==='add-reservation' && canWrite()) showReservationForm();
  if (action==='edit-reservation' && canWrite()) showReservationForm(true);
  if(action==='unlink-google'){const form=target.closest('form');form.elements.googlePlaceId.value='';form.querySelector('[data-google-link]').textContent='저장하면 Google 연결을 해제해요. 이름·주소는 유지돼요.';target.hidden=true;}
  if (action==='add-place' && canWrite())showPlaceForm();
  if (action==='edit-place' && canWrite())showPlaceForm(target.dataset.id);
  if (action==='resume-place')showPlaceForm(target.dataset.id==='new'?undefined:target.dataset.id);
  if(action==='plan-place'&&canWrite()&&state.itineraryEnabled) {
    const trip=state.trip.id,identity=identityId;target.disabled=true;
    try {
      const data=await api(itineraryPath(trip));if(identity!==identityId||state.trip?.id!==trip)return;
      state.itinerary=data;chooseInitialDay();showPlanForm(null,target.dataset.id);
    } catch(error){if(!expired(error))toast(error.message);}
    finally{if(target.isConnected)target.disabled=false;}
  }
  if(action==='inspect-plan') {
    const row=state.itinerary?.entries.find(row=>row.id===target.dataset.id);
    if(row){selectedDay=row.day;renderSchedule();document.getElementById('plan-'+row.id)?.focus();}
  }
  if(action==='add-plan'&&canWrite())showPlanForm();
  if(action==='edit-plan'&&canWrite())showPlanForm(target.dataset.id);
  if(action==='resume-plan')showPendingPlan(pendingItineraryWrites.get(state.trip.id));
  if(['plan-up','plan-down'].includes(action)&&canWrite())showPlanOrder(target.dataset.id,action==='plan-up'?-1:1);
  if(action==='delete-plan'){form.querySelector('.delete-confirm').hidden=false;form.querySelector('[name="operation"]').focus();}
  if(action==='refresh-schedule')void loadView();
  if(['previous-day','next-day','select-day'].includes(action)) {
    selectedDay=action==='select-day'?target.dataset.day:shiftDay(selectedDay,action==='previous-day'?-1:1);
    renderSchedule();content.querySelector(action==='select-day'?`[data-action="select-day"][data-day="${selectedDay}"]`:`[data-action="${action}"]`)?.focus();
  }
  if(action==='adopt-plan-version') {
    form.dataset.version=form.dataset.latestVersion;form.dataset.conflict='false';
    if(form.dataset.latestIds)form.dataset.ids=form.dataset.latestIds;
    if(form.querySelector('.delete-confirm'))form.querySelector('.delete-confirm').hidden=true;
    form.querySelector('.conflict-box').innerHTML='<p>최신 버전을 기준으로 준비했어요. 입력과 날짜를 확인하고 저장 또는 삭제를 직접 선택해 주세요.</p>';
    form.querySelector('input,button[type="submit"]')?.focus();
  }
  if (action==='place-filter'){placeFilter=target.dataset.value;renderPlaces();content.querySelector(`[data-action="place-filter"][data-value="${placeFilter}"]`)?.focus();}
  if (action==='clear-places'){placeFilter='all';placeSearch='';renderPlaces();content.querySelector('#place-search')?.focus();}
  if (action==='preview-file') void previewFile(target.dataset.id);
  if (action==='delete-file' && canWrite()) deleteFile(target.dataset.id);
  if (action==='cancel-upload') {
    const entry=queue().find(row => row.key===target.dataset.key);
    if (entry) {
      if (activeUpload?.entry===entry) stopUpload();
      else { entry.status='cancelled'; entry.message='대기 중 취소 · 전송하지 않았어요.'; rememberQueue(); }
      renderQueue();
    }
  }
  if (action==='retry-upload' && canWrite()) {
    const entry=queue().find(row => row.key===target.dataset.key);
    if (entry?.file) { entry.status='queued'; entry.message='같은 키로 다시 확인하는 중'; renderQueue(); void runQueue(); }
    else document.querySelector('#file-picker')?.click();
  }
  if (action === 'filter') { filter = target.dataset.value; renderTrip(); content.querySelector(`[data-value="${filter}"]`)?.focus(); }
  if (action === 'owners') { showOwners = !showOwners; renderTrip(); content.querySelector('[data-action="owners"]')?.focus(); }
  if (action === 'delete-task') { form.querySelector('.delete-confirm').hidden = false; form.querySelector('[name="operation"]').focus(); }
  if (action === 'delete-place') {form.querySelector('.delete-confirm').hidden=false;form.querySelector('[name="operation"]').focus();}
  if (action === 'cancel-delete') form.querySelector('.delete-confirm').hidden = true;
  if (action === 'latest') void latest(form);
  if (action === 'adopt-version') {
    form.dataset.version = form.dataset.latestVersion;
    form.dataset.conflict = 'false';
    if(form.id==='place-form')form.querySelector('.delete-confirm').hidden=true;
    form.querySelector('.conflict-box').innerHTML = '<p>최신 버전을 기준으로 준비했어요. 입력을 확인하고 저장 또는 삭제를 직접 선택해 주세요.</p>';
    form.querySelector('input')?.focus();
  }
  if (action === 'copy-invite') {
    const input = form.elements.inviteLink;
    const identity=identityId,trip=state.trip?.id;
    input.select();
    try { await navigator.clipboard.writeText(input.value); if(identity===identityId && input.isConnected && dialog.open && state.trip?.id===trip)toast('초대 링크를 복사했어요.'); }
    catch { if(identity===identityId && input.isConnected && dialog.open && state.trip?.id===trip){toast('링크를 선택했어요. 복사 단축키로 복사해 주세요.');input.focus();} }
  }
  if (action === 'logout') {
    target.disabled = true;
    try {
      await clearOfflineData();
      await api('/api/logout', {method:'POST', body:{}});
      clearIdentity(false);
      authNotice = '로그아웃했어요.';
      if (dialog.open) dialog.close();
      location.hash = 'trips';
      await loadView(true);
    } catch (error) { expired(error); toast(error.message); }
    finally { target.disabled = false; }
  }
});
window.addEventListener('hashchange', () => { if (dialog.open) dialog.close(); void loadView(true); });
async function start() {
  try {
    const data = await api('/api/session');
    state.user = data.user;
    if(!data.user)await clearOfflineData();
    state.csrf = data.csrf;
    state.placesEnabled=data.features?.places===true;
    state.itineraryEnabled=data.features?.itinerary===true;
    state.mapsEnabled=data.features?.maps===true&&!!globalThis.YeomoaMaps;
    state.invitationManagementEnabled=data.features?.invitationManagement===true;
    state.memberRolesEnabled=data.features?.memberRoles===true;
    state.adminTransferEnabled=data.features?.adminTransfer===true;
    state.memberExitEnabled=data.features?.memberExit===true;
    state.historyEnabled=data.features?.history===true;
    state.changeAlerts=state.historyEnabled && data.features?.changeAlerts===true;
    state.atlasEnabled=data.features?.atlas===true;
    state.accountEnabled=data.features?.accountManagement===true;
    state.tripManagement=data.features?.tripManagement===true;
    state.expensesEnabled=data.features?.expenses===true;
    restoreItineraryWrites();
    restorePlaceWrites();
    await loadView();
  } catch (error) {
    content.innerHTML = empty('연결하지 못했어요.', error.message, button('reconnect','다시 연결','secondary'));
    content.querySelector('button').addEventListener('click', start, {once:true});
  }
}
void start();

document.addEventListener('change',event=>{if(event.target.id==='maps-day'&&event.target.validity.valid&&event.target.value){selectedDay=event.target.value;renderPlaces();}});

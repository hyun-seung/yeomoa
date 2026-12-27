const { icon, esc, localToday, shiftDay, prettyDate } = globalThis.YeomoaPresentation;
const roleNames = {admin:'관리자', editor:'편집자', viewer:'열람자'};
const bookingNames = {pending:'예약 대기',confirmed:'예약 확정',cancelled:'예약 취소'};

const placeCategories = {food:'식당',cafe:'카페',stay:'숙소',sight:'볼거리',shopping:'쇼핑',other:'기타'};
const content = document.querySelector('#content');
const dialog = document.querySelector('#dialog');
const state = {user:null, csrf:'', trips:[], trip:null, tasks:[], members:[], places:[], placesEnabled:false, completion:{done:0,total:0,percent:0}, resources:{}};
let loadId = 0;
let identityId = 0;
let filter = 'all';
let showOwners = false;
let authMode = 'login';
let authNotice = '';

let toastTimer;
const intents = new Map();

const placeWrites = globalThis.createYeomoaPendingWrites(state, 'places');
const pendingPlaceWrites = placeWrites.entries;
let disposeMap;

let permissionSequence=0;

function closeMap() {disposeMap?.();disposeMap=null;}

function isCalendarDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && shiftDay(value,0)===value;
}

function currentRoute() {
  const hash = location.hash.slice(1);
  const invite = /^invite\/([A-Za-z0-9_-]{43})$/.exec(hash);
  if (invite) return {screen:'invite', token:invite[1]};
  const place = /^trip\/([a-zA-Z0-9-]+)\/map\/([a-zA-Z0-9-]+)(?:\/(\d{4}-\d{2}-\d{2}))?$/.exec(hash);
  if (place) return {tripId:place[1], screen:'map', placeId:place[2], day:isCalendarDay(place[3]) ? place[3] : undefined};
  const trip = /^trip\/([a-zA-Z0-9-]+)\/(home|prep|bookings|map|schedule)(?:\/([a-zA-Z0-9-]+))?$/.exec(hash);
  return trip ? {tripId:trip[1], screen:trip[2],taskId:trip[2]==='prep'?trip[3]:undefined,reservationId:trip[2]==='bookings' ? trip[3] : undefined,entryId:trip[2]==='schedule'?trip[3]:undefined} : {screen:'trips'};
}
const tripHref = screen => `#trip/${state.trip.id}/${screen}`;
const dateRange = trip => trip.startDate ? `${trip.startDate.replaceAll('-','.')} — ${trip.endDate.replaceAll('-','.')}` : '날짜 미정';
const canWrite = () => state.trip && state.trip.role !== 'viewer';
const button = (action, label, style='primary') => `<button type="button" class="${style}" data-action="${action}">${label}</button>`;
const heading = (kicker, title, description, action='') => `<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`;
const empty = (title, description, action='') => `<div class="empty"><span class="empty-symbol">${icon('plane')}</span><h2>${esc(title)}</h2><p>${esc(description)}</p>${action}</div>`;

// Only a trip-level collection denial establishes loss of access to the whole trip.
const tripCollections = ['tasks','members','places','reservations','itinerary','expenses'];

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
        tripCollections.some(resource =>
          path === `/api/trips/${state.trip.id}/${resource}`)) {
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
  homeUI.reset();
  if(purge)void clearOfflineData();
  historyUI.discard();
  closeMap();
  attachments.reset();
  if (dialog.open) dialog.close();
  document.querySelector('#dialog-content').replaceChildren();
  placeWrites.clear();
  itineraryUI.reset();

  resetTripSearch();
  identityId++;
  loadId++;
  Object.assign(state, {user:null, trip:null, trips:[], tasks:[], members:[],places:[],placesEnabled:false,itineraryEnabled:false,itinerary:null,mapsEnabled:false,reservations:[],reservation:null,attachments:[],resources:{},completion:{done:0,total:0,percent:0}});
  intents.clear();
  invitations.reset();
  members.reset();
  permissionSequence++;

  state.memberRolesEnabled=false;
  state.adminTransferEnabled=false;
  state.memberExitEnabled=false;

  state.historyEnabled=false;
  state.changeAlerts=false;
  state.tripExportEnabled=false;
  reminders.reset();
  state.invitationManagementEnabled=false;
  placeList.reset(); state.placeVotesEnabled=false;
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

// A shared trip and role cannot establish which account owns a private checklist.
const sessionEvents=typeof BroadcastChannel==='function'?new BroadcastChannel('yeomoa-session'):null;
function privateTemplateOpen() {
  return dialog.open && dialog.querySelector('.my-templates,#personal-template-form,#template-form .personal-hint');
}
function templateSessionChanged() {
  clearIdentity(false);
  state.csrf='';
  authMode='login';
  authNotice='로그인 상태가 바뀌어 개인 화면을 닫았어요. 새로고침해 현재 계정을 확인해 주세요.';
  content.removeAttribute('aria-busy');
  renderShell();
  renderAuth();
}
if(sessionEvents) sessionEvents.onmessage=()=>{
  if(privateTemplateOpen()) templateSessionChanged();
};
async function verifyTemplateSession(owner) {
  const identity=identityId;
  // Even a correctly attributed response may have been delayed across a tab switch.
  const session=await api('/api/session');
  if (identity!==identityId) return false;
  if (!owner || owner!==state.user?.id || owner!==session.user?.id || session.csrf!==state.csrf) {
    templateSessionChanged();
    return false;
  }
  return true;
}
async function recheckPrivateTemplate() {
  const panel=privateTemplateOpen();
  if (!panel) return true;
  try {
    return await verifyTemplateSession(state.user?.id);
  } catch(error) {
    if (panel.isConnected && dialog.open && !expired(error)) {
      dialog.close();
      toast('계정을 확인하지 못해 개인 화면을 닫았어요. 연결 후 다시 열어 주세요.');
    }
    return false;
  }
}

function renderShell() {
  const trip=state.trip, screen=currentRoute().screen;
  if (state.changeAlerts && state.user) alertTimer??=setInterval(refreshAlerts,60000);
  else if (alertTimer) {clearInterval(alertTimer);alertTimer=null;}
  document.title=`Yeomoa · ${trip ? ({home:'여행 요약',prep:'준비',bookings:'예약',map:'장소',schedule:'일정'}[screen] || trip.name) : '내 여행'}`;
  document.body.classList.toggle('trip-list-view', !trip);
  travel.navigation(screen);
  document.querySelector('#trip-ticket').innerHTML=trip ? homeUI.ticket() : '';
  const profile=document.querySelector('[data-action="account"]');
  profile.hidden=!state.user;
  profile.setAttribute('aria-label', `${state.user?.displayName || ''} · 내 계정`);
  profile.innerHTML=state.user ? `<span class="avatar">${esc(Array.from(state.user.displayName)[0])}</span>${icon('down')}` : '';
  let offlineLink=document.querySelector('#save-offline-trip');
  if(!offlineLink){offlineLink=document.createElement('a');offlineLink.id='save-offline-trip';offlineLink.className='secondary';profile.before(offlineLink);}
  offlineLink.hidden=!trip;
  offlineLink.href=trip?'/offline.html#save/'+trip.id:'/offline.html';
  offlineLink.setAttribute('aria-label','기기에 저장');
  offlineLink.innerHTML=icon('download')+'<span>기기에 저장</span>';
  renderAlerts();
  if (!trip) setReminders(null);
}

const reminders = globalThis.createYeomoaReminders({state, tripHref, toast});
const {setReminders, renderReminders, reminderSettings, deadlineSettings} = reminders;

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

function tripTools(schedule = false) {
  const atlas = atlasLink(state.trip);
  const expenses = !schedule && state.expensesEnabled ? `<a class="expense-link" href="expenses.html#trip/${encodeURIComponent(state.trip.id)}">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1 0-4m16 7h-5v5h5"/></svg>
    여행 경비와 정산 ${icon('arrow')}</a>` : '';
  const preview = state.tripExportEnabled ? `<a class="export-link" href="export.html${tripHref(schedule ? 'schedule' : 'home')}">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H5v18h14V8l-5-5Zm0 0v6h5M9 13h6M9 17h4"/></svg>
    일정·예약 PDF ${icon('arrow')}</a>` : '';
  if (!expenses && !preview) return atlas;
  return `<div class="trip-tools">${atlas}${expenses}${preview}</div>`;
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
      sessionEvents?.postMessage('changed');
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

const tripLabels = {all:'내 목록',active:'예정·진행',past:'지난 여행',archive:'보관함'};
let tripFilter = 'all';
let tripQuery = '';

function resetTripSearch() {
  tripFilter = 'all';
  tripQuery = '';
}

function tripControls() {
  const tabs = state.tripManagement ? `<div class="trip-filters" role="group" aria-label="여행 분류">
    ${Object.entries(tripLabels).map(([key,label])=>`<button type="button" data-action="trip-filter" data-filter="${key}">${label} <span></span></button>`).join('')}</div>` : '';
  return `<div class="trip-controls">
    <div class="trip-search">${icon('search')}
      <input id="trip-query" type="search" autocomplete="off" maxlength="120" aria-label="여행 이름 또는 여행지 검색"
        placeholder="여행 이름 또는 여행지 검색" aria-controls="trip-results" value="${esc(tripQuery)}">
      <button type="button" aria-label="검색어 지우기" hidden>${icon('x')}</button>
    </div>${tabs}
  </div><div class="trip-count" role="status"></div><div id="trip-results" aria-live="off"></div>`;
}

function emptyTripList(groups) {
  if (tripQuery.trim()) {
    const other = groups.all.length ? 'all' : groups.archive.length ? 'archive' : null;
    if (other && state.tripManagement) {
      const label = tripLabels[other];
      return empty('이 분류에는 검색 결과가 없어요.', `${label}에 일치하는 여행이 ${groups[other].length}개 있어요.`,
        `<button type="button" class="secondary" data-action="trip-filter" data-filter="${other}">${label} 보기</button>`);
    }
    return empty('검색 결과가 없어요.', '여행 이름이나 여행지를 다른 단어로 검색해 보세요.');
  }
  return tripFilter==='archive' ? empty('보관한 여행이 없어요.','여행 카드의 관리에서 내 목록만 정리할 수 있어요.') :
    empty('여기에 표시할 여행이 없어요.', '다른 분류를 선택하거나 새 여행을 만들어 보세요.');
}

function updateTripResults() {
  const groups = globalThis.YeomoaPresentation.groupTrips(state.trips,tripQuery,localToday());
  for (const tab of content.querySelectorAll('.trip-filters button')) {
    const key = tab.dataset.filter;
    tab.setAttribute('aria-pressed',String(key===tripFilter));
    tab.querySelector('span').textContent = groups[key].length;
  }
  const trips = groups[tripFilter];
  content.querySelector('.trip-search button').hidden = !tripQuery;
  content.querySelector('.trip-count').textContent = tripQuery.trim() ? `${tripLabels[tripFilter]} 검색 결과 ${trips.length}개` : '';
  content.querySelector('#trip-results').innerHTML = trips.length ? `<div class="trip-grid">${trips.map(trip => `<article class="trip-item">
    <a class="trip-card" href="#trip/${esc(trip.id)}/home"><div class="trip-cover"><span>${esc(trip.destination)}</span><strong>GO.</strong><span class="cover-orbit" aria-hidden="true">${icon('plane')}</span></div>
    <div class="trip-info"><h3>${esc(trip.name)}</h3><p>${esc(dateRange(trip))}</p>${state.changeAlerts?`<span class="trip-badge" data-trip-unread="${esc(trip.id)}" ${trip.unreadCount?'':'hidden'}>${tripBadge(trip.unreadCount)}</span>`:''}<span class="trip-card-link">여행 열기 ${icon('arrow')}</span></div></a>
    ${state.tripManagement?`<button type="button" class="trip-manage" data-action="trip-manage" data-id="${esc(trip.id)}" aria-label="${esc(trip.name)} 관리">관리</button>`:''}</article>`).join('')}</div>` : emptyTripList(groups);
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
      resetTripSearch();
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
    ${state.trips.length ? tripControls() : empty('아직 여행이 없어요.', '첫 여행의 이름과 목적지를 정해 보세요.')}
    <p class="hint">같은 서버에 접속한 동행자와 여행 정보를 함께 확인해요.</p>`;
  if (!state.trips.length) return resetTripSearch();
  const input = content.querySelector('#trip-query');
  // Leave the input in place during Korean IME composition and tab changes.
  input.addEventListener('input', () => {
    tripQuery = input.value;
    updateTripResults();
  });
  content.querySelector('.trip-search button').addEventListener('click', () => {
    input.value = tripQuery = '';
    input.focus();
    updateTripResults();
  });
  updateTripResults();
}

const isTokyo=()=>/(^|[ ·,\/])(?:도쿄|Tokyo|東京)(?=$|[ ·,\/])/i.test(state.trip.destination);
function resourceMessage(name,label) {
  const resource=state.resources[name];
  if(!resource || resource.status==='ready')return '';
  return resource.status==='loading' ? `<p class="resource-status" role="status">${label} 불러오는 중이에요.</p>` : `<div class="resource-status resource-error" role="status"><p>${label} 불러오기에 실패했어요. ${esc(resource.message)}</p><button type="button" class="text-link" data-action="retry-resource" data-resource="${name}">${label} 다시 불러오기 ${icon('arrow')}</button></div>`;
}

function placeArt(place) {
  // These are decorative illustrations, never provider photos or evidence of a visit.
  const known={'센소지':0,'메구로강 벚꽃길':2,'도쿄 타워':3,'시부야 스크램블':4,'도쿄역':6,'가마쿠라 해변':7};
  const i=place.category==='cafe'?1:isTokyo()?known[place.name]:undefined;
  return i===undefined?`<span class="art generic-art" aria-hidden="true">${icon(place.category)}</span>`:`<span class="art" aria-hidden="true"><span class="photo" style="background-position:${i%4*100/3}% ${i<4?0:100}%"></span></span>`;
}
function renderTrip() {
  document.querySelector('#trip-ticket').innerHTML=homeUI.ticket();
  const prep=currentRoute().screen==='prep';
  const tasks=prep?state.tasks.filter(t=>filter==='all'||t.status===filter):state.tasks.slice(0,5);
  const ready=state.resources.tasks?.status==='ready';
  const readOnly=!canWrite()?'<p class="notice">열람 권한으로 보고 있어요. 여행과 공동 정보는 변경할 수 없어요.</p>':'';
  const taskList=resourceMessage('tasks','준비')+(ready?(tasks.length?`<ul class="tasks">${tasks.map(t=>taskRow(t,showOwners)).join('')}</ul>`:empty(state.tasks.length?'이 상태의 항목은 없어요.':'준비할 일을 추가해 보세요.','담당자를 정하지 않아도 추가할 수 있어요.')):'');
  const templates=ready && canWrite() && state.resources.tasks.templates?.length ? button('task-templates',icon('prep')+'템플릿','secondary') : '';
  if(prep) {
    content.innerHTML=heading('', '출발 전 할 일','필요한 것만 적고, 끝낸 일은 체크하세요.',canWrite()?`<div class="prep-actions">${templates}${button('add-task',icon('plus')+'할 일 추가')}</div>`:'')+readOnly+deadlineSettings()+`<section class="panel focus">${ready?progressBlock():''}<div class="prep-toolbar"><div class="filter-row" aria-label="준비 상태 필터">${[['all','전체'],...Object.entries(statusNames)].map(([value,label])=>`<button class="chip" type="button" data-action="filter" data-value="${value}" aria-pressed="${filter===value}">${label}</button>`).join('')}</div><button class="secondary" type="button" data-action="owners" aria-pressed="${showOwners}">${icon('people')}담당 ${showOwners?'숨기기':'보기'}</button></div>${resourceMessage('members','동행')}${taskList}<p class="hint">내가 볼 수 있는 항목 기준 · ‘해당 없음’은 준비율에서 제외해요. 나만 보기 항목은 작성자만 볼 수 있어요.</p></section>`;
    return;
  }
  content.innerHTML=readOnly+homeUI.summary({taskList,templates,progress:ready?progressBlock():''});
}

// Pass live getters: a request may finish after navigation or an account change.
const getIdentity = () => identityId;
const getView = () => loadId;
const clearIntent = key => intents.delete(key);
const {
  showDialog, closeDialog, formEnd, setBusy, syncRoleForm, formError, getOpener, rememberOpener,
} = globalThis.createYeomoaDialogs({
  state, dialog, content, button, canWrite, expired,
  syncTemplateSubmit: form => syncTemplateSubmit(form),
  discardHistory: () => historyUI.discard(),
  onClose() {
    invitations.close();
    members.close();
  },
});
const historyUI = globalThis.createYeomoaHistory({
  state, dialog, button, getIdentity, getView, currentRoute, rememberOpener,
  api, applyUnread, expired, historyAccessLost, toast,
});
const invitations = globalThis.createYeomoaInvitations({
  state, content, dialog, roleNames, currentRoute, getIdentity, api, intentKey, clearIntent,
  button, heading, setBusy, formError, expired, toast,
});
const members = globalThis.createYeomoaMembers({
  state, dialog, roleNames, currentRoute, getIdentity, getView, getOpener, rememberOpener,
  api, button, showDialog, setBusy, expired, toast, invitations, applyTripRole,
  refreshTripPermissions, historyAccessLost, clearOfflineData, loadView,
  onLeave() {
    discardTripView();
    resetTripSearch();
  },
});
const attachments = globalThis.createYeomoaAttachments({
  state, dialog, currentRoute, getIdentity, getView, api, intentKey, handlePermissionDenial,
  canWrite, expired, toast, showDialog, closeDialog, setBusy, formError, formEnd, button,
});
const reservations = globalThis.createYeomoaReservations({
  state, content, getIdentity, currentRoute, canWrite, api, intentKey, clearIntent,
  bookingNames, reminders, tripHref, heading, button, empty, attachments,
  showDialog, closeDialog, formEnd, setBusy, formError, toast, loadView,
});
const featureActions = {
  ...members.actions, ...invitations.actions, ...historyUI.actions, ...attachments.actions,
};

const travel = globalThis.createYeomoaTravel({
  state, tripHref, canWrite, button, showDialog, resourceMessage, placeArt,
});
const homeUI = globalThis.createYeomoaHome({
  travel,
  state, content, dialog, currentRoute, reload:loadView, canWrite, tripHref, tripTools, resourceMessage,
  isTokyo, placeArt, placeCategories, bookingNames, bookingRow: reservations.bookingRow, empty, button,
});

const placeList = globalThis.createYeomoaPlaces({
  state, api, canWrite, expired, toast, button, empty, placeArt, placeCategories,
  day: () => itineraryUI.day, reload: () => loadView(), refreshMap: refreshPlaceMap,
});

function mountPlaceMap(panel) {
  disposeMap = YeomoaMaps.mount(panel,{
    places:state.places, day:itineraryUI.day, entries:state.itinerary?.entries || [], canWrite:canWrite(),
    config:async () => {
      try { return await api('/api/maps-config'); }
      catch (error) { expired(error); throw error; }
    },
    onLink:showPlaceForm,
  });
}

function refreshPlaceMap() {
  const panel = content.querySelector('#google-map-panel');
  if (!panel) return;
  const route = content.querySelector('.day-route');
  if (route && state.itinerary) {
    const {day,mode} = itineraryUI;
    const open = route.open;
    const updated = YeomoaMaps.dayRoute(state.itinerary.entries,state.places,day,mode);
    route.outerHTML = YeomoaMaps.routeHtml(updated,day,mode);
    content.querySelector('.day-route').open = open;
  }
  const wasOpen = !panel.querySelector('[data-map="workspace"]').hidden;
  closeMap();
  mountPlaceMap(panel);
  if (wasOpen) panel.querySelector('[data-map="status"]').textContent =
    '저장 장소가 바뀌어 지도를 닫았어요. 최신 장소를 지도에서 보려면 다시 열어 주세요.';
}

function renderPlaces(requestedDay) {
  closeMap();
  if(state.itinerary)itineraryUI.chooseInitialDay(requestedDay);
  const pending=[...pendingPlaceWrites].filter(([context])=>context.startsWith(`place:${state.trip.id}:`));
  content.innerHTML=heading('YOUR PLACES','가고 싶은 곳부터 모아요.','날짜가 미정이어도 함께 모아두세요.',canWrite()?button('add-place',icon('plus')+'장소 추가'):'')+
    atlasLink(state.trip)+
    (!canWrite()?'<p class="notice">열람 권한이에요. 장소를 볼 수 있으며 추가·수정·삭제는 할 수 없어요.</p>':'')+
    (pending.length?`<div class="notice"><p>결과를 확인하지 못한 요청이 있어요. 같은 요청으로 다시 확인해 주세요.</p>${pending.map(([context,request])=>`<button type="button" class="secondary" data-action="resume-place" data-id="${esc(context.split(':').at(-1))}">${esc(request.draft.name)} · 결과 확인</button>`).join('')}</div>`:'')+
    (state.mapsEnabled&&state.itinerary?`<section class="maps-day"><label>길찾기할 날짜<input id="maps-day" type="date" min="0001-01-01" max="9999-12-31" required value="${itineraryUI.day}"></label><a class="text-link" href="${tripHref('schedule')}">같은 날짜의 일정으로 ${icon('arrow')}</a></section>${YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,itineraryUI.day,itineraryUI.mode),itineraryUI.day,itineraryUI.mode)}`:'')+
    (state.mapsEnabled?'<section id="google-map-panel" class="panel google-map-panel" aria-label="선택형 Google 지도"></section>':'')+
    '<section class="panel places-panel"></section>';
  placeList.mount(content.querySelector('.places-panel'));
  if (state.mapsEnabled) mountPlaceMap(content.querySelector('#google-map-panel'));
}

const placeContext=(trip,id)=>`place:${trip}:${id||'new'}`;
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
  pendingPlaceWrites.set(context,pending);placeWrites.persist();
  setBusy(form,true);
  try {
    await api(pending.path,pending);
    if(identity!==identityId)return;
    pendingPlaceWrites.delete(context);placeWrites.persist();intents.delete(context);
    if(!form.isConnected)return;
    setBusy(form,false);closeDialog();
    toast(pending.method==='DELETE'?'장소를 삭제했어요.':'장소를 저장했어요.');await loadView();
  } catch(error) {
    if(identity!==identityId)return;
    if(error.code==='NETWORK'||error.status>=500||error.code==='REQUEST_TIMEOUT') {
      if(form.isConnected){setBusy(form,false);lockPendingPlace(form);}
    } else {
      pendingPlaceWrites.delete(context);placeWrites.persist();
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

async function loadResource(name,view=loadId,identity=identityId) {
  const tripId=state.trip?.id;
  if(!tripId || (name!=='visits' && !tripCollections.includes(name)))return;
  if(state.resources[name]?.status!=='loading') {
    state.resources[name]={status:'loading'};
    if(['home','prep'].includes(currentRoute().screen))renderTrip();
  }
  try {
    const data=await api(name==='visits' ? '/api/atlas' : `/api/trips/${tripId}/${name}`);
    if(view!==loadId||identity!==identityId||state.trip?.id!==tripId)return;
    if(name==='expenses' || name==='visits') {
      state.resources[name]=travel.overview(name,data);
    } else if(name==='itinerary') {
      state.resources.itinerary={status:'ready',events:homeUI.events(data)};
    } else {
      state[name]=data[name];
      state.resources[name]={status:'ready'};
    }
    if(name==='tasks')state.completion=data.completion;
    if(name==='tasks') {
      state.resources.tasks.templates=data.templates;
      state.resources.tasks.personalTemplatesEnabled=data.personalTemplatesEnabled===true;
    }
  } catch(error) {
    if(view!==loadId||identity!==identityId||state.trip?.id!==tripId)return;
    if(error.code==='AUTH_EXPIRED'){expired(error);return;}
    if(!['itinerary','expenses','visits'].includes(name))state[name]=[];
    state.resources[name]={status:'error',message:error.message};
  }
  if(view===loadId&&identity===identityId&&state.trip?.id===tripId&&['home','prep'].includes(currentRoute().screen))renderTrip();
}
async function loadView(focus=false) {
  homeUI.reset();
  historyUI.discard();
  closeMap();
  attachments.stopUpload();

  const id=++loadId, identity=identityId, route=currentRoute();
  Object.assign(state,{trip:null,tasks:[],members:[],reservations:[],reservation:null,attachments:[],places:[],itinerary:null,resources:{},completion:{done:0,total:0,percent:0}});
  placeList.reset(route.tripId);
  renderShell();content.removeAttribute('aria-busy');
  if(!state.user){renderAuth();return;}
  content.innerHTML='<div class="empty" role="status">여행 정보를 불러오는 중이에요.</div>';
  content.setAttribute('aria-busy','true');
  const current=()=>id===loadId&&identity===identityId;
  try {
    if(route.screen==='invite')invitations.renderInvite();
    else if(!route.tripId){const data=await api('/api/trips');if(!current())return;state.trips=data.trips;renderTrips();}
    else {
      const path=`/api/trips/${route.tripId}`;
      const data=await api(path);if(!current())return;
      state.trip=data.trip;setReminders(data.reminders);renderShell();
      if(['home','prep'].includes(route.screen)) {
        if (route.taskId) filter='all';
        const names=route.screen==='home'?homeUI.begin():['tasks','members'];
        names.forEach(name=>state.resources[name]={status:'loading'});renderTrip();
        await Promise.all(names.map(name=>loadResource(name,id,identity)));
        if (route.screen==='home' && current()) homeUI.tick();
        if (route.taskId && route.taskId!=='new' && current()) requestAnimationFrame(()=>{
          if (current()) document.getElementById('task-'+route.taskId)?.focus();
        });
      } else if(route.screen==='schedule'&&state.itineraryEnabled) {
        const [plans,places]=await Promise.all([api(path+'/itinerary'),state.placesEnabled?api(path+'/places'):Promise.resolve({places:[]})]);
        if(!current())return;state.itinerary=plans;state.places=places.places;itineraryUI.chooseInitialDay();
        const requested=plans.entries.find(row=>row.id===route.entryId);
        if (route.entryId==='new' && YeomoaPresentation.activeTripDay(state.trip,localToday())) itineraryUI.day=localToday();
        else if(requested)itineraryUI.day=requested.day;
        else if (isCalendarDay(route.entryId)) itineraryUI.day=route.entryId;
        itineraryUI.renderSchedule();if(requested)requestAnimationFrame(()=>{if(current())document.getElementById('plan-'+requested.id)?.focus();});
      } else if(route.screen==='schedule')content.innerHTML=empty('이 서버는 일정 저장을 지원하지 않아요.','일정 기능을 지원하는 Spring 버전에서 사용할 수 있어요.');
      else if(route.screen==='bookings') {
        await reservations.load(path, route, current);

      } else if(route.screen==='map'&&state.placesEnabled) {
        const data=await api(path+'/places');if(!current())return;state.places=data.places;
        if(state.itineraryEnabled&&state.mapsEnabled){
          const plans=await api(path+'/itinerary');
          if(!current())return;
          state.itinerary=plans;
        }
        const place=state.places.find(p=>p.id===route.placeId);
        if(place)placeList.reveal(place);
        renderPlaces(place && route.day);
        if(place)requestAnimationFrame(()=>{if(current())document.getElementById('place-'+place.id)?.focus();});
      } else content.innerHTML=empty('이 서버는 장소 저장을 지원하지 않아요.','장소 기능은 Spring 버전에서 사용할 수 있어요.');
    }
    if(current()){renderShell();if(focus){content.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}}
    if (current() && (route.entryId==='new' || route.taskId==='new')) {
      history.replaceState(null,'',tripHref(route.screen));
      if (canWrite() && route.entryId && state.itinerary) await itineraryUI.act('add-plan');
      if (canWrite() && route.taskId && state.resources.members?.status==='ready') showTaskForm();
    }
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

function showTripForm(editing = false) {
  const trip = editing ? state.trip : null;
  showDialog(editing ? '여행 정보 수정' : '다음 여행을 시작해요.', `<p>이름과 목적지만 정하면 돼요. 날짜는 나중에 넣어도 괜찮아요.</p><form id="trip-form" data-trip-id="${trip?.id || ''}" data-version="${trip?.version || ''}"><div class="form-fields"><label>여행 이름<input name="name" required maxlength="60" value="${esc(trip?.name)}" autocomplete="off"></label><label>국가·도시<input name="destination" required maxlength="60" value="${esc(trip?.destination)}" autocomplete="off"></label><label class="check-label"><input type="checkbox" name="undecided" ${!trip?.startDate ? 'checked' : ''}>날짜는 아직 미정이에요</label><div class="date-fields" ${!trip?.startDate ? 'hidden' : ''}><label>시작일<input type="date" name="startDate" value="${trip?.startDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label><label>종료일<input type="date" name="endDate" value="${trip?.endDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label></div></div>${formEnd(editing ? '수정 저장' : '여행 만들기')}</form>`);
}

const {
  statusNames, progressBlock, taskRow, showTaskForm, taskBody, showTaskTemplates, syncTemplateSubmit,
} = globalThis.createYeomoaPreparation({
  state, dialog, canWrite, roleNames, button, formEnd, showDialog, toast, saveTemplate, api, setBusy, expired, intentKey,
  clearPersonalIntent:()=>intents.delete('personal-template'), verifyTemplateSession,
});

const itineraryUI = globalThis.createYeomoaItinerary({
  state, content, api, getIdentity: () => identityId, bookingNames, canWrite, closeMap, tripHref, tripTools,
  heading, button, empty, reminderSettings, showDialog, closeDialog, formEnd, formError,
  setBusy, expired, toast, loadView,
});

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
    if (body.personalId && (error.status===404 || error.code==='TEMPLATE_CHANGED')) {
      form.dataset.stale='true';
      errorBox.textContent='템플릿이 바뀌었거나 더 이상 사용할 수 없어요. 내 템플릿 목록에서 다시 선택해 주세요.';
    } else if (error.code==='DEPARTURE_CHANGED') {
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

function historyAccessLost() {
  void clearOfflineData();
  discardTripView();
}
function discardTripView() {
  const trip=state.trip?.id;
  historyUI.discard();
  attachments.reset(trip);
  closeMap();
  placeList.reset();
  if(dialog.open)dialog.close();
  document.querySelector('#dialog-content').replaceChildren();
  members.reset();
  invitations.reset();
  loadId++;permissionSequence++;
  Object.assign(state,{trip:null,trips:state.trips.filter(row=>row.id!==trip),tasks:[],members:[],reservations:[],reservation:null,attachments:[],places:[],itinerary:null,resources:{},completion:{done:0,total:0,percent:0}});
  intents.clear();
  for(const key of pendingPlaceWrites.keys())if(key.startsWith(`place:${trip}:`))pendingPlaceWrites.delete(key);
  placeWrites.persist();
  itineraryUI.discard(trip);

  renderShell();content.removeAttribute('aria-busy');
  content.innerHTML=empty('이 여행을 열 수 없어요.','현재 동행 권한을 확인할 수 없어요.','<a class="secondary" href="#trips">내 여행으로</a>');
  content.focus({preventScroll:true});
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
  if (role === 'viewer') attachments.pauseWrites();
  state.members=state.members.map(member=>{
    const current={...member,...(member.id===state.user?.id?{role}:{})};
    if(role!=='admin')delete current.version;
    return current;
  });
  renderShell();
  const route=currentRoute();
  if(['home','prep'].includes(route.screen))renderTrip();
  else if (route.screen === 'bookings') reservations.render();

  else if(route.screen==='map' && state.placesEnabled)renderPlaces();
  else if(route.screen==='schedule' && state.itinerary)itineraryUI.renderSchedule();
  if(dialog.open) {
    if (members.active || invitations.active || historyUI.active || dialog.querySelector('.quick-menu')) {historyUI.discard();dialog.close();toast('현재 권한을 새로 확인했어요.');}
    else {
      dialog.querySelectorAll('form').forEach(syncRoleForm);
      const error=dialog.querySelector('.form-error');
      if(error)error.textContent=canWrite()?'편집 권한을 확인했어요. 입력을 확인하고 저장해 주세요.':'열람 권한으로 변경되었어요. 입력은 유지했지만 저장할 수 없어요.';
    }
  }
}

async function refreshTripPermissions() {
  // A newer history count supersedes this count, never the trip access decision.
  const revision=historyUI.revision;
  const tripId=state.trip?.id,identity=identityId,view=loadId,sequence=++permissionSequence;
  if(!tripId)return;
  try {
    const data=await api(`/api/trips/${tripId}`);
    if(identity!==identityId || view!==loadId || sequence!==permissionSequence || state.trip?.id!==tripId || currentRoute().tripId!==tripId)return;
    if (revision===historyUI.revision) applyUnread(data.trip.unreadCount,true);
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
window.addEventListener('focus',async ()=>{
  if (!await recheckPrivateTemplate()) return;
  if(state.memberRolesEnabled && state.trip)void refreshTripPermissions();
  else void refreshAlerts();
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){homeUI.tick();void recheckPrivateTemplate();}});
window.addEventListener('pageshow',event=>{if(event.persisted)void recheckPrivateTemplate();});

function tripBody(form) {
  return {name:form.elements.name.value, destination:form.elements.destination.value,
    startDate:form.elements.undecided.checked ? null : form.elements.startDate.value,
    endDate:form.elements.undecided.checked ? null : form.elements.endDate.value,
    ...(form.dataset.tripId ? {version:Number(form.dataset.version)} : {})};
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
    if (tripForm && !tripId) resetTripSearch();
    if (tripForm && !tripId) location.hash = `trip/${data.trip.id}/home`;
    else await loadView();
  } catch (error) {
    if (identity === identityId && form.isConnected) { setBusy(form, false); formError(form, error); }
  }
}

function conflictPath(form) {
  const {tripId, placeId, taskId, reservationId, fileId} = form.dataset;
  const trip = `/api/trips/${tripId}`;
  if (form.id === 'place-form') return `${trip}/places/${placeId}`;
  if (form.id === 'task-form') return `${trip}/tasks/${taskId}`;
  if (!reservationId) return trip;
  const booking = `${trip}/reservations/${reservationId}`;
  return fileId ? `${booking}/attachments/${fileId}` : booking;
}

function conflictDetails(data, item) {
  if (data.place) return `${esc(placeCategories[item.category])}<br>주소: ${esc(item.address || '미입력')}<br>Google Place ID: ${esc(item.googlePlaceId || '연결 없음')}`;
  if (data.reservation) return reservations.conflictDetails(item);
  if (data.attachment) return `${esc(item.mime)} · ${attachments.fileSize(item.size)}`;
  if (data.task) {
    const assignee = state.members.find(member => member.id === item.assigneeId);
    const scope = item.scope === 'private' ? '나만 보기' : '공동';
    return `${statusNames[item.status]} · ${item.dueDate || '기한 없음'} · ${scope}<br>담당: ${esc(assignee?.displayName || '지정 안 함')}`;
  }
  return `${esc(item.destination)}<br>${esc(dateRange(item))}`;
}

async function latest(form) {
  if (form.id === 'itinerary-form') return itineraryUI.latestPlan(form);
  const identity = identityId;
  const path = conflictPath(form);
  setBusy(form, true);
  try {
    const data = await api(path);
    if (identity !== identityId || !form.isConnected) return;
    const item = data.place || data.task || data.trip || data.reservation || data.attachment;
    form.dataset.latestVersion = item.version;
    const box = form.querySelector('.conflict-box');
    const details = conflictDetails(data, item);
    box.innerHTML = `<h3>최신 저장 내용 · 버전 ${item.version}</h3><p>${esc(item.title || item.name)}<br>${details}</p><p>입력 칸은 바꾸지 않았어요. 최신 내용을 참고해 직접 수정한 뒤 저장하세요. 삭제를 원하면 최신 내용을 확인하고 삭제를 다시 선택하세요.</p>${button('adopt-version','이 버전 기준으로 내 입력 저장 준비','secondary')}`;
    form.querySelector('.form-error').textContent = '';
  } catch (error) { if (identity === identityId && form.isConnected) formError(form, error); }
  finally { if (form.isConnected) setBusy(form, false); }
}

function applySession(data) {
  state.user = data.user;
  state.csrf = data.csrf;
  state.placesEnabled=data.features?.places===true;
  state.placeVotesEnabled=data.features?.placeVotes===true;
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
  state.tripExportEnabled=data.features?.tripExport===true;
  itineraryUI.restore();
  placeWrites.restore();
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
    sessionEvents?.postMessage('changed');
    await clearOfflineData();
    clearIdentity(false);
    applySession(data);
    authMode = 'login';
    authNotice = '';
    await loadView(true);
  } catch (error) {
    if (form.isConnected) { setBusy(form, false); form.querySelector('.form-error').textContent = error.message; }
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
  if (form.id==='member-exit-form') return void members.saveMemberExit(form);
  if (form.id==='transfer-form') return void members.saveTransfer(form);

  if (form.dataset.account) return void saveAccount(form);
  if (form.dataset.tripManage) return void saveTripManagement(form);
  if (['trip-form','task-form'].includes(form.id)) void saveDomainForm(form, event.submitter?.value);
  if (form.id==='reservation-form') void reservations.saveReservation(form);
  if (form.id==='place-form') void savePlace(form,event.submitter?.value);
  if(form.id==='itinerary-form')void itineraryUI.savePlan(form,event.submitter?.value);
  if (form.id==='file-delete-form') void attachments.confirmFileDelete(form);
  if (form.id === 'auth-form') void submitAuth(form);
  if (['invite-form','accept-form'].includes(form.id)) void invitations.submitInvite(form);
});
document.addEventListener('change', event => {
  if (reminders.change(event.target)) return;
  if (itineraryUI.change(event.target)) return;
  if (event.target.id==='file-picker') { attachments.selectFiles(Array.from(event.target.files)); event.target.value=''; return; }
  if (event.target.name !== 'undecided') return;
  const fields = event.target.form.querySelector('.date-fields');
  fields.hidden = event.target.checked;
  fields.querySelectorAll('input').forEach(input => { input.disabled = event.target.checked; input.required = !event.target.checked; });
});
document.addEventListener('click', async event => {
  if (event.target.closest('.travel-menu a')?.hash===location.hash) closeDialog();
  if (event.target.closest('.reminder-link')?.hash === location.hash && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    await loadView(true);
    return;
  }
  if(event.target.closest('.skip')){event.preventDefault();content.focus({preventScroll:true});return;}
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) {if(event.target.closest('[data-first-day]'))itineraryUI.day=state.trip?.startDate||localToday();return;}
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
      updateTripResults();
      content.querySelector('.trip-filters [aria-pressed=true]').focus({preventScroll:true});
    }
    if (action==='trip-manage' || action==='trip-option') tripManager(state.trips.find(t=>t.id===target.dataset.id),target.dataset.kind);
    if (action==='refresh-trips') { closeDialog(); void loadView(true); }
  }
  if (Object.hasOwn(featureActions, action)) return featureActions[action](target, form);


  if (action === 'close') closeDialog();
  if (action === 'retry') void loadView(true);
  if (action === 'auth-switch') { authMode = authMode === 'login' ? 'register' : 'login'; authNotice = ''; renderAuth(); content.querySelector('input')?.focus(); }
  if (action === 'quick-add' && canWrite()) travel.quick();
  if (action === 'more' && state.trip) travel.more();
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

  if(action==='retry-resource') {
    const view=loadId,identity=identityId;
    await loadResource(target.dataset.resource);
    if(view===loadId&&identity===identityId)content.focus({preventScroll:true});
  }
  if (action==='add-reservation' && canWrite()) reservations.showReservationForm();
  if (action==='edit-reservation' && canWrite()) reservations.showReservationForm(true);
  if(action==='unlink-google'){const form=target.closest('form');form.elements.googlePlaceId.value='';form.querySelector('[data-google-link]').textContent='저장하면 Google 연결을 해제해요. 이름·주소는 유지돼요.';target.hidden=true;}
  if (action==='add-place' && canWrite())showPlaceForm();
  if (action==='edit-place' && canWrite())showPlaceForm(target.dataset.id);
  if (action==='resume-place')showPlaceForm(target.dataset.id==='new'?undefined:target.dataset.id);
  if (itineraryUI.handles(action)) return itineraryUI.act(action, target, form);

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

  if (action === 'logout') {
    target.disabled = true;
    try {
      await clearOfflineData();
      await api('/api/logout', {method:'POST', body:{}});
      sessionEvents?.postMessage('changed');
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
    if(!data.user)await clearOfflineData();
    applySession(data);
    await loadView();
  } catch (error) {
    content.innerHTML = empty('연결하지 못했어요.', error.message, button('reconnect','다시 연결','secondary'));
    content.querySelector('button').addEventListener('click', start, {once:true});
  }
}
void start();

document.addEventListener('change',event=>{if(event.target.id==='maps-day'&&event.target.validity.valid&&event.target.value){itineraryUI.day=event.target.value;renderPlaces();}});

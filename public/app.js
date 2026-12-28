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

let toastTimer;
const intents = new Map();

const placeWrites = globalThis.createYeomoaPendingWrites(state, 'places');
const pendingPlaceWrites = placeWrites.entries;
let disposeMap;

let permissionSequence=0;

const {api, applySession, clearOfflineData, tripCollections} = globalThis.createYeomoaSession({
  state, getIdentity: () => identityId, getView: () => loadId, currentRoute,
  historyAccessLost: () => historyAccessLost(),
  handlePermissionDenial: (path, code) => handlePermissionDenial(path, code),
  toast,
  restore() {
    itineraryUI.restore();
    placeWrites.restore();
  },
});

function closeMap() {disposeMap?.();disposeMap=null;}

function isCalendarDay(value) { return YeomoaNavigation.isCalendarDay(value); }
function currentRoute() { return YeomoaNavigation.currentRoute(); }
const tripHref = screen => `#trip/${state.trip.id}/${screen}`;
const dateRange = trip => trip.startDate ? `${trip.startDate.replaceAll('-','.')} — ${trip.endDate.replaceAll('-','.')}` : '날짜 미정';
const canWrite = () => state.trip && state.trip.role !== 'viewer';
const button = (action, label, style='primary') => `<button type="button" class="${style}" data-action="${action}">${label}</button>`;
const heading = (kicker, title, description, action='') => `<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`;
const empty = (title, description, action='') => `<div class="empty"><span class="empty-symbol">${icon('plane')}</span><h2>${esc(title)}</h2><p>${esc(description)}</p>${action}</div>`;


function intentKey(context, path, method, body) {
  const signature = JSON.stringify([state.user?.id, path, method, body]);
  if (intents.get(context)?.signature !== signature) intents.set(context, {signature, key:crypto.randomUUID()});
  return intents.get(context).key;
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
  auth.notice = '세션이 만료되었어요. 다시 로그인해 주세요.';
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
  auth.mode='login';
  auth.notice='로그인 상태가 바뀌어 개인 화면을 닫았어요. 새로고침해 현재 계정을 확인해 주세요.';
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

function renderAuth() { auth.render(); }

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

function resetTripSearch() { tripListUI.reset(); }
function renderTrips() { tripListUI.render(); }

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
function loadView(focus=false) { return navigation.loadView(focus); }

async function loadTripScreen(path, route, current, id, identity) {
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


function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 5000);
}

const navigation = YeomoaNavigation.create({
  state, content, dialog, nextView: () => ++loadId, getView: () => loadId, getIdentity: () => identityId,
  beforeLoad() { homeUI.reset(); historyUI.discard(); closeMap(); attachments.stopUpload(); },
  resetPlaces: trip => placeList.reset(trip),
  renderShell: () => renderShell(), renderAuth: () => renderAuth(), renderTrips: () => renderTrips(),
  renderInvite: () => invitations.renderInvite(), api, setReminders,
  loadTripScreen, tripHref, refreshTripPermissions, expired, empty, button,
  async openNew(route) {
    if (canWrite() && route.entryId && state.itinerary) await itineraryUI.act('add-plan');
    if (canWrite() && route.taskId && state.resources.members?.status==='ready') showTaskForm();
  },
});
const auth = globalThis.createYeomoaAuth({
  state, content, dialog, heading, button, esc, api, setBusy,
  notify: () => sessionEvents?.postMessage('changed'),
  clearOfflineData, clearIdentity, applySession, loadView, expired, toast,
});

const accountUI = globalThis.createYeomoaAccount({
  state, dialog, getIdentity, esc, icon, button, showDialog, formEnd, api, intentKey,
  clearIntent, setBusy, toast, loadView, notify: () => sessionEvents?.postMessage('changed'),
  clearIdentity, auth, renderShell: () => renderShell(), renderAuth: () => renderAuth(),
  clearOfflineData, expired,
});

const tripListUI = globalThis.createYeomoaTripList({
  state, content, dialog, getIdentity, esc, icon, localToday, dateRange, tripBadge,
  button, empty, atlasLink, showDialog, formEnd, api, intentKey, clearIntent,
  setBusy, toast, loadView, expired,
});

document.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  if (form.dataset.busy === 'true') return;
  if (form.id==='member-exit-form') return void members.saveMemberExit(form);
  if (form.id==='transfer-form') return void members.saveTransfer(form);

  if (form.dataset.account) return void accountUI.save(form);
  if (form.dataset.tripManage) return void tripListUI.save(form);
  if (['trip-form','task-form'].includes(form.id)) void saveDomainForm(form, event.submitter?.value);
  if (form.id==='reservation-form') void reservations.saveReservation(form);
  if (form.id==='place-form') void savePlace(form,event.submitter?.value);
  if(form.id==='itinerary-form')void itineraryUI.savePlan(form,event.submitter?.value);
  if (form.id==='file-delete-form') void attachments.confirmFileDelete(form);
  if (form.id === 'auth-form') void auth.submit(form);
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
    if (action==='profile-edit') accountUI.form('profile');
    if (action==='password-edit') accountUI.form('password');
    if (action==='withdraw-preview') void accountUI.preview();
    if (action==='refresh-account') location.reload();
  }
  if (state.user && state.tripManagement) {
    if (action==='trip-filter') {
      tripListUI.selectFilter(target.dataset.filter);
    }
    if (action==='trip-manage' || action==='trip-option') tripListUI.manage(state.trips.find(t=>t.id===target.dataset.id),target.dataset.kind);
    if (action==='refresh-trips') { closeDialog(); void loadView(true); }
  }
  if (Object.hasOwn(featureActions, action)) return featureActions[action](target, form);


  if (action === 'close') closeDialog();
  if (action === 'retry') void loadView(true);
  if (action === 'auth-switch') auth.switchMode();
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
  if (action === 'account' && state.user) accountUI.menu();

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

  if (action === 'logout') await auth.logout(target);
});
window.addEventListener('hashchange', () => navigation.hashChanged());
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

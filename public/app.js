const { icon, esc, localToday, shiftDay, prettyDate } = globalThis.YeomoaPresentation;
const roleNames = {admin:'관리자', editor:'편집자', viewer:'열람자'};
const bookingNames = {pending:'예약 대기',confirmed:'예약 확정',cancelled:'예약 취소'};

const placeCategories = {food:'식당',cafe:'카페',stay:'숙소',sight:'볼거리',shopping:'쇼핑',other:'기타'};
const content = document.querySelector('#content');
const dialog = document.querySelector('#dialog');
const state = {user:null, csrf:'', trips:[], trip:null, tasks:[], members:[], places:[], placesEnabled:false, completion:{done:0,total:0,percent:0}, resources:{}};
let loadId = 0;
let identityId = 0;

const intents = new Map();

const placeWrites = globalThis.createYeomoaPendingWrites(state, 'places');

const {api, applySession, clearOfflineData, clearTripData, tripCollections} = globalThis.createYeomoaSession({
  state, getIdentity: () => identityId, getView: () => loadId, currentRoute,
  historyAccessLost: () => historyAccessLost(),
  handlePermissionDenial: (path, code) => handlePermissionDenial(path, code),
  toast,
  restore() {
    itineraryUI.restore();
    placeWrites.restore();
  },
});

function closeMap() { placeView.close(); }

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
function privateTemplateOpen() {
  return dialog.open && dialog.querySelector('.my-templates,#personal-template-form,#template-form .personal-hint');
}
function sessionChanged() {
  clearIdentity(false);
  state.csrf='';
  auth.mode='login';
  auth.notice='로그인 상태가 바뀌어 개인 화면을 닫았어요. 새로고침해 현재 계정을 확인해 주세요.';
  content.removeAttribute('aria-busy');
  renderShell();
  renderAuth();
}
async function verifyTemplateSession(owner) {
  const identity=identityId;
  // Even a correctly attributed response may have been delayed across a tab switch.
  const session=await api('/api/session');
  if (identity!==identityId) return false;
  if (!owner || owner!==state.user?.id || owner!==session.user?.id || session.csrf!==state.csrf) {
    sessionChanged();
    return false;
  }
  return true;
}
function renderShell() { shellUI.render(); }

const reminders = globalThis.createYeomoaReminders({state, tripHref, toast});
const {setReminders, renderReminders, reminderSettings, deadlineSettings} = reminders;

function applyUnread(count, announce=false) { shellUI.applyUnread(count, announce); }
function tripBadge(count) { return shellUI.tripBadge(count); }

function refreshAlerts() { return permissions.refreshAlerts(); }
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
function resourceMessage(name, label) { return tripView.resourceMessage(name, label); }

function placeArt(place) {
  // These are decorative illustrations, never provider photos or evidence of a visit.
  const known={'센소지':0,'메구로강 벚꽃길':2,'도쿄 타워':3,'시부야 스크램블':4,'도쿄역':6,'가마쿠라 해변':7};
  const i=place.category==='cafe'?1:isTokyo()?known[place.name]:undefined;
  return i===undefined?`<span class="art generic-art" aria-hidden="true">${icon(place.category)}</span>`:`<span class="art" aria-hidden="true"><span class="photo" style="background-position:${i%4*100/3}% ${i<4?0:100}%"></span></span>`;
}
function renderTrip() { tripView.render(); }

// Pass live getters: a request may finish after navigation or an account change.
const getIdentity = () => identityId;
const getView = () => loadId;
const clearIntent = key => intents.delete(key);
const {
  actions: dialogActions, showDialog, closeDialog, formEnd, setBusy, syncRoleForm, formError, getOpener, rememberOpener,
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

function refreshPlaceMap() { placeView.refresh(); }
function renderPlaces(day) { placeView.render(day); }
function showPlaceForm(id, googleId) { placeView.showForm(id, googleId); }
function savePlace(form, operation) { return placeView.save(form, operation); }

function loadResource(name, view=loadId, identity=identityId) {
  return tripScreens.loadResource(name, view, identity);
}
function loadView(focus=false) { return navigation.loadView(focus); }
function loadTripScreen(path, route, current, id, identity) {
  return tripScreens.loadTripScreen(path, route, current, id, identity);
}

function showTripForm(editing = false) {
  const trip = editing ? state.trip : null;
  showDialog(editing ? '여행 정보 수정' : '다음 여행을 시작해요.', `<p>이름과 목적지만 정하면 돼요. 날짜는 나중에 넣어도 괜찮아요.</p><form id="trip-form" data-trip-id="${trip?.id || ''}" data-version="${trip?.version || ''}"><div class="form-fields"><label>여행 이름<input name="name" required maxlength="60" value="${esc(trip?.name)}" autocomplete="off"></label><label>국가·도시<input name="destination" required maxlength="60" value="${esc(trip?.destination)}" autocomplete="off"></label><label class="check-label"><input type="checkbox" name="undecided" ${!trip?.startDate ? 'checked' : ''}>날짜는 아직 미정이에요</label><div class="date-fields" ${!trip?.startDate ? 'hidden' : ''}><label>시작일<input type="date" name="startDate" value="${trip?.startDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label><label>종료일<input type="date" name="endDate" value="${trip?.endDate || ''}" ${!trip?.startDate ? 'disabled' : 'required'}></label></div></div>${formEnd(editing ? '수정 저장' : '여행 만들기')}</form>`);
}

const preparation = globalThis.createYeomoaPreparation({
  state, dialog, canWrite, roleNames, button, formEnd, showDialog, toast, saveTemplate, api, setBusy, expired, intentKey,
  clearPersonalIntent:()=>intents.delete('personal-template'), verifyTemplateSession,
});

const {statusNames, showTaskForm, taskBody, showTaskTemplates, syncTemplateSubmit} = preparation;

const tripView = globalThis.createYeomoaTripView({
  state, content, currentRoute, canWrite, heading, empty, button, deadlineSettings,
  homeUI, preparation, icon, esc,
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
    tripView.resetFilter();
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
  discardTrip();
  renderShell();content.removeAttribute('aria-busy');
  content.innerHTML=empty('이 여행을 열 수 없어요.','현재 동행 권한을 확인할 수 없어요.','<a class="secondary" href="#trips">내 여행으로</a>');
  content.focus({preventScroll:true});
}

function handlePermissionDenial(path, code) { permissions.handlePermissionDenial(path, code); }
function applyTripRole(role) { permissions.applyTripRole(role); }
function refreshTripPermissions() { return permissions.refreshTripPermissions(); }

window.addEventListener('offline',renderReminders);
const notifySessionChange = globalThis.watchYeomoaSession({
  snapshot: () => ({id:state.user?.id, csrf:state.csrf}),
  changed: sessionChanged,
  expired: () => expired({code:'AUTH_EXPIRED'}),
  verified() {
    homeUI.tick();
    if (state.memberRolesEnabled && state.trip) void refreshTripPermissions();
    else void refreshAlerts();
  },
  unavailable() {
    if (privateTemplateOpen()) {
      dialog.close();
      toast('계정을 확인하지 못해 개인 화면을 닫았어요. 연결 후 다시 열어 주세요.');
    }
  },
});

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
  } catch (error) {
    if (identity !== identityId || !form.isConnected) return;
    if (form.id === 'trip-form' && [403, 404].includes(error.status) &&
        form.dataset.tripId === state.trip?.id && currentRoute().tripId === state.trip?.id) {
      return historyAccessLost();
    }
    formError(form, error);
  }
  finally { if (form.isConnected) setBusy(form, false); }
}


function toast(message) { shellUI.toast(message); }

const placeView = globalThis.createYeomoaPlaceView({
  state, content, placeWrites, getIdentity, getMaps: () => globalThis.YeomoaMaps,
  canWrite, api, expired, toast, button, heading, esc, atlasLink, tripHref, placeCategories,
  showDialog, closeDialog, formEnd, setBusy, formError, intentKey, clearIntent,
  loadView, itineraryUI, placeList, icon,
});

const shellUI = globalThis.createYeomoaAppShell({
  state, dialog, icon, esc, currentRoute, travel, homeUI, setReminders, refreshAlerts,
});

const permissions = globalThis.createYeomoaPermissions({
  state, content, dialog, currentRoute, getIdentity, getView, api, expired, tripBadge,
  historyUI, applyUnread, setReminders, attachments, canWrite,
  renderShell: () => renderShell(), renderTrip: () => renderTrip(),
  reservations, renderPlaces: () => renderPlaces(), itineraryUI, members, invitations,
  syncRoleForm, toast, historyAccessLost, clearOfflineData,
});

const tripScreens = globalThis.createYeomoaTripScreens({
  state, content, tripCollections, getView, getIdentity, currentRoute, api,
  travel, homeUI, itineraryUI, reservations, placeList,
  renderTrip: () => renderTrip(), renderPlaces: day => renderPlaces(day),
  expired, resetTaskFilter: () => tripView.resetFilter(),
  localToday, isCalendarDay, activeTripDay: YeomoaPresentation.activeTripDay, empty,
});

const advanceView = () => ++loadId;
const {clearIdentity, discardTrip} = globalThis.createYeomoaSessionCleanup({
  state, clearTripData, clearOfflineData, advanceIdentity: () => ++identityId, advanceView,
  permissions, homeUI, historyUI, closeMap, attachments, placeWrites, itineraryUI,
  resetTripSearch, intents, invitations, members, reminders, placeList, tripView,
  clearDialog() {
    if (dialog.open) dialog.close();
    document.querySelector('#dialog-content').replaceChildren();
  },
});

const navigation = YeomoaNavigation.create({
  state, content, dialog, nextView: advanceView, getView, getIdentity, clearTripData, clearOfflineData,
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
  state, content, dialog, heading, button, esc, api, setBusy, getIdentity,
  notify: notifySessionChange,
  clearOfflineData, clearIdentity, applySession, loadView, expired, toast,
});

const accountUI = globalThis.createYeomoaAccount({
  state, dialog, getIdentity, esc, icon, button, showDialog, formEnd, api, intentKey,
  clearIntent, setBusy, toast, loadView, notify: notifySessionChange,
  clearIdentity, auth, renderShell: () => renderShell(), renderAuth: () => renderAuth(),
  clearOfflineData, expired,
});

const tripListUI = globalThis.createYeomoaTripList({
  state, content, dialog, getIdentity, esc, icon, localToday, dateRange, tripBadge,
  button, empty, atlasLink, showDialog, formEnd, api, intentKey, clearIntent,
  setBusy, toast, loadView, expired,
});

function changeField(field) {
  if (reminders.change(field) || itineraryUI.change(field)) return;
  if (field.id === 'file-picker') {
    attachments.selectFiles(Array.from(field.files));
    field.value = '';
  } else if (field.id === 'maps-day' && field.validity.valid && field.value) {
    itineraryUI.day = field.value;
    renderPlaces();
  } else if (field.name === 'undecided') {
    const fields = field.form.querySelector('.date-fields');
    fields.hidden = field.checked;
    for (const input of fields.querySelectorAll('input')) {
      input.disabled = field.checked;
      input.required = !field.checked;
    }
  }
}

function handleLink(event) {
  const source = event.target;
  if (source.closest('.travel-menu a')?.hash === location.hash) closeDialog();
  if (source.closest('.reminder-link')?.hash === location.hash && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    void loadView(true);
    return true;
  }
  if (source.closest('.skip')) {
    event.preventDefault();
    content.focus({preventScroll:true});
    return true;
  }
  if (source.closest('[data-first-day]')) itineraryUI.day = state.trip?.startDate || localToday();
  return false;
}

async function retryResource(target) {
  const view = loadId, identity = identityId;
  await loadResource(target.dataset.resource);
  if (view === loadId && identity === identityId) content.focus({preventScroll:true});
}

function manageTrip(target) {
  if (!state.user || !state.tripManagement) return;
  const trip = state.trips.find(row => row.id === target.dataset.id);
  if (trip) tripListUI.manage(trip, target.dataset.kind);
}

const forEditor = action => target => { if (canWrite()) return action(target); };
const forAccount = action => () => { if (state.user && state.accountEnabled) return action(); };

globalThis.bindYeomoaActions({
  root: document, change: changeField, link: handleLink,
  accountForm: accountUI.save, manageForm: tripListUI.save,
  forms: {
    'member-exit-form': members.saveMemberExit,
    'transfer-form': members.saveTransfer,
    'trip-form': saveDomainForm, 'task-form': saveDomainForm,
    'reservation-form': reservations.saveReservation,
    'place-form': savePlace, 'itinerary-form': itineraryUI.savePlan,
    'file-delete-form': attachments.confirmFileDelete,
    'auth-form': auth.submit,
    'invite-form': invitations.submitInvite, 'accept-form': invitations.submitInvite,
  },
  actions: {
    ...dialogActions, ...members.actions, ...invitations.actions, ...historyUI.actions, ...attachments.actions,
    'auth-switch': auth.switchMode, logout: auth.logout,
    account: () => { if (state.user) accountUI.menu(); },
    'profile-edit': forAccount(() => accountUI.form('profile')),
    'password-edit': forAccount(() => accountUI.form('password')),
    'withdraw-preview': forAccount(accountUI.preview),
    'refresh-account': forAccount(() => location.reload()),
    'trip-filter': target => {
      if (state.user && state.tripManagement) tripListUI.selectFilter(target.dataset.filter);
    },
    'trip-manage': manageTrip, 'trip-option': manageTrip,
    'refresh-trips': () => {
      if (state.user && state.tripManagement) { closeDialog(); return loadView(true); }
    },
    retry: () => loadView(true), 'retry-resource': retryResource,
    'quick-add': forEditor(() => travel.quick()),
    more: () => { if (state.trip) travel.more(); },
    'create-trip': () => showTripForm(), 'edit-trip': forEditor(() => showTripForm(true)),
    'task-templates': () => showTaskTemplates(),
    'add-task': forEditor(() => showTaskForm()),
    'edit-task': forEditor(target => showTaskForm(target.dataset.id)),
    'toggle-task': forEditor(target => {
      const task = state.tasks.find(row => row.id === target.dataset.id);
      if (task) showTaskForm(task.id, task.status === 'done' ? 'todo' : 'done');
    }),
    filter: target => tripView.selectFilter(target.dataset.value),
    owners: () => tripView.toggleOwners(),
    'add-reservation': forEditor(() => reservations.showReservationForm()),
    'edit-reservation': forEditor(() => reservations.showReservationForm(true)),
    'add-place': forEditor(() => showPlaceForm()),
    'edit-place': forEditor(target => showPlaceForm(target.dataset.id)),
    'resume-place': target => placeView.resume(target.dataset.id === 'new' ? undefined : target.dataset.id),
    'unlink-google': (target, form) => {
      form.elements.googlePlaceId.value = '';
      form.querySelector('[data-google-link]').textContent = '저장하면 Google 연결을 해제해요. 이름·주소는 유지돼요.';
      target.hidden = true;
    },
    latest: (target, form) => latest(form),
  },
  fallback(action, target, form) {
    if (itineraryUI.handles(action)) return itineraryUI.act(action, target, form);
  },
});
window.addEventListener('hashchange', () => navigation.hashChanged());
async function start() {
  const identity = identityId;
  try {
    const data = await api('/api/session');
    if (identity !== identityId) return;
    if (!data.user) await clearOfflineData();
    if (identity !== identityId) return;
    applySession(data);
    await loadView();
  } catch (error) {
    if (identity !== identityId) return;
    content.innerHTML = empty('연결하지 못했어요.', error.message, button('reconnect','다시 연결','secondary'));
    content.querySelector('button').addEventListener('click', start, {once:true});
  }
}
void start();

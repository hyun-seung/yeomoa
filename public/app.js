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
  actions: dialogActions, showDialog, closeDialog, formEnd, setBusy, syncRoleForm, formError, focusRecovery, getOpener, rememberOpener,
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

const preparation = globalThis.createYeomoaPreparation({
  state, dialog, canWrite, roleNames, button, formEnd, showDialog, toast, api, setBusy, expired, intentKey,
  saveTemplate: (form, body) => tripForms.saveTemplate(form, body),
  clearPersonalIntent:()=>intents.delete('personal-template'), verifyTemplateSession,
});

const {statusNames, showTaskForm, taskBody, showTaskTemplates, syncTemplateSubmit} = preparation;

const tripView = globalThis.createYeomoaTripView({
  state, content, currentRoute, canWrite, heading, empty, button, deadlineSettings,
  homeUI, preparation, icon, esc,
});

const itineraryUI = globalThis.createYeomoaItinerary({
  state, content, api, getIdentity: () => identityId, bookingNames, canWrite, closeMap, tripHref, tripTools,
  heading, button, empty, reminderSettings, showDialog, closeDialog, formEnd, formError, focusRecovery,
  setBusy, expired, toast, loadView,
});

const tripForms = globalThis.createYeomoaTripForms({
  state, dialog, getIdentity, currentRoute, api, intentKey, clearIntent,
  showDialog, closeDialog, formEnd, setBusy, formError, expired, toast,
  taskBody, resetTripSearch, resetTaskFilter: tripView.resetFilter, loadView,
});
const conflicts = globalThis.createYeomoaConflicts({
  state, dialog, getIdentity, currentRoute, api, setBusy, formError, historyAccessLost,
  placeCategories, statusNames, dateRange, button, reservationDetails: reservations.conflictDetails,
  fileSize: attachments.fileSize, latestPlan: itineraryUI.latestPlan,
});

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

function toast(message) { shellUI.toast(message); }

const placeView = globalThis.createYeomoaPlaceView({
  state, content, placeWrites, getIdentity, getMaps: () => globalThis.YeomoaMaps,
  canWrite, api, expired, toast, button, heading, esc, atlasLink, tripHref, placeCategories,
  showDialog, closeDialog, formEnd, setBusy, formError, focusRecovery, intentKey, clearIntent,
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
  } else if (field.name === 'undecided') tripForms.changeDates(field);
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
    'trip-form': tripForms.save, 'task-form': tripForms.save,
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
    'create-trip': () => tripForms.showTripForm(), 'edit-trip': forEditor(() => tripForms.showTripForm(true)),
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
    latest: (target, form) => conflicts.latest(form),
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

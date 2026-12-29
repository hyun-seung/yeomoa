import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function fixture(response = async () => ({trip: {id: 'trip', role: 'editor', unreadCount: 4}, reminders: {enabled: true}})) {
  const state = {user: {id: 'me'}, trip: {id: 'trip', role: 'editor'}, historyEnabled: true,
    changeAlerts: true, placesEnabled: true, itinerary: {}, trips: [{id: 'trip'}, {id: 'other'}],
    members: [{id: 'me', role: 'editor', version: 3}, {id: 'other', role: 'editor', version: 5}]};
  const observed = {identity: 1, view: 1, route: {tripId: 'trip', screen: 'prep'}, calls: [],
    pause: 0, shell: 0, renders: [], unread: [], reminders: [], lost: 0, expired: [], synced: [], notices: []};
  const badges = state.trips.map(trip => ({dataset: {tripUnread: trip.id}}));
  const forms = [{id: 'draft'}], error = {};
  const historyUI = {revision: 1, active: false, discard() { observed.discarded = true; }};
  const members = {active: false}, invitations = {active: false};
  const dialog = {open: false, quick: false,
    close() { this.open = false; observed.closed = true; },
    querySelector: selector => selector === '.form-error' ? error : dialog.quick,
    querySelectorAll: () => forms};
  const document = {hidden: false}, navigator = {onLine: true};
  const context = {document, navigator};
  runInNewContext(readFileSync(new URL('../public/permissions.js', import.meta.url), 'utf8'), context);
  const ui = context.createYeomoaPermissions({state, dialog, content: {querySelectorAll: () => badges},
    currentRoute: () => observed.route, getIdentity: () => observed.identity, getView: () => observed.view,
    api: async path => { observed.calls.push(path); return response(path); },
    expired: error => { observed.expired.push(error); return error.code === 'AUTH_EXPIRED'; },
    tripBadge: count => 'badge-' + count, historyUI,
    applyUnread: (...args) => observed.unread.push(args), setReminders: value => observed.reminders.push(value),
    attachments: {pauseWrites: () => observed.pause++}, canWrite: () => state.trip.role !== 'viewer',
    renderShell: () => observed.shell++, renderTrip: () => observed.renders.push('prep'),
    reservations: {render: () => observed.renders.push('bookings')}, renderPlaces: () => observed.renders.push('map'),
    itineraryUI: {renderSchedule: () => observed.renders.push('schedule')}, members, invitations,
    syncRoleForm: form => observed.synced.push(form), toast: message => observed.notices.push(message),
    historyAccessLost: () => observed.lost++, clearOfflineData: () => { observed.cleared = true; }});
  return {ui, state, observed, document, navigator, dialog, badges, historyUI, members, invitations, error, forms};
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return {promise, resolve, reject}; };
const flush = () => new Promise(resolve => setImmediate(resolve));

test('READ_ONLY 쓰기 거절은 재조회 실패 전부터 열람자로 바꾸고 업로드를 중지한다', async () => {
  const f = fixture(async () => { throw new Error('offline'); });
  f.ui.handlePermissionDenial('/api/trips/trip/reservations/r/files', 'READ_ONLY');
  assert.equal(f.state.trip.role, 'viewer');
  assert.equal(f.observed.pause, 1);
  assert.deepEqual(f.state.members.map(row => row.role), ['viewer', 'editor']);
  assert.ok(f.state.members.every(row => !('version' in row)));
  await flush();
  assert.deepEqual(f.observed.calls, ['/api/trips/trip']);
  assert.equal(f.state.trip.role, 'viewer');
  assert.equal(f.observed.reminders.at(-1), null);
});

test('권한 오류는 현재 여행에서만 재확인하고 ADMIN_ONLY는 임의로 열람자로 내리지 않는다', async () => {
  for (const code of ['ADMIN_ONLY', 'OTHER']) {
    const f = fixture();
    f.ui.handlePermissionDenial('/api/trips/trip', code);
    assert.equal(f.state.trip.role, 'editor');
    assert.equal(f.observed.calls.length, code === 'ADMIN_ONLY' ? 1 : 0);
    await flush();
  }
  const f = fixture();
  f.observed.route.tripId = 'other';
  f.ui.handlePermissionDenial('/api/trips/trip', 'READ_ONLY');
  f.state.trip = null;
  f.ui.handlePermissionDenial('/api/trips/trip', 'READ_ONLY');
  assert.equal(f.observed.calls.length, 0);
});

test('현재 탭만 다시 그리고 같은 역할은 반복 적용하지 않는다', () => {
  for (const screen of ['home', 'prep', 'bookings', 'map', 'schedule']) {
    const f = fixture();
    f.observed.route.screen = screen;
    f.ui.applyTripRole('viewer');
    f.ui.applyTripRole('viewer');
    assert.equal(f.observed.shell, 1);
    assert.deepEqual(f.observed.renders, [screen === 'home' ? 'prep' : screen]);
    assert.equal(f.observed.pause, 1);
  }
});

test('역할 변경은 관리 대화상자를 닫고 일반 입력은 유지한 채 권한에 맞게 동기화한다', () => {
  for (const active of ['members', 'invitations', 'history', 'quick']) {
    const f = fixture();
    f.dialog.open = true;
    if (active === 'quick') f.dialog.quick = true;
    else ({members: f.members, invitations: f.invitations, history: f.historyUI})[active].active = true;
    f.ui.applyTripRole('viewer');
    assert.equal(f.dialog.open, false);
    assert.equal(f.observed.discarded, true);
    assert.equal(f.observed.notices.length, 1);
  }
  const f = fixture();
  f.dialog.open = true;
  f.ui.applyTripRole('viewer');
  assert.equal(f.dialog.open, true);
  assert.deepEqual(f.observed.synced, f.forms);
  assert.match(f.error.textContent, /입력은 유지했지만 저장할 수 없어요/);
  f.ui.applyTripRole('editor');
  assert.match(f.error.textContent, /입력을 확인하고 저장/);
});

test('더 늦게 시작한 권한 요청만 적용하고 명시적 초기화도 이전 응답을 무효화한다', async () => {
  const first = deferred(), second = deferred(); let attempt = 0;
  const f = fixture(() => (++attempt === 1 ? first : second).promise);
  const old = f.ui.refreshTripPermissions(), latest = f.ui.refreshTripPermissions();
  second.resolve({trip: {id: 'trip', role: 'admin', unreadCount: 7}, reminders: 'latest'});
  await latest;
  first.resolve({trip: {id: 'trip', role: 'viewer', unreadCount: 1}, reminders: 'old'});
  await old;
  assert.equal(f.state.trip.role, 'admin');
  assert.deepEqual(f.observed.reminders, ['latest']);
  const pending = deferred(), cleared = fixture(() => pending.promise);
  const request = cleared.ui.refreshTripPermissions();
  cleared.ui.invalidate();
  pending.resolve({trip: {id: 'trip', role: 'viewer', unreadCount: 9}, reminders: 'old'});
  await request;
  assert.equal(cleared.state.trip.role, 'editor');
  assert.equal(cleared.observed.reminders.length, 0);
});

test('계정·화면·여행이 달라진 뒤 성공과 오류는 현재 권한과 접근을 바꾸지 않는다', async () => {
  for (const boundary of ['identity', 'view', 'trip', 'route']) for (const failure of [false, true]) {
    const pending = deferred(), f = fixture(() => pending.promise);
    const request = f.ui.refreshTripPermissions();
    if (boundary === 'trip') f.state.trip = {id: 'new', role: 'editor'};
    else if (boundary === 'route') f.observed.route.tripId = 'new';
    else f.observed[boundary]++;
    if (failure) pending.reject(Object.assign(new Error('old'), {status: 403}));
    else pending.resolve({trip: {id: 'trip', role: 'viewer', unreadCount: 9}, reminders: 'old'});
    await request;
    assert.equal(f.state.trip.role, 'editor');
    assert.equal(f.observed.lost, 0);
    assert.equal(f.observed.unread.length, 0);
    assert.equal(f.observed.reminders.length, 0);
  }
});

test('새 이력 건수는 이전 건수만 대체하고 현재 접근·권한과 리마인더 확인은 유지한다', async () => {
  const pending = deferred(), f = fixture(() => pending.promise);
  const request = f.ui.refreshTripPermissions();
  f.historyUI.revision++;
  pending.resolve({trip: {id: 'trip', role: 'viewer', unreadCount: 1}, reminders: 'new'});
  await request;
  assert.equal(f.observed.unread.length, 0);
  assert.equal(f.state.trip.role, 'viewer');
  assert.deepEqual(f.observed.reminders, ['new']);
});

test('형식이 잘못되거나 다른 여행의 권한 응답은 현재 역할과 보관함을 바꾸지 않는다', async () => {
  for (const trip of [null, {id:'other', role:'admin'}, {id:'trip', role:'unknown'}]) {
    const f = fixture(async () => ({trip}));
    f.state.trip.role = 'viewer';
    await f.ui.refreshTripPermissions();
    assert.equal(f.state.trip.role, 'viewer');
    assert.equal(f.observed.lost, 0);
    assert.equal(f.observed.cleared, undefined);
    assert.deepEqual(f.observed.unread, []);
    assert.deepEqual(f.observed.reminders, [null]);
  }
});

test('여행 접근 거절·세션 만료·일시 오류는 기존 분기로 처리한다', async () => {
  for (const [error, history, lost, reminderCount] of [
    [{status: 403}, true, 1, 0], [{status: 404}, true, 1, 0],
    [{status: 503}, true, 0, 1], [{code: 'AUTH_EXPIRED'}, true, 0, 0],
    [{status: 403}, false, 0, 1],
  ]) {
    const f = fixture(async () => { throw error; });
    f.state.historyEnabled = history;
    await f.ui.refreshTripPermissions();
    assert.equal(f.observed.lost, lost);
    assert.equal(!!f.observed.cleared, !history && error.status === 403);
    assert.equal(f.observed.reminders.length, reminderCount);
    if (reminderCount) assert.equal(f.observed.reminders[0], null);
  }
});

test('목록 변경 건수 갱신은 표시 가능 상태에서만 요청하고 없는 여행 건수는 지운다', async () => {
  for (const guard of ['user', 'enabled', 'hidden', 'offline', 'dialog', 'route']) {
    const f = fixture();
    f.state.trip = null; f.observed.route = {screen: 'trips'};
    if (guard === 'user') f.state.user = null;
    if (guard === 'enabled') f.state.changeAlerts = false;
    if (guard === 'hidden') f.document.hidden = true;
    if (guard === 'offline') f.navigator.onLine = false;
    if (guard === 'dialog') f.dialog.open = true;
    if (guard === 'route') f.observed.route.screen = 'other';
    await f.ui.refreshAlerts();
    assert.equal(f.observed.calls.length, 0);
  }
  const f = fixture(async () => ({trips: [{id: 'trip', unreadCount: 8}]}));
  f.state.trip = null; f.observed.route = {screen: 'trips'};
  await f.ui.refreshAlerts();
  assert.deepEqual(f.state.trips.map(row => row.unreadCount), [8, 0]);
  assert.equal(f.badges[0].innerHTML, 'badge-8');
  assert.equal(f.badges[1].hidden, true);
});

test('여행 권한 확인과 목록 변경 건수 갱신은 같은 응답 순서를 공유한다', async () => {
  const list = deferred(), trip = deferred();
  const f = fixture(path => (path === '/api/trips' ? list : trip).promise);
  const currentTrip = f.state.trip;
  f.state.trip = null; f.observed.route = {screen: 'trips'};
  const older = f.ui.refreshAlerts();
  f.state.trip = currentTrip; f.observed.route = {tripId: 'trip', screen: 'prep'};
  const newer = f.ui.refreshAlerts();
  trip.resolve({trip: {id: 'trip', role: 'viewer', unreadCount: 2}});
  await newer;
  list.resolve({trips: [{id: 'trip', unreadCount: 99}]});
  await older;
  assert.equal(f.state.trip.role, 'viewer');
  assert.deepEqual(f.observed.unread, [[2, true]]);
  assert.equal(f.state.trips[0].unreadCount, undefined);
});

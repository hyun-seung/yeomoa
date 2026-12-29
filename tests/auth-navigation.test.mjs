import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
function navigationFixture(api, user = {id: 'owner'}) {
  const state = {user}, calls = [], clock = {view: 0, identity: 0};
  const content = {innerHTML: '', setAttribute() {}, removeAttribute() {}, focus() { calls.push('focus'); }};
  const context = {location: {hash: '#trip/first/home'}, window: {scrollTo() {}}, history: {replaceState() {}}};
  runInNewContext(read('presentation.js') + '\n' + read('session.js') + '\n' + read('navigation.js'), context);
  const {clearTripData} = context.createYeomoaSession({state});
  const navigation = context.YeomoaNavigation.create({
    state, content, dialog: {open: false}, nextView: () => ++clock.view,
    getView: () => clock.view, getIdentity: () => clock.identity,
    beforeLoad: () => calls.push('reset'), clearTripData, clearOfflineData: () => calls.push('offline'), resetPlaces: () => {},
    renderShell: () => {}, renderAuth: () => calls.push('auth'), renderTrips: () => calls.push('trips'),
    renderInvite: () => calls.push('invite'), api, setReminders: () => {},
    loadTripScreen: async () => calls.push('screen'), tripHref: screen => '#trip/current/' + screen,
    openNew: async () => calls.push('new'), refreshTripPermissions: async () => {},
    expired: () => { calls.push('expired'); return false; }, empty: title => title, button: () => '',
  });
  return {state, content, calls, clock, context, navigation};
}

test('주소 해석은 여행 상세·초대·장소 날짜와 잘못된 날짜를 구분한다', () => {
  const {context} = navigationFixture();
  const route = hash => { context.location.hash = hash; return context.YeomoaNavigation.currentRoute(); };
  assert.equal(route('#invite/' + 'a'.repeat(43)).screen, 'invite');
  assert.equal(route('#trip/t/bookings/r').reservationId, 'r');
  assert.equal(route('#trip/t/schedule/2030-01-02').entryId, '2030-01-02');
  assert.equal(route('#trip/t/map/p/2028-02-29').day, '2028-02-29');
  assert.equal(route('#trip/t/map/p/2027-02-29').day, undefined);
  assert.equal(route('#trip/t/unknown').screen, 'trips');
});

test('이전 화면의 성공·실패 응답이 새 여행이나 계정의 화면을 덮지 않는다', async () => {
  for (const boundary of ['view', 'identity']) for (const failed of [false, true]) {
    const pending = [];
    const fixture = navigationFixture(() => new Promise((resolve, reject) => pending.push({resolve, reject})));
    const first = fixture.navigation.loadView();
    if (boundary === 'identity') fixture.clock.identity++;
    fixture.context.location.hash = '#trip/second/home';
    const second = fixture.navigation.loadView(true);
    pending[1].resolve({trip: {id: 'second'}});
    await second;
    if (failed) pending[0].reject(Object.assign(new Error('old'), {status: 404}));
    else pending[0].resolve({trip: {id: 'first'}});
    await first;
    assert.equal(fixture.state.trip.id, 'second');
    assert.equal(fixture.calls.filter(value => value === 'screen').length, 1);
    assert.equal(fixture.calls.includes('expired'), false);
    assert.equal(fixture.calls.includes('offline'), false);
  }
});

test('여행을 처음 여는 도중에는 현재 주소의 접근 거절만 보관함을 비운다', async () => {
  for (const status of [403, 404, 503]) for (const moved of [true, false]) {
    const f = navigationFixture(async () => { throw Object.assign(new Error('denied'), {status}); });
    const request = f.navigation.loadView();
    if (moved) f.context.location.hash = '#trip/second/home';
    await request;
    assert.equal(f.calls.filter(name => name === 'offline').length, !moved && status !== 503 ? 1 : 0);
  }
});

test('비로그인 화면은 요청 없이 열리고, 로그인한 초대 화면은 참여 흐름으로 연결된다', async () => {
  let requests = 0;
  const fixture = navigationFixture(() => { requests++; }, null);
  await fixture.navigation.loadView();
  assert.equal(fixture.calls.at(-1), 'auth');
  fixture.state.user = {id: 'owner'};
  fixture.context.location.hash = '#invite/' + 'a'.repeat(43);
  await fixture.navigation.loadView();
  assert.equal(fixture.calls.at(-1), 'invite');
  assert.equal(requests, 0);
});

test('화면 번호가 같아도 계정이 달라지면 이전 요청의 결과를 적용하지 않는다', async () => {
  let finish;
  const fixture = navigationFixture(() => new Promise(resolve => { finish = resolve; }));
  const loading = fixture.navigation.loadView();
  const view = fixture.clock.view;
  fixture.clock.identity++;
  fixture.state.user = {id: 'other'};
  fixture.content.innerHTML = '새 계정 화면';
  finish({trip: {id: 'old'}});
  await loading;
  assert.equal(fixture.clock.view, view);
  assert.equal(fixture.state.trip, null);
  assert.equal(fixture.content.innerHTML, '새 계정 화면');
  assert.equal(fixture.calls.includes('screen'), false);
});

function authFixture(fail = false) {
  const calls = [], state = {}, error = {}, content = {innerHTML: '', querySelector: () => ({focus() {}})};
  const body = {};
  const context = {location: {hash: 'old'}, document: {body, activeElement: body}};
  const submit = {focus() {context.document.activeElement = submit;}};
  runInNewContext(read('auth.js'), context);
  const auth = context.createYeomoaAuth({
    getIdentity: () => 1,
    state, content, dialog: {open: false}, heading: () => '', button: () => '', esc: value => String(value).replaceAll('<', '&lt;'),
    api: async (path, options) => {
      calls.push([path, options]);
      if (fail) throw new Error('연결 실패');
      return {csrf: 'fresh', user: {id: 'owner'}};
    },
    setBusy: (form, busy) => { form.busy = busy; }, notify: () => calls.push('notify'),
    clearOfflineData: async () => calls.push('offline'), clearIdentity: () => calls.push('clear'),
    applySession: data => { calls.push('apply'); state.user = data.user; },
    loadView: async () => calls.push('load'), expired: () => false, toast: message => calls.push(message),
  });
  const form = {isConnected: true, elements: {username: {value: 'synthetic'}, password: {value: 'synthetic-password'}, displayName: {value: '동행'}},
    querySelector: selector => selector === '[type=submit]' ? submit : error};
  return {auth, form, error, state, content, context, calls, submit};
}

test('로그인·가입 전환과 성공 후 정리 순서 및 CSRF 갱신을 보존한다', async () => {
  const fixture = authFixture();
  fixture.auth.render();
  assert.match(fixture.content.innerHTML, /current-password/);
  fixture.auth.switchMode();
  assert.match(fixture.content.innerHTML, /new-password/);
  assert.match(fixture.content.innerHTML, /name="displayName"/);
  await fixture.auth.submit(fixture.form);
  assert.equal(fixture.state.csrf, 'fresh');
  assert.equal(fixture.calls[0][0], '/api/session');
  assert.equal(fixture.calls[1][0], '/api/register');
  assert.equal(fixture.calls[1][1].body.displayName, '동행');
  assert.deepEqual(fixture.calls.slice(2), ['notify', 'offline', 'clear', 'apply', 'load']);
  assert.equal(fixture.auth.mode, 'login');
});

test('인증 실패 시 연결된 입력을 풀고 로그아웃 성공·실패 모두 버튼을 복구한다', async () => {
  const failed = authFixture(true);
  await failed.auth.submit(failed.form);
  assert.equal(failed.form.busy, false);
  assert.equal(failed.error.textContent, '연결 실패');
  assert.equal(failed.context.document.activeElement, failed.submit);
  const other = {};
  const retry = failed.auth.submit(failed.form);
  failed.context.document.activeElement = other;
  await retry;
  assert.equal(failed.context.document.activeElement, other);
  for (const failure of [false, true]) {
    const fixture = authFixture(failure), target = {};
    await fixture.auth.logout(target);
    assert.equal(target.disabled, false);
    assert.equal(fixture.context.location.hash, failure ? 'old' : 'trips');
  }
});

test('로그아웃 응답을 잃으면 익명 상태만 성공으로 간주하고 다른 계정에 로그아웃을 반복하지 않는다', async () => {
  for (const result of [{user:null}, {user:{id:'other'}}, null]) {
    const calls = [];
    const {context} = authFixture();
    const auth = context.createYeomoaAuth({
      getIdentity: () => 1, dialog: {open:false}, expired: () => false,
      api: async path => {
        calls.push(path);
        if (path === '/api/session' && result) return result;
        throw Object.assign(new Error('offline'), {code:'NETWORK'});
      },
      clearOfflineData() {}, clearIdentity: () => calls.push('clear'), notify: () => calls.push('notify'),
      loadView() {}, toast: message => calls.push(message),
    });
    await auth.logout({});
    assert.deepEqual(calls.slice(0,2), ['/api/logout','/api/session']);
    assert.equal(calls.filter(call => call === '/api/logout').length, 1);
    assert.equal(calls.includes('notify'), result?.user === null);
    if (result?.user !== null) assert.match(calls.at(-1), /확인하지 못했어요/);
  }
});

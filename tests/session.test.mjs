import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/session.js', import.meta.url), 'utf8');
test('탭 복귀 시 최신 확인만 적용하며 연결 실패와 실제 계정 전환을 구분한다', async () => {
  const events = [], listeners = {}, replies = [];
  const tab = {addEventListener(name, fn) { listeners[name] = fn; }};
  const context = {window:tab, document:tab, AbortSignal,
    fetch: () => new Promise(resolve => replies.push(resolve))};
  runInNewContext(source, context);
  const account = {id:'one', csrf:'initial'};
  context.watchYeomoaSession({snapshot: () => ({...account}),
    verified: () => events.push('same'), unavailable: () => events.push('network'),
    changed: () => events.push('changed')});
  const result = csrf => ({ok:true, json:async () => ({user:{id:'one'}, csrf})});
  const first = listeners.focus(), second = listeners.online();
  replies[1](result('initial'));
  await second;
  replies[0](result('outdated'));
  await first;
  const error = listeners.focus();
  replies[2]({ok:false});
  await error;
  const obsolete = listeners.focus();
  account.id = 'two';
  replies[3](result('initial'));
  await obsolete;
  const changed = listeners.focus();
  replies[4](result('new'));
  await changed;
  assert.deepEqual(events, ['same', 'network', 'changed']);
});
function fixture(fetch) {
  const state = {csrf: 'synthetic-csrf', trip: {id: 'trip'}, historyEnabled: true};
  const observed = {identity: 1, view: 1, route: {tripId: 'trip'}, lost: 0, denials: [], restored: 0, notices: []};
  const context = {fetch};
  runInNewContext(source, context);
  const session = context.createYeomoaSession({
    state, getIdentity: () => observed.identity, getView: () => observed.view,
    currentRoute: () => observed.route, historyAccessLost: () => observed.lost++,
    handlePermissionDenial: (...args) => observed.denials.push(args),
    restore: () => observed.restored++, toast: message => observed.notices.push(message),
  });
  return {state, observed, context, ...session};
}

test('세션 만료만 삭제하고 다른 탭의 계정 변경과 늦은 만료는 새 보관함을 유지한다', async () => {
  const events = [], listeners = {};
  let channel, answer;
  const tab = {addEventListener(name, fn) { listeners[name] = fn; }};
  const context = {window:tab, document:tab, AbortSignal, fetch:async () => answer,
    BroadcastChannel:class { constructor() { channel=this; } }};
  runInNewContext(source, context);
  context.watchYeomoaSession({snapshot: () => ({id:'old',csrf:'initial'}),
    expired: () => events.push('purge'), changed: () => events.push('leave'),
    unavailable: () => events.push('unknown')});
  answer = {ok:true, json:async () => ({user:null, csrf:'anonymous'})};
  await listeners.focus();
  answer = {status:401, json:async () => ({error:{code:'AUTH_EXPIRED'}})};
  await listeners.focus();
  const delayed = listeners.focus();
  channel.onmessage({data:'changed'});
  await delayed;
  answer = {ok:true, json:async () => ({user:{id:'other'}, csrf:'different'})};
  await listeners.online();
  assert.deepEqual(events, ['purge','purge','leave','leave']);
});

test('읽기와 쓰기의 대기 한도, 중간 서버 408과 응답 본문 유실을 구분한다', async () => {
  const deadlines = [];
  const f = fixture(async (url, options) => {
    assert.ok(options.signal);
    if (url === '/null') return {ok:true, json:async () => null};
    if (url === '/proxy') return {ok:false, status:408, json:async () => ({})};
    throw new Error();
  });
  f.context.AbortSignal = {timeout: ms => { deadlines.push(ms); return {aborted: true}; }};
  await assert.rejects(f.api('/read'), {code:'NETWORK', message:/시간이 초과.*다시 불러/});
  await assert.rejects(f.api('/write', {method:'POST'}), {code:'NETWORK', message:/저장 여부/});
  await assert.rejects(f.api('/null', {method:'PUT'}), {code:'NETWORK'});
  await assert.rejects(f.api('/proxy', {method:'DELETE'}), {code:'REQUEST_TIMEOUT', status:408});
  assert.deepEqual(deadlines, [20000, 75000, 75000, 75000]);
});

test('세션 요청은 CSRF·멱등 키·취소 신호와 요청 본문을 그대로 전달한다', async () => {
  const calls = [];
  const session = fixture(async (...args) => {
    calls.push(args);
    return {ok: true, json: async () => ({saved: true})};
  });
  const signal = new AbortController().signal;
  assert.equal((await session.api('/api/example', {method: 'POST', body: {name: '합성'}, key: 'retry-key', signal})).saved, true);
  const [path, request] = calls[0];
  assert.equal(path, '/api/example');
  assert.equal(request.headers['X-CSRF-Token'], 'synthetic-csrf');
  assert.equal(request.headers['Idempotency-Key'], 'retry-key');
  assert.equal(request.body, '{"name":"합성"}');
  assert.equal(request.credentials, 'same-origin');
  assert.equal(request.cache, 'no-store');
  assert.equal(request.signal, signal);
  await session.api('/api/session');
  assert.equal(calls[1][1].headers['X-CSRF-Token'], undefined);
  assert.equal(calls[1][1].headers['Content-Type'], undefined);
});

test('이전 계정·화면의 오류와 개별 항목 누락은 현재 여행 접근을 지우지 않는다', async () => {
  for (const change of ['none', 'identity', 'view', 'route', 'item']) {
    let finish;
    const session = fixture(() => new Promise(resolve => { finish = resolve; }));
    const pending = session.api(change === 'item' ? '/api/trips/trip/reservations/missing' : '/api/trips/trip/tasks');
    if (change === 'identity') session.observed.identity++;
    if (change === 'view') session.observed.view++;
    if (change === 'route') session.observed.route = {tripId: 'other'};
    finish({ok: false, status: 403, json: async () => ({error: {code: 'READ_ONLY', message: '읽기 전용'}})});
    await assert.rejects(pending, {code: 'READ_ONLY', status: 403, message: '읽기 전용'});
    assert.equal(session.observed.lost, change === 'none' ? 1 : 0, change);
    assert.equal(session.observed.denials.length, ['identity', 'view'].includes(change) ? 0 : 1, change);
  }
});

test('자료 로딩과 권한 검사가 같은 변경 불가 컬렉션 목록을 공유한다', () => {
  const session = fixture();
  assert.equal(session.tripCollections.includes('expenses'), true);
  assert.equal(session.tripCollections.includes('members'), true);
  assert.equal(session.tripCollections.includes('visits'), false);
  assert.equal(Object.isFrozen(session.tripCollections), true);
});

test('이전 서버의 누락된 기능은 꺼지고 세션을 적용한 뒤 재시도를 복원한다', () => {
  const session = fixture();
  session.context.YeomoaMaps = {};
  session.applySession({user: {id: 'owner'}, csrf: 'new-csrf', features: {places: true, maps: true, history: true, changeAlerts: true, memberRoles: true}});
  assert.equal(session.state.user.id, 'owner');
  assert.equal(session.state.csrf, 'new-csrf');
  assert.equal(session.state.mapsEnabled, true);
  assert.equal(session.state.changeAlerts, true);
  assert.equal(session.observed.restored, 1);
  session.applySession({user: null, csrf: 'anonymous'});
  for (const key of ['placesEnabled', 'mapsEnabled', 'historyEnabled', 'changeAlerts', 'memberRolesEnabled', 'expensesEnabled']) {
    assert.equal(session.state[key], false, key);
  }
  assert.equal(session.observed.restored, 2);
});

test('연결·JSON 오류를 구분하고 기기 저장본 삭제 실패는 안내 후 반환한다', async () => {
  await assert.rejects(fixture(async () => { throw new Error('synthetic'); }).api('/api/session'), {code: 'NETWORK'});
  await assert.rejects(fixture(async () => ({json: async () => { throw new Error('invalid JSON'); }})).api('/api/session'), {code: 'NETWORK'});
  const session = fixture();
  await session.clearOfflineData();
  session.context.YeomoaOffline = {clear: async () => { throw new Error('unavailable'); }};
  await session.clearOfflineData();
  assert.equal(session.observed.notices.length, 1);
  assert.match(session.observed.notices[0], /기기 저장본/);
});

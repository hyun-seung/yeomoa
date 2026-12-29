import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = ['session', 'permissions'].map(name =>
  readFileSync(new URL('../public/' + name + '.js', import.meta.url), 'utf8')).join('\n');

// Use the real HTTP adapter: mocking api() would hide early vault mutations.
function fixture() {
  const state = {user: {id: 'me'}, trip: {id: 't', role: 'editor'}, historyEnabled: true};
  const requests = [], events = [];
  const clock = {identity: 1, view: 1, tripId: 't'};
  const context = {
    YeomoaOffline: {async clear() { events.push('clear'); }},
    fetch: path => new Promise(resolve => {
      assert.ok(path.startsWith('/api/trips/'));
      requests.push((status, code, trip = state.trip) => resolve({
        status, ok: status === 200,
        json: async () => status === 200 ? {trip, reminders: 'fresh'} : {error: {code}},
      }));
    }),
  };
  runInNewContext(source, context);
  const shared = {
    state, getIdentity: () => clock.identity, getView: () => clock.view,
    currentRoute: () => ({tripId: clock.tripId}),
    historyAccessLost() {
      events.push('lost');
      void session.clearOfflineData();
      clock.view++;
      state.trip = null;
    },
    toast: message => events.push(message),
  };
  const session = context.createYeomoaSession({...shared,
    handlePermissionDenial: (path, code) => events.push(code),
  });
  const permissions = context.createYeomoaPermissions({...shared, api: session.api,
    clearOfflineData: session.clearOfflineData, historyUI: {revision: 1},
    applyUnread() {}, setReminders: value => events.push(value),
    expired(error) {
      if (error.code !== 'AUTH_EXPIRED') return false;
      events.push('expired');
      void session.clearOfflineData();
      return true;
    },
  });
  return {session, permissions, requests, events, clock, state};
}

test('최신 권한 확인 성공 뒤 늦은 접근 거절·만료는 보관함과 현재 화면을 유지한다', async () => {
  for (const status of [403, 404, 401]) {
    const f = fixture();
    const old = f.permissions.refreshTripPermissions();
    const latest = f.permissions.refreshTripPermissions();
    f.requests[1](200);
    await latest;
    f.requests[0](status, status === 401 ? 'AUTH_EXPIRED' : 'NOT_FOUND');
    await old;
    assert.deepEqual(f.events, ['fresh'], String(status));
  }
});

test('현재 접근 상실 또는 세션 만료만 보관함을 한 번 비운다', async () => {
  for (const status of [403, 404, 401, 503]) {
    const f = fixture();
    const old = f.permissions.refreshTripPermissions();
    const latest = f.permissions.refreshTripPermissions();
    f.requests[1](status, status === 401 ? 'AUTH_EXPIRED' : 'OTHER');
    await latest;
    f.requests[0](404);
    await old;
    const expected = status === 503 ? [null] : [status === 401 ? 'expired' : 'lost', 'clear'];
    assert.deepEqual(f.events, expected, String(status));
  }
});

test('주소 전환 직후와 무효화된 권한 확인 응답은 삭제를 요청하지 않는다', async () => {
  for (const boundary of ['identity', 'view', 'route', 'trip', 'invalidate']) {
    const f = fixture();
    const pending = f.permissions.refreshTripPermissions();
    if (boundary === 'invalidate') f.permissions.invalidate();
    else if (boundary === 'trip') f.state.trip = null;
    else if (boundary === 'route') f.clock.tripId = 'other';
    else f.clock[boundary]++;
    f.requests[0](403);
    await pending;
    assert.deepEqual(f.events, [], boundary);
  }
});

test('여행 수정·삭제 권한만 거절되면 보관함을 유지하고 권한 재확인을 요청한다', async () => {
  for (const [method, code] of [['PUT', 'READ_ONLY'], ['DELETE', 'ADMIN_ONLY']]) {
    const f = fixture();
    const pending = f.session.api('/api/trips/t', {method});
    f.requests[0](403, code);
    await assert.rejects(pending, {status: 403, code});
    assert.deepEqual(f.events, [code]);
  }
});

test('여행 재조회 성공 전에 시작한 편집창·동행·이력 조회의 거절은 접근 상실로 처리하지 않는다', async () => {
  for (const suffix of ['', '/members', '/tasks', '/history?limit=30']) {
    for (const status of [401, 403, 404]) {
      const f = fixture();
      const old = f.session.api('/api/trips/t' + suffix);
      const latest = f.permissions.refreshTripPermissions();
      f.requests[1](200);
      await latest;
      f.requests[0](status, status === 401 ? 'AUTH_EXPIRED' : 'NOT_FOUND');
      await assert.rejects(old, {code: 'STALE_ACCESS'});
      assert.deepEqual(f.events, ['fresh']);
    }
  }
});

test('개별 예약 누락과 새 접근 거절은 늦은 오류로 오인하지 않는다', async () => {
  const f = fixture();
  const item = f.session.api('/api/trips/t/reservations/r');
  const latest = f.permissions.refreshTripPermissions();
  f.requests[1](200);
  await latest;
  f.requests[0](404, 'NOT_FOUND');
  await assert.rejects(item, {status: 404, code: 'NOT_FOUND'});
  const newer = f.session.api('/api/trips/t/members');
  f.requests[2](403, 'FORBIDDEN');
  await assert.rejects(newer, {status: 403});
  assert.deepEqual(f.events, ['fresh', 'NOT_FOUND', 'lost', 'clear']);
});

test('실패하거나 잘못된 여행 응답은 앞서 요청한 동행 목록의 접근 거절을 무효화하지 않는다', async () => {
  for (const [status, trip] of [[503], [200, null], [200, {id:'other', role:'editor'}], [200, {id:'t', role:'invalid'}]]) {
    const f = fixture();
    const list = f.session.api('/api/trips/t/members');
    const latest = f.permissions.refreshTripPermissions();
    f.requests[1](status, 'UNAVAILABLE', trip);
    await latest;
    f.requests[0](404, 'NOT_FOUND');
    await assert.rejects(list, {status: 404});
    assert.deepEqual(f.events, [null, 'lost', 'clear']);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const scripts = ['presentation', 'pending', 'itinerary', 'session'].map(name =>
  readFileSync(new URL('../public/' + name + '.js', import.meta.url), 'utf8'));

function fixture() {
  const stored = new Map();
  const context = {sessionStorage: {
    setItem: (key, value) => stored.set(key, value),
    getItem: key => stored.get(key), removeItem: key => stored.delete(key),
  }};
  for (const script of scripts) runInNewContext(script, context);
  const state = {
    user: {id: 'alice'}, trips: [{id: 't'}, {id: 't-2'}], trip: {id: 't'},
    tasks: [{}], places: [{}], members: [{}], reservations: [{}], attachments: [{}],
    reservation: {}, itinerary: {}, resources: {tasks: {status: 'ready'}},
    completion: {done: 1, total: 1, percent: 100}, historyEnabled: true, changeAlerts: true,
  };
  const calls = [], intents = new Map([['task', 'key']]);
  const record = name => () => calls.push(name);
  const reset = name => ({reset: record(name)});
  const session = context.createYeomoaSession({state});
  const placeWrites = context.createYeomoaPendingWrites(state, 'places');
  const itineraryUI = context.createYeomoaItinerary({state});
  const writes = (resource, id = 'alice') => context.createYeomoaPendingWrites({user: {id}}, resource);
  for (const user of ['alice', 'bob']) {
    for (const resource of ['places', 'itinerary']) {
      const store = writes(resource, user);
      for (const trip of ['t', 't-2']) {
        const path = '/api/trips/' + trip + '/' + resource;
        const request = {path, method: 'POST', body: {}, draft: {}, key: user + '-' + trip};
        if (resource === 'places') {
          store.entries.set('place:' + trip + ':new', request);
          store.entries.set('place:' + trip + ':p', {...request, method: 'PUT', path: path + '/p'});
        } else store.entries.set(trip, request);
      }
      store.persist();
    }
  }
  placeWrites.restore();
  itineraryUI.restore();
  const cleanup = context.createYeomoaSessionCleanup({
    state, clearTripData: session.clearTripData, clearOfflineData: record('offline'),
    advanceIdentity: record('identity'), advanceView: record('view'),
    permissions: {invalidate: record('permissions')}, homeUI: reset('home'),
    historyUI: {discard: record('history')}, closeMap: record('map'),
    attachments: {reset: id => calls.push(['uploads', id])}, clearDialog: record('dialog'),
    placeWrites, itineraryUI, resetTripSearch: record('search'), intents,
    invitations: reset('invites'), members: reset('members'), reminders: reset('reminders'),
    placeList: reset('places'), tripView: reset('filters'),
  });
  function restored(resource, user) {
    const store = writes(resource, user);
    store.restore();
    return [...store.entries.keys()];
  }
  return {state, calls, intents, restored, placeWrites, cleanup, session};
}

function assertTripCleared(state) {
  for (const key of ['trip', 'itinerary', 'reservation']) assert.equal(state[key], null);
  for (const key of ['tasks', 'members', 'reservations', 'attachments', 'places']) {
    assert.equal(state[key].length, 0, key);
  }
  assert.equal(Object.keys(state.resources).length, 0);
  assert.deepEqual(structuredClone(state.completion), {done: 0, total: 0, percent: 0});
}

test('화면 전환은 표시 자료만 비우고 두 여행의 재시도와 변경 알림을 유지한다', () => {
  const f = fixture();
  f.session.clearTripData();
  assertTripCleared(f.state);
  assert.equal(f.state.trips.length, 2);
  assert.equal(f.state.changeAlerts, true);
  assert.equal(f.placeWrites.entries.size, 4);
  assert.deepEqual(f.restored('itinerary'), ['t', 't-2']);
  assert.equal(f.intents.size, 1);
});

test('접근 상실은 해당 여행의 장소·일정 재시도와 첨부만 정리하고 다른 여행과 계정은 유지한다', () => {
  const f = fixture();
  f.cleanup.discardTrip();
  assertTripCleared(f.state);
  assert.equal(f.state.user.id, 'alice');
  assert.deepEqual(f.state.trips.map(trip => trip.id), ['t-2']);
  assert.deepEqual([...f.placeWrites.entries.keys()], ['place:t-2:new', 'place:t-2:p']);
  assert.deepEqual(f.restored('places'), ['place:t-2:new', 'place:t-2:p']);
  assert.deepEqual(f.restored('itinerary'), ['t-2']);
  assert.equal(f.restored('places', 'bob').length, 4);
  assert.deepEqual(f.restored('itinerary', 'bob'), ['t', 't-2']);
  assert.deepEqual(f.calls.find(Array.isArray), ['uploads', 't']);
  assert.ok(f.calls.includes('view') && f.calls.includes('permissions'));
  assert.ok(!f.calls.includes('identity'));
  assert.equal(f.calls.filter(name => name === 'offline').length, 0,
    '접근 상실을 처리하는 호출부가 이미 지운 보관함을 discardTrip에서 다시 지우지 않는다');
  assert.equal(f.intents.size, 0);
});

test('계정 초기화는 이전 사용자의 재시도를 지우고 다른 계정의 사본을 건드리지 않는다', () => {
  for (const purge of [true, false]) {
    const f = fixture();
    if (purge) f.cleanup.clearIdentity();
    else f.cleanup.clearIdentity(false);
    assertTripCleared(f.state);
    assert.equal(f.state.user, null);
    assert.equal(f.state.trips.length, 0);
    assert.equal(f.state.changeAlerts, false);
    assert.equal(f.placeWrites.entries.size, 0);
    assert.deepEqual(f.restored('places'), []);
    assert.deepEqual(f.restored('itinerary'), []);
    assert.equal(f.restored('places', 'bob').length, 4);
    assert.deepEqual(f.restored('itinerary', 'bob'), ['t', 't-2']);
    assert.equal(f.calls.filter(name => name === 'offline').length, purge ? 1 : 0);
    assert.deepEqual(f.calls.find(Array.isArray), ['uploads', undefined]);
    for (const action of ['identity', 'view', 'permissions', 'dialog', 'search', 'filters', 'reminders']) {
      assert.ok(f.calls.includes(action), action);
    }
  }
});

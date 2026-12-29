import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/trip-screens.js', import.meta.url), 'utf8');
function fixture(response = async path => path.endsWith('/tasks')
  ? {tasks: [{id: 'task'}], completion: {percent: 50}, templates: ['domestic'], personalTemplatesEnabled: true}
  : path.endsWith('/members') ? {members: [{id: 'owner'}]} : {places: [], entries: []}) {
  const state = {trip: {id: 'trip'}, resources: {}, tasks: []};
  const clock = {view: 1, identity: 1, current: true, active: true};
  const calls = [], frames = [], focused = [], rendered = [], revealed = [];
  const itineraryUI = {day: '', chooseInitialDay() { this.day = '2030-01-01'; }, renderSchedule() { rendered.push('schedule'); }};
  const context = {requestAnimationFrame: callback => frames.push(callback), document: {
    getElementById: id => ({focus() { focused.push(id); }}),
  }};
  runInNewContext(source, context);
  const content = {innerHTML: ''};
  const ui = context.createYeomoaTripScreens({
    state, content, tripCollections: ['tasks', 'members', 'places', 'reservations', 'itinerary', 'expenses'],
    getView: () => clock.view, getIdentity: () => clock.identity, currentRoute: () => ({screen: 'home'}),
    api: async path => { calls.push(path); return response(path); },
    travel: {overview: (name, data) => ({status: 'ready', name, data})},
    homeUI: {begin: () => ['tasks', 'members'], events: data => data.entries, tick: () => rendered.push('tick')},
    itineraryUI, reservations: {load: async (path, route, current) => rendered.push(['bookings', path, route, current()])},
    placeList: {reveal: place => revealed.push(place.id)},
    renderTrip: () => rendered.push('trip'), renderPlaces: day => rendered.push(['map', day]),
    expired: () => rendered.push('expired'), resetTaskFilter: () => rendered.push('filter-reset'),
    localToday: () => '2030-01-02', isCalendarDay: value => /^2030-01-\d\d$/.test(value),
    activeTripDay: () => clock.active, empty: title => title,
  });
  const load = route => ui.loadTripScreen('/api/trips/trip', route, () => clock.current, clock.view, clock.identity);
  return {ui, state, clock, calls, frames, focused, rendered, revealed, itineraryUI, content, load};
}

test('준비 자료의 완료율·템플릿 지원과 방문 기록의 별도 조회 경로를 유지한다', async () => {
  const f = fixture();
  await f.ui.loadResource('tasks');
  assert.equal(f.state.tasks[0].id, 'task');
  assert.equal(f.state.completion.percent, 50);
  assert.equal(f.state.resources.tasks.personalTemplatesEnabled, true);
  await f.ui.loadResource('visits');
  assert.equal(f.calls.at(-1), '/api/atlas');
  assert.equal(f.state.resources.visits.name, 'visits');
  const before = f.calls.length;
  await f.ui.loadResource('unknown');
  f.state.trip = null;
  await f.ui.loadResource('members');
  assert.equal(f.calls.length, before);
});

test('계정·화면·여행이 바뀐 뒤 도착한 성공과 오류는 현재 자료에 반영하지 않는다', async () => {
  for (const boundary of ['identity', 'view', 'trip']) for (const failed of [false, true]) {
    let resolve, reject;
    const f = fixture(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
    const loading = f.ui.loadResource('tasks');
    if (boundary === 'trip') f.state.trip = {id: 'other'};
    else f.clock[boundary]++;
    f.state.tasks = [{id: 'new'}];
    f.state.resources = {};
    const renders = f.rendered.length;
    if (failed) reject(Object.assign(new Error('old'), {code: 'AUTH_EXPIRED'}));
    else resolve({tasks: [{id: 'old'}]});
    await loading;
    assert.equal(f.state.tasks[0].id, 'new');
    assert.equal(f.state.resources.tasks, undefined);
    assert.equal(f.rendered.length, renders);
  }
});

test('자료 하나가 실패해도 나머지 준비 자료를 표시하고 현재 만료만 처리한다', async () => {
  const f = fixture(async path => {
    if (path.endsWith('/tasks')) throw new Error('tasks unavailable');
    return {members: [{id: 'owner'}]};
  });
  await f.load({screen: 'prep', taskId: 'task'});
  assert.equal(f.state.resources.tasks.status, 'error');
  assert.equal(f.state.resources.members.status, 'ready');
  assert.equal(f.state.members[0].id, 'owner');
  assert.ok(f.rendered.includes('filter-reset'));
  f.clock.current = false;
  f.frames.forEach(callback => callback());
  assert.equal(f.focused.length, 0);
  const expired = fixture(async () => { throw Object.assign(new Error('expired'), {code: 'AUTH_EXPIRED'}); });
  await expired.ui.loadResource('members');
  assert.ok(expired.rendered.includes('expired'));
});

test('일정 진입은 선택 항목·직접 날짜·새 일정의 오늘 날짜와 장소 미지원을 구분한다', async () => {
  for (const [entryId, expected] of [['entry', '2030-01-03'], ['2030-01-04', '2030-01-04'], ['new', '2030-01-02']]) {
    const f = fixture(async () => ({entries: [{id: 'entry', day: '2030-01-03'}]}));
    f.state.itineraryEnabled = true;
    await f.load({screen: 'schedule', entryId});
    assert.equal(f.itineraryUI.day, expected);
    assert.equal(f.state.places.length, 0);
    assert.equal(f.calls.length, 1);
    assert.ok(f.rendered.includes('schedule'));
  }
});

test('일정 조회나 초점 대기 중 화면이 바뀌면 이전 화면을 다시 그리거나 초점을 옮기지 않는다', async () => {
  let finish;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  f.state.itineraryEnabled = true;
  const loading = f.load({screen: 'schedule', entryId: 'entry'});
  f.clock.current = false;
  finish({entries: [{id: 'entry', day: '2030-01-03'}]});
  await loading;
  assert.equal(f.state.itinerary, undefined);
  assert.equal(f.rendered.length, 0);
  const focused = fixture(async () => ({entries: [{id: 'entry', day: '2030-01-03'}]}));
  focused.state.itineraryEnabled = true;
  await focused.load({screen: 'schedule', entryId: 'entry'});
  focused.clock.current = false;
  focused.frames.forEach(callback => callback());
  assert.equal(focused.focused.length, 0);
});

test('지도는 선택 장소와 날짜만 열고 Google 미지원 때 추가 일정 조회를 하지 않는다', async () => {
  const f = fixture(async () => ({places: [{id: 'place'}]}));
  f.state.placesEnabled = f.state.itineraryEnabled = true;
  f.state.mapsEnabled = false;
  await f.load({screen: 'map', placeId: 'place', day: '2030-01-04'});
  assert.deepEqual(f.revealed, ['place']);
  assert.deepEqual(f.rendered, [['map', '2030-01-04']]);
  assert.equal(f.calls.length, 1);
  f.clock.current = false;
  f.frames.forEach(callback => callback());
  assert.equal(f.focused.length, 0);
});

test('예약 상세는 전용 모듈에 위임하고 미지원 일정·장소는 안내만 표시한다', async () => {
  const f = fixture();
  await f.load({screen: 'bookings', reservationId: 'reservation'});
  assert.equal(f.rendered[0][0], 'bookings');
  assert.equal(f.rendered[0][2].reservationId, 'reservation');
  await f.load({screen: 'schedule'});
  assert.match(f.content.innerHTML, /일정 저장을 지원하지/);
  await f.load({screen: 'map'});
  assert.match(f.content.innerHTML, /장소 저장을 지원하지/);
  assert.equal(f.calls.length, 0);
});

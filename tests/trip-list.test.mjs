import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
function fixture(response = async () => ({})) {
  const trip = {id: 'trip', name: '<제주 여행>', destination: '제주', role: 'admin', memberCount: 1,
    version: 7, archiveVersion: 3, archived: false, startDate: '2030-10-06', endDate: '2030-10-07'};
  const archived = {...trip, id: 'archive', name: '서울 여행', destination: '서울', archived: true};
  const state = {user: {id: 'owner', displayName: '모아'}, tripManagement: true, trips: [trip, archived]};
  const observed = {identity: 1, dialogs: [], calls: [], cleared: [], focus: 0, renders: 0};
  const input = {value: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; }, focus() { observed.focus++; }};
  const clear = {hidden: true, addEventListener(name, fn) { this.click = fn; }};
  const count = {}, results = {};
  const tabs = ['all', 'active', 'past', 'archive'].map(key => ({dataset: {filter: key}, span: {},
    setAttribute(name, value) { this[name] = value; }, querySelector() { return this.span; }, focus() {}}));
  const content = {innerHTML: '', querySelectorAll: () => tabs, querySelector: selector => ({
    '#trip-query': input, '.trip-search button': clear, '.trip-count': count, '#trip-results': results,
  }[selector] || tabs.find(tab => tab['aria-pressed'] === 'true'))};
  const context = {location: {hash: '#trips'}, FormData: class {constructor(form) { this.fields = form.fields; } get(name) { return this.fields[name] ?? null; }}};
  runInNewContext(read('presentation.js') + '\n' + read('trip-list.js'), context);
  const api = context.createYeomoaTripList({
    state, content, getIdentity: () => observed.identity,
    esc: context.YeomoaPresentation.esc, icon: context.YeomoaPresentation.icon,
    localToday: () => '2030-10-05', dateRange: () => '날짜', tripBadge: value => String(value),
    button: (action, label) => `<button data-action="${action}">${label}</button>`,
    empty: (title, description) => title + description, atlasLink: () => '',
    dialog: {close() { observed.calls.push('close'); }},
    showDialog: (title, html) => observed.dialogs.push({title, html}), formEnd: () => '',
    api: async (...args) => { observed.calls.push(args); return response(...args); },
    intentKey: (name, path, method, body) => JSON.stringify([name, path, method, body]),
    clearIntent: value => observed.cleared.push(value), setBusy: (form, busy) => { form.busy = busy; },
    toast: message => observed.calls.push(message), loadView: async () => observed.renders++, expired: () => false,
  });
  const error = {textContent: '', insertAdjacentHTML(position, html) { this.html = html; }};
  const form = kind => ({dataset: {id: trip.id, tripManage: kind}, fields: {name: '복제 여행', startDate: '2031-01-01'},
    isConnected: true, querySelector: () => error});
  return {api, state, trip, archived, input, clear, count, results, tabs, content, observed, context, form, error};
}

test('검색과 보관함 분류를 바꿔도 입력 노드를 유지하고 다른 분류 결과를 안내한다', () => {
  const f = fixture();
  f.api.render();
  assert.match(f.results.innerHTML, /&lt;제주 여행&gt;/);
  assert.doesNotMatch(f.results.innerHTML, /서울 여행/);
  f.input.value = '서울 여행';
  f.input.listeners.input();
  assert.match(f.results.innerHTML, /보관함에 일치하는 여행이 1개/);
  f.api.selectFilter('archive');
  assert.equal(f.content.querySelector('#trip-query'), f.input);
  assert.match(f.results.innerHTML, /서울 여행/);
  assert.equal(f.input.value, '서울 여행');
  f.clear.click();
  assert.equal(f.input.value, '');
  assert.equal(f.observed.focus, 1);
});

test('목록 초기화는 새 계정이나 빈 목록에 검색과 분류를 남기지 않는다', () => {
  const f = fixture();
  f.api.render();
  f.input.value = '서울';
  f.input.listeners.input();
  f.api.selectFilter('archive');
  f.api.reset();
  f.api.render();
  assert.match(f.content.innerHTML, /value=""/);
  assert.match(f.results.innerHTML, /제주/);
  assert.doesNotMatch(f.results.innerHTML, /서울 여행/);
  f.state.trips = [];
  f.api.render();
  assert.match(f.content.innerHTML, /아직 여행이 없어요/);
});

test('공동 여행에는 삭제를 제공하지 않고 복제 범위를 설명한다', () => {
  const f = fixture();
  f.api.manage({...f.trip, memberCount: 2});
  assert.doesNotMatch(f.observed.dialogs.at(-1).html, /data-kind="delete"/);
  const before = f.observed.dialogs.length;
  f.api.manage({...f.trip, memberCount: 2}, 'delete');
  assert.equal(f.observed.dialogs.length, before);
  f.api.manage(f.trip, 'copy');
  assert.match(f.observed.dialogs.at(-1).html, /예약과 파일, 경비, 방문 기록은 복사하지/);
  assert.match(f.observed.dialogs.at(-1).html, /&lt;제주 여행&gt; 복사본/);
});

test('보관은 개인 버전을 쓰고 복제는 여행 버전과 날짜를 보내 새 여행으로 이동한다', async () => {
  const f = fixture(async () => ({trip: {id: 'copy'}}));
  await f.api.save(f.form('archive'));
  const [path, request] = f.observed.calls[0];
  assert.equal(path, '/api/trips/trip/archive');
  assert.equal(JSON.stringify(request.body), '{"archived":true,"version":3}');
  assert.equal(f.observed.renders, 1);
  await f.api.save(f.form('copy'));
  const copy = f.observed.calls.find(call => Array.isArray(call) && call[0].endsWith('/copy'));
  assert.equal(copy[1].method, 'POST');
  assert.equal(JSON.stringify(copy[1].body), '{"version":7,"name":"복제 여행","startDate":"2031-01-01"}');
  assert.equal(f.context.location.hash, 'trip/copy/home');
});

test('네트워크 오류의 재시도는 같은 키를 쓰고 충돌은 입력과 버전을 유지한다', async () => {
  let calls = 0;
  const f = fixture(async () => {
    if (++calls === 1) throw Object.assign(new Error('network'), {code: 'NETWORK'});
    if (calls === 2) throw Object.assign(new Error('conflict'), {status: 409});
    return {};
  });
  const form = f.form('archive');
  await f.api.save(form);
  assert.equal(form.busy, false);
  assert.equal(f.error.textContent, 'network');
  assert.equal(f.observed.cleared.length, 0);
  await f.api.save(form);
  assert.match(f.error.html, /refresh-trips/);
  assert.equal(f.observed.calls[0][1].key, f.observed.calls[1][1].key);
  assert.equal(f.trip.archiveVersion, 3);
  await f.api.save(form);
  assert.deepEqual(f.observed.cleared, ['manage:trip:archive']);
});

test('계정이 바뀌거나 폼이 닫히면 이전 저장 응답으로 이동하거나 목록을 갱신하지 않는다', async () => {
  for (const detached of [false, true]) {
    let finish;
    const f = fixture(() => new Promise(resolve => { finish = resolve; }));
    const form = f.form('copy');
    const saving = f.api.save(form);
    if (detached) form.isConnected = false;
    else f.observed.identity++;
    finish({trip: {id: 'old'}});
    await saving;
    assert.equal(f.context.location.hash, '#trips');
    assert.equal(f.observed.cleared.length, 0);
    assert.equal(f.observed.renders, 0);
  }
});

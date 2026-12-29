import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
function fixture(response = async () => ({})) {
  const entries = new Map(), calls = [], notices = [], cleared = [], dialogs = [];
  const observed = {identity: 1, persisted: 0, closed: 0, loaded: 0, disposed: 0, mounted: 0, issued: 0, errors: []};
  const state = {trip: {id: 'trip', role: 'admin'}, mapsEnabled: true, places: [], itinerary: null};
  const error = {}, submit = {}, controls = [{disabled: false}, {disabled: false}];
  const form = {dataset: {tripId: 'trip', placeId: '', version: '3'}, isConnected: true,
    elements: {name: {value: '<장소>'}, category: {value: 'food'}, address: {value: '주소'}, googlePlaceId: {value: 'saved-id'}},
    querySelector: selector => selector === '.form-error' ? error : submit,
    querySelectorAll: selector => selector === 'input,select,button' ? [...controls, submit] : controls};
  const workspace = {hidden: false}, status = {}, route = {open: true}, panel = {
    querySelector: selector => selector.includes('workspace') ? workspace : status,
  };
  const content = {innerHTML: '', querySelector: selector => selector === '#google-map-panel' ? panel : selector === '.day-route' ? route : {}};
  const maps = {
    mount(element, options) { observed.mounted++; observed.options = options; return () => observed.disposed++; },
    dayRoute: () => ({}), routeHtml: () => '<route>',
  };
  const itineraryUI = {day: '2030-01-02', mode: 'auto', chooseInitialDay(day) { if (day) this.day = day; }};
  const context = {document: {querySelector: () => form}};
  runInNewContext(read('presentation.js') + '\n' + read('place-view.js'), context);
  const ui = context.createYeomoaPlaceView({
    state, content, placeWrites: {entries, persist() { observed.persisted++; }},
    getIdentity: () => observed.identity, getMaps: () => maps, canWrite: () => state.trip.role !== 'viewer',
    api: async (...args) => { calls.push(args); return response(...args); }, expired: error => observed.errors.push(error),
    toast: message => notices.push(message), button: (action, label) => `<button data-action="${action}">${label}</button>`,
    heading: () => '', esc: context.YeomoaPresentation.esc, icon: context.YeomoaPresentation.icon,
    atlasLink: () => '', tripHref: screen => '#trip/trip/' + screen, placeCategories: {food: '식당', other: '기타'},
    showDialog: (title, html) => dialogs.push({title, html}), closeDialog: () => observed.closed++, formEnd: () => '',
    setBusy: (form, busy) => { form.busy = busy; }, formError: (form, error) => observed.errors.push(error),
    focusRecovery: form => { observed.recovery = form; },
    intentKey: () => 'key-' + (++observed.issued), clearIntent: key => cleared.push(key), loadView: async () => observed.loaded++,
    itineraryUI, placeList: {mount() {}},
  });
  return {ui, state, form, entries, calls, notices, cleared, dialogs, observed, error, submit, controls, content, maps, itineraryUI, status, route};
}

test('장소 생성·수정·삭제의 메서드와 버전, Google 연결 포함 여부를 유지한다', async () => {
  for (const [id, operation, method] of [['', undefined, 'POST'], ['place', undefined, 'PUT'], ['place', 'delete', 'DELETE']]) {
    const f = fixture();
    f.form.dataset.placeId = id;
    await f.ui.save(f.form, operation);
    assert.equal(f.calls[0][1].method, method);
    assert.equal(f.calls[0][1].body.version, id ? 3 : undefined);
    assert.equal(f.calls[0][1].body.googlePlaceId, operation === 'delete' ? undefined : 'saved-id');
    assert.equal(f.entries.size, 0);
    assert.equal(f.observed.loaded, 1);
  }
  const disabled = fixture();
  disabled.state.mapsEnabled = false;
  await disabled.ui.save(disabled.form);
  assert.equal('googlePlaceId' in disabled.calls[0][1].body, false);
});

test('결과 불확실 후 재확인은 입력·작업 종류를 바꿔도 원래 본문과 키를 사용한다', async () => {
  let attempt = 0;
  const f = fixture(async () => { if (!attempt++) throw Object.assign(new Error('lost'), {code: 'NETWORK'}); });
  await f.ui.save(f.form);
  assert.equal(f.entries.size, 1);
  assert.equal(f.form.dataset.pending, 'true');
  assert.ok(f.controls.every(control => control.disabled));
  assert.match(f.submit.textContent, /같은 요청/);
  f.form.elements.name.value = '바꾼 이름';
  await f.ui.save(f.form, 'delete');
  assert.equal(f.calls[1][1].key, f.calls[0][1].key);
  assert.equal(f.calls[1][1].method, 'POST');
  assert.equal(f.calls[1][1].body.name, '<장소>');
  assert.deepEqual(f.cleared, ['place:trip:new']);
  assert.equal(f.entries.size, 0);
});

test('5xx와 시간 제한은 요청을 보존하고 권한·충돌 응답은 오류 처리로 넘긴다', async () => {
  for (const error of [{status: 503}, {code: 'REQUEST_TIMEOUT'}, {status: 403, code: 'READ_ONLY'}, {status: 409}]) {
    const f = fixture(async () => { throw Object.assign(new Error('synthetic'), error); });
    f.entries.set('place:trip:new', {key:'existing', path:'/api/trips/trip/places', method:'POST', body:{}, draft:{}});
    f.form.dataset.pending = 'true';
    await f.ui.save(f.form);
    const uncertain = error.status === 503 || error.code === 'REQUEST_TIMEOUT';
    assert.equal(f.entries.size, uncertain ? 1 : 0);
    assert.equal(f.observed.errors.length, uncertain ? 0 : 1);
    assert.equal(f.observed.recovery, uncertain ? f.form : undefined);
    if (!uncertain) {
      assert.equal(f.form.dataset.pending, 'false');
      assert.ok(f.controls.every(control => !control.disabled));
    }
  }
});

test('계정 변경 후 응답은 새 요청을 지우지 않고 닫힌 폼에는 화면 갱신을 하지 않는다', async () => {
  for (const changedAccount of [false, true]) {
    let finish;
    const f = fixture(() => new Promise(resolve => { finish = resolve; }));
    const saving = f.ui.save(f.form);
    if (changedAccount) {
      f.observed.identity++;
      f.entries.set('place:trip:new', {key: 'new-account'});
    } else f.form.isConnected = false;
    finish({});
    await saving;
    assert.equal(f.observed.loaded, 0);
    assert.equal(f.observed.closed, 0);
    assert.equal(f.notices.length, 0);
    assert.equal(f.entries.get('place:trip:new')?.key, changedAccount ? 'new-account' : undefined);
  }
});

test('장소 재시도 완료 순서와 무관하게 같은 키를 지키고 이전 결과 확인 폼에서 새로 저장하지 않는다', async () => {
  for (const alreadyDone of [true, false]) {
    const requests = [];
    const f = fixture(() => {
      const result = Promise.withResolvers();
      requests.push(result);
      return result.promise;
    });
    const initial = f.ui.save(f.form);
    f.form.isConnected = false;
    const form = {...f.form, isConnected:true, busy:false, dataset:{...f.form.dataset,pending:'true'}};
    const next = alreadyDone ? null : f.ui.save(form);
    requests[0].resolve({});
    await initial;
    if (alreadyDone) await f.ui.save(form);
    else {
      assert.equal(f.calls[0][1].key, f.calls[1][1].key);
      requests[1].resolve({});
      await next;
    }
    assert.equal(f.observed.issued, 1);
    assert.equal(f.observed.loaded, 1);
    assert.equal(form.busy, false);
    assert.equal(f.entries.size, 0);
  }
});

test('명시적 충돌 상태에서는 새 쓰기를 보내지 않고 최신 기준 선택을 안내한다', async () => {
  const f = fixture();
  f.form.dataset.conflict = 'true';
  await f.ui.save(f.form);
  assert.equal(f.calls.length, 0);
  assert.match(f.error.textContent, /저장 기준을 직접 선택/);
});

test('지도 갱신은 이전 인스턴스를 닫고 펼친 경로 상태와 새 날짜를 보존한다', () => {
  const f = fixture();
  f.state.itinerary = {entries: []};
  f.ui.render('2030-01-03');
  assert.equal(f.itineraryUI.day, '2030-01-03');
  assert.equal(f.observed.mounted, 1);
  f.ui.refresh();
  assert.equal(f.observed.disposed, 1);
  assert.equal(f.observed.mounted, 2);
  assert.equal(f.route.open, true);
  assert.match(f.status.textContent, /최신 장소/);
  f.ui.close(); f.ui.close();
  assert.equal(f.observed.disposed, 2);
});

test('재확인할 폼은 저장된 초안을 우선하며 Google 링크를 조용히 바꾸지 않는다', () => {
  const f = fixture();
  f.entries.set('place:trip:place', {draft: {name: '<초안>', googlePlaceId: 'old-link', version: 3}});
  f.ui.showForm('place', 'new-link');
  assert.match(f.dialogs.at(-1).html, /&lt;초안&gt;/);
  assert.match(f.dialogs.at(-1).html, /value="old-link"/);
  assert.doesNotMatch(f.dialogs.at(-1).html, /new-link/);
  assert.equal(f.form.dataset.pending, 'true');
});

test('목록의 재확인 안내는 현재 여행 요청만 표시하고 열람 권한을 구분한다', () => {
  const f = fixture();
  f.state.mapsEnabled = false;
  f.state.trip.role = 'viewer';
  f.entries.set('place:trip:new', {draft: {name: '<현재>'}});
  f.entries.set('place:other:new', {draft: {name: '다른 여행'}});
  f.ui.render();
  assert.match(f.content.innerHTML, /&lt;현재&gt;/);
  assert.doesNotMatch(f.content.innerHTML, /다른 여행/);
  assert.match(f.content.innerHTML, /열람 권한/);
  assert.equal(f.observed.mounted, 0);
});

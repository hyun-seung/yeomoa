import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
test('공통 제출은 작업 종류를 전달하고 중복 제출과 비활성 버튼을 건너뛴다', () => {
  const context = {}, listeners = {}, calls = [];
  runInNewContext(read('app-shell.js'), context);
  context.bindYeomoaActions({
    root: {addEventListener(name, fn) { listeners[name] = fn; }},
    forms: {task:(form, op) => calls.push(op)},
    accountForm: () => calls.push('account'), manageForm: () => calls.push('manage'),
    actions: {edit: (target, form) => calls.push(form.id)}, link: () => false,
    fallback: action => calls.push('other-' + action),
  });
  const form = {id:'task', dataset:{}};
  const confirmation = {hidden:true};
  const event = {target:form, submitter:{value:'delete',closest:()=>confirmation}, preventDefault() {}};
  listeners.submit(event);
  confirmation.hidden = false;
  listeners.submit(event);
  form.dataset.busy = 'true';
  listeners.submit(event);
  form.dataset = {account:'profile'};
  listeners.submit(event);
  form.dataset = {tripManage:'copy'};
  listeners.submit(event);
  const button = {disabled:true, dataset:{action:'edit'}, closest: () => form};
  const click = {target:{closest: () => button}};
  listeners.click(click);
  button.disabled = false;
  listeners.click(click);
  button.dataset.action = 'schedule';
  listeners.click(click);
  assert.deepEqual(calls, ['delete','account','manage','task','other-schedule']);
});
function fixture() {
  const elements = new Map(), intervals = new Map(), timeouts = new Map();
  const calls = {created: 0, reminders: [], navigation: [], refresh: 0}, state = {user: null, trip: null};
  let sequence = 0;
  const element = () => ({dataset: {}, hidden: false, innerHTML: '', textContent: '', classes: new Set(),
    setAttribute(name, value) { this[name] = value; },
    before(child) { elements.set('#' + child.id, child); }, after(child) { elements.set('#' + child.id, child); },
    replaceChildren() { this.innerHTML = ''; }});
  const profile = element(), ticket = element(), toast = element();
  toast.classList = {add: name => toast.classes.add(name), remove: name => toast.classes.delete(name)};
  elements.set('[data-action="account"]', profile);
  elements.set('#trip-ticket', ticket);
  elements.set('#toast', toast);
  const document = {title: '', body: {classList: {toggle(name, value) { calls.listView = value; }}},
    querySelector: selector => elements.get(selector), createElement() { calls.created++; return element(); }};
  const context = {document,
    setInterval(fn, delay) { assert.equal(delay, 60000); const id = ++sequence; intervals.set(id, fn); return id; },
    clearInterval: id => intervals.delete(id),
    setTimeout(fn, delay) { assert.equal(delay, 5000); const id = ++sequence; timeouts.set(id, fn); return id; },
    clearTimeout: id => timeouts.delete(id)};
  runInNewContext(read('presentation.js') + '\n' + read('app-shell.js'), context);
  const dialog = {open: false};
  const ui = context.createYeomoaAppShell({state, dialog,
    icon: context.YeomoaPresentation.icon, esc: context.YeomoaPresentation.esc,
    currentRoute: () => ({screen: 'map'}), travel: {navigation: screen => calls.navigation.push(screen)},
    homeUI: {ticket: () => '<ticket>'}, setReminders: value => calls.reminders.push(value),
    refreshAlerts: () => calls.refresh++});
  return {ui, state, dialog, document, elements, profile, ticket, toast, calls, intervals, timeouts};
}

test('익명 화면은 계정·기기 저장·알림을 숨기고 여행 밖 리마인더를 정리한다', () => {
  const f = fixture();
  f.ui.render();
  assert.equal(f.document.title, 'Yeomoa · 내 여행');
  assert.equal(f.profile.hidden, true);
  assert.equal(f.profile.innerHTML, '');
  assert.equal(f.elements.get('#save-offline-trip').hidden, true);
  assert.equal(f.elements.get('#trip-alerts').hidden, true);
  assert.equal(f.calls.listView, true);
  assert.deepEqual(f.calls.reminders, [null]);
  assert.equal(f.intervals.size, 0);
});

test('공통 요소를 중복 생성하지 않고 현재 여행 제목·저장 주소·아바타를 표시한다', () => {
  const f = fixture();
  f.ui.render();
  f.state.user = {displayName: '<모아>'};
  f.state.trip = {id: 'trip', name: '가상', unreadCount: 100};
  f.state.changeAlerts = true;
  f.ui.render();
  f.ui.render();
  assert.equal(f.calls.created, 2);
  assert.equal(f.document.title, 'Yeomoa · 장소');
  assert.equal(f.calls.listView, false);
  assert.match(f.profile.innerHTML, /&lt;/);
  assert.equal(f.elements.get('#save-offline-trip').href, '/offline.html#save/trip');
  assert.match(f.elements.get('#trip-alerts').innerHTML, /99\+/);
  assert.equal(f.elements.get('#trip-alerts')['aria-label'], '읽지 않은 변경 100건');
});

test('반복 렌더에서도 조회 타이머는 하나이며 로그아웃·기능 해제 때 중지된다', () => {
  const f = fixture();
  f.state.user = {displayName: '모아'};
  f.state.changeAlerts = true;
  f.ui.render(); f.ui.render();
  assert.equal(f.intervals.size, 1);
  f.intervals.values().next().value();
  assert.equal(f.calls.refresh, 1);
  f.state.user = null;
  f.ui.render();
  assert.equal(f.intervals.size, 0);
  f.state.user = {displayName: '새 계정'};
  f.ui.render();
  assert.equal(f.intervals.size, 1);
  f.state.changeAlerts = false;
  f.ui.render();
  assert.equal(f.intervals.size, 0);
});

test('읽지 않은 건수는 유효한 정수만 반영하고 대화상자 중에는 안내하지 않는다', () => {
  const f = fixture();
  f.state.user = {displayName: '모아'};
  f.state.trip = {id: 'trip', unreadCount: 1};
  f.state.changeAlerts = true;
  f.ui.render();
  for (const invalid of [-1, NaN, 1.5, Infinity, '2']) f.ui.applyUnread(invalid, true);
  assert.equal(f.state.trip.unreadCount, 1);
  assert.equal(f.timeouts.size, 0);
  f.ui.applyUnread(2, true);
  assert.match(f.toast.textContent, /새 변경/);
  assert.equal(f.timeouts.size, 1);
  const currentTimer = f.timeouts.keys().next().value;
  f.dialog.open = true;
  f.ui.applyUnread(3, true);
  assert.equal(f.state.trip.unreadCount, 3);
  assert.equal(f.timeouts.keys().next().value, currentTimer);
  f.ui.applyUnread(0);
  assert.equal(f.elements.get('#trip-alerts').title, '변경 알림');
  assert.equal(f.ui.tripBadge(0), '');
  assert.match(f.ui.tripBadge(3), /새 변경 3건/);
});

test('새 안내 메시지는 이전 닫기 예약을 취소하고 HTML 대신 텍스트로 표시한다', () => {
  const f = fixture();
  f.ui.toast('first');
  const first = f.timeouts.keys().next().value;
  f.ui.toast('<b>second</b>');
  assert.equal(f.timeouts.has(first), false);
  assert.equal(f.timeouts.size, 1);
  assert.equal(f.toast.textContent, '<b>second</b>');
  assert.equal(f.toast.innerHTML, '');
  assert.equal(f.toast.classes.has('visible'), true);
  f.timeouts.values().next().value();
  assert.equal(f.toast.classes.has('visible'), false);
});

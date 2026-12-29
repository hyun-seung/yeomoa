import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function fixture() {
  const state = {user: {id: 'me'}, trip: {role: 'admin'}, members: [{id: 'me', displayName: '<동행>'}],
    tasks: ['todo', 'progress', 'done', 'na', 'todo', 'done'].map((status, index) => ({
      id: 'task-' + index, name: '준비 ' + index, status, scope: 'shared', assigneeId: 'me',
    })), completion: {done: 2, total: 5, percent: 40},
    resources: {tasks: {status: 'ready', templates: [{id: 'basic'}]}, members: {status: 'ready'}}};
  const route = {screen: 'prep'}, focused = [], summaries = [], ticket = {};
  const content = {innerHTML: '', querySelector: selector => ({focus: () => focused.push(selector)})};
  const context = {document: {querySelector: () => ticket}};
  for (const name of ['presentation.js', 'preparation.js', 'trip-view.js']) {
    runInNewContext(readFileSync(new URL('../public/' + name, import.meta.url), 'utf8'), context);
  }
  const {icon, esc} = context.YeomoaPresentation;
  const canWrite = () => state.trip.role !== 'viewer';
  const button = (action, label) => `<button data-action="${action}">${label}</button>`;
  const preparation = context.createYeomoaPreparation({state, canWrite});
  const ui = context.createYeomoaTripView({state, content, currentRoute: () => route, canWrite,
    heading: (key, title, description, actions) => '<h1>' + title + '</h1>' + actions,
    empty: title => '<empty>' + title + '</empty>', button, deadlineSettings: () => '<deadlines>',
    homeUI: {ticket: () => '<ticket>', summary: data => { summaries.push(data); return '<summary>' + data.taskList; }},
    preparation, icon, esc});
  const ids = () => [...content.innerHTML.matchAll(/<li[^>]* id="task-([^"]+)"/g)].map(match => match[1]);
  return {ui, state, route, content, focused, summaries, ticket, ids};
}

test('준비 목록은 네 상태를 구분하고 선택 필터에 초점을 돌려준다', () => {
  const f = fixture();
  f.ui.render();
  assert.equal(f.ids().length, 6);
  assert.equal(f.ticket.innerHTML, '<ticket>');
  for (const [status, expected] of [['todo', ['task-0', 'task-4']], ['progress', ['task-1']], ['done', ['task-2', 'task-5']], ['na', ['task-3']]]) {
    f.ui.selectFilter(status);
    assert.deepEqual(f.ids(), expected);
    assert.match(f.content.innerHTML, new RegExp(`data-value="${status}" aria-pressed="true"`));
    assert.equal(f.focused.at(-1), `[data-value="${status}"]`);
  }
});

test('요약은 준비 필터와 무관하게 앞 다섯 항목과 실제 전체 준비율을 전달한다', () => {
  const f = fixture();
  f.ui.selectFilter('done');
  f.route.screen = 'home';
  f.ui.render();
  assert.deepEqual(f.ids(), ['task-0', 'task-1', 'task-2', 'task-3', 'task-4']);
  assert.match(f.summaries.at(-1).progress, /value="40"/);
  assert.match(f.summaries.at(-1).templates, /task-templates/);
});

test('담당 표시 토글은 재렌더링 후 유지되고 필터만 초기화해도 보존된다', () => {
  const f = fixture();
  f.ui.toggleOwners();
  assert.match(f.content.innerHTML, /&lt;동행&gt; 담당/);
  assert.equal(f.focused.at(-1), '[data-action="owners"]');
  f.ui.selectFilter('done');
  f.ui.resetFilter();
  f.ui.render();
  assert.equal(f.ids().length, 6);
  assert.match(f.content.innerHTML, /data-action="owners" aria-pressed="true"/);
  f.ui.reset();
  f.ui.render();
  assert.equal(f.ids().length, 6);
  assert.doesNotMatch(f.content.innerHTML, /owner-tag/);
  assert.match(f.content.innerHTML, /data-action="owners" aria-pressed="false"/);
});

test('준비 로딩·오류 때 이전 항목과 준비율을 숨기고 실패 메시지를 이스케이프한다', () => {
  const f = fixture();
  for (const resource of [{status: 'loading'}, {status: 'error', message: '<img src=x>'}]) {
    f.state.resources.tasks = resource;
    f.ui.render();
    assert.equal(f.ids().length, 0);
    assert.doesNotMatch(f.content.innerHTML, /<progress|task-templates/);
    assert.match(f.content.innerHTML, /role="status"/);
  }
  assert.match(f.content.innerHTML, /&lt;img src=x&gt;/);
  assert.match(f.content.innerHTML, /data-resource="tasks"/);
  f.route.screen = 'home';
  f.ui.render();
  assert.equal(f.summaries.at(-1).progress, '');
  assert.match(f.summaries.at(-1).taskList, /준비 다시 불러오기/);
});

test('동행 조회의 부분 실패는 정상 준비 목록을 가리지 않는다', () => {
  const f = fixture();
  f.state.resources.members = {status: 'error', message: '동행 오류'};
  f.ui.render();
  assert.equal(f.ids().length, 6);
  assert.match(f.content.innerHTML, /data-resource="members"/);
  assert.match(f.content.innerHTML, /value="40"/);
  assert.equal(f.ui.resourceMessage('missing', '없음'), '');
  assert.equal(f.ui.resourceMessage('tasks', '준비'), '');
});

test('빈 여행과 필터에 맞는 항목 없음은 다른 안내를 표시한다', () => {
  const f = fixture();
  f.state.tasks = [{id: 'only', name: '한 항목', status: 'todo', scope: 'shared'}];
  f.ui.selectFilter('done');
  assert.match(f.content.innerHTML, /이 상태의 항목은 없어요/);
  f.state.tasks = [];
  f.ui.render();
  assert.match(f.content.innerHTML, /준비할 일을 추가해 보세요/);
});

test('열람자는 목록을 읽을 수 있고 쓰기·템플릿 버튼은 보이지 않는다', () => {
  const f = fixture();
  f.state.trip.role = 'viewer';
  f.ui.render();
  assert.equal(f.ids().length, 6);
  assert.match(f.content.innerHTML, /열람 권한/);
  assert.doesNotMatch(f.content.innerHTML, /data-action="(?:add-task|edit-task|task-templates)"/);
  assert.equal((f.content.innerHTML.match(/aria-pressed="(?:true|false)" disabled/g) || []).length, 6);
  f.route.screen = 'home';
  f.ui.render();
  assert.equal(f.summaries.at(-1).templates, '');
});

test('템플릿 미지원 서버에서도 수동 추가와 기존 항목을 표시한다', () => {
  const f = fixture();
  delete f.state.resources.tasks.templates;
  f.ui.render();
  assert.doesNotMatch(f.content.innerHTML, /task-templates/);
  assert.match(f.content.innerHTML, /data-action="add-task"/);
  assert.equal(f.ids().length, 6);
});

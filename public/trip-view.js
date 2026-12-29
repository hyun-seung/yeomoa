globalThis.createYeomoaTripView = ({
  state, content, currentRoute, canWrite, heading, empty, button, deadlineSettings,
  homeUI, preparation, icon, esc,
}) => {
  const {statusNames, progressBlock, taskRow} = preparation;
  let filter = 'all';
  let showOwners = false;

  function resourceMessage(name, label) {
    const resource = state.resources[name];
    if (!resource || resource.status === 'ready') return '';
    return resource.status === 'loading'
      ? `<p class="resource-status" role="status">${label} 불러오는 중이에요.</p>`
      : `<div class="resource-status resource-error" role="status"><p>${label} 불러오기에 실패했어요. ${esc(resource.message)}</p><button type="button" class="text-link" data-action="retry-resource" data-resource="${name}">${label} 다시 불러오기 ${icon('arrow')}</button></div>`;
  }

  function render() {
    document.querySelector('#trip-ticket').innerHTML = homeUI.ticket();
    const prep = currentRoute().screen === 'prep';
    const tasks = prep
      ? state.tasks.filter(task => filter === 'all' || task.status === filter)
      : state.tasks.slice(0, 5);
    const ready = state.resources.tasks?.status === 'ready';
    const readOnly = !canWrite()
      ? '<p class="notice">열람 권한으로 보고 있어요. 여행과 공동 정보는 변경할 수 없어요.</p>' : '';
    const taskList = resourceMessage('tasks', '준비') + (ready
      ? (tasks.length
        ? `<ul class="tasks">${tasks.map(task => taskRow(task, showOwners)).join('')}</ul>`
        : empty(state.tasks.length ? '이 상태의 항목은 없어요.' : '준비할 일을 추가해 보세요.', '담당자를 정하지 않아도 추가할 수 있어요.'))
      : '');
    const templates = ready && canWrite() && state.resources.tasks.templates?.length
      ? button('task-templates', icon('prep') + '템플릿', 'secondary') : '';

    if (prep) {
      const actions = canWrite()
        ? `<div class="prep-actions">${templates}${button('add-task', icon('plus') + '할 일 추가')}</div>` : '';
      const filters = [['all', '전체'], ...Object.entries(statusNames)]
        .map(([value, label]) => `<button class="chip" type="button" data-action="filter" data-value="${value}" aria-pressed="${filter === value}">${label}</button>`).join('');
      content.innerHTML = heading('', '출발 전 할 일', '필요한 것만 적고, 끝낸 일은 체크하세요.', actions)
        + readOnly + deadlineSettings()
        + `<section class="panel focus">${ready ? progressBlock() : ''}<div class="prep-toolbar"><div class="filter-row" aria-label="준비 상태 필터">${filters}</div><button class="secondary" type="button" data-action="owners" aria-pressed="${showOwners}">${icon('people')}담당 ${showOwners ? '숨기기' : '보기'}</button></div>${resourceMessage('members', '동행')}${taskList}<p class="hint">내가 볼 수 있는 항목 기준 · ‘해당 없음’은 준비율에서 제외해요. 나만 보기 항목은 작성자만 볼 수 있어요.</p></section>`;
      return;
    }
    content.innerHTML = readOnly + homeUI.summary({
      taskList, templates, progress: ready ? progressBlock() : '',
    });
  }

  function resetFilter() { filter = 'all'; }
  function reset() {
    resetFilter();
    showOwners = false;
  }

  function selectFilter(value) {
    filter = value;
    render();
    content.querySelector(`[data-value="${filter}"]`)?.focus();
  }

  function toggleOwners() {
    showOwners = !showOwners;
    render();
    content.querySelector('[data-action="owners"]')?.focus();
  }

  return Object.freeze({render, resourceMessage, reset, resetFilter, selectFilter, toggleOwners});
};

'use strict';

globalThis.createYeomoaTripForms = ({
  state, dialog, getIdentity, currentRoute, api, intentKey, clearIntent,
  showDialog, closeDialog, formEnd, setBusy, formError, expired, toast,
  taskBody, resetTripSearch, resetTaskFilter, loadView,
}) => {
  const {esc} = globalThis.YeomoaPresentation;

  function showTripForm(editing = false) {
    const trip = editing ? state.trip : null;
    const dated = !!trip?.startDate;
    const dateAttributes = dated ? 'required' : 'disabled';
    showDialog(editing ? '여행 정보 수정' : '다음 여행을 시작해요.', `
      <p>이름과 목적지만 정하면 돼요. 날짜는 나중에 넣어도 괜찮아요.</p>
      <form id="trip-form" data-trip-id="${trip?.id || ''}" data-version="${trip?.version || ''}">
        <div class="form-fields">
          <label>여행 이름<input name="name" required maxlength="60" value="${esc(trip?.name)}" autocomplete="off"></label>
          <label>국가·도시<input name="destination" required maxlength="60" value="${esc(trip?.destination)}" autocomplete="off"></label>
          <label class="check-label"><input type="checkbox" name="undecided" ${dated ? '' : 'checked'}>날짜는 아직 미정이에요</label>
          <div class="date-fields" ${dated ? '' : 'hidden'}>
            <label>시작일<input type="date" name="startDate" value="${trip?.startDate || ''}" ${dateAttributes}></label>
            <label>종료일<input type="date" name="endDate" value="${trip?.endDate || ''}" ${dateAttributes}></label>
          </div>
        </div>
        ${formEnd(editing ? '수정 저장' : '여행 만들기')}
      </form>`);
  }

  function changeDates(field) {
    const fields = field.form.querySelector('.date-fields');
    fields.hidden = field.checked;
    for (const input of fields.querySelectorAll('input')) {
      input.disabled = field.checked;
      input.required = !field.checked;
    }
  }

  function tripBody(form) {
    const {name, destination, undecided, startDate, endDate} = form.elements;
    return {
      name: name.value, destination: destination.value,
      startDate: undecided.checked ? null : startDate.value,
      endDate: undecided.checked ? null : endDate.value,
      ...(form.dataset.tripId ? {version: Number(form.dataset.version)} : {}),
    };
  }

  function writeRequest(form, operation) {
    const {tripId, taskId, version} = form.dataset;
    const isTrip = form.id === 'trip-form';
    const id = isTrip ? tripId : taskId;
    const collection = isTrip ? '/api/trips' : `/api/trips/${tripId}/tasks`;
    const path = id ? collection + '/' + id : collection;
    const method = operation === 'delete' ? 'DELETE' : id ? 'PUT' : 'POST';
    const body = method === 'DELETE' ? {version: Number(version)} : isTrip ? tripBody(form) : taskBody(form);
    const context = `${form.id}:${tripId || 'new'}:${taskId || 'new'}:${method}`;
    return {path, method, body, context};
  }

  async function save(form, operation) {
    const errorBox = form.querySelector('.form-error');
    if (form.dataset.conflict === 'true') {
      errorBox.textContent = '최신 내용을 확인하고 다시 저장할 준비를 선택해 주세요.';
      return;
    }
    const identity = getIdentity();
    const current = () => identity === getIdentity() && dialog.open && form.isConnected;
    const {path, method, body, context} = writeRequest(form, operation);
    const key = intentKey(context, path, method, body);
    setBusy(form, true);
    errorBox.textContent = '저장 중이에요…';
    let data;
    try {
      data = await api(path, {method, body, key});
    } catch (error) {
      if (!current()) return;
      setBusy(form, false);
      formError(form, error);
      return;
    }
    if (!current()) return;
    clearIntent(context);
    setBusy(form, false);
    closeDialog();
    toast(method === 'DELETE' ? '준비 항목을 삭제했어요.' : '저장했어요.');
    if (form.id === 'trip-form' && method === 'POST') {
      resetTripSearch();
      location.hash = `trip/${data.trip.id}/home`;
    } else await loadView();
  }

  function templateError(form, body, error) {
    const errorBox = form.querySelector('.form-error');
    if (body.personalId && (error.status === 404 || error.code === 'TEMPLATE_CHANGED')) {
      form.dataset.stale = 'true';
      errorBox.textContent = '템플릿이 바뀌었거나 더 이상 사용할 수 없어요. 내 템플릿 목록에서 다시 선택해 주세요.';
    } else if (error.code === 'DEPARTURE_CHANGED') {
      form.dataset.stale = 'true';
      errorBox.textContent = error.message + ' ';
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = '여행 새로고침';
      reload.className = 'secondary';
      reload.onclick = () => { closeDialog(); void loadView(true); };
      errorBox.append(reload);
    } else errorBox.textContent = error.message;
  }

  async function saveTemplate(form, body) {
    const id = form.dataset.tripId;
    const identity = getIdentity();
    const current = () => identity === getIdentity() && dialog.open && form.isConnected && state.trip?.id === id;
    const path = `/api/trips/${id}/task-templates`;
    const context = 'templates:' + id;
    const key = intentKey(context, path, 'POST', body);
    form.querySelector('.form-error').textContent = '';
    setBusy(form, true);
    let result;
    try {
      result = await api(path, {method: 'POST', key, body});
    } catch (error) {
      if (!current() || expired(error)) return;
      templateError(form, body, error);
      setBusy(form, false);
      return;
    }
    if (!current()) return;
    clearIntent(context);
    setBusy(form, false);
    closeDialog();
    resetTaskFilter();
    const {created, skipped} = result;
    toast(`준비 항목 ${created}개를 추가했어요.` + (skipped ? ` 이미 있는 ${skipped}개는 건너뛰었어요.` : ''));
    if (currentRoute().screen === 'home') location.hash = 'trip/' + id + '/prep';
    else await loadView(true);
  }

  return Object.freeze({showTripForm, changeDates, save, saveTemplate});
};

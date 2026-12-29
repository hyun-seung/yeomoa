'use strict';

globalThis.createYeomoaConflicts = ({
  state, dialog, getIdentity, currentRoute, api, setBusy, formError, historyAccessLost,
  placeCategories, statusNames, dateRange, button, reservationDetails, fileSize, latestPlan,
}) => {
  const {esc} = globalThis.YeomoaPresentation;

  function conflictPath(form) {
    const {tripId, placeId, taskId, reservationId, fileId} = form.dataset;
    const trip = `/api/trips/${tripId}`;
    if (form.id === 'place-form') return `${trip}/places/${placeId}`;
    if (form.id === 'task-form') return `${trip}/tasks/${taskId}`;
    if (!reservationId) return trip;
    const booking = `${trip}/reservations/${reservationId}`;
    return fileId ? `${booking}/attachments/${fileId}` : booking;
  }

  function conflictDetails(data, item) {
    if (data.place) return `${esc(placeCategories[item.category])}<br>주소: ${esc(item.address || '미입력')}<br>Google Place ID: ${esc(item.googlePlaceId || '연결 없음')}`;
    if (data.reservation) return reservationDetails(item);
    if (data.attachment) return `${esc(item.mime)} · ${fileSize(item.size)}`;
    if (data.task) {
      const assignee = state.members.find(member => member.id === item.assigneeId);
      const scope = item.scope === 'private' ? '나만 보기' : '공동';
      return `${statusNames[item.status]} · ${item.dueDate || '기한 없음'} · ${scope}<br>담당: ${esc(assignee?.displayName || '지정 안 함')}`;
    }
    return `${esc(item.destination)}<br>${esc(dateRange(item))}`;
  }

  async function latest(form) {
    if (form.id === 'itinerary-form') return latestPlan(form);
    const identity = getIdentity();
    const current = () => identity === getIdentity() && dialog.open && form.isConnected;
    const path = conflictPath(form);
    setBusy(form, true);
    try {
      const data = await api(path);
      if (!current()) return;
      const item = data.place || data.task || data.trip || data.reservation || data.attachment;
      const box = form.querySelector('.conflict-box');
      const details = conflictDetails(data, item);
      // Only the explicit adopt-version action may replace the draft version.
      form.dataset.latestVersion = item.version;
      box.innerHTML = `<h3>최신 저장 내용 · 버전 ${item.version}</h3><p>${esc(item.title || item.name)}<br>${details}</p><p>입력 칸은 바꾸지 않았어요. 최신 내용을 참고해 직접 수정한 뒤 저장하세요. 삭제를 원하면 최신 내용을 확인하고 삭제를 다시 선택하세요.</p>${button('adopt-version','이 버전 기준으로 내 입력 저장 준비','secondary')}`;
      form.querySelector('.form-error').textContent = '';
    } catch (error) {
      if (!current()) return;
      if (form.id === 'trip-form' && [403, 404].includes(error.status) &&
          form.dataset.tripId === state.trip?.id && currentRoute().tripId === state.trip?.id) {
        return historyAccessLost();
      }
      formError(form, error);
    }
    finally { if (current()) setBusy(form, false); }
  }

  return Object.freeze({latest});
};

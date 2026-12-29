'use strict';

globalThis.createYeomoaDialogs = function({
  dialog, content, state, button, canWrite, expired, syncTemplateSubmit,
  discardHistory, onClose,
}) {
  const {esc} = globalThis.YeomoaPresentation;
  let opener;

  function showDialog(title, html) {
    discardHistory();
    if (!dialog.open) opener = document.activeElement;
    document.querySelector('#dialog-content').innerHTML = `<h2 id="dialog-title">${esc(title)}</h2>${html}`;
    if(!dialog.open)dialog.showModal();
  }
  function closeDialog() {
    if (dialog.querySelector('[data-busy="true"]')) return;
    discardHistory();
    dialog.close();
  }
  dialog.addEventListener('cancel', event => { if (dialog.querySelector('[data-busy="true"]')) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    // A quick-add link can reopen this dialog before the previous close event is delivered.
    if (dialog.open) return;
    discardHistory();
    onClose();
    if (opener?.isConnected) opener.focus();
    else content.focus({preventScroll:true});
    document.querySelector('#dialog-content').replaceChildren();
  });

  const formEnd = (submitLabel, extra='') => `<p class="form-error" role="alert"></p><div class="conflict-box" hidden></div><div class="dialog-actions">${extra}${button('close','취소','secondary')}<button class="primary" type="submit">${submitLabel}</button></div>`;

  function syncRoleForm(form) {
    if(form.id==='template-form')return syncTemplateSubmit(form);
    if(!form.dataset.tripId || form.dataset.tripId!==state.trip?.id || !['trip-form','task-form','reservation-form','place-form','itinerary-form','file-delete-form'].includes(form.id))return;
    form.querySelectorAll('button[type="submit"]').forEach(control=>{
      if(!canWrite()) {control.dataset.roleBlocked='true';control.disabled=true;}
      else if(control.dataset.roleBlocked==='true') {delete control.dataset.roleBlocked;control.disabled=form.dataset.busy==='true';}
    });
  }
  function setBusy(form, busy) {
    form.dataset.busy = String(busy);
    form.setAttribute('aria-busy', String(busy));
    form.querySelectorAll('button,input,select,textarea').forEach(element => {
      if (busy) { element.dataset.wasDisabled = String(element.disabled); element.disabled = true; }
      else element.disabled = element.dataset.wasDisabled === 'true';
    });
    form.querySelector('button[type="submit"]')?.classList.toggle('saving', busy);
    syncRoleForm(form);
  }

  function formError(form, error) {
    form.querySelector('.form-error').textContent = error.message;
    expired(error);
    if (error.code === 'VERSION_CONFLICT') {
      form.dataset.conflict = 'true';
      const box = form.querySelector('.conflict-box');
      box.hidden = false;
      box.innerHTML = `<p>입력은 유지했어요. 최신 내용을 확인한 뒤 내 입력을 다시 저장할지 선택해 주세요.</p>${button('latest','최신 저장 내용 확인','secondary')}`;
    }
  }

  function confirmDelete(target, form) {
    form.querySelector('.delete-confirm').hidden = false;
    form.querySelector('[name="operation"]').focus();
  }

  function adoptVersion(target, form) {
    if (!form.dataset.latestVersion) return;
    form.dataset.version = form.dataset.latestVersion;
    form.dataset.conflict = 'false';
    if (form.id === 'place-form') form.querySelector('.delete-confirm').hidden = true;
    form.querySelector('.conflict-box').innerHTML = '<p>최신 버전을 기준으로 준비했어요. 입력을 확인하고 저장 또는 삭제를 직접 선택해 주세요.</p>';
    form.querySelector('input:not([disabled])')?.focus();
  }

  return {
    actions: {
      close: closeDialog,
      'delete-task': confirmDelete,
      'delete-place': confirmDelete,
      'cancel-delete': (target, form) => {
        form.querySelector('.delete-confirm').hidden = true;
        form.querySelector('[data-action="delete-task"],[data-action="delete-place"],[data-action="delete-plan"]')?.focus();
      },
      'adopt-version': adoptVersion,
    },
    showDialog, closeDialog, formEnd, setBusy, formError, syncRoleForm,
    getOpener: () => opener,
    rememberOpener: element => { opener = element; },
  };
};

globalThis.createYeomoaAccount = ({
  state, dialog, getIdentity, esc, icon, button, showDialog, formEnd, api, intentKey,
  clearIntent, setBusy, toast, loadView, notify, clearIdentity, auth,
  renderShell, renderAuth, clearOfflineData, expired,
}) => {
  function accountMenu() {
    const user = state.user;
    const identity = `<div class="account-heading"><span class="avatar">${esc(Array.from(user.displayName)[0])}</span>
    <div><strong>${esc(user.displayName)}</strong><small>${esc(user.username)}</small></div></div>`;
    const options = state.accountEnabled ? `<div class="manage-options">
    ${button('profile-edit',icon('edit')+'표시 이름 수정'+icon('right'),'manage-row')}
    ${button('password-edit',icon('lock')+'비밀번호 변경'+icon('right'),'manage-row')}
  </div>` : '';
    showDialog('내 계정',identity+options+`<div class="dialog-actions"><a class="secondary" href="#trips" data-action="close">내 여행</a>
    ${state.trip?button('people','동행 관리','secondary'):''}${button('logout','로그아웃','primary')}</div>
    ${state.accountEnabled?button('withdraw-preview','회원 탈퇴','withdraw-link'):''}`);
  }

  const currentPassword = '<label>현재 비밀번호<input name="currentPassword" type="password" autocomplete="current-password" required minlength="10" maxlength="128"></label>';
  function accountForm(kind) {
    const profile = kind === 'profile';
    const title = profile ? '표시 이름 수정' : '비밀번호 변경';
    const intro = profile ? '동행자와 함께 보는 화면에 표시돼요. 로그인 아이디는 그대로 유지됩니다.' :
      '변경하면 이 기기를 포함한 모든 기기에서 로그아웃돼요. 이 브라우저의 오프라인 저장본도 지워져요.';
    const fields = profile ? `<label>표시 이름<input name="displayName" value="${esc(state.user.displayName)}" autocomplete="nickname" maxlength="30" required></label>` :
      currentPassword+`<label>새 비밀번호<input name="newPassword" type="password" required minlength="10" maxlength="128" autocomplete="new-password" placeholder="10~128자"></label>
      <label>새 비밀번호 확인<input name="repeat" type="password" required minlength="10" maxlength="128" autocomplete="new-password"></label>`;
    showDialog(title,`<p>${intro}</p><form data-account="${kind}" data-version="${state.user.accountVersion}">
    <div class="form-fields">${fields}</div>${formEnd(profile?'이름 저장':'변경하고 로그아웃')}</form>`);
  }

  async function withdrawalPreview() {
    showDialog('회원 탈퇴','<p id="withdraw-loading" role="status">여행과 동행자를 확인하고 있어요.</p>');
    const loading = dialog.querySelector('#withdraw-loading');
    try {
      const {user,managed} = await api('/api/account');
      if (!loading.isConnected || !dialog.open || state.user?.id!==user.id) return;
      const solo = managed.filter(t=>!t.others.length);
      const shared = managed.filter(t=>t.others.length);
      const successors = members => {
        const names = new Map();
        for (const m of members) names.set(m.displayName,(names.get(m.displayName)||0)+1);
        return members.map(m=>{
          const suffix = names.get(m.displayName)>1?' · '+m.id.slice(0,6):'';
          return `<option value="${esc(m.id)}">${esc(m.displayName+suffix)}</option>`;
        }).join('');
      };
      const handover = shared.map(t=>`<label>${esc(t.name)} · 새 관리자
      <select data-handover="${esc(t.id)}" required><option value="">동행자 선택</option>
      ${successors(t.others)}</select></label>`).join('');
      showDialog('회원 탈퇴',`<p>아이디와 비밀번호, 개인 준비 항목과 방문 기록, 이 브라우저의 오프라인 저장본을 삭제하고 모든 기기에서 로그아웃해요. 탈퇴 후에는 복구할 수 없어요.</p>
      <p>공동 여행의 예약·파일·일정·정산은 남고 이름은 ‘탈퇴한 동행’으로 바뀌어요. 다른 기기의 오프라인 사본은 직접 삭제해 주세요.</p>
      <form data-account="withdraw" data-version="${user.accountVersion}" class="destructive">
        <div class="form-fields">${shared.length?'<p class="hint">탈퇴 후 각 여행의 동행자와 초대를 관리할 사람을 선택해 주세요.</p>':''}${handover}
          ${solo.length?`<div class="delete-warning"><b>함께 삭제되는 나만의 여행 ${solo.length}개</b>
              <ul>${solo.map(t=>`<li>${esc(t.name)}</li>`).join('')}</ul>
              <label class="check-label"><input type="checkbox" required>여행과 예약 파일, 경비 기록을 모두 삭제합니다.</label></div>`:''}
          ${currentPassword}
          <label>확인을 위해 ‘회원 탈퇴’를 입력해 주세요<input name="confirm" autocomplete="off" required></label>
        </div>${formEnd('영구 탈퇴')}</form>`);
      dialog.querySelector('[data-account]').managed = managed;
    } catch(error) {
      if (loading.isConnected && !expired(error)) loading.textContent=error.message;
    }
  }

  async function saveAccount(form) {
    const kind = form.dataset.account;
    const identity = getIdentity();
    const fields = new FormData(form);
    const errorBox = form.querySelector('.form-error');
    const body = { version:Number(form.dataset.version) };
    if (kind==='profile') body.displayName = fields.get('displayName');
    else {
      body.currentPassword = fields.get('currentPassword');
      if (kind==='password') {
        body.newPassword = fields.get('newPassword');
        if (body.newPassword!==fields.get('repeat')) {
          errorBox.textContent='새 비밀번호가 서로 달라요.';
          form.elements.repeat.focus();
          return;
        }
      } else {
        body.confirm = fields.get('confirm');
        if (body.confirm!=='회원 탈퇴') { errorBox.textContent='회원 탈퇴를 정확히 입력해 주세요.';return; }
        const choices = new Map([...form.querySelectorAll('[data-handover]')].map(el=>[el.dataset.handover,el.value]));
        body.managed = form.managed.map(t=>({id:t.id,version:t.version,successor:choices.get(t.id)??null}));
      }
    }
    const path = kind==='withdraw'?'/api/account':'/api/account/'+kind;
    // Secret inputs must never become intent signatures or persistent retry records.
    const key = kind==='profile' ? intentKey('profile',path,'PUT',body) : undefined;
    setBusy(form,true);
    errorBox.textContent='';
    try {
      const result=await api(path,{method:kind==='withdraw'?'DELETE':'PUT',body,key});
      if (identity!==getIdentity()) return;
      if (kind==='profile') {
        clearIntent('profile');
        state.user=result.user;
        if (form.isConnected) dialog.close();
        toast('표시 이름을 변경했어요.');
        await loadView();
      } else {
        notify();
        clearIdentity(false);
        auth.mode='login';
        auth.notice=kind==='withdraw'?'탈퇴가 완료됐어요.':'비밀번호를 변경했어요. 새 비밀번호로 로그인해 주세요.';
        history.replaceState(null,'','#trips');
        renderShell();
        renderAuth();
        await clearOfflineData();
      }
    } catch(error) {
      if(identity!==getIdentity() || !form.isConnected || expired(error)) return;
      setBusy(form,false);
      if (error.status===409) {
        errorBox.innerHTML='계정이나 여행 정보가 바뀌었어요. 최신 내용을 확인한 뒤 다시 진행해 주세요. '+button('refresh-account','최신 정보 확인','secondary');
      } else if (kind==='withdraw' && error.status===413) {
        errorBox.textContent='관리 중인 여행의 인계 정보가 요청 크기 제한(16KB)을 넘었어요. 탈퇴가 처리되지 않았어요. 운영자에게 문의해 주세요.';
      } else if ((error.code==='NETWORK' || error.status===408 || error.status>=500) && kind!=='profile') {
        errorBox.innerHTML='변경 결과를 확인하지 못했어요. 로그인 상태를 다시 확인해 주세요. '+button('refresh-account','상태 확인','secondary');
      } else errorBox.textContent=error.message;
    } finally {
      form.querySelectorAll('input[type=password]').forEach(el=>el.value='');
    }
  }

  return Object.freeze({menu: accountMenu, form: accountForm, preview: withdrawalPreview, save: saveAccount});
};

globalThis.createYeomoaAuth = ({
  state, content, dialog, heading, button, esc, api, setBusy,
  notify, clearOfflineData, clearIdentity, applySession, loadView, expired, toast,
}) => {
  const ui = {mode: 'login', notice: ''};
  function render() {
    const register = ui.mode === 'register';
    content.innerHTML = heading('TRAVEL, SIMPLIFIED.', '함께 떠날 준비를 시작해요.', 'Yeomoa 계정으로 여행·준비·예약·장소를 모아 보세요.') +
      `<section class="panel auth-panel"><h2>${register ? '회원가입' : '로그인'}</h2><p class="hint">이 서버에서 사용하는 계정이에요. 비밀번호 찾기·이메일 인증은 제공하지 않아요.</p>${ui.notice ? `<p class="notice" role="status">${esc(ui.notice)}</p>` : ''}
      <form id="auth-form"><div class="form-fields">${register ? '<label>표시 이름<input name="displayName" required maxlength="30" autocomplete="nickname"></label>' : ''}
      <label>아이디<input name="username" required minlength="3" maxlength="40" pattern="(?:[a-zA-Z0-9_]|-)+" autocomplete="username" autocapitalize="none" spellcheck="false" aria-describedby="username-hint"></label><small id="username-hint">영문·숫자·밑줄·하이픈 3~40자</small>
      <label>비밀번호<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="${register ? 'new-password' : 'current-password'}" aria-describedby="password-hint"></label><small id="password-hint">10~128자</small></div>
      <p class="form-error" role="alert"></p><div class="dialog-actions"><button class="primary" type="submit">${register ? '가입하고 시작하기' : '로그인'}</button>${button('auth-switch', register ? '로그인으로' : '계정 만들기', 'secondary')}</div></form></section>`;
  }

  async function submit(form) {
    const registration = ui.mode === 'register';
    const body = {username:form.elements.username.value, password:form.elements.password.value,
      ...(registration ? {displayName:form.elements.displayName.value} : {})};
    setBusy(form, true);
    try {
      const session = await api('/api/session');
      state.csrf = session.csrf;
      const data = await api(registration ? '/api/register' : '/api/login', {method:'POST', body});
      notify();
      await clearOfflineData();
      clearIdentity(false);
      applySession(data);
      ui.mode = 'login';
      ui.notice = '';
      await loadView(true);
    } catch (error) {
      if (form.isConnected) { setBusy(form, false); form.querySelector('.form-error').textContent = error.message; }
    }
  }

  async function logout(target) {
    target.disabled = true;
    try {
      await clearOfflineData();
      await api('/api/logout', {method:'POST', body:{}});
      notify();
      clearIdentity(false);
      ui.notice = '로그아웃했어요.';
      if (dialog.open) dialog.close();
      location.hash = 'trips';
      await loadView(true);
    } catch (error) { expired(error); toast(error.message); }
    finally { target.disabled = false; }
  }
  function switchMode() {
    ui.mode = ui.mode === 'login' ? 'register' : 'login';
    ui.notice = '';
    render();
    content.querySelector('input')?.focus();
  }
  return Object.assign(ui, {render, submit, logout, switchMode});
};

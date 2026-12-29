// Bind once, even when the shell replaces the active screen or dialog.
globalThis.bindYeomoaActions = ({root, forms, accountForm, manageForm, actions, change, link, fallback}) => {
  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.busy === 'true' || event.submitter?.disabled) return;
    if (event.submitter?.value === 'delete' && event.submitter.closest('.delete-confirm')?.hidden) return;
    if (form.dataset.account) return accountForm(form);
    if (form.dataset.tripManage) return manageForm(form);
    if (Object.hasOwn(forms, form.id)) return forms[form.id](form, event.submitter?.value);
  });
  root.addEventListener('change', event => change(event.target));
  root.addEventListener('click', event => {
    if (link(event)) return;
    const target = event.target.closest('[data-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    const form = target.closest('form');
    if (Object.hasOwn(actions, action)) return actions[action](target, form);
    return fallback(action, target, form);
  });
};

globalThis.createYeomoaAppShell = ({
  state, dialog, icon, esc, currentRoute, travel, homeUI, setReminders, refreshAlerts,
}) => {
  let alertTimer;
  let toastTimer;
  function renderShell() {
    const trip=state.trip, screen=currentRoute().screen;
    if (state.changeAlerts && state.user) alertTimer??=setInterval(refreshAlerts,60000);
    else if (alertTimer) {clearInterval(alertTimer);alertTimer=null;}
    document.title=`Yeomoa · ${trip ? ({home:'여행 요약',prep:'준비',bookings:'예약',map:'장소',schedule:'일정'}[screen] || trip.name) : '내 여행'}`;
    document.body.classList.toggle('trip-list-view', !trip);
    travel.navigation(screen);
    document.querySelector('#trip-ticket').innerHTML=trip ? homeUI.ticket() : '';
    const profile=document.querySelector('[data-action="account"]');
    profile.hidden=!state.user;
    profile.setAttribute('aria-label', `${state.user?.displayName || ''} · 내 계정`);
    profile.innerHTML=state.user ? `<span class="avatar">${esc(Array.from(state.user.displayName)[0])}</span>${icon('down')}` : '';
    let offlineLink=document.querySelector('#save-offline-trip');
    if(!offlineLink){offlineLink=document.createElement('a');offlineLink.id='save-offline-trip';offlineLink.className='secondary';profile.before(offlineLink);}
    offlineLink.hidden=!trip;
    offlineLink.href=trip?'/offline.html#save/'+trip.id:'/offline.html';
    offlineLink.setAttribute('aria-label','기기에 저장');
    offlineLink.innerHTML=icon('download')+'<span>기기에 저장</span>';
    renderAlerts();
    if (!trip) setReminders(null);
  }

  function renderAlerts() {
    let bell=document.querySelector('#trip-alerts');
    if (!bell) {
      bell=document.createElement('button');
      bell.id='trip-alerts';
      bell.type='button';
      bell.dataset.action='alerts';
      document.querySelector('#save-offline-trip').after(bell);
    }
    bell.hidden=!state.trip || !state.changeAlerts;
    if (bell.hidden) {bell.replaceChildren();return;}
    const count=state.trip.unreadCount || 0;
    bell.title=count?'읽지 않은 변경 '+count+'건':'변경 알림';
    bell.setAttribute('aria-label',bell.title);
    bell.innerHTML=icon('bell')+(count?'<span>'+ (count>99?'99+':Number(count))+'</span>':'');
  }

  function applyUnread(count,announce=false) {
    if (!state.changeAlerts || !state.trip || !Number.isSafeInteger(count) || count<0) return;
    const previous=state.trip.unreadCount;
    state.trip.unreadCount=count;
    renderAlerts();
    if (announce && count>previous && !dialog.open) toast('동행자의 새 변경이 있어요. 상단 알림에서 확인해 주세요.');
  }

  function tripBadge(count) {
    return count>0?icon('bell')+' 새 변경 '+Number(count)+'건':'';
  }

  function toast(message) {
    const element = document.querySelector('#toast');
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 5000);
  }


  return Object.freeze({render: renderShell, applyUnread, tripBadge, toast});
};

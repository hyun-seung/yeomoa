globalThis.createYeomoaReminders = function(dependencies) {
  'use strict';
  const {state, tripHref, toast} = dependencies;
  const {icon, esc, localToday, shiftDay, taskDueLabel} = globalThis.YeomoaPresentation;
  const reminderOptions = new Map([[10,'10분 전'],[30,'30분 전'],[60,'1시간 전'],[180,'3시간 전'],[0,'끄기']]);
  const reminderKey = () => 'yeomoa-reminder-lead:' + state.user.id;
  const deadlineOptions = new Map([[1,'1일 전'],[3,'3일 전'],[0,'끄기']]);
  const deadlineKey = () => 'yeomoa-deadline-days:' + state.user.id;
  let deadlineDays = null;
  let reminderLead = null;
  let reminderWindow;

  function storedChoice(key, options, fallback) {
    try {
      const value = localStorage.getItem(key);
      if (value !== null && options.has(Number(value))) return Number(value);
    } catch {}
    return fallback;
  }

  function setReminders(data) {
    if (!data && !reminderWindow) return;
    reminderWindow = Array.isArray(data?.items) ? {...data, received:performance.now()} : null;
    if (reminderWindow) {
      reminderLead ??= storedChoice(reminderKey(),reminderOptions,30);
      deadlineDays ??= storedChoice(deadlineKey(),deadlineOptions,1);
    }
    renderReminders();
  }

  function reminderSettings() {
    if (!reminderWindow) return '';
    const options = [...reminderOptions].map(([value,label]) =>
      `<option value="${value}" ${value === reminderLead ? 'selected' : ''}>${label}</option>`).join('');
    return `<div class="reminder-settings">
      <div><label for="reminder-lead">${icon('clock')} 일정 리마인더</label>
        <p id="reminder-help">이 브라우저에서 여행을 열어 두면 다가오는 일정과 예약을 알려드려요.</p></div>
      <select id="reminder-lead" aria-describedby="reminder-help">${options}</select>
    </div>`;
  }

  function deadlineSettings() {
    if (!reminderWindow?.taskDeadlines) return '';
    const options = [...deadlineOptions].map(([value,label]) =>
      `<option value="${value}" ${value===deadlineDays?'selected':''}>${label}</option>`).join('');
    return `<div class="reminder-settings">
      <div><label for="deadline-days">${icon('bell')} 마감 알림</label>
      <p id="deadline-help">이 브라우저에서 여행을 열면 준비 마감일과 예약 취소 기한을 함께 알려드려요.</p></div>
      <select id="deadline-days" aria-describedby="deadline-help">${options}</select>
    </div>`;
  }

  function deadlineLinks(now) {
    if (!deadlineDays || !reminderWindow?.taskDeadlines) return [];
    const cancellations = reminderWindow.cancelDeadlines.filter(item =>
      item.at>now && item.at<=now+deadlineDays*86400000);
    const today = localToday();
    const last = shiftDay(today,deadlineDays);
    const tasks = reminderWindow.taskDeadlines.filter(task=>task.dueDate<=last);
    // Keep current tasks ahead of a backlog, and show the most recent overdue dates first.
    const ordered = [...tasks.filter(task=>task.dueDate>=today), ...tasks.filter(task=>task.dueDate<today).reverse()];
    // Compare calendar days on this device without inventing an hour for a task.
    // Stable sorting leaves timed cutoffs first on the same day.
    const links = cancellations.map(item=>{
      const date = new Date(item.at);
      const day = date.getFullYear()*10000 + (date.getMonth()+1)*100 + date.getDate();
      return {day,html:reminderLink(item,now)};
    });
    for (const task of ordered.slice(0,5)) {
      const day = task.dueDate<today ? Number.MAX_SAFE_INTEGER : Number(task.dueDate.replaceAll('-',''));
      const html = `<a class="reminder-link" data-edge="task" href="${tripHref('prep')}/${encodeURIComponent(task.id)}">
        <span>${icon('prep')}${taskDueLabel(task.dueDate,today)}</span>
        <div><strong>${esc(task.name)}</strong>
        <small>준비 · ${esc(task.dueDate)}까지${task.scope==='private'?' · 나만 보기':''}</small></div>
        ${icon('right')}</a>`;
      links.push({day,html});
    }
    return links.sort((a,b)=>a.day-b.day).map(link=>link.html);
  }

  function reminderLink(item,now) {
    const plan = item.kind === 'plan';
    const href = tripHref(plan ? 'schedule' : 'bookings') + '/' + encodeURIComponent(item.id);
    const labels = item.kind === 'stay' ? ['체크인','체크아웃'] :
      ['flight','transport'].includes(item.kind) ? ['출발','도착'] : ['시작','종료'];
    const label = item.edge==='cancel' ? '취소 기한' : plan ? '일정' : labels[item.edge === 'start' ? 0 : 1];
    const minutes = Math.ceil((item.at - now) / 60000);
    const time = minutes < 60 ? minutes+'분' : Math.floor(minutes/60)+'시간'+(minutes%60 ? ' '+minutes%60+'분' : '');
    return `<a class="reminder-link" data-edge="${esc(item.edge)}" href="${href}">
      <span>${icon('clock')}${time} 후</span>
      <div><strong>${esc(item.title)} · ${label}</strong>
      <small>${esc(item.local.slice(5).replace('T',' '))} 현지 · ${esc(item.zone)}</small></div>
      ${icon('right')}</a>`;
  }

  function renderReminders() {
    const active = reminderWindow && state.trip && navigator.onLine;
    const now = active && reminderWindow.checkedAt + (performance.now() - reminderWindow.received);
    const items = active && reminderLead
      ? reminderWindow.items.filter(item => item.at > now && item.at <= now + reminderLead * 60000) : [];
    renderReminderPanel('#reminders','다가오는 일정',items.map(item=>reminderLink(item,now)));
    renderReminderPanel('#deadlines','마감 알림',active ? deadlineLinks(now) : []);
  }

  function renderReminderPanel(selector,title,links) {
    const panel = document.querySelector(selector);
    if (!panel) return;
    panel.hidden = !links.length;
    if (!links.length) {panel.textContent='';return;}
    const expanded = panel.querySelector('details')?.open;
    const focused = panel.contains(document.activeElement) && document.activeElement;
    panel.innerHTML = links[0] + (links.length > 1
      ? `<details ${expanded?'open':''}><summary>${title} ${links.length-1}건 더 보기</summary>${links.slice(1).join('')}</details>` : '');
    if (focused) {
      const same = [...panel.querySelectorAll('a')].find(link =>
        link.href === focused.href && link.dataset.edge === focused.dataset.edge);
      (same || panel.querySelector('summary') || panel.querySelector('a')).focus({preventScroll:true});
    }
  }

  function reset() {
    reminderLead = null;
    deadlineDays = null;
    setReminders(null);
  }

  function change(target) {
    if (!state.user || !['reminder-lead', 'deadline-days'].includes(target.id)) return false;
    const deadline = target.id==='deadline-days';
    const value = Number(target.value);
    if (deadline) deadlineDays=value;
    else reminderLead=value;
    renderReminders();
    try { localStorage.setItem(deadline ? deadlineKey() : reminderKey(),String(value)); }
    catch { toast('설정을 저장할 수 없어 이번 탭에만 적용했어요.'); }
    return true;
  }

  return {
    setReminders, renderReminders, reminderSettings, deadlineSettings, reset, change,
    hasCancellations: () => !!reminderWindow?.cancelDeadlines,
  };
};

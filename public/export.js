(() => {
  'use strict';
  const {esc, icon} = YeomoaPresentation;
  const byId = id => document.getElementById(id);
  const sheet = byId('sheet'), notice = byId('notice'), printButton = byId('print');
  const options = document.querySelector('fieldset');
  const plans = byId('plans'), bookings = byId('bookings'), cancelled = byId('cancelled');
  const types = {flight:'항공', stay:'숙소', transport:'교통', tour:'투어', other:'기타'};
  const statuses = {confirmed:'예약 확정', pending:'예약 대기', cancelled:'예약 취소'};
  let data, active;

  function dayLabel(day) {
    if (!day) return '날짜 미정';
    const weekday = '일월화수목금토'[new Date(day + 'T12:00:00Z').getUTCDay()];
    return day.replaceAll('-', '.') + ' (' + weekday + ')';
  }

  function planRow(entry, index) {
    const extra = [];
    if (entry.durationMinutes) extra.push(entry.durationMinutes + '분');
    if (entry.placeName) extra.push(entry.placeName + (entry.placeDeleted ? ' (삭제된 장소)' : ''));
    return `<li><span class="order">${index + 1}</span>
      <div class="stamp"><b>${esc(entry.localTime || '시각 미정')}</b><small>${esc(entry.zone)}</small></div>
      <div class="detail"><strong>${esc(entry.title)}</strong><small>${extra.map(esc).join(' · ')}</small></div></li>`;
  }

  function bookingRow({row, edge, local}) {
    const labels = row.type === 'stay' ? ['체크인','체크아웃'] :
      ['flight','transport'].includes(row.type) ? ['출발','도착'] : ['시작','종료'];
    const suffix = edge ? ' · ' + labels[edge === 'start' ? 0 : 1] : '';
    const status = statuses[row.bookingStatus];
    return `<li class="booking ${row.bookingStatus === 'cancelled' ? 'cancelled' : ''}">
      <span class="symbol">${icon('bookings')}</span>
      <div class="stamp"><b>${local ? esc(local.slice(11)) : '시각 미정'}</b><small>${edge ? esc(row[edge+'Zone']) : ''}</small></div>
      <div class="detail"><strong>${esc(row.title)}</strong><small>${esc(types[row.type])}${suffix} · ${esc(status)}</small></div></li>`;
  }

  function dayBlock(day, group, trip) {
    const outside = day && trip.startDate && (day < trip.startDate || day > trip.endDate);
    const fixed = group.fixed.sort((a,b) => a.local.localeCompare(b.local));
    const list = (label, rows, render) => rows.length
      ? `<h4>${label}</h4><ol>${rows.map(render).join('')}</ol>` : '';
    return `<section class="day">
      <h3>${esc(dayLabel(day))}${outside ? '<span>여행 기간 밖</span>' : ''}</h3>
      ${list('예약', fixed, bookingRow)}${list('하루 일정', group.plans, planRow)}
    </section>`;
  }

  function preview({trip, entries, reservations}) {
    const days = new Map();
    function group(day) {
      if (!days.has(day)) days.set(day, {plans:[], fixed:[]});
      return days.get(day);
    }
    const selected = bookings.checked ? reservations.filter(row =>
      cancelled.checked || row.bookingStatus !== 'cancelled') : [];
    if (plans.checked) for (const entry of entries) group(entry.day).plans.push(entry);
    for (const row of selected) {
      for (const edge of ['start','end']) {
        const local = row[edge+'Local'];
        if (local) group(local.slice(0,10)).fixed.push({row, edge, local});
      }
      if (!row.startLocal && !row.endLocal) group('').fixed.push({row, edge:null, local:''});
    }
    if (!days.size) return '';
    const ordered = [...days.keys()].filter(Boolean).sort();
    if (days.has('')) ordered.push('');
    const counts = [];
    if (plans.checked) counts.push('일정 ' + entries.length + '개');
    if (bookings.checked) counts.push('예약 ' + selected.length + '건');
    const dates = trip.startDate ? dayLabel(trip.startDate) + ' – ' + dayLabel(trip.endDate) : '여행 날짜 미정';
    return `<div class="ticket">
      <div class="topline"><b>Yeomoa</b><span>TRAVEL PLAN</span></div>
      <h2>${esc(trip.name)}</h2>
      <div class="meta"><b>${esc(trip.destination)}</b><span>${esc(dates)}</span></div>
      <div class="summary">${counts.join('　·　')}<span>모든 시각은 현지 기준</span></div>
    </div>
    ${ordered.map(day => dayBlock(day, days.get(day), trip)).join('')}
    <footer>Yeomoa · 저장 시점의 여행 계획입니다. 출발 전 예약처에서 최신 정보를 확인하세요.</footer>`;
  }

  function render(html, message = '') {
    cancelled.disabled = !bookings.checked;
    sheet.innerHTML = html;
    sheet.hidden = !html;
    printButton.disabled = !html;
    notice.textContent = message || (html ? '' : !plans.checked && !bookings.checked
      ? '담을 내용을 하나 이상 선택해 주세요.' : '선택한 범위에 표시할 일정이나 예약이 없어요.');
  }

  function clear() {
    active?.abort();
    active = null;
    data = null;
    options.disabled = printButton.disabled = sheet.hidden = true;
    sheet.replaceChildren();
    document.title = '일정·예약 PDF · Yeomoa';
  }

  async function refresh(print = false) {
    const restoreFocus = document.activeElement === printButton || document.activeElement === byId('retry');
    function focusIfLost(target) {
      if (restoreFocus && document.activeElement === document.body) target.focus();
    }
    const previous = print && data ? preview(data) : '';
    clear();
    byId('retry').hidden = true;
    const hash = location.hash;
    const match = /^#trip\/([a-zA-Z0-9-]+)\/(home|schedule)$/.exec(hash);
    if (!match) {
      byId('back').href = '/#trips';
      notice.textContent = '여행을 찾을 수 없어요. 내 여행에서 다시 열어 주세요.';
      return;
    }
    byId('back').href = '/' + hash;
    byId('back').textContent = '← 여행으로';
    notice.textContent = print ? '최신 내용을 확인하고 있어요.' : '여행을 불러오고 있어요.';
    const request = active = new AbortController();
    const timeout = setTimeout(() => request.abort(), 15000);
    try {
      const response = await fetch('/api/trips/' + match[1] + '/itinerary/export', {
        signal:request.signal, cache:'no-store', credentials:'same-origin'
      });
      if (active !== request || hash !== location.hash) return;
      if ([401,403,404].includes(response.status)) {
        byId('back').href = '/#trips';
        byId('back').textContent = '← 내 여행';
        notice.textContent = response.status === 401 ? '내 여행에서 다시 로그인해 주세요.' : '여행을 찾을 수 없거나 열람 권한이 없어요.';
        focusIfLost(byId('back'));
        return;
      }
      if (!response.ok) throw new Error('export');
      const next = await response.json();
      if (active !== request || hash !== location.hash) return;
      const html = preview(next);
      data = next;
      options.disabled = false;
      document.title = 'Yeomoa · ' + next.trip.name;
      const changed = print && previous !== html;
      render(html, changed && html ? '내용이 바뀌었어요. 미리보기를 확인한 뒤 다시 저장해 주세요.' : '');
      focusIfLost(html ? printButton : plans);
      if (print && html && !changed) {
        if (typeof window.print === 'function') window.print();
        else notice.textContent = '이 브라우저에서 인쇄를 지원하지 않아요. 브라우저 메뉴에서 인쇄를 선택해 주세요.';
      }
    } catch {
      if (active !== request) return;
      clear();
      notice.textContent = '여행을 불러오지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.';
      byId('retry').hidden = false;
      focusIfLost(byId('retry'));
    } finally {
      clearTimeout(timeout);
      if (active === request) active = null;
    }
  }

  options.addEventListener('change', () => { if (data) render(preview(data)); });
  printButton.addEventListener('click', () => { if (data && !active) void refresh(true); });
  byId('retry').addEventListener('click', () => void refresh());
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', e => { if (e.persisted) void refresh(); });
  window.addEventListener('hashchange', () => {
    plans.checked = bookings.checked = true;
    cancelled.checked = false;
    void refresh();
  });
  void refresh();
})();

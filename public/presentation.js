// Pure view helpers shared by the Spring and legacy clients. No session or DOM state.
(() => {
  'use strict';
  const paths = {
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
    wallet: '<path d="M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1 0-4m16 7h-5v5h5"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    go: '<path d="m3 10 18-7-7 18-3-8-8-3Z" fill="currentColor"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21a3 3 0 0 0 4 0"/>',
    home: '<path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
    prep: '<path d="M9 4H6a2 2 0 0 0-2 2v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8.5 14l2.5 2.5 5-5"/>',
    bookings: '<path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 5v2m0 4v2m0 4v2"/>',
    pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0"/>',
    schedule:
      '<path d="M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM7 3v4m10-4v4M3 10h18"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m5 12 4.6 4.6L19 7"/>',
    edit: '<path d="m4 15 12-12 5 5-12 12-6 1Zm10-10 5 5"/>',
    clip: '<path d="m20 11-8.3 8.3a5.5 5.5 0 0 1-7.8-7.8l9-9a3.8 3.8 0 0 1 5.4 5.4l-9 9a2 2 0 0 1-2.8-2.8l8-8"/>',
    plane:
      '<path d="M22 2c-2-1-4 1-5 2l-4 4-9-2-2 2 8 4-4 5-3-1-1 1 5 5 1-1-1-3 5-4 4 8 2-2-2-9 4-4c1-1 3-3 2-5Z"/>',
    stay: '<path d="M3 19V5m0 10h18v4m0-4v-4a2 2 0 0 0-2-2h-7v6M8 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0"/>',
    train:
      '<path d="M5 5q0-3 7-3t7 3v11q0 2-2 2H7q-2 0-2-2ZM5 6h14m-14 6h14m-7-6v6m-4 3h.5m7 0h.5M9 18l-3 4m9-4 3 4"/>',
    lock: '<path d="M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    clock: '<path d="M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2"/>',
    bookmark: '<path d="M6 3h12v18l-6-4-6 4Z"/>',
    search: '<path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6"/>',
    back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
    bag: '<path d="M3 7h18v13H3ZM9 7V3h6v4M7 7v13M17 7v13"/>',
    map: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0"/>',
    people:
      '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>',
    food: '<path d="M5 3v7m4-7v7M3 3v5a4 4 0 0 0 8 0V3M7 12v9m12 0V3c-4 2-4 8 0 9"/>',
    cafe: '<path d="M4 8h12v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zm12 1h2a3 3 0 0 1 0 6h-2M7 3v2m5-2v2"/>',
    sight: '<path d="m3 21 6-13 4 7 3-5 5 11ZM14 5h.01"/><circle cx="16" cy="5" r="2"/>',
    shopping: '<path d="M4 7h16l1 14H3zm4 0V5a4 4 0 0 1 8 0v2"/>',
  };
  const icon = (name) =>
    `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.pin}</svg>`;
  const esc = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
    );
  function departure(startDate) {
    if (!startDate) return { label: '날짜 미정', number: '↗', detail: '천천히 정해도 괜찮아요' };
    const now = new Date();
    // Local calendar components determine today; UTC day numbers avoid DST differences in date arithmetic.
    const today = new Date(0);
    today.setUTCFullYear(now.getFullYear(), now.getMonth(), now.getDate());
    today.setUTCHours(0, 0, 0, 0);
    const [year, month, day] = startDate.split('-').map(Number);
    const target = new Date(0);
    target.setUTCFullYear(year, month - 1, day);
    target.setUTCHours(0, 0, 0, 0);
    const days = Math.round((target.getTime() - today.getTime()) / 86400000);
    return days > 0
      ? { label: '출발까지', number: days, detail: `D−${days}` }
      : days === 0
        ? { label: '드디어 오늘', number: 0, detail: '출발하는 날' }
        : { label: '출발일로부터', number: Math.abs(days), detail: `D+${Math.abs(days)}` };
  }

  // Calendar-only dates never pass through the browser's UTC/local conversion.
  function calendarDay(value) {
    const [y, m, d] = value.split('-').map(Number),
      date = new Date(0);
    date.setUTCFullYear(y, m - 1, d);
    date.setUTCHours(0, 0, 0, 0);
    return date;
  }
  const localToday = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };
  function prettyDate(value, year = false) {
    const [y, m, d] = value.split('-').map(Number);
    return `${year ? y + '. ' : ''}${m}. ${d} (${'일월화수목금토'[calendarDay(value).getUTCDay()]})`;
  }
  function tripDates(trip) {
    if (!trip.startDate) return '날짜 미정';
    const nights = Math.round((calendarDay(trip.endDate) - calendarDay(trip.startDate)) / 86400000);
    return `${prettyDate(trip.startDate, true)} – ${prettyDate(trip.endDate, trip.startDate.slice(0, 4) !== trip.endDate.slice(0, 4))}<span>${nights}박 ${nights + 1}일</span>`;
  }
  function activeTripDay(trip, today) {
    if (!today || !trip.startDate || !trip.endDate || today < trip.startDate || today > trip.endDate) return 0;
    return 1 + (calendarDay(today) - calendarDay(trip.startDate)) / 86400000;
  }

  // Match the schedule's local calendar labels, then compare only unambiguous instants.
  function dayEvents(plans, day, instant) {
    const events = [];
    for (const row of plans.entries) {
      if (row.day !== day) continue;
      const local = row.localTime ? day + 'T' + row.localTime : null;
      events.push({row, local, zone:row.zone, at:local ? instant?.(local,row.zone) ?? null : null});
    }
    for (const row of plans.reservations) {
      if (row.bookingStatus === 'cancelled') continue;
      for (const edge of ['start','end']) {
        const local = row[edge+'Local'], zone = row[edge+'Zone'];
        if (local?.slice(0,10) !== day) continue;
        const labels = row.type === 'flight' ? ['출발','도착'] : row.type === 'stay' ? ['체크인','체크아웃'] : ['시작','종료'];
        events.push({row, local, zone, edge:labels[edge === 'start' ? 0 : 1], at:instant?.(local,zone) ?? null});
      }
    }
    return events.sort((a,b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  }

  function todayInZone(zone) {
    if (!zone) return null;
    try {
      const parts = new Intl.DateTimeFormat('en', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const part = (key) => parts.find((p) => p.type === key).value;
      return `${part('year')}-${part('month')}-${part('day')}`;
    } catch {
      return null;
    } // Keep a booking visible when this browser lacks its server-validated zone.
  }
  function upcomingReservations(reservations, uniqueInstant) {
    // Compare each booking against today in its own IANA zone, preserving local times.
    return reservations
      .filter((item) => {
        if (item.bookingStatus === 'cancelled') return false;
        if (!item.startLocal) return true;
        const end = item.endLocal || item.startLocal;
        const endToday = todayInZone(item.endLocal ? item.endZone : item.startZone);
        return !endToday || end.slice(0, 10) >= endToday;
      })
      .map((item) => ({ item, instant: uniqueInstant?.(item.startLocal, item.startZone) }))
      .sort((a, b) => {
        // Mixing local strings with instants pairwise can reverse two known flights.
        if (a.instant != null && b.instant != null) return a.instant - b.instant;
        if (a.instant != null) return -1;
        if (b.instant != null) return 1;
        if (!a.item.startLocal || !b.item.startLocal) return Number(!a.item.startLocal) - Number(!b.item.startLocal);
        return a.item.startLocal.localeCompare(b.item.startLocal);
      })
      .slice(0, 3)
      .map(({ item }) => item);
  }
  const historyActions = {
    'member.joined': '여행에 참여했어요',
    'member.left': '여행에서 나갔어요',
    'member.removed': '동행에서 제외됐어요',
    'member.admin': '새 관리자가 됐어요',
    'member.editor': '편집자로 변경됐어요',
    'member.viewer': '열람자로 변경됐어요',
    'reservation.created': '예약 추가',
    'reservation.updated': '예약 수정',
    'reservation.cancelled': '예약 취소',
    'itinerary.created': '일정 추가',
    'itinerary.updated': '일정 수정',
    'itinerary.moved': '일정 날짜 이동',
    'itinerary.deleted': '일정 삭제',
    'itinerary.reordered': '하루 일정 순서 변경',
  };
  const historyFields = {
    identity: '이름·종류',
    booking_status: '예약 상태',
    payment_status: '결제 상태',
    booking_details: '예약 상세',
    timing: '현지 시각·타임존',
    cost: '금액·통화',
    day: '일정 날짜',
    place: '연결 장소',
    duration: '소요 시간',
    order: '하루 순서',
  };
  function historyRow(event) {
    const subject = event.subject || {},
      booking = subject.kind === 'reservation';
    const fallback = booking
      ? '확인할 수 없는 예약'
      : subject.kind === 'day'
        ? '하루 일정'
        : '삭제되었거나 확인할 수 없는 일정';
    const label = ['current', 'day'].includes(subject.labelState) && subject.label ? subject.label : fallback;
    const fields = [
      ...new Set(
        (Array.isArray(event.fieldGroups) ? event.fieldGroups : []).map((field) =>
          field === 'identity' && !booking
            ? '이름'
            : field === 'timing' && !booking
              ? '방문 시각·타임존'
              : historyFields[field] || '기타 변경',
        ),
      ),
    ];
    const instant = new Date(event.occurredAt),
      valid = typeof event.occurredAt === 'string' && Number.isFinite(instant.getTime());
    const time = valid
      ? `<time datetime="${esc(instant.toISOString())}" title="${esc(instant.toISOString())}">${esc(instant.toLocaleString('ko-KR', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }))}</time>`
      : '시각 확인 불가';
    const member = subject.kind === 'member';
    const symbol = member ? 'people' : booking ? 'bookings' : 'schedule';
    const unread = event.unread === true;
    const by = ['member.left', 'member.joined'].includes(event.eventCode)
      ? '' : esc(event.actor?.displayName || '이전 동행자') + ' · ';
    return `<li data-history-id="${esc(event.id)}"${unread ? ' class="unread"' : ''}><span class="history-symbol ${booking ? 'history-booking' : member ? 'history-member' : ''}">${icon(symbol)}</span><div class="history-details"><strong>${unread ? '<span class="new-label">새 변경</span>' : ''}${esc(label)}</strong><p class="history-what">${esc(historyActions[event.eventCode] || '공동 정보 변경')}${fields.length ? ' · ' + esc(fields.join(', ')) : ''}</p><p class="history-by">${by}${time}</p></div></li>`;
  }
  function shiftDay(day,delta) {
    const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+delta);
    const value=date.toISOString().slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!value.startsWith('0000')?value:null;
  }

  function taskDueLabel(day,today) {
    if (day<today) return '기한 지남';
    if (day===today) return '오늘 마감';
    if (day===shiftDay(today,1)) return '내일 마감';
    return prettyDate(day)+' 마감';
  }

  function money(value, code) {
    const [integer, fraction] = String(value).split('.');
    return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '') +
      (code === 'KRW' ? '원' : ' ' + code);
  }
  function direction(b) {
    if (!b || /^0(\.00)?$/.test(b.net)) return '정산 완료';
    return b.net.startsWith('-') ? '보낼 돈' : '받을 돈';
  }
  function minor(value, digits) {
    const [whole,fraction=''] = value.split('.');
    return BigInt(whole+fraction.padEnd(digits,'0'));
  }
  function budgetUsage(spent, target) {
    const left = target - spent;
    const tenths = spent*1000n/target;
    const percent = tenths===0n && spent ? '0.1% 미만' : tenths===1000n && left<0n ? '100% 초과' :
      `${tenths/10n}${tenths%10n ? '.'+tenths%10n : ''}% 사용`;
    return {left, tenths, percent};
  }
  function groupTrips(trips, query, today) {
    const normalize = text => text.normalize('NFKC').toLowerCase();
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const groups = {all:[], active:[], past:[], archive:[]};
    for (const trip of trips) {
      if (terms.length) {
        const text = normalize(trip.name + ' ' + trip.destination);
        if (!terms.every(term => text.includes(term))) continue;
      }
      if (trip.archived) groups.archive.push(trip);
      else {
        groups.all.push(trip);
        groups[trip.endDate && trip.endDate < today ? 'past' : 'active'].push(trip);
      }
    }
    return groups;
  }

  function memberNames(members, userId) {
    const names = new Map();
    const counts = new Map();
    for (const {displayName} of members) counts.set(displayName, (counts.get(displayName) || 0) + 1);
    for (const {id,displayName} of members) {
      const suffix = counts.get(displayName) > 1 ? ' · ' + id.slice(0,6) : '';
      names.set(id, displayName + suffix + (id === userId ? ' (나)' : ''));
    }
    return names;
  }

  globalThis.YeomoaPresentation = Object.freeze({
    icon,
    esc,
    departure,
    localToday,
    shiftDay,
    money, minor, budgetUsage, memberNames, direction,
    taskDueLabel,
    prettyDate,
    tripDates,
    groupTrips,
    activeTripDay,
    dayEvents,
    upcomingReservations,
    historyRow,
  });
})();

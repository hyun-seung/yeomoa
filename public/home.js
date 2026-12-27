'use strict';

globalThis.createYeomoaHome = function({
  travel, state, content, dialog, currentRoute, reload, canWrite, tripHref, tripTools, resourceMessage,
  isTokyo, placeArt, placeCategories, bookingNames, bookingRow, empty, button,
}) {
  const {icon, esc, departure, activeTripDay, dayEvents, localToday, prettyDate, tripDates,
    upcomingReservations} = globalThis.YeomoaPresentation;
  let homeDate, homeTimer;

  function reset() {
    clearTimeout(homeTimer);
    homeDate = null;
  }

  function begin() {
    homeDate = localToday();
    const names = ['tasks', 'members', 'reservations'];
    if (state.placesEnabled) names.push('places');
    const active = activeTripDay(state.trip,homeDate);
    const ended = state.trip.endDate && state.trip.endDate<homeDate;
    if (state.itineraryEnabled && active) names.push('itinerary');
    if (state.expensesEnabled && (active || ended)) names.push('expenses');
    if (state.atlasEnabled && ended) names.push('visits');
    return names;
  }

  function events(plans) {
    return dayEvents(plans,homeDate,globalThis.YeomoaMaps?.uniqueInstant);
  }

  function ticket() {
    const trip=state.trip, today=localToday(), active=activeTripDay(trip,today);
    const ended = trip.endDate && trip.endDate<today;
    const d=active ? {label:'여행 중',number:active,detail:active+'일차'}
      : ended ? {label:'여행 완료',number:activeTripDay(trip,trip.endDate)+'일'} : departure(trip.startDate);
    const ready=state.resources.members?.status==='ready';
    const caption = active ? 'DAY '+active : typeof d.number==='number' ? d.detail : d.number;
    return `<section class="ticket ${isTokyo()?'tokyo':'neutral'}" aria-label="여행 정보"><div class="scene">
      <div class="where">${isTokyo()?'<span class="flag" aria-hidden="true"></span>':icon('pin')}<span>${esc(trip.destination)}</span></div>
      <div class="trip-name"><h1 class="${trip.name.length>9?'long':''}">${esc(trip.name)}</h1>${canWrite()?'<button type="button" class="pen" data-action="edit-trip" aria-label="여행 정보 수정">'+icon('edit')+'</button>':''}</div>
      <div class="dates">${icon('schedule')}<div>${tripDates(trip)}</div></div>
      ${ready?`<button type="button" data-action="people" class="party"><span class="avatars" aria-hidden="true">${state.members.slice(0,3).map((m,i)=>`<span class="avatar a${i}">${esc(Array.from(m.displayName)[0])}</span>`).join('')}</span><span>동행 ${state.members.length}명</span>${icon('right')}</button>`:resourceMessage('members','동행') || button('people',icon('people')+'동행 관리 '+icon('right'),'party')}
      </div><div class="stub"><div class="air" aria-hidden="true"><i></i>${icon('plane')}<i></i></div><div class="until">${d.label}</div><strong style="--count-length:${caption.length}">${caption}</strong>${active?`<span class="day-number">${d.detail}</span>`:''}<div class="barcode" aria-hidden="true"></div><div class="code">${trip.startDate?trip.startDate.replaceAll('-','.'):'날짜 미정'}</div></div></section>`;
  }
  const section=(key,title,count='')=>`<div class="section"><h2>${icon(key)}${title}${count!==''?`<span>${count}</span>`:''}</h2><a href="${tripHref(key)}" aria-label="${title} 전체 보기">전체 보기 ${icon('right')}</a></div>`;

  function homePlace(place) {
    return `<a class="place" href="${tripHref('map')}/${place.id}" data-place-link="${place.id}">${placeArt(place)}<b>${esc(place.name)}</b><small>${esc([place.address,placeCategories[place.category]].filter(Boolean).join(' · '))}</small></a>`;
  }

  // Decorative sketch only. Directions are opened separately, with the saved destination.
  const sketch = `<svg aria-hidden="true" viewBox="0 0 540 218" preserveAspectRatio="none">
<defs>
  <pattern id="town" width="121" height="84" patternUnits="userSpaceOnUse" patternTransform="rotate(-21)">
    <rect width="121" height="84" fill="#fffefa"/>
    <path fill="#eeeae0" d="M2 2h26v30H2zM31 2h35v16H31zM31 20h35v12H31zM69 2h19v30H69zM91 2h28v30H91zM2 36h45v23H2zM2 62h45v20H2zM51 36h20v46H51zM74 36h45v15H74zM74 54h23v28H74zM100 54h19v28h-19z"/>
    <path fill="#f7f4ec" d="M5 6h12v22H5zM76 38h40v9H76zM20 67h22v10H20zM57 42h10v13H57zM104 15h10v14h-10z"/>
  </pattern>
  <pattern id="other" href="#town" patternTransform="rotate(18)"/>
  <path id="stream" d="M431 -40C345 8 440 93 327 137S243 182 221 260"/>
  <path id="roads" d="M-20 121L308 -4L449 39L560 12M35 -20L122 235M117 -12L208 230M240 -16L285 96L396 138L544 190M-5 199L353 59L560 125M494 -12L414 234M308 -24L378 150L349 234M-8 22L120 74L139 132L-12 190"/>
</defs>
<rect width="540" height="218" fill="url(#town)"/>
<path d="M425 0H540V218H220L264 160L373 99Z" fill="url(#other)"/>
<path d="M-3 -2H82L101 36L38 62L-3 43ZM84 136L118 122L135 165L99 179ZM283 8L329 -8L353 49L304 65ZM461 165L528 188L507 228L438 224ZM4 202L60 181L77 224H0Z" fill="#cce5c6"/>
<path d="M13 33L69 11L79 30L56 39M318 53L306 18L332 7M465 216L475 184L511 197" fill="none" stroke="#f3f7dc" stroke-width="4"/>
<g fill="none">
  <use href="#stream" stroke="#bce3ce" stroke-width="57"/><use href="#stream" stroke="#9fd9ed" stroke-width="43"/>
  <use href="#roads" stroke="#e1ded6" stroke-width="11"/><use href="#roads" stroke="white" stroke-width="9"/>
  <path d="M-5 199L353 59L560 125M117 -12L208 230M494 -12L414 234" stroke="#f8d9a2" stroke-width="5"/>
  <path d="M19 -12L64 110L-9 138M399 222L437 119L521 65L563 46" stroke="white" stroke-width="7"/>
  <path d="M19 -12L64 110L-9 138M399 222L437 119L521 65L563 46" stroke="#bdbdc0" stroke-width="2.5" stroke-dasharray="5 3"/>
</g>
      <path d="M342 42L272 69L282 96L230 116L235 131L148 165" stroke="white" fill="none" stroke-width="11" stroke-linejoin="round"/>
      <path d="M342 42L272 69L282 96L230 116L235 131L148 165" stroke="#00765a" fill="none" stroke-width="5.5" stroke-dasharray="5 9" stroke-linecap="round"/>
</svg>`;

  function destination(place,day) {
    return `<a class="next-place" href="${tripHref('map')}/${esc(place.id)}/${day}">
      ${sketch}<span class="route-pin">${icon(place.category || 'pin')}</span>
      <span class="route-caption"><b>${esc(place.name)}</b><small>${esc(place.address || '저장 장소 보기')}</small></span>
      <span class="route-example">예시 경로</span>${icon('right')}</a>`;
  }

  function nextEventIndex(events, now) {
    const minute = Math.floor(now/60000)*60000;
    return events.findIndex(e => e.at !== null && e.at >= minute);
  }

  function countdown(at, now) {
    const minutes = Math.ceil((at-now)/60000);
    if (minutes<=0) return '지금';
    if (minutes<60) return minutes+'분 후';
    const rest = minutes%60;
    return Math.floor(minutes/60)+'시간 '+(rest ? rest+'분 ' : '')+'후';
  }

  function todayPanel(events, day, now, nextIndex=nextEventIndex(events,now)) {
    const schedule = tripHref('schedule')+'/'+day;
    const next = events[nextIndex];
    const href = e => tripHref(e.edge ? 'bookings' : 'schedule')+'/'+esc(e.row.id);
    const linked = e => !e.edge && e.row.placeId && !e.row.placeDeleted && state.places.find(p=>p.id===e.row.placeId);
    const time = e => e.local ? esc(e.local.slice(11,16)) : '미정';
    const details = e => [
      e.edge ? e.edge+' · '+bookingNames[e.row.bookingStatus] : e.row.placeDeleted ? '삭제된 장소' : '',
      !e.local ? '시간 미정' : e.at===null ? '시각 확인 필요' : '',
      e.zone,
    ].filter(Boolean).map(esc).join(' · ');
    const heading = `<div class="section"><h2>오늘 일정 <span>${esc(prettyDate(day))}</span></h2>
      <a href="${schedule}" aria-label="오늘 일정 전체 보기">전체 보기 ${icon('right')}</a></div>`;
    const date = esc(prettyDate(day))+' · 기기 기준';
    if (!events.length) return `<section class="panel today-empty">${heading}
      <p>${date} · 오늘 등록된 일정이 없어요.</p>
      <a class="text-link" href="${schedule}">${canWrite()?'오늘 일정 짜기':'일정 보기'} ${icon('arrow')}</a></section>`;

    const place = next && linked(next);
    const directions = place && state.mapsEnabled && globalThis.YeomoaMaps?.directionsUrl(place);
    const untimed = events.filter(e=>e.at===null).length;
    const subtitle = next ? [time(next),details(next)].filter(Boolean).join(' · ') :
      untimed ? '시간이 미정이거나 확인이 필요한 일정이 '+untimed+'개 있어요.' : '전체 일정에서 오늘의 동선을 다시 볼 수 있어요.';
    const title = next ? esc(next.row.title) : untimed ? '시간을 확인해 주세요' : '오늘 예정된 시각이 모두 지났어요';
    const primary = directions
      ? `<a class="primary" href="${esc(directions)}" target="_blank" rel="noopener noreferrer" aria-label="Google 지도에서 길찾기 · 새 창">${icon('go')}길찾기</a>`
      : `<a class="primary" href="${next ? href(next) : schedule}">${icon(next?.edge?'bookings':'schedule')}${next?.edge?'예약 상세':'일정 보기'}</a>`;
    const booking = tripHref('bookings');
    const first = Math.min(Math.max(events.length-5,0),next ? Math.max(0,nextIndex-1) : events.length);
    return `<div class="columns today-grid">
      <section class="panel next-stop">
        ${place ? destination(place,day) : ''}
        <div class="next-label"><b>${icon(place?'go':'clock')}${place?'다음 목적지':next?.edge?'다음 예약':next?'다음 일정':'오늘의 여행'}</b><small>${date}</small></div>
        <div class="next-name"><h2 tabindex="-1">${title}</h2>${next?`<span>${countdown(next.at,now)}</span>`:''}</div>
        <p>${subtitle}</p>
        <div class="next-links">${primary}<a class="secondary" href="${booking}">${icon('clip')}예약 자료</a></div>
      </section>
      <section class="panel day-list">${heading}
        ${events.slice(first,first+5).map((e,i)=>`<a data-event-index="${first+i}" class="today-row${e===next?' is-next':''}" href="${href(e)}">
          <time>${time(e)}</time><i aria-hidden="true"></i>
          ${placeArt(linked(e) || {category:e.edge?'bookings':'schedule',name:e.row.title})}
          <span><b>${esc(e.row.title)}</b><small>${details(e)}</small></span>
          ${e===next?'<strong>다음</strong>':''}${icon('right')}</a>`).join('')}
        <p>각 장소의 현지 시각 · ${events.length>5?'전체 중 5개 표시 · ':''}시간순${untimed?' · 시각 미확정 '+untimed+'개':''}</p>
        ${canWrite()?`<a class="add" href="${tripHref('schedule')}/new">${icon('plus')}일정 추가</a>`:''}
      </section>
    </div>`;
  }

  function todayContent() {
    const status=resourceMessage('itinerary','오늘 일정');
    return status ? '<section class="panel today-empty">'+status+'</section>'
      : todayPanel(state.resources.itinerary.events,homeDate,Date.now());
  }

  function refreshToday(panel, events) {
    if (!events.length) return;
    const now = Date.now();
    const nextIndex = nextEventIndex(events,now);
    const current = panel.querySelector('.is-next');
    if (nextIndex === (current ? Number(current.dataset.eventIndex) : -1)) {
      // Most ticks change only the clock. Keep links and keyboard focus intact.
      if (current) panel.querySelector('.next-name span').textContent = countdown(events[nextIndex].at,now);
      return;
    }

    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    const inList = focused?.closest('.day-list');
    panel.innerHTML = todayPanel(events,homeDate,now,nextIndex);
    if (!focused) return;

    // A booking can have two rows with the same URL. The day's sorted events
    // stay fixed between fetches, even when the visible five-row window moves.
    const area = panel.querySelector(inList ? '.day-list' : '.next-stop');
    const same = [...area.querySelectorAll('a')].find(link =>
      link.href===focused.href && link.dataset.eventIndex===focused.dataset.eventIndex);
    const target = same || area.querySelector(inList ? '.section a' : '.next-name h2');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  // Keep the countdown current without refetching or replacing the rest of the page.
  function tickHome() {
    clearTimeout(homeTimer);
    const route=currentRoute();
    if (!state.user || !state.trip || !homeDate || route.screen!=='home' || route.tripId!==state.trip.id) return;
    if (!document.hidden) refreshCancellation();
    if (!document.hidden && !dialog.open) {
      if (homeDate!==localToday() && navigator.onLine) return void reload();
      const panel=content.querySelector('.today-home');
      if (panel && state.resources.itinerary?.status==='ready') {
        refreshToday(panel,state.resources.itinerary.events);
      }
    }
    homeTimer=setTimeout(tickHome,60000-Date.now()%60000+25);
  }


  function preparationPanel({progress,taskList,templates}) {
    const add = canWrite()
      ? button('add-task',icon('plus')+'할 일 추가','add') +
        (!state.tasks.length && templates ? `<div class="prep-start">${templates}</div>` : '')
      : `<a class="add" href="${tripHref('prep')}">준비 전체 보기 ${icon('right')}</a>`;
    return `<section class="panel">${section('prep','출발 전 할 일')}${progress}${taskList}${add}</section>`;
  }

  function cancellationNotice() {
    const now = Date.now();
    const cutoffs = state.reservations
      .filter(item=>item.bookingStatus!=='cancelled' && item.cancelByLocal && item.cancelByZone)
      .map(item=>({item, at:globalThis.YeomoaMaps?.uniqueInstant(item.cancelByLocal,item.cancelByZone)}))
      .filter(({at})=>at>now)
      .sort((a,b)=>a.at-b.at);
    if (!cutoffs.length) return '';
    const {item,at} = cutoffs[0];
    return `<a class="cancel-cutoff" data-expires="${at}" href="${tripHref('bookings')}/${esc(item.id)}">${icon('clock')}
      <span>${esc(item.title)} 취소 기한 · ${esc(item.cancelByLocal.replace('T',' '))} (${esc(item.cancelByZone)})</span>${icon('right')}</a>`;
  }

  function refreshCancellation() {
    const notice = content.querySelector('.cancel-cutoff');
    if (!notice || Date.now()<Number(notice.dataset.expires)) return;
    // Re-evaluate local times only when the displayed deadline has passed.
    const panel = notice.closest('.panel');
    const focused = document.activeElement===notice;
    notice.outerHTML = cancellationNotice();
    if (focused) {
      const next = panel.querySelector('.cancel-cutoff') || panel.querySelector('.section a');
      next.focus({preventScroll:true});
    }
  }

  function bookingsPanel() {
    const bookings = upcomingReservations(state.reservations,globalThis.YeomoaMaps?.uniqueInstant);
    const rows = state.resources.reservations?.status==='ready'
      ? (bookings.length ? bookings.map(bookingRow).join('') : empty('다가오는 예약이 없어요.','예약의 현지 날짜와 취소 상태를 기준으로 보여드려요.'))
      : resourceMessage('reservations','예약');
    const more = state.itineraryEnabled
      ? `<a class="add" href="${tripHref('schedule')}" data-first-day="true">${icon('schedule')}첫날 일정 보기 ${icon('right')}</a>`
      : `<a class="add" href="${tripHref('bookings')}">예약 전체 보기 ${icon('right')}</a>`;
    return `<section class="panel">${section('bookings','다가오는 예약')}${state.resources.reservations?.status==='ready' ? cancellationNotice() : ''}<div class="bookings">${rows}</div>${more}</section>`;
  }

  function savedPlaces() {
    if (!state.placesEnabled) return '';
    const ready = state.resources.places?.status==='ready';
    const title = section('map','저장한 장소',ready ? state.places.length : '');
    const list = !ready ? resourceMessage('places','장소')
      : state.places.length ? `<div class="gallery">${state.places.slice(0,4).map(homePlace).join('')}</div>`
      : empty('첫 장소를 모아 보세요.','이름만 적어도 저장할 수 있어요.',
        `<a class="text-link" href="${tripHref('map')}">장소 열기 ${icon('right')}</a>`);
    return `<section class="saved">${title}${list}</section>`;
  }

  function summary(preparation) {
    const ended = state.trip.endDate && state.trip.endDate<homeDate;
    const overview = ended ? travel.recap() : state.resources.itinerary
      ? `<div class="active-day"><div class="today-home" aria-live="off">${todayContent()}</div>${travel.budget()}</div>`
      : travel.budget();
    return overview+
      `<div class="columns">${preparationPanel(preparation)}${bookingsPanel()}</div>`+tripTools()+savedPlaces();
  }

  return {begin, events, ticket, summary, reset, tick:tickHome, todayPanel};
};

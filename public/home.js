'use strict';

globalThis.createYeomoaHome = function({
  state, content, dialog, currentRoute, reload, canWrite, tripHref, tripTools, resourceMessage,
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
    if (state.itineraryEnabled && activeTripDay(state.trip,homeDate)) names.push('itinerary');
    return names;
  }

  function events(plans) {
    return dayEvents(plans,homeDate,globalThis.YeomoaMaps?.uniqueInstant);
  }

  function ticket() {
    const trip=state.trip, active=activeTripDay(trip,homeDate);
    const d=active ? {label:'여행 중',number:active,detail:active+'일차'}
      : trip.endDate && trip.endDate<homeDate ? {label:'여행 완료',number:'✓'} : departure(trip.startDate);
    const ready=state.resources.members?.status==='ready';
    return `<section class="ticket ${isTokyo()?'tokyo':'neutral'}" aria-label="여행 정보"><div class="scene">
      <div class="where">${isTokyo()?'<span class="flag" aria-hidden="true"></span>':icon('pin')}<span>${esc(trip.destination)}</span></div>
      <div class="trip-name"><h1 class="${trip.name.length>9?'long':''}">${esc(trip.name)}</h1>${canWrite()?'<button type="button" class="pen" data-action="edit-trip" aria-label="여행 정보 수정">'+icon('edit')+'</button>':''}</div>
      <div class="dates">${icon('schedule')}<div>${tripDates(trip)}</div></div>
      ${ready?`<button type="button" data-action="people" class="party"><span class="avatars" aria-hidden="true">${state.members.slice(0,3).map((m,i)=>`<span class="avatar a${i}">${esc(Array.from(m.displayName)[0])}</span>`).join('')}</span><span>동행 ${state.members.length}명</span>${icon('right')}</button>`:resourceMessage('members','동행')}
      </div><div class="stub"><div class="air" aria-hidden="true"><i></i>${icon('plane')}<i></i></div><div class="until">${d.label}</div><strong style="--count-length:${String(typeof d.number==='number'?d.detail:d.number).length}">${typeof d.number==='number'?d.detail:d.number}</strong><div class="barcode" aria-hidden="true"></div><div class="code">${trip.startDate?trip.startDate.replaceAll('-','.'):'날짜 미정'}</div></div></section>`;
  }
  const section=(key,title,count='')=>`<div class="section"><h2>${icon(key)}${title}${count!==''?`<span>${count}</span>`:''}</h2><a href="${tripHref(key)}" aria-label="${title} 전체 보기">전체 보기 ${icon('right')}</a></div>`;

  function homePlace(place) {
    return `<a class="place" href="${tripHref('map')}/${place.id}" data-place-link="${place.id}">${placeArt(place)}<b>${esc(place.name)}</b><small>${esc([place.address,placeCategories[place.category]].filter(Boolean).join(' · '))}</small></a>`;
  }

  function todayPanel(events, day, now) {
    const schedule = tripHref('schedule')+'/'+day;
    const next = events.find(e => e.at !== null && e.at >= Math.floor(now/60000)*60000);
    const href = e => tripHref(e.edge ? 'bookings' : 'schedule')+'/'+esc(e.row.id);
    const linked = e => !e.edge && e.row.placeId && !e.row.placeDeleted && state.places.find(p=>p.id===e.row.placeId);
    const time = e => e.local ? esc(e.local.slice(11,16)) : '미정';
    const details = e => [
      e.edge ? e.edge+' · '+bookingNames[e.row.bookingStatus] : e.row.placeDeleted ? '삭제된 장소' : '',
      !e.local ? '시간 미정' : e.at===null ? '시각 확인 필요' : '',
      e.zone,
    ].filter(Boolean).map(esc).join(' · ');
    const heading = `<div class="section"><h2>${icon('schedule')}오늘의 일정 <span>${events.length}</span></h2>
      <a href="${schedule}" aria-label="오늘 일정 전체 보기">전체 보기 ${icon('right')}</a></div>`;
    const date = esc(prettyDate(day))+' · 기기 기준';
    if (!events.length) return `<section class="panel today-empty">${heading}
      <p>${date} · 오늘 등록된 일정이 없어요.</p>
      <a class="text-link" href="${schedule}">${canWrite()?'오늘 일정 짜기':'일정 보기'} ${icon('arrow')}</a></section>`;

    const place = next && linked(next);
    const directions = place && state.mapsEnabled && globalThis.YeomoaMaps?.directionsUrl(place);
    const lead = next && Math.max(0,Math.ceil((next.at-now)/60000));
    const remaining = !lead ? '지금' : lead<60 ? lead+'분 후' : Math.floor(lead/60)+'시간 '+(lead%60 ? lead%60+'분 ' : '')+'후';
    const untimed = events.filter(e=>e.at===null).length;
    const subtitle = next ? [time(next),details(next)].filter(Boolean).join(' · ') :
      untimed ? '시간이 미정이거나 확인이 필요한 일정이 '+untimed+'개 있어요.' : '전체 일정에서 오늘의 동선을 다시 볼 수 있어요.';
    const title = next ? esc(next.row.title) : untimed ? '시간을 확인해 주세요' : '오늘 예정된 시각이 모두 지났어요';
    const primary = directions
      ? `<a class="primary" href="${esc(directions)}" target="_blank" rel="noopener noreferrer" aria-label="Google 지도에서 길찾기 · 새 창">${icon('map')}길찾기 ${icon('arrow')}</a>`
      : `<a class="primary" href="${next ? href(next) : schedule}">${icon(next?.edge?'bookings':'schedule')}${next?.edge?'예약 상세':'일정 보기'}</a>`;
    const booking = tripHref('bookings');
    const first = Math.min(Math.max(events.length-5,0),next ? Math.max(0,events.indexOf(next)-1) : events.length);
    return `<div class="columns today-grid">
      <section class="panel next-stop">
        <div class="next-label"><b>${icon(place?'pin':'clock')}${place?'다음 목적지':next?.edge?'다음 예약':next?'다음 일정':'오늘의 여행'}</b><small>${date}</small></div>
        <div class="next-name"><h2>${title}</h2>${next?`<span>${remaining}</span>`:''}</div>
        <p>${subtitle}</p>
        ${place ? `<a class="next-place" href="${tripHref('map')}/${esc(place.id)}/${day}">${placeArt(place)}
          <span><b>${esc(place.name)}</b><small>${esc(place.address || '저장 장소 보기')}</small></span>${icon('right')}</a>` : ''}
        <div class="next-links">${primary}<a class="secondary" href="${booking}">${icon('clip')}예약 자료</a></div>
      </section>
      <section class="panel day-list">${heading}
        ${events.slice(first,first+5).map(e=>`<a class="today-row${e===next?' is-next':''}" href="${href(e)}">
          <time>${time(e)}</time><i aria-hidden="true"></i>
          <span><b>${esc(e.row.title)}</b><small>${details(e)}</small></span>
          ${e===next?'<strong>다음</strong>':''}${icon('right')}</a>`).join('')}
        <p>각 장소의 현지 시각 · ${events.length>5?'전체 중 5개 표시 · ':''}시간순${untimed?' · 시각 미확정 '+untimed+'개':''}</p>
      </section>
    </div>`;
  }

  function todayContent() {
    const status=resourceMessage('itinerary','오늘 일정');
    return status ? '<section class="panel today-empty">'+status+'</section>'
      : todayPanel(state.resources.itinerary.events,homeDate,Date.now());
  }

  // Keep the countdown current without refetching or replacing the rest of the page.
  function tickHome() {
    clearTimeout(homeTimer);
    const route=currentRoute();
    if (!state.user || !state.trip || !homeDate || route.screen!=='home' || route.tripId!==state.trip.id) return;
    if (!document.hidden && !dialog.open) {
      if (homeDate!==localToday() && navigator.onLine) return void reload();
      const panel=content.querySelector('.today-home');
      if (panel && state.resources.itinerary?.status==='ready') {
        const focused=panel.contains(document.activeElement) ? document.activeElement : null;
        const index=focused ? [...panel.querySelectorAll('a')].indexOf(focused) : -1;
        panel.innerHTML=todayContent();
        if (focused) {
          const links=[...panel.querySelectorAll('a')];
          const target=links[index]?.href===focused.href ? links[index] : links.find(a=>a.href===focused.href);
          (target||panel).focus({preventScroll:true});
        }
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

  function bookingsPanel() {
    const bookings = upcomingReservations(state.reservations,globalThis.YeomoaMaps?.uniqueInstant);
    const rows = state.resources.reservations?.status==='ready'
      ? (bookings.length ? bookings.map(bookingRow).join('') : empty('다가오는 예약이 없어요.','예약의 현지 날짜와 취소 상태를 기준으로 보여드려요.'))
      : resourceMessage('reservations','예약');
    const more = state.itineraryEnabled
      ? `<a class="add" href="${tripHref('schedule')}" data-first-day="true">${icon('schedule')}첫날 일정 보기 ${icon('right')}</a>`
      : `<a class="add" href="${tripHref('bookings')}">예약 전체 보기 ${icon('right')}</a>`;
    return `<section class="panel">${section('bookings','다가오는 예약')}<div class="bookings">${rows}</div>${more}</section>`;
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
    const today = state.resources.itinerary
      ? `<div class="today-home" aria-live="off" tabindex="-1">${todayContent()}</div>` : '';
    return ticket()+today+tripTools()+
      `<div class="columns">${preparationPanel(preparation)}${bookingsPanel()}</div>`+savedPlaces();
  }

  return {begin, events, summary, reset, tick:tickHome, todayPanel};
};

'use strict';

globalThis.createYeomoaItinerary = function({
  state, content, api, getIdentity, bookingNames, canWrite, closeMap, tripHref, tripTools,
  placeArt, heading, button, empty, reminderSettings, showDialog, closeDialog, formEnd, formError,
  setBusy, expired, toast, loadView,
}) {
  const {esc, icon, shiftDay} = globalThis.YeomoaPresentation;
  const writes = globalThis.createYeomoaPendingWrites(state, 'itinerary');
  const pendingItineraryWrites = writes.entries;
  const itineraryPath = trip => `/api/trips/${trip}/itinerary`;
  let selectedDay = '';
  let routeMode = 'auto';
  let itineraryTrip;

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
    const date = esc(globalThis.YeomoaPresentation.prettyDate(day))+' · 기기 기준';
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

  function itineraryDays() {
    return [...new Set([...state.itinerary.entries.map(row=>row.day),...state.itinerary.reservations.flatMap(row=>[row.startLocal?.slice(0,10),row.endLocal?.slice(0,10)]).filter(Boolean)])].sort();
  }
  function chooseInitialDay(requestedDay) {
    if(itineraryTrip!==state.trip.id) {selectedDay='';routeMode='auto';itineraryTrip=state.trip.id;}
    if(requestedDay)selectedDay=requestedDay;
    if(!selectedDay) {
      const now=new Date();
      selectedDay=state.trip.startDate||itineraryDays()[0]||`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    }
  }
  function planPlaceInfo(row) {
    if(!row.placeId)return '독립 일정';
    if(row.placeDeleted)return `삭제된 장소 · 배치 당시 ${row.placeName} · 일정은 유지돼요`;
    return row.currentPlaceName!==row.placeName?`배치 당시 ${row.placeName} · 현재 장소 이름 ${row.currentPlaceName}`:`저장 장소 · ${row.placeName}`;
  }
  function fixedReservations() {
    return state.itinerary.reservations.flatMap(row=>['start','end'].filter(edge=>row[edge+'Local']?.slice(0,10)===selectedDay).map(edge=>({row,edge,local:row[edge+'Local'],zone:row[edge+'Zone']}))).sort((a,b)=>a.local.localeCompare(b.local)||a.row.id.localeCompare(b.row.id)||a.edge.localeCompare(b.edge));
  }
  function reservationCard({row,edge,local,zone}) {
    const endpointLabel=(row,edge)=>row.type==='flight'?(edge==='start'?'출발':'도착'):edge==='start'?'시작':'종료';
    return `<li class="fixed-card ${row.bookingStatus==='cancelled'?'is-cancelled':''}">
        <div>
        <span class="pill ${row.bookingStatus==='cancelled'?'':'orange'}">${row.bookingStatus==='cancelled'?'취소 · 진행하지 않는 예약':'고정 예약'} · ${bookingNames[row.bookingStatus]}</span>
        <h4>${esc(row.title)} · ${endpointLabel(row,edge)}</h4>
        <p><time datetime="${esc(local)}">${esc(local.replace('T',' '))}</time> · ${esc(zone)}</p>${row.startLocal&&row.endLocal?`<small>전체: ${esc(row.startLocal.replace('T',' '))} (${esc(row.startZone)}) → ${esc(row.endLocal.replace('T',' '))} (${esc(row.endZone)})</small>`:'<small>다른 끝의 시각은 미정이에요.</small>'}</div>
        <a class="text-link" href="${tripHref('bookings')}/${row.id}">예약·자료 보기 ${icon('arrow')}</a></li>`;
  }

  function timelineCard(row, index, entries) {
    const linked = row.placeId && !row.placeDeleted;
    const place = linked && state.places.find(item => item.id === row.placeId);
    return `<li id="plan-${row.id}" tabindex="-1"><time>${row.localTime||'미정'}</time>
        <span class="timeline-line" aria-hidden="true"></span>
        <article class="timeline-card">
        <span class="timeline-icon">${icon(row.placeId?'pin':'schedule')}</span>
        <div class="timeline-body">
        <span class="pill">조정 가능 · ${index+1}번째</span>
        <h3>${esc(row.title)}</h3>
        <p>${esc(planPlaceInfo(row))}</p>
        <p>${row.zone?`현지 시각 · ${esc(row.zone)}`:'시간 미정'}${row.durationMinutes?` · ${row.durationMinutes}분`:''}</p>${state.mapsEnabled && place ? YeomoaMaps.placeLinks(place):''}${linked ?`<a class="text-link" href="${tripHref('map')}">같은 날짜 지도 보기 ${icon('arrow')}</a>`:''}${canWrite()?`<div class="plan-actions">
        <button class="secondary" type="button" data-action="edit-plan" data-id="${row.id}" aria-label="${esc(row.title)} · 수정·날짜 이동">수정·날짜 이동</button>
        <button class="secondary" type="button" data-action="plan-up" data-id="${row.id}" ${index===0?'disabled':''} aria-label="${esc(row.title)} · 위로">↑ 위로</button>
        <button class="secondary" type="button" data-action="plan-down" data-id="${row.id}" ${index===entries.length - 1?'disabled':''} aria-label="${esc(row.title)} · 아래로">↓ 아래로</button></div>`:''}</div></article></li>`;
  }

  function renderSchedule() {
    closeMap();
    chooseInitialDay();
    const entries=state.itinerary.entries.filter(row=>row.day===selectedDay),fixed=fixedReservations(),pending=pendingItineraryWrites.get(state.trip.id);
    const outside=state.trip.startDate&&(selectedDay<state.trip.startDate||selectedDay>state.trip.endDate);
    const nearby=Array.from({length:7},(_,i)=>shiftDay(selectedDay,i-3)).filter(Boolean);
    const known=itineraryDays();
    content.innerHTML=heading('A DAY, WELL PLANNED','하루의 동선을 한눈에.','고정된 예약과 직접 정한 하루의 순서를 확인하세요.',canWrite()?button('add-plan',icon('plus')+'일정 추가'):'')+
      tripTools(true)+reminderSettings()+
      (!canWrite()?'<p class="notice">열람 권한이에요. 일정과 예약을 볼 수 있으며 변경은 할 수 없어요.</p>':'')+
      (pending?`<div class="notice"><p>결과를 확인하지 못한 일정 요청이 있어요. 같은 요청을 다시 확인해 주세요.</p>${button('resume-plan','저장 결과 확인','secondary')}</div>`:'')+
      `<section class="date-navigation" aria-label="일정 날짜 선택"><div class="date-controls"><button class="secondary" type="button" data-action="previous-day" ${!shiftDay(selectedDay,-1)?'disabled':''} aria-label="이전 날짜">←</button><label>날짜 선택<input id="itinerary-day" type="date" min="0001-01-01" max="9999-12-31" value="${selectedDay}" required></label><button class="secondary" type="button" data-action="next-day" ${!shiftDay(selectedDay,1)?'disabled':''} aria-label="다음 날짜">→</button>${known.length?`<label>일정·예약 있는 날짜<select id="itinerary-known-day"><option value="">날짜로 바로 이동</option>${known.map(day=>`<option value="${day}">${day}${state.trip.startDate&&(day<state.trip.startDate||day>state.trip.endDate)?' · 여행 기간 밖':''}</option>`).join('')}</select></label>`:''}</div><div class="day-tabs" aria-label="선택일 앞뒤 날짜">${nearby.map(day=>`<button class="day-tab" type="button" data-action="select-day" data-day="${day}" aria-pressed="${day===selectedDay}"><small>${day.slice(0,4)}</small><strong>${day.slice(5).replace('-','.')}<span>${['일','월','화','수','목','금','토'][new Date(day+'T12:00:00Z').getUTCDay()]}</span></strong></button>`).join('')}</div></section>`+
      (!state.trip.startDate?`<p class="notice">여행 날짜는 미정이에요. 위에서 날짜를 골라 일정을 먼저 만들 수 있어요. ${canWrite()?button('edit-trip','여행 날짜 정하기','secondary'):''}</p>`:outside?'<p class="notice">여행 기간 밖의 날짜예요. 기존 일정과 예약은 날짜 변경 후에도 여기에 유지돼요.</p>':'')+
      `<details class="panel day-summary"><summary>${selectedDay} · 하루 요약 <strong>계획 ${entries.length}개 · 예약 시각 ${fixed.length}개</strong></summary><p class="hint">직접 정한 번호와 현지 시각이에요. 시각을 바꿔도 자동 정렬하지 않아요.</p>${entries.length?`<ol>${entries.map((row,index)=>`<li><button type="button" class="text-link" data-action="inspect-plan" data-id="${row.id}">${index+1}. ${esc(row.title)}</button><small>${esc(globalThis.YeomoaMaps?YeomoaMaps.timeLabel(row):row.localTime||'시각 미정')}</small><small>${esc(planPlaceInfo(row))}</small></li>`).join('')}</ol>`:'<p>이 날짜에 직접 정한 일정이 없어요.</p>'}<a class="text-link" href="${tripHref('map')}">${selectedDay} 지도·동선 보기 ${icon('arrow')}</a><p class="hint">고정 예약은 아래에서 별도로 확인해요. 번호에 넣거나 장소로 변환하지 않아요.</p></details>`+
      (globalThis.YeomoaMaps?YeomoaMaps.guidanceHtml(YeomoaMaps.scheduleGuidance(state.itinerary.entries,state.itinerary.reservations,selectedDay),id=>`${tripHref('schedule')}/${id}`,id=>`${tripHref('bookings')}/${id}`):'')+
      (state.mapsEnabled?YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,selectedDay,routeMode),selectedDay,routeMode):'')+
      `<div class="schedule-layout"><section><div class="section-heading"><h2>${selectedDay} <span>하루 일정</span></h2>${button('refresh-schedule','최신 내용 새로고침','secondary')}</div><section class="fixed-reservations" aria-labelledby="fixed-heading"><h3 id="fixed-heading">고정 예약 <small>${fixed.length}개 시각</small></h3><p class="hint">각 출발·도착 또는 시작·종료의 현지 날짜에 표시해요. 서로 다른 타임존의 시각을 시간순 동선으로 해석하지 마세요. 변경은 예약 상세에서 해요.</p>${fixed.length?`<ul class="fixed-list">${fixed.map(reservationCard).join('')}</ul>`:'<p class="hint">이 날짜에 고정된 예약 시각이 없어요.</p>'}</section><div class="section-heading"><h3>직접 정한 순서 <small>${entries.length}개</small></h3><span class="hint">시간 미정도 가능해요</span></div>${entries.length?`<ol class="timeline">${entries.map(timelineCard).join('')}</ol>`:empty('아직 정한 일정이 없어요.','저장한 장소를 넣거나 이동·식사·휴식의 이름을 적어 보세요.',canWrite()?button('add-plan','이 날짜에 일정 추가','secondary'):'')}</section><aside class="panel day-overview"><span class="section-kicker">DAY OVERVIEW</span><h2>${entries.length}개의 계획</h2><p>직접 정한 순서는 시각을 바꿔도 유지돼요. 다른 날짜로 옮기면 그날 맨 뒤에 추가해요.</p><a class="text-link" href="${tripHref('map')}">모아둔 장소 보기 ${icon('arrow')}</a><p class="hint">예정 일정이에요. 장소를 삭제하거나 방문 완료로 바꾸지 않아요.</p></aside></div>`+
      `<details class="unscheduled-reservations"><summary>시각이 미정인 예약 ${state.itinerary.reservations.filter(row=>!row.startLocal&&!row.endLocal).length}개</summary><p class="hint">날짜에 배치하지 않아요. 시작이나 종료 시각을 예약 상세에서 정하면 해당 현지 날짜에 나타나요.</p>${state.itinerary.reservations.filter(row=>!row.startLocal&&!row.endLocal).map(row=>`<p><a class="text-link" href="${tripHref('bookings')}/${row.id}">${esc(row.title)} · ${bookingNames[row.bookingStatus]} · 예약·자료 보기</a></p>`).join('')}</details>`;
  }
  function showPlanForm(id,placeId,draft) {
    const pending=pendingItineraryWrites.get(state.trip.id);
    if(pending)return showPendingPlan(pending);
    const row={...(state.itinerary.entries.find(row=>row.id===id)||{}),...(draft||{})},place=state.places.find(row=>row.id===placeId);
    const selected=row.placeId||placeId||'';
    const options=state.places.map(place=>`<option value="${place.id}" ${place.id===selected?'selected':''}>${esc(place.name)}</option>`).join('');
    const unavailable=selected&&!state.places.some(place=>place.id===selected);
    showDialog(id?'일정 수정·날짜 이동':'하루에 일정을 더해요.',`<p>저장 장소를 다시 배치하거나 독립 일정을 만들어요. 시간을 정하면 현지 IANA 타임존도 직접 확인해 주세요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-entry-id="${id||''}" data-version="${state.itinerary.version}"><div class="form-fields"><label>일정 이름<input name="title" required maxlength="100" value="${esc(row.title||place?.name)}"></label><label>날짜<input name="day" type="date" min="0001-01-01" max="9999-12-31" required value="${row.day||selectedDay}"></label><label>저장 장소 · 선택<select name="placeId"><option value="">독립 일정 · 이동·식사·휴식 등</option>${unavailable?`<option value="${esc(selected)}" selected>삭제된 장소 · ${esc(row.placeName)}</option>`:''}${options}</select></label><p class="hint">장소 이름이 바뀌어도 일정 이름과 배치 당시 이름은 유지돼요. 연결을 바꿀 때 이름도 직접 확인하세요.</p><div class="date-fields"><label>현지 시각 · 선택<input name="localTime" type="time" value="${esc(row.localTime)}"></label><label>IANA 타임존 · 시각 입력 시 필수<input name="zone" maxlength="100" placeholder="Asia/Seoul" value="${esc(row.zone)}" autocomplete="off"></label></div><label>소요 시간 · 선택 (분)<input name="durationMinutes" type="number" min="1" max="1440" step="1" value="${row.durationMinutes||''}"></label></div>${id?`<div class="delete-confirm" hidden><p>이 예정 일정만 삭제할까요? 저장 장소와 예약은 유지돼요.</p><button class="secondary danger" type="submit" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>`:''}${formEnd(id?'수정 저장':'추가하기',id?button('delete-plan','일정 삭제','text-link danger'):'')}</form>`);
  }
  function desiredOrder(entries,id,direction) {
    const ids=entries.map(row=>row.id),index=ids.indexOf(id),next=index+direction;
    if(index<0||next<0||next>=ids.length)return null;
    [ids[index],ids[next]]=[ids[next],ids[index]];return ids;
  }
  function showPlanOrder(id,direction) {
    const pending=pendingItineraryWrites.get(state.trip.id);if(pending)return showPendingPlan(pending);
    const entries=state.itinerary.entries.filter(row=>row.day===selectedDay),ids=desiredOrder(entries,id,direction);if(!ids)return;
    showDialog('하루 순서 변경',`<p>‘${esc(entries.find(row=>row.id===id).title)}’을 ${direction<0?'위':'아래'}로 옮겨요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-mode="order" data-entry-id="${id}" data-direction="${direction}" data-day="${selectedDay}" data-ids="${esc(JSON.stringify(ids))}" data-version="${state.itinerary.version}"><ol>${ids.map(id=>`<li>${esc(entries.find(row=>row.id===id).title)}</li>`).join('')}</ol>${formEnd('이 순서 저장')}</form>`);
  }
  function showPendingPlan(pending) {
    showDialog('저장 결과를 다시 확인해요.',`<p>응답을 확인하지 못한 요청이에요. 입력을 바꾸지 않고 같은 키로 확인하므로 중복 저장을 막아요. 창을 닫거나 새로고침해도 이 탭에서 이어 확인할 수 있어요.</p><form id="itinerary-form" data-trip-id="${state.trip.id}" data-pending="true"><p>${esc(pending.draft.title||'하루 순서 변경')} · ${esc(pending.draft.day)}</p>${formEnd('같은 요청 다시 확인')}</form>`);
  }
  async function savePlan(form,operation) {
    if(form.dataset.conflict==='true'){form.querySelector('.form-error').textContent='최신 내용과 저장 기준을 직접 선택해 주세요.';return;}
    const trip=form.dataset.tripId,identity=getIdentity();
    let pending=pendingItineraryWrites.get(trip);
    if(!pending) {
      const id=form.dataset.entryId,ordering=form.dataset.mode==='order',deleting=operation==='delete';
      const version = Number(form.dataset.version);
      const fields = form.elements;
      const draft = ordering ? {day:form.dataset.day, title:'하루 순서 변경'} : {
        title:fields.title.value, day:fields.day.value, placeId:fields.placeId.value || null,
        localTime:fields.localTime.value || null, zone:fields.zone.value || null,
        durationMinutes:fields.durationMinutes.value ? Number(fields.durationMinutes.value) : null,
      };
      const body = ordering ? {version, day:draft.day, ids:JSON.parse(form.dataset.ids)}
        : deleting ? {version} : {version, ...draft};
      pending = {
        path:itineraryPath(trip) + (ordering ? '/order' : id ? '/'+id : ''),
        method:deleting ? 'DELETE' : ordering || id ? 'PUT' : 'POST',
        body, key:crypto.randomUUID(), draft, entryId:id,
        direction:ordering ? Number(form.dataset.direction) : null,
      };
    }
    pendingItineraryWrites.set(trip,pending);writes.persist();setBusy(form,true);
    try {
      await api(pending.path,pending);
      if(identity!==getIdentity())return;
      pendingItineraryWrites.delete(trip);writes.persist();
      if(pending.draft.day)selectedDay=pending.draft.day;
      if(form.isConnected){setBusy(form,false);closeDialog();}
      toast('일정을 저장했어요.');await loadView();
    } catch(error) {
      if(identity!==getIdentity())return;
      const uncertain=error.code==='NETWORK'||error.status>=500||error.code==='REQUEST_TIMEOUT';
      if(!uncertain){pendingItineraryWrites.delete(trip);writes.persist();}
      if(!form.isConnected)return;
      setBusy(form,false);
      if(uncertain)showPendingPlan(pending);
      else if(form.dataset.pending==='true') {
        // A definitive rejection of a restored request keeps its draft available for explicit reapplication.
        if(expired(error))return;
        if(pending.path.endsWith('/order')) {
          showDialog('하루 순서 변경 충돌',`<form id="itinerary-form" data-trip-id="${trip}" data-mode="order" data-entry-id="${esc(pending.entryId)}" data-direction="${pending.direction}" data-day="${pending.body.day}" data-ids="${esc(JSON.stringify(pending.body.ids))}" data-version="${pending.body.version}"><p>요청한 날짜: ${pending.body.day} · 요청한 순서를 유지했어요. 최신 내용을 보고 같은 방향의 이동을 다시 준비하세요.</p>${formEnd('이 순서 저장')}</form>`);
          formError(document.querySelector('#itinerary-form'),error);
        } else {const id=pending.method==='POST'?null:pending.path.split('/').at(-1);showPlanForm(id,null,pending.draft);formError(document.querySelector('#itinerary-form'),error);}
      } else formError(form,error);
    }
  }
  async function latestPlan(form) {
    const identity=getIdentity();setBusy(form,true);
    try {
      const data=await api(itineraryPath(form.dataset.tripId));if(identity!==getIdentity()||!form.isConnected)return;
      state.itinerary=data;form.dataset.latestVersion=data.version;
      const rows=data.entries,entry=rows.find(row=>row.id===form.dataset.entryId);
      const missing=form.dataset.entryId&&form.dataset.mode!=='order'&&!entry;
      const desired=form.dataset.mode==='order'?desiredOrder(rows.filter(row=>row.day===form.dataset.day),form.dataset.entryId,Number(form.dataset.direction)):null;
      if(desired)form.dataset.latestIds=JSON.stringify(desired);
      const box=form.querySelector('.conflict-box');box.hidden=false;
      box.innerHTML=`<h3>최신 일정 · 버전 ${data.version}</h3><p>내 입력은 유지했어요. 날짜와 순서를 비교한 뒤 직접 다시 저장하세요.</p><ul>${rows.map(row=>`<li>${esc(row.day)} · ${row.position+1}번째 · ${esc(row.title)} · ${esc(row.localTime||'시간 미정')} ${esc(row.zone||'')}${row.durationMinutes?` · ${row.durationMinutes}분`:''}<br>${esc(planPlaceInfo(row))}</li>`).join('')}</ul>${missing?'<p>이 일정은 삭제되었어요. 창을 닫고 새 일정으로 추가해 주세요.</p>':form.dataset.mode==='order'&&!desired?'<p>옮길 항목이나 이웃 순서가 달라졌어요. 창을 닫고 최신 순서에서 다시 선택해 주세요.</p>':button('adopt-plan-version',form.dataset.mode==='order'?'최신 순서에서 같은 방향 이동 준비':'이 버전 기준으로 내 입력 저장 준비','secondary')}`;
      form.querySelector('.form-error').textContent='';
    } catch(error){if(form.isConnected)formError(form,error);}
    finally{if(form.isConnected)setBusy(form,false);}
  }

  const actions = new Set([
    'plan-place', 'inspect-plan', 'add-plan', 'edit-plan', 'resume-plan', 'plan-up', 'plan-down',
    'delete-plan', 'refresh-schedule', 'previous-day', 'next-day', 'select-day', 'adopt-plan-version',
  ]);

  async function act(action, target, form) {
    if(action==='plan-place'&&canWrite()&&state.itineraryEnabled) {
      const trip=state.trip.id,identity=getIdentity();target.disabled=true;
      try {
        const data=await api(itineraryPath(trip));if(identity!==getIdentity() || state.trip?.id!==trip || !target.isConnected || !canWrite()) return;
        state.itinerary=data;chooseInitialDay();showPlanForm(null,target.dataset.id);
      } catch(error){if(target.isConnected && !expired(error)) toast(error.message);}
      finally{if(target.isConnected)target.disabled=false;}
    }
    if(action==='inspect-plan') {
      const row=state.itinerary?.entries.find(row=>row.id===target.dataset.id);
      if(row){selectedDay=row.day;renderSchedule();document.getElementById('plan-'+row.id)?.focus();}
    }
    if(action==='add-plan'&&canWrite())showPlanForm();
    if(action==='edit-plan'&&canWrite())showPlanForm(target.dataset.id);
    if(action==='resume-plan')showPendingPlan(pendingItineraryWrites.get(state.trip.id));
    if(['plan-up','plan-down'].includes(action)&&canWrite())showPlanOrder(target.dataset.id,action==='plan-up'?-1:1);
    if(action==='delete-plan'){form.querySelector('.delete-confirm').hidden=false;form.querySelector('[name="operation"]').focus();}
    if(action==='refresh-schedule')void loadView();
    if(['previous-day','next-day','select-day'].includes(action)) {
      selectedDay=action==='select-day'?target.dataset.day:shiftDay(selectedDay,action==='previous-day'?-1:1);
      renderSchedule();content.querySelector(action==='select-day'?`[data-action="select-day"][data-day="${selectedDay}"]`:`[data-action="${action}"]`)?.focus();
    }
    if(action==='adopt-plan-version') {
      form.dataset.version=form.dataset.latestVersion;form.dataset.conflict='false';
      if(form.dataset.latestIds)form.dataset.ids=form.dataset.latestIds;
      if(form.querySelector('.delete-confirm'))form.querySelector('.delete-confirm').hidden=true;
      form.querySelector('.conflict-box').innerHTML='<p>최신 버전을 기준으로 준비했어요. 입력과 날짜를 확인하고 저장 또는 삭제를 직접 선택해 주세요.</p>';
      form.querySelector('input,button[type="submit"]')?.focus();
    }
  }
  function change(target) {
    if(target.matches('[data-route-mode]')) {
      routeMode=target.value;
      const old=target.closest('.day-route');
      old.outerHTML=YeomoaMaps.routeHtml(YeomoaMaps.dayRoute(state.itinerary.entries,state.places,selectedDay,routeMode),selectedDay,routeMode);
      content.querySelector('.day-route').open=true;content.querySelector('[data-route-mode]')?.focus();
      return true;
    }
    if(['itinerary-day','itinerary-known-day'].includes(target.id)) {
      if(/^\d{4}-\d{2}-\d{2}$/.test(target.value)&&!target.value.startsWith('0000')){selectedDay=target.value;renderSchedule();content.querySelector('#itinerary-day')?.focus();}
      return true;
    }
    return false;
  }

  return {
    todayPanel, chooseInitialDay, renderSchedule, latestPlan, savePlan, change, act,
    handles: action => actions.has(action),
    get day() { return selectedDay; },
    set day(value) { selectedDay = value; },
    get mode() { return routeMode; },
    restore: writes.restore,
    discard(trip) {
      pendingItineraryWrites.delete(trip);
      writes.persist();
    },
    reset() {
      writes.clear();
      selectedDay = '';
      routeMode = 'auto';
      itineraryTrip = null;
    },
  };
};

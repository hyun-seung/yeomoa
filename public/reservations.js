'use strict';

globalThis.createYeomoaReservations = function({
  state, content, getIdentity, currentRoute, canWrite, api, intentKey, clearIntent,
  bookingNames, reminders, tripHref, heading, button, empty, attachments,
  showDialog, closeDialog, formEnd, setBusy, formError, toast, loadView,
}) {
  const {esc, icon, prettyDate} = globalThis.YeomoaPresentation;
  const {deadlineSettings} = reminders;

  const paymentNames = {unpaid:'미결제',paid:'결제 완료','on-arrival':'현장 결제',refunded:'환불 완료'};
  const reservationTypes = {flight:'항공',stay:'숙소',transport:'교통',tour:'투어',other:'기타'};

  function bookingRow(item) {
    const type={flight:'plane',stay:'stay',transport:'train',tour:'pin',other:'bookings'}[item.type];
    const full=currentRoute().screen==='bookings';
    const start=item.startLocal ? `${prettyDate(item.startLocal.slice(0,10))} · ${item.startLocal.slice(11,16)}` : '일시 미정';
    return `<a class="booking" href="${tripHref('bookings')}/${item.id}"><span class="tile ${type}">${icon(type)}</span><span class="grow"><b>${esc(item.title)}</b><small title="${esc(item.startZone||'일시 미정')}">${esc(start)}${full&&item.provider?' · '+esc(item.provider):''}</small></span><span class="meta">${full?`<span class="tag">${paymentNames[item.paymentStatus]}</span>`:''}<span class="tag ${item.bookingStatus==='confirmed'?'green':''}">${bookingNames[item.bookingStatus]}</span><small aria-label="첨부 ${item.fileCount}개">${icon('clip')} ${item.fileCount}</small></span>${icon('right')}</a>`;
  }

  const reservationBadges = item => `<div class="reservation-badges"><span class="pill">${reservationTypes[item.type]}</span><span class="pill green">${bookingNames[item.bookingStatus]}</span><span class="pill">${paymentNames[item.paymentStatus]}</span><span class="pill" data-file-count>파일 ${item.fileCount}개</span></div>`;

  function renderReservations() {
    const item=state.reservation;
    const readOnly=canWrite() ? '' : '<p class="notice">열람 권한이에요. 예약과 자료를 볼 수 있으며 추가·수정·삭제는 할 수 없어요.</p>';
    if (!item) {
      content.innerHTML=heading('YOUR RESERVATIONS','예약도 한곳에.','예약 상태와 결제 상태를 따로 확인하세요.',canWrite() ? button('add-reservation',icon('plus')+'예약 추가') : '')+readOnly+deadlineSettings()+
        (state.reservations.length ? `<section class="panel focus reservation-rows" aria-label="예약 목록">${state.reservations.map(bookingRow).join('')}</section>` : empty('아직 예약이 없어요.','이름과 종류만 정하고, 예약 자료를 함께 모아 보세요.'));
      return;
    }
    const extras=[['예약처',item.provider],['예약번호',item.confirmationNumber],['시작 · 현지 시각',item.startLocal ? `${item.startLocal.replace('T',' ')} (${item.startZone})` : null],['종료 · 현지 시각',item.endLocal ? `${item.endLocal.replace('T',' ')} (${item.endZone})` : null],['취소 기한 · 현지 시각',item.cancelByLocal ? `${item.cancelByLocal.replace('T',' ')} (${item.cancelByZone})` : null],['금액 · 원 통화',item.amount!==null ? `${item.amount} ${item.currency}` : null]].filter(([,value]) => value);
    content.innerHTML=`<a class="text-link" href="${tripHref('bookings')}">← 예약 목록</a>`+heading('RESERVATION DETAILS',item.title,'예약과 결제 상태는 파일 업로드로 바뀌지 않아요.',canWrite() ? button('edit-reservation','예약 수정','secondary') : '')+readOnly+
      `<section class="panel reservation-info">${reservationBadges(item)}${extras.length ? `<dl class="reservation-facts">${extras.map(([label,value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '<p class="hint">예약처·현지 시각·금액은 필요할 때 수정에서 추가하세요.</p>'}</section>
    ${attachments.panel()}`;
    attachments.mount();
  }

  function showReservationForm(editing=false) {
    const item=editing ? state.reservation : {};
    const select=(name,values,value) => `<select name="${name}">${Object.entries(values).map(([key,label]) => `<option value="${key}" ${key===value ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
    const field=(label,name,type='text',max=100) => `<label>${label}<input name="${name}" type="${type}" ${type==='text' ? `maxlength="${max}"` : ''} value="${esc(item[name])}" ${name==='amount' ? 'inputmode="decimal"' : ''}></label>`;
    const cutoff = reminders.hasCancellations() || Object.hasOwn(item,'cancelByLocal')
      ? `<details class="extra-options cancel-options" ${item.cancelByLocal?'open':''}>
        <summary>취소 기한 <span>선택 · 마감 알림</span></summary>
        <div class="extra-fields">
          ${field('취소 기한 · 현지 날짜와 시각','cancelByLocal','datetime-local')}
          ${field('기준 시간대 · 예: Asia/Seoul','cancelByZone')}
          <p class="hint">예약처가 안내한 날짜와 시간대를 입력하세요. 자동으로 취소되지 않아요. 기한을 지우려면 두 칸을 모두 비워 주세요.</p>
        </div>
      </details>` : '';
    showDialog(editing ? '예약 정보 수정' : '예약을 모아 보세요.',`<p>이름과 종류만 입력하면 돼요. 나머지는 선택이에요.</p><form id="reservation-form" data-trip-id="${state.trip.id}" data-reservation-id="${item.id || ''}" data-version="${item.version || ''}"><div class="form-fields"><label>예약 이름<input name="title" required maxlength="100" value="${esc(item.title)}"></label><label>예약 종류${select('type',reservationTypes,item.type || 'flight')}</label>${cutoff}<details class="extra-options"><summary>추가 옵션 <span>상태·예약처·일시·금액</span></summary><div class="extra-fields"><label>예약 상태${select('bookingStatus',bookingNames,item.bookingStatus || 'pending')}</label><label>결제 상태${select('paymentStatus',paymentNames,item.paymentStatus || 'unpaid')}</label>${field('예약처 · 선택','provider')}${field('예약번호 · 선택','confirmationNumber')}${field('시작 · 현지 날짜와 시각','startLocal','datetime-local')}${field('시작 IANA 타임존 · 예: Asia/Seoul','startZone')}${field('종료 · 현지 날짜와 시각','endLocal','datetime-local')}${field('종료 IANA 타임존 · 예: America/Los_Angeles','endZone')}${field('금액 · 원 통화의 십진수','amount','text',60)}${field('통화 · 대문자 3자, 예: KRW','currency','text',3)}<p class="hint">현지 시각과 타임존, 금액과 통화는 각각 함께 입력하세요. 자동 환산·결제·예약 연동은 없어요.</p></div></details></div>${formEnd(editing ? '수정 저장' : '예약 만들기')}</form>`);
  }

  async function saveReservation(form) {
    if (form.dataset.conflict==='true') { form.querySelector('.form-error').textContent='최신 내용을 확인하고 저장 기준을 직접 선택해 주세요.'; return; }
    const identity=getIdentity(), tripId=form.dataset.tripId, id=form.dataset.reservationId;
    const path=`/api/trips/${tripId}/reservations`+(id ? '/'+id : '');
    const body=Object.fromEntries(['title','type','bookingStatus','paymentStatus','provider','confirmationNumber','startLocal','startZone','endLocal','endZone','amount','currency'].map(key => [key,form.elements[key].value || null]));
    if (form.elements.cancelByLocal) {
      body.cancelByLocal=form.elements.cancelByLocal.value || null;
      body.cancelByZone=form.elements.cancelByZone.value.trim() || null;
      if (!!body.cancelByLocal !== !!body.cancelByZone) {
        form.querySelector('.cancel-options').open=true;
        form.querySelector('.form-error').textContent='취소 기한과 기준 시간대를 함께 입력해 주세요.';
        (body.cancelByLocal ? form.elements.cancelByZone : form.elements.cancelByLocal).focus();
        return;
      }
    }
    if (id) body.version=Number(form.dataset.version);
    const method=id ? 'PUT' : 'POST';
    const context='reservation:'+tripId+':'+(id || 'new');
    const key=intentKey(context,path,method,body);
    setBusy(form,true);
    try {
      const data=await api(path,{method,body,key});
      if (identity!==getIdentity() || !form.isConnected) return;
      clearIntent(context); setBusy(form,false); closeDialog(); toast('예약을 저장했어요.');
      if (!id) location.hash=`trip/${tripId}/bookings/${data.reservation.id}`;
      else await loadView();
    } catch (error) { if (identity===getIdentity() && form.isConnected) { setBusy(form,false); formError(form,error); } }
  }

  async function load(path, route, current) {
    if (route.reservationId) {
      const base = path + '/reservations/' + route.reservationId;
      const [detail, files] = await Promise.all([api(base), api(base + '/attachments')]);
      if (!current()) return;
      state.reservation = detail.reservation;
      state.attachments = files.attachments;
      attachments.reconcileQueue();
    } else {
      const data = await api(path + '/reservations');
      if (!current()) return;
      state.reservations = data.reservations;
    }
    renderReservations();
  }

  const conflictLabels = {
    type: '종류', bookingStatus: '예약 상태', paymentStatus: '결제 상태',
    provider: '예약처', confirmationNumber: '예약번호',
    startLocal: '시작 현지 시각', startZone: '시작 타임존',
    endLocal: '종료 현지 시각', endZone: '종료 타임존',
    cancelByLocal: '취소 기한', cancelByZone: '취소 기준 시간대',
    amount: '금액', currency: '통화',
  };
  const conflictValues = {type: reservationTypes, bookingStatus: bookingNames, paymentStatus: paymentNames};

  function conflictDetails(item) {
    return Object.entries(item)
      .filter(([key]) => Object.hasOwn(conflictLabels, key))
      .map(([key, value]) => `${conflictLabels[key]}: ${esc(conflictValues[key]?.[value] || value || '미입력')}`)
      .join('<br>');
  }

  return {bookingRow, load, render:renderReservations, showReservationForm, saveReservation, conflictDetails};
};

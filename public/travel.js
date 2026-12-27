'use strict';

globalThis.createYeomoaTravel = function({
  state, tripHref, canWrite, button, showDialog, resourceMessage, placeArt,
}) {
  const {icon, esc, memberNames, money, minor, budgetUsage, direction} = YeomoaPresentation;
  const tabs = [['home','요약'],['schedule','일정'],['map','장소'],['bookings','예약'],['prep','준비']];
  const ledger = (entry='') => `expenses.html${entry?'?open='+entry:''}#trip/${encodeURIComponent(state.trip.id)}`;
  const label = (key,text) => icon(key)+`<span>${text}</span>`;

  function navigation(screen) {
    const trip = state.trip;
    const links = trip ? tabs.map(([key,text]) => {
      const enabled = (key!=='map'||state.placesEnabled) && (key!=='schedule'||state.itineraryEnabled);
      return enabled ? `<a class="nav-item" href="${tripHref(key)}" ${screen===key?'aria-current="page"':''}>${label(key,text)}</a>`
        : `<button class="nav-item planned" disabled aria-label="${text} · 준비 중">${label(key,text)}</button>`;
    }) : [];
    const expenses = trip && state.expensesEnabled
      ? `<a class="nav-item" href="${ledger()}">${label('wallet','경비')}</a>` : '';
    document.querySelector('#trip-head').hidden = !trip;
    document.querySelector('.quick-add').hidden = !canWrite();
    document.querySelector('#desktop-nav').innerHTML = trip
      ? links.join('')+expenses+button('people',label('people','동행'),'nav-item') : '';
    const mobile = document.querySelector('#mobile-nav');
    mobile.hidden = !trip;
    mobile.innerHTML = trip ? links.slice(0,4).join('')+
      `<button type="button" class="nav-item" data-action="more" aria-haspopup="dialog" ${screen==='prep'?'aria-current="true"':''}>${label('more','더보기')}</button>` : '';
  }

  const row = (key,text,href) => `<a class="manage-row" href="${href}">${label(key,text)}${icon('right')}</a>`;
  function more() {
    showDialog('더보기',`<div class="manage-options travel-menu">
      ${row('prep','준비',tripHref('prep'))}
      ${state.expensesEnabled ? row('wallet','경비',ledger()) : ''}
      ${button('people',label('people','동행')+icon('right'),'manage-row')}
    </div>`);
  }

  function quick() {
    showDialog('빠른 추가',`<div class="manage-options travel-menu quick-menu">
      ${state.itineraryEnabled ? row('schedule','일정 추가',tripHref('schedule')+'/new') : ''}
      ${state.expensesEnabled ? row('wallet','지출 추가',ledger('add')) : ''}
      ${row('prep','할 일 추가',tripHref('prep')+'/new')}
    </div>`);
  }

  // Keep only the current trip's personal marks and aggregate ledger data.
  function overview(name,data) {
    if (name==='visits') {
      if (data.userId!==state.user.id) throw new Error('로그인 계정을 다시 확인해 주세요.');
      const marks = data.marks.filter(m=>m.tripId===state.trip.id && m.visited);
      return {status:'ready',marks};
    }
    const {summary, budgets={}, currencies, members} = data;
    return {status:'ready',summary,budgets,currencies,members};
  }

  function spending(code,data) {
    const total = data.summary.find(s=>s.currency===code)?.total || '0';
    const amount = `<strong>${esc(money(total,code))}</strong>`;
    const limit = data.budgets[code];
    if (!limit) return `<div class="spending">${amount}<small>예산 미설정</small></div>`;
    const digits = data.currencies[code];
    const {left,tenths,percent} = budgetUsage(minor(total,digits),minor(limit,digits));
    return `<div class="spending${left<0n?' over':''}">${amount}
      <progress max="1000" value="${tenths>1000n?1000n:tenths}" aria-label="${esc(code)} 예산 사용률" aria-valuetext="${percent}"></progress>
      <div><b>${left<0n?'예산 초과 · ':''}${percent}</b><small>총 ${esc(money(limit,code))}</small></div></div>`;
  }

  function budget() {
    const data = state.resources.expenses;
    if (!data) return '';
    const codes = data.status==='ready'
      ? [...new Set([...data.summary.map(s=>s.currency),...Object.keys(data.budgets)])].sort() : [];
    const body = resourceMessage('expenses','경비') || codes.map(c=>spending(c,data)).join('') ||
      '<p>아직 기록한 지출과 예산이 없어요.</p>';
    return `<section class="panel trip-budget">
      <h2><a href="${ledger()}">${icon('wallet')}여행 경비 ${icon('right')}</a></h2>
      ${canWrite()?`<a class="secondary" href="${ledger('add')}">${icon('plus')}지출 추가</a>`:''}
      ${body}</section>`;
  }

  function balances(data) {
    const names = memberNames(data.members,state.user.id);
    return data.summary.map(s=>`<p>총 ${esc(money(s.total,s.currency))}</p>
      ${s.balances.map(b=>{
        const name = names.get(b.userId) || '탈퇴한 동행 · '+b.userId.slice(0,6);
        return `<div class="balance-person"><span class="avatar" aria-hidden="true">${esc(Array.from(name)[0])}</span>
          <b>${esc(name)}</b><strong>${esc(money(b.net.replace(/^-/,''),s.currency))} ${direction(b)}</strong></div>`;
      }).join('')}`).join('') || '<p>정산할 지출이 없어요.</p>';
  }

  function moments() {
    const {marks} = state.resources.visits;
    const href = 'atlas.html#trip/'+encodeURIComponent(state.trip.id);
    const list = marks?.slice(0,8).map(m=>{
      const place = state.places.find(p=>'place:'+p.id===m.sourceKey);
      return `<div class="place">${placeArt(place || {category:'sight',name:m.label})}<b>${esc(m.label)}</b></div>`;
    }).join('');
    return `<section class="panel moments">
      <div class="section"><h2>여행의 순간들 ${marks?`<span>${marks.length}곳</span>`:''}</h2>
        <a href="${href}" aria-label="내 방문 기록 전체 보기">전체 보기 ${icon('right')}</a></div>
      ${resourceMessage('visits','방문 기록') || (list
        ? `<p>내가 방문 완료로 표시한 곳이에요.</p><div class="gallery">${list}</div>`
        : `<p>아직 방문 기록이 없어요.</p><a class="text-link" href="${href}">다녀온 곳 표시하기 ${icon('right')}</a>`)}
      </section>`;
  }

  function recap() {
    const data = state.resources.expenses;
    if (!data && !state.resources.visits) return '';
    const settlement = data ? `<section class="panel settlement">
      <div class="section"><h2>동행 정산</h2><a href="${ledger('balance')}" aria-label="동행 정산 전체 보기">전체 보기 ${icon('right')}</a></div>
      ${data.status==='ready' ? balances(data) : '<p>아래 여행 경비에서 불러오기 상태를 확인해 주세요.</p>'}</section>` : '';
    return `<div class="columns trip-recap">${state.resources.visits?moments():''}
      ${data?`<div>${settlement}${budget()}</div>`:''}</div>`;
  }

  return {navigation, quick, more, overview, budget, recap};
};

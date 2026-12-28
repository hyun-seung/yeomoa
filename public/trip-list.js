globalThis.createYeomoaTripList = ({
  state, content, dialog, getIdentity, esc, icon, localToday, dateRange, tripBadge,
  button, empty, atlasLink, showDialog, formEnd, api, intentKey, clearIntent,
  setBusy, toast, loadView, expired,
}) => {
const tripLabels = {all:'내 목록',active:'예정·진행',past:'지난 여행',archive:'보관함'};
let tripFilter = 'all';
let tripQuery = '';

function resetTripSearch() {
  tripFilter = 'all';
  tripQuery = '';
}

function tripControls() {
  const tabs = state.tripManagement ? `<div class="trip-filters" role="group" aria-label="여행 분류">
    ${Object.entries(tripLabels).map(([key,label])=>`<button type="button" data-action="trip-filter" data-filter="${key}">${label} <span></span></button>`).join('')}</div>` : '';
  return `<div class="trip-controls">
    <div class="trip-search">${icon('search')}
      <input id="trip-query" type="search" autocomplete="off" maxlength="120" aria-label="여행 이름 또는 여행지 검색"
        placeholder="여행 이름 또는 여행지 검색" aria-controls="trip-results" value="${esc(tripQuery)}">
      <button type="button" aria-label="검색어 지우기" hidden>${icon('x')}</button>
    </div>${tabs}
  </div><div class="trip-count" role="status"></div><div id="trip-results" aria-live="off"></div>`;
}

function emptyTripList(groups) {
  if (tripQuery.trim()) {
    const other = groups.all.length ? 'all' : groups.archive.length ? 'archive' : null;
    if (other && state.tripManagement) {
      const label = tripLabels[other];
      return empty('이 분류에는 검색 결과가 없어요.', `${label}에 일치하는 여행이 ${groups[other].length}개 있어요.`,
        `<button type="button" class="secondary" data-action="trip-filter" data-filter="${other}">${label} 보기</button>`);
    }
    return empty('검색 결과가 없어요.', '여행 이름이나 여행지를 다른 단어로 검색해 보세요.');
  }
  return tripFilter==='archive' ? empty('보관한 여행이 없어요.','여행 카드의 관리에서 내 목록만 정리할 수 있어요.') :
    empty('여기에 표시할 여행이 없어요.', '다른 분류를 선택하거나 새 여행을 만들어 보세요.');
}

function updateTripResults() {
  const groups = globalThis.YeomoaPresentation.groupTrips(state.trips,tripQuery,localToday());
  for (const tab of content.querySelectorAll('.trip-filters button')) {
    const key = tab.dataset.filter;
    tab.setAttribute('aria-pressed',String(key===tripFilter));
    tab.querySelector('span').textContent = groups[key].length;
  }
  const trips = groups[tripFilter];
  content.querySelector('.trip-search button').hidden = !tripQuery;
  content.querySelector('.trip-count').textContent = tripQuery.trim() ? `${tripLabels[tripFilter]} 검색 결과 ${trips.length}개` : '';
  content.querySelector('#trip-results').innerHTML = trips.length ? `<div class="trip-grid">${trips.map(trip => `<article class="trip-item">
    <a class="trip-card" href="#trip/${esc(trip.id)}/home"><div class="trip-cover"><span>${esc(trip.destination)}</span><strong>GO.</strong><span class="cover-orbit" aria-hidden="true">${icon('plane')}</span></div>
    <div class="trip-info"><h3>${esc(trip.name)}</h3><p>${esc(dateRange(trip))}</p>${state.changeAlerts?`<span class="trip-badge" data-trip-unread="${esc(trip.id)}" ${trip.unreadCount?'':'hidden'}>${tripBadge(trip.unreadCount)}</span>`:''}<span class="trip-card-link">여행 열기 ${icon('arrow')}</span></div></a>
    ${state.tripManagement?`<button type="button" class="trip-manage" data-action="trip-manage" data-id="${esc(trip.id)}" aria-label="${esc(trip.name)} 관리">관리</button>`:''}</article>`).join('')}</div>` : emptyTripList(groups);
}

function tripManager(trip,kind) {
  if (!trip) return;
  const solo = trip.role==='admin' && trip.memberCount===1;
  const archiveLabel = trip.archived?'보관 해제':'보관하기';
  if (!kind) {
    const row = (key,symbol,label)=>`<button type="button" class="manage-row" data-action="trip-option" data-id="${esc(trip.id)}" data-kind="${key}">${icon(symbol)}${label}${icon('right')}</button>`;
    showDialog('여행 관리',`<p class="manage-summary"><strong>${esc(trip.name)}</strong><br>${esc(dateRange(trip))} · ${trip.memberCount}명</p>
      <div class="manage-options">${row('archive','bookmark',archiveLabel)}${row('copy','clip','여행 복제')}</div>
      <p class="hint">보관함은 나에게만 보여요. 보관해도 동행자의 목록과 권한은 그대로예요.</p>
      ${solo?`<button type="button" class="withdraw-link" data-action="trip-option" data-id="${esc(trip.id)}" data-kind="delete">여행 삭제</button>`:'<p class="hint">함께 쓰는 여행은 삭제할 수 없어요.</p>'}`);
    return;
  }
  const form = (title,fields,label)=>showDialog(title,`<form data-trip-manage="${kind}" data-id="${esc(trip.id)}" class="${kind==='delete'?'destructive':''}">
    <div class="form-fields">${fields}</div>${formEnd(label)}</form>`);
  if (kind==='archive') form(archiveLabel,`<p>‘${esc(trip.name)}’ 여행을 ${trip.archived?'내 여행 목록으로 다시 가져올까요?':'내 보관함으로 옮길까요? 언제든 다시 꺼낼 수 있어요.'}</p>`,archiveLabel);
  if (kind==='copy') form('여행 복제',`<p>공동 준비 항목과 내 개인 준비 항목, 장소와 일정을 새 여행에 복사해요. 완료 상태·담당·기한과 Google 연결은 초기화돼요.</p>
    <p class="hint">동행자, 예약과 파일, 경비, 방문 기록은 복사하지 않아요.</p>
    <label>새 여행 이름<input name="name" maxlength="60" required value="${esc(Array.from(trip.name).slice(0,56).join(''))} 복사본"></label>
    ${trip.startDate?`<label>새 출발일<input type="date" name="startDate" value="${esc(trip.startDate)}" required></label><small>여행 기간은 유지하고 일정 날짜를 함께 옮겨요.</small>`:'<small>날짜가 미정인 여행은 복제 후 기간을 정해 주세요.</small>'}`,'복제하기');
  if (kind==='delete' && solo) form('여행 삭제',`<div class="delete-warning">예약 파일, 준비 항목, 방문 기록과 경비를 모두 삭제해요. 복구할 수 없어요. 오프라인에 저장한 여행이라면 먼저 기기 보관함에서 이 여행만 지워 주세요. 남겨 두면 다음 권한 확인 때 보관함 전체가 지워질 수 있어요.</div>
    <label>확인을 위해 ‘${esc(trip.name)}’을 입력해 주세요<input name="name" autocomplete="off" required></label>`,'영구 삭제');
}

async function saveTripManagement(form) {
  const trip = state.trips.find(t=>t.id===form.dataset.id);
  const kind = form.dataset.tripManage;
  const identity = getIdentity();
  if (!trip) return;
  const fields = new FormData(form);
  const path = '/api/trips/'+trip.id+(kind==='delete'?'':'/'+kind);
  const method = {archive:'PUT',copy:'POST',delete:'DELETE'}[kind];
  const body = kind==='archive'?{archived:!trip.archived,version:trip.archiveVersion}:
    {version:trip.version,name:fields.get('name')};
  if (kind==='copy') body.startDate=fields.get('startDate');
  const context = 'manage:'+trip.id+':'+kind;
  const key = intentKey(context,path,method,body);
  setBusy(form,true);
  const box = form.querySelector('.form-error');
  box.textContent='';
  try {
    const result = await api(path,{method,body,key});
    if (identity!==getIdentity() || !form.isConnected) return;
    clearIntent(context);
    dialog.close();
    if (kind==='copy') {
      resetTripSearch();
      toast('새 여행에 복제했어요.');
      location.hash='trip/'+result.trip.id+'/home';
    } else {
      if (kind==='archive') tripFilter=trip.archived?'all':'archive';
      toast(kind==='delete'?'여행을 삭제했어요.':trip.archived?'보관을 해제했어요.':'내 보관함에 옮겼어요.');
      await loadView();
    }
  } catch(error) {
    if (identity!==getIdentity() || !form.isConnected || expired(error)) return;
    setBusy(form,false);
    box.textContent=error.message;
    if ([403,404,409].includes(error.status)) box.insertAdjacentHTML('beforeend',button('refresh-trips','목록 새로고침','secondary'));
  }
}

function renderTrips() {
  content.innerHTML = `<section class="product-intro"><span class="eyebrow">LESS PLANNING. MORE TRAVEL.</span><h1>여행 준비부터 일정까지,<br><em>한곳에서 가볍게.</em></h1><p>${esc(state.user.displayName)}님, 다음 여행은 어디로 떠나나요?<br>날짜가 정해지지 않아도 준비를 시작할 수 있어요.</p></section>
    ${atlasLink()}<div class="section-heading trips-heading"><h2>나의 여행</h2>${button('create-trip', icon('plus') + '여행 만들기')}</div>
    ${state.trips.length ? tripControls() : empty('아직 여행이 없어요.', '첫 여행의 이름과 목적지를 정해 보세요.')}
    <p class="hint">같은 서버에 접속한 동행자와 여행 정보를 함께 확인해요.</p>`;
  if (!state.trips.length) return resetTripSearch();
  const input = content.querySelector('#trip-query');
  // Leave the input in place during Korean IME composition and tab changes.
  input.addEventListener('input', () => {
    tripQuery = input.value;
    updateTripResults();
  });
  content.querySelector('.trip-search button').addEventListener('click', () => {
    input.value = tripQuery = '';
    input.focus();
    updateTripResults();
  });
  updateTripResults();
}


  function selectFilter(value) {
    tripFilter = value;
    updateTripResults();
    content.querySelector('.trip-filters [aria-pressed=true]').focus({preventScroll:true});
  }
  return Object.freeze({reset: resetTripSearch, render: renderTrips,
    manage: tripManager, save: saveTripManagement, selectFilter});
};

'use strict';

globalThis.createYeomoaPlaces = function({state, api, canWrite, expired, toast, button, empty,
                                         placeArt, placeCategories, day, reload, refreshMap}) {
  const {icon, esc} = globalThis.YeomoaPresentation;
  let tripId, search = '', category = 'all', popular = false;
  let active, retry;

  function reset(nextTrip) {
    active = retry = null;
    if (nextTrip !== tripId) {
      tripId = nextTrip;
      search = '';
      category = 'all';
      popular = false;
    }
  }

  function voteControl(place) {
    if (!state.placeVotesEnabled) return '';
    const count = '<b>'+place.voteCount+'표</b>';
    if (!canWrite()) return '<span class="place-score">동행자 투표 '+count+'</span>';
    const pending = active?.id === place.id;
    const uncertain = retry?.id === place.id;
    const label = pending ? '확인 중…' : uncertain ? '다시 확인' : place.voted ? '투표 취소' : '가고 싶어요';
    return `<button type="button" class="place-vote" data-vote="${place.id}"
      aria-label="${esc(place.name)} · ${label} · ${place.voteCount}표" aria-pressed="${place.voted}"
      aria-disabled="${!!active || (!!retry && !uncertain)}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.5 12.5C-2 6 6.5-1 12 5.5 17.5-1 26 6 20.5 12.5Z"/></svg>
      ${label}${count}</button>`;
  }

  function card(place) {
    const itinerary = state.itinerary;
    const order = itinerary?.entries.filter(row => row.day === day())
      .map((row,i) => row.placeId === place.id ? i+1 : null).filter(Boolean);
    const query = encodeURIComponent([place.name,place.address].filter(Boolean).join(' '));
    const link = state.mapsEnabled ? YeomoaMaps.placeLinks(place) :
      `<a class="text-link" href="https://www.google.com/maps/search/?api=1&amp;query=${query}" target="_blank"
        rel="noopener noreferrer" aria-label="${esc(place.name)} · Google Maps에서 검색 (새 탭)">Google Maps에서 검색 ↗</a>`;
    return `<li class="place-card" id="place-${place.id}" tabindex="-1">
      <div class="place-illustration">${placeArt(place)}</div>
      <div class="place-info">
        <span class="section-kicker">${placeCategories[place.category]}</span>
        <h2>${esc(place.name)}</h2>
        <p class="place-address">${icon('pin')}${esc(place.address || '주소 미입력')}</p>
        <small>저장한 사람 · ${esc(place.creatorName)} · 직접 입력${place.googlePlaceId?' · Google Place ID 연결':''}</small>
        ${itinerary ? `<small>${day()} 일정 · ${order.join(', ')||'미배치'}</small>` : ''}
      </div>
      ${voteControl(place)}
      <div class="place-actions">${link}
        ${canWrite() && state.itineraryEnabled ? `<button type="button" class="secondary" data-action="plan-place" data-id="${place.id}">일정에 추가</button>` : ''}
        ${canWrite() ? `<button type="button" class="secondary" data-action="edit-place" data-id="${place.id}" aria-label="${esc(place.name)} 수정">수정</button>` : ''}
      </div>
    </li>`;
  }

  const searchQuery = () => search.trim().toLocaleLowerCase('ko-KR');
  const matchesSearch = (place,query) => [place.name,place.address || '']
    .some(value => value.toLocaleLowerCase('ko-KR').includes(query));

  function reveal(place) {
    if (!matchesSearch(place,searchQuery())) search = '';
    if (category !== place.category) category = 'all';
  }

  function results(message = '') {
    const query = searchQuery();
    const rows = state.places.filter(place => (category === 'all' || place.category === category) && matchesSearch(place,query));
    // Stable sort keeps the original save order on ties without reordering the map.
    if (state.placeVotesEnabled && popular) rows.sort((a,b) => b.voteCount - a.voteCount);
    const noResults = state.places.length
      ? empty('검색 조건에 맞는 장소가 없어요.','이름·주소나 종류 필터를 바꿔 보세요.',button('clear-places','검색·필터 초기화','secondary'))
      : empty('첫 장소를 모아 보세요.','이름만 적어도 저장할 수 있어요.',canWrite()?button('add-place','장소 추가'):'');
    const list = document.querySelector('#place-results');
    if (!list) return;
    const focused = list.querySelector(':focus');
    const focus = focused?.dataset.vote || (focused?.dataset.action === 'retry-vote' && active?.id);
    const status = document.querySelector('#place-status');
    status.textContent = rows.length+'곳 표시 · 전체 '+state.places.length+'곳'+(message ? ' · '+message : '');
    const refresh = document.querySelector('[data-refresh-places]');
    if (refresh) refresh.disabled = !!active;
    list.innerHTML = (retry ? `<p class="notice" role="alert">투표 결과를 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요. ${button('retry-vote','다시 확인','secondary')}</p>` : '') +
      (rows.length ? `<ul class="place-list">${rows.map(card).join('')}</ul>` : noResults);
    if (focus) list.querySelector(`[data-vote="${focus}"]`)?.focus();
  }

  async function vote(id) {
    if (active || !canWrite() || !state.placeVotesEnabled || (retry && retry.id !== id)) return;
    const place = state.places.find(row => row.id === id);
    if (!place) return;
    const base = '/api/trips/'+tripId+'/places';
    const {version, memberVersion, voteVersion} = place;
    const request = retry || {id, key:crypto.randomUUID(), body:{voted:!place.voted,version,memberVersion,voteVersion}};
    let message = '';
    active = request;
    retry = null;
    results();
    try {
      if (!request.saved) {
        await api(base+'/'+id+'/vote',{method:'PUT',body:request.body,key:request.key});
        if (active !== request) return;
        request.saved = true;
      }
      const data = await api(base);
      if (active !== request) return;
      // Vote totals alone must not reset an open map or its search results.
      const previous = state.places;
      const placesChanged = previous.length !== data.places.length || data.places.some((row,i) =>
        row.id !== previous[i].id || row.version !== previous[i].version);
      state.places = data.places;
      if (placesChanged && state.mapsEnabled) refreshMap();
      const updated = data.places.find(row => row.id === id);
      message = updated ? updated.name+' '+updated.voteCount+'표' : '장소가 삭제됐어요.';
    } catch (error) {
      if (active !== request || expired(error)) return;
      if ([404,409].includes(error.status)) {
        toast('장소나 투표가 변경됐어요. 최신 목록을 확인해 주세요.');
        return reload();
      }
      if (request.saved || error.code === 'NETWORK' || error.status >= 500 || error.code === 'REQUEST_TIMEOUT') {
        retry = request;
      } else {
        toast(error.message);
      }
    } finally {
      if (active === request) {
        active = null;
        results(message);
      }
    }
  }

  function mount(panel) {
    if (!canWrite()) active = retry = null;
    const filters = [['all','전체'],...Object.entries(placeCategories)];
    panel.innerHTML = `<div class="places-toolbar">
      <label class="place-search">저장한 장소 검색<input id="place-search" type="search" maxlength="200"
        placeholder="이름 또는 주소" value="${esc(search)}" aria-controls="place-results"></label>
      ${button('clear-places','검색·필터 초기화','secondary')}
      <div class="filter-row" aria-label="장소 종류 필터">
        ${filters.map(([value,label]) => `<button class="chip" type="button" data-action="place-filter"
          data-value="${value}" aria-pressed="${category===value}">${label}</button>`).join('')}
      </div></div>
      ${state.placeVotesEnabled ? `<div class="vote-toolbar">
        <div><h2>동행자 투표</h2><p class="hint">${canWrite()?'가고 싶은 곳마다 한 표씩 선택하세요.':'장소별 투표 결과를 볼 수 있어요.'}</p></div>
        <div class="vote-sort" role="group" aria-label="장소 정렬">
          <button type="button" data-sort="saved" aria-pressed="${!popular}">저장순</button>
          <button type="button" data-sort="popular" aria-pressed="${popular}">인기순</button>
        </div>
        <button type="button" class="text-link" data-refresh-places>새로고침</button>
      </div>` : ''}
      <p class="hint">직접 입력한 공동 장소예요. 일정에 여러 번 배치해도 장소는 그대로 보관해요. 실제 방문 기록과는 별개예요.</p>
      <p id="place-status" class="hint" role="status"></p><div id="place-results"></div>`;
    const input = panel.querySelector('#place-search');
    input.oninput = () => { search = input.value; results(); };
    panel.onclick = event => {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.hasAttribute('data-refresh-places')) return reload();
      if (target.dataset.vote) return void vote(target.dataset.vote);
      if (target.dataset.action === 'retry-vote') return void vote(retry?.id);
      if (target.dataset.sort) popular = target.dataset.sort === 'popular';
      else if (target.dataset.action === 'place-filter') category = target.dataset.value;
      else if (target.dataset.action === 'clear-places') {
        category = 'all';
        search = input.value = '';
        input.focus();
      } else return;
      for (const chip of panel.querySelectorAll('[data-action="place-filter"]'))
        chip.setAttribute('aria-pressed',chip.dataset.value === category);
      for (const sort of panel.querySelectorAll('[data-sort]'))
        sort.setAttribute('aria-pressed',popular === (sort.dataset.sort === 'popular'));
      results();
    };
    results();
  }

  return {mount, reset, reveal};
};

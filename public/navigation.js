globalThis.YeomoaNavigation = (() => {
  const {shiftDay} = globalThis.YeomoaPresentation;
  function isCalendarDay(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && shiftDay(value,0)===value;
  }

  function currentRoute() {
    const hash = location.hash.slice(1);
    const invite = /^invite\/([A-Za-z0-9_-]{43})$/.exec(hash);
    if (invite) return {screen:'invite', token:invite[1]};
    const place = /^trip\/([a-zA-Z0-9-]+)\/map\/([a-zA-Z0-9-]+)(?:\/(\d{4}-\d{2}-\d{2}))?$/.exec(hash);
    if (place) return {tripId:place[1], screen:'map', placeId:place[2], day:isCalendarDay(place[3]) ? place[3] : undefined};
    const trip = /^trip\/([a-zA-Z0-9-]+)\/(home|prep|bookings|map|schedule)(?:\/([a-zA-Z0-9-]+))?$/.exec(hash);
    return trip ? {tripId:trip[1], screen:trip[2],taskId:trip[2]==='prep'?trip[3]:undefined,reservationId:trip[2]==='bookings' ? trip[3] : undefined,entryId:trip[2]==='schedule'?trip[3]:undefined} : {screen:'trips'};
  }

  function create({
    state, content, dialog, nextView, getView, getIdentity, beforeLoad, clearTripData, clearOfflineData, resetPlaces,
    renderShell, renderAuth, renderTrips, renderInvite, api, setReminders,
    loadTripScreen, tripHref, openNew, refreshTripPermissions, expired, empty, button,
  }) {
    async function loadView(focus=false) {
      beforeLoad();

      const id=nextView(), identity=getIdentity(), route=currentRoute();
      clearTripData();
      resetPlaces(route.tripId);
      renderShell();content.removeAttribute('aria-busy');
      if(!state.user){renderAuth();return;}
      content.innerHTML='<div class="empty" role="status">여행 정보를 불러오는 중이에요.</div>';
      content.setAttribute('aria-busy','true');
      const current=()=>id===getView()&&identity===getIdentity();
      try {
        if(route.screen==='invite')renderInvite();
        else if(!route.tripId){const data=await api('/api/trips');if(!current())return;state.trips=data.trips;renderTrips();}
        else {
          const path=`/api/trips/${route.tripId}`;
          const data=await api(path);if(!current())return;
          state.trip=data.trip;setReminders(data.reminders);renderShell();
          await loadTripScreen(path, route, current, id, identity);
        }
        if(current()){renderShell();if(focus){content.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}}
        if (current() && (route.entryId==='new' || route.taskId==='new')) {
          history.replaceState(null,'',tripHref(route.screen));
          await openNew(route);
        }
      } catch(error) {
        if (!current() || currentRoute().tripId !== route.tripId) return;
        if (route.tripId && !state.trip && [403, 404].includes(error.status)) {
          void clearOfflineData();
        }
        if (route.reservationId && state.trip && [403,404].includes(error.status)) {
          setReminders(null);
          await refreshTripPermissions();
          if (!current()) return;
          content.innerHTML=empty('이 예약을 열 수 없어요.',error.message,
            `<a class="text-link" href="${tripHref('bookings')}">예약 목록으로</a>`);
          return;
        }
        if(!expired(error))content.innerHTML=empty(error.status===404?'이 여행을 열 수 없어요.':'불러오지 못했어요.',error.message,button('retry','다시 불러오기','secondary')+' <a class="text-link" href="#trips">내 여행으로</a>');
      } finally {if(current())content.removeAttribute('aria-busy');}
    }

    function hashChanged() {
      if (dialog.open) dialog.close();
      void loadView(true);
    }
    return Object.freeze({loadView, hashChanged});
  }
  return Object.freeze({isCalendarDay, currentRoute, create});
})();

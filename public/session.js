// Shared request and session state; navigation and rendering stay with the app.
globalThis.createYeomoaSession = ({
  state, getIdentity, getView, currentRoute, historyAccessLost,
  handlePermissionDenial, restore, toast,
}) => {
  // Only a trip-level collection denial establishes loss of access to the whole trip.
  const tripCollections = Object.freeze(['tasks','members','places','reservations','itinerary','expenses']);

  async function api(path, {method='GET', body, key, signal} = {}) {
    const identity=getIdentity(), view=getView();
    let response;
    try {
      response = await fetch(path, {method, signal, credentials:'same-origin', cache:'no-store', headers:{
        ...(body !== undefined ? {'Content-Type':'application/json'} : {}),
        ...(method !== 'GET' ? {'X-CSRF-Token':state.csrf} : {}),
        ...(key ? {'Idempotency-Key':key} : {}),
      }, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
    } catch { throw Object.assign(new Error('연결을 확인해 주세요. 저장 결과가 불확실할 수 있어요. 같은 입력으로 다시 시도하면 중복 저장을 막아요.'), {code:'NETWORK'}); }
    let data;
    try { data = await response.json(); }
    catch { throw Object.assign(new Error('응답을 확인하지 못했어요. 같은 입력으로 다시 시도해 주세요.'), {code:'NETWORK'}); }
    if (!response.ok) {
      // A collection belongs to the trip itself. A missing individual booking
      // or attachment, however, does not establish loss of membership.
      if (identity===getIdentity() && view===getView() && state.trip && state.historyEnabled &&
          method==='GET' && [403,404].includes(response.status) &&
          currentRoute().tripId===state.trip.id &&
          tripCollections.some(resource =>
            path === `/api/trips/${state.trip.id}/${resource}`)) {
        historyAccessLost();
      }
      if(identity===getIdentity()&&view===getView()&&[401,403,404].includes(response.status)&&/\/trips\/[a-zA-Z0-9-]+$/.test(path)) void globalThis.YeomoaOffline?.clear().catch(()=>{});
      if (identity===getIdentity() && view===getView() && (method!=='GET' || path!==`/api/trips/${state.trip?.id}`)) {
        handlePermissionDenial(path,data.error?.code);
      }
      throw Object.assign(new Error(data.error?.message || '요청에 실패했어요.'), {code:data.error?.code, status:response.status});
    }
    return data;
  }


  async function clearOfflineData() {
    try { await globalThis.YeomoaOffline?.clear(); }
    catch { toast('기기 저장본을 지우지 못했어요. 브라우저 사이트 데이터를 삭제해 주세요.'); }
  }

  function applySession(data) {
    state.user = data.user;
    state.csrf = data.csrf;
    state.placesEnabled=data.features?.places===true;
    state.placeVotesEnabled=data.features?.placeVotes===true;
    state.itineraryEnabled=data.features?.itinerary===true;
    state.mapsEnabled=data.features?.maps===true&&!!globalThis.YeomoaMaps;
    state.invitationManagementEnabled=data.features?.invitationManagement===true;
    state.memberRolesEnabled=data.features?.memberRoles===true;
    state.adminTransferEnabled=data.features?.adminTransfer===true;
    state.memberExitEnabled=data.features?.memberExit===true;
    state.historyEnabled=data.features?.history===true;
    state.changeAlerts=state.historyEnabled && data.features?.changeAlerts===true;
    state.atlasEnabled=data.features?.atlas===true;
    state.accountEnabled=data.features?.accountManagement===true;
    state.tripManagement=data.features?.tripManagement===true;
    state.expensesEnabled=data.features?.expenses===true;
    state.tripExportEnabled=data.features?.tripExport===true;
    restore();
  }

  return Object.freeze({api, applySession, clearOfflineData, tripCollections});
};

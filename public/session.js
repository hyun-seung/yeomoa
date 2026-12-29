// Shared request and session state; navigation and rendering stay with the app.
globalThis.createYeomoaSession = ({
  state, getIdentity, getView, currentRoute, historyAccessLost,
  handlePermissionDenial, restore, toast,
}) => {
  // A missing individual booking or attachment does not establish loss of membership.
  const tripCollections = Object.freeze(['tasks','members','places','reservations','itinerary','expenses']);
  let readSequence = 0;
  let confirmedRead = 0;

  async function api(path, {method='GET', body, key, signal} = {}) {
    const identity=getIdentity(), view=getView();
    const tripId = state.trip?.id;
    const tripPath = `/api/trips/${tripId}`;
    const tripRead = method === 'GET' && tripId && path === tripPath;
    const collectionRead = method === 'GET' && tripId &&
      tripCollections.some(resource => path === tripPath + '/' + resource);
    const accessRead = tripRead || collectionRead ||
      (method === 'GET' && tripId && path.startsWith(tripPath + '/history?'));
    const sequence = accessRead ? ++readSequence : 0;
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
    const currentTrip = accessRead && identity === getIdentity() && view === getView() &&
      state.trip?.id === tripId && currentRoute().tripId === tripId;
    if (response.ok) {
      // A valid trip read also supersedes older denials from other panels.
      if (currentTrip && tripRead && data?.trip?.id === tripId &&
          ['admin', 'editor', 'viewer'].includes(data.trip.role)) {
        confirmedRead = Math.max(confirmedRead, sequence);
      }
      return data;
    }
    const error = Object.assign(new Error(data?.error?.message || '요청에 실패했어요.'),
      {code: data?.error?.code, status: response.status});
    if (currentTrip && sequence < confirmedRead && [401, 403, 404].includes(response.status)) {
      // Let the panel recover without treating the obsolete status as a new denial.
      throw Object.assign(new Error('여행 접근 정보가 갱신됐어요. 다시 시도해 주세요.', {cause: error}),
        {code: 'STALE_ACCESS'});
    }
    if (currentTrip && collectionRead && state.historyEnabled && [403, 404].includes(response.status)) {
      historyAccessLost();
    }
    // The caller of a trip GET checks its own request order before clearing
    // the vault. A refused edit alone does not imply loss of read access.
    if (identity === getIdentity() && view === getView()) {
      const tripRequest = /\/trips\/[a-zA-Z0-9-]+$/.test(path);
      if (tripRequest && method !== 'GET' && response.status === 404) void clearOfflineData();
      if (!tripRequest || method !== 'GET') handlePermissionDenial(path, error.code);
    }
    throw error;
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

  function clearTripData() {
    Object.assign(state, {
      trip: null, tasks: [], members: [], reservations: [], reservation: null,
      attachments: [], places: [], itinerary: null, resources: {},
      completion: {done: 0, total: 0, percent: 0},
    });
  }

  return Object.freeze({api, applySession, clearOfflineData, clearTripData, tripCollections});
};

// Navigation only clears the displayed data. Leaving a trip or account also
// invalidates pending work and removes drafts in the corresponding scope.
globalThis.createYeomoaSessionCleanup = ({
  state, clearTripData, clearOfflineData, advanceIdentity, advanceView, permissions,
  homeUI, historyUI, closeMap, attachments, clearDialog, placeWrites, itineraryUI,
  resetTripSearch, intents, invitations, members, reminders, placeList, tripView,
}) => {
  function clearIdentity(purge = true) {
    homeUI.reset();
    if (purge) void clearOfflineData();
    historyUI.discard();
    closeMap();
    attachments.reset();
    clearDialog();

    // Both stores use the outgoing account ID to remove the saved requests.
    placeWrites.clear();
    itineraryUI.reset();
    resetTripSearch();
    advanceIdentity();
    advanceView();
    clearTripData();
    Object.assign(state, {
      user: null, trips: [], placesEnabled: false, itineraryEnabled: false, mapsEnabled: false,
    });
    intents.clear();
    invitations.reset();
    members.reset();
    permissions.invalidate();
    Object.assign(state, {
      memberRolesEnabled: false, adminTransferEnabled: false, memberExitEnabled: false,
      historyEnabled: false, changeAlerts: false, tripExportEnabled: false,
    });
    reminders.reset();
    state.invitationManagementEnabled = false;
    placeList.reset();
    state.placeVotesEnabled = false;
    tripView.reset();
  }

  function discardTrip() {
    const tripId = state.trip?.id;
    historyUI.discard();
    attachments.reset(tripId);
    closeMap();
    placeList.reset();
    clearDialog();
    members.reset();
    invitations.reset();
    advanceView();
    permissions.invalidate();
    clearTripData();
    state.trips = state.trips.filter(row => row.id !== tripId);
    intents.clear();
    placeWrites.discardTrip(tripId);
    itineraryUI.discard(tripId);
  }

  return Object.freeze({clearIdentity, discardTrip});
};

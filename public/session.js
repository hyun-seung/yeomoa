// Tab notifications carry no credentials. Recheck the cookie on return in case
// the browser suspended the page or the account changed outside this app.
globalThis.watchYeomoaSession = ({snapshot, changed, expired, verified, unavailable}) => {
  let sequence = 0, channel;
  try { channel = new BroadcastChannel('yeomoa-session'); }
  catch { /* Focus and page restoration still recheck the session. */ }
  if (channel) channel.onmessage = event => {
    if (event.data !== 'changed') return;
    sequence++;
    changed();
  };

  async function check() {
    const before = snapshot();
    if (!before.id) return;
    const checkId = ++sequence;
    const current = () => {
      const now = snapshot();
      return checkId === sequence && now.id === before.id && now.csrf === before.csrf;
    };
    let session;
    try {
      const response = await fetch('/api/session', {cache:'no-store', signal:AbortSignal.timeout(10000)});
      session = await response.json();
      if (response.status === 401 && session?.error?.code === 'AUTH_EXPIRED') {
        if (current()) expired();
        return;
      }
      if (!response.ok || !session?.csrf || !(session.user === null || session.user?.id)) throw new Error();
    } catch {
      if (current()) unavailable?.();
      return;
    }
    if (!current()) return;
    if (session.user === null) expired();
    else if (session.user.id !== before.id || session.csrf !== before.csrf) changed();
    else verified?.();
  }

  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  window.addEventListener('pageshow', event => { if (event.persisted) void check(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  return () => channel?.postMessage('changed');
};

globalThis.watchYeomoaStandalone = snapshot => {
  let redirected = false;
  function returnHome() {
    if (redirected) return;
    redirected = true;
    document.querySelector('dialog[open]')?.close();
    document.body.hidden = true;
    location.replace('/#trips');
  }
  // The main page checks the session again before purging an anonymous vault.
  globalThis.watchYeomoaSession({snapshot, changed:returnHome, expired:returnHome});
};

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
    const deadline = globalThis.AbortSignal?.timeout?.(method === 'GET' ? 20_000 : 75_000);
    const requestSignal = signal && deadline && AbortSignal.any
      ? AbortSignal.any([signal, deadline]) : signal || deadline;
    let response;
    let data;
    try {
      response = await fetch(path, {method, signal:requestSignal, credentials:'same-origin', cache:'no-store', headers:{
        ...(body !== undefined ? {'Content-Type':'application/json'} : {}),
        ...(method !== 'GET' ? {'X-CSRF-Token':state.csrf} : {}),
        ...(key ? {'Idempotency-Key':key} : {}),
      }, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
      data = await response.json();
      if (!data || typeof data !== 'object') throw new Error();
    } catch {
      const reason = deadline?.aborted ? '응답 시간이 초과됐어요.' :
        response ? '응답을 확인하지 못했어요.' : '연결을 확인해 주세요.';
      const retry = method === 'GET' ? ' 다시 불러와 주세요.' : ' 저장 여부가 불확실해요. 같은 입력으로 다시 시도해 주세요.';
      throw Object.assign(new Error(reason + retry), {code:'NETWORK'});
    }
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
      {code: response.status === 408 ? 'REQUEST_TIMEOUT' : data?.error?.code, status: response.status});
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

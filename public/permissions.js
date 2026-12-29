globalThis.createYeomoaPermissions = ({
  state, content, dialog, currentRoute, getIdentity, getView, api, expired, tripBadge,
  historyUI, applyUnread, setReminders, attachments, canWrite, renderShell, renderTrip,
  reservations, renderPlaces, itineraryUI, members, invitations, syncRoleForm, toast,
  historyAccessLost, clearOfflineData,
}) => {
  let permissionSequence = 0;

  async function refreshAlerts() {
    if (!state.user || !state.changeAlerts || document.hidden || !navigator.onLine || dialog.open) return;
    if (state.trip) return refreshTripPermissions();
    if (currentRoute().screen!=='trips') return;
    const identity=getIdentity(), view=getView(), sequence=++permissionSequence;
    try {
      const {trips}=await api('/api/trips');
      if (identity!==getIdentity() || view!==getView() || sequence!==permissionSequence || dialog.open) return;
      const counts=new Map(trips.map(row=>[row.id,row.unreadCount]));
      for (const trip of state.trips) trip.unreadCount=counts.get(trip.id) || 0;
      for (const badge of content.querySelectorAll('[data-trip-unread]')) {
        const count=counts.get(badge.dataset.tripUnread) || 0;
        badge.innerHTML=tripBadge(count);
        badge.hidden=!count;
      }
    } catch (error) {
      if (identity===getIdentity() && view===getView() && sequence===permissionSequence) expired(error);
    }
  }


  function handlePermissionDenial(path,code) {
    if (code!=='READ_ONLY' && code!=='ADMIN_ONLY') return;
    const tripId=state.trip?.id;
    if (!tripId || currentRoute().tripId!==tripId) return;
    // A refused write is authoritative even if the follow-up read fails.
    if (code==='READ_ONLY' && (path===`/api/trips/${tripId}` || path.startsWith(`/api/trips/${tripId}/`))) applyTripRole('viewer');
    void refreshTripPermissions();
  }

  function applyTripRole(role) {
    if(state.trip.role===role)return;
    state.trip={...state.trip,role};
    if (role === 'viewer') attachments.pauseWrites();
    state.members=state.members.map(member=>{
      const current={...member,...(member.id===state.user?.id?{role}:{})};
      if(role!=='admin')delete current.version;
      return current;
    });
    renderShell();
    const route=currentRoute();
    if(['home','prep'].includes(route.screen))renderTrip();
    else if (route.screen === 'bookings') reservations.render();

    else if(route.screen==='map' && state.placesEnabled)renderPlaces();
    else if(route.screen==='schedule' && state.itinerary)itineraryUI.renderSchedule();
    if(dialog.open) {
      if (members.active || invitations.active || historyUI.active || dialog.querySelector('.quick-menu')) {historyUI.discard();dialog.close();toast('현재 권한을 새로 확인했어요.');}
      else {
        dialog.querySelectorAll('form').forEach(syncRoleForm);
        const error=dialog.querySelector('.form-error');
        if(error)error.textContent=canWrite()?'편집 권한을 확인했어요. 입력을 확인하고 저장해 주세요.':'열람 권한으로 변경되었어요. 입력은 유지했지만 저장할 수 없어요.';
      }
    }
  }

  async function refreshTripPermissions() {
    // A newer history count supersedes this count, never the trip access decision.
    const revision=historyUI.revision;
    const tripId = state.trip?.id;
    if (!tripId || currentRoute().tripId !== tripId) return;
    const identity = getIdentity(), view = getView(), sequence = ++permissionSequence;
    const current = () => identity === getIdentity() && view === getView() &&
      sequence === permissionSequence && state.trip?.id === tripId && currentRoute().tripId === tripId;
    let data;
    try {
      data = await api(`/api/trips/${tripId}`);
    } catch (error) {
      if (!current() || error.code === 'STALE_ACCESS' || expired(error)) return;
      if (error.status === 403 || error.status === 404) {
        if (state.historyEnabled) return historyAccessLost();
        // Older servers have no history panel but still need to revoke offline access.
        void clearOfflineData();
      }
      setReminders(null);
      return;
    }
    if (!current()) return;
    if (data?.trip?.id !== tripId || !['admin', 'editor', 'viewer'].includes(data.trip.role)) {
      setReminders(null);
      return;
    }
    if (revision === historyUI.revision) applyUnread(data.trip.unreadCount, true);
    applyTripRole(data.trip.role);
    setReminders(data.reminders);
  }

  function invalidate() { permissionSequence++; }
  return Object.freeze({refreshAlerts, handlePermissionDenial, applyTripRole, refreshTripPermissions, invalidate});
};

'use strict';

// Keep uncertain writes in this tab only. A retry must address the original resource.
globalThis.createYeomoaPendingWrites = function(state, resource) {
  const entries = new Map();
  const storageKey = () => 'yeomoa-' + resource + ':' + state.user.id;
  // Keep the same literal prefix as the request builders for the Mac mini gateway.
  const tripPrefix = '/api/trips/';

  function persist() {
    if (!state.user) return;
    try {
      if (entries.size) sessionStorage.setItem(storageKey(), JSON.stringify([...entries]));
      else sessionStorage.removeItem(storageKey());
    } catch { /* In-memory retries remain available without browser storage. */ }
  }

  function valid(context, request) {
    if (typeof request?.path !== 'string' || !request.body || !request.draft ||
        typeof request.key !== 'string' || !['POST','PUT','DELETE'].includes(request.method)) return false;
    if (!request.path.startsWith(tripPrefix)) return false;
    const match = /^([a-zA-Z0-9-]+)\/(places|itinerary)(?:\/([a-zA-Z0-9-]+))?$/.exec(request.path.slice(tripPrefix.length));
    if (!match || match[2] !== resource) return false;
    const [,trip,,id] = match;
    if (id ? request.method === 'POST' : request.method !== 'POST') return false;
    return context === (resource === 'itinerary' ? trip : 'place:'+trip+':'+(id || 'new'));
  }

  function restore() {
    if (!state.user) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey()) || '[]');
      if (!Array.isArray(saved)) return;
      for (const entry of saved) {
        if (Array.isArray(entry) && valid(entry[0],entry[1])) entries.set(entry[0],entry[1]);
      }
    } catch { /* Ignore unreadable drafts. Never use them as server state. */ }
  }

  function discardTrip(tripId) {
    if (resource === 'itinerary') {
      entries.delete(tripId);
    } else {
      const prefix = 'place:' + tripId + ':';
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    }
    persist();
  }

  return {entries, persist, restore, discardTrip, clear() { entries.clear(); persist(); }};
};

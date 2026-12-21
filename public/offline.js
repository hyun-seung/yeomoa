'use strict';
(() => {
  const DB = 'yeomoa-offline-v1', STORE = 'vault', ITERATIONS = 600000;
  const supported = () => !!(window.isSecureContext && crypto.subtle && window.indexedDB && navigator.serviceWorker && window.caches);
  let epoch = 0, database, readerReset;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DB) : null;
  const invalidate = () => { epoch++; readerReset?.(); };
  if (channel) channel.onmessage = invalidate;
  function openDB() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('이 브라우저의 기기 저장 공간을 열 수 없어요.'));
    }).catch(error => { database = null; throw error; });
    return database;
  }
  async function read() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE), request = tx.objectStore(STORE).get('state');
      tx.oncomplete = () => resolve(request.result || {generation: 0});
      tx.onerror = () => reject(new Error('기기 저장본을 읽지 못했어요.'));
    });
  }
  // A generation check inside the write transaction fences stale saves after
  // logout or deletion, including saves still fetching in another tab.
  async function write(envelope, generation) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
      const request = store.get('state');
      request.onsuccess = () => {
        const current = request.result || {generation: 0};
        if (generation !== undefined && generation !== current.generation) { tx.abort(); return; }
        store.put({generation: current.generation + 1, ...(envelope ? {envelope} : {})}, 'state');
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(new Error('기기 저장이 중단되었어요. 저장 공간이나 다른 탭의 변경을 확인해 주세요.'));
    });
  }
  async function clear() {
    invalidate(); channel?.postMessage('clear');
    await write(null);
  }
  globalThis.YeomoaOffline = {supported, clear};
  const root = document.querySelector('#offline-reader');
  if (!root) return;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const pick = (row, fields) => Object.fromEntries(fields.split(' ').filter(key => row[key] !== undefined).map(key => [key, row[key]]));
  const localDate = value => new Date(value).toLocaleString('ko-KR');
  const labels = {todo:'할 일',progress:'진행 중',done:'완료',na:'해당 없음',pending:'예약 대기',confirmed:'예약 확정',cancelled:'예약 취소',unpaid:'미결제',paid:'결제 완료','on-arrival':'현장 결제',refunded:'환불 완료',shared:'공동',private:'나만 보기',food:'식당',cafe:'카페',stay:'숙소',sight:'볼거리',shopping:'쇼핑',other:'기타'};
  const text = value => escape(labels[value] || value);
  const explain = error => error.name === 'TimeoutError' ? '응답 시간이 초과되었어요. 기존 저장본은 유지돼요. 다시 시도해 주세요.' : /[가-힣]/.test(error.message) ? error.message : '연결이나 저장 공간을 확인하지 못했어요. 기존 저장본은 유지돼요. 다시 시도해 주세요.';
  let vault, password = '', generation = 0, session = null, trips = [], candidate, busy = false, urls = [], idleTimer, shellReady = false;
  const release = () => { for (const url of urls) URL.revokeObjectURL(url); urls = []; };
  function reset() {
    password = ''; vault = null; candidate = null; session = null; trips = []; busy = false; release(); clearTimeout(idleTimer);
    renderLocked();
  }
  readerReset = reset;
  const status = (message, error = false) => {
    const node = document.querySelector('#offline-status');
    node.textContent = message; node.classList.toggle('form-error', error);
  };
  function alive(token) { if (token !== epoch) throw new Error('다른 탭이나 계정 변경으로 작업을 중단했어요.'); }
  function touch() {
    clearTimeout(idleTimer);
    if (vault) idleTimer = setTimeout(() => { invalidate(); status('10분 동안 사용하지 않아 잠갔어요.'); }, 10 * 60 * 1000);
  }
  document.addEventListener('pointerdown', touch);
  document.addEventListener('keydown', touch);
  window.addEventListener('pagehide', invalidate);
  window.addEventListener('pageshow', event => { if (event.persisted) reset(); });
  const b64 = value => {
    if (value.toBase64) return value.toBase64();
    const chunks = [];
    for (let i = 0; i < value.length; i += 32768) chunks.push(String.fromCharCode(...value.subarray(i,i + 32768)));
    return btoa(chunks.join(''));
  };
  const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  async function key(pass, salt) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS}, material, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  }
  async function encrypt(value, pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv}, await key(pass, salt), new TextEncoder().encode(JSON.stringify(value)));
    return {version:1,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(ciphertext))};
  }
  async function decrypt(envelope, pass) {
    if (envelope.version !== 1) throw new Error('지원하지 않는 저장본이에요.');
    const result = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.iv)}, await key(pass, bytes(envelope.salt)), bytes(envelope.ciphertext));
    return JSON.parse(new TextDecoder().decode(result));
  }
  async function commit(next, token = epoch) {
    const envelope = await encrypt(next, password); alive(token);
    await write(envelope, generation); alive(token);
    generation++; vault = next; channel?.postMessage('changed'); touch();
  }
  async function request(path, binary = false, token = epoch) {
    alive(token);
    const response = await fetch(path, {credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000)});
    alive(token);
    if (response.status === 401) { await clear(); status('세션이 만료되어 기기 저장본을 지웠어요. 온라인에서 다시 로그인해 주세요.',true); throw new Error('세션이 만료되었어요.'); }
    if (response.status === 403 || response.status === 404 && /\/trips\/[a-zA-Z0-9-]+$/.test(path)) { await clear(); status('접근할 수 없는 여행이 있어 기기 저장본을 지웠어요. 권한을 확인해 주세요.',true); throw new Error('접근 권한을 확인해 주세요.'); }
    if (!response.ok) throw new Error('자료를 불러오지 못했어요. 기존 저장본은 유지돼요.');
    if (!binary) { const data = await response.json(); alive(token); return data; }
    const blob = await response.blob();
    alive(token);
    if (blob.size > 20000000) throw new Error('파일이 20MB를 넘어요.');
    return blob;
  }
  async function checkSession(token) {
    const value = await request('/api/session',false,token); alive(token);
    session = value;
    if (!value.user) { await clear(); session = null; status('온라인에서 로그인해 주세요. 이 기기의 이전 저장본은 지웠어요.',true); throw new Error('로그인이 필요해요.'); }
    if (vault && vault.owner !== value.user.id) { await clear(); status('계정이 달라 이전 기기 저장본을 지웠어요.',true); throw new Error('계정이 변경되었어요.'); }
    return value;
  }
  async function revalidate(token) {
    await checkSession(token);
    if (vault) for (const item of vault.trips) { await request('/api/trips/' + item.trip.id,false,token); alive(token); }
  }
  function renderLocked() {
    root.innerHTML = `<section class="panel offline-lock"><span class="eyebrow">ON THIS DEVICE</span><h2>여행을 안전하게 꺼내 보세요.</h2><p>저장한 여행과 선택 자료를 비밀번호로 열어요. 처음이라면 온라인 로그인 후 이 기기만의 비밀번호를 정해 주세요.</p><form id="offline-unlock" class="form-fields"><label>기기 저장 비밀번호<input name="passphrase" type="password" required minlength="12" maxlength="128" autocomplete="off" aria-describedby="offline-password-hint"></label><small id="offline-password-hint">12~128자 · 계정 비밀번호와 다르게 정하세요. 잊으면 복구할 수 없어요.</small><label class="offline-consent"><input type="checkbox" name="consent" required> 개인 기기이며, 아래 저장·권한 안내를 확인했어요.</label><button class="primary" type="submit">보관함 열기 · 처음 저장</button></form></section><button class="text-link danger" type="button" data-offline="erase">이 기기 저장본 모두 삭제</button>`;
  }
  function render() {
    release();
    root.innerHTML = `<div class="offline-toolbar"><span class="offline-badge">읽기 전용 · 이 기기</span><button class="secondary" data-offline="lock">보관함 잠그기</button></div><section class="panel"><h2>저장한 여행 <small>${vault.trips.length}개</small></h2><p class="hint">마지막 저장 시점의 사본이에요. 연결이 끊기면 권한 변경을 확인할 수 없어요.</p><div class="offline-copies">${vault.trips.length ? vault.trips.map(item => `<article class="offline-copy"><div><h3>${escape(item.trip.name)}</h3><p>${escape(item.trip.destination)} · ${escape(item.trip.startDate || '날짜 미정')}${item.trip.endDate ? ' — ' + escape(item.trip.endDate) : ''}</p><small>저장 완료 · ${localDate(item.savedAt)} · 자료 ${item.files.length}개</small></div><div class="offline-actions"><button class="primary" data-offline="open" data-id="${escape(item.trip.id)}">여행 열기</button><button class="text-link danger" data-offline="delete" data-id="${escape(item.trip.id)}">기기에서 삭제</button></div></article>`).join('') : '<p class="empty">아직 이 기기에 저장한 여행이 없어요.</p>'}</div></section><section class="panel offline-save"><h2>떠나기 전에 저장해요.</h2><p>온라인에서 보이는 직접 작성 정보만 가져와요. 기존 여행을 다시 저장하면 선택한 자료로 교체해요.</p><form id="offline-select" class="form-fields"><label>저장할 여행<select name="trip" required><option value="">여행을 선택하세요</option>${trips.map(trip => `<option value="${escape(trip.id)}">${escape(trip.name)}</option>`).join('')}</select></label><button class="secondary" type="submit" ${!trips.length ? 'disabled' : ''}>저장할 자료 선택</button></form><button class="text-link" data-offline="refresh">온라인 여행 목록 다시 확인</button><div id="offline-candidate"></div></section><div id="offline-detail"></div><button class="text-link danger" data-offline="erase">이 기기 저장본 모두 삭제</button>`;
  }
  async function refresh(token) {
    await revalidate(token);
    const value = await request('/api/trips',false,token); alive(token); trips = value.trips;
    render();
    const requested = /^#save\/([a-zA-Z0-9-]+)$/.exec(location.hash)?.[1];
    const select = root.querySelector('[name="trip"]');
    if (requested && trips.some(trip => trip.id === requested)) select.value = requested;
  }
  async function gather(tripId, token) {
    await checkSession(token);
    const base = '/api/trips/' + tripId;
    const get = path => request(path,false,token);
    const trip = (await get(base)).trip;
    const tasks = (await get(base + '/tasks')).tasks;
    const reservations = (await get(base + '/reservations')).reservations;
    const places = session.features?.places ? (await get(base + '/places')).places : [];
    const itinerary = session.features?.itinerary ? await get(base + '/itinerary') : {entries:[]};
    const files = [];
    for (const reservation of reservations) {
      const data = await get(base + '/reservations/' + reservation.id + '/attachments');
      for (const file of data.attachments) files.push({...pick(file,'id reservationId name mime size'),reservationTitle:reservation.title});
    }
    alive(token);
    return {trip:pick(trip,'id name destination startDate endDate'), tasks:tasks.map(row => pick(row,'name status dueDate scope')), reservations:reservations.map(row => pick(row,'id title type bookingStatus paymentStatus provider confirmationNumber startLocal startZone endLocal endZone amount currency')), places:places.map(row => pick(row,'name category address')), entries:itinerary.entries.map(row => pick(row,'id day title placeName localTime zone durationMinutes position currentPlaceName placeDeleted')),availableFiles:files,features:{places:!!session.features?.places,itinerary:!!session.features?.itinerary}};
  }
  function renderCandidate() {
    root.querySelector('#offline-candidate').innerHTML = `<form id="offline-save" class="form-fields"><h3>${escape(candidate.trip.name)}</h3><p>준비 ${candidate.tasks.length} · 예약 ${candidate.reservations.length} · 장소 ${candidate.places.length} · 일정 ${candidate.entries.length}</p><fieldset><legend>함께 저장할 예약 자료 · 선택</legend>${candidate.availableFiles.length ? candidate.availableFiles.map(file => `<label class="offline-file"><input type="checkbox" name="file" value="${escape(file.id)}"><span>${escape(file.name)}<small>${escape(file.reservationTitle)} · ${(file.size / 1000000).toFixed(2)}MB · <span data-file-status="${escape(file.id)}">선택 전 · 저장 안 됨</span></small></span></label>`).join('') : '<p class="hint">선택할 자료가 없어요.</p>'}</fieldset><p class="hint">선택 파일 합계 최대 60MB. 전부 저장되어야 교체돼요. 지도·Google 정보·실시간 상태·동행자 정보는 저장하지 않아요.</p><button class="primary" type="submit">선택 내용으로 이 기기에 저장</button></form>`;
  }
  const list = (title, rows) => `<section class="panel"><h3>${title}</h3>${rows.length ? `<ul class="offline-rows">${rows.map(row => `<li>${row}</li>`).join('')}</ul>` : '<p class="hint">저장된 항목이 없어요.</p>'}</section>`;
  function detail(item) {
    release();
    const target = root.querySelector('#offline-detail');
    target.innerHTML = `<div class="page-heading"><div><span class="eyebrow">SAVED JOURNEY</span><h2>${escape(item.trip.name)}</h2><p>저장 완료 · ${localDate(item.savedAt)} · 읽기 전용</p></div></div>` +
      list('준비',item.tasks.map(row => `<strong>${escape(row.name)}</strong><p>${text(row.status)} · ${text(row.scope)}${row.dueDate ? ' · 기한 ' + escape(row.dueDate) : ''}</p>`)) +
      list('예약',item.reservations.map(row => `<strong>${escape(row.title)}</strong><p>${text(row.bookingStatus)} · ${text(row.paymentStatus)}</p><p>${escape(row.provider)} ${escape(row.confirmationNumber)}</p><p>${row.startLocal ? '출발·시작 ' + escape(row.startLocal) + ' · ' + escape(row.startZone) : ''}</p><p>${row.endLocal ? '도착·종료 ' + escape(row.endLocal) + ' · ' + escape(row.endZone) : ''}</p><p>${escape(row.amount)} ${escape(row.currency)}</p>`)) +
      list('저장 장소 · 직접 작성',item.places.map(row => `<strong>${escape(row.name)}</strong><p>${text(row.category)} · ${escape(row.address)}</p>`)) +
      list('일정 · 예정',item.entries.map(row => `<strong>${escape(row.day)} · ${escape(row.title)}</strong><p>${escape(row.localTime || '시간 미정')} ${escape(row.zone)} ${row.durationMinutes ? ' · ' + escape(row.durationMinutes) + '분' : ''}</p><p>${escape(row.placeName)}${row.placeDeleted ? ' · 삭제된 장소 · 배치 당시 이름' : ''}</p>`)) +
      list('선택 자료',item.files.map(file => {
        const blob = new Blob([bytes(file.data)],{type:file.mime}), url = URL.createObjectURL(blob); urls.push(url);
        return `<strong>${escape(file.name)}</strong><p>저장 완료 · ${localDate(file.savedAt)}</p><div class="offline-actions"><a class="secondary" href="${url}" target="_blank" rel="noopener">자료 열기</a><a class="text-link" href="${url}" download="${escape(file.name)}">내려받기</a></div>${file.mime.startsWith('image/') ? `<img class="offline-image" src="${url}" alt="${escape(file.name)}">` : '<p class="hint">PDF 표시는 브라우저에 따라 달라요. 내려받아 확인할 수 있어요.</p>'}`;
      }));
    if (!item.features.places || !item.features.itinerary) target.insertAdjacentHTML('beforeend','<p class="hint">이 저장 당시 서버에서 지원하지 않은 장소·일정은 포함되지 않아요.</p>');
    target.scrollIntoView({block:'start'}); target.tabIndex = -1; target.focus({preventScroll:true});
  }
  root.addEventListener('submit',async event => {
    event.preventDefault(); if (busy) return;
    if (!shellReady) { status('오프라인 화면 준비가 끝난 뒤 다시 시도해 주세요.',true); return; }
    const form = event.target, token = epoch; busy = true; form.setAttribute('aria-busy','true');
    try {
      if (form.id === 'offline-unlock') {
        const pass = form.elements.passphrase.value; form.elements.passphrase.value = '';
        const saved = await read(); alive(token); generation = saved.generation;
        let value;
        if (saved.envelope) {
          try { value = await decrypt(saved.envelope,pass); }
          catch { throw new Error('비밀번호가 맞지 않거나 저장본을 읽을 수 없어요. 다시 입력해 주세요.'); }
        } else { await checkSession(token); value = {owner:session.user.id,trips:[]}; }
        alive(token); vault = value; password = pass;
        let notice = '보관함을 열었어요. 저장 시점의 사본을 읽을 수 있어요.';
        if (navigator.onLine) {
          try { await refresh(token); }
          catch (error) { alive(token); render(); notice = '연결 확인 실패 · 저장본을 열어요. ' + explain(error); }
        } else render();
        alive(token); touch(); status(notice,notice.startsWith('연결 확인 실패'));
        const routed = /^#trip\/([a-zA-Z0-9-]+)\//.exec(location.hash)?.[1];
        const savedTrip = vault.trips.find(item => item.trip.id === routed);
        if (savedTrip) detail(savedTrip);
      } else if (form.id === 'offline-select') {
        status('여행 정보와 자료 목록을 확인하는 중이에요.');
        candidate = await gather(form.elements.trip.value,token); alive(token); renderCandidate(); status('자료를 선택한 뒤 저장해 주세요.');
      } else if (form.id === 'offline-save') {
        const selected = [...form.querySelectorAll('[name="file"]:checked')].map(input => input.value);
        const total = candidate.availableFiles.filter(file => selected.includes(file.id)).reduce((sum,file) => sum + file.size,0);
        if (total > 60000000) throw new Error('선택한 자료 합계가 60MB를 넘어요. 파일 선택을 줄여 주세요.');
        const id = candidate.trip.id; status('저장 중이에요. 완료 안내가 나올 때까지 기다려 주세요.');
        const fresh = await gather(id,token); alive(token); const files = [];
        const remainingSize = vault.trips.filter(item => item.trip.id !== id).flatMap(item => item.files).reduce((sum,file) => sum + file.size,0);
        const selectedSize = fresh.availableFiles.filter(file => selected.includes(file.id)).reduce((sum,file) => sum + file.size,0);
        if (remainingSize + selectedSize > 60000000) throw new Error('보관함 전체 자료 합계가 60MB를 넘어요. 다른 저장본을 지우거나 선택을 줄여 주세요.');
        for (const fileId of selected) {
          const file = fresh.availableFiles.find(row => row.id === fileId);
          if (!file) throw new Error('선택한 자료가 바뀌었어요. 자료 목록을 다시 확인해 주세요.');
          const indicator = form.querySelector(`[data-file-status="${fileId}"]`); indicator.textContent = '받는 중';
          try {
            const blob = await request('/api/trips/' + id + '/reservations/' + file.reservationId + '/attachments/' + file.id + '/content',true,token); alive(token);
            if (blob.size !== file.size || blob.type !== file.mime || !['image/jpeg','image/png','image/webp','application/pdf'].includes(blob.type)) throw new Error('자료의 형식이나 크기가 바뀌었어요.');
            files.push({...file,data:b64(new Uint8Array(await blob.arrayBuffer())),savedAt:Date.now()});
            indicator.textContent = '받기 완료 · 암호화 저장 대기';
          } catch (error) { indicator.textContent = '실패 · 저장 안 됨'; throw error; }
        }
        await revalidate(token); await request('/api/trips/' + id,false,token); alive(token);
        const {availableFiles,...snapshot} = fresh;
        const next = {...vault,trips:[...vault.trips.filter(item => item.trip.id !== id),{...snapshot,files,savedAt:Date.now()}]};
        await commit(next,token); candidate = null; render(); status('저장 완료 · 이 기기에서 오프라인으로 열 수 있어요.');
      }
    } catch (error) {
      if (token === epoch) status(explain(error),true);
    } finally { busy = false; if (form.isConnected) form.removeAttribute('aria-busy'); }
  });
  root.addEventListener('click',async event => {
    const button = event.target.closest('[data-offline]'); if (!button) return;
    const action = button.dataset.offline;
    if (action === 'lock') { invalidate(); status('보관함을 잠갔어요.'); return; }
    if (action === 'erase') {
      if (!confirm('이 기기의 모든 여행·자료 저장본을 지울까요? 서버 원본은 유지돼요.')) return;
      try { await clear(); status('이 기기 저장본을 모두 삭제했어요.'); } catch { status('삭제하지 못했어요. 브라우저 사이트 데이터에서 직접 지워 주세요.',true); }
      return;
    }
    if (busy || !vault) return;
    busy = true; const token = epoch;
    try {
      if (action === 'refresh') { await refresh(token); status('온라인 여행 목록을 확인했어요.'); }
      if (action === 'open') {
        if (navigator.onLine) { try { await revalidate(token); } catch (error) { alive(token); status('연결 확인 실패 · 저장본을 열어요. ' + explain(error),true); } }
        alive(token); detail(vault.trips.find(item => item.trip.id === button.dataset.id));
      }
      if (action === 'delete' && confirm('이 여행의 기기 저장본과 선택 자료를 삭제할까요?')) {
        await commit({...vault,trips:vault.trips.filter(item => item.trip.id !== button.dataset.id)},token); render(); status('이 여행의 기기 저장본을 삭제했어요.');
      }
    } catch (error) { if (token === epoch) status(explain(error),true); }
    finally { busy = false; }
  });
  window.addEventListener('online',async () => {
    if (!vault || busy) return;
    const token = epoch;
    try { await refresh(token); status('다시 연결되어 접근 권한을 확인했어요. 저장본은 직접 다시 저장해야 갱신돼요.'); }
    catch (error) { if (token === epoch) status(explain(error),true); }
  });
  async function start() {
    if (!supported()) { root.innerHTML = '<section class="panel"><h2>이 환경에서는 기기 저장을 지원하지 않아요.</h2><p>HTTPS 또는 localhost에서 서비스 워커·IndexedDB·Web Crypto를 지원하는 일반 브라우저를 사용해 주세요.</p></section>'; return; }
    renderLocked();
    try {
      if (!navigator.serviceWorker.controller) {
        await navigator.serviceWorker.register('/sw.js',{scope:'/'});
        await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject) => setTimeout(() => reject(new Error()),15000))]);
      } else if (navigator.onLine) void navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{});
      shellReady = true;
      status('오프라인 화면 준비 완료 · 저장한 여행을 열거나 새로 저장해요.');
    } catch { status('오프라인 화면을 준비하지 못했어요. 온라인에서 새로고침한 뒤 다시 시도해 주세요.',true); root.querySelector('button[type="submit"]').disabled = true; }
  }
  void start();
})();

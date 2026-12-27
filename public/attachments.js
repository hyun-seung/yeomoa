'use strict';

globalThis.createYeomoaAttachments = function({
  state, dialog, currentRoute, getIdentity, getView, api, intentKey, handlePermissionDenial,
  canWrite, expired, toast, showDialog, closeDialog, setBusy, formError, formEnd, button,
}) {
  const {esc} = globalThis.YeomoaPresentation;
  const uploadQueues = new Map();
  let activeUpload;

  const reservationPath = () => `/api/trips/${state.trip.id}/reservations/${state.reservation.id}`;
  const fileUrl = (file, download=false) => reservationPath() + '/attachments/' + file.id + '/content' + (download ? '?download=1' : '');
  const fileSize = bytes => `${new Intl.NumberFormat('ko-KR').format(bytes)}바이트`;

  function panel() {
    return `<section class="panel attachment-panel"><div class="section-heading"><div><span class="section-kicker">KEEP IT TOGETHER</span><h2>첨부자료 <span id="file-count">${state.attachments.length} / 10개</span></h2></div></div><p class="hint" id="file-help">JPEG·PNG·WebP·PDF · 파일당 최대 20MB(20,000,000바이트) · 예약당 최대 10개. HEIC/HEIF는 지원 형식으로 변환해 주세요.</p>
    ${canWrite() ? '<label class="upload-picker">여러 파일 선택<input id="file-picker" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" multiple aria-describedby="file-help"></label><p class="hint">한 번에 하나씩 전송해요. 전송 100% 후 서버 저장까지 기다려 주세요. 취소 시 결과가 불확실하면 같은 파일로 다시 확인하세요.</p>' : ''}
    <p id="file-error" class="form-error" role="alert"></p><ul id="upload-queue" class="upload-queue" aria-label="파일 전송 대기열"></ul><div id="attachment-list"></div><p class="hint">인증된 온라인 자료예요. 다운로드는 앱의 오프라인 저장 기능이 아니에요. 미리보기는 브라우저 지원에 따라 달라질 수 있어요.</p></section>`;
  }

  function renderAttachments() {
    const container=document.querySelector('#attachment-list');
    if (!container) return;
    document.querySelector('#file-count').textContent=`${state.attachments.length} / 10개`;
    document.querySelectorAll('[data-file-count]').forEach(element => {element.textContent=`파일 ${state.attachments.length}개`;});
    container.innerHTML=state.attachments.length ? `<ul class="attachment-list">${state.attachments.map(file => `<li><div class="file-description"><strong>${esc(file.name)}</strong><small>${file.mime==='application/pdf' ? 'PDF' : file.mime.split('/')[1].toUpperCase()} · ${fileSize(file.size)} · ${esc(new Date(file.createdAt).toLocaleString('ko-KR'))}</small></div><div class="file-actions"><button type="button" class="secondary" data-action="preview-file" data-id="${file.id}">미리보기</button><a class="secondary" href="${fileUrl(file,true)}" download>다운로드</a>${canWrite() ? `<button type="button" class="text-link danger" data-action="delete-file" data-id="${file.id}">삭제</button>` : ''}</div></li>`).join('')}</ul>` : '<div class="empty"><h3>이 예약에 저장된 자료가 없어요.</h3><p>예약 확인서와 항공권을 여기서 관리하세요.</p></div>';
  }

  function queueContext() {
    const route=currentRoute();
    return state.user && route.reservationId ? `${state.user.id}:${route.tripId}:${route.reservationId}` : null;
  }
  function queue() {
    const context=queueContext();
    if (!context) return [];
    if (!uploadQueues.has(context)) {
      let entries=[];
      try {
        entries=JSON.parse(sessionStorage.getItem('yeomoa-upload:'+context) || '[]').filter(entry => entry && typeof entry.key==='string' && /^[A-Za-z0-9_-]{16,100}$/.test(entry.key) && typeof entry.name==='string' && typeof entry.type==='string' && Number.isSafeInteger(entry.size) && entry.size>0 && entry.size<=20_000_000).map(entry => ({...entry,status:'uncertain',message:'이전 전송 결과를 확인해 주세요. 같은 파일을 선택하면 같은 키로 재시도해요.',file:null,progress:0}));
      } catch {}
      uploadQueues.set(context,entries);
    }
    return uploadQueues.get(context);
  }
  function rememberQueue(context=queueContext()) {
    if (!context) return;
    // Per-tab intent metadata only, never file bytes. The server checks the digest on retry.
    const entries=(uploadQueues.get(context) || []).filter(entry => !['done','invalid','cancelled'].includes(entry.status)).map(({key,name,size,type,lastModified}) => ({key,name,size,type,lastModified}));
    try {
      if (entries.length) sessionStorage.setItem('yeomoa-upload:'+context,JSON.stringify(entries));
      else sessionStorage.removeItem('yeomoa-upload:'+context);
    } catch {}
  }
  function reconcileQueue() {
    for (const entry of queue()) {
      const saved=state.attachments.find(file => file.intentKey===entry.key);
      if (saved) { entry.status='done'; entry.message='저장 완료 · 서버에서 확인했어요.'; entry.fileId=saved.id; }
    }
    rememberQueue();
  }
  function renderQueue() {
    const container=document.querySelector('#upload-queue');
    if (!container) return;
    const focused=container.contains(document.activeElement) ? {...document.activeElement.dataset} : null;
    container.innerHTML=queue().map(entry => `<li><div class="file-description"><strong>${esc(entry.name)}</strong><small>${fileSize(entry.size)} · ${esc(entry.message)}</small>${['uploading','saving'].includes(entry.status) ? `<progress max="100" value="${entry.progress}" aria-label="${esc(entry.name)} 전송 ${entry.progress}%"></progress>` : ''}</div><div class="file-actions">${['queued','uploading','saving'].includes(entry.status) ? `<button type="button" class="secondary" data-action="cancel-upload" data-key="${entry.key}">전송 취소</button>` : canWrite() && ['failed','uncertain','cancelled'].includes(entry.status) ? `<button type="button" class="secondary" data-action="retry-upload" data-key="${entry.key}">${entry.file ? '다시 시도' : '같은 파일 선택'}</button>` : ''}</div></li>`).join('');
    if (focused) Array.from(container.querySelectorAll('button')).find(element => element.dataset.key===focused.key)?.focus({preventScroll:true});
  }
  function browserFileError(file) {
    if (!file.name.trim() || file.name.length>180 || /[\u0000-\u001f\u007f-\u009f/\\]/u.test(file.name)) return '파일 이름은 경로·제어 문자 없이 1~180자로 사용해 주세요.';
    if (file.size===0) return '빈 파일은 올릴 수 없어요.';
    if (file.size>20_000_000) return '파일당 최대 20MB(20,000,000바이트)예요.';
    const formats={'image/jpeg':['jpg','jpeg'],'image/png':['png'],'image/webp':['webp'],'application/pdf':['pdf']};
    if (!formats[file.type]?.includes(file.name.split('.').at(-1).toLowerCase())) return 'JPEG·PNG·WebP·PDF만 지원해요. HEIC/HEIF는 지원 형식으로 변환해 주세요.';
    return null;
  }
  function selectFiles(files) {
    const entries=queue();
    for (const file of files) {
      const existing=entries.find(entry => ['uncertain','failed','cancelled'].includes(entry.status) && entry.name===file.name && entry.size===file.size && entry.type===file.type && entry.lastModified===file.lastModified);
      const entry=existing || {key:crypto.randomUUID(),name:file.name,size:file.size,type:file.type,lastModified:file.lastModified};
      let error=browserFileError(file);
      const pending=entries.filter(row => ['queued','uploading','saving'].includes(row.status) && row!==entry).length;
      if (!error && !existing && state.attachments.length+pending>=10) error='예약당 최대 10개예요. 저장된 자료를 삭제한 뒤 다시 선택하세요.';
      Object.assign(entry,{file,progress:0,status:error ? 'invalid' : 'queued',message:error || '전송 대기 중'});
      if (!existing) entries.push(entry);
    }
    rememberQueue(); renderQueue(); return runQueue();
  }
  function stopUpload() {
    if (!activeUpload) return;
    const {entry,xhr,context}=activeUpload;
    entry.status='uncertain'; entry.message='전송 취소 · 저장 결과 확인이 필요해요. 같은 키로 다시 시도하세요.';
    activeUpload=null; rememberQueue(context); xhr.abort();
  }
  async function refreshFiles(context) {
    const route=currentRoute(), identity=getIdentity(), view=getView();
    const path=`/api/trips/${route.tripId}/reservations/${route.reservationId}/attachments`;
    const data=await api(path);
    if (context!==queueContext() || identity!==getIdentity() || view!==getView() || !state.reservation) return;
    state.attachments=data.attachments;
    state.reservation.fileCount=data.attachments.length;
    reconcileQueue(); renderAttachments(); renderQueue();
  }
  async function runQueue() {
    if (activeUpload || !state.reservation || !canWrite()) return;
    const context=queueContext(), identity=getIdentity(), view=getView();
    const entry=queue().find(row => row.status==='queued' && row.file);
    if (!entry) return;
    const path=reservationPath()+'/attachments';
    const xhr=new XMLHttpRequest();
    const transfer={xhr,entry,context}; activeUpload=transfer;
    const current=() => identity===getIdentity() && queueContext()===context && view===getView();
    entry.status='uploading'; entry.message='전송 중 · 0%'; entry.progress=0; rememberQueue(context); renderQueue();
    await new Promise(resolve => {
      xhr.open('POST',path); xhr.timeout=65_000;
      xhr.setRequestHeader('Content-Type',entry.type); xhr.setRequestHeader('X-File-Name',encodeURIComponent(entry.name));
      xhr.setRequestHeader('X-CSRF-Token',state.csrf); xhr.setRequestHeader('Idempotency-Key',entry.key);
      xhr.upload.onprogress=event => {
        if (!current() || activeUpload!==transfer) return;
        entry.progress=event.lengthComputable ? Math.min(100,Math.round(event.loaded/event.total*100)) : 0;
        entry.message=`전송 중 · ${entry.progress}%`; renderQueue();
      };
      xhr.upload.onload=() => { if (current() && activeUpload===transfer) { entry.status='saving'; entry.progress=100; entry.message='전송 100% · 서버 저장 처리 중'; renderQueue(); } };
      xhr.onload=() => {
        if (!current() || activeUpload!==transfer) { resolve(); return; }
        let data;
        try { data=JSON.parse(xhr.responseText); } catch {}
        if (xhr.status>=200 && xhr.status<300 && data?.attachment) { entry.status='done'; entry.message='서버 저장 완료'; entry.fileId=data.attachment.id; }
        else if (!data) { entry.status='uncertain'; entry.message='응답을 확인하지 못했어요. 같은 키로 다시 시도해 주세요.'; }
        else {
          entry.status='failed'; entry.message=data.error?.message || '업로드에 실패했어요.';
          handlePermissionDenial(path,data.error?.code);
          if (data.error?.code==='AUTH_EXPIRED') { expired({code:'AUTH_EXPIRED'}); resolve(); return; }
        }
        rememberQueue(context); renderQueue(); resolve();
      };
      const uncertain=() => { if (current() && activeUpload===transfer) { entry.status='uncertain'; entry.message='취소·시간 초과 또는 연결 실패 · 저장 결과가 불확실해요. 같은 키로 다시 확인해 주세요.'; rememberQueue(context); renderQueue(); } resolve(); };
      xhr.onerror=uncertain; xhr.ontimeout=uncertain; xhr.onabort=uncertain;
      try { xhr.send(entry.file); } catch { uncertain(); }
    });
    if (activeUpload===transfer) activeUpload=null;
    if (!current()) return;
    try { await refreshFiles(context); }
    catch (error) { if (current() && !expired(error)) document.querySelector('#file-error').textContent=error.message; }
    if (current()) void runQueue();
  }

  async function previewFile(id) {
    const context=queueContext(), identity=getIdentity();
    try {
      const data=await api(reservationPath()+'/attachments/'+id);
      if (context!==queueContext() || identity!==getIdentity()) return;
      const file=data.attachment;
      showDialog(file.name,`<p>브라우저의 이미지·PDF 보기 기능을 사용해요. 내용이 보이지 않거나 열기에 실패하면 다운로드해 확인해 주세요.</p><p class="preview-status" role="status">미리보기를 여는 중이에요. 문서가 실제로 표시되는지 확인해 주세요.</p>${file.mime==='application/pdf' ? `<iframe class="file-preview" title="${esc(file.name)} PDF 미리보기" src="${fileUrl(file)}"></iframe>` : `<img class="file-preview" alt="${esc(file.name)} 미리보기" src="${fileUrl(file)}">`}<div class="dialog-actions"><a class="secondary" href="${fileUrl(file,true)}" download>다운로드</a>${button('close','닫기','secondary')}</div>`);
      const preview=dialog.querySelector('.file-preview');
      preview.addEventListener('error',() => { if (preview.isConnected) { dialog.querySelector('.preview-status').textContent='미리보기를 열지 못했어요. 다운로드해 확인해 주세요.'; preview.hidden=true; } });
      preview.addEventListener('load',() => { if (preview.isConnected) dialog.querySelector('.preview-status').textContent=file.mime==='application/pdf' ? '문서가 표시되지 않으면 다운로드를 이용하세요. 브라우저의 PDF 지원에 따라 표시가 달라져요.' : '이미지 미리보기를 열었어요.'; });
    } catch (error) { if (context===queueContext() && !expired(error)) toast(error.message); }
  }
  function deleteFile(id) {
    const file=state.attachments.find(row => row.id===id);
    if (!file) return;
    showDialog('첨부자료를 삭제할까요?',`<p>${esc(file.name)}의 저장된 원본이 삭제돼요. 다른 동행자도 다시 열 수 없어요.</p><form id="file-delete-form" data-trip-id="${state.trip.id}" data-reservation-id="${state.reservation.id}" data-file-id="${id}" data-version="${file.version}">${formEnd('삭제 확정')}</form>`);
  }
  async function confirmFileDelete(form) {
    if (!canWrite() || state.trip.id!==form.dataset.tripId || state.reservation?.id!==form.dataset.reservationId) return;
    if (form.dataset.conflict==='true') { form.querySelector('.form-error').textContent='최신 자료 정보를 확인하고 삭제 기준을 선택해 주세요.'; return; }
    const context=queueContext(), identity=getIdentity();
    const path=`/api/trips/${form.dataset.tripId}/reservations/${form.dataset.reservationId}/attachments/${form.dataset.fileId}`;
    const body={version:Number(form.dataset.version)};
    const key=intentKey('delete-file:'+form.dataset.fileId,path,'DELETE',body);
    setBusy(form,true);
    try {
      await api(path,{method:'DELETE',body,key});
      if (context!==queueContext() || identity!==getIdentity() || !form.isConnected) return;
      uploadQueues.set(context,queue().filter(entry => entry.fileId!==form.dataset.fileId)); rememberQueue(context);
      setBusy(form,false); closeDialog(); toast('첨부자료를 삭제했어요.'); await refreshFiles(context);
    } catch (error) { if (identity===getIdentity() && form.isConnected) { setBusy(form,false); formError(form,error); } }
  }

  const actions = {
    'preview-file': target => previewFile(target.dataset.id),
    'delete-file': target => { if (canWrite()) deleteFile(target.dataset.id); },
    'cancel-upload'(target) {
      const entry = queue().find(row => row.key === target.dataset.key);
      if (!entry) return;
      if (activeUpload?.entry === entry) stopUpload();
      else {
        entry.status = 'cancelled';
        entry.message = '대기 중 취소 · 전송하지 않았어요.';
        rememberQueue();
      }
      renderQueue();
    },
    'retry-upload'(target) {
      if (!canWrite()) return;
      const entry = queue().find(row => row.key === target.dataset.key);
      if (!entry?.file) return document.querySelector('#file-picker')?.click();
      entry.status = 'queued';
      entry.message = '같은 키로 다시 확인하는 중';
      renderQueue();
      void runQueue();
    },
  };

  function mount() {
    renderAttachments();
    renderQueue();
    void runQueue();
  }

  // Losing edit access must not discard the idempotency keys for a later retry.
  function pauseWrites() {
    if (['uploading','saving'].includes(activeUpload?.entry.status)) stopUpload();
    if (!currentRoute().reservationId) return;
    for (const entry of queue()) {
      if (entry.status==='queued') {
        entry.status='failed';
        entry.message='권한 변경으로 전송을 멈췄어요. 편집 권한을 받으면 다시 시도해 주세요.';
      }
    }
    rememberQueue();
  }

  function reset(tripId) {
    stopUpload();
    for (const key of uploadQueues.keys()) {
      if (tripId && !key.startsWith(`${state.user.id}:${tripId}:`)) continue;
      uploadQueues.delete(key);
      try { sessionStorage.removeItem('yeomoa-upload:' + key); } catch {}
    }
  }

  return {
    actions,
    panel, mount, selectFiles, reconcileQueue, stopUpload, pauseWrites, reset,
    confirmFileDelete, fileSize,
  };
};

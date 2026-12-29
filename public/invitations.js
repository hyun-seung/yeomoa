'use strict';

globalThis.createYeomoaInvitations = function({
  state, content, dialog, roleNames, currentRoute, getIdentity, api, intentKey, clearIntent,
  button, heading, setBusy, formError, expired, toast,
}) {
  const {esc} = globalThis.YeomoaPresentation;

  let invitationDialog;
  let invitationExpiryTimer;
  const pendingInvitationRevocations = new Map();

  function renderInvite() {
    content.innerHTML = heading('TRAVEL TOGETHER', '동행 초대를 받았어요.', '참여하면 여행의 공동 정보를 볼 수 있어요. 링크는 24시간 동안 한 번 사용할 수 있어요.') +
      `<section class="panel auth-panel"><h2>여행에 참여할까요?</h2><p class="hint">${esc(state.user.displayName)} 계정으로 참여해요. 초대를 만든 관리자가 정한 편집자 또는 열람자 권한이 적용돼요.</p><form id="accept-form"><p class="form-error" role="alert"></p><div class="dialog-actions"><a class="secondary" href="#trips">나중에</a><button class="primary" type="submit">초대 수락하고 참여</button></div></form></section>`;
  }

  function panel() {
    return state.trip.role === 'admin' ? `<form id="invite-form" data-trip-id="${state.trip.id}"><label>초대 권한<select name="role"><option value="editor">편집자 · 여행과 준비 수정</option><option value="viewer">열람자 · 공동 정보 보기</option></select></label><p class="hint">24시간 유효한 1회용 링크를 만들어요. 링크는 동행자에게 직접 전달해 주세요. 같은 서버 주소에 접속해야 해요.</p><p class="form-error" role="alert"></p><div id="invite-result" hidden></div><div class="dialog-actions"><button class="primary" type="submit">초대 링크 만들기</button></div></form>` : '<p class="hint">초대 링크는 관리자만 만들 수 있어요.</p>';
  }

  function mount(form) {
    if (!form || !state.invitationManagementEnabled) return;
    form.insertAdjacentHTML('afterend',`<section class="pending-invitations" aria-labelledby="pending-invitations-title"><div class="invitation-heading"><h3 id="pending-invitations-title">사용 가능한 초대</h3>${button('refresh-invitations','새로고침','secondary')}</div><p class="hint">초대 번호로 구분해요. 이전 링크는 다시 표시하지 않아요.</p><p class="invitation-status" role="status" aria-live="polite"></p><div class="invitation-list"></div></section>`);
    invitationDialog={form,tripId:state.trip.id,identity:getIdentity(),sequence:0,rows:[],listReady:false};
    return loadInvitations(invitationDialog);
  }

  function close() {
    invitationDialog = null;
    clearTimeout(invitationExpiryTimer);
  }

  function reset() {
    close();
    pendingInvitationRevocations.clear();
  }

  function currentInvitationDialog(context) {
    return context && invitationDialog===context && dialog.open && context.form.isConnected && context.identity===getIdentity() && context.tripId===state.trip?.id && currentRoute().tripId===context.tripId;
  }
  function clearInvitationShare(form,invitationId) {
    const result=form?.querySelector('#invite-result');
    if(invitationId && result?.dataset.invitationId!==invitationId)return;
    clearTimeout(invitationExpiryTimer);
    if(result){result.replaceChildren();result.hidden=true;delete result.dataset.invitationId;}
  }
  function syncInvitationSubmit(context) {
    context.form.querySelector('button[type="submit"]').disabled=!context.listReady || context.form.dataset.busy==='true';
  }
  function invitationDescription(row) {
    return `<span class="invitation-reference">초대 번호 ${esc(row.id)}</span><span>${roleNames[row.role]} · <time datetime="${new Date(row.expiresAt).toISOString()}">${esc(new Date(row.expiresAt).toLocaleString('ko-KR'))}</time>까지</span>`;
  }
  function renderInvitations(context) {
    if(!currentInvitationDialog(context))return;
    const list=dialog.querySelector('.invitation-list');
    list.innerHTML=context.rows.length?`<ul>${context.rows.map(row=>`<li data-invitation-id="${esc(row.id)}"><div class="invitation-details">${invitationDescription(row)}</div>${button('revoke-invitation','초대 취소','secondary danger')}<div class="invitation-confirm" hidden></div></li>`).join('')}</ul>`:'<p class="hint">사용 가능한 초대가 없어요.</p>';
    for(const row of context.rows) {
      const item=list.querySelector(`[data-invitation-id="${row.id}"]`);
      const pending=pendingInvitationRevocations.get(row.id);
      if(pending?.dismissed)item.querySelector('[data-action="revoke-invitation"]').textContent='취소 결과 확인';
      else if(pending)showInvitationConfirmation(context,item,row,true);
    }
  }
  async function loadInvitations(context,message='') {
    if(!currentInvitationDialog(context))return;
    const sequence=++context.sequence;
    const section=dialog.querySelector('.pending-invitations'),status=section.querySelector('.invitation-status');
    context.listReady=false;
    syncInvitationSubmit(context);
    clearInvitationShare(context.form);
    section.setAttribute('aria-busy','true');
    section.querySelectorAll('button').forEach(button=>button.disabled=true);
    status.textContent='초대 목록을 불러오는 중이에요.';
    try {
      const data=await api(`/api/trips/${context.tripId}/invitations`);
      if(!currentInvitationDialog(context) || context.sequence!==sequence)return;
      context.rows=data.invitations;
      for(const [id,pending] of pendingInvitationRevocations)if(pending.tripId===context.tripId && !context.rows.some(row=>row.id===id))pendingInvitationRevocations.delete(id);
      renderInvitations(context);
      context.listReady=true;
      status.textContent=message || '최신 목록이에요. 사용·만료된 초대는 표시하지 않아요.';
    } catch(error) {
      if(!currentInvitationDialog(context) || context.sequence!==sequence)return;
      if(expired(error))return;
      context.rows=[];
      section.querySelector('.invitation-list').replaceChildren();
      status.textContent=error.message+' 새로고침으로 목록을 확인한 뒤 초대를 만들 수 있어요.';
    } finally {
      if(currentInvitationDialog(context) && context.sequence===sequence) {
        syncInvitationSubmit(context);
        section.setAttribute('aria-busy','false');
        section.querySelector('[data-action="refresh-invitations"]').disabled=false;
      }
    }
  }
  function showInvitationConfirmation(context,item,row,retrying=false) {
    clearInvitationShare(context.form,row.id);
    const confirmation=item.querySelector('.invitation-confirm');
    confirmation.hidden=false;
    confirmation.innerHTML=`<p>${retrying?'취소 결과를 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요.':'이 초대를 취소할까요? 이미 전달한 링크도 즉시 사용할 수 없게 돼요. 기존 참여자는 유지돼요.'}</p><div class="invitation-details">${invitationDescription(row)}</div><p class="form-error" role="alert"></p><div class="dialog-actions">${button('confirm-revoke-invitation',retrying?'같은 요청 재시도':'초대 취소 확정','secondary danger')}${button('dismiss-revoke-invitation','돌아가기','secondary')}</div>`;
    item.querySelector('[data-action="revoke-invitation"]').hidden=true;
    if(!retrying)confirmation.querySelector('button').focus();
  }
  async function revokeInvitation(context,item,row) {
    if(!currentInvitationDialog(context))return;
    const path=`/api/trips/${context.tripId}/invitations/${row.id}`;
    let pending=pendingInvitationRevocations.get(row.id);
    if(!pending){pending={tripId:context.tripId,version:row.version,key:crypto.randomUUID()};pendingInvitationRevocations.set(row.id,pending);}
    const section=dialog.querySelector('.pending-invitations');
    clearInvitationShare(context.form,row.id);
    setBusy(section,true);setBusy(context.form,true);
    try {
      await api(path,{method:'DELETE',body:{version:pending.version},key:pending.key});
      if(!currentInvitationDialog(context))return;
      pendingInvitationRevocations.delete(row.id);
      context.rows=context.rows.filter(value=>value.id!==row.id);
      renderInvitations(context);
      section.querySelector('.invitation-status').textContent='초대를 취소했어요. 전달한 링크도 사용할 수 없어요.';
      toast('초대를 취소했어요.');
    } catch(error) {
      if(!currentInvitationDialog(context))return;
      if(expired(error))return;
      if(error.code==='NETWORK' || error.status===408 || error.status>=500) {
        showInvitationConfirmation(context,item,row,true);
        item.querySelector('.form-error').textContent=error.message;
        return;
      }
      pendingInvitationRevocations.delete(row.id);
      await loadInvitations(context,error.status===409?'초대가 변경되었거나 사용·만료되었어요. 최신 목록을 확인해 주세요.':error.message);
    } finally {
      if(currentInvitationDialog(context)) {
        setBusy(section,false);setBusy(context.form,false);
        syncInvitationSubmit(context);
        section.querySelector('[data-action="refresh-invitations"]').focus();
      }
    }
  }

  async function submitInvite(form) {
    const identity = getIdentity();
    const accepting = form.id === 'accept-form';
    const management=!accepting && dialog.querySelector('.pending-invitations');
    if(management && (!currentInvitationDialog(invitationDialog) || !invitationDialog.listReady))return;
    const path = accepting ? '/api/invitations/accept' : `/api/trips/${form.dataset.tripId}/invitations`;
    const body = accepting ? {token:currentRoute().token} : {role:form.elements.role.value};
    const context = accepting ? 'accept:' + body.token : 'invite:' + form.dataset.tripId;
    const key = intentKey(context, path, 'POST', body);
    if(!accepting) {
      clearInvitationShare(form);
      form.querySelector('.form-error').textContent='';
    }
    if(management)setBusy(management,true);
    setBusy(form, true);
    try {
      const data = await api(path, {method:'POST', body, key});
      if (identity !== getIdentity() || !form.isConnected || !accepting && (!dialog.open || currentRoute().tripId!==form.dataset.tripId)) return;
      clearIntent(context);
      if (accepting) {
        location.hash = `trip/${data.tripId}/home`;
        toast('여행에 참여했어요.');
      } else {
        const result = form.querySelector('#invite-result');
        result.hidden = false;
        result.innerHTML = `<label>초대 링크<input name="inviteLink" readonly value="${esc(location.origin + '/#invite/' + data.invitation.token)}"></label><p class="hint">${roleNames[data.invitation.role]} · ${esc(new Date(data.invitation.expiresAt).toLocaleString('ko-KR'))}까지 · 1회 사용</p>${button('copy-invite','링크 복사','secondary')}`;
        if(data.invitation.id) {
          result.dataset.invitationId=data.invitation.id;
          result.insertAdjacentHTML('afterbegin',`<p class="invitation-reference">초대 번호 ${esc(data.invitation.id)}</p>`);
          const current=invitationDialog;
          if(currentInvitationDialog(current)) {
            current.rows=[...current.rows.filter(row=>row.id!==data.invitation.id),{id:data.invitation.id,role:data.invitation.role,expiresAt:data.invitation.expiresAt,version:data.invitation.version}];
            renderInvitations(current);
            dialog.querySelector('.invitation-status').textContent='새 초대를 만들었어요. 초대 번호를 확인하고 링크를 직접 전달해 주세요.';
          }
        }
        invitationExpiryTimer=setTimeout(()=>clearInvitationShare(form),Math.max(0,data.invitation.expiresAt-Date.now()));
        form.querySelector('button[type="submit"]').textContent = '새 초대 링크 만들기';
        result.querySelector('input').focus();
      }
    } catch (error) {
      if (identity === getIdentity() && form.isConnected) {
        if(!accepting && error.code==='INVITE_INACTIVE') {
          clearIntent(context);
          if(currentInvitationDialog(invitationDialog))await loadInvitations(invitationDialog);
        }
        formError(form, error);
      }
    }
    finally {
      if(form.isConnected)setBusy(form,false);
      if(management?.isConnected && currentInvitationDialog(invitationDialog)) {
        setBusy(management,false);
        syncInvitationSubmit(invitationDialog);
      }
    }
  }

  function withInvitation(target, handler) {
    const context = invitationDialog;
    const item = target.closest('[data-invitation-id]');
    if (!currentInvitationDialog(context) || !item) return;
    const row = context.rows.find(value => value.id === item.dataset.invitationId);
    if (row) return handler(context, item, row, pendingInvitationRevocations.get(row.id));
  }

  async function copyInvite(form) {
    const input = form.elements.inviteLink;
    const identity = getIdentity(), trip = state.trip?.id;
    const current = () => identity === getIdentity() && input.isConnected && dialog.open && state.trip?.id === trip;
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      if (current()) toast('초대 링크를 복사했어요.');
    } catch {
      if (!current()) return;
      toast('링크를 선택했어요. 복사 단축키로 복사해 주세요.');
      input.focus();
    }
  }

  const actions = {
    'copy-invite': (_target, form) => copyInvite(form),
    'refresh-invitations': () => loadInvitations(invitationDialog),
    'revoke-invitation': target => withInvitation(target, (context, item, row, pending) => {
      showInvitationConfirmation(context, item, row, !!pending);
      if (pending) item.querySelector('.invitation-confirm button').focus();
    }),
    'confirm-revoke-invitation': target => withInvitation(target, revokeInvitation),
    'dismiss-revoke-invitation': target => withInvitation(target, (_context, item, _row, pending) => {
      item.querySelector('.invitation-confirm').hidden = true;
      const back = item.querySelector('[data-action="revoke-invitation"]');
      if (pending) {
        pending.dismissed = true;
        back.textContent = '취소 결과 확인';
      }
      back.hidden = false;
      back.focus();
    }),
  };

  return {
    actions,
    panel, mount, close, reset, clearInvitationShare, submitInvite, renderInvite,
    get active() { return !!invitationDialog; },
  };
};

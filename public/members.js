'use strict';

globalThis.createYeomoaMembers = function({
  state, dialog, roleNames, currentRoute, getIdentity, getView, getOpener, rememberOpener,
  api, button, showDialog, setBusy, expired, toast, invitations, applyTripRole,
  refreshTripPermissions, historyAccessLost, clearOfflineData, onLeave, loadView,
}) {
  const {esc, icon} = globalThis.YeomoaPresentation;
  const {clearInvitationShare} = invitations;

  let memberDialog;
  let exitDialog;

  const pendingMemberRoles=new Map();

  async function open(target) {
    const identity=getIdentity(),view=getView(),trip=state.trip.id;
    const current = () => identity === getIdentity() && view === getView() &&
      state.trip?.id === trip && currentRoute().tripId === trip;
    const returnFocus=dialog.open?getOpener():target;
    target.disabled=true;
    try {
      const data=await api(`/api/trips/${trip}/members`);
      if (current()) {
        const me=data.members.find(row=>row.id===state.user.id);
        if(me)applyTripRole(me.role);
        state.members=data.members;
        state.resources.members={status:'ready'};
        showPeople(data.selfVersion);
        rememberOpener(returnFocus);
      }
    }
    catch(error){
      if (!current() || expired(error)) return;
      if(error.status===404 || error.status===403)historyAccessLost();
      else toast(error.message);
    }
    finally{if(target.isConnected)target.disabled=false;}
  }

  function showPeople(selfVersion) {
    showDialog('함께 준비하는 동행', `<p>공동 항목은 편집자가 함께 수정해요. 나만 보기 항목은 작성자만 볼 수 있어요.</p><ul class="member-list">${state.members.map(member => `<li><span>${esc(member.displayName)}${member.id === state.user.id ? ' · 나' : ''}</span><strong>${roleNames[member.role]}</strong></li>`).join('')}</ul>${invitations.panel()}<div class="dialog-actions">${button('close','닫기','secondary')}</div>`);
    if(state.trip.role==='admin' && state.memberRolesEnabled) {
      dialog.querySelector('.member-list').outerHTML=`<section class="member-roles" aria-labelledby="member-roles-title"><div class="invitation-heading"><h3 id="member-roles-title">동행 권한</h3>${button('refresh-member-roles','권한 새로고침','secondary')}</div><p class="hint">편집자는 여행·준비·예약·파일·장소·일정을 수정해요. 열람자는 허용된 정보를 볼 수 있어요. 나만 보기와 담당 지정은 그대로 유지돼요. 아래 권한 변경은 편집자와 열람자에게만 적용돼요.</p><p class="member-role-status" role="status" aria-live="polite"></p><div class="member-role-list"></div></section>`;
      memberDialog={root:dialog.querySelector('.member-roles'),tripId:state.trip.id,identity:getIdentity(),sequence:0,rows:[],ready:false,busy:false};
      void loadMemberRoles(memberDialog);
    }
    if (state.trip.role === 'admin') void invitations.mount(dialog.querySelector('#invite-form'));
    if (state.memberExitEnabled && state.trip.role!=='admin' && Number.isSafeInteger(selfVersion)) {
      dialog.querySelector('.member-list').insertAdjacentHTML('afterend',
        `<button type="button" class="exit-link" data-action="leave-trip" data-version="${selfVersion}">여행 나가기</button>`);
    }
    if(state.historyEnabled || state.adminTransferEnabled || state.memberExitEnabled) {
      const panel=document.createElement('section');
      panel.id='people-panel';
      panel.append(...document.querySelector('#dialog-content').childNodes);
      document.querySelector('#dialog-content').append(panel);
      if(state.historyEnabled)panel.insertAdjacentHTML('beforeend',`<div class="people-history">${button('open-history',icon('schedule')+'변경 이력','secondary')}</div>`);
    }
  }

  function currentMemberDialog(context) {
    return context && memberDialog===context && context.root.isConnected && dialog.open && context.identity===getIdentity() && context.tripId===state.trip?.id && currentRoute().tripId===context.tripId;
  }
  function memberReference(row) {
    return `<strong>${esc(row.displayName)}</strong><small class="invitation-reference">동행 번호 ${esc(row.id)}</small>`;
  }
  function openMemberExit(trigger) {
    const people=trigger.closest('#people-panel');
    if (!state.memberExitEnabled || !people || people.hidden || !state.trip || exitDialog) return;
    if (people.querySelector('[aria-busy="true"],[data-busy="true"]')) {
      const status=people.querySelector('.member-role-status');
      if (status) status.textContent='동행 요청이 끝나면 다시 선택해 주세요.';
      return;
    }
    const removing=trigger.dataset.action==='remove-member';
    const userId=state.user.id;
    let body;
    let member;
    if (removing) {
      if (!currentMemberDialog(memberDialog) || !memberDialog.ready || state.trip.role!=='admin') return;
      const admin=memberDialog.rows.find(row=>row.id===userId && row.role==='admin');
      member=memberDialog.rows.find(row=>row.id===trigger.closest('[data-member-id]')?.dataset.memberId);
      if (!member || member.id===userId || member.role==='admin' || !Number.isSafeInteger(admin?.version)) return;
      body={memberId:member.id,version:member.version,adminVersion:admin.version};
    } else {
      if (state.trip.role==='admin') return;
      body={version:Number(trigger.dataset.version)};
    }
    if (!Number.isSafeInteger(body.version)) return;
    const form=document.createElement('form');
    form.id='member-exit-form';
    form.className='destructive';
    const label=removing?'동행에서 제외':'여행 나가기';
    const subject=removing?esc(member.displayName)+' 님을 동행에서 제외합니다.':'이 여행에서 나갑니다.';
    const detail=removing?'선택한 동행자는 이 여행을 더 이상 열 수 없어요. 다시 참여하려면 새 초대 링크가 필요해요.':
      '내 목록에서 여행이 사라지고 예약 파일도 열 수 없어요. 다시 참여하려면 새 초대 링크가 필요해요.';
    form.innerHTML=`<h2 id="dialog-title" tabindex="-1">${label}</h2>
    <div class="exit-summary"><strong>${esc(state.trip.name)}</strong>
    ${removing?`<div>${memberReference(member)}<span>현재 ${roleNames[member.role]}</span></div>`:''}</div>
    <p>${detail}</p>
    <p>담당 배정은 해제돼요. 공동 일정과 예약, 경비와 정산 기록은 그대로 남아요.</p>
    ${removing?'<p class="hint">이미 내려받은 파일이나 오프라인 사본은 원격으로 회수할 수 없어요.</p>':
      '<p class="hint">목록만 정리하려면 여행 카드에서 보관해 주세요. 나가면 이 브라우저의 오프라인 저장본이 다른 여행까지 모두 지워져요.</p>'}
    <label class="exit-confirm"><input type="checkbox" name="confirm" required><span>${subject}</span></label>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button('cancel-exit','돌아가기','secondary')}<button class="primary" type="submit" disabled>${label}</button></div>`;
    exitDialog={form,people,trigger,scroll:dialog.scrollTop,trip:state.trip.id,view:getView(),identity:getIdentity(),
      removing,body,key:crypto.randomUUID(),uncertain:false};
    people.querySelector('h2').id='people-dialog-title';
    people.hidden=true;people.inert=true;
    people.after(form);
    dialog.scrollTop=0;
    form.querySelector('h2').focus({preventScroll:true});
    form.elements.confirm.addEventListener('change',()=>{
      form.querySelector('[type=submit]').disabled=!form.elements.confirm.checked;
    });
  }

  function cancelMemberExit() {
    if (!exitDialog || exitDialog.form.dataset.busy==='true') return;
    if (exitDialog.uncertain) {dialog.close();return;}
    const {form,people,trigger,scroll}=exitDialog;
    exitDialog=null;
    form.remove();
    people.hidden=false;people.inert=false;
    people.querySelector('h2').id='dialog-title';
    trigger.focus({preventScroll:true});
    dialog.scrollTop=scroll;
  }

  async function saveMemberExit(form) {
    const context=exitDialog;
    const current=()=>context && context===exitDialog && context.form===form && form.isConnected && dialog.open &&
      context.view===getView() && context.identity===getIdentity() && state.trip?.id===context.trip && currentRoute().tripId===context.trip;
    if (!current() || !form.elements.confirm.checked) return;
    const {trip,removing,body,key}=context;
    const message=form.querySelector('.form-error');
    setBusy(form,true);
    message.textContent='동행 정보를 확인하고 있어요.';
    try {
      await api(`/api/trips/${trip}/${removing?'remove-member':'leave'}`,{method:'POST',body,key});
      // Acknowledged leave invalidates this session's vault even after Back closed the dialog.
      if (!removing && context.identity===getIdentity()) void clearOfflineData();
      if (!current()) return;
      exitDialog=null;
      if (removing) {
        for (const slot of pendingMemberRoles.keys()) if (slot.startsWith(trip+':')) pendingMemberRoles.delete(slot);
        dialog.close();
        toast('동행에서 제외했어요.');
        await loadView(true);
      } else {
        onLeave();
        location.hash='trips';
        toast('여행에서 나왔어요.');
      }
    } catch(error) {
      if (!current() || expired(error)) return;
      if (error.code==='NETWORK' || error.status>=500 || error.status===408) {
        context.uncertain=true;
        setBusy(form,false);
        form.elements.confirm.disabled=true;
        form.querySelector('[type=submit]').textContent='같은 요청 확인';
        form.querySelector('[data-action=cancel-exit]').textContent='닫고 새로고침';
        message.textContent='결과를 받지 못했어요. 같은 요청을 다시 확인하거나 권한을 새로고침해 주세요.';
        return;
      }
      exitDialog=null;
      if (!removing && error.status===404) {historyAccessLost();return;}
      dialog.close();
      toast([403,404,409].includes(error.status)?'동행 정보가 변경됐어요. 최신 권한을 확인해 주세요.':error.message);
      await loadView(true);
    }
  }

  function transferCandidates(context) {
    return context.rows.filter(row=>row.id!==state.user.id &&
      ['editor','viewer'].includes(row.role) && Number.isSafeInteger(row.version));
  }

  function openTransfer(context) {
    if (!state.adminTransferEnabled || !currentMemberDialog(context) || !context.ready || context.busy || context.transfer) return;
    const people=context.root.closest('#people-panel');
    if (!people || people.hidden) return;
    if (people.querySelector('[aria-busy="true"],[data-busy="true"]')) {
      context.root.querySelector('.member-role-status').textContent='동행 요청이 끝나면 관리자 인계를 열어 주세요.';
      return;
    }
    const self=context.rows.find(row=>row.id===state.user.id && row.role==='admin');
    const candidates=transferCandidates(context);
    if (!Number.isSafeInteger(self?.version) || !candidates.length) return;
    const names=new Map();
    for (const row of candidates) names.set(row.displayName,(names.get(row.displayName)||0)+1);
    const options=candidates.map(row=>{
      const duplicate=names.get(row.displayName)>1;
      return `<option value="${esc(row.id)}">${esc(row.displayName)} · ${roleNames[row.role]}${duplicate?' · '+esc(row.id.slice(0,8)):''}</option>`;
    }).join('');
    const form=document.createElement('form');
    form.id='transfer-form';
    form.innerHTML=`<h2 id="dialog-title" tabindex="-1">관리자 인계</h2>
    <p class="transfer-trip">${icon('plane')}<strong>${esc(state.trip.name)}</strong></p>
    <label>새 관리자<select name="successor" required><option value="">동행자를 선택해 주세요</option>${options}</select></label>
    <div class="transfer-details">
      <p>새 관리자가 초대와 권한을 관리해요. 나는 <strong>편집자</strong>로 남아 일정을 수정할 수 있어요.</p>
      <p>내 미사용 초대 링크는 모두 취소돼요. 인계 후에는 새 관리자만 권한을 돌려줄 수 있어요.</p>
    </div>
    <div class="transfer-confirm" hidden><p></p><label><input type="checkbox" required name="confirm"><span></span></label></div>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button('back-transfer','돌아가기','secondary')}<button type="submit" class="primary" disabled>관리자 넘기기</button></div>`;
    const transfer={form,people,scroll:dialog.scrollTop,self,candidates,view:getView(),pending:null};
    context.transfer=transfer;
    people.querySelector('h2').id='people-dialog-title';
    people.hidden=true;people.inert=true;
    people.after(form);
    dialog.scrollTop=0;
    form.querySelector('h2').focus({preventScroll:true});
    const select=form.elements.successor,check=form.elements.confirm,box=form.querySelector('.transfer-confirm');
    const submit=form.querySelector('[type=submit]');
    select.addEventListener('change',()=>{
      const row=candidates.find(m=>m.id===select.value);
      check.checked=false;
      submit.disabled=true;
      box.hidden=!row;
      if (!row) return;
      const reference=box.querySelector('p');
      reference.hidden=names.get(row.displayName)===1;
      reference.textContent='동행 번호 '+row.id;
      box.querySelector('span').textContent=row.displayName+' 님에게 관리자 권한을 넘길게요.';
    });
    check.addEventListener('change',()=>{submit.disabled=!check.checked || !select.value;});
  }

  function backFromTransfer(context) {
    if (!currentMemberDialog(context) || context.busy || !context.transfer) return;
    const {people,form,scroll,pending}=context.transfer;
    if (pending) {dialog.close();return;}
    context.transfer=null;
    form.remove();
    people.hidden=false;people.inert=false;
    people.querySelector('h2').id='dialog-title';
    people.querySelector('[data-action="open-transfer"]').focus({preventScroll:true});
    dialog.scrollTop=scroll;
  }

  async function saveTransfer(context,form) {
    if (!currentMemberDialog(context) || context.busy || context.transfer?.form!==form) return;
    const transfer=context.transfer;
    const current=()=>currentMemberDialog(context) && context.transfer===transfer && transfer.view===getView();
    if (!current()) return;
    const next=transfer.candidates.find(m=>m.id===form.elements.successor.value);
    if (!next || !form.elements.confirm.checked) return;
    transfer.pending ??= {key:crypto.randomUUID(),method:'POST',body:{
      successorId:next.id,adminVersion:transfer.self.version,successorVersion:next.version
    }};
    context.busy=true;
    setBusy(form,true);
    const message=form.querySelector('.form-error');
    message.textContent='관리자 인계를 확인하고 있어요.';
    try {
      await api(`/api/trips/${context.tripId}/admin-transfer`,transfer.pending);
      if (!current()) return;
      context.transfer=null;
      dialog.close();
      toast('인계를 처리했어요. 동행에서 현재 권한을 확인해 주세요.');
      await loadView(true);
    } catch (error) {
      if (!current() || expired(error)) return;
      context.busy=false;
      setBusy(form,false);
      if (error.code==='NETWORK' || error.status>=500 || error.status===408) {
        form.elements.successor.disabled=true;
        form.elements.confirm.disabled=true;
        form.querySelector('[type=submit]').textContent='같은 요청 다시 확인';
        form.querySelector('[data-action="back-transfer"]').textContent='닫고 새로고침';
        message.textContent='인계 결과를 확인하지 못했어요. 같은 요청으로 다시 확인하거나 창을 닫아 권한을 새로고침해 주세요.';
      } else {
        context.transfer=null;
        dialog.close();
        toast(error.status===409?'권한이나 초대 상태가 바뀌었어요. 동행을 다시 열어 확인해 주세요.':error.message);
        await loadView(true);
      }
    }
  }

  function renderMemberRoles(context) {
    const list=context.root.querySelector('.member-role-list');
    list.innerHTML=`<ul class="member-role-rows">${context.rows.map(row=>`<li data-member-id="${esc(row.id)}"><div>${memberReference(row)}<span>현재 ${roleNames[row.role]}${row.id===state.user.id?' · 나':''}</span></div>${row.id!==state.user.id && row.role!=='admin'?`<div class="member-role-edit"><label>새 권한<select aria-label="${esc(row.displayName)} 새 권한"><option value="editor" ${row.role==='viewer'?'selected':''}>편집자</option><option value="viewer" ${row.role==='editor'?'selected':''}>열람자</option></select></label>${button('choose-member-role','변경 확인','secondary')}</div><div class="member-role-confirm" hidden></div>`:''}</li>`).join('')}</ul>`;
    if(!context.rows.some(row=>row.role!=='admin'&&row.id!==state.user.id))list.insertAdjacentHTML('beforeend','<p class="hint">권한을 변경할 동행이 없어요. 편집자나 열람자를 초대해 주세요.</p>');
    if (state.memberExitEnabled) {
      for (const edit of list.querySelectorAll('.member-role-edit')) {
        edit.insertAdjacentHTML('afterend',button('remove-member','동행에서 제외','exit-link'));
      }
    }
    if (state.adminTransferEnabled && transferCandidates(context).length) {
      list.insertAdjacentHTML('beforeend',`<div class="transfer-entry"><div><strong>관리자 인계</strong><p>편집자로 남아 함께 준비할 수 있어요.</p></div>${button('open-transfer','인계하기','secondary')}</div>`);
    }
    for(const row of context.rows) {
      const pending=pendingMemberRoles.get(`${context.tripId}:${row.id}`);
      if(pending)showMemberConfirmation(context,row,pending);
    }
  }
  async function loadMemberRoles(context,message='') {
    if(!currentMemberDialog(context) || context.busy)return;
    const sequence=++context.sequence;
    context.ready=false;
    context.root.setAttribute('aria-busy','true');
    context.root.querySelectorAll('button,select').forEach(control=>control.disabled=true);
    const status=context.root.querySelector('.member-role-status');
    status.textContent='현재 동행 권한을 불러오는 중이에요.';
    clearInvitationShare(dialog.querySelector('#invite-form'));
    try {
      const [data,trip]=await Promise.all([api(`/api/trips/${context.tripId}/members`),api(`/api/trips/${context.tripId}`)]);
      if(!currentMemberDialog(context) || sequence!==context.sequence)return;
      if(trip.trip.role!=='admin') {await refreshTripPermissions();return;}
      context.rows=data.members;state.members=data.members;context.ready=true;
      renderMemberRoles(context);
      status.textContent=message || '현재 권한이에요. 변경할 동행과 권한을 선택해 주세요.';
    } catch(error) {
      if(!currentMemberDialog(context) || sequence!==context.sequence || expired(error))return;
      if (error.status === 403 || error.status === 404) return historyAccessLost();
      context.root.querySelector('.member-role-list').replaceChildren();
      status.textContent=error.message+' 권한 새로고침으로 다시 확인해 주세요.';
    } finally {
      if(currentMemberDialog(context) && sequence===context.sequence) {
        context.root.setAttribute('aria-busy','false');
        context.root.querySelector('[data-action="refresh-member-roles"]').disabled=false;
      }
    }
  }
  function showMemberConfirmation(context,row,pending) {
    const item=context.root.querySelector(`[data-member-id="${row.id}"]`);
    if(!item?.querySelector('.member-role-confirm'))return;
    const confirm=item.querySelector('.member-role-confirm');
    const role=pending?.role || item.querySelector('select').value;
    if(!pending && role===row.role) {context.root.querySelector('.member-role-status').textContent='현재 권한과 다른 권한을 선택해 주세요.';return;}
    item.querySelector('.member-role-edit').hidden=true;
    confirm.hidden=false;confirm.dataset.role=role;
    confirm.innerHTML=`${memberReference(row)}<p>${roleNames[pending?.oldRole || row.role]} → <strong>${roleNames[role]}</strong> 변경을 저장할까요?</p><p class="hint">${role==='viewer'?'다음 요청부터 수정할 수 없고 허용된 정보는 계속 볼 수 있어요.':'공동 정보를 수정할 수 있어요. 관리자 권한은 주어지지 않아요.'}</p>${pending?'<p class="notice">이전 요청의 결과를 확인하지 못했어요. 같은 요청으로 결과를 확인한 뒤 현재 권한을 다시 불러와요.</p>':''}<p class="form-error" role="alert"></p><div class="dialog-actions">${button('save-member-role',pending?'같은 요청 결과 확인':'권한 변경 저장')}${button('cancel-member-role','돌아가기','secondary')}</div>`;
    clearInvitationShare(dialog.querySelector('#invite-form'));
    if(!pending)confirm.querySelector('button').focus();
  }
  async function saveMemberRole(context,row) {
    if(!currentMemberDialog(context) || !context.ready || context.busy)return;
    const item=context.root.querySelector(`[data-member-id="${row.id}"]`),slot=`${context.tripId}:${row.id}`;
    let pending=pendingMemberRoles.get(slot);
    if(!pending) {
      pending={role:item.querySelector('.member-role-confirm').dataset.role,version:row.version,oldRole:row.role,key:crypto.randomUUID()};
      pendingMemberRoles.set(slot,pending);
    }
    context.busy=true;context.sequence++;
    setBusy(context.root,true);
    context.root.querySelector('.member-role-status').textContent='권한 변경 결과를 확인하는 중이에요.';
    try {
      await api(`/api/trips/${context.tripId}/members/${row.id}`,{method:'PUT',body:{role:pending.role,version:pending.version},key:pending.key});
      if(!currentMemberDialog(context))return;
      pendingMemberRoles.delete(slot);
      context.busy=false;setBusy(context.root,false);
      await loadMemberRoles(context,'저장 요청을 처리했어요. 다시 조회한 현재 권한을 확인해 주세요.');
    } catch(error) {
      if(!currentMemberDialog(context) || expired(error))return;
      context.busy=false;setBusy(context.root,false);
      if(error.code==='NETWORK' || error.status===408 || error.status>=500) {
        showMemberConfirmation(context,row,pending);
        item.querySelector('.form-error').textContent=error.message;
      } else {
        pendingMemberRoles.delete(slot);
        await loadMemberRoles(context,error.status===409?'다른 변경이 먼저 저장되었어요. 현재 권한을 확인한 뒤 변경을 다시 선택해 주세요.':error.message);
      }
    } finally {
      if(currentMemberDialog(context)) {
        context.busy=false;
        context.root.querySelector('[data-action="refresh-member-roles"]').focus();
      }
    }
  }

  function withMember(target, handler) {
    const context = memberDialog;
    const item = target.closest('[data-member-id]');
    if (!currentMemberDialog(context) || !context.ready || context.busy || !item) return;
    const row = context.rows.find(value => value.id === item.dataset.memberId);
    if (row) return handler(context, row, item);
  }

  const actions = {
    people: target => { if (state.trip) return open(target); },
    'leave-trip': openMemberExit,
    'remove-member': openMemberExit,
    'cancel-exit': cancelMemberExit,
    'open-transfer': () => openTransfer(memberDialog),
    'back-transfer': () => backFromTransfer(memberDialog),
    'refresh-member-roles': () => loadMemberRoles(memberDialog),
    'choose-member-role': target => withMember(target, (context, row) => {
      showMemberConfirmation(context, row, pendingMemberRoles.get(`${context.tripId}:${row.id}`));
    }),
    'save-member-role': target => withMember(target, saveMemberRole),
    'cancel-member-role': target => withMember(target, (_context, _row, item) => {
      item.querySelector('.member-role-confirm').hidden = true;
      item.querySelector('.member-role-edit').hidden = false;
      item.querySelector('[data-action="choose-member-role"]').focus();
    }),
  };

  function close() {
    const refreshTransfer=memberDialog?.transfer?.pending && memberDialog.identity===getIdentity() &&
      memberDialog.transfer.view===getView() && memberDialog.tripId===currentRoute().tripId;
    const refreshExit=exitDialog?.uncertain && exitDialog.identity===getIdentity() &&
      exitDialog.view===getView() && exitDialog.trip===currentRoute().tripId;
    memberDialog = null;
    exitDialog = null;
    if (refreshTransfer || refreshExit) void loadView(true);
  }

  function reset() {
    memberDialog = null;
    exitDialog = null;
    pendingMemberRoles.clear();
  }

  return {
    actions,
    close, reset, saveMemberExit, saveTransfer: form => saveTransfer(memberDialog, form),
    get active() { return !!(memberDialog || exitDialog); },
  };
};

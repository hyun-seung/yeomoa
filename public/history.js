'use strict';

globalThis.createYeomoaHistory = function({
  state, dialog, button, getIdentity, getView, currentRoute, rememberOpener,
  api, applyUnread, expired, historyAccessLost, toast,
}) {
  const {esc, historyRow} = globalThis.YeomoaPresentation;
  let historyDialog;
  let unreadRevision = 0;

  // Keep the connected people form intact: invitation tokens cannot be fetched again.
  function discardHistory() {
    historyDialog?.controller?.abort();
    historyDialog=null;
  }
  function currentHistory(context) {
    return context && historyDialog===context && context.root.isConnected && dialog.open &&
      context.identity===getIdentity() && context.view===getView() && state.historyEnabled &&
      context.tripId===state.trip?.id && context.role===state.trip.role && currentRoute().tripId===context.tripId;
  }
  function openHistory(direct=false) {
    const people=direct?null:document.querySelector('#people-panel');
    if(!state.historyEnabled || !state.trip || historyDialog)return;
    if (direct) {
      if (!state.changeAlerts || dialog.open) return;
      rememberOpener(document.activeElement);
    } else {
      if (!people || !dialog.open || people.hidden) return;
      if(people.querySelector('[aria-busy="true"], [data-busy="true"]')) {
        toast('동행 요청이 끝나면 변경 이력을 열어 주세요.');return;
      }
      people.querySelector('h2').id='people-dialog-title';
      people.hidden=true;people.inert=true;
    }
    const scroll=dialog.scrollTop;
    const root=document.createElement('section');
    root.className='history-view';
    root.innerHTML=`<h2 id="dialog-title" tabindex="-1">${direct?'변경 알림':'변경 이력'}</h2>
    <div class="history-heading"><span>${state.changeAlerts?'예약·일정·동행':'예약과 일정'} · 내 기기 시간</span>${button('refresh-history','새로고침','text-link')}</div>
    <div class="read-summary" hidden></div>
    <p class="history-note">항목 이름과 동행 이름은 현재 정보예요.</p><div class="history-results"></div>
    <div class="dialog-actions">${direct?button('close','닫기','secondary'):button('back-people','동행으로 돌아가기','secondary')}</div>`;
    const host=document.querySelector('#dialog-content');
    if(direct) {host.replaceChildren(root);dialog.showModal();}
    else host.append(root);
    const context={root,people,scroll,tripId:state.trip.id,role:state.trip.role,identity:getIdentity(),view:getView(),events:[],cursor:null,busy:false,error:null};
    historyDialog=context;
    dialog.scrollTop=0;root.querySelector('h2').focus({preventScroll:true});
    void loadHistory(context);
  }

  async function markChangesRead(context) {
    if (!currentHistory(context) || context.busy || !context.unread || !context.events.length) return;
    const throughId=context.events[0].id;
    context.readKey??=crypto.randomUUID();
    context.busy=true;
    const control=context.root.querySelector('[data-action="mark-read"]');
    control.disabled=true;
    control.textContent='저장 중…';
    context.root.querySelector('[data-action="refresh-history"]').disabled=true;
    try {
      await api(`/api/trips/${context.tripId}/history/read`,{method:'PUT',key:context.readKey,body:{throughId}});
      if (!currentHistory(context))return;
      context.busy=false;
      await loadHistory(context,false,true);
      if (currentHistory(context)) toast('확인한 시점까지 읽음으로 표시했어요.');
    } catch(error) {
      if (!currentHistory(context) || expired(error)) return;
      if (error.status===403 || error.status===404) {historyAccessLost();return;}
      context.busy=false;
      control.disabled=false;
      control.textContent='다시 읽음 처리';
      context.root.querySelector('[data-action="refresh-history"]').disabled=false;
      context.root.querySelector('.read-summary strong').textContent='저장 결과를 확인하지 못했어요.';
      control.focus();
    }
  }
  function backToPeople() {
    const context=historyDialog;
    if(!currentHistory(context))return;
    discardHistory();context.root.remove();
    context.people.hidden=false;context.people.inert=false;
    context.people.querySelector('h2').id='dialog-title';
    context.people.querySelector('[data-action="open-history"]').focus({preventScroll:true});
    dialog.scrollTop=context.scroll;
  }
  function renderHistory(context,focusAction) {
    if(!currentHistory(context))return;
    const {events,busy,error}=context;
    context.root.querySelector('[data-action="refresh-history"]').disabled=busy;
    const summary=context.root.querySelector('.read-summary');
    summary.hidden=!state.changeAlerts || !events.length;
    if (!summary.hidden) {
      summary.innerHTML=context.unread
        ?`<strong>읽지 않은 변경 ${Number(context.unread)}건</strong>${button('mark-read','모두 읽음','secondary')}`
        :'<strong>새 변경을 모두 확인했어요</strong>';
      const mark=summary.querySelector('button');
      if (mark) mark.disabled=busy;
    }
    const results=context.root.querySelector('.history-results');
    results.setAttribute('aria-busy',String(busy));
    results.innerHTML=`${events.length?`<ol class="history-list" aria-label="최근 변경부터">${events.map(historyRow).join('')}</ol>`:''}<div class="history-status" role="status" aria-live="polite">${busy?(events.length?'이전 변경을 불러오는 중이에요.':'변경 이력을 불러오는 중이에요.'):error?esc(error):!events.length?'아직 기록된 변경이 없어요.':''}</div>${!busy&&error?button(context.invalidCursor?'refresh-history':'retry-history',context.invalidCursor?'처음부터 다시 불러오기':'다시 시도','secondary'):!busy&&context.cursor?button('older-history','이전 변경 더 보기','secondary'):''}`;
    if(focusAction) {
      const target=context.root.querySelector(`[data-action="${focusAction}"]`) || context.root.querySelector('#dialog-title');
      (target.disabled?context.root.querySelector('#dialog-title'):target).focus({preventScroll:true});
    }
  }

  async function loadHistory(context,older=false,focus=false) {
    if(!currentHistory(context) || context.busy || older&&!context.cursor)return;
    context.busy=true;context.error=null;context.invalidCursor=false;context.failedOlder=older;
    if(!older){context.events=[];context.cursor=null;context.readKey=null;context.unread=0;}
    context.controller=new AbortController();
    renderHistory(context,focus?'refresh-history':null);
    try {
      const data=await api(`/api/trips/${context.tripId}/history?limit=30${older?'&cursor='+encodeURIComponent(context.cursor):''}`,{signal:context.controller.signal});
      if(!currentHistory(context))return;
      if(!Array.isArray(data.events) || !(data.nextCursor===null || typeof data.nextCursor==='string'))throw new Error('변경 이력 응답을 확인하지 못했어요.');
      if (!older && state.changeAlerts) {
        context.unread=data.unreadCount;
        unreadRevision++;
        applyUnread(data.unreadCount);
      }
      const known=new Set(context.events.map(row=>row.id));
      context.events=[...context.events,...data.events.filter(row=>{if(known.has(row.id))return false;known.add(row.id);return true;})];
      context.cursor=data.nextCursor;
    } catch(error) {
      if(!currentHistory(context))return;
      if(error.status===401){expired({...error,code:'AUTH_EXPIRED'});return;}
      if(error.status===403 || error.status===404){historyAccessLost();return;}
      context.invalidCursor=error.code==='INVALID_HISTORY_PAGE';
      if(context.invalidCursor){context.events=[];context.cursor=null;}
      context.error=context.invalidCursor?'이전 목록 위치를 확인할 수 없어요. 처음부터 다시 불러와 주세요.':'변경 이력을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
    } finally {
      if(currentHistory(context)) {
        context.busy=false;
        renderHistory(context,focus?(context.error?(context.invalidCursor?'refresh-history':'retry-history'):older?'older-history':'refresh-history'):null);
      }
    }
  }

  const actions = {
    'open-history': () => openHistory(),
    alerts: () => openHistory(true),
    'mark-read': () => markChangesRead(historyDialog),
    'back-people': backToPeople,
    'refresh-history': () => loadHistory(historyDialog, false, true),
    'older-history': () => loadHistory(historyDialog, true, true),
    'retry-history': () => loadHistory(historyDialog, historyDialog?.failedOlder, true),
  };

  return {
    actions,
    discard: discardHistory,
    get active() { return !!historyDialog; },
    get revision() { return unreadRevision; },
  };
};

globalThis.createYeomoaPreparation = function(dependencies) {
  'use strict';
  const {state, dialog, canWrite, roleNames, button, formEnd, showDialog, toast, saveTemplate, api, setBusy, expired, intentKey, clearPersonalIntent, verifyTemplateSession} = dependencies;
  const {icon, esc, prettyDate, localToday, shiftDay, taskDueLabel} = globalThis.YeomoaPresentation;
  const statusNames = {todo:'할 일', progress:'진행 중', done:'완료', na:'해당 없음'};

  function progressBlock() {
    const p=state.completion;
    return `<div class="progress"><b>${p.done}<span> / ${p.total} 완료</span></b><progress aria-label="준비 완료율 · 내가 볼 수 있는 항목 기준" value="${p.percent}" max="100"></progress><strong>${p.percent}%</strong></div>`;
  }
  function taskRow(task,showOwners) {
    const owner=state.members.find(m=>m.id===task.assigneeId);
    const day=task.dueDate, today=localToday();
    let due='';
    if (day && !['done','na'].includes(task.status)) {
      const urgent=day<=shiftDay(today,1);
      const label=urgent ? (day<today ? day+' · ' : '')+taskDueLabel(day,today) : Number(day.slice(5,7))+'.'+Number(day.slice(8))+'까지';
      due=`<time datetime="${day}" class="${urgent?'tag peach':''}">${label}</time>`;
    }
    const body=`<span>${esc(task.name)}</span>${task.scope==='private'?`<span role="img" aria-label="나만 보기">${icon('lock')}</span>`:''}${task.status==='progress'?'<span class="tag blue">진행 중</span>':task.status==='na'?'<span class="tag">해당 없음</span>':''}${showOwners&&owner?`<span class="tag owner-tag">${esc(owner.displayName)} 담당</span>`:''}<i></i>${due}`;
    return `<li tabindex="-1" id="task-${task.id}" class="task ${task.status==='done'?'done':''}"><button class="tick" type="button" data-action="toggle-task" data-id="${task.id}" aria-label="${esc(task.name)} · ${task.status==='done'?'할 일로 바꾸기':'완료로 바꾸기'}" aria-pressed="${task.status==='done'}" ${!canWrite()||task.status==='na'?'disabled':''}><span>${task.status==='done'?icon('check'):task.status==='na'?'–':''}</span></button>${canWrite()?`<button class="task-name" type="button" data-action="edit-task" data-id="${task.id}">${body}</button>`:`<div class="task-name">${body}</div>`}</li>`;
  }

  function syncTemplateSubmit(form) {
    const count=form.querySelectorAll('[name=item]:checked').length;
    const total=form.querySelectorAll('[name=item]:not([data-existing])').length;
    const submit=form.querySelector('[type=submit]');
    submit.disabled=!count || !canWrite() || form.dataset.busy==='true' || form.dataset.stale==='true';
    submit.textContent=count ? count+'개 추가하기' : '항목을 선택해 주세요';
    form.querySelector('output').textContent=total ? count+' / '+total+'개 선택' : '모두 추가된 항목이에요';
    const toggle=form.querySelector('.template-toggle');
    toggle.hidden=!total;
    toggle.textContent=count===total?'전체 해제':'전체 선택';
  }

  const libraryPath='/api/my-task-templates';

  function currentPanel(panel, trip, user) {
    return panel.isConnected && dialog.open && state.trip?.id===trip && state.user?.id===user;
  }

  async function showLibrary(message='') {
    const trip=state.trip?.id, user=state.user?.id;
    if (!canWrite()) return;
    showDialog('내 템플릿',`<p>내 계정에만 저장돼요. 여행에 추가할 때 공유 범위를 정하세요.</p>
      <div class="my-templates">
        <div class="library-nav"><button type="button" class="text-link" data-back>← 기본 템플릿</button>
          <button type="button" class="secondary" data-create disabled>${icon('plus')} 새로 만들기</button></div>
        <p role="status">${esc(message)} 목록을 불러오는 중이에요.</p>
        <div class="library-rows"></div>
      </div>`);
    const panel=dialog.querySelector('.my-templates');
    panel.querySelector('[data-back]').onclick=()=>showTaskTemplates();
    const create=panel.querySelector('[data-create]');
    create.onclick=()=>editPersonal();
    panel.querySelector('[data-back]').focus();
    const status=panel.querySelector('[role=status]');
    try {
      const {templates,userId}=await api(libraryPath);
      if (!currentPanel(panel,trip,user) || !await verifyTemplateSession(userId)) return;
      if (!currentPanel(panel,trip,user)) return;
      create.disabled=false;
      status.textContent=message;
      const rows=panel.querySelector('.library-rows');
      if (!templates.length) {
        rows.innerHTML=`<div class="library-empty">${icon('prep')}<b>매번 챙기는 준비물이 있나요?</b>
          <span>한 번 저장하면 다음 여행에서도 골라 쓸 수 있어요.</span></div>`;
      }
      templates.forEach(item=>{
        const row=document.createElement('section');
        row.innerHTML=`<h3>${esc(item.title)}</h3><p>${item.names.length}개 · ${esc(item.names.slice(0,3).join(' · '))}${item.names.length>3?' …':''}</p>
          <div class="library-actions"><button type="button" class="text-link danger" data-remove>삭제</button>
          <button type="button" class="secondary" data-edit>수정</button>
          <button type="button" class="primary" data-use>항목 고르기</button></div>`;
        row.querySelector('[data-use]').onclick=()=>showTaskTemplates(item);
        row.querySelector('[data-edit]').onclick=()=>editPersonal(item);
        row.querySelector('[data-remove]').onclick=()=>editPersonal(item,true);
        rows.append(row);
      });
    } catch(error) {
      if (!currentPanel(panel,trip,user) || expired(error)) return;
      status.textContent=message+' '+error.message+' ';
      const retry=document.createElement('button');
      retry.className='text-link';retry.textContent='다시 불러오기';
      retry.onclick=()=>showLibrary(message);
      status.append(retry);
    }
  }

  function editPersonal(item,removing=false) {
    const trip=state.trip.id, user=state.user.id;
    const action=removing?'삭제':item?'수정':'만들기';
    const fields=removing ? `<p>‘${esc(item.title)}’ 템플릿을 삭제할까요? 이미 여행에 추가한 할 일은 남아요.</p>` :
      `<div class="form-fields">
        <label>템플릿 이름<input name="title" required maxlength="40" value="${esc(item?.title)}" placeholder="예) 아이와 캠핑"></label>
        <label>준비할 일 · 한 줄에 하나씩<textarea name="items" rows="7" required placeholder="랜턴 충전하기&#10;침낭 챙기기&#10;모기 기피제 챙기기">${esc(item?.names.join('\n'))}</textarea></label>
        <div class="library-tools"><output aria-live="polite"></output>
          ${state.tasks.length?'<button type="button" data-import class="text-link">이 여행 할 일 가져오기</button>':''}</div>
        <small>항목당 최대 100자 · 이름만 저장해요. 마감일, 담당자, 완료 상태는 가져오지 않아요.</small>
      </div>`;
    showDialog('내 템플릿 '+action,`<form id="personal-template-form">${fields}
      <p class="form-error" role="alert"></p>
      <div class="dialog-actions"><button type="button" class="secondary" data-library>목록으로</button>
        <button type="submit" class="primary">${removing?'삭제 확정':'저장하기'}</button></div>
      </form>`);
    const form=dialog.querySelector('#personal-template-form');
    const back=form.querySelector('[data-library]');
    back.onclick=()=>showLibrary();
    const errorBox=form.querySelector('.form-error');
    const lines=()=>form.elements.items.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if (!removing) {
      const update=()=>{form.querySelector('output').textContent=lines().length+' / 50개';};
      form.oninput=()=>{if (!form.dataset.stale) errorBox.textContent='';};
      form.elements.items.oninput=update;
      const copy=form.querySelector('[data-import]');
      if (copy) copy.onclick=()=>{
        const merged=new Set([...lines(),...state.tasks.map(t=>t.name)]);
        form.elements.items.value=[...merged].join('\n');
        form.elements.items.dispatchEvent(new Event('input',{bubbles:true}));
        form.elements.items.focus();
      };
      update();
      form.elements.title.focus();
    } else back.focus();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!currentPanel(form,trip,user) || form.dataset.busy==='true' || form.dataset.stale) return;
      const method=removing?'DELETE':item?'PUT':'POST';
      const path=libraryPath+(item?'/'+item.id:'');
      const body=item?{version:item.version}:{};
      if (!removing) {
        body.title=form.elements.title.value.trim();
        body.names=lines();
        if (!body.title || !body.names.length || body.names.length>50 || body.names.some(name=>name.length>100)) {
          errorBox.textContent='이름과 할 일 1~50개를 확인해 주세요. 할 일은 한 줄에 100자까지 입력할 수 있어요.';
          return;
        }
        if (new Set(body.names).size!==body.names.length) {
          errorBox.textContent='같은 할 일이 두 번 들어 있어요.';
          return;
        }
      }
      errorBox.textContent='';
      setBusy(form,true);
      try {
        await api(path,{method,body,key:intentKey('personal-template',path,method,body)});
        if (!currentPanel(form,trip,user)) return;
        clearPersonalIntent();
        void showLibrary(removing?'템플릿을 삭제했어요.':'내 템플릿에 저장했어요.');
      } catch(error) {
        if (!currentPanel(form,trip,user) || expired(error)) return;
        setBusy(form,false);
        errorBox.textContent=error.message;
        if (error.status===409 || error.status===404) {
          form.dataset.stale='true';
          form.querySelector('[type=submit]').disabled=true;
          errorBox.textContent+=' 목록에서 최신 내용을 확인해 주세요.';
        }
      }
    };
  }

  function showTaskTemplates(personal) {
    const catalog=state.resources.tasks?.templates;
    if (!canWrite() || !catalog?.length) return;
    const {id,startDate}=state.trip;
    const canDate=!personal && startDate && shiftDay(startDate,-Math.max(...catalog.flatMap(t=>t.items.map(item=>item.daysBefore))));
    const library=state.resources.tasks.personalTemplatesEnabled;
    showDialog(personal?personal.title:'준비 템플릿',`<p>필요한 일만 고르세요. 이미 있는 항목은 건너뛰어요.</p>
      <form id="template-form" data-trip-id="${id}">
        ${library?`<button type="button" class="library-open" data-library>${icon('lock')} ${personal?'내 템플릿 목록':'내 템플릿'} ${icon('right')}</button>`:''}
        ${personal?'':`<div class="template-types" role="radiogroup" aria-label="여행 유형">
          ${catalog.map((t,i)=>`<label><input type="radio" name="preset" value="${esc(t.id)}" ${i?'':'checked'}>${esc(t.title)}</label>`).join('')}
        </div>`}
        <label class="template-scope">공유 범위<select name="scope"><option value="shared">동행과 함께</option><option value="private">나만 보기</option></select></label>
        ${personal?'<p class="personal-hint">선택한 이름만 새 할 일로 추가해요.</p>':`<label class="template-date"><input type="checkbox" name="dates" ${canDate?'':'disabled'}>
          ${canDate?'출발일 기준 마감일 넣기':'출발일 기준 마감일을 사용할 수 없어요'}</label>
        <small>${canDate?'출발 '+prettyDate(startDate,true)+' · 추가한 마감일은 출발일을 바꿔도 유지돼요.':'여행 날짜를 정한 뒤 마감일을 넣을 수 있어요.'}</small>`}
        <div class="template-tools"><output aria-live="polite"></output><button class="template-toggle" type="button"></button></div>
        <div class="template-list"></div>
        <div class="template-footer"><p role="alert" class="form-error"></p><button type="submit" class="primary"></button></div>
      </form>`);
    const form=dialog.querySelector('#template-form');
    const list=form.querySelector('.template-list');
    const {preset,scope,dates}=form.elements;
    if (library) form.querySelector('[data-library]').onclick=()=>showLibrary();
    if (personal) scope.value='private';
    const own=personal && {items:personal.names.map(name=>({name}))};
    const excluded=new Set();
    function preview() {
      const existing=new Set(state.tasks.filter(t=>t.scope===scope.value).map(t=>t.name));
      const template=own || catalog.find(t=>t.id===preset.value);
      list.innerHTML=template.items.map(({name,daysBefore})=>{
        const skip=existing.has(name);
        // A scope change must never select an item that was disabled as a duplicate.
        if (personal && skip) excluded.add(name);
        const due=dates?.checked ? shiftDay(startDate,-daysBefore) : null;
        return `<label><input type="checkbox" name="item" value="${esc(name)}" ${skip?'disabled data-existing':excluded.has(name)?'':'checked'}>
          <span>${esc(name)}</span>${skip?'<small>이미 있음</small>':due?`<time datetime="${due}">${due.slice(5).replace('-','.')}</time>`:''}</label>`;
      }).join('');
      list.scrollTop=0;
      syncTemplateSubmit(form);
    }
    function choose(input) {
      if (input.checked) excluded.delete(input.value);
      else excluded.add(input.value);
    }
    form.addEventListener('change',({target})=>{
      if(target.name==='item') {choose(target);syncTemplateSubmit(form);}
      else {
        if (personal && target===scope) {
          form.querySelector('.personal-hint').textContent=scope.value==='shared'
            ? '선택한 할 일 이름이 모든 동행에게 보여요.' : '선택한 이름만 새 할 일로 추가해요.';
        }
        preview();
      }
    });
    form.querySelector('.template-toggle').onclick=()=>{
      const select=!!list.querySelector('input:enabled:not(:checked)');
      list.querySelectorAll('input:enabled').forEach(input=>{input.checked=select;choose(input);});
      syncTemplateSubmit(form);
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if (form.querySelector('[type=submit]').disabled || state.trip?.id!==id || !canWrite()) return;
      const source=personal ? {personalId:personal.id,version:personal.version} :
        {template:preset.value,startDate:dates.checked?startDate:null};
      void saveTemplate(form,{...source,scope:scope.value,names:new FormData(form).getAll('item')});
    };
    preview();
  }

  function showTaskForm(taskId, nextStatus) {
    if(state.resources.members?.status!=='ready'){toast('동행 정보를 다시 불러온 뒤 준비를 수정해 주세요.');return;}
    const task = state.tasks.find(task => task.id === taskId);
    showDialog(task ? '준비 항목 수정' : '어떤 준비가 필요한가요?', `<p>준비할 일만 적으면 돼요. 담당자 지정은 선택이에요.</p><form id="task-form" data-trip-id="${state.trip.id}" data-task-id="${task?.id || ''}" data-version="${task?.version || ''}"><div class="form-fields"><label>준비할 일<input name="name" required maxlength="100" value="${esc(task?.name)}"></label><div class="date-fields"><label>상태<select name="status">${Object.entries(statusNames).map(([value,label]) => `<option value="${value}" ${value === (nextStatus || task?.status || 'todo') ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>기한 · 선택<input type="date" name="dueDate" value="${task?.dueDate || ''}"></label></div><details class="extra-options"><summary>추가 옵션 <span>담당·공유 범위</span></summary><div class="extra-fields"><label>담당자 · 선택<select name="assigneeId"><option value="">지정 안 함</option>${state.members.map(member => `<option value="${member.id}" ${member.id === task?.assigneeId ? 'selected' : ''}>${esc(member.displayName)} · ${roleNames[member.role]}</option>`).join('')}</select></label><label>공유 범위<select name="scope" ${task && task.creatorId !== state.user.id ? 'disabled' : ''}><option value="shared">공동</option><option value="private" ${task?.scope === 'private' ? 'selected' : ''}>나만 보기</option></select></label></div></details></div><p class="form-footnote">나만 보기 항목은 작성자만 볼 수 있어요. 담당을 지정해도 접근 권한은 생기지 않아요.</p>${task ? `<div class="delete-confirm" hidden><p>이 준비 항목을 삭제할까요?</p><button type="submit" class="secondary danger" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>` : ''}${formEnd(task ? '수정 저장' : '추가하기', task ? button('delete-task','삭제','text-link danger') : '')}</form>`);
    if (nextStatus) document.querySelector('#task-form').requestSubmit();
  }

  function taskBody(form) {
    return {name:form.elements.name.value, status:form.elements.status.value, dueDate:form.elements.dueDate.value || null,
      assigneeId:form.elements.assigneeId.value || null, scope:form.elements.scope.value,
      ...(form.dataset.taskId ? {version:Number(form.dataset.version)} : {})};
  }

  return {statusNames, progressBlock, taskRow, showTaskForm, taskBody, showTaskTemplates, syncTemplateSubmit};
};

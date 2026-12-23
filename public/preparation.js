globalThis.createYeomoaPreparation = function(dependencies) {
  'use strict';
  const {state, dialog, canWrite, roleNames, button, formEnd, showDialog, toast, saveTemplate} = dependencies;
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

  function showTaskTemplates() {
    const catalog=state.resources.tasks?.templates;
    if (!canWrite() || !catalog?.length) return;
    const {id,startDate}=state.trip;
    const canDate=startDate && shiftDay(startDate,-Math.max(...catalog.flatMap(t=>t.items.map(item=>item.daysBefore))));
    showDialog('준비 템플릿',`<p>필요한 일만 고르세요. 이미 있는 항목은 건너뛰어요.</p>
      <form id="template-form" data-trip-id="${id}">
        <div class="template-types" role="radiogroup" aria-label="여행 유형">
          ${catalog.map((t,i)=>`<label><input type="radio" name="preset" value="${esc(t.id)}" ${i?'':'checked'}>${esc(t.title)}</label>`).join('')}
        </div>
        <label class="template-scope">공유 범위<select name="scope"><option value="shared">동행과 함께</option><option value="private">나만 보기</option></select></label>
        <label class="template-date"><input type="checkbox" name="dates" ${canDate?'':'disabled'}>
          ${canDate?'출발일 기준 마감일 넣기':'출발일 기준 마감일을 사용할 수 없어요'}</label>
        <small>${canDate?'출발 '+prettyDate(startDate,true)+' · 추가한 마감일은 출발일을 바꿔도 유지돼요.':'여행 날짜를 정한 뒤 마감일을 넣을 수 있어요.'}</small>
        <div class="template-tools"><output aria-live="polite"></output><button class="template-toggle" type="button"></button></div>
        <div class="template-list"></div>
        <div class="template-footer"><p role="alert" class="form-error"></p><button type="submit" class="primary"></button></div>
      </form>`);
    const form=dialog.querySelector('#template-form');
    const list=form.querySelector('.template-list');
    const {preset,scope,dates}=form.elements;
    const excluded=new Set();
    function preview() {
      const existing=new Set(state.tasks.filter(t=>t.scope===scope.value).map(t=>t.name));
      const template=catalog.find(t=>t.id===preset.value);
      list.innerHTML=template.items.map(({name,daysBefore})=>{
        const skip=existing.has(name);
        const due=dates.checked ? shiftDay(startDate,-daysBefore) : null;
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
      else preview();
    });
    form.querySelector('.template-toggle').onclick=()=>{
      const select=!!list.querySelector('input:enabled:not(:checked)');
      list.querySelectorAll('input:enabled').forEach(input=>{input.checked=select;choose(input);});
      syncTemplateSubmit(form);
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if (form.querySelector('[type=submit]').disabled || state.trip?.id!==id || !canWrite()) return;
      void saveTemplate(form,{template:preset.value,scope:scope.value,startDate:dates.checked?startDate:null,
        names:new FormData(form).getAll('item')});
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

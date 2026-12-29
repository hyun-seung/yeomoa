(() => {
  'use strict';
  const { icon, esc, localToday, money, minor, direction } = globalThis.YeomoaPresentation;
  const { create: createLedgerView, categories, modes, historicalNotice, button } = globalThis.YeomoaExpenseView;
  const { parseAmount, calculate } = globalThis.YeomoaExpenseSplit;
  const exporter = globalThis.YeomoaExpenseExport;
  const book = document.querySelector('#book');
  const notice = document.querySelector('#notice');
  const dialog = document.querySelector('dialog');
  const form = dialog.querySelector('form');
  const trip = /^#trip\/([a-zA-Z0-9-]+)$/.exec(location.hash)?.[1];
  const base = '/api/trips/' + trip;
  let session, data, currency, view, draft, pending;
  globalThis.watchYeomoaStandalone(() => ({id:session?.user?.id, csrf:session?.csrf}));
  // Keep an acknowledged write visible until the ledger has been read successfully.
  let confirmedChange = '';
  let busy = false, tab = 'list';

  function focusIfLost(control) {
    if (document.activeElement === document.body || document.activeElement === dialog) control?.focus();
  }

  function render() {
    view = createLedgerView(data, session.user.id, currency);
    currency = view.currency;
    book.innerHTML = view.ledger(tab);
    for (const el of book.querySelectorAll('[data-act=currency],.tabs button')) el.setAttribute('aria-pressed',el.classList.contains('selected'));
  }

  async function request(url, init) {
    const response = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000),...init});
    if (!response.ok) {
      const body = await response.json().catch(()=>null);
      throw Object.assign(new Error(body?.error?.message || '요청을 처리하지 못했어요.'),
        {status:response.status,code:body?.error?.code});
    }
    return response.json();
  }
  function fail(error, restoreFocus = true) {
    dialog.close();
    book.replaceChildren();
    data = view = draft = pending = null;
    const msg = error.status === 401 ? '로그인하면 여행 경비를 볼 수 있어요.' :
      [403,404].includes(error.status) ? '여행에 접근할 수 없거나 권한이 바뀌었어요.' : '경비를 불러오지 못했어요.';
    notice.innerHTML = (confirmedChange ? `<strong>${esc(confirmedChange)}</strong> ` : '') +
      msg + (error.status===401?' <a href="/">로그인</a>':button('refresh','다시 불러오기','light'));
    if (restoreFocus) focusIfLost(notice.querySelector('button,a'));
  }
  async function load(message = '') {
    if (busy) return;
    const refreshing = document.activeElement?.dataset.act === 'refresh';
    const restoreFocus = refreshing || !!confirmedChange || !!message;
    busy = true;
    notice.textContent = confirmedChange || '경비를 불러오고 있어요.';
    try {
      if (!trip) throw {status:404};
      session = await request('/api/session');
      if (!session.user) throw {status:401};
      if (!session.features?.expenses) throw {status:404};
      document.querySelector('#back').href = '/#trip/' + trip + '/home';
      document.querySelector('#back').textContent = '← 여행 요약';
      data = await request(base+'/expenses');
      const entry = new URLSearchParams(location.search).get('open');
      if (entry) history.replaceState(null,'',location.pathname+location.hash);
      if (entry==='balance') tab='balance';
      render();
      notice.textContent = confirmedChange || message;
      confirmedChange = '';
      if (entry==='add' && view.writable) openForm('add');
      else if (refreshing) focusIfLost(book.querySelector('[data-act=refresh]'));
    } catch (error) { fail(error, restoreFocus); }
    finally { busy = false; }
  }

  function exportPreview() {
    const code = form.elements.scope.value;
    const included = item => !code || item.currency===code;
    const totals = exporter.codes(data).filter(c=>!code || c===code).map(c=>{
      const spent = data.summary.find(s=>s.currency===c)?.total || '0';
      const limit = data.budgets?.[c];
      return `<div class="row"><span>${c} 지출</span><b>${money(spent,c)}</b></div>
        ${limit?`<small class="export-limit">예산 ${money(limit,c)}</small>`:''}`;
    });
    form.querySelector('.export-preview').innerHTML = `<strong>${esc(data.trip.name)}</strong>
      <small>지출 ${data.expenses.filter(included).length}건 · 송금 ${data.settlements.filter(included).length}건</small>
      ${totals.join('')}`;
  }

  function openExport() {
    const codes = exporter.codes(data);
    draft = {act:'export'};
    pending = null;
    form.innerHTML = `<div class="row"><h2 id="heading">경비와 정산 내보내기</h2>${button('close','닫기','subtle')}</div>
      <label>내보낼 통화<select name="scope">
        ${codes.length>1?'<option value="">전체 통화</option>':''}
        ${codes.map(c=>`<option>${c}</option>`).join('')}
      </select></label>
      <div class="export-preview" role="status"></div>
      <fieldset><legend>파일 형식</legend><div class="modes export-modes">
        <label><input type="radio" name="format" value="csv" checked><span>CSV · 엑셀용</span></label>
        <label><input type="radio" name="format" value="json"><span>JSON · 보관용</span></label>
      </div></fieldset>
      <p class="hint">예산, 지출과 개인별 분담액, 기록한 송금과 정산 잔액을 담아요. 동행자 이름이 포함되니 공유할 때 주의해 주세요.</p>
      <div class="warning" role="alert"></div>
      <button type="submit" class="primary">${icon('download')}파일 다운로드</button>`;
    exportPreview();
    dialog.showModal();
  }

  async function downloadLedger(job,submit,warning) {
    const code = form.elements.scope.value, format = form.elements.format.value;
    const controls = form.querySelectorAll('select,input,button[type=submit]');
    const controller = job.controller = new AbortController();
    const active = () => dialog.open && draft===job && location.hash==='#trip/'+trip && !controller.signal.aborted;
    const read = path => request(path,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
    controls.forEach(el=>el.disabled=true);
    warning.textContent='최신 내역을 확인하고 있어요.';
    try {
      const latest = await read(base+'/expenses');
      if (!active()) return;
      const actor = await read('/api/session');
      if (!active()) return;
      if (!actor.user) throw {status:401};
      if (actor.user.id!==session.user.id || actor.csrf!==session.csrf) throw {status:403};
      if (!actor.features?.expenses || latest.trip.id!==trip || !latest.members.some(m=>m.id===actor.user.id)) throw {status:403};
      // A display name or membership may change without advancing the expense version.
      const roster = ledger => JSON.stringify(ledger.members.map(m=>[m.id,m.displayName,m.role]));
      if (latest.version!==data.version || latest.trip.name!==data.trip.name || roster(latest)!==roster(data)) {
        dialog.close();
        data = latest;
        render();
        notice.textContent='경비나 여행 정보가 바뀌었어요. 최신 내역을 확인한 뒤 다시 내보내 주세요.';
        book.querySelector('[data-act=export]')?.focus();
        return;
      }
      const snapshot = exporter.report(latest,code);
      const file = exporter.file(snapshot,format,{categories,modes,direction});
      const link = document.createElement('a');
      link.download = 'Yeomoa-여행경비-'+(code || '전체')+'-'+localToday()+'.'+format;
      link.href = URL.createObjectURL(file);
      try { link.click(); }
      finally { setTimeout(()=>URL.revokeObjectURL(link.href),30000); }
      dialog.close();
      notice.textContent='경비와 정산 파일 다운로드를 요청했어요.';
    } catch (error) {
      if (!active()) return;
      if ([401,403,404].includes(error.status)) return fail(error);
      warning.textContent='파일을 만들지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.';
      controls.forEach(el=>el.disabled=false);
      submit.focus();
    }
  }

  function preview() {
    const hint = form.querySelector('fieldset .hint');
    if (!hint) return;
    const code = form.elements.currency.value;
    const mode = form.elements.splitMode?.value || 'equal';
    const participants = [];
    const controls = new Map();
    for (const row of form.querySelectorAll('.person')) {
      const {checked,value:id} = row.querySelector('[name=participants]');
      const weight = row.querySelector('[data-weight]'), exact = row.querySelector('[data-exact]');
      weight.hidden = !checked || mode!=='weighted';
      weight.removeAttribute('aria-invalid');
      exact.hidden = !checked || mode!=='exact';
      const label = row.querySelector('b');
      label.textContent = '';
      if (!checked) continue;
      participants.push({id, weight: weight.value, exact: exact.value});
      controls.set(id, {weight, label});
    }
    const split = calculate({
      amount: form.elements.amount.value, code, digits: data.currencies[code], mode, participants,
    });
    for (const id of split.invalidWeights) controls.get(id).weight.setAttribute('aria-invalid', 'true');
    for (const [id, text] of split.labels) controls.get(id).label.textContent = text;
    hint.hidden = false;
    hint.textContent = split.message;
    hint.classList.toggle('danger', split.danger);
    return split;
  }

  function openForm(act,id) {
    const payment = act==='pay' ? view.summary.suggestions[Number(id)] : act==='undo' && data.settlements.find(t=>t.id===id);
    draft = {act,id,version:data.version,payment};
    pending = null;
    form.innerHTML = view.editor(act, id, payment);
    preview();
    if (!dialog.open) dialog.showModal();
    else form.querySelector('[data-act=close]').focus();
  }
  function payload() {
    const input = new FormData(form);
    const {act,id,version,payment} = draft;
    let body = {version};
    if (act==='budget'||act==='add-budget'||act==='clear-budget') {
      const code = input.get('currency') || currency;
      const deleting = act==='clear-budget';
      if (!deleting) {
        body.amount = input.get('amount').trim();
        if (!parseAmount(body.amount, data.currencies[code])) throw new Error('예산 금액과 통화별 소수 자릿수를 확인해 주세요.');
      }
      return {path:base+'/budgets/'+code,method:deleting?'DELETE':'PUT',body,code};
    }
    if (act==='pay') {
      body = {...body,currency,amount:input.get('amount').trim(),
        senderId:input.get('senderId') || payment.senderId,
        recipientId:input.get('recipientId') || payment.recipientId};
      const digits = data.currencies[currency];
      const sent = parseAmount(body.amount, digits, true);
      const net = id => view.summary.balances.find(row => row.userId === id)?.net || '0';
      if (!sent || sent > -minor(net(body.senderId), digits) || sent > minor(net(body.recipientId), digits)) {
        throw new Error('보낼 금액과 받을 금액의 잔액, 통화별 소수 자릿수를 확인해 주세요.');
      }
    } else if (act==='add'||act==='edit') {
      const {mode,values,error} = preview();
      if (error) throw new Error(error);
      if (data.budgets) body.splitMode = mode;
      if (mode!=='equal') body.splitValues = values;
      body = {...body,title:input.get('title'),spentOn:input.get('spentOn'),category:input.get('category'),
        payerId:input.get('payerId'),participantIds:input.getAll('participants'),amount:input.get('amount').trim(),currency:input.get('currency')};
    }
    const method = act==='edit'?'PUT':act==='add'||act==='pay'?'POST':'DELETE';
    const path = base + (payment?'/settlements':'/expenses') + (method==='POST'?'':'/'+id);
    return {path,method,body};
  }

  async function save(event) {
    event.preventDefault();
    if (busy || !draft) return;
    const warning = form.querySelector('.warning');
    const submit = form.querySelector('[type=submit]');
    if (submit.disabled) return;
    if (draft.act==='export') return downloadLedger(draft,submit,warning);
    warning.textContent = '';
    try { pending ||= {...payload(), key:crypto.randomUUID()}; }
    catch (error) {
      const hint = form.querySelector('fieldset .hint');
      if (hint?.textContent===error.message) hint.hidden = true;
      warning.textContent=error.message;
      form.querySelector('[aria-invalid=true]:not([hidden])')?.focus();
      return;
    }
    busy = true;
    const controls = [...form.querySelectorAll('input,select,button')];
    controls.forEach(el=>el.disabled=true);
    let result;
    try {
      const {path,method,body,key} = pending;
      await request(path,{method,body:JSON.stringify(body),
        headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf,'Idempotency-Key':key}});
      currency = pending.code || body.currency || currency;
      result = {add:'지출을 추가했어요.',edit:'지출을 수정했어요.',delete:'지출을 삭제했어요.',
        budget:'예산을 저장했어요.','add-budget':'예산을 저장했어요.','clear-budget':'예산을 삭제했어요.',
        pay:'송금 내역을 기록했어요.',undo:'송금 기록을 취소했어요.'}[draft.act];
    } catch (error) {
      if ([401,403].includes(error.status)) { fail(error); return; }
      if (error.status===409 || error.status===404) {
        pending = null;
        if (draft.act==='edit' && error.code==='HISTORICAL_EXPENSE') {
          warning.textContent = historicalNotice;
          await compare();
          return;
        }
        warning.innerHTML = '다른 변경이 먼저 저장됐어요. 입력 내용은 유지됩니다. 최신 내역을 확인해 주세요.' +
          button('compare','최신 내역 확인','light');
        form.querySelector('[data-act=close]').disabled=false;
        focusIfLost(warning.querySelector('[data-act=compare]'));
      } else if (!error.status || error.status>=500 || error.status===408) {
        warning.textContent='저장 여부를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.';
        submit.disabled = false;
        submit.textContent = '저장 재시도';
        form.querySelector('[data-act=close]').disabled=false;
        focusIfLost(submit);
      } else {
        pending = null;
        controls.forEach(el=>el.disabled=false);
        warning.textContent=error.message;
        focusIfLost(form.querySelector('input:not([hidden])'));
      }
    } finally { busy=false; }
    if (result) {
      pending = null;
      confirmedChange = result;
      dialog.close();
      await load();
    }
  }
  async function compare() {
    busy = true;
    form.querySelector('[data-act=close]').disabled = true;
    const warning = form.querySelector('.warning');
    try {
      const latest = await request(base+'/expenses');
      if (latest.trip.role==='viewer') throw {status:403};
      const entry = latest.expenses.find(e=>e.id===draft.id);
      data = latest;
      render();
      if (draft.act==='edit' && entry && view.hasDepartedMember(entry)) {
        warning.textContent = historicalNotice + ' 기존 내역은 그대로 유지돼요.';
        form.querySelector('[type=submit]').hidden = true;
        const close = form.querySelector('[data-act=close]');
        close.className = 'light';
        warning.after(close);
        close.scrollIntoView({block:'nearest'});
        return;
      }
      const budget = draft.act==='budget' || draft.act==='add-budget';
      if (budget || draft.act==='add'||(draft.act==='edit'&&entry)) {
        const code = form.elements.currency.value;
        warning.innerHTML = view.comparison(budget, code, entry);
        draft.version = latest.version;
        form.querySelectorAll('input,select,button').forEach(el=>el.disabled=false);
        if (budget) {
          // Only the compared currency is confirmed for this version.
          form.elements.currency.replaceChildren(new Option(code,code));
          form.querySelector('[data-act=clear-budget]')?.remove();
        }
        form.querySelector('[type=submit]').textContent = '확인 후 다시 저장';
      } else {
        warning.textContent = '최신 내역을 불러왔어요. 닫고 변경된 금액과 대상을 다시 선택해 주세요.';
      }
    } catch (error) {
      if ([401,403,404].includes(error.status)) fail(error);
      else warning.innerHTML='새로고침에 실패했어요.'+button('compare','다시 시도','light');
    } finally {
      busy=false;
      const close = form.querySelector('[data-act=close]');
      if (close) close.disabled=false;
      if (dialog.open) {
        focusIfLost(warning.querySelector('[data-act=compare]') ||
          form.querySelector('input:enabled:not([hidden])') || close);
      }
    }
  }

  form.addEventListener('submit',save);
  form.addEventListener('input',()=>{
    if (!pending) form.querySelector('.warning').textContent = '';
    preview();
  });
  form.addEventListener('change',event=>{
    if (event.target.name==='scope') exportPreview();
    if (['senderId','recipientId'].includes(event.target.name)) {
      form.elements.amount.value = '';
      form.elements.amount.focus();
    }
  });
  dialog.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  dialog.addEventListener('close',()=>{
    if (dialog.open) return;
    draft?.controller?.abort();
    const uncertain = !!pending;
    draft = pending = null;
    form.replaceChildren();
    if (uncertain) load('저장 여부를 내역에서 확인해 주세요.');
  });
  document.addEventListener('click',event=>{
    const target=event.target.closest('[data-act]');
    if (!target || busy) return;
    const {act,id}=target.dataset;
    if (act==='export') return openExport();
    if (act==='refresh') return load();
    if (act==='close') return dialog.close();
    if (act==='compare') return compare();
    if (act==='currency' || act==='list' || act==='balance') {
      if (act==='currency') currency=id;
      else tab=act;
      render();
      book.querySelector('.'+(act==='currency'?'codes':'tabs')+' .selected').focus({preventScroll:true});
    } else if (view.writable) openForm(act,id);
  });
  window.addEventListener('hashchange',()=>location.reload());
  window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });
  load();
})();

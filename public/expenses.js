(() => {
  'use strict';
  const { icon, esc, localToday, prettyDate, money, direction, budgetUsage, memberNames } = YeomoaPresentation;
  const exporter = globalThis.YeomoaExpenseExport;
  const book = document.querySelector('#book');
  const notice = document.querySelector('#notice');
  const dialog = document.querySelector('dialog');
  const form = dialog.querySelector('form');
  const trip = /^#trip\/([a-zA-Z0-9-]+)$/.exec(location.hash)?.[1];
  const base = '/api/trips/' + trip;
  const categories = { food:'식비', stay:'숙박', transport:'교통', activity:'관광', shopping:'쇼핑', other:'기타' };
  const icons = { food:'food', stay:'stay', transport:'train', activity:'sight', shopping:'shopping', other:'bag' };
  let session, data, currency, summary, draft, pending;
  globalThis.watchYeomoaStandalone(() => ({id:session?.user?.id, csrf:session?.csrf}));
  // Keep an acknowledged write visible until the ledger has been read successfully.
  let confirmedChange = '';
  let busy = false, tab = 'list';
  let names;
  const who = id => esc(names.get(id) || '탈퇴한 동행 · ' + id.slice(0,6));
  const writable = () => data.trip.role !== 'viewer';
  const button = (act, text, cls = '', id = '') =>
    `<button type="button" data-act="${act}" data-id="${esc(id)}" class="${cls}">${text}</button>`;
  const amount = (value, code = currency) => money(value,code);
  const modes = {equal:'균등 분담',weighted:'비율 분담',exact:'금액 직접 입력'};
  const minor = (value, code) => YeomoaPresentation.minor(value,data.currencies[code]);
  function displayMinor(value,code) {
    const digits = data.currencies[code];
    const s = String(value).padStart(digits+1,'0');
    return amount(digits ? s.slice(0,-digits)+'.'+s.slice(-digits) : s,code);
  }
  function parseAmount(value,code,transfer = false) {
    if (!(data.currencies[code] ? /^\d{1,15}(\.\d{1,2})?$/ : /^\d{1,15}$/).test(value)) return 0n;
    const n = minor(value,code);
    return n <= (transfer ? 999999999999999n : 99999999999999n) ? n : 0n;
  }
  function unbudgeted() {
    return Object.keys(data.currencies).filter(code=>!data.budgets[code]);
  }
  function budgetPanel() {
    if (!data.budgets) return '';
    const limit = data.budgets[currency];
    if (!limit) return writable() ? `<section class="budget row">
      <div class="grow"><b>여행 예산</b><small>예산을 정하면 남은 금액을 볼 수 있어요.</small></div>
      ${button('budget','예산 설정','light')}</section>` : '';
    const target = minor(limit,currency);
    const spent = minor(summary?.total || '0',currency);
    const {left, tenths, percent} = budgetUsage(spent,target);
    const status = left===0n ? '예산 전액 사용' : left>0n ? `남은 예산 ${displayMinor(left,currency)}` :
      `${displayMinor(-left,currency)} 초과`;
    return `<section class="budget ${left<0n?'over':''}" aria-label="여행 예산">
      <div class="row"><b>여행 예산 · ${amount(limit)}</b>
        ${writable()?button('budget','예산 수정','subtle'):''}</div>
      <progress max="1000" value="${tenths>1000n?1000n:tenths}" aria-label="예산 사용률" aria-valuetext="${percent}"></progress>
      <div class="row"><strong>${status}</strong><small>${percent}</small></div>
      ${writable() && unbudgeted().length ? button('add-budget','+ 다른 통화 예산','subtle') : ''}</section>`;
  }
  function shareName(e,id) {
    return who(id) + (e.weights ? ` · 비율 ${esc(e.weights[id])}` : '');
  }
  const absolute = value => amount(value.replace(/^-/,''));
  const historicalNotice = '탈퇴한 동행이 포함된 지출은 수정할 수 없어요.';
  function hasDepartedMember(expense) {
    return !names.has(expense.payerId) || Object.keys(expense.shares).some(id=>!names.has(id));
  }

  function spending(items) {
    if (!items.length) return '<div class="empty">함께 쓴 돈을 기록해 보세요.<br>결제자와 나눌 사람을 고르면 정산액을 계산해 드려요.</div>';
    let last;
    return items.map(e => {
      const day = last !== e.spentOn ? `<h3>${prettyDate(e.spentOn,true)}</h3>` : '';
      last = e.spentOn;
      const shares = Object.entries(e.shares);
      return `${day}<details><summary class="row">
        <span class="tile ${e.category}">${icon(icons[e.category])}</span>
        <span class="grow"><b>${esc(e.title)}</b><small>${categories[e.category]} · ${who(e.payerId)} 결제 · ${shares.length}명</small></span>
        <b class="sum">${amount(e.amount)}</b>${icon('down')}</summary>
        <div class="detail"><small>${modes[e.splitMode || "equal"]}</small>${shares.map(([id,n]) => `<div class="row"><span>${shareName(e,id)}</span><b>${amount(n)}</b></div>`).join('')}
        ${writable() ? `<div class="actions">${button('delete','삭제','danger',e.id)}${hasDepartedMember(e)?`<small>${historicalNotice}</small>`:button('edit',icon('edit')+'수정','light',e.id)}</div>` : ''}</div>
      </details>`;
    }).join('');
  }
  const transferLabel = t => `${who(t.senderId)} <span aria-label="보냄">→</span> ${who(t.recipientId)}`;
  function settlement() {
    if (!summary) return '<div class="empty">지출을 추가하면 동행자별로<br>보낼 돈과 받을 돈을 볼 수 있어요.</div>';
    const {suggestions, balances} = summary;
    const history = data.settlements.filter(t => t.currency === currency);
    return `${suggestions.length ? suggestions.map((t,i) => `<div class="row transfer">
      <div class="grow">${transferLabel(t)}<strong>${amount(t.amount)}</strong></div>
      ${writable() ? button('pay','송금 기록','light',i) : ''}</div>`).join('') : `<p class="done">${icon('check')} ${currency} 정산이 끝났어요.</p>`}
      <p class="hint">실제로 주고받은 돈만 기록해 주세요. 앱에서 송금되지는 않아요.</p>
      <h3>동행자별 정산</h3>
      ${balances.map(b => `<details><summary class="row">
        <b class="grow">${who(b.userId)}</b><span class="sum">${direction(b)} ${direction(b)==='정산 완료'?'':absolute(b.net)}</span>${icon('down')}</summary>
        <div class="detail">${[['결제',b.paid],['내 몫',b.share],['보낸 돈',b.sent],['받은 돈',b.received]].map(([k,v]) =>
          `<div class="row"><span>${k}</span><b>${amount(v)}</b></div>`).join('')}</div></details>`).join('')}
      ${history.length ? '<h3>송금 내역</h3>' : ''}
      ${history.map(t=>`<div class="row transfer"><div class="grow">${transferLabel(t)}<strong>${amount(t.amount)}</strong>
        <small>${new Date(t.createdAt).toLocaleDateString('ko-KR')} · ${who(t.recordedBy)} 기록</small></div>
        ${writable()?button('undo','기록 취소','danger',t.id):''}</div>`).join('')}`;
  }

  function render() {
    names = memberNames(data.members,session.user.id);
    const codes = exporter.codes(data);
    if (!codes.includes(currency)) currency = codes[0] || 'KRW';
    summary = data.summary.find(s=>s.currency===currency);
    const mine = summary?.balances.find(b => b.userId === session.user.id);
    const items = data.expenses.filter(e => e.currency === currency);
    book.innerHTML = `<div class="row title">
      <div class="grow"><p>${esc(data.trip.name)}</p><h1>여행 경비</h1></div>
      ${button('refresh','새로고침','subtle')}
      ${writable()?button('add',icon('plus')+'지출 추가','primary'):'<span class="badge">열람 전용</span>'}
    </div>
    ${codes.length?`<div class="row codes">
      ${codes.length>1?codes.map(c=>button('currency',c,c===currency?'selected':'',c)).join('')+'<small>통화별로 정산해요</small>':''}
      ${button('export',icon('download')+'내보내기','subtle')}</div>`:''}
    <section class="ticket">
      <div><small>총 지출 · ${items.length}건</small><strong>${amount(summary?.total || '0')}</strong></div>
      <div class="stub"><div><small>내 부담액</small><b>${amount(mine?.share || '0')}</b></div>
      <div><small>${mine ? direction(mine) : '내 정산 잔액'}</small><b>${absolute(mine?.net || '0')}</b></div></div>
    </section>
    ${budgetPanel()}
    <div class="tabs">${button('list','지출 내역',tab==='list'?'selected':'')}${button('balance',writable()?'정산하기':'정산 내역',tab==='balance'?'selected':'')}</div>
    <div class="columns">
      <section class="panel ${tab==='list'?'':'fold'}"><h2>지출 내역</h2>${spending(items)}</section>
      <section class="panel ${tab==='balance'?'':'fold'}"><h2>동행자 정산</h2>${settlement()}</section>
    </div>`;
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
  function fail(error) {
    dialog.close();
    book.replaceChildren();
    data = draft = pending = null;
    const msg = error.status === 401 ? '로그인하면 여행 경비를 볼 수 있어요.' :
      [403,404].includes(error.status) ? '여행에 접근할 수 없거나 권한이 바뀌었어요.' : '경비를 불러오지 못했어요.';
    notice.innerHTML = (confirmedChange ? `<strong>${esc(confirmedChange)}</strong> ` : '') +
      msg + (error.status===401?' <a href="/">로그인</a>':button('refresh','다시 불러오기','light'));
  }
  async function load(message = '') {
    if (busy) return;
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
      if (entry==='add' && writable()) openForm('add');
    } catch (error) { fail(error); }
    finally { busy = false; }
  }

  function exportPreview() {
    const code = form.elements.scope.value;
    const included = item => !code || item.currency===code;
    const totals = exporter.codes(data).filter(c=>!code || c===code).map(c=>{
      const spent = data.summary.find(s=>s.currency===c)?.total || '0';
      const limit = data.budgets?.[c];
      return `<div class="row"><span>${c} 지출</span><b>${amount(spent,c)}</b></div>
        ${limit?`<small class="export-limit">예산 ${amount(limit,c)}</small>`:''}`;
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

  function fields(e) {
    const options = (pairs, selected) => pairs.map(([id,text])=>
      `<option value="${esc(id)}" ${selected===id?'selected':''}>${esc(text)}</option>`).join('');
    return `<label>지출 이름<input name="title" required maxlength="80" placeholder="예) 첫날 저녁 식사" value="${esc(e?.title)}" autofocus></label>
      <div class="pair money"><label>결제 금액<input name="amount" inputmode="decimal" placeholder="0" value="${esc(e?.amount)}" required></label>
        <label>통화<select name="currency">${options(Object.keys(data.currencies).map(c=>[c,c]),e?.currency||currency)}</select></label></div>
      <div class="pair"><label>지출 날짜<input type="date" name="spentOn" required value="${e?.spentOn||localToday()}"></label>
        <label>분류<select name="category">${options(Object.entries(categories),e?.category||'food')}</select></label></div>
      <label>결제자<select name="payerId">${options([...names],e?.payerId||session.user.id)}</select></label>
      <fieldset><legend>비용을 나눌 사람</legend>
      ${data.budgets ? `<div class="modes">${Object.entries(modes).map(([mode,label])=>
        `<label><input type="radio" name="splitMode" value="${mode}" ${(e?.splitMode||'equal')===mode?'checked':''}><span>${label}</span></label>`).join('')}</div>`:''}
      ${[...names].map(([id,name])=>`<div class="person"><label><input type="checkbox" name="participants" value="${esc(id)}"
        ${!e || Object.hasOwn(e.shares,id)?'checked':''}>${esc(name)}</label>
        <input hidden data-weight aria-label="${esc(name)} 비율" inputmode="numeric" value="${esc(e?.weights?.[id]||'1')}">
        <input hidden data-exact aria-label="${esc(name)} 분담액" inputmode="decimal" placeholder="0" value="${esc(e?.shares[id])}">
        <b></b></div>`).join('')}
      <p class="hint" role="status"></p></fieldset>`;
  }
  // Match the server's largest-remainder allocation, breaking ties by participant ID.
  function proportional(total,weights) {
    const sum = [...weights.values()].reduce((a,b)=>a+b,0n);
    const parts = new Map(), remainders = new Map();
    let left = total;
    for (const [id,weight] of weights) {
      const product = total*weight;
      parts.set(id,product/sum);
      remainders.set(id,product%sum);
      left -= product/sum;
    }
    const order = [...weights.keys()].sort().sort((a,b)=>Number(remainders.get(b)-remainders.get(a)));
    for (const id of order.slice(0,Number(left))) parts.set(id,parts.get(id)+1n);
    return parts;
  }

  function preview() {
    const hint = form.querySelector('fieldset .hint');
    if (!hint) return;
    const code = form.elements.currency.value;
    const total = parseAmount(form.elements.amount.value.trim(),code);
    const mode = form.elements.splitMode?.value || 'equal';
    const values = {}, weights = new Map(), labels = new Map();
    let assigned = 0n, error = '';
    for (const row of form.querySelectorAll('.person')) {
      const {checked,value:id} = row.querySelector('[name=participants]');
      const weight = row.querySelector('[data-weight]'), exact = row.querySelector('[data-exact]');
      weight.hidden = !checked || mode!=='weighted';
      weight.removeAttribute('aria-invalid');
      exact.hidden = !checked || mode!=='exact';
      const label = row.querySelector('b');
      label.textContent = '';
      if (!checked) continue;
      labels.set(id,label);
      if (mode==='exact') {
        values[id] = exact.value.trim();
        const n = parseAmount(values[id],code);
        assigned += n;
        if (!n) error = '선택한 사람마다 0보다 큰 금액을 입력해 주세요.';
      } else if (mode==='weighted') {
        values[id] = weight.value.trim();
        if (!/^[1-9]\d{0,3}$/.test(values[id])) {
          weight.setAttribute('aria-invalid','true');
          error = '비율은 1부터 9,999까지 정수로 입력해 주세요.';
        } else weights.set(id,BigInt(values[id]));
      } else weights.set(id,1n);
    }
    if (!labels.size) error = '비용을 나눌 사람을 선택해 주세요.';
    else if (!total) error = data.currencies[code] ? '결제 금액을 소수점 두 자리까지 입력해 주세요.' :
      `${code} 결제 금액은 0보다 큰 정수로 입력해 주세요.`;
    else if (mode==='exact' && assigned!==total)
      error = assigned<total ? `${displayMinor(total-assigned,code)} 더 배분해 주세요.` :
        `결제 금액보다 ${displayMinor(assigned-total,code)} 많아요.`;
    if (!error && mode!=='exact') {
      for (const [id,n] of proportional(total,weights)) labels.get(id).textContent = displayMinor(n,code);
    }
    const help = {equal:'선택한 사람끼리 균등하게 나눠요.',weighted:'예를 들어 2와 1을 입력하면 2:1로 나눠요.',
      exact:`합계 ${displayMinor(assigned,code)} · 결제 금액과 일치해요.`};
    hint.hidden = false;
    hint.textContent = error || help[mode];
    hint.classList.toggle('danger',!!error && !!total);
    return {mode,values,error};
  }
  function party(label, field, candidates, selected) {
    return `<label>${label}<select name="${field}">${candidates.map(b =>
      `<option value="${esc(b.userId)}" ${selected===b.userId?'selected':''}>${who(b.userId)} · ${absolute(b.net)}</option>`).join('')}</select></label>`;
  }
  function openForm(act,id) {
    const expense = data.expenses.find(e=>e.id===id);
    const payment = act==='pay' ? summary.suggestions[Number(id)] : act==='undo' && data.settlements.find(t=>t.id===id);
    const budget = act==='budget'||act==='add-budget';
    const existing = act==='budget' && data.budgets[currency];
    const title = budget ? (existing?'예산 수정':'예산 설정') :
      {add:'지출 추가',edit:'지출 수정',delete:'지출 삭제',pay:'송금 기록',undo:'송금 기록 취소','clear-budget':'예산 삭제'}[act];
    const remove = act==='delete'||act==='undo'||act==='clear-budget';
    draft = {act,id,version:data.version,payment};
    pending = null;
    let content;
    if (act==='clear-budget') {
      content = `<p>${amount(data.budgets[currency])} 예산을 삭제할까요?</p><p class="hint">지출과 정산 내역은 그대로 남아요.</p>`;
    } else if (budget) {
      const codes = existing ? [currency] : unbudgeted();
      content = `<div class="pair money"><label>여행 예산<input name="amount" inputmode="decimal" placeholder="0"
        value="${existing || ''}" required autofocus></label>
        <label>통화<select name="currency">${codes.map(c=>`<option ${currency===c?'selected':''}>${c}</option>`).join('')}</select></label></div>
        <p class="hint">동행자와 공유하는 통화별 예산이에요. 지출만 합산하고 정산 송금은 제외해요.</p>
        ${existing?button('clear-budget','예산 삭제','danger'):''}`;
    } else if (remove) {
      content = `<p>${payment?transferLabel(payment):esc(expense.title)} · ${amount(payment?.amount||expense.amount)}</p>
        <p class="hint">${payment?'송금 기록을 취소하면 남은 정산액을 다시 계산해요.':'이 지출을 삭제해도 기존 송금 기록은 남아요. 정산액은 다시 계산해요.'}</p>`;
    } else if (payment) {
      const senders = summary.balances.filter(b=>b.net.startsWith('-'));
      const recipients = summary.balances.filter(b=>!b.net.startsWith('-') && !/^0(\.00)?$/.test(b.net));
      const parties = senders.length>1 || recipients.length>1
        ? party('보낸 사람과 남은 금액','senderId',senders,payment.senderId)
          + party('받은 사람과 남은 금액','recipientId',recipients,payment.recipientId)
        : `<p>${transferLabel(payment)}</p>`;
      content = `${parties}
        <label>보낸 금액 (${currency})<input name="amount" inputmode="decimal" value="${payment.amount}" required autofocus></label>
        <p class="hint">일부만 보냈다면 보낸 만큼 입력해 주세요. 실제 송금은 별도로 해야 해요.</p>`;
    } else content = fields(expense);
    form.innerHTML = `<div class="row"><h2 id="heading">${title}</h2>${button('close','닫기','subtle')}</div>
      ${content}<div class="warning" role="alert"></div>
      <button type="submit" class="${remove?'red':'primary'}">${remove?title:budget?'예산 저장':payment?'송금 내역 저장':'지출 저장'}</button>`;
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
        if (!parseAmount(body.amount, code)) throw new Error('예산 금액과 통화별 소수 자릿수를 확인해 주세요.');
      }
      return {path:base+'/budgets/'+code,method:deleting?'DELETE':'PUT',body,code};
    }
    if (act==='pay') {
      body = {...body,currency,amount:input.get('amount').trim(),
        senderId:input.get('senderId') || payment.senderId,
        recipientId:input.get('recipientId') || payment.recipientId};
      const sent = parseAmount(body.amount, currency, true);
      const net = id => summary.balances.find(row => row.userId === id)?.net || '0';
      if (!sent || sent > -minor(net(body.senderId), currency) || sent > minor(net(body.recipientId), currency)) {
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
      } else if (!error.status || error.status>=500 || error.status===408) {
        warning.textContent='저장 여부를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.';
        submit.disabled = false;
        submit.textContent = '저장 재시도';
        form.querySelector('[data-act=close]').disabled=false;
      } else {
        pending = null;
        controls.forEach(el=>el.disabled=false);
        warning.textContent=error.message;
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
      if (draft.act==='edit' && entry && hasDepartedMember(entry)) {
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
        const current = budget ? `${code} 예산 · ${latest.budgets[code] ? amount(latest.budgets[code],code) : '없음'}
          <br>총 지출 · ${amount(latest.summary.find(s=>s.currency===code)?.total || '0',code)}` :
          entry ? `${esc(entry.title)} · ${entry.spentOn} · ${categories[entry.category]} · ${amount(entry.amount,entry.currency)}
          <br>결제자 ${who(entry.payerId)} · ${modes[entry.splitMode||'equal']} · 참여자 ${Object.entries(entry.shares)
            .map(([id,n])=>shareName(entry,id)+' '+amount(n,entry.currency)).join(', ')}`
          : `최근 지출 · ${latest.expenses.slice(0,3).map(e=>esc(e.title)+' '+amount(e.amount,e.currency)).join(', ')||'없음'}`;
        warning.innerHTML = `최신 내역<br>${current}<br>입력한 내용으로 저장하려면 확인 후 다시 저장해 주세요.`;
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
    } else if (writable()) openForm(act,id);
  });
  window.addEventListener('hashchange',()=>location.reload());
  window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });
  load();
})();

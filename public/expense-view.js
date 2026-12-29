// Build the ledger and its dialogs from the same server snapshot. No requests or form state.
globalThis.YeomoaExpenseView = (() => {
  'use strict';
  const { icon, esc, localToday, prettyDate, money, direction, budgetUsage, memberNames } = YeomoaPresentation;
  const categories = { food:'식비', stay:'숙박', transport:'교통', activity:'관광', shopping:'쇼핑', other:'기타' };
  const icons = { food:'food', stay:'stay', transport:'train', activity:'sight', shopping:'shopping', other:'bag' };
  const button = (act, text, cls = '', id = '') =>
    `<button type="button" data-act="${act}" data-id="${esc(id)}" class="${cls}">${text}</button>`;
  const modes = {equal:'균등 분담',weighted:'비율 분담',exact:'금액 직접 입력'};
  const historicalNotice = '탈퇴한 동행이 포함된 지출은 수정할 수 없어요.';

  function create(data, userId, preferredCurrency) {
    const names = memberNames(data.members, userId);
    const codes = globalThis.YeomoaExpenseExport.codes(data);
    const currency = codes.includes(preferredCurrency) ? preferredCurrency : codes[0] || 'KRW';
    const summary = data.summary.find(s => s.currency === currency);
    const writable = data.trip.role !== 'viewer';
    const displayMinor = (value, code) => globalThis.YeomoaExpenseSplit.displayMinor(value, code, data.currencies[code]);
    const who = id => esc(names.get(id) || '탈퇴한 동행 · ' + id.slice(0,6));
    const amount = (value, code = currency) => money(value,code);
    const minor = (value, code) => YeomoaPresentation.minor(value,data.currencies[code]);

    function unbudgeted() {
      return Object.keys(data.currencies).filter(code=>!data.budgets[code]);
    }
    function budgetPanel() {
      if (!data.budgets) return '';
      const limit = data.budgets[currency];
      if (!limit) return writable ? `<section class="budget row">
        <div class="grow"><b>여행 예산</b><small>예산을 정하면 남은 금액을 볼 수 있어요.</small></div>
        ${button('budget','예산 설정','light')}</section>` : '';
      const target = minor(limit,currency);
      const spent = minor(summary?.total || '0',currency);
      const {left, tenths, percent} = budgetUsage(spent,target);
      const status = left===0n ? '예산 전액 사용' : left>0n ? `남은 예산 ${displayMinor(left,currency)}` :
        `${displayMinor(-left,currency)} 초과`;
      return `<section class="budget ${left<0n?'over':''}" aria-label="여행 예산">
        <div class="row"><b>여행 예산 · ${amount(limit)}</b>
          ${writable?button('budget','예산 수정','subtle'):''}</div>
        <progress max="1000" value="${tenths>1000n?1000n:tenths}" aria-label="예산 사용률" aria-valuetext="${percent}"></progress>
        <div class="row"><strong>${status}</strong><small>${percent}</small></div>
        ${writable && unbudgeted().length ? button('add-budget','+ 다른 통화 예산','subtle') : ''}</section>`;
    }
    function shareName(e,id) {
      return who(id) + (e.weights ? ` · 비율 ${esc(e.weights[id])}` : '');
    }
    const absolute = value => amount(value.replace(/^-/,''));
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
          ${writable ? `<div class="actions">${button('delete','삭제','danger',e.id)}${hasDepartedMember(e)?`<small>${historicalNotice}</small>`:button('edit',icon('edit')+'수정','light',e.id)}</div>` : ''}</div>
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
        ${writable ? button('pay','송금 기록','light',i) : ''}</div>`).join('') : `<p class="done">${icon('check')} ${currency} 정산이 끝났어요.</p>`}
        <p class="hint">실제로 주고받은 돈만 기록해 주세요. 앱에서 송금되지는 않아요.</p>
        <h3>동행자별 정산</h3>
        ${balances.map(b => `<details><summary class="row">
          <b class="grow">${who(b.userId)}</b><span class="sum">${direction(b)} ${direction(b)==='정산 완료'?'':absolute(b.net)}</span>${icon('down')}</summary>
          <div class="detail">${[['결제',b.paid],['내 몫',b.share],['보낸 돈',b.sent],['받은 돈',b.received]].map(([k,v]) =>
            `<div class="row"><span>${k}</span><b>${amount(v)}</b></div>`).join('')}</div></details>`).join('')}
        ${history.length ? '<h3>송금 내역</h3>' : ''}
        ${history.map(t=>`<div class="row transfer"><div class="grow">${transferLabel(t)}<strong>${amount(t.amount)}</strong>
          <small>${new Date(t.createdAt).toLocaleDateString('ko-KR')} · ${who(t.recordedBy)} 기록</small></div>
          ${writable?button('undo','기록 취소','danger',t.id):''}</div>`).join('')}`;
    }

    function ledger(tab) {
      const mine = summary?.balances.find(b => b.userId === userId);
      const items = data.expenses.filter(e => e.currency === currency);
      return `<div class="row title">
        <div class="grow"><p>${esc(data.trip.name)}</p><h1>여행 경비</h1></div>
        ${button('refresh','새로고침','subtle')}
        ${writable?button('add',icon('plus')+'지출 추가','primary'):'<span class="badge">열람 전용</span>'}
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
      <div class="tabs">${button('list','지출 내역',tab==='list'?'selected':'')}${button('balance',writable?'정산하기':'정산 내역',tab==='balance'?'selected':'')}</div>
      <div class="columns">
        <section class="panel ${tab==='list'?'':'fold'}"><h2>지출 내역</h2>${spending(items)}</section>
        <section class="panel ${tab==='balance'?'':'fold'}"><h2>동행자 정산</h2>${settlement()}</section>
      </div>`;
    }

    function fields(e) {
      const options = (pairs, selected) => pairs.map(([id,text])=>
        `<option value="${esc(id)}" ${selected===id?'selected':''}>${esc(text)}</option>`).join('');
      return `<label>지출 이름<input name="title" required maxlength="80" placeholder="예) 첫날 저녁 식사" value="${esc(e?.title)}" autofocus></label>
        <div class="pair money"><label>결제 금액<input name="amount" inputmode="decimal" placeholder="0" value="${esc(e?.amount)}" required></label>
          <label>통화<select name="currency">${options(Object.keys(data.currencies).map(c=>[c,c]),e?.currency||currency)}</select></label></div>
        <div class="pair"><label>지출 날짜<input type="date" name="spentOn" required value="${e?.spentOn||localToday()}"></label>
          <label>분류<select name="category">${options(Object.entries(categories),e?.category||'food')}</select></label></div>
        <label>결제자<select name="payerId">${options([...names],e?.payerId||userId)}</select></label>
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

    function party(label, field, candidates, selected) {
      return `<label>${label}<select name="${field}">${candidates.map(b =>
        `<option value="${esc(b.userId)}" ${selected===b.userId?'selected':''}>${who(b.userId)} · ${absolute(b.net)}</option>`).join('')}</select></label>`;
    }
    function editor(act, id, payment) {
      const expense = data.expenses.find(e=>e.id===id);
      const budget = act==='budget'||act==='add-budget';
      const existing = act==='budget' && data.budgets[currency];
      const title = budget ? (existing?'예산 수정':'예산 설정') :
        {add:'지출 추가',edit:'지출 수정',delete:'지출 삭제',pay:'송금 기록',undo:'송금 기록 취소','clear-budget':'예산 삭제'}[act];
      const remove = act==='delete'||act==='undo'||act==='clear-budget';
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
      return `<div class="row"><h2 id="heading">${title}</h2>${button('close','닫기','subtle')}</div>
        ${content}<div class="warning" role="alert"></div>
        <button type="submit" class="${remove?'red':'primary'}">${remove?title:budget?'예산 저장':payment?'송금 내역 저장':'지출 저장'}</button>`;
    }

    function comparison(budget, code, entry) {
      const current = budget ? `${code} 예산 · ${data.budgets[code] ? amount(data.budgets[code],code) : '없음'}
        <br>총 지출 · ${amount(data.summary.find(s=>s.currency===code)?.total || '0',code)}` :
        entry ? `${esc(entry.title)} · ${entry.spentOn} · ${categories[entry.category]} · ${amount(entry.amount,entry.currency)}
        <br>결제자 ${who(entry.payerId)} · ${modes[entry.splitMode||'equal']} · 참여자 ${Object.entries(entry.shares)
          .map(([id,n])=>shareName(entry,id)+' '+amount(n,entry.currency)).join(', ')}`
        : `최근 지출 · ${data.expenses.slice(0,3).map(e=>esc(e.title)+' '+amount(e.amount,e.currency)).join(', ')||'없음'}`;
      return `최신 내역<br>${current}<br>입력한 내용으로 저장하려면 확인 후 다시 저장해 주세요.`;
    }

    return Object.freeze({currency, summary, writable, ledger, editor, comparison, hasDepartedMember});
  }

  return Object.freeze({create, categories, modes, historicalNotice, button});
})();

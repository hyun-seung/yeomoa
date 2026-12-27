// Only display fields leave the page. Never serialize a raw API response.
globalThis.YeomoaExpenseExport = (() => {
  'use strict';

  function codes(data) {
    return [...new Set([...data.summary.map(s=>s.currency), ...Object.keys(data.budgets || {})])].sort();
  }

  // Reuse one label per person across every row and currency in a file.
  function uniqueLabels(nameFor, key = String) {
    const assigned = new Map();
    const used = new Set();
    return id => {
      if (assigned.has(id)) return assigned.get(id);
      const name = nameFor(id);
      let label = name, n = 1;
      while (used.has(key(label))) label = name+' ('+(++n)+')';
      used.add(key(label));
      assigned.set(id,label);
      return label;
    };
  }

  function report(data, scope) {
    const names = new Map(data.members.map(m=>[m.id,m.displayName]));
    const person = uniqueLabels(id=>names.get(id) || '탈퇴한 동행');
    const currencies = codes(data).filter(code => !scope || code===scope).map(currency => {
      const match = row => row.currency===currency;
      const summary = data.summary.find(match);
      const expenses = data.expenses.filter(match).map(e => ({
        spentOn:e.spentOn, title:e.title, category:e.category, payer:person(e.payerId),
        amount:e.amount, splitMode:e.splitMode || 'equal',
        shares:Object.entries(e.shares).map(([id,amount])=>({person:person(id),amount,weight:e.weights?.[id]})),
      }));
      const settlements = data.settlements.filter(match).map(t => ({
        createdAt:t.createdAt, sender:person(t.senderId), recipient:person(t.recipientId),
        amount:t.amount, recordedBy:person(t.recordedBy),
      }));
      const balances = (summary?.balances || []).map(b => ({
        person:person(b.userId), paid:b.paid, share:b.share, sent:b.sent, received:b.received, net:b.net,
      }));
      return {currency,budget:data.budgets?.[currency] ?? null,total:summary?.total ?? '0',expenses,settlements,balances};
    });
    return {trip:data.trip.name,currencies};
  }

  function cell(value) {
    const text = String(value ?? '');
    const prefix = /^[\s\p{Cf}]*[=+@＝＋－＠-]/u.test(text) ? "'" : '';
    return '"'+prefix+text.replaceAll('"','""')+'"';
  }

  function file(snapshot,format,{categories,modes,direction}) {
    if (format==='json') return new Blob([JSON.stringify(snapshot)+'\n'],{type:'application/json;charset=utf-8'});
    // Formula protection can make distinct names (+모아 and '+모아) identical.
    // Compare the final CSV cells, leaving the JSON snapshot untouched.
    const person = uniqueLabels(name=>name,cell);
    const lines = ['\uFEFF여행,통화,구분,금액,동행자,받은 사람,날짜 또는 기록 시각(UTC),지출 번호,지출 이름,분류,분담 방식,비율,기록자\r\n'];
    for (const group of snapshot.currencies) {
      const row = (...fields) => {
        const cells = [snapshot.trip,group.currency,...fields];
        while (cells.length<13) cells.push('');
        lines.push(cells.map(cell).join(',')+'\r\n');
      };
      if (group.budget!==null) row('예산',group.budget);
      row('총 지출',group.total);
      group.expenses.forEach((e,i) => {
        row('지출',e.amount,person(e.payer),'',e.spentOn,i+1,e.title,categories[e.category],modes[e.splitMode]);
        for (const share of e.shares) row('분담',share.amount,person(share.person),'',e.spentOn,i+1,'','','',share.weight);
      });
      for (const t of group.settlements) {
        row('송금',t.amount,person(t.sender),person(t.recipient),t.createdAt,'','','','','',person(t.recordedBy));
      }
      for (const b of group.balances) row(direction(b),b.net.replace(/^-/,''),person(b.person));
    }
    return new Blob([lines.join('')],{type:'text/csv;charset=utf-8'});
  }

  return Object.freeze({codes,report,file});
})();

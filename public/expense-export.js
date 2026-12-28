// Only display fields leave the page. Never serialize a raw API response.
globalThis.YeomoaExpenseExport = (() => {
  'use strict';

  function codes(data) {
    const spentCurrencies = data.summary.map(summary => summary.currency);
    const budgetCurrencies = Object.keys(data.budgets || {});
    return [...new Set([...spentCurrencies, ...budgetCurrencies])].sort();
  }

  // Reuse one label per person across every row and currency in a file.
  function uniqueLabels(nameFor, key = String) {
    const assigned = new Map();
    const used = new Set();
    return id => {
      if (assigned.has(id)) return assigned.get(id);
      const name = nameFor(id);
      let label = name;
      let suffix = 1;
      while (used.has(key(label))) {
        label = name + ' (' + (++suffix) + ')';
      }
      used.add(key(label));
      assigned.set(id, label);
      return label;
    };
  }

  function report(data, scope) {
    const names = new Map(data.members.map(member => [member.id, member.displayName]));
    const person = uniqueLabels(id => names.get(id) || '탈퇴한 동행');
    const selectedCurrencies = codes(data).filter(code => !scope || code === scope);
    const currencies = selectedCurrencies.map(currency => {
      const match = row => row.currency === currency;
      const summary = data.summary.find(match);
      const expenses = data.expenses.filter(match).map(expense => ({
        spentOn: expense.spentOn,
        title: expense.title,
        category: expense.category,
        payer: person(expense.payerId),
        amount: expense.amount,
        splitMode: expense.splitMode || 'equal',
        shares: Object.entries(expense.shares).map(([id, amount]) => ({
          person: person(id),
          amount,
          weight: expense.weights?.[id],
        })),
      }));
      const settlements = data.settlements.filter(match).map(settlement => ({
        createdAt: settlement.createdAt,
        sender: person(settlement.senderId),
        recipient: person(settlement.recipientId),
        amount: settlement.amount,
        recordedBy: person(settlement.recordedBy),
      }));
      const balances = (summary?.balances || []).map(balance => ({
        person: person(balance.userId),
        paid: balance.paid,
        share: balance.share,
        sent: balance.sent,
        received: balance.received,
        net: balance.net,
      }));
      return {
        currency,
        budget: data.budgets?.[currency] ?? null,
        total: summary?.total ?? '0',
        expenses,
        settlements,
        balances,
      };
    });
    return {trip: data.trip.name, currencies};
  }

  function cell(value) {
    const text = String(value ?? '');
    const prefix = /^[\s\p{Cf}]*[=+@＝＋－＠-]/u.test(text) ? "'" : '';
    return '"' + prefix + text.replaceAll('"', '""') + '"';
  }

  function file(snapshot, format, {categories, modes, direction}) {
    if (format === 'json') {
      return new Blob([JSON.stringify(snapshot) + '\n'], {type: 'application/json;charset=utf-8'});
    }
    // Formula protection can make distinct names (+모아 and '+모아) identical.
    // Compare the final CSV cells, leaving the JSON snapshot untouched.
    const person = uniqueLabels(name => name, cell);
    const lines = ['\uFEFF여행,통화,구분,금액,동행자,받은 사람,날짜 또는 기록 시각(UTC),지출 번호,지출 이름,분류,분담 방식,비율,기록자\r\n'];
    for (const group of snapshot.currencies) {
      const row = (...fields) => {
        const cells = [snapshot.trip, group.currency, ...fields];
        while (cells.length < 13) cells.push('');
        lines.push(cells.map(cell).join(',') + '\r\n');
      };
      if (group.budget !== null) row('예산', group.budget);
      row('총 지출', group.total);
      group.expenses.forEach((expense, index) => {
        row('지출', expense.amount, person(expense.payer), '', expense.spentOn,
          index + 1, expense.title, categories[expense.category], modes[expense.splitMode]);
        for (const share of expense.shares) {
          row('분담', share.amount, person(share.person), '', expense.spentOn,
            index + 1, '', '', '', share.weight);
        }
      });
      for (const settlement of group.settlements) {
        row('송금', settlement.amount, person(settlement.sender), person(settlement.recipient),
          settlement.createdAt, '', '', '', '', '', person(settlement.recordedBy));
      }
      for (const balance of group.balances) {
        row(direction(balance), balance.net.replace(/^-/, ''), person(balance.person));
      }
    }
    return new Blob([lines.join('')], {type: 'text/csv;charset=utf-8'});
  }

  return Object.freeze({codes, report, file});
})();

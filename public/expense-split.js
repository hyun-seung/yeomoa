// All arithmetic stays in integer minor units, including preview and transfer limits.
globalThis.YeomoaExpenseSplit = (() => {
  'use strict';
  const {minor, money} = globalThis.YeomoaPresentation;

  function displayMinor(value, code, digits) {
    const s = String(value).padStart(digits+1,'0');
    return money(digits ? s.slice(0,-digits)+'.'+s.slice(-digits) : s,code);
  }
  function parseAmount(value,digits,transfer = false) {
    if (!(digits ? /^\d{1,15}(\.\d{1,2})?$/ : /^\d{1,15}$/).test(value)) return 0n;
    const n = minor(value,digits);
    return n <= (transfer ? 999999999999999n : 99999999999999n) ? n : 0n;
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

  function calculate({amount, code, digits, mode, participants}) {
    const total = parseAmount(amount.trim(), digits);
    const values = {}, weights = new Map(), invalidWeights = new Set();
    const format = value => displayMinor(value, code, digits);
    let assigned = 0n, error = '';
    for (const {id, exact, weight} of participants) {
      if (mode==='exact') {
        values[id] = exact.trim();
        const n = parseAmount(values[id], digits);
        assigned += n;
        if (!n) error = '선택한 사람마다 0보다 큰 금액을 입력해 주세요.';
      } else if (mode==='weighted') {
        values[id] = weight.trim();
        if (!/^[1-9]\d{0,3}$/.test(values[id])) {
          invalidWeights.add(id);
          error = '비율은 1부터 9,999까지 정수로 입력해 주세요.';
        } else weights.set(id,BigInt(values[id]));
      } else weights.set(id,1n);
    }
    if (!participants.length) error = '비용을 나눌 사람을 선택해 주세요.';
    else if (!total) error = digits ? '결제 금액을 소수점 두 자리까지 입력해 주세요.' :
      `${code} 결제 금액은 0보다 큰 정수로 입력해 주세요.`;
    else if (mode==='exact' && assigned!==total)
      error = assigned<total ? `${format(total-assigned)} 더 배분해 주세요.` :
        `결제 금액보다 ${format(assigned-total)} 많아요.`;
    const labels = new Map();
    if (!error && mode !== 'exact') {
      for (const [id, n] of proportional(total, weights)) labels.set(id, format(n));
    }
    const help = {equal:'선택한 사람끼리 균등하게 나눠요.',weighted:'예를 들어 2와 1을 입력하면 2:1로 나눠요.',
      exact:`합계 ${format(assigned)} · 결제 금액과 일치해요.`};
    return {mode, values, error, labels, invalidWeights, message: error || help[mode], danger: !!error && !!total};
  }

  return Object.freeze({displayMinor, parseAmount, calculate});
})();

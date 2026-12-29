import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/presentation.js';
import '../public/expense-export.js';
import '../public/expense-split.js';
import '../public/expense-view.js';

const {calculate, parseAmount} = globalThis.YeomoaExpenseSplit;
const split = (mode, participants, amount = '0.05') =>
  calculate({code:'USD', digits:2, amount, mode, participants});

test('금액은 통화의 소수 자릿수와 지출·송금별 한도를 최소 단위로 검증한다', () => {
  assert.equal(parseAmount('1.0', 0), 0n);
  assert.equal(parseAmount('0.001', 2), 0n);
  assert.equal(parseAmount('999999999999.99', 2), 99999999999999n);
  assert.equal(parseAmount('1000000000000.00', 2), 0n);
  assert.equal(parseAmount('9999999999999.99', 2, true), 999999999999999n);
  assert.equal(parseAmount('10000000000000.00', 2, true), 0n);
});

test('분담 미리보기는 잔여액을 나머지 크기와 동행자 ID 순으로 배정한다', () => {
  const people = [{id:'b', weight:'2'}, {id:'a', weight:'1'}];
  const equal = split('equal', people);
  assert.deepEqual([...equal.labels], [['b','0.02 USD'], ['a','0.03 USD']]);
  const weighted = split('weighted', people);
  assert.deepEqual([...weighted.labels], [['b','0.03 USD'], ['a','0.02 USD']]);
  assert.deepEqual(weighted.values, {b:'2', a:'1'});
  assert.equal(split('weighted', people, '999999999999.99').labels.get('b'), '666,666,666,666.66 USD');
});

test('선택 누락과 잘린 비율, 직접 입력의 과소·초과 배분을 구분한다', () => {
  assert.match(split('equal', []).error, /선택/);
  const bad = split('weighted', [{id:'a',weight:'10000'}, {id:'b',weight:'1'}]);
  assert.equal(bad.labels.size, 0);
  assert.deepEqual([...bad.invalidWeights], ['a']);
  assert.equal(bad.values.a, '10000');
  const exact = value => split('exact', [{id:'a',exact:value}, {id:'b',exact:'0.02'}]);
  assert.match(exact('0.02').error, /0.01 USD 더/);
  assert.match(exact('0.04').error, /0.01 USD 많아요/);
  assert.equal(exact('0.03').error, '');
});

const data = {
  trip:{name:'<여행>',role:'editor'}, currencies:{KRW:0,USD:2}, budgets:{USD:'5.25'},
  members:[{id:'me',displayName:'모아'}], settlements:[],
  expenses:[{id:'e',payerId:'me',title:'<점심>',spentOn:'2030-05-02',category:'food',
    currency:'KRW',amount:'501',shares:{me:'251',gone:'250'}}],
  summary:[{currency:'KRW',total:'501',balances:[],suggestions:[]}],
};

test('예산만 있는 통화와 지출 통화를 전환해도 최신 정보와 권한이 섞이지 않는다', () => {
  const {create} = globalThis.YeomoaExpenseView;
  const budget = create(data, 'me', 'USD');
  const viewer = create({...data,trip:{...data.trip,role:'viewer'}}, 'me', 'JPY');
  assert.equal(viewer.currency, 'KRW');
  assert.match(viewer.ledger('list'), /&lt;점심&gt;/);
  assert.doesNotMatch(viewer.ledger('list'), /data-act="(add|edit|delete|budget|pay)"/);
  assert.match(budget.ledger('balance'), /남은 예산 5.25 USD/);
  assert.doesNotMatch(budget.ledger('balance'), /점심/);
  assert.match(budget.comparison(true, 'KRW'), /총 지출 · 501원/);
});

test('탈퇴자가 있는 지출은 기존 분담을 보여주고 수정은 막는다', () => {
  const view = globalThis.YeomoaExpenseView.create(data, 'me', 'KRW');
  assert.ok(view.hasDepartedMember(data.expenses[0]));
  assert.match(view.ledger('list'), /탈퇴한 동행 · gone/);
  assert.doesNotMatch(view.ledger('list'), /data-act="edit"/);
  assert.match(view.comparison(false, 'KRW', data.expenses[0]), /탈퇴한 동행 · gone 250원/);
});

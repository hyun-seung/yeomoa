import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/presentation.js';
import '../public/expense-export.js';

const {codes,report,file} = globalThis.YeomoaExpenseExport;
const labels = {categories:{food:'식비'},modes:{weighted:'비율 분담',equal:'균등 분담'},direction:YeomoaPresentation.direction};
const ledger = {
  trip:{id:'private-trip',name:'=여행 "하나", 둘'},
  members:[{id:'private-a',displayName:'모아'},{id:'private-b',displayName:'모아'}],
  budgets:{JPY:'5000',USD:'19.99'},
  summary:[{currency:'USD',total:'10.01',balances:[
    {userId:'private-a',paid:'10.01',share:'3.34',sent:'0.00',received:'1.00',net:'5.67'},
    {userId:'private-b',paid:'0.00',share:'6.67',sent:'1.00',received:'0.00',net:'-5.67'},
  ],suggestions:[{senderId:'private-b',recipientId:'private-a',amount:'5.67'}]}],
  expenses:[{id:'private-entry',spentOn:'2030-01-02',currency:'USD',amount:'10.01',category:'food',
    title:' \u200b＠커피, "빵"',payerId:'private-a',shares:{'private-a':'3.34','private-b':'6.67'},
    splitMode:'weighted',weights:{'private-a':'1','private-b':'2'}}],
  settlements:[{currency:'USD',senderId:'private-b',recipientId:'private-a',recordedBy:'private-c',
    amount:'1.00',createdAt:'2030-01-02T10:00:00Z'}],
};

test('정산 JSON은 통화와 원문을 유지하고 내부 식별자·송금 제안은 제외한다', async ()=>{
  const json = await file(report(ledger,''),'json',labels).text();
  assert.doesNotMatch(json,/private-|suggestions/);
  const {trip,currencies:[yen,usd]}=JSON.parse(json);
  assert.equal(trip,ledger.trip.name);
  assert.equal(yen.budget,'5000');
  assert.equal(yen.total,'0');
  assert.equal(usd.total,'10.01');
  assert.equal(usd.expenses[0].title,ledger.expenses[0].title);
  assert.deepEqual(usd.expenses[0].shares[1],{person:'모아 (2)',amount:'6.67',weight:'2'});
  assert.equal(usd.balances[1].net,'-5.67');
  assert.deepEqual(usd.settlements,[{sender:'모아 (2)',recipient:'모아',recordedBy:'탈퇴한 동행',amount:'1.00',createdAt:'2030-01-02T10:00:00Z'}]);
});

test('CSV에서 통화 선택·따옴표·수식 시작 문자·분담과 실제 송금을 구분한다',async ()=>{
  const bytes=await file(report(ledger,'USD'),'csv',labels).bytes();
  assert.deepEqual([...bytes.slice(0,3)],[239,187,191]);
  const csv=new TextDecoder().decode(bytes);
  assert.doesNotMatch(csv,/JPY|private-/);
  assert.ok(csv.includes('"\'=여행 ""하나"", 둘"'));
  assert.ok(csv.includes('"\' \u200b＠커피, ""빵"""'));
  const rows=csv.trimEnd().split('\r\n');
  assert.equal(rows.length,9);
  for (const row of rows.slice(1)) assert.equal(row.match(/"(?:[^"]|"")*"/g).length,13);
  assert.equal(rows.filter(row=>row.includes('"지출"')).length,1);
  assert.equal(rows.filter(row=>row.includes('"분담"')).length,2);
  assert.match(csv,/"송금","1.00","모아 \(2\)","모아"/);
  assert.match(csv,/"보낼 돈","5.67"/);
});

test('이전 균등 분담 장부와 큰 금액, 탈퇴한 동행 구분',()=>{
  const legacy={...ledger,budgets:undefined, members:[], expenses:[{...ledger.expenses[0],splitMode:undefined,weights:undefined}],
    summary:[{currency:'USD',total:'999999999999999.99',balances:[]}]};
  assert.deepEqual(codes(legacy),['USD']);
  const [usd]=report(legacy).currencies;
  assert.equal(usd.total,'999999999999999.99');
  assert.equal(usd.expenses[0].splitMode,'equal');
  assert.equal(usd.expenses[0].shares[1].person,usd.settlements[0].sender);
  assert.notEqual(usd.settlements[0].sender,usd.settlements[0].recipient);
  assert.deepEqual(codes({summary:[]}),[]);
});

for (const [payer,sender] of [["+모아","'+모아"],["'+모아","+모아"]]) {
  test(`CSV 수식 보호 후에도 결제자 ${payer}와 송금인 ${sender}를 모든 행에서 구분한다`,async ()=>{
    const members = [payer,sender,"'+모아 (2)"].map((displayName,i)=>({
      id:['private-a','private-b','private-c'][i],displayName,
    }));
    const snapshot = report({...ledger,members},'USD');
    const csv = await file(snapshot,'csv',labels).text();
    const rows = csv.trimEnd().split('\r\n').slice(1).map(line=>
      line.match(/"(?:[^"]|"")*"/g).map(value=>value.slice(1,-1).replaceAll('""','"')));
    const find = (type,amount)=>rows.find(row=>row[2]===type && row[3]===amount);
    const transfer = find('송금','1.00');
    const from = transfer[4], to = transfer[5], recorder = transfer[12];
    assert.equal(new Set([from,to,recorder]).size,3);
    for (const name of [from,to,recorder]) assert.ok(name.startsWith("'+모아"));
    assert.equal(find('지출','10.01')[4],to);
    assert.equal(find('분담','3.34')[4],to);
    assert.equal(find('분담','6.67')[4],from);
    assert.equal(find('받을 돈','5.67')[4],to);
    assert.equal(find('보낼 돈','5.67')[4],from);
    const json = JSON.parse(await file(snapshot,'json',labels).text());
    const [t] = json.currencies[0].settlements;
    assert.deepEqual([t.recipient,t.sender,t.recordedBy],members.map(m=>m.displayName));
  });
}

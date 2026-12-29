import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source = await readFile(new URL('../public/pending.js', import.meta.url), 'utf8');
function fixture(script = source) {
  const saved = new Map();
  const sessionStorage = {
    setItem:(k,v)=>saved.set(k,v), getItem:k=>saved.get(k), removeItem:k=>saved.delete(k)
  };
  const create = runInNewContext(script+'\ncreateYeomoaPendingWrites;', {sessionStorage});
  const open = (resource, id='alice') => create({user:{id}},resource);
  return {saved,open};
}

const gateway = await readFile(new URL('../scripts/mac-mini/gateway.conf.in', import.meta.url), 'utf8');
const [,local,proxied] = gateway.match(/sub_filter '(\/api\/)' '([^']+)'/);

for (const prefix of [local,proxied]) {
  test(`pending writes under ${prefix} restore only the original account, path, body and key`, () => {
    const {saved,open} = fixture(source.replaceAll(local,prefix));
    for (const [resource,context,method,tail] of [
      ['places','place:t:new','POST',''], ['places','place:t:p','PUT','/p'], ['places','place:t:p','DELETE','/p'],
      ['itinerary','t','POST',''], ['itinerary','t','PUT','/p'], ['itinerary','t','DELETE','/p'],
      ['itinerary','t','PUT','/order']
    ]) {
      const writer = open(resource);
      const request = {method,path:prefix+'trips/t/'+resource+tail,key:'original-key',body:{version:2},draft:{title:'하루'}};
      writer.entries.set(context,request);
      writer.persist();
      const other = open(resource,'bob');
      other.restore();
      assert.equal(other.entries.size,0);
      const refreshed = open(resource);
      refreshed.restore();
      assert.deepEqual(structuredClone(refreshed.entries.get(context)),request);
      refreshed.clear();
      assert.equal(saved.size,0);
      writer.entries.set(context,{...request,path:(prefix===local?proxied:local)+'trips/t/'+resource+tail});
      writer.persist();
      const wrongPath = open(resource);
      wrongPath.restore();
      assert.equal(wrongPath.entries.size,0);
      writer.clear();
    }
  });
}

test('일정 저장 중 다른 여행으로 이동하면 이전 응답이 새 날짜와 화면을 덮지 않는다', async () => {
  const context = {crypto: {randomUUID: () => 'retry'}};
  runInNewContext(source, context);
  for (const name of ['presentation', 'itinerary']) {
    runInNewContext(await readFile(new URL('../public/'+name+'.js',import.meta.url),'utf8'), context);
  }
  const response = Promise.withResolvers();
  const state = {trip:{id:'A'},user:{id:'u'}};
  const calls = [];
  const ui = context.createYeomoaItinerary({state, api: () => response.promise,
    getIdentity: () => 1, setBusy() {}, toast: () => calls.push('toast'), loadView: () => calls.push('load')});
  const form = {dataset:{tripId:'A',day:'2030-01-01',mode:'order',ids:'[]'}, isConnected:true};
  const writing = ui.savePlan(form);
  state.trip = {id:'B'};
  ui.day = '2030-02-02';
  form.isConnected = false;
  response.resolve({});
  await writing;
  assert.equal(ui.day,'2030-02-02');
  assert.deepEqual(calls,[]);
});

test('일정 재시도 전후에 이전 요청이 끝나도 중복 생성하거나 새 폼을 잠그지 않는다', async () => {
  const context = {crypto: {randomUUID: () => 'original'}};
  runInNewContext(source, context);
  for (const name of ['presentation','itinerary']) {
    runInNewContext(await readFile(new URL('../public/'+name+'.js',import.meta.url),'utf8'),context);
  }
  for (const alreadyDone of [false,true]) {
    const calls = [], events = [];
    const ui = context.createYeomoaItinerary({
      state:{trip:{id:'t'}, user:{id:'u'}}, getIdentity: () => 1,
      api(path, pending) {
        const result = Promise.withResolvers();
        calls.push({pending,result});
        return result.promise;
      },
      setBusy:(form,busy) => {form.busy = busy;},
      closeDialog:() => events.push('closed'), loadView:() => events.push('loaded'), toast() {},
    });
    const old = {dataset:{tripId:'t',day:'2030-01-01',mode:'order',ids:'[]'},isConnected:true};
    const first = ui.savePlan(old);
    old.isConnected = false;
    const form = {dataset:{tripId:'t',pending:'true'}, isConnected:true};
    const next = alreadyDone ? null : ui.savePlan(form);
    calls[0].result.resolve({});
    await first;
    if (alreadyDone) await ui.savePlan(form);
    else {
      assert.equal(calls[1].pending.key,calls[0].pending.key);
      assert.deepEqual(calls[1].pending.body,calls[0].pending.body);
      calls[1].result.resolve({});
      await next;
    }
    assert.equal(calls.length, alreadyDone ? 1 : 2);
    assert.deepEqual(events,['closed','loaded']);
    assert.ok(!form.busy);
  }
});

test('pending writes ignore malformed and cross-trip drafts without dropping valid rows', () => {
  const {saved,open} = fixture();
  const request = {method:'PUT',path:'/api/trips/t/places/a',body:{},draft:{},key:'original-key'};
  saved.set('yeomoa-places:alice',JSON.stringify([
    null,['place:other:a',request],['place:t:b',request],['place:t:c',{...request,path:'/api/trips/t/places/c/vote'}],
    ['place:t:d',{...request,path:'/api/trips/t/itinerary/d'}],['place:t:a',request]
  ]));
  const store = open('places');
  store.restore();
  assert.deepEqual([...store.entries.keys()],['place:t:a']);
});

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

import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/presentation.js';

const {groupTrips} = globalThis.YeomoaPresentation;
const today = '2030-10-08';
const current = {name:'가을 주말', destination:'Busan 부산', endDate:today};
const future = {name:'겨울 주말', destination:'제주', endDate:null};
const past = {name:'봄 소풍', destination:'부산', endDate:'2030-10-07'};
const archived = {...past, archived:true};
const trips = [current, archived, past, future];

test('검색어가 비면 순서와 분류를 유지하고 보관함은 따로 둔다', () => {
  assert.deepEqual(groupTrips(trips, '  ', today), {
    all:[current,past,future], active:[current,future], past:[past], archive:[archived],
  });
});

test('여행 이름과 목적지에서 모든 단어를 찾고 검색한 분류별 건수를 구분한다', () => {
  assert.deepEqual(groupTrips(trips, '  부산  봄 ', today), {
    all:[past], active:[], past:[past], archive:[archived],
  });
  assert.deepEqual(groupTrips(trips, 'ＢＵＳＡＮ 주말', today).all,[current]);
  assert.deepEqual(groupTrips(trips, '제주'.normalize('NFD'), today).all,[future]);
  assert.deepEqual(groupTrips(trips, '.*', today).all,[]);
});

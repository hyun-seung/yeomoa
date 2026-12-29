import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/atlas-regions.js';

const regions = globalThis.createYeomoaAtlasRegions({
  KOR: ['대한민국', 128, 36], JPN: ['일본', 138, 36],
  TWN: ['대만', 121, 24], USA: ['미국', -100, 38],
});

test('세계 지도는 국내 시도를 합치고 여행 횟수와 방문 건수를 구분한다', () => {
  const marks = [
    {tripId:'a', region:'11', label:'역', visited:true},
    {tripId:'a', region:'26', label:'해변', visited:true},
    {tripId:'b', region:'11', label:'역', visited:true},
    {tripId:'c', region:'JPN', label:'교토', visited:true},
    {tripId:'d', region:'42', label:'예정', visited:false},
  ];
  const counts = domestic => regions.groupVisits(marks, domestic)
    .map(group => [group.code, group.ids.size, group.visits.length, group.places.size]);
  assert.deepEqual(counts(false), [['KOR',2,3,2], ['JPN',1,1,1]]);
  assert.deepEqual(counts(true), [['11',2,2,1], ['26',1,1,1]]);
});

test('모호한 위치는 확정하지 않고 직접 지정한 위치를 추정보다 우선한다', () => {
  assert.equal(regions.locate('서울 부산'), null);
  assert.equal(regions.locate('서울 도쿄'), null);
  assert.equal(regions.locate('일본 Kyoto').code, 'JPN');
  const points = [{sourceKey:'one', section:0, label:'서울역'}, {sourceKey:'two', section:2, label:'한국'}];
  const marks = [{tripId:'a', sourceKey:'one', visited:false, region:'26', version:3}];
  const rows = regions.makeRows(points, marks, 'a');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].coords, regions.anchor('26'));
  assert.equal(rows[0].visited, false);
  assert.equal(rows[0].version, 3);
  assert.equal(regions.makeRows(points, marks, 'b')[0].code, '11');
});

test('원본에서 사라진 지점은 같은 여행의 실제 방문만 남긴다', () => {
  const saved = {tripId:'a', sourceKey:'gone', label:'옛 지점', region:'42', visited:true};
  const rows = regions.makeRows([], [saved, {...saved, tripId:'b'}, {...saved, sourceKey:'plan', visited:false}], 'a');
  assert.deepEqual(rows.map(row => [row.label, row.detail, row.visited]), [['옛 지점','이전 방문',true]]);
});

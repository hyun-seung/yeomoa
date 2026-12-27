import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/maps.js';
import '../public/presentation.js';
import '../public/home.js';
import '../public/travel.js';

const {activeTripDay,dayEvents} = globalThis.YeomoaPresentation;
const {uniqueInstant} = globalThis.YeomoaMaps;

test('여행 기간 양끝과 윤일을 포함하고 날짜 미정은 제외한다',()=>{
  const trip={startDate:'2028-02-28',endDate:'2028-03-01'};
  assert.equal(activeTripDay(trip,'2028-02-27'),0);
  assert.equal(activeTripDay(trip,'2028-02-28'),1);
  assert.equal(activeTripDay(trip,'2028-02-29'),2);
  assert.equal(activeTripDay(trip,'2028-03-01'),3);
  assert.equal(activeTripDay(trip,'2028-03-02'),0);
  assert.equal(activeTripDay({},'2028-02-29'),0);
  assert.equal(activeTripDay({startDate:'2028-02-29',endDate:'2028-02-29'},'2028-02-29'),1);
});

test('고정 예약과 일정을 실제 시각순으로 합치고 취소·다른 날짜는 제외한다',()=>{
  const day='2030-03-26';
  const plans={
    entries:[
      {day,id:'later',localTime:'09:00',zone:'Europe/London'},
      {day,id:'untimed'},
      {day,id:'earlier',localTime:'12:00',zone:'Asia/Tokyo'},
      {day:'2030-03-25',id:'other'},
    ],
    reservations:[
      {id:'flight',type:'flight',startLocal:day+'T08:00',startZone:'Asia/Tokyo',
        endLocal:day+'T12:00',endZone:'America/Los_Angeles'},
      {id:'closed',bookingStatus:'cancelled',startLocal:day+'T09:00',startZone:'Asia/Seoul'},
      {id:'stay',type:'stay',startLocal:'2030-03-25T11:00',startZone:'Asia/Seoul',endLocal:day+'T10:00',endZone:'Asia/Seoul'},
    ],
  };
  const events=dayEvents(plans,day,uniqueInstant);
  assert.deepEqual(events.map(e=>e.edge||e.row.id),['출발','체크아웃','earlier','later','도착','untimed']);
  assert.equal(events.at(-1).at,null);
  assert.equal(plans.entries[0].id,'later');
});

test('일광절약시간 중복·누락 및 잘못된 시간대에 임의의 시각을 쓰지 않는다',()=>{
  for(const [day,localTime] of [['2026-11-01','01:30'],['2026-03-08','02:30']]){
    const plans={entries:[{day,localTime,zone:'America/New_York'},{day,localTime,zone:'Unknown'}],reservations:[]};
    assert.deepEqual(dayEvents(plans,day,uniqueInstant).map(e=>e.at),[null,null]);
    assert.deepEqual(dayEvents(plans,day).map(e=>e.at),[null,null]);
  }
});

test('삭제된 장소와 지도 비활성 상태에서는 길찾기 대신 일정 상세로 연결한다',()=>{
  const day='2030-03-26', now=Date.parse(day+'T08:00Z');
  const state={places:[{id:'p',name:'A&B',address:'한강'}],mapsEnabled:true};
  const {todayPanel}=globalThis.createYeomoaHome({
    state, tripHref:s=>'#trip/t/'+s, canWrite:()=>false, placeArt:()=>'',
  });
  const row={id:'e',title:'<산책>',day,localTime:'09:00',zone:'UTC',placeId:'p',placeDeleted:true};
  const render=()=>todayPanel(dayEvents({entries:[row],reservations:[]},day,uniqueInstant),day,now);
  assert.doesNotMatch(render(),/길찾기|<산책>/);
  assert.match(render(),/삭제된 장소/);
  assert.match(render(),/#trip\/t\/schedule\/e/);
  row.placeDeleted=false;
  state.mapsEnabled=false;
  assert.doesNotMatch(render(),/길찾기/);
  assert.match(render(),/A&amp;B/);
  assert.doesNotMatch(todayPanel([],day,now),/오늘 일정 짜기/);
});

test('요약은 여행 기간과 서버 지원 여부에 따라 필요한 목록만 요청한다',()=>{
  const today=globalThis.YeomoaPresentation.localToday();
  const state={trip:{},placesEnabled:false,itineraryEnabled:false};
  const home=globalThis.createYeomoaHome({state});
  const base=['tasks','members','reservations'];
  assert.deepEqual(home.begin(),base);
  state.trip={startDate:today,endDate:today};
  assert.deepEqual(home.begin(),base);
  state.itineraryEnabled=true;
  state.placesEnabled=true;
  assert.deepEqual(home.begin(),[...base,'places','itinerary']);
  const plans={entries:[{day:today,title:'점심'}],reservations:[]};
  assert.equal(home.events(plans).length,1);
  home.reset();
  assert.equal(home.events(plans).length,0);
  state.trip={startDate:'2000-02-28',endDate:'2000-02-29'};
  assert.deepEqual(home.begin(),[...base,'places']);
});

test('여행 중에는 경비를, 종료 후에는 내 방문 기록도 불러오고 계정과 여행을 구분한다',()=>{
  const {localToday}=YeomoaPresentation;
  const state={user:{id:'me'},trip:{id:'t'},expensesEnabled:true,atlasEnabled:true};
  const home=createYeomoaHome({state});
  const travel=createYeomoaTravel({state});
  const base=['tasks','members','reservations'];
  assert.deepEqual(home.begin(),base);
  state.trip.startDate=state.trip.endDate=localToday();
  assert.deepEqual(home.begin(),[...base,'expenses']);
  state.trip.startDate=state.trip.endDate='2000-01-01';
  assert.deepEqual(home.begin(),[...base,'expenses','visits']);
  const mark={tripId:'t',visited:true,label:'센소지'};
  const marks=[mark,{...mark,visited:false},{...mark,tripId:'other'}];
  assert.throws(()=>travel.overview('visits',{userId:'other',marks}),/계정/);
  assert.deepEqual(travel.overview('visits',{userId:'me',marks}).marks,[mark]);
});

test('요약에서 통화별 예산과 동명이인 정산을 구분하며 열람자는 지출을 추가하지 못한다',()=>{
  const state={user:{id:'a'},trip:{id:'t'},resources:{}};
  const travel=createYeomoaTravel({state,canWrite:()=>false,resourceMessage:()=>''});
  state.resources.expenses=travel.overview('expenses',{
    currencies:{JPY:0,USD:2}, budgets:{JPY:'100',USD:'1000.00'},
    members:[{id:'a',displayName:'<수민>'},{id:'b',displayName:'<수민>'}],
    summary:[{currency:'USD',total:'1000.01',balances:[{userId:'a',net:'-0.01'},{userId:'b',net:'0.01'}]}],
    expenses:[{title:'상세 항목'}],
  });
  const html=travel.recap();
  assert.match(html,/100% 초과/);
  assert.match(html,/0 JPY/);
  assert.match(html,/0.01 USD 보낼 돈/);
  assert.match(html,/0.01 USD 받을 돈/);
  assert.match(html,/&lt;수민&gt; · a \(나\)/);
  assert.doesNotMatch(html,/지출 추가|<수민>|상세 항목/);
  assert.ok(!Object.hasOwn(state.resources.expenses,'expenses'));
});

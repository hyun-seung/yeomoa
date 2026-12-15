import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../public/maps.js',import.meta.url),'utf8');
function moduleContext(extra={},code=source) {const context=vm.createContext({URL,setTimeout,clearTimeout,navigator:{onLine:true},...extra});vm.runInContext(code,context);return context;}
const maps=moduleContext().YeomoaMaps;
const place={id:'p',name:'가상 & Café / #? + 🗺',address:'가상로 1, "<층>"',googlePlaceId:'Synthetic_-123'};
test('keyless search and directions encode only saved place information with named Place IDs',()=>{
  const dirty={...place,confirmationNumber:'NEVER_SEND',title:'PRIVATE_TITLE',zone:'Asia/Seoul',creatorName:'PRIVATE_USER'};
  const url=new URL(maps.searchUrl(dirty));
  assert.equal(url.origin,'https://www.google.com');assert.equal(url.searchParams.get('api'),'1');
  assert.equal(url.searchParams.get('query'),place.name+' '+place.address);assert.equal(url.searchParams.get('query_place_id'),place.googlePlaceId);
  const current=new URL(maps.directionsUrl(dirty));assert.equal(current.searchParams.has('origin'),false);assert.equal(current.searchParams.has('origin_place_id'),false);
  const leg=new URL(maps.directionsUrl(dirty,{name:'이전 장소',address:'출발 & 주소',googlePlaceId:'Before'}));
  assert.equal(leg.searchParams.get('origin'),'이전 장소 출발 & 주소');assert.equal(leg.searchParams.get('origin_place_id'),'Before');assert.equal(leg.searchParams.get('destination_place_id'),place.googlePlaceId);
  assert.ok(!leg.href.includes('NEVER_SEND'));assert.ok(!leg.href.includes('PRIVATE'));
  assert.equal(new URL(maps.searchUrl({...place,googlePlaceId:'invalid&key=x'})).searchParams.has('query_place_id'),false);
});
test('URL cap rejects excessive encoded names or legs explicitly and never truncates',()=>{
  assert.equal(maps.searchUrl({name:'한'.repeat(300)}),null);
  assert.equal(maps.directionsUrl({name:'한'.repeat(120)},{name:'가'.repeat(120)}),null);
  for(let length=1;length<220;length++){const url=maps.searchUrl({name:'한'.repeat(length)});if(url)assert.ok(url.length<=2048);}
  assert.match(maps.placeLinks({name:'한'.repeat(300)}),/2,048/);
});
test('day route preserves repeat visits and order, skips free/deleted/missing links, and sends no private titles',()=>{
  const entries=[{id:'first',day:'2027-01-21',placeId:'p',title:'SECRET'},{id:'free',day:'2027-01-21',title:'PRIVATE'}, {id:'deleted',day:'2027-01-21',placeId:'p',placeDeleted:true},{id:'missing',day:'2027-01-21',placeId:'absent'},{id:'again',day:'2027-01-21',placeId:'p'},{id:'tomorrow',day:'2027-01-22',placeId:'p'}];
  const route=maps.dayRoute(entries,[place],'2027-01-21');assert.deepEqual(Array.from(route.stops,row=>row.entryId),['first','again']);assert.equal(route.skipped.length,3);
  assert.equal(new URL(route.stops[1].leg).searchParams.get('origin'),new URL(route.stops[1].leg).searchParams.get('destination'));
  const html=maps.routeHtml(route,'2027-01-21');assert.match(html,/독립 일정/);assert.ok(!html.includes('SECRET'));assert.ok(!html.includes('PRIVATE'));
  assert.match(maps.routeHtml(maps.dayRoute(entries,[place],'2028-01-01'),'2028-01-01'),/길찾기할 저장 장소가 없어요/);
});
test('300-stop day uses individually valid links without waypoint/client truncation',()=>{
  const entries=Array.from({length:300},(_,i)=>({id:String(i),day:'2027-01-21',placeId:'p'}));const route=maps.dayRoute(entries,[place],'2027-01-21');
  assert.equal(route.stops.length,300);assert.equal(route.skipped.length,0);
  route.stops.forEach(stop=>{assert.ok(stop.leg.length<=2048);assert.equal(new URL(stop.leg).searchParams.has('waypoints'),false);});
});
test('provider session is inert until explicit start, handles disabled config, and bounds requests',async()=>{
  let starts=0,searches=0,details=0;const budget={maps:0,search:0,details:0};
  const session=new maps.ProviderSession(async()=>{starts++;return {search:async()=>{searches++;return Array.from({length:20},(_,i)=>({id:String(i)}));},detail:async()=>{details++;return {location:null};},dispose(){}};},budget);
  assert.equal(starts,0);assert.equal(await session.start({enabled:false}),null);assert.equal(starts,0);
  await session.start({enabled:true});assert.equal(starts,1);
  for(let i=0;i<10;i++)assert.equal((await session.request('search','가상')).length,5);
  await assert.rejects(session.request('search','한도'),/한도/);assert.equal(searches,10);
  for(let i=0;i<20;i++)await session.request('details','Synthetic');
  await assert.rejects(session.request('details','Synthetic'),/한도/);assert.equal(details,20);
  session.dispose();assert.equal(await session.request('search','가상'),null);
});
test('stale SDK and queries after dispose cannot mutate a switched trip or logout',async()=>{
  let complete,disposed=0;const session=new maps.ProviderSession(()=>new Promise(resolve=>{complete=resolve;}),{maps:0,search:0,details:0});
  const starting=session.start({enabled:true});session.dispose();complete({dispose(){disposed++;}});assert.equal(await starting,null);assert.equal(disposed,1);
  let reply;const active=new maps.ProviderSession(async()=>({search:()=>new Promise(resolve=>{reply=resolve;}),dispose(){disposed++;}}),{maps:0,search:0,details:0});
  await active.start({enabled:true});const query=active.request('search','가상');assert.equal(await active.request('search','중복'),null);active.dispose();reply([{id:'must-not-display'}]);assert.equal(await query,null);
});
test('offline and failed provider do not become closure or silently retry',async()=>{
  const context=moduleContext(),api=context.YeomoaMaps;let calls=0;const session=new api.ProviderSession(async()=>({detail:async()=>{calls++;throw new Error('DENIED');},dispose(){}}),{maps:0,search:0,details:0});
  await session.start({enabled:true});context.navigator.onLine=false;await assert.rejects(session.request('details','Synthetic'),/오프라인/);assert.equal(calls,0);
  context.navigator.onLine=true;await assert.rejects(session.request('details','Synthetic'),/DENIED/);assert.equal(calls,1);
  assert.match(api.statusLabel({}),/정보 없음/);assert.match(api.statusLabel({businessStatus:'CLOSED_TEMPORARILY'}),/임시 휴업/);assert.match(api.statusLabel({businessStatus:'CLOSED_PERMANENTLY'}),/폐업/);assert.match(api.statusLabel({businessStatus:'OPERATIONAL'}),/지금 영업 중인지는 확인하지/);
});
test('provider credits preserve text and safe links without executable HTML',()=>{
  const html=maps.creditsHtml({attributions:[{provider:'<script>bad</script>',providerURI:'javascript:alert(1)'},{provider:'Credits & Co',providerURI:'https://example.com/credits?q=a&b=c'}]});
  assert.ok(!html.includes('javascript:'));assert.ok(!html.includes('<script>'));assert.match(html,/&lt;script&gt;/);assert.match(html,/Credits &amp; Co/);assert.match(html,/noopener noreferrer/);
});
test('actual SDK adapter uses official APIs and minimal bounded fields with a controlled substitute',async()=>{
  const calls=[],scripts=[];let context;
  const point={lat:37,lng:127},pins=[],selected=[];
  class FakeMap {constructor(element,options){calls.push(['map',options]);}setCenter(location){calls.push(['center',location]);}setZoom(){}fitBounds(bounds){calls.push(['fit',bounds.points]);}}
  class Bounds {points=[];extend(location){this.points.push(location);}}
  class Marker {constructor(options){calls.push(['marker',options]);this.map=options.map;pins.push(this);}addListener(name,callback){calls.push(['listener',name]);this.click=callback;}}
  class Place {
    constructor(options){this.id=options.id;}
    static async searchByText(request){
      calls.push(['search',request]);
      if(request.textQuery==='거절')throw Error('DENIED');
      return {places:request.textQuery==='빈 결과'?[]:[{location:point},{location:{lat:38,lng:128}}]};
    }
    async fetchFields(request){calls.push(['detail',request]);if(this.id==='Fail')throw Error('DENIED');this.location=this.id==='NoCoords'?null:point;this.businessStatus='CLOSED_TEMPORARILY';}
  }
  const document={querySelector:()=>({nonce:'synthetic-nonce'}),createElement:()=>({}),head:{append(script){scripts.push(script);context.__yeomoaGoogleLoaded();}}};
  const libraries={maps:{Map:FakeMap},core:{LatLngBounds:Bounds},marker:{AdvancedMarkerElement:Marker},places:{Place}};
  context=moduleContext({document,google:{maps:{importLibrary:async name=>libraries[name],event:{clearInstanceListeners(){}}}}},source.replaceAll('/api/','/yeomoa/api/'));
  assert.equal(scripts.length,0);const session=new context.YeomoaMaps.ProviderSession(undefined,{maps:0,search:0,details:0});await session.start({enabled:true,browserKey:'synthetic-only',mapId:'synthetic-map'},{replaceChildren(){}},index=>selected.push(index));
  assert.equal(scripts.length,1);const url=new URL(scripts[0].src);assert.equal(url.origin,'https://maps.googleapis.com');assert.equal(url.pathname,'/maps/api/js');assert.equal(url.searchParams.get('loading'),'async');assert.equal(scripts[0].nonce,'synthetic-nonce');
  const detail=await session.request('details','Synthetic');
  const rows=await session.request('search','가상');
  assert.equal(calls.find(row=>row[0]==='search')[1].maxResultCount,5);assert.deepEqual(Array.from(calls.find(row=>row[0]==='detail')[1].fields),['location','businessStatus','attributions']);
  session.provider.display([{label:'직접 지은 이름',location:detail.location}]);session.provider.select(0);
  assert.equal(calls.filter(row=>row[0]==='center').length,2);assert.equal(calls.find(row=>row[0]==='marker')[1].title,'1번 직접 지은 이름');assert.equal(calls.find(row=>row[0]==='listener')[1],'click');
  session.provider.display(rows);
  assert.equal(pins[0].map,null);
  assert.deepEqual(calls.find(row=>row[0]==='fit')[1],rows.map(row=>row.location));
  pins[2].click();assert.deepEqual(selected,[1]);
  session.provider.display([{number:1,pinKey:'repeat',label:'수동 찻집',location:point},{number:4,pinKey:'repeat',label:'수동 찻집',location:point},{number:6,pinKey:'other',label:'다른 장소',location:{lat:38,lng:128}}]);
  assert.equal(pins.length,5);assert.equal(calls.filter(row=>row[0]==='marker').at(-2)[1].content.textContent,'1·4');
  assert.match(calls.filter(row=>row[0]==='marker').at(-2)[1].title,/1번 수동 찻집, 4번 수동 찻집/);
  session.provider.select(1);assert.equal(pins[3].zIndex,1000);assert.equal(pins[4].zIndex,0);
  pins[3].click();assert.deepEqual(selected,[1,0]);
  session.provider.display([1,4,12,30].map(number=>({number,pinKey:'many-visits',label:'재방문',location:point})));
  const repeatOptions=calls.filter(row=>row[0]==='marker').at(-1)[1];
  assert.equal(repeatOptions.content.textContent,'1 +3');assert.match(repeatOptions.title,/1번 재방문, 4번 재방문, 12번 재방문, 30번 재방문/);
  session.provider.display(await session.request('search','빈 결과'));
  assert.ok(pins.every(pin=>pin.map===null));
  await assert.rejects(session.request('search','거절'),/DENIED/);
  const day=await session.dayDetails(['Repeat','Repeat','Fail','NoCoords']);
  assert.equal(day.length,3);assert.equal(day[0].value.location,point);assert.equal(day[1].error,true);assert.equal(day[2].value.location,null);
  assert.ok(!JSON.stringify(calls).includes('openingHours'));session.dispose();
});

test('failed lookup and failed marker cleanup both leave a usable fallback',async()=>{
  class Element {
    handlers={};isConnected=true;
    addEventListener(type,listener){this.handlers[type]=listener;}
    append(){} before(){} closest(){return this;} querySelectorAll(){return [];}
    replaceChildren(){this.innerHTML='';}
  }
  const nodes=Object.fromEntries(['open','workspace','canvas','results','search','saved','policies','status'].map(k=>[k,new Element()]));
  const root=new Element();
  root.querySelector=selector=>nodes[selector.split('"')[1]];
  const context=moduleContext({document:{createElement:()=>new Element()}});
  let broken=false;
  const stop=context.YeomoaMaps.mount(root,{places:[],config:async()=>({enabled:true}),providerFactory:async()=>({
    async search(){throw null;},
    display(rows){assert.equal(rows.length,0);if(broken)throw Error('renderer unavailable');},
    dispose(){}
  })});
  await nodes.open.handlers.click();
  for(const fail of [false,true]){
    broken=fail;
    nodes.results.innerHTML='stale result';
    nodes.search.handlers.submit({preventDefault(){},target:{elements:{query:{value:'서울'}}}});
    await new Promise(setImmediate);
    assert.equal(nodes.results.innerHTML,'');
    assert.match(nodes.status.textContent,fail?/외부 길찾기/:/조회에 실패/);
    assert.equal(nodes.workspace.hidden,fail);
  }
  stop();
});

test('travel modes affect every leg and current origin, keep manual numbers and private data out',()=>{
  const entries=[{id:'a',day:'2027-01-21',placeId:'p',localTime:'23:50',durationMinutes:30,zone:'Asia/Seoul'}, {id:'free',day:'2027-01-21',title:'PRIVATE'}, {id:'again',day:'2027-01-21',placeId:'p'}];
  for(const mode of ['auto','walking','transit','driving','bicycling','invalid']){
    const route=maps.dayRoute(entries,[place],'2027-01-21',mode);
    assert.deepEqual(Array.from(route.stops,row=>row.number),[1,3]);
    for(const stop of route.stops)for(const url of [stop.leg,stop.current]){
      assert.equal(new URL(url).searchParams.get('travelmode'),['auto','invalid'].includes(mode)?null:mode);
      assert.ok(!url.includes('PRIVATE'));assert.ok(url.length<=2048);
    }
    assert.equal(new URL(route.stops[1].current).searchParams.has('origin'),false);
  }
  const html=maps.routeHtml(maps.dayRoute(entries,[place],'2027-01-21'),'2027-01-21');
  assert.match(html,/23:50 · 30분 · Asia\/Seoul/);assert.match(html,/2번 · 장소가 없는 독립 일정/);assert.match(html,/3\. /);
});
const plan=(id,day,localTime,durationMinutes=60,zone='Asia/Seoul')=>({id,title:id,day,localTime,durationMinutes,zone});
test('unique time resolution rejects absent/invalid zones, DST gaps and folds without browser guesses',()=>{
  assert.equal(maps.uniqueInstant('2027-01-21T12:00','Asia/Seoul'),Date.parse('2027-01-21T03:00Z'));
  assert.equal(maps.uniqueInstant('2027-01-21T12:00',null),null);
  assert.equal(maps.uniqueInstant('2027-01-21T12:00','Bad/Zone'),null);
  assert.equal(maps.uniqueInstant('2027-11-07T01:30','America/New_York'),null);
  assert.equal(maps.uniqueInstant('2027-03-14T02:30','America/New_York'),null);
  assert.equal(maps.uniqueInstant('2027-11-07T03:30','America/New_York'),Date.parse('2027-11-07T08:30Z'));
  assert.notEqual(maps.uniqueInstant('0001-01-01T12:00','UTC'),null);
  assert.equal(maps.uniqueInstant('2027-01-21T12:00:30','Asia/Kathmandu'),Date.parse('2027-01-21T06:15:30Z'));
  assert.equal(maps.uniqueInstant('1900-01-01T12:00','Asia/Seoul'),Date.parse('1900-01-01T03:32:08Z'));
});
test('guidance keeps adjacent intervals clear, reports overlaps and manual reverse order without mutation',()=>{
  const day='2027-01-21',rows=[plan('first',day,'09:00'),plan('adjacent',day,'10:00'),plan('overlap',day,'09:30')],original=JSON.stringify(rows);
  const {notices}=maps.scheduleGuidance(rows,[],day);
  assert.equal(notices.filter(row=>row.kind==='overlap').length,2);
  assert.ok(!notices.some(row=>row.kind==='overlap'&&row.a.id==='first'&&row.b.id==='adjacent'));
  assert.equal(notices.filter(row=>row.kind==='order').length,1);assert.equal(JSON.stringify(rows),original);
  const html=maps.guidanceHtml({notices,uncertain:[]},id=>'#trip/t/schedule/'+id,id=>'#trip/t/bookings/'+id);
  assert.match(html,/#trip\/t\/schedule\/overlap/);assert.match(html,/2027-01-21 09:30/);
});
test('midnight spill, next-day adjacency, same-time points and zones use real calendar boundaries',()=>{
  const rows=[plan('late','2027-01-21','23:30',60),plan('early','2027-01-22','00:10',20),plan('boundary','2027-01-22','00:30',30)];
  const result=maps.scheduleGuidance(rows,[],'2027-01-22');assert.equal(result.notices.length,1);assert.equal(result.notices[0].a.id,'late');
  assert.equal(maps.scheduleGuidance([plan('a','2027-01-21','00:00',1440),plan('b','2027-01-22','00:00')],[],'2027-01-22').notices.length,0);
  assert.equal(maps.scheduleGuidance([plan('a','2027-01-21','09:00',null),plan('b','2027-01-21','09:00',null)],[],'2027-01-21').notices.length,1);
  assert.equal(maps.scheduleGuidance([plan('a','2027-01-21','09:00',60),plan('b','2027-01-21','09:30',60,'UTC')],[],'2027-01-21').notices.length,0);
});
test('fixed reservation endpoints, occupied transport, cancellation, untimed and ambiguous times',()=>{
  const day='2027-01-21',rows=[plan('activity',day,'10:00',60)];
  const base={id:'r',title:'PRIVATE booking',type:'stay',bookingStatus:'confirmed',startLocal:day+'T10:30',startZone:'Asia/Seoul',endLocal:'2027-01-22T10:30',endZone:'Asia/Seoul'};
  assert.equal(maps.scheduleGuidance(rows,[base],day).notices.length,1);
  assert.equal(maps.scheduleGuidance(rows,[{...base,startLocal:day+'T09:00'}],day).notices.length,0);
  assert.equal(maps.scheduleGuidance(rows,[{...base,type:'flight',startLocal:day+'T09:00'}],day).notices.length,1);
  assert.equal(maps.scheduleGuidance(rows,[{...base,bookingStatus:'cancelled'}],day).notices.length,0);
  assert.equal(maps.scheduleGuidance(rows,[{...base,startLocal:null,endLocal:null}],day).notices.length,0);
  assert.equal(maps.scheduleGuidance([plan('fold','2027-11-07','01:30',60,'America/New_York'),plan('missing','2027-11-07','01:30',60,null)],[],'2027-11-07').uncertain.length,2);
});
function booking(id,type,startLocal,endLocal=null) {
  return {id,title:id,type,bookingStatus:'confirmed',startLocal,endLocal,startZone:'Asia/Seoul',endZone:'Asia/Seoul'};
}
test('overlapping tours without manual plans link to both bookings once',()=>{
  const day='2027-01-21';
  const first=booking('first','tour',day+'T09:00',day+'T11:00');
  const second=booking('second','tour',day+'T10:00',day+'T12:00');
  const result=maps.scheduleGuidance([],[first,second],day);
  assert.equal(result.notices.length,1);
  assert.equal(result.notices[0].kind,'overlap');
  const html=maps.guidanceHtml(result,()=>assert.fail('unexpected plan link'),id=>'#trip/t/bookings/'+id);
  assert.match(html,/href="#trip\/t\/bookings\/first"/);
  assert.match(html,/href="#trip\/t\/bookings\/second"/);
  assert.equal(maps.scheduleGuidance([],[first,second],'2027-01-22').notices.length,0);
  assert.equal(maps.scheduleGuidance([],[first,{...second,bookingStatus:'cancelled'}],day).notices.length,0);
  assert.equal(maps.scheduleGuidance([],[first,{...second,startLocal:day+'T11:00'}],day).notices.length,0);
});
test('transport conflicts with check-in during the ride but not at arrival or throughout a stay',()=>{
  const day='2027-01-21';
  const ride=booking('rail','transport',day+'T09:00',day+'T11:00');
  const checkIn=booking('hotel','stay',day+'T10:00');
  const conflicts=stay=>maps.scheduleGuidance([],[ride,stay],day).notices.length;
  assert.equal(conflicts(checkIn),1);
  assert.equal(conflicts({...checkIn,startLocal:day+'T11:00'}),0);
  assert.equal(conflicts({...checkIn,startZone:null}),0);
  assert.equal(conflicts(booking('hotel','stay',day+'T08:00',day+'T12:00')),0);
  assert.equal(conflicts(booking('hotel','stay',null,day+'T10:00')),1);
});
test('one booking cannot conflict with itself, and distinct points can coincide across time zones',()=>{
  const day='2027-01-21';
  const point=booking('single','other',day+'T00:15',day+'T00:15');
  assert.equal(maps.scheduleGuidance([],[point],day).notices.length,0);
  const previous={...booking('transfer','transport','2027-01-20T15:15'),startZone:'UTC'};
  assert.equal(maps.scheduleGuidance([],[{...point,endLocal:null},previous],day).notices.length,1);
});
test('day details dedupe, explicit five-ID groups, partial failures and no implicit repeated work',async()=>{
  const calls=[],budget={maps:0,search:0,details:0};
  const session=new maps.ProviderSession(async()=>({detail:async id=>{calls.push(id);if(id==='Fail')throw Error('denied');return {location:id==='NoCoords'?null:{lat:1,lng:2}};},dispose(){}}),budget);
  await session.start({enabled:true});assert.equal(calls.length,0);
  const rows=await session.dayDetails(['Repeat','Repeat','Fail','NoCoords']);assert.equal(rows.length,3);assert.equal(budget.details,3);
  assert.deepEqual(calls,['Repeat','Fail','NoCoords']);assert.equal(rows[1].error,true);assert.equal(rows[2].value.location,null);
  await assert.rejects(session.dayDetails(['a','b','c','d','e','f']),/最大|최대/);assert.equal(calls.length,3);
  await new Promise(setImmediate);assert.equal(calls.length,3);
  budget.details=19;await assert.rejects(session.dayDetails(['a','b']),/한도/);assert.equal(budget.details,19);
  await session.dayDetails(['Fail']);assert.equal(budget.details,20);await assert.rejects(session.dayDetails(['a']),/한도/);
});
test('pending day lookup is fenced and stops its group on date/trip/logout disposal',async()=>{
  let complete;const calls=[],budget={maps:0,search:0,details:0};
  const old=new maps.ProviderSession(async()=>({detail:id=>{calls.push(id);return new Promise(resolve=>{complete=resolve;});},dispose(){}}),budget);
  await old.start({enabled:true});const pending=old.dayDetails(['one','two']);assert.equal(await old.dayDetails(['three']),null);
  old.dispose();assert.equal(await pending,null);assert.equal(old.busy,false);complete({location:{lat:1,lng:1}});assert.deepEqual(calls,['one']);assert.equal(budget.details,1);
  const next=new maps.ProviderSession(async()=>({detail:async()=>({location:null}),dispose(){throw Error('broken cleanup');}}),budget);
  await next.start({enabled:true});assert.equal(budget.details,1);next.dispose();assert.equal(next.provider,null);
});

test('failed map starts still consume the shared tab map allowance',async()=>{
  const budget={maps:0,search:0,details:0};let calls=0;
  const session=new maps.ProviderSession(async()=>{calls++;throw Error('synthetic denied');},budget);
  for(let i=0;i<3;i++)await assert.rejects(session.start({enabled:true}),/denied/);
  assert.equal(budget.maps,3);await assert.rejects(session.start({enabled:true}),/한도/);assert.equal(calls,3);
});

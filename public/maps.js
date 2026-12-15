/* Maps URLs are keyless. The optional SDK is loaded only by an explicit action. */
(() => {
  'use strict';
  const MAX_URL=2048, SEARCH_LIMIT=5, DAY_GROUP=5;
  const travelModes={auto:'자동',walking:'도보',transit:'대중교통',driving:'자동차',bicycling:'자전거'};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,255}$/.test(id);
  const query=place=>[place.name,place.address].filter(Boolean).join(' ');
  function mapsUrl(action,params) {
    const url=new URL('https://www.google.com/maps/'+action+'/');
    url.searchParams.set('api','1');
    for(const [key,value] of Object.entries(params))if(value)url.searchParams.set(key,value);
    return url.href.length<=MAX_URL?url.href:null;
  }
  function searchUrl(place) {return mapsUrl('search',{query:query(place),query_place_id:validId(place.googlePlaceId)?place.googlePlaceId:null});}
  function directionsUrl(place,origin,mode='auto') {
    return mapsUrl('dir',{destination:query(place),destination_place_id:validId(place.googlePlaceId)?place.googlePlaceId:null,origin:origin?query(origin):null,origin_place_id:origin&&validId(origin.googlePlaceId)?origin.googlePlaceId:null,travelmode:mode!=='auto'&&Object.hasOwn(travelModes,mode)?mode:null});
  }
  function dayRoute(entries,places,day,mode='auto') {
    const byId=new Map(places.map(place=>[place.id,place])),stops=[],skipped=[];
    for(const [index,entry] of entries.filter(entry=>entry.day===day).entries()) {
      const place=entry.placeId&&!entry.placeDeleted?byId.get(entry.placeId):null;
      if(!place){skipped.push({id:entry.id,number:index+1,reason:entry.placeId?'삭제되었거나 열 수 없는 장소':'장소가 없는 독립 일정'});continue;}
      const previous=stops.at(-1)?.place;
      stops.push({entryId:entry.id,number:index+1,entry,place,search:searchUrl(place),current:directionsUrl(place,null,mode),leg:directionsUrl(place,previous,mode)});
    }
    return {stops,skipped};
  }
  function external(url,label) {return url?`<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:'<span class="hint">링크가 2,048자를 넘어요. 장소 이름·주소를 짧게 하거나 Maps에서 직접 입력해 주세요.</span>';}
  function placeLinks(place) {return `<div class="maps-links">${external(searchUrl(place),'Google Maps에서 보기')}${external(directionsUrl(place),'현재 위치에서 길찾기')}</div>`;}
  function timeLabel(entry) {
    return `${entry.localTime||'시각 미정'}${entry.durationMinutes?` · ${entry.durationMinutes}분`:''}${entry.zone?` · ${entry.zone}`:''}`;
  }
  function routeHtml(route,day,mode='auto') {
    return `<details class="day-route panel"><summary>${esc(day)} · 하루 동선 보기 <strong>${route.stops.length}곳</strong></summary><label class="route-mode">구간 이동 방식<select data-route-mode>${Object.entries(travelModes).map(([value,label])=>`<option value="${value}" ${value===mode?'selected':''}>${label}</option>`).join('')}</select></label><p class="hint">번호는 직접 정한 일정 순서예요. 첫 장소는 Maps의 현재 위치, 이후는 직전 유효 장소에서 출발해요. 실제 경로·이동 방식의 지원 여부·위치 권한은 Maps에서 확인하세요.</p>${route.stops.length?`<ol class="route-legs">${route.stops.map((stop,i)=>`<li value="${stop.number}"><strong>${stop.number}. ${esc(stop.place.name)}</strong><small>${esc(timeLabel(stop.entry))}</small><span>${i?`${esc(route.stops[i-1].place.name)} → ${esc(stop.place.name)}`:'Maps의 현재 위치에서 출발'}</span>${external(stop.leg,i?'이 구간 길찾기':'첫 장소로 길찾기')}${i?external(stop.current,'현재 위치에서 다시 출발'):''}</li>`).join('')}</ol>`:'<p>길찾기할 저장 장소가 없어요. 일정에 저장한 장소를 연결해 주세요. 고정 예약은 자동으로 장소로 바꾸지 않아요.</p>'}${route.skipped.length?`<ul class="hint route-skipped">${route.skipped.map(row=>`<li>${row.number}번 · ${row.reason} · 길찾기 제외</li>`).join('')}</ul>`:''}<p class="hint">직접 정한 순서와 같은 장소의 반복 방문을 유지해요. 제외 항목·예약 내용은 전송하지 않아요. 이동 시간·거리·실시간 영업·최적 경로·오프라인 지도를 제공하지 않아요.</p></details>`;
  }
  function statusLabel(place) {
    return ({OPERATIONAL:'영업 장소 · 지금 영업 중인지는 확인하지 않아요',CLOSED_TEMPORARILY:'임시 휴업으로 표시됨',CLOSED_PERMANENTLY:'폐업으로 표시됨',FUTURE_OPENING:'개업 예정으로 표시됨'})[place.businessStatus]||'영업 상태 정보 없음';
  }
  // Resolve only a unique instant. A missing zone, gap or repeated DST wall time
  // must never inherit the browser zone or an arbitrary offset.
  function uniqueInstant(local,zone) {
    if(!zone||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d)?$/.test(local||''))return null;
    try {
      const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
      const parts=ms=>Object.fromEntries(format.formatToParts(ms).map(row=>[row.type,row.value]));
      const wall=fields=>{const d=new Date(0);d.setUTCFullYear(Number(fields.year),Number(fields.month)-1,Number(fields.day));d.setUTCHours(Number(fields.hour),Number(fields.minute),Number(fields.second||0),0);return d.getTime();};
      const expected=local.length===16?local+':00':local;
      const base=wall({year:local.slice(0,4),month:local.slice(5,7),day:local.slice(8,10),hour:local.slice(11,13),minute:local.slice(14,16),second:local.slice(17,19)}),offsets=new Set(),matches=[];
      for(let hours=-36;hours<=36;hours+=6){const sample=base+hours*3600000;offsets.add(wall(parts(sample))-sample);}
      for(const offset of offsets){const candidate=base-offset,p=parts(candidate);if(`${p.year.padStart(4,'0')}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`===expected)matches.push(candidate);}
      return matches.length===1?matches[0]:null;
    }catch{return null;}
  }
  function scheduleGuidance(entries,reservations,day) {
    const notices=[],uncertain=[];
    const plans=entries.map(row=>{
      const start=row.localTime?uniqueInstant(`${row.day}T${row.localTime}`,row.zone):null;
      if(row.day===day&&row.localTime&&start===null)uncertain.push(row.id);
      return {id:row.id,title:row.title,detail:`${row.day} ${timeLabel(row)}`,day:row.day,start,end:start===null?null:start+(row.durationMinutes||0)*60000,reservation:false};
    });
    const fixed=[];
    for(const row of reservations.filter(row=>row.bookingStatus!=='cancelled')){
      const start=uniqueInstant(row.startLocal,row.startZone),end=uniqueInstant(row.endLocal,row.endZone);
      // A stay is not continuous occupied activity; its check-in/out endpoints matter.
      if(['flight','transport','tour'].includes(row.type)&&start!==null&&end!==null&&end>start)fixed.push({id:row.id,title:row.title,detail:`${row.startLocal} (${row.startZone}) → ${row.endLocal} (${row.endZone})`,start,end,day:row.startLocal.slice(0,10),endDay:row.endLocal.slice(0,10),reservation:true});
      else for(const edge of ['start','end']){const local=row[edge+'Local'];if(!local)continue;const instant=uniqueInstant(local,row[edge+'Zone']);if(instant===null){if(local.slice(0,10)===day)uncertain.push(row.id);continue;}fixed.push({id:row.id,title:`${row.title} · ${edge==='start'?'시작/출발':'종료/도착'}`,detail:`${local} (${row[edge+'Zone']})`,start:instant,end:instant,day:local.slice(0,10),reservation:true});}
    }
    const timed=[...plans.filter(row=>row.start!==null),...fixed];
    const overlaps=(a,b)=>a.start===a.end&&b.start===b.end?a.start===b.start:a.start===a.end?b.start<=a.start&&a.start<b.end:b.start===b.end?a.start<=b.start&&b.start<a.end:Math.max(a.start,b.start)<Math.min(a.end,b.end);
    for(let i=0;i<timed.length;i++)for(let j=i+1;j<timed.length;j++){
      const a=timed[i],b=timed[j];
      if(a.reservation && b.reservation && a.id===b.id)continue;
      if(a.day!==day && a.endDay!==day && b.day!==day && b.endDay!==day)continue;
      if(overlaps(a,b))notices.push({kind:'overlap',a,b,text:`시간 겹침 · ${a.title} / ${b.title}. 시각·소요 시간을 확인하세요.`});
    }
    let previous;
    for(const row of plans.filter(row=>row.day===day&&row.start!==null)){if(previous&&row.start<previous.start)notices.push({kind:'order',a:previous,b:row,text:`순서 확인 · ${row.title}의 시작이 앞선 ${previous.title}보다 빨라요. 시각 또는 수동 순서를 확인하세요.`});previous=row;}
    return {notices,uncertain:[...new Set(uncertain)]};
  }
  function guidanceHtml(guidance,entryHref,reservationHref) {
    const href=row=>row.reservation?reservationHref(row.id):entryHref(row.id);
    return `<details class="schedule-guidance panel" ${guidance.notices.length?'open':''}><summary>시간 확인 <strong>${guidance.notices.length}건</strong></summary><p class="hint">저장을 막지 않는 참고 안내예요. 이동 시간은 계산하지 않아요. 시각·타임존이 확실한 일정만 비교하며, 소요 시간이 없으면 시작 시점만 확인해요. 숙소·기타 예약은 양 끝 시각만 비교해요.</p>${guidance.notices.length?`<ul>${guidance.notices.slice(0,20).map(row=>`<li>${esc(row.text)}<small>${esc(row.a.detail)} / ${esc(row.b.detail)}</small> <a class="text-link" href="${esc(href(row.a))}">첫 항목 확인</a> · <a class="text-link" href="${esc(href(row.b))}">다음 항목 확인</a></li>`).join('')}</ul>`:'<p>확인 가능한 항목 사이에서 겹침·역순을 찾지 못했어요.</p>'}<p class="hint">${guidance.notices.length>20?'앞 20건을 표시해요. 시각을 수정한 뒤 나머지를 확인하세요. ':''}취소·시각 미정 예약은 비교하지 않아요. 타임존 누락·DST 중복/존재하지 않는 시각은 추정하지 않아요.${guidance.uncertain.length?` ${guidance.uncertain.length}개 항목은 시각을 비교할 수 없어요. 원래 현지 날짜·시각과 타임존을 확인하세요.`:''}</p></details>`;
  }
  function safeCreditUrl(value) {try {const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}}
  function creditsHtml(place) {
    return (place.attributions||[]).map(credit=>`<span>${safeCreditUrl(credit.providerURI)?external(safeCreditUrl(credit.providerURI),credit.provider||'정보 제공자'):esc(credit.provider||'정보 제공자')}</span>`).join(' ');
  }
  let sdkPromise;
  const authListeners=new Set();
  function loadSdk(config) {
    if(sdkPromise)return sdkPromise;
    sdkPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');let timer;
      const fail=()=>{clearTimeout(timer);reject(new Error('지도를 불러오지 못했어요. 차단·인증·할당량 또는 연결 상태를 확인하고 목록을 이용해 주세요.'));};
      globalThis.gm_authFailure=()=>{fail();for(const listener of authListeners)listener();};
      globalThis.__yeomoaGoogleLoaded=()=>{clearTimeout(timer);resolve(globalThis.google);delete globalThis.__yeomoaGoogleLoaded;};
      // The private gateway rewrites literal /api/ in local scripts; keep the SDK path separate.
      const url=new URL('https://maps.googleapis.com/maps/'+'api/js');
      for(const [key,value] of Object.entries({key:config.browserKey,v:'quarterly',loading:'async',libraries:'marker,places',language:'ko',callback:'__yeomoaGoogleLoaded',auth_referrer_policy:'origin'}))url.searchParams.set(key,value);
      script.src=url.href;script.async=true;script.referrerPolicy='origin';script.nonce=document.querySelector('script[nonce]')?.nonce||'';
      script.onerror=fail;timer=setTimeout(fail,20000);document.head.append(script);
    });
    return sdkPromise;
  }
  async function googleProvider(config,element,onSelect,isCurrent) {
    const google=await loadSdk(config);
    if(!isCurrent())return null;
    const [{Map},{LatLngBounds},{AdvancedMarkerElement},{Place}]=await Promise.all(
      ['maps','core','marker','places'].map(name=>google.maps.importLibrary(name))
    );
    if(!isCurrent())return null;
    const map=new Map(element,{mapId:config.mapId,center:{lat:20,lng:0},zoom:2,streetViewControl:false,mapTypeControl:false,fullscreenControl:false,clickableIcons:false});
    let markers=[],displayed=[],groups=[];
    return {
      async search(textQuery) {return (await Place.searchByText({textQuery,fields:['id','displayName','formattedAddress','location','businessStatus','attributions'],maxResultCount:SEARCH_LIMIT})).places;},
      async detail(id) {const place=new Place({id});await place.fetchFields({fields:['location','businessStatus','attributions']});return place;},
      display(rows) {
        displayed=rows;
        markers.forEach(marker=>{marker.map=null;});markers=[];
        groups=[];
        if(!rows.length)return;
        const bounds=new LatLngBounds();
        rows.forEach((row,index)=>{
          if(!row.location)return;
          const key=row.pinKey||index;let group=groups.find(group=>group.key===key);
          if(!group){group={key,indices:[],numbers:[],labels:[],location:row.location};groups.push(group);}
          group.indices.push(index);group.numbers.push(row.number||index+1);group.labels.push(row.label);
        });
        groups.forEach(group=>{
          const badge=document.createElement('span');badge.className='map-number';badge.textContent=group.numbers.length>3?`${group.numbers[0]} +${group.numbers.length-1}`:group.numbers.join('·');
          const title=group.numbers.map((number,i)=>`${number}번 ${group.labels[i]}`).join(', ');
          const marker=new AdvancedMarkerElement({map,position:group.location,title,content:badge});
          marker.addListener('click',()=>onSelect(group.indices[0]));group.marker=marker;group.badge=badge;markers.push(marker);bounds.extend(group.location);
        });
        if(markers.length===1){map.setCenter(rows.find(row=>row.location).location);map.setZoom(15);}else if(markers.length>1)map.fitBounds(bounds,40);
      },
      select(index) {groups.forEach(group=>{const selected=group.indices.includes(index);group.badge.classList?.toggle('is-selected',selected);group.marker.zIndex=selected?1000:0;});if(displayed[index]?.location)map.setCenter(displayed[index].location);},
      dispose() {markers.forEach(marker=>{marker.map=null;});markers=[];google.maps.event.clearInstanceListeners(map);element.replaceChildren();},
    };
  }
  const usage={maps:0,search:0,details:0};
  const caps={maps:3,search:10,details:20};
  // A lifecycle token fences SDK work that cannot be cancelled on trip/day/logout changes.
  class ProviderSession {
    constructor(providerFactory=googleProvider,budget=usage) {this.factory=providerFactory;this.usage=budget;this.generation=0;this.provider=null;this.disposed=false;this.busy=false;}
    async start(config,element,onSelect) {
      if(this.disposed)return null;
      if(!config.enabled)return null;
      this.consume('maps');const generation=this.generation;
      const provider=await this.factory(config,element,onSelect,()=>!this.disposed&&generation===this.generation);
      if(!provider)return null;
      if(this.disposed||generation!==this.generation){provider.dispose();return null;}
      this.provider=provider;return provider;
    }
    consume(kind) {if(this.usage[kind]>=caps[kind])throw new Error('이 탭의 요청 한도에 도달했어요. 저장 목록과 외부 길찾기를 이용해 주세요.');this.usage[kind]++;}
    async response(operation) {
      let timer;
      try {return await Promise.race([operation,new Promise((resolve,reject)=>{
        this.cancelRequest=()=>resolve(null);
        timer=setTimeout(()=>reject(new Error('응답 시간이 초과되었어요. 자동 재시도하지 않아요. 목록을 이용해 주세요.')),12000);
      })]);}finally{clearTimeout(timer);this.cancelRequest=null;}
    }
    async request(kind,value) {
      if(this.disposed||!this.provider||this.busy)return null;
      if(globalThis.navigator?.onLine===false)throw new Error('오프라인이에요. 저장한 목록을 이용하고 연결 후 다시 선택해 주세요.');
      this.consume(kind);this.busy=true;const generation=++this.generation;
      try {
        const result=await this.response(kind==='search'?this.provider.search(value):this.provider.detail(value));
        if(this.disposed||generation!==this.generation)return null;
        return kind==='search'?result.slice(0,SEARCH_LIMIT):result;
      }finally{this.busy=false;}
    }
    async dayDetails(ids) {
      if(this.disposed||!this.provider||this.busy)return null;
      if(globalThis.navigator?.onLine===false)throw new Error('오프라인이에요. 저장한 목록을 이용하고 연결 후 다시 선택해 주세요.');
      const unique=[...new Set(ids)];
      if(unique.length>DAY_GROUP||unique.some(id=>!validId(id)))throw new Error('하루 조회는 연결한 장소 최대 5곳씩만 가능해요.');
      if(unique.length>caps.details-this.usage.details)throw new Error('이 탭의 장소 조회 한도가 부족해요. 저장 목록과 외부 길찾기를 이용해 주세요.');
      this.busy=true;const generation=++this.generation,rows=[];
      try {
        for(const id of unique){
          if(this.disposed||generation!==this.generation)return null;
          this.consume('details');
          try {const value=await this.response(this.provider.detail(id));if(this.disposed||generation!==this.generation)return null;rows.push({id,value});}
          catch {rows.push({id,error:true});}
        }
        return this.disposed||generation!==this.generation?null:rows;
      }finally{this.busy=false;}
    }
    dispose(){this.disposed=true;this.generation++;this.cancelRequest?.();try{this.provider?.dispose();}catch{/* The caller still removes the detached canvas and result DOM. */}finally{this.provider=null;}}
  }
  function mount(element,{places,day,entries=[],canWrite,config,onLink,providerFactory}) {
    const session=new ProviderSession(providerFactory),alive=()=>!session.disposed&&element.isConnected;
    element.innerHTML=`<div class="section-heading"><div><span class="section-kicker">MAPS, WHEN YOU NEED IT</span><h2>지도에서 장소 연결</h2></div><button type="button" class="secondary" data-map="open">Google 지도 열기</button></div><p class="hint">지도를 열면 Google에 접속 정보와 지도 영역이, 검색·조회 시 검색어나 장소 ID가 전송돼요. 외부 길찾기에는 장소명과 주소도 포함돼요. 지도를 열지 않아도 직접 입력할 수 있어요. <a class="text-link" href="https://yeomoa-policy.gladbug33.chatgpt.site/privacy/#maps" target="_blank" rel="noopener noreferrer">전송 정보 확인</a></p><p role="status" data-map="status">지도는 아직 열지 않았어요. 저장 목록과 길찾기를 바로 사용할 수 있어요.</p><div data-map="workspace" hidden><p data-map="policies"></p><div class="interactive-map" data-map="canvas" role="region" aria-label="Google 지도 · 목록으로도 장소 선택 가능"></div><form data-map="search"><label>Google 장소 검색<input name="query" type="search" minlength="2" maxlength="100" required placeholder="장소 이름과 도시를 직접 입력" autocomplete="off"></label><button class="secondary" type="submit">검색 · 최대 5곳</button></form><label>저장 장소를 지도에서 선택 · 최대 50곳<select data-map="saved"><option value="">장소를 선택하면 1회 조회해요</option>${places.filter(row=>validId(row.googlePlaceId)).slice(0,50).map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('')}</select></label><p class="hint">${day?`${esc(day)} 일정 순서는 아래에 표시해요. `:''}연결한 장소만 선택 조회해요. 나머지는 저장 목록에서 찾을 수 있어요.</p><div data-map="results"></div><p class="hint">Google Maps 제공 · 지도 안의 Google 로고·저작권 표시는 유지하세요. 조회한 시점의 정보이며 최신 영업시간·정기 휴무·이전 여부는 확인하지 않아요. 저장한 위치를 자동 교체하지 않아요.</p></div>`;
    const get=name=>element.querySelector(`[data-map="${name}"]`),status=message=>{if(alive())get('status').textContent=message;};
    function placeOptions(select,rows,placeholder) {select.innerHTML=`<option value="">${esc(placeholder)}</option>`+rows.slice(0,50).map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('');}
    function addPlaceFilter(select,rows,placeholder) {
      const label=document.createElement('label');label.textContent='연결할 저장 장소 찾기 · 이름/주소';
      const input=document.createElement('input');input.type='search';input.maxLength=200;input.placeholder='50곳보다 많으면 여기서 좁혀 보세요';label.append(input);select.closest('label').before(label);
      input.addEventListener('input',()=>{const query=input.value.trim().toLocaleLowerCase('ko-KR');placeOptions(select,rows.filter(row=>[row.name,row.address||''].some(value=>value.toLocaleLowerCase('ko-KR').includes(query))),placeholder);});
    }
    addPlaceFilter(get('saved'),places.filter(row=>validId(row.googlePlaceId)),'장소를 선택하면 1회 조회해요');
    const authFailure=()=>{if(alive()){session.dispose();get('workspace').hidden=true;get('status').textContent='Google 인증·할당량 오류로 지도를 닫았어요. 저장 목록과 외부 길찾기를 이용해 주세요.';}};
    authListeners.add(authFailure);
    let results=[],selected=-1,daySelection=null;
    const route=dayRoute(entries,places,day),dayIds=[...new Set(route.stops.map(stop=>stop.place.googlePlaceId).filter(validId))],dayResults=new Map();
    function dayPlan() {const remaining=dayIds.filter(id=>!dayResults.has(id)),count=Math.min(DAY_GROUP,remaining.length,Math.max(0,caps.details-session.usage.details));return {remaining,count};}
    function updateDayButton() {
      if(!day)return;const {remaining,count}=dayPlan();
      get('day-budget').textContent=`연결한 서로 다른 Place ID ${dayIds.length}개 · 아직 조회하지 않은 ID ${remaining.length}개 · 이 탭 조회 잔여 ${caps.details-session.usage.details}회. 반복 방문은 한 번만 조회해요. 실패도 차감하며 자동 재시도하지 않아요.`;
      get('day-show').textContent=count?`하루 장소 표시 · 이번 ${count}회 조회`:remaining.length?'하루 조회 한도 소진':'하루 결과 다시 표시 · 추가 조회 없음';
      get('day-show').disabled=remaining.length>0&&!count;
    }
    if(day){
      const box=document.createElement('section');box.className='day-map-controls';
      box.innerHTML=`<h3>${esc(day)} · 하루 장소 함께 보기</h3><p class="hint" data-map="day-budget"></p><button type="button" class="secondary" data-map="day-show"></button><p class="hint">한 번에 최대 ${DAY_GROUP}곳만 조회해요. 남은 묶음도 다시 눌러야 조회해요. 지도에는 성공한 위치만 핀으로 표시하고 경로 선은 그리지 않아요. 연결하지 않은 장소는 외부 길찾기를 이용하세요.</p>`;
      get('search').before(box);updateDayButton();
    }
    const select=index=>{if(!alive())return;if(daySelection){daySelection(index);return;}selected=index;session.provider?.select?.(index);get('results').querySelector(`[data-result="${index}"]`)?.focus();get('results').querySelectorAll('[data-result]').forEach((button,i)=>button.setAttribute('aria-pressed',String(index===i)));};
    function displayDay() {
      results=[];selected=-1;
      const pins=route.stops.filter(stop=>dayResults.get(stop.place.googlePlaceId)?.value?.location);
      session.provider.display(pins.map(stop=>({location:dayResults.get(stop.place.googlePlaceId).value.location,label:stop.place.name,number:stop.number,pinKey:stop.place.googlePlaceId})));
      daySelection=index=>{
        const stop=pins[index];if(!stop)return;session.provider?.select?.(index);
        const numbers=pins.filter(row=>row.place.googlePlaceId===stop.place.googlePlaceId).map(row=>row.number);
        get('results').querySelectorAll('[data-day-stop]').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.dayStop)===stop.number)));
        get('results').querySelector(`[data-day-stop="${stop.number}"]`)?.focus();
        status(`${stop.number}번 ${stop.place.name} 선택 · 같은 핀의 방문 번호 ${numbers.join(', ')}번. 목록에서 각 방문을 선택할 수 있어요.`);
      };
      const successful=route.stops.filter(stop=>dayResults.get(stop.place.googlePlaceId)?.value?.location).length,failed=[...dayResults.values()].filter(row=>row.error).length;
      get('results').innerHTML=`<h3>${esc(day)} · 수동 순서</h3><p class="hint">Google Maps · ${new Date().toLocaleTimeString('ko-KR')} 조회 · 위치 표시 ${successful}개 방문 · 조회 실패 ${failed}개 ID</p><ol class="google-results day-map-results">${route.stops.map(stop=>{
        const linked=validId(stop.place.googlePlaceId),result=dayResults.get(stop.place.googlePlaceId),value=result?.value,index=pins.indexOf(stop);
        const message=!linked?'Google 연결 없음 · 묶음 조회 제외':!result?'아직 조회하지 않았어요':result.error?'조회 실패 · 자동 재시도 없음':!value?.location?'조회 성공 · 지도 위치 정보 없음':'위치 표시 성공';
        const repeats=route.stops.filter(row=>linked&&row.place.googlePlaceId===stop.place.googlePlaceId).map(row=>row.number);
        return `<li><button type="button" class="secondary" data-day-stop="${stop.number}" data-pin-index="${index}" aria-pressed="false" ${index<0?'disabled':''}>${stop.number}. ${esc(stop.place.name)}</button><small>${esc(timeLabel(stop.entry))}</small><p>${esc(stop.place.address||'직접 입력한 주소 없음')}</p><p>${message}${repeats.length>1?` · 같은 장소 방문 ${repeats.join(', ')}번`:''}</p>${value?`<p>${esc(statusLabel(value))}</p><div class="provider-credits">${creditsHtml(value)}</div>`:''}</li>`;
      }).join('')}</ol>${route.stops.length?'':'<p>표시할 저장 장소가 없어요.</p>'}${route.skipped.length?`<ul class="hint">${route.skipped.map(row=>`<li>${row.number}번 · ${row.reason} · 지도 제외</li>`).join('')}</ul>`:''}`;
      get('results').querySelectorAll('[data-day-stop]').forEach(button=>button.addEventListener('click',()=>daySelection(Number(button.dataset.pinIndex))));
      status(`${day} 하루 장소 · 위치 표시 ${successful}개 방문 · 조회 실패 ${failed}개 ID. 연결 없음·위치 없음·미조회는 목록에서 확인하세요.`);
    }
    function display(rows,saved) {
      daySelection=null;results=rows;selected=-1;
      session.provider.display(rows.map((row,index)=>({location:row.location,label:saved?saved.name:`${index+1}. ${row.displayName||'이름 정보 없음'}`})));
      get('results').innerHTML=`<p class="hint">Google Maps · ${new Date().toLocaleTimeString('ko-KR')} 조회</p>${rows.length?`<ol class="google-results">${rows.map((row,index)=>`<li><button type="button" class="secondary" data-result="${index}" aria-pressed="false">${index+1}. ${esc(saved?saved.name:row.displayName||'이름 정보 없음')}</button><p>${esc(saved?saved.address||'직접 입력한 주소 없음':row.formattedAddress||'주소 정보 없음')}</p><p>${esc(statusLabel(row))}${row.location?'':' · 지도 위치 정보 없음'}</p><div class="provider-credits">${creditsHtml(row)}</div></li>`).join('')}</ol>`:'<p>검색 결과가 없어요. 도시와 이름을 확인하거나 수동으로 저장해 주세요.</p>'}${!saved&&rows.length&&canWrite?`<label>선택 결과를 연결할 장소<select data-map="target"><option value="">새 장소 · 이름은 직접 입력</option>${places.slice(0,50).map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('')}</select></label><button type="button" class="secondary" data-map="link">선택한 Google 장소 연결</button><p class="hint">저장 가능한 값은 Place ID뿐이에요. 기존 이름·주소는 그대로 두고, 새 장소는 직접 이름을 적어요. 50곳보다 많으면 이름·주소 검색으로 좁혀 주세요.</p>`:''}`;
      get('results').querySelectorAll('[data-result]').forEach(button=>button.addEventListener('click',()=>select(Number(button.dataset.result))));
      if(get('target'))addPlaceFilter(get('target'),places,'새 장소 · 이름은 직접 입력');
      get('link')?.addEventListener('click',()=>{const row=results[selected];if(!row||!validId(row.id)){status('먼저 연결할 검색 결과를 선택해 주세요.');return;}onLink(get('target').value||null,row.id);});
    }
    get('open').addEventListener('click',async()=>{
      const button=get('open');button.disabled=true;status('지도 설정을 확인하는 중이에요.');
      try {
        if(globalThis.navigator?.onLine===false)throw new Error('오프라인이에요. 저장 목록과 외부 길찾기를 이용해 주세요.');
        const settings=await config();if(!alive())return;
        if(!settings.enabled){status('앱 안 지도는 비활성 상태예요. 운영자가 제한된 브라우저 키·지도 ID·사용량 상한을 준비한 뒤 활성화할 수 있어요. 지금은 저장 목록과 외부 길찾기를 이용하세요.');return;}
        get('workspace').hidden=false;get('policies').innerHTML=external(safeCreditUrl(settings.termsUrl),'이용약관')+' · '+external(safeCreditUrl(settings.privacyUrl),'개인정보 처리방침');
        const provider=await session.start(settings,get('canvas'),select);if(!alive()||!provider)return;
        button.hidden=true;status('지도를 열었어요. 검색하거나 연결한 장소를 직접 선택해 주세요. 이 탭 한도: 지도 3회 · 검색 10회 · 장소 조회 20회.');
      }catch{if(alive()){get('workspace').hidden=true;status('지도를 열지 못했어요. 연결·차단·인증·할당량을 확인하고 저장 목록을 이용해 주세요. 다시 열기는 페이지 새로고침 후 가능해요.');}}
    });
    async function request(kind,value,saved) {
      if(session.busy)return;
      const controls=[...get('workspace').querySelectorAll('button,input,select')];controls.forEach(control=>{control.disabled=true;});status('Google 정보를 확인하는 중이에요.');
      try {const valueResult=await session.request(kind,value);if(!alive()||!valueResult)return;display(kind==='search'?valueResult:[valueResult],saved);status(kind==='search'?`${valueResult.length}곳을 찾았어요. 연결할 결과를 직접 선택하세요.`:'선택한 저장 장소예요. 이름·주소는 직접 작성한 값이며 Google 위치는 임시로 표시해요.');}
      catch(error){
        if(!alive())return;
        results=[];selected=-1;
        get('results').replaceChildren();
        const message=error?.message;
        status(typeof message==='string'&&/^(이 탭|오프라인|응답 시간)/.test(message)?message:
          'Google 조회에 실패했어요. 차단·인증·할당량·연결 문제일 수 있어요. 폐업으로 판단하지 않아요. 저장 목록을 이용하거나 다시 직접 검색해 주세요.');
        // A broken renderer must not mask the failure or leave old pins available.
        try {session.provider?.display([]);}
        catch {
          get('workspace').hidden=true;
          status('지도 표시를 복구하지 못했어요. 저장 목록과 외부 길찾기를 이용해 주세요. 다시 열려면 새로고침하세요.');
        }
      }
      finally{if(alive()){controls.filter(control=>control.isConnected).forEach(control=>{control.disabled=false;});updateDayButton();}}
    }
    get('day-show')?.addEventListener('click',async()=>{
      if(session.busy||!session.provider)return;
      const {remaining,count}=dayPlan(),controls=[...get('workspace').querySelectorAll('button,input,select')];controls.forEach(control=>{control.disabled=true;});
      status(`이번 묶음 ${count}개 장소 ID를 조회하는 중이에요. 날짜나 화면을 바꾸면 결과를 버려요.`);
      try {
        const rows=count?await session.dayDetails(remaining.slice(0,count)):[];if(!alive()||!rows)return;
        rows.forEach(row=>dayResults.set(row.id,row));displayDay();
      }catch(error){if(alive()){status(error?.message?.startsWith('오프라인')?error.message:'하루 장소 표시를 완료하지 못했어요. 저장 목록과 외부 길찾기를 이용하세요.');try{session.provider?.display([]);}catch{get('workspace').hidden=true;}}}
      finally{if(alive()){controls.filter(control=>control.isConnected).forEach(control=>{control.disabled=false;});updateDayButton();}}
    });
    get('search').addEventListener('submit',event=>{event.preventDefault();const value=event.target.elements.query.value.trim();if(value.length>=2&&value.length<=100)void request('search',value);});
    get('saved').addEventListener('change',event=>{const place=places.find(row=>row.id===event.target.value);if(place&&validId(place.googlePlaceId))void request('details',place.googlePlaceId,place);});
    return ()=>{authListeners.delete(authFailure);session.dispose();results=[];dayResults.clear();daySelection=null;element.replaceChildren();};
  }
  globalThis.YeomoaMaps=Object.freeze({searchUrl,directionsUrl,dayRoute,placeLinks,routeHtml,timeLabel,uniqueInstant,scheduleGuidance,guidanceHtml,mount,ProviderSession,statusLabel,creditsHtml,SEARCH_LIMIT,DAY_GROUP});
})();

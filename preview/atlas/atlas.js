'use strict';
// Fictional travel records, manually positioned. Dates do not determine attendance.
const trips = [
  ['도쿄 봄 여행','2026. 03. 28 – 04. 01','JPN',[
    ['도쿄',139.767,35.681,'도쿄역','마루노우치 산책',6,1,'after'],
    ['요코하마',139.642,35.455,'미나토미라이','항구에서 야경 보기',null,1,'after'],
    ['가마쿠라',139.501,35.306,'가마쿠라코코마에역','에노덴 타고 바다 보러 가기',7,0,'after'],
    ['하코네',139.025,35.204,'아시노코 호수','호숫가 따라 걷기',null,0,'below'],
    ['후지카와구치코',138.766,35.514,'가와구치 호수','후지산 전망대',null,0,'above']
  ]],
  ['동해안 따라 남쪽으로','2026. 10. 02 – 10. 05','KOR',[
    ['서울',126.971,37.555,'서울역','출발',null,1,'before','11'],
    ['강릉',128.948,37.773,'안목해변','바다와 커피',null,1,'after','42'],
    ['경주',129.218,35.834,'대릉원','고분 사이 산책',null,0,'after','47'],
    ['부산',129.161,35.159,'해운대','해질녘 해변',null,0,'before','26']
  ]],
  ['제주 한 바퀴','2026. 06. 12 – 06. 15','KOR',[
    ['제주',126.492,33.51,'제주공항','여행 시작',null,1,'above','49'],
    ['애월',126.32,33.46,'한담해변','해안 산책',null,1,'before','49'],
    ['서귀포',126.559,33.245,'정방폭포','폭포와 바다',null,1,'below','49'],
    ['성산',126.941,33.459,'성산일출봉','아침 오름',null,1,'above','49']
  ]],
  ['남도 기차 여행','2025. 11. 08 – 11. 10','KOR',[
    ['전주',127.153,35.815,'한옥마을','골목 맛집',null,1,'above','45'],
    ['광주',126.923,35.146,'동명동','오후의 카페',null,1,'before','29'],
    ['여수',127.748,34.739,'오동도','바닷가 산책',null,1,'after','46']
  ]]
];
const regions={'11':'서울','26':'부산','27':'대구','28':'인천','29':'광주','30':'대전','31':'울산','41':'경기','42':'강원','43':'충북','44':'충남','45':'전북','46':'전남','47':'경북','48':'경남','49':'제주','50':'세종'};
const nations={KOR:['대한민국','🇰🇷'],JPN:['일본','🇯🇵'],FRA:['프랑스','🇫🇷'],AUS:['호주','🇦🇺'],USA:['미국','🇺🇸'],VNM:['베트남','🇻🇳'],ESP:['스페인','🇪🇸'],CAN:['캐나다','🇨🇦']};
const earlier=[
  ['🇫🇷','프랑스의 여름','2025. 07. 05 – 07. 07','FRA',[['파리',2.35,48.859],['리옹',4.84,45.76],['니스',7.26,43.71]]],
  ['🇺🇸','미국 서부 여행','2025. 04. 03 – 04. 05','USA',[['샌프란시스코',-122.42,37.77],['로스앤젤레스',-118.24,34.05],['샌디에이고',-117.16,32.71]]],
  ['🇦🇺','호주 동부 여행','2024. 10. 01 – 10. 03','AUS',[['브리즈번',153.02,-27.47],['시드니',151.21,-33.86],['멜버른',144.96,-37.81]]],
  ['🇻🇳','베트남 일주','2024. 05. 02 – 05. 04','VNM',[['하노이',105.85,21.03],['다낭',108.2,16.05],['호찌민',106.7,10.78]]],
  ['🇪🇸','스페인으로','2023. 12. 01 – 12. 03','ESP',[['바르셀로나',2.17,41.39],['마드리드',-3.7,40.42],['세비야',-5.99,37.39]]],
  ['🇨🇦','캐나다 로키','2023. 07. 08 – 07. 10','CAN',[['밴쿠버',-123.12,49.28],['밴프',-115.57,51.18],['캘거리',-114.07,51.05]]],
  ['🇺🇸','미국 동부의 가을','2022. 10. 14 – 10. 16','USA',[['보스턴',-71.06,42.36],['뉴욕',-74,40.71],['워싱턴 D.C.',-77.04,38.91]]]
];
for(const [,title,date,iso,rows] of earlier)
  trips.push([title,date,iso,rows.map(([name,x,y],i)=>[name,x,y,name,'도시 여행',null,1,['above','before','below'][i]])]);
// Separate trips to the same regions make the two map styles easy to compare.
trips.push(
  ['서울에서 강릉까지','2022. 06. 11 – 06. 13','KOR',[
    ['서울',126.986,37.57,'인사동','골목 산책',null,1,'above','11'],
    ['평창',128.71,37.68,'대관령','목장 산책',null,1,'below','42'],
    ['강릉',128.909,37.796,'경포해변','바다 보기',null,1,'above','42']
  ]],
  ['강원 가을 산책','2021. 10. 15 – 10. 17','KOR',[
    ['춘천',127.71,37.88,'소양강','강변 산책',null,1,'above','42'],
    ['인제',128.185,38.009,'자작나무숲','숲길 걷기',null,1,'below','42'],
    ['속초',128.605,38.19,'속초해변','일출 보기',null,1,'above','42']
  ]],
  ['미국 북서부 여행','2021. 04. 10 – 04. 12','USA',[
    ['시애틀',-122.33,47.61,'파이크 플레이스','아침 시장',null,1,'above'],
    ['포틀랜드',-122.68,45.52,'워싱턴 공원','정원 산책',null,1,'after'],
    ['유진',-123.09,44.05,'스키너 뷰트','전망대',null,1,'below']
  ]],
  ['캐나다 동부 여행','2019. 09. 23 – 09. 25','CAN',[
    ['토론토',-79.38,43.65,'온타리오 호수','호숫가 산책',null,1,'below'],
    ['오타와',-75.7,45.42,'리도 운하','물길 따라 걷기',null,1,'above'],
    ['몬트리올',-73.57,45.51,'구항구','야경 보기',null,1,'below']
  ]]
);
const initial=trips.map(t=>t[3].map(s=>s[6]));
const paths={
 map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16M15 5v16',
 globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
 reset:'M3 11a9 9 0 1 1 3 8M3 4v7h7',plus:'M5 12h14M12 5v14',minus:'M5 12h14',fit:'M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 close:'M6 6l12 12M18 6L6 18',down:'M6 9l6 6 6-6',next:'M9 6l6 6-6 6',arrow:'M4 12h16m-6-6 6 6-6 6',check:'M4 12l5 5L20 6',
 pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 mountain:'M2 19 9 6l5 9 3-5 5 9ZM6 12l3 2 3-2',
 wave:'M2 7q2 3 5 0t5 0 5 0 5 0 M2 12q2 3 5 0t5 0 5 0 5 0M2 17q2 3 5 0t5 0 5 0 5 0'
};
const icon=(n,cls='')=>'<svg class="ico '+cls+'" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[n]+'"/></svg>';
const $=id=>document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
const paper=$('paper'), points=$('points'), map=$('map'), dialog=document.querySelector('dialog');
let mode=['#world','#korea'].includes(location.hash)?location.hash.slice(1):'route';
let trip=0,step=0,region='',zoom=1,shiftX=0,shiftY=0,timer;
let byCount=true;
const grades=['1회','2회','3회','4회 이상'];
const shade=r=>byCount?'grade-'+Math.min(r.ids.size,grades.length):'uniform';
const byFrequency=(a,b)=>b.ids.size-a.ids.size||b.visits.length-a.visits.length;
function legend(){
  if(isTrip())return '<span class="done"><i class="dot"></i>방문</span><span><i class="dot"></i>예정</span><span>점선은 방문 순서</span>';
  if(!byCount)return '<span><i class="swatch uniform"></i>다녀온 곳</span><span><i class="swatch blank"></i>기록 없음</span>';
  return grades.map((label,i)=>`<span><i class="swatch grade-${i+1}"></i>${label}</span>`).join('');
}
const route=()=>trips[trip][3];
const country=t=>nations[t[2]];
const isTrip=()=>mode==='route';
const korea=()=>mode==='korea';
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function groups(){
  const result=new Map();
  trips.forEach((t,id)=>t[3].forEach((s,i)=>{
    if(!s[6]||korea()&&!s[8])return;
    const code=korea()?s[8]:t[2];
    if(!result.has(code))result.set(code,{code,name:korea()?regions[code]:country(t)[0],ids:new Set(),places:new Set(),visits:[]});
    const r=result.get(code);r.ids.add(id);r.places.add(s[0]);r.visits.push({id,i,s});
  }));
  return [...result.values()];
}
function header(){
  document.body.dataset.mode=mode;
  const t=trips[trip],rows=route(),g=groups();
  for(const el of document.querySelectorAll('nav button')){
    if(el.dataset.act===(isTrip()?'route':'past'))el.setAttribute('aria-current','page');
    else el.removeAttribute('aria-current');
  }
  $('intro').innerHTML=isTrip()?`
    <div class="ticket ${trip?'other':''}"><div class="over">${country(t)[0]} · ${rows.length-1}박 ${rows.length}일</div>
      <h1><button class="trip-name" data-act="pick" aria-haspopup="dialog" aria-label="여행 선택, 현재 ${t[0]}">${t[0]}${icon('down')}</button></h1>
      <p>${t[1]}</p></div>
    <div class="summary"><span>방문 완료 &nbsp;<b>${rows.filter(s=>s[6]).length} / ${rows.length}</b></span>
    <div class="progress">${rows.map(s=>'<i class="'+(s[6]?'filled':'')+'"></i>').join('')}</div></div>`:
    `<div class="history"><div class="over">MY TRAVEL MAP</div><h1>내 여행 기록</h1>
    <div class="tabs">${[['world','세계'],['korea','대한민국']].map(([id,name])=>`<button data-act="${id}" class="${mode===id?'on':''}" aria-pressed="${mode===id}">${name}</button>`).join('')}</div>
    <div class="stats"><span><b>${g.length}</b>${korea()?'개 시도':'개국'}</span><span><b>${g.reduce((n,r)=>n+r.visits.length,0)}</b>곳 방문</span></div>
    <div class="palette" role="group" aria-label="지도 색상 기준">
      <span>지도 색상</span>
      <button data-act="uniform" aria-pressed="${!byCount}"><i class="swatch uniform"></i>방문 여부</button>
      <button data-act="count" aria-pressed="${byCount}"><i class="swatch ramp"></i>여행 횟수</button>
    </div></div>`;
  $('key').innerHTML=legend();
}
function renderPanel(){
  const rows=route(),g=groups();
  if(!isTrip()&&byCount)g.sort(byFrequency);
  const content=isTrip()?rows.map((s,i)=>`<li><button class="row ${i===step?'active':''} ${s[6]?'done':''}" data-step="${i}" aria-pressed="${step===i}">
    <span class="n">${i+1}</span><span><strong>${s[0]}</strong><small>${i+1}일차 · ${s[3]}</small></span>
    ${s[6]?'<span class="pill">방문 완료</span>':icon('next')}</button></li>`).join(''):
    g.map(r=>`<li><button class="row ${region===r.code?'active':''}" data-code="${r.code}" aria-pressed="${region===r.code}">
    <span class="flag-icon">${korea()?icon('pin'):nations[r.code][1]}</span><span><strong>${r.name}</strong>
    <small>${r.ids.size}회 여행 · ${r.visits.length}곳 방문</small></span>${icon('next')}</button></li>`).join('');
  $('panel').innerHTML=`<div class="between"><h2>${isTrip()?'날짜별 동선':korea()?'다녀온 지역':'다녀온 나라'}</h2>
    <small>${isTrip()?'전체 '+rows.length+'곳':byCount?'여행 횟수순':'직접 표시한 곳'}</small></div><ol>${content||'<li class="empty">여행 동선에서 방문한 곳을 표시해 주세요.</li>'}</ol>
    <div class="bottom"><button data-act="${isTrip()?'past':'route'}">${isTrip()?'내 여행 기록 보기':'여행 동선으로 돌아가기'} ${icon('arrow')}</button></div>`;
  const active=document.querySelector('.row.active');
  if(active&&active.parentElement.parentElement.scrollHeight>active.parentElement.parentElement.clientHeight){
    const list=active.parentElement.parentElement;
    list.scrollTop=Math.max(0,active.offsetTop-list.offsetTop-76);
  }
}
function card(){
  if(isTrip()){
    const s=route()[step],n=s[5];
    const thumb=n==null?'<div class="thumb">'+icon(step===4?'mountain':'pin')+'</div>':
      '<div class="thumb pic" style="background-position:'+((n%4)*100/3)+'% '+(n>=4?100:0)+'%"></div>';
    $('info').innerHTML=`<div class="card">${thumb}<div><small>${step+1}일차 · ${s[0]}</small><strong>${s[3]}</strong><p>${s[4]}</p></div>
    <button class="${s[6]?'visited':''}" data-act="visit" aria-pressed="${!!s[6]}">${icon(s[6]?'check':'plus')}${s[6]?'방문 완료':'다녀왔어요'}</button></div>`;
  }else{
    const pool=groups(),g=pool.find(r=>r.code===region);
    const best=pool.slice().sort(byFrequency)[0];
    const message=best?`<div class="card"><div class="thumb">${icon('map')}</div><div><small>가장 많이 찾은 ${korea()?'지역':'나라'}</small><strong>${best.name} · ${best.ids.size}회 여행</strong><p>${best.visits.length}곳에 방문했어요.</p></div><button data-code="${best.code}">지도에서 보기</button></div>`:'';
    $('info').innerHTML=g?`<div class="card"><div class="thumb">${icon(korea()?'pin':'globe')}</div><div>
      <small>${g.ids.size}회 여행 · ${g.visits.length}곳 방문</small><strong>${g.name}</strong><p>${[...g.places].join(' · ')}</p></div>
      <button data-act="see">여행 보기${icon('next')}</button></div>`:message;
  }
}
function picker(only){
  const regionData=only?groups().find(r=>r.code===region):null;
  $('picker').innerHTML=`<div class="between"><h2 id="pick-title">${regionData?regionData.name+' 여행 기록':'여행 선택'}</h2><button class="round" data-act="close" aria-label="닫기">${icon('close')}</button></div>`+
    trips.map((t,i)=>regionData&&!regionData.ids.has(i)?'':`<button class="row" data-trip="${i}"><span class="flag-icon">${country(t)[1]}</span><span><strong>${t[0]}</strong><small>${t[1]}</small></span>${icon(i===trip&&!only?'check':'next')}</button>`).join('');
  dialog.showModal();
}

const anchors={KOR:[127.8,36.7,'above'],JPN:[138.7,36.4,'after'],VNM:[107,16,'below'],FRA:[2,46.4,'above'],ESP:[-4,39,'below'],USA:[-102,38,'below'],CAN:[-109,57,'above'],AUS:[134,-25,'below']};
const backdrop=[
 ['사이타마',139.65,35.87],['나리타',140.32,35.78],['지바',140.12,35.61],['기사라즈',139.917,35.38],['하치오지',139.34,35.655],['고후',138.57,35.67],
 ['야마나시현',138.74,35.82,1],['가나가와현',139.205,35.415,1],['시즈오카현',138.56,35.14,1],['시즈오카',138.39,34.97],['아타미',139.07,35.09],['도쿄만',139.817,35.482,2],['사가미만',139.397,35.104,2],['태평양',140.37,34.95,2],['후지산',138.728,35.363,3],
 ['대전',127.38,36.35],['대구',128.6,35.87],['청주',127.49,36.64],['광주',126.89,35.1],['원주',127.95,37.34],['수원',127.028,37.26],['안동',128.73,36.56],['춘천',127.73,37.88],['전주',127.16,35.82],['부산',129.07,35.14],['서해',124.8,36.18,2],['동해',130.52,36.71,2],['남해',128.3,33.95,2],['한라산',126.53,33.36,3]
];
const path=(shape,cls,attr='')=>'<path class="'+cls+'" d="'+shape+'" '+attr+' />';
let baseId='',bounds;
function paint(){
  const w=map.clientWidth,h=map.clientHeight,small=w<530;
  if(!w||!h)return;
  const rows=route(),g=groups(),world=mode==='world',detailed=korea()||isTrip()&&trip<4;
  let cx=0,cy=13,aspect=.87,scale=Math.min((w-24)/360/aspect,(h-160)/148);
  if(isTrip()){
    const xs=rows.map(s=>s[1]),ys=rows.map(s=>s[2]);
    const [x1,x2,y1,y2]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
    cx=(x1+x2)/2;cy=(y1+y2)/2;
    aspect=Math.cos(cy*Math.PI/180);
    const margin=small?Math.min(140,w*.41):Math.min(244,w*.35);
    scale=Math.min((w-margin)/(x2-x1)/aspect,(h-(small?224:302))/(y2-y1));
  }else if(korea()){
    cx=127.74;cy=35.925;aspect=.806;
    scale=Math.min((w-68)/(6.9*aspect),(h-(small?156:193))/5.8);
  }
  map.classList.toggle('zoomed',zoom>1);scale*=zoom;
  const sx=scale*aspect,sy=scale;
  const baseY=h/2-(small?20:34);
  let x0=w/2+shiftX-cx*sx,y0=baseY+shiftY+cy*sy;
  const xy=(lon,lat)=>[x0+lon*sx,y0-lat*sy];
  const pins=isTrip()?rows.map((s,i)=>[s[1],s[2],s[7],s[0],i]):
    g.map(r=>[...(world?anchors[r.code]:[r.visits[0].s[1],r.visits[0].s[2],['11','29','45','49'].includes(r.code)?'before':'after']),r.name,r.code]);
  const id=[mode,trip,region,byCount,rows.map(r=>r[6]).join('')].join(':');
  if(baseId!==id){
    baseId=id;
    const areas=table=>Object.entries(table).map(([code,d])=>{
      const entry=g.find(r=>r.code===code);
      return entry&&!isTrip()?path(d,'area hit '+shade(entry)+(code===region?' selected':''),'data-code="'+code+'"'):path(d,isTrip()?'land':'area');
    }).join('');
    let shapes='';
    if(detailed){
      shapes=path(geography.context,'land')+areas(geography.kr);
      if(isTrip())shapes+=path(geography.urban,'urban')+path(geography.roads,'road');
    }else shapes=areas(geography.world);
    let line='';
    if(isTrip()){
      const coords=rows.map(s=>[s[1]*1000,-s[2]*1000]);
      line='M'+coords[0].join(',');
      coords.slice(1).forEach(([x,y],i)=>{
        const [a,b]=coords[i],curve=(i%2===0?.11:-.11);
        line+=' Q'+[(x+a)/2-(y-b)*curve/aspect,(y+b)/2+(x-a)*curve*aspect,x,y].join(' ');
      });
    }
    const grid=world?path(Array.from({length:27},(_,i)=>'M'+(i-13)*30000+',-300000v600000').join('')+Array.from({length:21},(_,i)=>'M-390000,'+(i-10)*30000+'h780000').join(''),'graticule'):'';
    paper.innerHTML='<g fill-rule="evenodd">'+grid+shapes+(line?path(line,'under')+path(line,'line'):'')+'</g>';
  }
  paper.firstElementChild.setAttribute('transform','matrix('+[sx/1000,0,0,sy/1000,x0,y0].join(' ')+')');
  bounds={w,h,sx,sy,xy,pins,baseY};
  const screen=pins.map(([a,b])=>xy(a,b));
  const selected=key=>isTrip()?step===key:region===key;
  const labels=[],pad=world?8:small?16:22;
  const boxes=screen.map(([x,y])=>[x-pad,y-pad,x+pad,y+pad]);
  const fits=([l,t,r,b])=>l>=4&&r<w-3&&t>=3&&b<h-4&&!boxes.some(([a,c,d,e])=>l<d&&r>a&&t<e&&b>c);
  for(const el of [$('key'),document.querySelector('.zoom')]){
    boxes.push([el.offsetLeft-3,el.offsetTop-3,el.offsetLeft+el.clientWidth+3,el.offsetTop+el.clientHeight+3]);
  }
  if($('info').children.length)boxes.push([(w-$('info').offsetWidth)/2-4,h-$('info').offsetHeight-(small?25:34),(w+$('info').offsetWidth)/2+4,h]);
  pins.map((p,i)=>i).sort((a,b)=>Number(selected(pins[b][4]))-Number(selected(pins[a][4]))).forEach(i=>{
    const [, ,side,name,key]=pins[i],[x,y]=screen[i];
    if(x < -15 || x>w+15 || y < -15 || y>h+15)return;
    const count=isTrip()?0:g[i].ids.size;
    const caption=byCount&&count>1&&(!world||!small)?name+' '+count+'회':name;
    const width=caption.length*(small?12:14)+(small?16:22),sp=small?21:25;
    let pos,show=false;
    const prefer=world&&small?({KOR:'above',JPN:'below',VNM:'before',AUS:'before'}[key]||side):side;
    for(const dir of [prefer,'before','after','above','below']){
      const l=dir==='before'?x-sp-width:dir==='after'?x+sp:x-width/2;
      const t=dir==='above'?y-sp-27:dir==='below'?y+sp:y-13;
      const rect=[l-1,t-1,l+width+1,t+(small?25:29)];
      if(fits(rect)){pos=dir;show=true;boxes.push(rect);break;}
    }
    // On a phone the two close pairs share a longitude. Label them on opposite sides.
    if(world&&small&&zoom===1&&!shiftX&&!shiftY){
      const stack={JPN:'below',KOR:'above',FRA:'above',ESP:'below',VNM:'before',AUS:'before',CAN:'above',USA:'below'};
      if(stack[key]){pos=stack[key];show=true;}
    }
    const active=selected(key),visited=isTrip()&&rows[i][6];
    labels.push(`<button data-${isTrip()?'step':'code'}="${key}" style="left:${x}px;top:${y}px" class="pin ${pos||''} ${active?'selected':''} ${visited?'done':''} ${isTrip()?'':'flag'}" aria-label="${name} ${isTrip()?(i+1)+'일차 '+(visited?'방문 완료':'예정'):count+'회 여행'}" aria-pressed="${active}"><b>${isTrip()?i+1:''}</b>${show?'<span>'+caption+'</span>':''}</button>`);
  });
  if(world&&!small)for(const [label,lng,lat] of [['태평양',-132,-14],['대서양',-35,8],['인도양',76,-18]]){
    const [x,y]=xy(lng,lat);if(fits([x-35,y-9,x+35,y+9]))labels.push(`<span class="tag sea" style="left:${x}px;top:${y}px">${label}</span>`);
  }
  if(detailed)for(const [label,x,y,type] of backdrop){
    const [u,v]=xy(x,y),half=(label.length+1)*8;
    if(screen.some(p=>distance([u,v],p)<40)||!fits([u-half,v-13,u+half,v+13]))continue;
    labels.push(`<span style="left:${u}px;top:${v}px" class="tag ${type===2?'sea':type===1?'region':''}">${type===3?icon('mountain'):''}${label}</span>`);
    boxes.push([u-half,v-13,u+half,v+13]);
  }
  points.innerHTML=labels.join('');
  document.querySelector('[data-act="in"]').disabled=zoom>=5;
  document.querySelector('[data-act="out"]').disabled=zoom<=1;
}
function restore(){zoom=1;shiftX=shiftY=0;}
function render(){
  header();renderPanel();card();paint();
}
function say(message){
  clearTimeout(timer);$('announce').textContent=message;
  timer=setTimeout(()=>$('announce').textContent='',2300);
}
function center(key){
  const {pins,xy,w,h,baseY}=bounds;
  const [a,b]=pins.find(p=>key===p[4]);
  const [x,y]=xy(a,b);
  if(zoom>1||x<28||x>w-28||y<55||y>h-115){shiftX+=w/2-x;shiftY+=baseY-y;}
}
function changeMode(target){
  mode=target;region='';say('');restore();render();
  if(window.innerWidth<=815)window.scrollTo({top:0,behavior:'instant'});
}
function magnify(factor,x=0,y=0){
  const next=Math.min(5,Math.max(1,zoom*factor));
  shiftX=x+(shiftX-x)*next/zoom;shiftY=y+(shiftY-y)*next/zoom;
  zoom=next;if(zoom===1)restore();paint();
}
function move(x,y){
  const {w,h}=bounds;
  shiftX=Math.min(w*.42*zoom,Math.max(-w*.42*zoom,shiftX+x));
  shiftY=Math.min(h*.38*zoom,Math.max(-h*.38*zoom,shiftY+y));paint();
}
let drag,suppress=false;
map.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  suppress=false;drag={x:e.clientX,y:e.clientY,id:e.pointerId};
});
map.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  const x=e.clientX-drag.x,y=e.clientY-drag.y;
  if(!suppress&&Math.hypot(x,y)<5)return;
  if(e.pointerType==='touch'&&zoom===1)return;
  map.setPointerCapture(e.pointerId);suppress=true;map.classList.add('moving');
  drag.x=e.clientX;drag.y=e.clientY;move(x,y);
});
function endDrag(){drag=null;map.classList.remove('moving');setTimeout(()=>suppress=false,0)}
for(const ev of ['pointerup','pointercancel','lostpointercapture'])map.addEventListener(ev,endDrag);
map.addEventListener('keydown',e=>{
  const delta={ArrowLeft:[24,0],ArrowRight:[-24,0],ArrowUp:[0,24],ArrowDown:[0,-24]}[e.key];
  if(delta){move(...delta);e.preventDefault();}
  if(['+','=','-'].includes(e.key)){magnify(e.key==='-'?.7:1.45);e.preventDefault();}
});
document.addEventListener('click',e=>{
  if(suppress)return;
  const el=e.target.closest('[data-act],[data-code],[data-trip],[data-step]');
  if(!el)return;
  const d=el.dataset;
  if(d.trip!==undefined){
    trip=Number(d.trip);step=0;
    if(!isTrip())step=groups().find(r=>r.code===region)?.visits.find(v=>v.id===trip)?.i??0;
    dialog.close();changeMode('route');document.querySelector('[data-act=pick]').focus({preventScroll:true});return;
  }
  if(d.step!==undefined||d.code){
    say('');
    const area=el.closest('#panel')?'#panel':'#points';
    const key=isTrip()?Number(d.step):d.code;
    if(isTrip())step=key;else region=key;
    center(key);renderPanel();card();paint();
    if(e.detail===0)document.querySelector(area+' [data-'+(isTrip()?'step':'code')+'="'+key+'"]')?.focus({preventScroll:true});
    if(area==='#panel'&&window.innerWidth<=815)document.querySelector('.canvas').scrollIntoView({block:'center'});
    return;
  }
  switch(d.act){
    case 'route':changeMode('route');break;
    case 'past':changeMode('world');break;
    case 'uniform':case 'count':
      byCount=d.act==='count';
      header();renderPanel();paint();
      document.querySelector('.palette [aria-pressed=true]').focus({preventScroll:true});
      break;
    case 'world':case 'korea':changeMode(d.act);document.querySelector('.tabs .on').focus({preventScroll:true});break;
    case 'pick':picker(false);break;
    case 'see':picker(true);break;
    case 'close':dialog.close();break;
    case 'in':magnify(1.45);break;
    case 'out':magnify(1/1.45);break;
    case 'fit':restore();paint();break;
    case 'visit':{
      const s=route()[step];s[6]=Number(!s[6]);render();say(s[0]+(s[6]?' 방문을 내 기록에 추가했어요.':' 방문을 내 기록에서 지웠어요.'));
      document.querySelector('[data-act="visit"]').focus({preventScroll:true});break;
    }
    case 'reset':
      trips.forEach((t,i)=>t[3].forEach((s,j)=>s[6]=initial[i][j]));trip=step=0;byCount=true;
      changeMode('route');say('예시 여행을 처음 상태로 되돌렸어요.');break;
  }
});
document.querySelector('.brand').onclick=e=>{e.preventDefault();changeMode('route');};
new ResizeObserver(()=>{restore();paint()}).observe(map);
render();

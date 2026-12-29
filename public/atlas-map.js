'use strict';

// The viewport owns geometry and gestures. Read current selection on every repaint.
globalThis.createYeomoaAtlasMap = ({$, icon, esc, geography, regions, getScene}) => {
  const {anchor, locate, provinces} = regions;
  const paper = $('paper'), points = $('points'), map = $('map');
  let zoom = 1, shiftX = 0, shiftY = 0;
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

  const backdrop=[
   ['사이타마',139.65,35.87],['나리타',140.32,35.78],['지바',140.12,35.61],['기사라즈',139.917,35.38],['하치오지',139.34,35.655],['고후',138.57,35.67],
   ['야마나시현',138.74,35.82,1],['가나가와현',139.205,35.415,1],['시즈오카현',138.56,35.14,1],['시즈오카',138.39,34.97],['아타미',139.07,35.09],['도쿄만',139.817,35.482,2],['사가미만',139.397,35.104,2],['태평양',140.37,34.95,2],['후지산',138.728,35.363,3],
   ['대전',127.38,36.35],['대구',128.6,35.87],['청주',127.49,36.64],['광주',126.89,35.1],['원주',127.95,37.34],['수원',127.028,37.26],['안동',128.73,36.56],['춘천',127.73,37.88],['전주',127.16,35.82],['부산',129.07,35.14],['서해',124.8,36.18,2],['동해',130.52,36.71,2],['남해',128.3,33.95,2],['한라산',126.53,33.36,3]
  ];
  const path=(shape,cls,attr='')=>'<path class="'+cls+'" d="'+shape+'" '+attr+' />';
  let baseId='',bounds;

  function projection({mode, rows, trip}, w, h, small) {
    const route = mode === 'route';
    const located=rows.filter(r=>r.coords);
    const destination=locate(trip.destination);
    if(!located.length&&destination)located.push({code:destination.code,coords:[destination.x,destination.y]});
    const domestic=located.length&&located.every(r=>provinces[r.code]);
    const tokyo=located.length&&located.every(r=>r.coords[0]>137&&r.coords[0]<141&&r.coords[1]>34&&r.coords[1]<37);
    const detailed=(mode === 'korea')||route&&(domestic||tokyo);
    let cx=0,cy=13,aspect=.87,scale=Math.min((w-24)/360/aspect,(h-160)/148);
    if(route&&located.length){
      const xs=located.map(r=>r.coords[0]),ys=located.map(r=>r.coords[1]);
      const [x1,x2,y1,y2]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
      cx=(x1+x2)/2;cy=(y1+y2)/2;
      aspect=Math.cos(cy*Math.PI/180);
      const margin=small?Math.min(140,w*.41):Math.min(244,w*.35);
      const minSpan=detailed ? 0.8 : 8;
      scale=Math.min((w-margin)/Math.max(minSpan,x2-x1)/aspect,(h-(small?224:302))/Math.max(minSpan,y2-y1));
    }else if (mode === 'korea'){
      cx=127.74;cy=35.925;aspect=.806;
      scale=Math.min((w-68)/(6.9*aspect),(h-(small?156:193))/5.8);
    }
    scale *= zoom;
    const sx=scale*aspect,sy=scale;
    const baseY=h/2-(small?20:34);
    const x0=w/2+shiftX-cx*sx,y0=baseY+shiftY+cy*sy;
    const xy=(lon,lat)=>[x0+lon*sx,y0-lat*sy];
    return {sx, sy, x0, y0, xy, baseY, detailed, destination};
  }

  function routePins(rows, step) {
    const clusters=new Map();
    rows.forEach((row,i)=>{
      if(!row.coords)return;
      const key=row.coords.join(',');
      if(!clusters.has(key))clusters.set(key,[]);
      clusters.get(key).push(i);
    });
    const representative=indices=>indices.includes(step)?step:indices[0];
    return [...clusters.values()].map(indices=>{
      const i=representative(indices),r=rows[i];
      const label=r.label.length>10?r.label.slice(0,9)+'…':r.label;
      return {coords: r.coords, side: ['above','after','before','below'][i % 4], name: label, key: i, indices};
    });
  }

  function drawBase({mode, trip, region, byCount, rows, groups, shade}, detailed) {
    const route = mode === 'route';
    const world = mode === 'world';
    const id=[mode,trip.id,region,byCount,detailed].join(':');
    if(baseId!==id){
      baseId=id;
      const areas=table=>Object.entries(table).map(([code,d])=>{
        const entry=groups.find(r=>r.code===code);
        return entry&&!route?path(d,'area hit '+shade(entry)+(code===region?' selected':''),'data-code="'+code+'"'):path(d,route?'land':'area');
      }).join('');
      let shapes='';
      if(detailed){
        shapes=path(geography.context,'land')+areas(geography.kr);
        if(route)shapes+=path(geography.urban,'urban')+path(geography.roads,'road');
      }else shapes=areas(geography.world);
      // Do not imply travel between unscheduled places or across a missing point.
      const line=route?rows.map((r,i)=>{
        if(!r.coords||r.section!==0)return '';
        const [x,y]=r.coords;
        return (rows[i-1]?.coords?'L':'M')+[x*1000,-y*1000].join(',');
      }).join(''):'';
      const grid=world?path(Array.from({length:27},(_,i)=>'M'+(i-13)*30000+',-300000v600000').join('')+Array.from({length:21},(_,i)=>'M-390000,'+(i-10)*30000+'h780000').join(''),'graticule'):'';
      paper.innerHTML='<g fill-rule="evenodd">'+grid+shapes+(line?path(line,'under')+path(line,'line'):'')+'</g>';
    }
  }

  function paint() {
    const scene = getScene();
    const w = map.clientWidth, h = map.clientHeight, small = w < 530;
    if (!scene || !w || !h) return;
    const {mode, rows, trip, step, region, byCount, groups, shade} = scene;
    const world = mode === 'world', route = mode === 'route';
    const {sx, sy, x0, y0, xy, baseY, detailed, destination} = projection(scene, w, h, small);
    map.classList.toggle('zoomed', zoom > 1);
    const pins = route ? routePins(rows, step) :
      groups.map(group => ({
        coords: anchor(group.code), side: ['11','29','45','49'].includes(group.code) ? 'before' : 'after',
        name: group.name, key: group.code, group,
      }));
    drawBase(scene, detailed);
    paper.firstElementChild.setAttribute('transform','matrix('+[sx/1000,0,0,sy/1000,x0,y0].join(' ')+')');
    bounds={w,h,sx,sy,xy,pins,baseY};
    const screen = pins.map(pin => xy(...pin.coords));
    const selected=key=>route?step===key:region===key;
    const labels=[],pad=world?8:small?16:22;
    const boxes=screen.map(([x,y])=>[x-pad,y-pad,x+pad,y+pad]);
    const fits=([l,t,r,b])=>l>=4&&r<w-3&&t>=3&&b<h-4&&!boxes.some(([a,c,d,e])=>l<d&&r>a&&t<e&&b>c);
    for(const el of [$('key'),document.querySelector('.zoom')]){
      boxes.push([el.offsetLeft-3,el.offsetTop-3,el.offsetLeft+el.clientWidth+3,el.offsetTop+el.clientHeight+3]);
    }
    if($('info').children.length)boxes.push([(w-$('info').offsetWidth)/2-4,h-$('info').offsetHeight-(small?25:34),(w+$('info').offsetWidth)/2+4,h]);
    // Give the selected pin first choice of label position.
    const order = pins.map((_, i) => i);
    order.sort((a, b) => Number(selected(pins[b].key)) - Number(selected(pins[a].key)));
    order.forEach(i => {
      const {side, name, key, indices, group} = pins[i];
      const [x, y] = screen[i];
      if(x < -15 || x>w+15 || y < -15 || y>h+15)return;
      const count = group?.ids.size ?? 0;
      const grouped = indices?.length > 1;
      const caption=grouped?name+' 외 '+(indices.length-1):byCount&&count>1&&(!world||!small)?name+' '+count+'회':name;
      const width=Math.min(10,caption.length)*(small?12:14)+(small?16:22),sp=small?21:25;
      let pos,show=false;
      const prefer=world&&small?({KOR:'above',JPN:'below',VNM:'before',AUS:'before'}[key]||side):side;
      for(const dir of [prefer,'before','after','above','below']){
        const l=dir==='before'?x-sp-width:dir==='after'?x+sp:x-width/2;
        const t=dir==='above'?y-sp-27:dir==='below'?y+sp:y-13;
        const rect=[l-1,t-1,l+width+1,t+(small?25:29)];
        if(fits(rect)){pos=dir;show=true;boxes.push(rect);break;}
      }
      // On a phone the two close pairs share a longitude. Label them on opposite sides.
      if(world&&small&&zoom===1&&!shiftX&&!shiftY&&groups.length<=8){
        const stack={JPN:'below',KOR:'above',FRA:'above',ESP:'below',VNM:'before',AUS:'before',CAN:'above',USA:'below'};
        if(stack[key]){pos=stack[key];show=true;}
      }
      const active=selected(key),visited=route&&rows[key].visited;
      const pinName=route?rows[key].label:name;
      const action = grouped ? 'cluster' : route ? 'step' : 'code';
      const classes = ['pin', pos, active && 'selected', visited && 'done', group && 'flag ' + shade(group)];
      const prefix = grouped ? indices.length + '개 지점 선택, ' : '';
      const detail = route ? (key + 1) + '번 ' + (visited ? '방문 완료' : '예정') : count + '회 여행';
      labels.push(`<button data-${action}="${key}" style="left:${x}px;top:${y}px"
        class="${classes.filter(Boolean).join(' ')}" aria-label="${prefix}${esc(pinName)} ${detail}"
        aria-pressed="${active}"><b>${route ? key + 1 : ''}</b>${show ? '<span>'+esc(caption)+'</span>' : ''}</button>`);
    });
    if(route&&!pins.length){
      const where=destination?esc(trip.destination)+' 주변':'위치를 확인해 주세요';
      labels.push(`<div class="unmapped"><strong>${where}</strong><small>아래에서 다녀온 지역을 선택해 주세요.</small></div>`);
    }
    if(world&&!small)for(const [label,lng,lat] of [['태평양',-132,-14],['대서양',-35,8],['인도양',76,-18]]){
      const [x,y]=xy(lng,lat);if(fits([x-35,y-9,x+35,y+9]))labels.push(`<span class="tag sea" style="left:${x}px;top:${y}px">${label}</span>`);
    }
    if(detailed)for(const [label,x,y,type] of backdrop){
      const [u,v]=xy(x,y),half=(label.length+1)*8;
      if(screen.some(p=>distance([u,v],p)<40)||!fits([u-half,v-13,u+half,v+13]))continue;
      labels.push(`<span style="left:${u}px;top:${v}px" class="tag ${type===2?'sea':type===1?'region':''}">${type===3?icon('mountain'):''}${label}</span>`);
      boxes.push([u-half,v-13,u+half,v+13]);
    }
    // Repainting replaces every pin. Keep keyboard navigation on the same point
    // even if the representative of a group changes or the pin leaves the map.
    const focused = points.contains(document.activeElement) ? document.activeElement : null;
    points.innerHTML=labels.join('');
    if (focused) {
      const key = focused.dataset.step ?? focused.dataset.cluster ?? focused.dataset.code;
      const replacement = [...points.querySelectorAll('.pin')].find(({dataset}) =>
        (dataset.step ?? dataset.cluster ?? dataset.code) === key);
      (replacement || map).focus({preventScroll:true});
    }
    document.querySelector('[data-act="in"]').disabled=zoom>=5;
    document.querySelector('[data-act="out"]').disabled=zoom<=1;
  }

  function restore(){zoom=1;shiftX=shiftY=0;}
  function center(key){
    if (!bounds) return;
    const {pins,xy,w,h,baseY}=bounds;
    const pin = pins.find(p => key === p.key || p.indices?.includes(key));
    if(!pin)return;
    const [x,y] = xy(...pin.coords);
    if(zoom>1||x<28||x>w-28||y<55||y>h-115){shiftX+=w/2-x;shiftY+=baseY-y;}
  }
  function magnify(factor,x=0,y=0){
    const next=Math.min(5,Math.max(1,zoom*factor));
    shiftX=x+(shiftX-x)*next/zoom;shiftY=y+(shiftY-y)*next/zoom;
    zoom=next;if(zoom===1)restore();paint();
  }
  function move(x,y){
    if(!bounds)return;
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
    if(e.altKey || e.metaKey || e.ctrlKey)return;
    if(delta){move(...delta);e.preventDefault();}
    if(['+','=','-'].includes(e.key)){magnify(e.key==='-'?.7:1.45);e.preventDefault();}
  });

  function fit() {
    restore();
    paint();
  }
  new ResizeObserver(fit).observe(map);
  return Object.freeze({
    paint, center, magnify, fit,
    reset() {
      baseId = '';
      bounds = undefined;
      restore();
    },
    cluster: key => bounds?.pins.find(pin => pin.key === key)?.indices ?? [],
    suppressClick: () => suppress,
  });
};

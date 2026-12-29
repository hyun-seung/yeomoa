// Region guesses never count as visits. Only saved marks contribute to totals.
globalThis.createYeomoaAtlasRegions = countries => {
  'use strict';
  const provinces = {
    '11':['서울',126.98,37.56], '26':['부산',129.07,35.17], '27':['대구',128.6,35.87],
    '28':['인천',126.69,37.46], '29':['광주',126.85,35.16], '30':['대전',127.38,36.35],
    '31':['울산',129.31,35.54], '41':['경기',127.4,37.4], '42':['강원',128.35,37.72],
    '43':['충북',127.86,36.8], '44':['충남',126.82,36.58], '45':['전북',127.14,35.75],
    '46':['전남',126.99,34.92], '47':['경북',128.85,36.36], '48':['경남',128.12,35.34],
    '49':['제주',126.55,33.38], '50':['세종',127.28,36.5]
  };
  const locations={...countries,...provinces};
  const nameOf=code=>locations[code]?.[0]||'위치 미정';
  const anchor=code=>locations[code].slice(1,3);
  const countryCode=code=>provinces[code]?'KOR':code;

  // City centres are indicative. Only a user-confirmed region code is written.
  const cities = [
    ['42','강릉',128.9,37.75],['42','속초',128.59,38.21],['42','춘천',127.73,37.88],
    ['47','경주',129.22,35.84],['47','포항',129.34,36.02],['47','안동',128.73,36.56],
    ['45','전주',127.15,35.82],['45','군산',126.74,35.97],['46','여수',127.66,34.76],
    ['46','목포',126.39,34.81],['46','순천',127.49,34.95],['48','통영',128.44,34.85],
    ['48','거제',128.62,34.88],['48','창원',128.68,35.23],['41','수원',127.03,37.27],
    ['41','가평',127.51,37.83],['44','천안',127.15,36.81],['43','청주',127.49,36.64],
    ['49','서귀포',126.56,33.25],['49','애월',126.32,33.46],['49','성산일출봉',126.94,33.46],
    ['JPN','도쿄|tokyo|東京',139.77,35.68],['JPN','요코하마',139.64,35.46],['JPN','가마쿠라',139.5,35.31],
    ['JPN','하코네',139.03,35.2],['JPN','교토|kyoto',135.77,35.01],['JPN','오사카|osaka',135.5,34.69],
    ['JPN','후쿠오카',130.4,33.59],['JPN','삿포로',141.35,43.06],['FRA','파리|paris',2.35,48.86],
    ['GBR','런던|london',-.13,51.51],['USA','뉴욕|new york',-74,40.71],['USA','하와이',-157.86,21.31],
    ['USA','로스앤젤레스',-118.24,34.05],['USA','샌프란시스코',-122.42,37.77],['ITA','로마',12.49,41.9],
    ['ESP','바르셀로나',2.17,41.39],['ESP','마드리드',-3.7,40.42],['AUS','시드니',151.21,-33.86],
    ['TWN','타이베이',121.56,25.04],['THA','방콕',100.5,13.75],['VNM','다낭',108.2,16.05],
    ['VNM','하노이',105.85,21.03],['IDN','발리',115.2,-8.41]
  ];
  const aliases = new Map();
  for(const [code,[name,x,y,en]] of Object.entries(locations)){
    for(const term of [name,en].filter(Boolean))aliases.set(term.toLowerCase(),{code,x,y});
  }
  for(const [term,code] of Object.entries({서울특별시:'11',부산광역시:'26',대구광역시:'27',인천광역시:'28',광주광역시:'29',대전광역시:'30',울산광역시:'31',세종특별자치시:'50',경기도:'41',강원도:'42',강원특별자치도:'42',충청북도:'43',충청남도:'44',전라북도:'45',전북특별자치도:'45',전라남도:'46',경상북도:'47',경상남도:'48',제주도:'49',제주특별자치도:'49',seoul:'11',busan:'26',jeju:'49',한국:'KOR',대만:'TWN',usa:'USA'})){
    const [x,y]=anchor(code);aliases.set(term,{code,x,y});
  }
  for(const [code,terms,x,y] of cities)for(const term of terms.split('|'))aliases.set(term,{code,x,y,city:true});
  function locate(text){
    const value=(text||'').toLowerCase().trim();
    if(aliases.has(value))return aliases.get(value);
    const matches=value.split(/[^\p{L}]+/u).map(word=>aliases.get(word)||aliases.get(word.replace(/(역|시|공항)$/,''))).filter(Boolean);
    const local=matches.filter(p=>p.city||provinces[p.code]);
    if(new Set(matches.map(p=>countryCode(p.code))).size>1||new Set(local.map(p=>p.code)).size>1)return null;
    return local.find(p=>p.city)||local[0]||matches[0];
  }

  function groupVisits(marks, domestic) {
    const result=new Map();
    for(const mark of marks){
      if(!mark.visited || domestic&&!provinces[mark.region])continue;
      const code=domestic?mark.region:countryCode(mark.region);
      if(!result.has(code))result.set(code,{code,name:nameOf(code),ids:new Set(),places:new Set(),visits:[]});
      const r=result.get(code);
      r.ids.add(mark.tripId);r.places.add(mark.label);r.visits.push(mark);
    }
    return [...result.values()];
  }

  function makeRows(points, marks, tripId) {
    const mine=marks.filter(m=>m.tripId===tripId);
    const saved=new Map(mine.map(m=>[m.sourceKey,m]));
    const live=new Set(points.map(p=>p.sourceKey));
    const archived=mine.filter(m=>m.visited&&!live.has(m.sourceKey)).map(m=>({...m,section:3}));
    return [...points.filter(p=>p.section!==2||points.length===1||saved.get(p.sourceKey)?.region),...archived].map(p=>{
      const mark=saved.get(p.sourceKey);
      const guess=locate(p.hint)||locate(p.label);
      const code=mark?.region||guess?.code;
      const coords=code&&(guess?.code===code?[guess.x,guess.y]:anchor(code));
      return {...p,code,coords,visited:!!mark?.visited,version:mark?.version||0,
        label:mark?.visited?mark.label:p.label,detail:p.day||['일정','저장 장소','여행지','이전 방문'][p.section]};
    });
  }

  return Object.freeze({provinces, nameOf, anchor, countryCode, locate, groupVisits, makeRows});
};

globalThis.createYeomoaTripScreens = ({
  state, content, tripCollections, getView, getIdentity, currentRoute, api,
  travel, homeUI, itineraryUI, reservations, placeList,
  renderTrip, renderPlaces, expired, resetTaskFilter,
  localToday, isCalendarDay, activeTripDay, empty,
}) => {
  async function loadResource(name,view=getView(),identity=getIdentity()) {
    const tripId=state.trip?.id;
    if(!tripId || (name!=='visits' && !tripCollections.includes(name)))return;
    if(state.resources[name]?.status!=='loading') {
      state.resources[name]={status:'loading'};
      if(['home','prep'].includes(currentRoute().screen))renderTrip();
    }
    try {
      const data=await api(name==='visits' ? '/api/atlas' : `/api/trips/${tripId}/${name}`);
      if(view!==getView()||identity!==getIdentity()||state.trip?.id!==tripId)return;
      if(name==='expenses' || name==='visits') {
        state.resources[name]=travel.overview(name,data);
      } else if(name==='itinerary') {
        state.resources.itinerary={status:'ready',events:homeUI.events(data)};
      } else {
        state[name]=data[name];
        state.resources[name]={status:'ready'};
      }
      if(name==='tasks')state.completion=data.completion;
      if(name==='tasks') {
        state.resources.tasks.templates=data.templates;
        state.resources.tasks.personalTemplatesEnabled=data.personalTemplatesEnabled===true;
      }
    } catch(error) {
      if(view!==getView()||identity!==getIdentity()||state.trip?.id!==tripId)return;
      if(error.code==='AUTH_EXPIRED'){expired(error);return;}
      if(!['itinerary','expenses','visits'].includes(name))state[name]=[];
      state.resources[name]={status:'error',message:error.message};
    }
    if(view===getView()&&identity===getIdentity()&&state.trip?.id===tripId&&['home','prep'].includes(currentRoute().screen))renderTrip();
  }
  async function loadTripScreen(path, route, current, id, identity) {
    if(['home','prep'].includes(route.screen)) {
      if (route.taskId) resetTaskFilter();
      const names=route.screen==='home'?homeUI.begin():['tasks','members'];
      names.forEach(name=>state.resources[name]={status:'loading'});renderTrip();
      await Promise.all(names.map(name=>loadResource(name,id,identity)));
      if (route.screen==='home' && current()) homeUI.tick();
      if (route.taskId && route.taskId!=='new' && current()) requestAnimationFrame(()=>{
        if (current()) document.getElementById('task-'+route.taskId)?.focus();
      });
    } else if(route.screen==='schedule'&&state.itineraryEnabled) {
      const [plans,places]=await Promise.all([api(path+'/itinerary'),state.placesEnabled?api(path+'/places'):Promise.resolve({places:[]})]);
      if(!current())return;state.itinerary=plans;state.places=places.places;itineraryUI.chooseInitialDay();
      const requested=plans.entries.find(row=>row.id===route.entryId);
      if (route.entryId==='new' && activeTripDay(state.trip,localToday())) itineraryUI.day=localToday();
      else if(requested)itineraryUI.day=requested.day;
      else if (isCalendarDay(route.entryId)) itineraryUI.day=route.entryId;
      itineraryUI.renderSchedule();if(requested)requestAnimationFrame(()=>{if(current())document.getElementById('plan-'+requested.id)?.focus();});
    } else if(route.screen==='schedule')content.innerHTML=empty('이 서버는 일정 저장을 지원하지 않아요.','일정 기능을 지원하는 Spring 버전에서 사용할 수 있어요.');
    else if(route.screen==='bookings') {
      await reservations.load(path, route, current);

    } else if(route.screen==='map'&&state.placesEnabled) {
      const data=await api(path+'/places');if(!current())return;state.places=data.places;
      if(state.itineraryEnabled&&state.mapsEnabled){
        const plans=await api(path+'/itinerary');
        if(!current())return;
        state.itinerary=plans;
      }
      const place=state.places.find(p=>p.id===route.placeId);
      if(place)placeList.reveal(place);
      renderPlaces(place && route.day);
      if(place)requestAnimationFrame(()=>{if(current())document.getElementById('place-'+place.id)?.focus();});
    } else content.innerHTML=empty('이 서버는 장소 저장을 지원하지 않아요.','장소 기능은 Spring 버전에서 사용할 수 있어요.');
  }

  return Object.freeze({loadResource, loadTripScreen});
};

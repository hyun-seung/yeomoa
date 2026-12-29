globalThis.createYeomoaPlaceView = ({
  state, content, placeWrites, getIdentity, getMaps, canWrite, api, expired,
  toast, button, heading, esc, atlasLink, tripHref, placeCategories,
  showDialog, closeDialog, formEnd, setBusy, formError, focusRecovery, intentKey, clearIntent,
  loadView, itineraryUI, placeList, icon,
}) => {
  const pendingPlaceWrites = placeWrites.entries;
  let disposeMap;
  function closeMap() { disposeMap?.(); disposeMap = null; }

function mountPlaceMap(panel) {
  disposeMap = getMaps().mount(panel,{
    places:state.places, day:itineraryUI.day, entries:state.itinerary?.entries || [], canWrite:canWrite(),
    config:async () => {
      try { return await api('/api/maps-config'); }
      catch (error) { expired(error); throw error; }
    },
    onLink:showPlaceForm,
  });
}

function refreshPlaceMap() {
  const panel = content.querySelector('#google-map-panel');
  if (!panel) return;
  const route = content.querySelector('.day-route');
  if (route && state.itinerary) {
    const {day,mode} = itineraryUI;
    const open = route.open;
    const updated = getMaps().dayRoute(state.itinerary.entries,state.places,day,mode);
    route.outerHTML = getMaps().routeHtml(updated,day,mode);
    content.querySelector('.day-route').open = open;
  }
  const wasOpen = !panel.querySelector('[data-map="workspace"]').hidden;
  closeMap();
  mountPlaceMap(panel);
  if (wasOpen) panel.querySelector('[data-map="status"]').textContent =
    '저장 장소가 바뀌어 지도를 닫았어요. 최신 장소를 지도에서 보려면 다시 열어 주세요.';
}

function renderPlaces(requestedDay) {
  closeMap();
  if(state.itinerary)itineraryUI.chooseInitialDay(requestedDay);
  const pending=[...pendingPlaceWrites].filter(([context])=>context.startsWith(`place:${state.trip.id}:`));
  content.innerHTML=heading('YOUR PLACES','가고 싶은 곳부터 모아요.','날짜가 미정이어도 함께 모아두세요.',canWrite()?button('add-place',icon('plus')+'장소 추가'):'')+
    atlasLink(state.trip)+
    (!canWrite()?'<p class="notice">열람 권한이에요. 장소를 볼 수 있으며 추가·수정·삭제는 할 수 없어요.</p>':'')+
    (pending.length?`<div class="notice"><p>결과를 확인하지 못한 요청이 있어요. 같은 요청으로 다시 확인해 주세요.</p>${pending.map(([context,request])=>`<button type="button" class="secondary" data-action="resume-place" data-id="${esc(context.split(':').at(-1))}">${esc(request.draft.name)} · 결과 확인</button>`).join('')}</div>`:'')+
    (state.mapsEnabled&&state.itinerary?`<section class="maps-day"><label>길찾기할 날짜<input id="maps-day" type="date" min="0001-01-01" max="9999-12-31" required value="${itineraryUI.day}"></label><a class="text-link" href="${tripHref('schedule')}">같은 날짜의 일정으로 ${icon('arrow')}</a></section>${getMaps().routeHtml(getMaps().dayRoute(state.itinerary.entries,state.places,itineraryUI.day,itineraryUI.mode),itineraryUI.day,itineraryUI.mode)}`:'')+
    (state.mapsEnabled?'<section id="google-map-panel" class="panel google-map-panel" aria-label="선택형 Google 지도"></section>':'')+
    '<section class="panel places-panel"></section>';
  placeList.mount(content.querySelector('.places-panel'));
  if (state.mapsEnabled) mountPlaceMap(content.querySelector('#google-map-panel'));
}

const placeContext=(trip,id)=>`place:${trip}:${id||'new'}`;
function resumePlace(id) {
  if (pendingPlaceWrites.has(placeContext(state.trip.id, id))) return showPlaceForm(id);
  return refreshResolvedPlace();
}

function refreshResolvedPlace() {
  closeDialog();
  toast('이전 요청의 처리가 끝났어요. 최신 장소 목록을 확인해 주세요.');
  return loadView();
}

function showPlaceForm(id,googleId) {
  const pending=pendingPlaceWrites.get(placeContext(state.trip.id,id));
  const place={...(pending?.draft||state.places.find(row=>row.id===id)||{})};
  if(googleId&&!pending)place.googlePlaceId=googleId;
  showDialog(id?'장소 수정':'가고 싶은 곳을 저장해요.',`<p>이름만 입력하면 돼요. 함께 보는 장소 목록에 저장해요.</p><form id="place-form" data-trip-id="${state.trip.id}" data-place-id="${id||''}" data-version="${place.version||''}"><div class="form-fields"><label>장소 이름<input name="name" required maxlength="100" value="${esc(place.name)}" autocomplete="off"></label><label>종류 · 선택<select name="category">${Object.entries(placeCategories).map(([value,label])=>`<option value="${value}" ${value===(place.category||'other')?'selected':''}>${label}</option>`).join('')}</select></label><label>짧은 주소 · 선택<input name="address" maxlength="200" value="${esc(place.address)}" autocomplete="off"></label>${state.mapsEnabled?`<input type="hidden" name="googlePlaceId" value="${esc(place.googlePlaceId)}"><p class="hint" data-google-link>Google 연결: ${place.googlePlaceId?'연결됨':'없음'} · 이름·주소는 직접 입력한 값이에요.</p>${place.googlePlaceId?button('unlink-google','Google 연결 해제','secondary'):''}`:''}</div>${formEnd(id?'수정 저장':'저장하기',id?button('delete-place','삭제','text-link danger'):'')}${id?`<div class="delete-confirm" hidden><p>‘${esc(place.name)}’ 장소를 공동 목록에서 삭제할까요? 동행자에게도 보이지 않게 돼요.</p><button type="submit" class="secondary danger" name="operation" value="delete">삭제 확정</button>${button('cancel-delete','삭제 취소','secondary')}</div>`:''}</form>`);
  if(pending)lockPendingPlace(document.querySelector('#place-form'));
}

function lockPendingPlace(form) {
  form.dataset.pending='true';
  form.querySelectorAll('input,select,[data-action="delete-place"],.delete-confirm button').forEach(element=>{element.disabled=true;});
  form.querySelector('button.primary[type="submit"]').textContent='같은 요청 다시 확인';
  form.querySelector('.form-error').textContent='저장 결과를 확인하지 못했어요. 같은 요청을 다시 확인한 뒤 내용을 바꿀 수 있어요. 창을 닫아도 이 탭에서 다시 열어 확인할 수 있어요.';
}

async function savePlace(form,operation) {
  if(form.dataset.conflict==='true'){form.querySelector('.form-error').textContent='최신 내용을 확인하고 저장 기준을 직접 선택해 주세요.';return;}
  const identity=getIdentity(),trip=form.dataset.tripId,id=form.dataset.placeId,context=placeContext(trip,id);
  let pending=pendingPlaceWrites.get(context);
  if (!pending && form.dataset.pending === 'true') return refreshResolvedPlace();
  // Same idempotency key and payload, distinct owner for each in-flight attempt.
  if (pending) pending = {...pending};
  if(!pending) {
    const deleting=operation==='delete';
    const body=deleting?{version:Number(form.dataset.version)}:{name:form.elements.name.value,category:form.elements.category.value,address:form.elements.address.value,...(state.mapsEnabled?{googlePlaceId:form.elements.googlePlaceId.value||null}:{}),...(id?{version:Number(form.dataset.version)}:{})};
    const path=`/api/trips/${trip}/places`+(id?'/'+id:'');
    const method=deleting?'DELETE':id?'PUT':'POST';
    pending={path,method,body,key:intentKey(context,path,method,body),draft:{name:form.elements.name.value,category:form.elements.category.value,address:form.elements.address.value,googlePlaceId:form.elements.googlePlaceId?.value||null,version:form.dataset.version}};
  }
  pendingPlaceWrites.set(context,pending);placeWrites.persist();
  setBusy(form,true);
  try {
    await api(pending.path,pending);
    if(identity!==getIdentity() || pendingPlaceWrites.get(context)!==pending)return;
    pendingPlaceWrites.delete(context);placeWrites.persist();clearIntent(context);
    if(!form.isConnected)return;
    setBusy(form,false);closeDialog();
    toast(pending.method==='DELETE'?'장소를 삭제했어요.':'장소를 저장했어요.');await loadView();
  } catch(error) {
    if(identity!==getIdentity() || pendingPlaceWrites.get(context)!==pending)return;
    if(error.code==='NETWORK'||error.status>=500||error.code==='REQUEST_TIMEOUT') {
      if(form.isConnected){
        setBusy(form,false);
        lockPendingPlace(form);
        focusRecovery(form);
      }
    } else {
      pendingPlaceWrites.delete(context);placeWrites.persist();
      if(!form.isConnected)return;
      setBusy(form,false);
      if(form.dataset.pending==='true') {
        form.dataset.pending='false';form.querySelectorAll('input,select,button').forEach(element=>{element.disabled=false;});
        form.querySelector('button.primary[type="submit"]').textContent=id?'수정 저장':'저장하기';
      }
      formError(form,error);
    }
  }
}

  return Object.freeze({close: closeMap, refresh: refreshPlaceMap, render: renderPlaces,
    showForm: showPlaceForm, resume: resumePlace, save: savePlace});
};

import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/presentation.js';
import '../public/preparation.js';
import '../public/trip-forms.js';
import '../public/conflicts.js';

function fixture() {
  const error = {}, box = {}, saved = [], cleared = [], effects = [];
  const dialog = {open:true};
  const state = {trip:{id:'t'}, members:[{id:'u', displayName:'<동행>'}]};
  const form = {
    id:'task-form', dataset:{tripId:'t', taskId:'k', version:'3'}, isConnected:true,
    elements:{name:{value:'입력'}, status:{value:'todo'}, dueDate:{value:''},
      assigneeId:{value:''}, scope:{value:'private'}},
    querySelector: selector => selector === '.form-error' ? error : box,
  };
  const f = {identity:1, route:'t', form, box, dialog, error, saved, cleared, effects};
  const shared = {
    state, dialog, getIdentity:()=>f.identity, currentRoute:()=>({tripId:f.route, screen:'prep'}),
    api(path, options) {
      saved.push({path, ...options});
      return f.response;
    },
    setBusy: (_, busy) => effects.push(busy),
    formError: (_, err) => effects.push(err.message),
  };
  const preparation = globalThis.createYeomoaPreparation({state});
  f.forms = globalThis.createYeomoaTripForms({
    ...shared, taskBody:preparation.taskBody,
    intentKey: context => context, clearIntent: context => cleared.push(context),
    toast: text => effects.push(text), loadView: () => effects.push('reload'),
    closeDialog: () => effects.push('close'), expired: () => false,
  });
  f.compare = globalThis.createYeomoaConflicts({
    ...shared, statusNames:preparation.statusNames, placeCategories:{food:'식당'},
    dateRange: () => '날짜 미정', fileSize: n => n + '바이트', reservationDetails: r => r.type,
    button: action => action, historyAccessLost: () => effects.push('lost'),
    latestPlan: () => effects.push('itinerary'),
  });
  return f;
}

test('날짜 미정으로 바꾼 여행 수정은 이전 날짜를 보내지 않는다', async () => {
  const {forms, form, saved, cleared} = fixture();
  form.id = 'trip-form';
  delete form.dataset.taskId;
  Object.assign(form.elements, {destination:{value:'제주'}, undecided:{checked:true},
    startDate:{value:'2030-05-05'}, endDate:{value:'2030-05-08'}});
  const dates = [form.elements.startDate, form.elements.endDate];
  const group = {querySelectorAll:()=>dates};
  const field = {checked:true, form:{querySelector:()=>group}};
  forms.changeDates(field);
  assert.ok(group.hidden && dates.every(input => input.disabled && !input.required));
  await forms.save(form);
  assert.deepEqual(saved, [{path:'/api/trips/t', method:'PUT', key:'trip-form:t:new:PUT',
    body:{name:'입력', destination:'제주', startDate:null, endDate:null, version:3}}]);
  assert.deepEqual(cleared, [saved[0].key]);
  field.checked = false;
  forms.changeDates(field);
  assert.ok(!group.hidden && dates.every(input => !input.disabled && input.required));
});

test('충돌 비교는 작성 중인 입력과 기준 버전을 바꾸지 않고 재저장·삭제를 막는다', async () => {
  const f = fixture();
  f.form.dataset.conflict = 'true';
  f.response = {task:{version:4, name:'<최신>', status:'done', scope:'private', assigneeId:'u'}};
  await f.compare.latest(f.form);
  assert.match(f.box.innerHTML, /&lt;최신&gt;.*완료.*나만 보기.*&lt;동행&gt;/);
  assert.equal(f.form.dataset.latestVersion, 4);
  assert.equal(f.form.dataset.version, '3');
  assert.equal(f.form.elements.name.value, '입력');
  await f.forms.save(f.form);
  await f.forms.save(f.form,'delete');
  assert.deepEqual(f.saved, [{path:'/api/trips/t/tasks/k'}]);
  assert.match(f.error.textContent, /최신 내용/);
});

test('준비 추가와 삭제는 버전, 선택 항목과 재시도 키 범위를 구분한다', async () => {
  const {forms, form, saved} = fixture();
  await forms.save(form,'delete');
  form.dataset.taskId = '';
  await forms.save(form);
  assert.deepEqual(saved, [
    {path:'/api/trips/t/tasks/k', method:'DELETE', key:'task-form:t:k:DELETE', body:{version:3}},
    {path:'/api/trips/t/tasks', method:'POST', key:'task-form:t:new:POST',
      body:{name:'입력', status:'todo', dueDate:null, assigneeId:null, scope:'private'}},
  ]);
});

test('계정이 바뀌거나 닫히거나 교체된 폼의 늦은 성공·실패는 새 창과 저장 키에 영향을 주지 않는다', async () => {
  for (const send of [f => f.forms.save(f.form), f => f.forms.saveTemplate(f.form, {}), f => f.compare.latest(f.form)]) {
    for (const invalidate of [f => f.identity++, f => f.dialog.open = false, f => f.form.isConnected = false]) {
      for (const ok of [true, false]) {
        const f = fixture();
        const request = Promise.withResolvers();
        f.response = request.promise;
        const pending = send(f);
        invalidate(f);
        if (ok) request.resolve({task:{version:10}, created:1});
        else request.reject(new Error('늦은 오류'));
        await pending;
        assert.deepEqual(f.effects,[true]);
        assert.deepEqual(f.cleared,[]);
        assert.equal(f.form.dataset.latestVersion, undefined);
      }
    }
  }
});

test('최신 여행의 접근 상실과 개별 항목의 조회 실패를 구분한다', async () => {
  for (const [id, route, lost] of [['trip-form','t',true],['trip-form','other',false],['task-form','t',false]]) {
    const f = fixture();
    f.form.id = id;
    f.route = route;
    f.response = Promise.reject(Object.assign(new Error('조회 실패'),{status:404}));
    await f.compare.latest(f.form);
    assert.deepEqual(f.effects,[true, lost ? 'lost' : '조회 실패', false]);
  }
});

test('장소·예약·첨부의 최신 경로와 비교 내용은 분리하고 일정은 전용 비교를 사용한다', async () => {
  for (const [id, ids, data, path, label] of [
    ['place-form',{placeId:'p'},{place:{category:'food', address:'<주소>'}},'places/p','&lt;주소&gt;'],
    ['reservation-form',{reservationId:'r'},{reservation:{type:'숙박'}},'reservations/r','숙박'],
    ['file-delete-form',{reservationId:'r',fileId:'f'},{attachment:{size:12}},'reservations/r/attachments/f','12바이트'],
  ]) {
    const f = fixture();
    Object.assign(f.form,{id, dataset:{tripId:'t', ...ids}});
    f.response = data;
    Object.assign(Object.values(data)[0],{version:2, name:'기존'});
    await f.compare.latest(f.form);
    assert.equal(f.saved[0].path, '/api/trips/t/' + path);
    assert.ok(f.box.innerHTML.includes(label));
  }
  const f = fixture();
  f.form.id = 'itinerary-form';
  await f.compare.latest(f.form);
  assert.deepEqual(f.effects,['itinerary']);
  assert.deepEqual(f.saved,[]);
});

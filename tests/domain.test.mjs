import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarDate, tripInput, taskInput, completion} from '../server/domain.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('calendar dates preserve strings and distinguish real leap days and century rules', () => {
  for (const date of ['2028-02-29','2000-02-29','0001-01-01','9999-12-31']) assert.equal(calendarDate(date), date);
  for (const date of ['2027-02-29','1900-02-29','2028-02-30','2027-04-31','2027-00-01','2027-13-01','0000-01-01','2027-1-01','2027-01-00','2027-01-01T00:00Z',12]) {
    assert.throws(() => calendarDate(date), {status:400});
  }
  assert.equal(calendarDate(''), null);
});

test('trips allow undecided or paired ordered dates, including a same-day trip', () => {
  const base = {name:' 봄 여행 ', destination:' 제주 '};
  assert.deepEqual(tripInput(base), {name:'봄 여행', destination:'제주', startDate:null, endDate:null});
  assert.equal(tripInput({...base,startDate:'2028-02-29',endDate:'2028-02-29'}).endDate, '2028-02-29');
  for (const dates of [{startDate:'2028-02-29'}, {endDate:'2028-02-29'}, {startDate:'2028-03-01',endDate:'2028-02-29'}]) assert.throws(() => tripInput({...base,...dates}), {status:400});
  assert.throws(() => tripInput({...base,actorId:'forged'}), {code:'UNKNOWN_FIELD'});
});

test('task defaults require no assignee and validate statuses, privacy, version and due dates', () => {
  assert.deepEqual(taskInput({name:'보험 확인'}), {name:'보험 확인', status:'todo', scope:'shared', dueDate:null, assigneeId:null});
  const task = taskInput({name:'서류',status:'na',scope:'private',dueDate:'2028-02-29',assigneeId:'member',version:2}, true);
  assert.equal(task.assigneeId, 'member');
  for (const body of [{status:'paid'}, {scope:'everyone'}, {dueDate:'2027-02-29'}, {assigneeId:2}, {creatorId:'forged'}, {name:'x'.repeat(101)}]) assert.throws(() => taskInput({name:'서류',...body}), {status:400});
  for (const version of [0,-1,1.2,'1',undefined]) assert.throws(() => taskInput({name:'서류',version}, true), {code:'INVALID_VERSION'});
});

test('completion excludes N/A and stays finite when there is no denominator', () => {
  assert.deepEqual(completion([]), {done:0,total:0,percent:0});
  assert.deepEqual(completion([{status:'na'}]), {done:0,total:0,percent:0});
  assert.deepEqual(completion(['done','todo','progress','na'].map(status => ({status}))), {done:1,total:3,percent:33});
  assert.deepEqual(completion([{status:'done'},{status:'na'}]), {done:1,total:1,percent:100});
});

const {historyRow, tripDates, departure, shiftDay, taskDueLabel} = vm.runInNewContext(
  readFileSync(new URL('../public/presentation.js', import.meta.url),'utf8') + '\nYeomoaPresentation'
);

test('ticket dates keep leap days, cross-year nights and undecided trips', () => {
  assert.match(tripDates({startDate:'2028-02-28',endDate:'2028-03-01'}), /2박 3일/);
  assert.match(tripDates({startDate:'2028-12-31',endDate:'2029-01-01'}), /2029.*1박 2일/);
  assert.equal(tripDates({}), '날짜 미정');
  assert.equal(departure(null).label, '날짜 미정');
});

test('history distinguishes booking, payment, moves, day order and neutral deleted labels without values', () => {
  const base={id:'9007199254740999',occurredAt:'2026-12-21T02:03:04.567Z',actor:{displayName:'하린'},subject:{kind:'reservation',labelState:'current',label:'숙소'}};
  const row=historyRow({...base,eventCode:'reservation.updated',fieldGroups:['booking_status','payment_status']});
  assert.match(row,/예약 수정 · 예약 상태, 결제 상태/);
  assert.match(row,/datetime="2026-12-21T02:03:04.567Z"/);
  assert.match(row,/9007199254740999/);
  for(const [code,text,subject] of [
    ['reservation.cancelled','예약 취소',base.subject],
    ['itinerary.moved','일정 날짜 이동',{kind:'itinerary',labelState:'current',label:'일정'}],
    ['itinerary.deleted','삭제되었거나 확인할 수 없는 일정',{kind:'itinerary',labelState:'unavailable',label:'과거 비공개 제목'}],
    ['itinerary.reordered','하루 일정 순서 변경',{kind:'day',labelState:'day',label:'2027-03-25 일정'}]
  ]) {
    const value=historyRow({...base,eventCode:code,subject,fieldGroups:[]});
    assert.match(value,new RegExp(text));assert.doesNotMatch(value,/과거 비공개 제목|data-action|chevron/);
  }
});

test('history escapes user strings and keeps unknown labels and invalid instants neutral', () => {
  const payload='<img src=x onerror="alert(1)">';
  const row=historyRow({id:'1',eventCode:payload,occurredAt:'invalid',actor:{displayName:payload},subject:{kind:'reservation',labelState:'current',label:payload},fieldGroups:['booking_status',payload]});
  assert.doesNotMatch(row,/<img|<script|alert\(1\).*<\/script>/);
  assert.match(row,/&lt;img/);assert.match(row,/공동 정보 변경 · 예약 상태, 기타 변경/);assert.match(row,/시각 확인 불가/);
  assert.match(historyRow({subject:{kind:'reservation',labelState:'unavailable',label:payload}}),/확인할 수 없는 예약/);
});

test('preparation and reminder dates share leap-day, year and supported range boundaries', () => {
  assert.equal(shiftDay('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDay('0001-01-01', -1), null);
  assert.equal(shiftDay('9999-12-31', 1), null);
  assert.equal(taskDueLabel('2028-01-01','2027-12-31'), '내일 마감');
  assert.equal(taskDueLabel('2028-02-29','2028-02-29'), '오늘 마감');
  assert.equal(taskDueLabel('2028-02-29','2028-03-01'), '기한 지남');
});

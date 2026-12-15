import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarDate, tripInput, taskInput, completion} from '../server/domain.mjs';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/account.js', import.meta.url), 'utf8');
function fixture(kind, response = async () => ({user: {id: 'owner', displayName: '새 이름'}})) {
  const state = {user: {id: 'owner', displayName: '<동행>', username: 'synthetic', accountVersion: 4}, accountEnabled: true};
  const observed = {identity: 1, calls: [], dialogs: [], intents: [], notifications: 0};
  const error = {}, passwords = [{value: 'synthetic-current'}, {value: 'synthetic-new'}];
  const fields = {displayName: '새 이름', currentPassword: 'synthetic-current', newPassword: 'synthetic-new', repeat: 'synthetic-new', confirm: '회원 탈퇴'};
  const form = {dataset: {account: kind, version: '4'}, managed: [{id: 'trip', version: 3}], isConnected: true,
    elements: {repeat: {focus() { observed.focused = true; }}},
    querySelector: () => error, querySelectorAll: selector => selector.includes('password') ? passwords : [{dataset: {handover: 'trip'}, value: 'next-admin'}]};
  const loading = {isConnected: true}, previewForm = {};
  const dialog = {open: true, close() { observed.calls.push('close'); }, querySelector: selector => selector === '#withdraw-loading' ? loading : previewForm};
  const auth = {};
  const context = {history: {replaceState: (...args) => observed.calls.push(['history', ...args])},
    FormData: class {get(name) { return fields[name]; }}};
  runInNewContext(source, context);
  const api = context.createYeomoaAccount({
    state, dialog, auth, getIdentity: () => observed.identity, icon: () => '<svg></svg>',
    esc: value => String(value).replaceAll('<', '&lt;'), button: (action, label) => '<button data-action="' + action + '">' + label,
    showDialog: (title, html) => observed.dialogs.push({title, html}), formEnd: () => '',
    api: async (...args) => { observed.calls.push(args); return response(...args); },
    intentKey: (...args) => { observed.intents.push(args); return 'profile-key'; },
    clearIntent: key => observed.calls.push(['clearIntent', key]), setBusy: (form, busy) => { form.busy = busy; },
    toast: message => observed.calls.push(message), loadView: async () => observed.calls.push('load'),
    notify: () => observed.notifications++, clearIdentity: purge => observed.calls.push(['clearIdentity', purge]),
    renderShell: () => observed.calls.push('shell'), renderAuth: () => observed.calls.push('auth'),
    clearOfflineData: async () => observed.calls.push('offline'), expired: () => false,
  });
  return {api, state, observed, form, fields, error, passwords, auth, loading, previewForm};
}

test('이름 변경만 멱등 키를 쓰고 현재 계정과 화면을 갱신한다', async () => {
  const f = fixture('profile');
  await f.api.save(f.form);
  const [path, options] = f.observed.calls[0];
  assert.equal(path, '/api/account/profile');
  assert.equal(options.key, 'profile-key');
  assert.equal(JSON.stringify(options.body), '{"version":4,"displayName":"새 이름"}');
  assert.equal(f.state.user.displayName, '새 이름');
  assert.equal(f.observed.notifications, 0);
  assert.ok(f.observed.calls.includes('load'));
});

test('계정 메뉴와 입력 화면은 주입한 아이콘·이스케이프를 사용한다', () => {
  const f = fixture('profile');
  f.api.menu();
  assert.match(f.observed.dialogs.at(-1).html, /<svg>/);
  assert.match(f.observed.dialogs.at(-1).html, /&lt;동행>/);
  f.api.form('profile');
  assert.match(f.observed.dialogs.at(-1).html, /data-version="4"/);
  f.api.form('password');
  assert.match(f.observed.dialogs.at(-1).html, /autocomplete="current-password"/);
  assert.match(f.observed.dialogs.at(-1).html, /autocomplete="new-password"/);
});

test('비밀번호 불일치는 전송하지 않고 성공 요청은 비밀을 재시도 기록에 넣지 않는다', async () => {
  const bad = fixture('password');
  bad.fields.repeat = 'different';
  await bad.api.save(bad.form);
  assert.equal(bad.observed.calls.length, 0);
  assert.equal(bad.observed.focused, true);
  const good = fixture('password');
  await good.api.save(good.form);
  assert.equal(good.observed.intents.length, 0);
  assert.equal(good.observed.calls[0][1].key, undefined);
  assert.equal(good.observed.notifications, 1);
  assert.equal(good.auth.mode, 'login');
  assert.match(good.auth.notice, /비밀번호를 변경/);
  assert.deepEqual(good.observed.calls.slice(-3), ['shell', 'auth', 'offline']);
  assert.ok(good.passwords.every(input => input.value === ''));
});

test('계정이 바뀌면 이전 프로필 응답을 적용하지 않고 비밀번호는 지운다', async () => {
  let finish;
  const f = fixture('profile', () => new Promise(resolve => { finish = resolve; }));
  const saving = f.api.save(f.form);
  f.observed.identity++;
  f.state.user = {id: 'other'};
  finish({user: {id: 'owner'}});
  await saving;
  assert.equal(f.state.user.id, 'other');
  assert.equal(f.observed.calls.includes('load'), false);
  assert.ok(f.passwords.every(input => input.value === ''));
});

test('탈퇴는 확인 문구와 여행별 인계 선택을 검증한다', async () => {
  const f = fixture('withdraw');
  f.fields.confirm = '아니오';
  await f.api.save(f.form);
  assert.equal(f.observed.calls.length, 0);
  f.fields.confirm = '회원 탈퇴';
  await f.api.save(f.form);
  const [path, options] = f.observed.calls[0];
  assert.equal(path, '/api/account');
  assert.equal(options.method, 'DELETE');
  assert.equal(JSON.stringify(options.body.managed), '[{"id":"trip","version":3,"successor":"next-admin"}]');
  assert.equal(f.observed.intents.length, 0);
  assert.match(f.auth.notice, /탈퇴가 완료/);
});

test('충돌·결과 불확실·크기 제한 오류를 구분하고 비밀번호를 지운다', async () => {
  for (const [status, code, expected] of [[409, '', /최신 내용을/], [0, 'NETWORK', /상태 확인/], [413, '', /16KB/]]) {
    const f = fixture('withdraw', async () => { throw Object.assign(new Error('failed'), {status, code}); });
    await f.api.save(f.form);
    assert.match((f.error.innerHTML || '') + (f.error.textContent || ''), expected);
    assert.equal(f.form.busy, false);
    assert.ok(f.passwords.every(input => input.value === ''));
  }
});

test('탈퇴 미리보기는 다른 계정과 닫힌 화면의 늦은 결과를 표시하지 않는다', async () => {
  for (const detached of [false, true]) {
    let finish;
    const f = fixture('withdraw', () => new Promise(resolve => { finish = resolve; }));
    const loading = f.api.preview();
    if (detached) f.loading.isConnected = false;
    else f.state.user = {id: 'other'};
    finish({user: {id: 'owner'}, managed: []});
    await loading;
    assert.equal(f.observed.dialogs.length, 1);
  }
});

test('탈퇴 미리보기에서 혼자 쓰는 여행과 동명이인 인계 후보를 구분한다', async () => {
  const managed = [{id: 'solo', name: '<혼자>', others: []}, {id: 'shared', name: '동행', others: [
    {id: 'abcdef-one', displayName: '모아'}, {id: 'ghijkl-two', displayName: '모아'},
  ]}];
  const f = fixture('withdraw', async () => ({user: {id: 'owner', accountVersion: 4}, managed}));
  await f.api.preview();
  const html = f.observed.dialogs.at(-1).html;
  assert.match(html, /함께 삭제되는 나만의 여행 1개/);
  assert.match(html, /&lt;혼자>/);
  assert.match(html, /모아 · abcdef/);
  assert.match(html, /모아 · ghijkl/);
  assert.equal(f.previewForm.managed, managed);
});

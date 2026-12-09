// 模擬時鐘端 API (simulator/device_api.js) 測試：node simulator/tools/test_device_api.js
const assert = require('node:assert/strict');
const path = require('path');
const AC = require(path.join(__dirname, '..', 'alarm_core.js'));
const DeviceApi = require(path.join(__dirname, '..', 'device_api.js'));

const T0 = Date.UTC(2026, 10, 16, 0, 0, 0) / 1000;

// 假的時鐘端：記錄 API 對它做了什麼
function fakeHost() {
  const h = {
    t: T0, st: AC.createState(), saves: 0, shownCode: null, hidden: 0, logs: [], tests: [], store: {},
    settings: { tz: 'CST-8', brightness: 5, nightDim: { enabled: true, from: '23:00', to: '07:00', level: 1 }, clockStyle: 'hybrid' },
    now: () => h.t,
    state: () => h.st,
    save: () => { h.saves++; },
    showPairCode: (c, sec) => { h.shownCode = c; h.shownSec = sec; },
    hidePairCode: () => { h.hidden++; },
    log: (text) => h.logs.push(text),
    storage: { get: (k) => h.store[k], set: (k, v) => { h.store[k] = v; } },
    getSettings: () => h.settings,
    applySettings: (s) => { Object.assign(h.settings, s); },
  };
  return h;
}
const mk = () => { const h = fakeHost(); return { h, api: DeviceApi.create(h) }; };
const call = (api, m, p, body, token) => api.handle(m, p, body, token);
const pair = (h, api, name = 'iPhone') => {
  call(api, 'POST', '/api/pair/start');
  return call(api, 'POST', '/api/pair/confirm', { code: h.shownCode, name }).json.token;
};

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('✓', name); }
  catch (e) { console.log('✗', name, '\n ', e.message); process.exitCode = 1; }
};

test('stateShape', () => {
  const { api } = mk();
  const r = call(api, 'GET', '/api/state');
  assert.equal(r.status, 200);
  for (const k of ['now', 'timeValid', 'alarms', 'settings', 'active', 'missed', 'themes']) assert.ok(k in r.json, k);
  assert.equal(r.json.themes.length, 13);
  assert.deepEqual(r.json.settings, { ringMin: 2, maxAuto: 3, defaultSnooze: 9 });
});

// 網頁用時鐘設定的時區顯示時間 (規格書第八節「時區」)：state 帶目前的 UTC 偏移秒數
test('stateUtcOffset', () => {
  const { h, api } = mk();
  assert.equal(call(api, 'GET', '/api/state').json.utcOffset, 0, 'host without a time zone → 0');
  h.utcOffset = (t) => (t === h.t ? 8 * 3600 : -1);
  assert.equal(call(api, 'GET', '/api/state').json.utcOffset, 28800, 'offset at the current time');
});

test('crudAlarm', () => {
  const { h, api } = mk();
  const c = call(api, 'POST', '/api/alarms', { hour: 7, minute: 10, days: 0x1F, style: 0, label: '上班' });
  assert.equal(c.status, 200);
  const id = c.json.id;
  assert.equal(h.st.alarms[0].snooze, 9);
  assert.equal(h.st.alarms[0].armedAt, T0);
  assert.equal(call(api, 'PUT', `/api/alarms/${id}`, { minute: 20, enabled: false }).status, 200);
  assert.equal(h.st.alarms[0].minute, 20);
  assert.equal(h.st.alarms[0].enabled, false);
  assert.equal(call(api, 'DELETE', `/api/alarms/${id}`).status, 200);
  assert.equal(h.st.alarms.length, 0);
  assert.equal(call(api, 'DELETE', `/api/alarms/${id}`).status, 404);
  assert.ok(h.saves >= 3);
});

test('rejectsInvalid', () => {
  const { api } = mk();
  const base = { hour: 7, minute: 0, days: 0, style: 0 };
  const err = (b) => { const r = call(api, 'POST', '/api/alarms', Object.assign({}, base, b)); assert.equal(r.status, 400); return r.json.error; };
  assert.equal(err({ snooze: 0 }), 'snooze');
  assert.equal(err({ snooze: 31 }), 'snooze');
  assert.equal(err({ label: '一二三四五六' }), 'label');
  for (let i = 0; i < 64; i++) assert.equal(call(api, 'POST', '/api/alarms', base).status, 200);
  assert.equal(err({}), 'full');
});

test('missedAction', () => {
  const { h, api } = mk();
  const id = call(api, 'POST', '/api/alarms', { hour: 7, minute: 0, days: 0x7F, style: 0 }).json.id;
  h.st.missed.push({ id, count: 2, last: T0 });
  assert.equal(call(api, 'POST', `/api/missed/${id}`, { action: 'disable' }).status, 200);
  assert.equal(h.st.alarms[0].enabled, false);
  assert.deepEqual(h.st.missed, []);
  assert.equal(call(api, 'POST', `/api/missed/${id}`, { action: 'bogus' }).status, 400);
});

test('pairFlow', () => {
  const { h, api } = mk();
  assert.equal(call(api, 'GET', '/api/settings').status, 401);
  assert.equal(call(api, 'GET', '/api/settings').json.error, 'pair');
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
  assert.match(h.shownCode, /^\d{6}$/);
  const wrong = h.shownCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) assert.equal(call(api, 'POST', '/api/pair/confirm', { code: wrong, name: 'x' }).json.error, 'code');
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code: wrong, name: 'x' }).json.error, 'locked');
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code: h.shownCode, name: 'x' }).json.error, 'locked');
  h.t += 3;    // 產生驗證碼有 3 秒冷卻
  call(api, 'POST', '/api/pair/start');
  assert.equal(h.shownSec, 30, 'clock shows the code for 30 s');
  h.t += 31;   // 驗證碼 30 秒有效
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code: h.shownCode, name: 'x' }).json.error, 'expired');
  const token = pair(h, api);
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.ok(h.hidden >= 1, 'pair code hidden after success');
  assert.equal(call(api, 'GET', '/api/settings', null, token).status, 200);
  assert.equal(call(api, 'GET', '/api/settings', null, 'nope').status, 401);
});

test('pairingPersists', () => {
  const h = fakeHost();
  const token = pair(h, DeviceApi.create(h));
  const again = DeviceApi.create(h);   // 重開機
  assert.equal(call(again, 'GET', '/api/settings', null, token).status, 200);
});

test('deviceLimit', () => {
  const { h, api } = mk();
  const tokens = [];
  for (let i = 0; i < 8; i++) { tokens.push(pair(h, api, 'd' + i)); h.t += 10; }
  call(api, 'GET', '/api/settings', null, tokens[0]);   // d0 剛用過，d1 變成最久未使用
  h.t += 10;
  const ninth = pair(h, api, 'd8');
  assert.equal(call(api, 'GET', '/api/settings', null, ninth).status, 200);
  assert.equal(call(api, 'GET', '/api/settings', null, tokens[0]).status, 200);
  assert.equal(call(api, 'GET', '/api/settings', null, tokens[1]).status, 401);
});

test('monsterShape', () => {
  const { h, api } = mk();
  assert.equal(call(api, 'GET', '/api/monster').status, 503);
  const mon = { form: 'sp3_4', species: 3, speciesName: '角角獸', formName: '戰角', stage: 4, stageName: '完全體', ageMin: 20000,
    hunger: 3, mood: 2, power: 40, poop: 1, sick: false, sleeping: false, wins: 5, losses: 2, nextEvolveMin: null,
    sprite: ['#..#', '####'], dex: [{ form: 'sp3_4', speciesName: '角角獸', formName: '戰角', stage: 4, ageMin: 20000, active: true, sprite: ['#'] }] };
  h.monster = () => mon;
  const r = call(DeviceApi.create(h), 'GET', '/api/monster');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, mon);
  assert.equal(r.json.dex.filter((d) => d.active).length, 1);
});

// 天氣地點 (規格書第二節「天氣、室內溫濕度與 SNOOZE 切換鍵」)：null 或 {name, lat, lon}
test('settingsWeather', () => {
  const { h, api } = mk();
  const tok = pair(h, api);
  let applied = null;
  h.applySettings = (b) => { applied = b; };
  const post = (b) => call(api, 'POST', '/api/settings', b, tok);
  for (const w of [5, 'Taipei', {}, { name: '', lat: 25, lon: 121 }, { name: 'x'.repeat(61), lat: 25, lon: 121 }, { name: '台北', lat: 91, lon: 121 },
    { name: '台北', lat: 25, lon: -181 }, { name: '台北', lat: '25', lon: 121 }, { name: 5, lat: 25, lon: 121 }, { name: '台北', lat: 25 }])
    assert.equal(post({ weather: w }).json.error, 'weather', JSON.stringify(w));
  assert.equal(post({ weather: { name: '臺北市, 臺灣', lat: 25.05306, lon: 121.52639 } }).status, 200);
  assert.deepEqual(applied, { weather: { name: '臺北市, 臺灣', lat: 25.05306, lon: 121.52639 } });
  assert.equal(post({ weather: null }).status, 200, 'null clears the location');
  assert.deepEqual(applied, { weather: null });
});

// 全靜音 (規格書第二節)：silent 必須是布林
test('settingsSilent', () => {
  const { h, api } = mk();
  const tok = pair(h, api);
  let applied = null;
  h.applySettings = (b) => { applied = b; };
  for (const v of [1, 'true', null, {}]) assert.equal(call(api, 'POST', '/api/settings', { silent: v }, tok).json.error, 'silent', JSON.stringify(v));
  assert.equal(call(api, 'POST', '/api/settings', { silent: true }, tok).status, 200);
  assert.deepEqual(applied, { silent: true });
});

test('settingsValidate', () => {
  const { h, api } = mk();
  const tok = pair(h, api);
  const post = (b) => call(api, 'POST', '/api/settings', b, tok);
  assert.equal(post({ ringMin: 0 }).json.error, 'ringMin');
  assert.equal(post({ maxAuto: 6 }).json.error, 'maxAuto');
  assert.equal(post({ brightness: 9 }).json.error, 'brightness');
  assert.equal(post({ defaultSnooze: 31 }).json.error, 'defaultSnooze');
  assert.equal(post({ clockStyle: 'fancy' }).json.error, 'clockStyle');
  assert.equal(post({ nightDim: { enabled: true, from: '25:00', to: '07:00', level: 1 } }).json.error, 'nightDim');
  assert.equal(post({ tz: '' }).json.error, 'tz');
  assert.equal(post({ ringMin: 3, maxAuto: 0, defaultSnooze: 5, brightness: 8, clockStyle: 'original' }).status, 200);
  assert.deepEqual(h.st.settings, { ringMin: 3, maxAuto: 0, defaultSnooze: 5 });
  assert.equal(h.settings.brightness, 8);
  assert.equal(h.settings.clockStyle, 'original');
  assert.deepEqual(DeviceApi.CLOCK_STYLES, require('../clock_face.js').STYLE_IDS);   // 網頁與時鐘畫面的樣式清單一致
  for (const id of DeviceApi.CLOCK_STYLES) assert.equal(post({ clockStyle: id }).status, 200, id);
  const g = call(api, 'GET', '/api/settings', null, tok).json;
  assert.equal(g.ringMin, 3);
  assert.equal(g.brightness, 8);
});

test('logRing', () => {
  // 上限以實際佔用估算：每行 UTF-8 位元組 + LOG_LINE_OVERHEAD
  const log = DeviceApi.createLog(16384);
  const cost = (t) => Buffer.byteLength(t, 'utf8') + DeviceApi.LOG_LINE_OVERHEAD;
  for (let i = 0; i < 400; i++) log.add(1000 + i, '穿插動畫：鬧鐘・俄羅斯方塊（排程）' + i);
  const page = (n) => log.since(n);
  // 逐批拿完 (一次最多 LOG_PAGE 行)
  const got = [];
  let next = 0;
  for (let k = 0; k < 10; k++) { const r = page(next); got.push(...r.lines); if (!r.lines.length) break; assert.ok(r.lines.length <= DeviceApi.LOG_PAGE); next = r.next; }
  assert.equal(DeviceApi.LOG_PAGE, 100);
  const bytes = got.reduce((n, l) => n + cost(l.text), 0);
  assert.ok(bytes <= 16384, 'bytes ' + bytes);
  assert.ok(got.length > 150 && got.length < 250, 'lines ' + got.length);
  for (let i = 1; i < got.length; i++) assert.equal(got[i].seq, got[i - 1].seq + 1);
  assert.equal(got[got.length - 1].seq, 400);
  const first = page(0);
  assert.equal(first.lines.length, 100);
  assert.equal(first.next, first.lines[99].seq, 'next = last returned seq when more remain');
  assert.equal(page(398).next, 400);
  assert.deepEqual(page(398).lines.map((l) => l.seq), [399, 400]);
  assert.deepEqual(page(400), { lines: [], next: 400 });
  const { h, api } = mk();
  h.logSince = (n) => log.since(n);
  const tok = pair(h, api);
  assert.deepEqual(call(api, 'GET', '/api/log?since=399', null, tok).json.lines.map((l) => l.seq), [400]);
  assert.equal(call(api, 'GET', '/api/log', null, tok).json.lines.length, 100);
});

test('testCommands', () => {
  const { h, api } = mk();
  h.runTest = (cmd) => { h.tests.push(cmd); return true; };
  const tok = pair(h, api);
  for (const cmd of ['theme:0', 'theme:12:clip:3', 'simple', 'missed', 'pet:poop', 'pet:skip 60']) {
    assert.equal(call(api, 'POST', '/api/test', { cmd }, tok).status, 200, cmd);
  }
  assert.deepEqual(h.tests, ['theme:0', 'theme:12:clip:3', 'simple', 'missed', 'pet:poop', 'pet:skip 60']);
  for (const cmd of ['theme:13', 'rm -rf', 'pet:', '']) assert.equal(call(api, 'POST', '/api/test', { cmd }, tok).status, 400, cmd);
});

test('systemInfo', () => {
  const { h, api } = mk();
  h.system = () => ({ version: 'v0.1' });
  const tok = pair(h, api);
  assert.deepEqual(call(api, 'GET', '/api/system', null, tok).json, { version: 'v0.1' });
});

test('revokeDevice', () => {
  const { h, api } = mk();
  const a = pair(h, api, 'A');
  const b = pair(h, api, 'B');
  const list = call(api, 'GET', '/api/devices', null, a).json;
  assert.deepEqual(list.map((d) => [d.name, d.self]), [['A', true], ['B', false]]);
  assert.ok(list.every((d) => !('token' in d)), 'tokens never leave the device');
  assert.equal(call(api, 'DELETE', `/api/devices/${list[1].id}`, null, a).status, 200);
  assert.equal(call(api, 'GET', '/api/settings', null, b).status, 401);
  assert.equal(call(api, 'GET', '/api/settings', null, a).status, 200);
});

test('updateFlow', () => {
  const { h, api } = mk();
  h.isRinging = () => false;
  h.onUpdated = (name) => { h.updated = name; };
  const tok = pair(h, api);
  const status = () => call(api, 'GET', '/api/update/status', null, tok).json;
  assert.deepEqual(status(), { phase: 'idle', pct: 0, error: null });
  assert.equal(call(api, 'POST', '/api/update', { name: 'ikea_clock.ino.bin', size: 1500000 }, tok).status, 200);
  assert.equal(status().phase, 'upload');
  assert.equal(call(api, 'POST', '/api/update', { name: 'x.bin', size: 1000 }, tok).json.error, 'busy');
  const seen = new Set();
  for (let i = 0; i < 20; i++) { h.t += 1; const s = status(); seen.add(s.phase); assert.ok(s.pct >= 0 && s.pct <= 100); }
  assert.deepEqual([...seen], ['upload', 'verify', 'reboot', 'done']);
  assert.equal(h.updated, 'ikea_clock.ino.bin');
  assert.equal(status().pct, 100);
  assert.equal(call(api, 'POST', '/api/update', { name: 'again.bin', size: 1000 }, tok).status, 200, 'can update again after done');
});

test('updateRejects', () => {
  const { h, api } = mk();
  let ringing = false;
  h.isRinging = () => ringing;
  h.onUpdated = () => {};
  const tok = pair(h, api);
  const up = (b) => call(api, 'POST', '/api/update', b, tok);
  assert.equal(up({ name: 'x.bin', size: 1728 * 1024 + 1 }).json.error, 'size');
  assert.equal(up({ name: 'x.bin', size: 0 }).json.error, 'size');
  assert.equal(up({ name: 'x.hex', size: 1000 }).json.error, 'type');
  ringing = true;
  const r = up({ name: 'x.bin', size: 1000 });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'ringing');
  assert.equal(call(api, 'POST', '/api/update', { name: 'x.bin', size: 1000 }).status, 401, 'needs pairing');
});

test('editingRingingAlarmNotifiesHost', () => {
  const { h, api } = mk();
  h.events = [];
  h.onAlarmEvents = (evs) => h.events.push(...evs);
  const id = call(api, 'POST', '/api/alarms', { hour: 0, minute: 0, days: 0x7F, style: 1 }).json.id;
  h.st.active = { id, occurrence: T0, phase: 'ring', phaseStart: T0, auto: 0 };
  call(api, 'PUT', `/api/alarms/${id}`, { minute: 30 });
  assert.deepEqual(h.events, [{ type: 'stop', id }]);
  h.st.active = { id, occurrence: T0, phase: 'snooze', phaseStart: T0, auto: 1 };
  call(api, 'DELETE', `/api/alarms/${id}`);
  assert.deepEqual(h.events, [{ type: 'stop', id }, { type: 'stop', id }]);
});

test('pollingDoesNotWearStorage', () => {
  const { h, api } = mk();
  const tok = pair(h, api);
  let writes = 0;
  const set = h.storage.set;
  h.storage.set = (k, v) => { writes++; set(k, v); };
  for (let i = 0; i < 1800; i++) { h.t += 2; call(api, 'GET', '/api/settings', null, tok); }   // 1 小時、每 2 秒
  assert.ok(writes <= 2, 'writes ' + writes);
});

test('pairStartCooldown', () => {
  const { h, api } = mk();
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
  const first = h.shownCode;
  const r = call(api, 'POST', '/api/pair/start');
  assert.equal(r.status, 429);
  assert.equal(r.json.error, 'wait');
  assert.equal(h.shownCode, first, 'code on screen unchanged');
  h.t += 3;    // 「重新產生」只擋連點：3 秒後就能換新的一組
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
  assert.notEqual(h.shownCode, first, 'a new code is on screen');
  assert.notEqual(call(api, 'POST', '/api/pair/confirm', { code: first, name: 'x' }).status, 200, 'old code no longer works');
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code: h.shownCode, name: 'x' }).status, 200);
});

test('pairGlobalLockout', () => {
  const { h, api } = mk();
  const wrong = (c) => (c === '000000' ? '111111' : '000000');
  for (let round = 0; round < 4; round++) {
    assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
    for (let i = 0; i < 5; i++) call(api, 'POST', '/api/pair/confirm', { code: wrong(h.shownCode) });
    h.t += 30;
  }
  const r = call(api, 'POST', '/api/pair/start');   // 已累計 20 次錯誤
  assert.equal(r.status, 429);
  assert.equal(r.json.error, 'locked');
  h.t += 600;
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code: h.shownCode, name: 'ok' }).status, 200);
});

test('pairCancelByClockKey', () => {
  const { h, api } = mk();
  call(api, 'POST', '/api/pair/start');
  const code = h.shownCode, hidden = h.hidden;
  api.cancelPair('按鍵');
  assert.equal(h.hidden, hidden + 1, 'code hidden from the screen');
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code, name: 'x' }).json.error, 'expired');
  assert.equal(call(api, 'POST', '/api/pair/start').json.error, 'wait', 'cancel keeps the cooldown');
  h.t += 1;
  assert.equal(call(api, 'POST', '/api/pair/start').json.retryAfter, 2, 'tells the page when to retry');
  h.t += 2;
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200);
});

test('pairCancelRoute', () => {
  const { h, api } = mk();
  assert.equal(call(api, 'POST', '/api/pair/cancel').status, 200, 'cancel with nothing pending is harmless');
  const start = call(api, 'POST', '/api/pair/start').json;
  assert.match(start.cancelKey, /^[0-9a-f]{16}$/, 'start returns a key only the requesting page knows');
  const code = h.shownCode, hidden = h.hidden;
  // 別台裝置不能收起驗證碼 (規格書第八節：/api/pair/cancel 不需登入)
  for (const b of [null, {}, { key: 'deadbeefdeadbeef' }, { key: 5 }]) {
    const r = call(api, 'POST', '/api/pair/cancel', b);
    assert.equal(r.status, 403, JSON.stringify(b));
    assert.equal(r.json.error, 'key');
  }
  assert.equal(h.hidden, hidden, 'code still shown');
  assert.equal(call(api, 'POST', '/api/pair/cancel', { key: start.cancelKey }).status, 200);
  assert.equal(h.hidden, hidden + 1);
  assert.equal(call(api, 'POST', '/api/pair/confirm', { code, name: 'x' }).json.error, 'expired');
  assert.equal(call(api, 'POST', '/api/pair/cancel', { key: start.cancelKey }).status, 200, 'cancelling again is harmless');
});

test('unknownRoute', () => {
  const { api } = mk();
  assert.equal(call(api, 'GET', '/api/nope').status, 404);
});

// ---------- 畫面分頁：時鐘 / 穿插動畫 / 主畫面設定與作品 ----------
const IL = require(path.join(__dirname, '..', 'interlude.js'));
const CF = require(path.join(__dirname, '..', 'clock_face.js'));
const frameB64 = (fill) => Buffer.from(new Uint8Array(48).fill(fill)).toString('base64');
const mkDisplay = () => {
  const { h, api } = mk();
  Object.assign(h.settings, { info: Object.assign({}, CF.INFO_DEFAULT), interlude: Object.assign({}, IL.SCHED_DEFAULT, { ids: IL.IDS.slice() }), main: { mode: 'clock' }, petAlert: { enabled: true }, digitFont: 'default' });
  h.runTest = (cmd) => { h.tests.push(cmd); return true; };
  return { h, api, tok: pair(h, api) };
};

test('displayNeedsPairing', () => {
  const { api } = mk();
  for (const [m, p] of [['GET', '/api/display'], ['POST', '/api/display'], ['GET', '/api/works/1'], ['POST', '/api/works'], ['PUT', '/api/works/1'], ['DELETE', '/api/works/1']])
    assert.equal(call(api, m, p, {}).status, 401, `${m} ${p}`);
});

test('displayGet', () => {
  const { api, tok } = mkDisplay();
  const d = call(api, 'GET', '/api/display', null, tok).json;
  assert.equal(d.clockStyle, 'hybrid');
  assert.deepEqual(d.info, CF.INFO_DEFAULT);
  assert.equal(d.interlude.ids.length, IL.IDS.length);
  assert.deepEqual(d.main, { mode: 'clock' });
  assert.deepEqual(d.petAlert, { enabled: true });
  assert.equal(d.digitFont, 'default');
  assert.deepEqual(d.fonts.map((x) => x.id), CF.DIGIT_FONTS.map((x) => x.id));
  assert.ok(d.fonts.every((x) => x.name));
  assert.deepEqual(d.anims.map((a) => a.id), IL.IDS.concat(IL.ALARM_IL.map((x) => x.id)), '21 animations, then the 13 alarm themes');
  assert.equal(d.anims.find((a) => a.id === 'alarm:pong').name, '鬧鐘・乒乓球');
  assert.ok(d.anims.every((a) => a.name));
  assert.deepEqual(d.styles, DeviceApi.CLOCK_STYLES);
  assert.deepEqual(d.works, []);
  assert.deepEqual(d.limits, { works: 32, frames: 300, totalFrames: 7000, nameBytes: 24, tickers: 5, tickerBytes: 300, tickerWidth: 1200 });
  assert.deepEqual(d.tickers, []);
});

test('displayValidate', () => {
  const { h, api, tok } = mkDisplay();
  const post = (b) => call(api, 'POST', '/api/display', b, tok);
  const info = Object.assign({}, CF.INFO_DEFAULT);
  const il = Object.assign({}, IL.SCHED_DEFAULT, { ids: ['rain', 'snake'] });
  assert.equal(post({ clockStyle: 'fancy' }).json.error, 'clockStyle');
  assert.equal(post({ info: Object.assign({}, info, { clockSec: 2 }) }).json.error, 'info');
  assert.equal(post({ info: Object.assign({}, info, { dateFormat: 'jp' }) }).json.error, 'info');
  assert.equal(post({ info: Object.assign({}, info, { weekdayFormat: 'kr' }) }).json.error, 'info');
  assert.equal(post({ info: Object.assign({}, info, { dateFormat: 'zh', weekdayFormat: 'short' }) }).status, 200);
  assert.equal(h.settings.info.weekdayFormat, 'short');
  assert.equal(post({ info: { enabled: true, clockSec: 50, dateSec: 5, weekdaySec: 5, dateFormat: 'num' } }).status, 200, 'weekdayFormat optional (older pages)');
  assert.equal(post({ interlude: Object.assign({}, il, { ids: ['nope'] }) }).json.error, 'interlude');
  assert.equal(post({ interlude: Object.assign({}, il, { minMin: 10, maxMin: 5 }) }).json.error, 'interlude');
  assert.equal(post({ interlude: Object.assign({}, il, { mode: 'sometimes' }) }).json.error, 'interlude');
  assert.equal(post({ interlude: Object.assign({}, il, { ids: ['rain', 'rain'] }) }).json.error, 'interlude');
  assert.equal(post({ interlude: Object.assign({}, il, { ids: ['work:1'] }) }).json.error, 'interlude');   // 不存在的作品
  assert.equal(post({ main: { mode: 'work', work: 1, timeShow: 'key', everyMin: 5, showSec: 5 } }).json.error, 'main');
  assert.equal(post({ main: { mode: 'tv' } }).json.error, 'main');
  assert.equal(post({ clockStyle: 'seg7', info: Object.assign({}, info, { dateFormat: 'en' }), interlude: il }).status, 200);
  assert.equal(h.settings.clockStyle, 'seg7');
  assert.equal(h.settings.info.dateFormat, 'en');
  assert.deepEqual(h.settings.interlude.ids, ['rain', 'snake']);
  // 怪獸提醒開關 (規格書第四節第 7 點)；提醒動畫不能放進穿插清單
  assert.equal(post({ petAlert: { enabled: 'yes' } }).json.error, 'petAlert');
  assert.equal(post({ petAlert: null }).json.error, 'petAlert');
  assert.equal(post({ interlude: Object.assign({}, il, { ids: ['petCall'] }) }).json.error, 'interlude');
  assert.equal(post({ petAlert: { enabled: false } }).status, 200);
  assert.deepEqual(h.settings.petAlert, { enabled: false });
  // 數字字型
  assert.equal(post({ digitFont: 'comic' }).json.error, 'digitFont');
  assert.equal(post({ digitFont: 'thin' }).status, 200);
  assert.equal(h.settings.digitFont, 'thin');
});

test('worksCrud', () => {
  const { h, api, tok } = mkDisplay();
  const r = call(api, 'POST', '/api/works', { name: '貓咪', frames: [frameB64(1), frameB64(2)], delays: [100, 200] }, tok);
  assert.equal(r.status, 200);
  const id = r.json.id;
  let d = call(api, 'GET', '/api/display', null, tok).json;
  assert.deepEqual(d.works, [{ id, name: '貓咪', frames: 2, interlude: false, thumb: frameB64(1) }]);
  const w = call(api, 'GET', `/api/works/${id}`, null, tok).json;
  assert.deepEqual(w, { id, name: '貓咪', frames: [frameB64(1), frameB64(2)], delays: [100, 200], interlude: false });
  assert.equal(call(api, 'PUT', `/api/works/${id}`, { name: '小貓', interlude: true }, tok).status, 200);
  d = call(api, 'GET', '/api/display', null, tok).json;
  assert.equal(d.works[0].name, '小貓');
  assert.ok(h.settings.interlude.ids.includes(`work:${id}`), 'interlude flag adds it to the interlude list');
  assert.equal(call(api, 'POST', '/api/display', { interlude: Object.assign({}, h.settings.interlude, { ids: ['rain'] }) }, tok).status, 200);
  assert.equal(call(api, 'GET', '/api/display', null, tok).json.works[0].interlude, false, 'flag follows the interlude list');
  assert.equal(call(api, 'PUT', `/api/works/${id}`, { interlude: true }, tok).status, 200);
  assert.equal(call(api, 'POST', '/api/display', { main: { mode: 'work', work: id, timeShow: 'interval', everyMin: 5, showSec: 10 } }, tok).status, 200);
  assert.deepEqual(DeviceApi.create(h).works().map((x) => x.id), [id], 'works persist in storage');
  assert.equal(call(api, 'DELETE', `/api/works/${id}`, null, tok).status, 200);
  assert.ok(!h.settings.interlude.ids.includes(`work:${id}`), 'deleting removes it from the interlude list');
  assert.deepEqual(h.settings.main, { mode: 'clock' }, 'deleting the main-screen work returns to the clock');
  assert.equal(call(api, 'GET', `/api/works/${id}`, null, tok).status, 404);
  assert.equal(call(api, 'DELETE', `/api/works/${id}`, null, tok).status, 404);
});

test('worksValidate', () => {
  const { api, tok } = mkDisplay();
  const post = (b) => call(api, 'POST', '/api/works', b, tok);
  const f = frameB64(0);
  assert.equal(post({ name: '', frames: [f], delays: [100] }).json.error, 'name');
  assert.equal(post({ name: 'x'.repeat(25), frames: [f], delays: [100] }).json.error, 'name');
  assert.equal(post({ name: '一二三四五六七八九', frames: [f], delays: [100] }).json.error, 'name');   // 27 bytes
  assert.equal(post({ name: 'a', frames: [], delays: [] }).json.error, 'frames');
  assert.equal(post({ name: 'a', frames: ['abc'], delays: [100] }).json.error, 'frames');
  assert.equal(post({ name: 'a', frames: Array(301).fill(f), delays: Array(301).fill(100) }).json.error, 'frames');
  assert.equal(post({ name: 'a', frames: [f, f], delays: [100] }).json.error, 'delays');
  assert.equal(post({ name: 'a', frames: [f], delays: [10] }).json.error, 'delays');
  assert.equal(post({ name: 'a', frames: [f], delays: [5001] }).json.error, 'delays');
  assert.equal(post({ name: 'a', frames: Array(300).fill(f), delays: Array(300).fill(40) }).status, 200);
  for (let i = 1; i < 32; i++) assert.equal(post({ name: 'w' + i, frames: [f], delays: [1000] }).status, 200);
  assert.equal(post({ name: 'full', frames: [f], delays: [1000] }).json.error, 'full');
  assert.equal(call(api, 'PUT', '/api/works/1', { name: '' }, tok).json.error, 'name');
  assert.equal(call(api, 'PUT', '/api/works/1', { interlude: 'yes' }, tok).json.error, 'interlude');
});

test('worksTotalFrames', () => {
  const { api, tok } = mkDisplay();
  const post = (n) => call(api, 'POST', '/api/works', { name: 'w', frames: Array(n).fill(frameB64(0)), delays: Array(n).fill(100) }, tok);
  assert.equal(call(api, 'GET', '/api/display', null, tok).json.limits.totalFrames, 7000);
  for (let i = 0; i < 23; i++) assert.equal(post(300).status, 200);          // 6900 格
  assert.equal(post(101).json.error, 'space', 'over the 7000-frame total');
  assert.equal(post(100).status, 200, 'exactly 7000 frames fits');
  assert.equal(post(1).json.error, 'space');
  assert.equal(call(api, 'DELETE', '/api/works/1', null, tok).status, 200);
  assert.equal(post(300).status, 200, 'deleting frees frames');
});

test('displayTestCommands', () => {
  const { h, api, tok } = mkDisplay();
  const id = call(api, 'POST', '/api/works', { name: 'a', frames: [frameB64(3)], delays: [500] }, tok).json.id;
  for (const cmd of ['interlude:rain', 'interlude:snake', `interlude:work:${id}`]) assert.equal(call(api, 'POST', '/api/test', { cmd }, tok).status, 200, cmd);
  assert.deepEqual(h.tests, ['interlude:rain', 'interlude:snake', `interlude:work:${id}`]);
  for (const cmd of ['interlude:nope', 'interlude:work:99', 'interlude:']) assert.equal(call(api, 'POST', '/api/test', { cmd }, tok).status, 400, cmd);
});

// ---------- 跑馬燈 ----------
const tickerBody = (o) => {
  const w = 30, h = 9, bits = new Uint8Array(w * h); bits[5] = 1;
  return Object.assign({ text: '記得帶傘', px: 10, mode: 'page', speed: 'mid', at: null, w, h, b64: IL.packStrip(bits, w, h), breaks: [0] }, o);
};
test('tickersCrud', () => {
  const { h, api, tok } = mkDisplay();
  assert.equal(call(api, 'POST', '/api/tickers', tickerBody(), {}).status, 401, 'needs pairing');
  const r = call(api, 'POST', '/api/tickers', tickerBody({ at: '07:30' }), tok);
  assert.equal(r.status, 200);
  const id = r.json.id;
  let d = call(api, 'GET', '/api/display', null, tok).json;
  assert.deepEqual(d.tickers, [{ id, text: '記得帶傘', px: 10, mode: 'page', speed: 'mid', at: '07:30', interlude: false }]);
  assert.equal(d.limits.tickers, 5);
  const full = call(api, 'GET', `/api/tickers/${id}`, null, tok).json;
  assert.equal(full.b64, tickerBody().b64);
  assert.deepEqual(full.breaks, [0]);
  // 部分修改：固定時刻、加入穿插
  assert.equal(call(api, 'PUT', `/api/tickers/${id}`, { at: null, interlude: true }, tok).status, 200);
  d = call(api, 'GET', '/api/display', null, tok).json;
  assert.equal(d.tickers[0].at, null);
  assert.ok(h.settings.interlude.ids.includes(`ticker:${id}`), 'interlude flag adds ticker to the list');
  assert.equal(call(api, 'POST', '/api/display', { interlude: Object.assign({}, h.settings.interlude, { ids: [`ticker:${id}`] }) }, tok).status, 200, 'ticker ids valid in the list');
  // 整則重新轉換 (文字改了)
  assert.equal(call(api, 'PUT', `/api/tickers/${id}`, tickerBody({ text: '生日快樂', mode: 'scroll' }), tok).status, 200);
  assert.equal(call(api, 'GET', `/api/tickers/${id}`, null, tok).json.text, '生日快樂');
  assert.deepEqual(DeviceApi.create(h).tickers().map((x) => x.id), [id], 'tickers persist');
  for (let i = 0; i < 4; i++) assert.equal(call(api, 'POST', '/api/tickers', tickerBody(), tok).status, 200);
  assert.equal(call(api, 'POST', '/api/tickers', tickerBody(), tok).json.error, 'full');
  assert.equal(call(api, 'POST', '/api/test', { cmd: `interlude:ticker:${id}` }, tok).status, 200);
  assert.equal(call(api, 'DELETE', `/api/tickers/${id}`, null, tok).status, 200);
  assert.ok(!h.settings.interlude.ids.includes(`ticker:${id}`), 'deleting removes it from the interlude list');
  assert.equal(call(api, 'GET', `/api/tickers/${id}`, null, tok).status, 404);
  assert.equal(call(api, 'POST', '/api/test', { cmd: `interlude:ticker:${id}` }, tok).status, 400);
});
test('tickersValidate', () => {
  const { api, tok } = mkDisplay();
  const post = (o) => call(api, 'POST', '/api/tickers', tickerBody(o), tok).json.error;
  assert.equal(post({ text: '  ' }), 'text');
  assert.equal(post({ text: '字'.repeat(101) }), 'text');           // 303 bytes
  assert.equal(post({ px: 11 }), 'px');
  assert.equal(post({ px: 16 }), 'px', 'only Fusion Pixel 8 / 10 / 12px (author 2026-11-18)');
  assert.equal(post({ mode: 'spin' }), 'mode');
  assert.equal(post({ speed: 'warp' }), 'speed');
  assert.equal(post({ at: '24:00' }), 'at');
  assert.equal(post({ at: '7:30' }), 'at');
  assert.equal(post({ w: 1201 }), 'bitmap');
  assert.equal(post({ h: 17 }), 'bitmap');
  assert.equal(post({ b64: 'AAAA' }), 'bitmap');
  assert.equal(post({ breaks: [1] }), 'breaks');
  assert.equal(post({ breaks: [0, 5, 5] }), 'breaks');
  assert.equal(post({ breaks: [0, 30] }), 'breaks');
  const tall = tickerBody({ h: 11 }); tall.b64 = IL.packStrip(new Uint8Array(30 * 11), 30, 11);
  assert.equal(call(api, 'POST', '/api/tickers', Object.assign(tall, { mode: 'scroll', px: 12 }), tok).json.error, 'mode', 'scroll only for glyphs up to 9 rows');
  assert.equal(call(api, 'POST', '/api/tickers', Object.assign(tall, { mode: 'page' }), tok).status, 200);
  assert.equal(call(api, 'PUT', '/api/tickers/1', { at: 'x' }, tok).json.error, 'at');
  assert.equal(call(api, 'PUT', '/api/tickers/1', { text: 'abc' }, tok).json.error, 'bitmap', 'new text needs a new bitmap');
});


// ---------- 配網熱點 (規格書第五節第 6-1 點) ----------
function wifiHost(mode, reason) {
  const h = fakeHost();
  h.wifi = {
    st: { mode, reason, apName: 'IKEA-Clock-1A2B', ssid: mode === 'sta' ? 'Home' : '', ip: mode === 'sta' ? '192.168.1.23' : '192.168.4.1' },
    status_: { phase: 'idle' }, connects: [],
    list: [{ ssid: 'Weak', rssi: -85, secure: true }, { ssid: 'Home', rssi: -70, secure: true }, { ssid: '', rssi: -40, secure: false },
      { ssid: 'Home', rssi: -50, secure: true }, { ssid: 'Cafe', rssi: -60, secure: false }],
    net: () => h.wifi.st,
    scan: () => h.wifi.list,
    connect: (ssid, pass) => { h.wifi.connects.push([ssid, pass]); h.wifi.status_ = { phase: 'connecting', ssid }; },
    status: () => h.wifi.status_,
  };
  return { h, api: DeviceApi.create(h) };
}
test('netWithoutWifiHost', () => {
  const { api } = mk();
  assert.deepEqual(call(api, 'GET', '/api/net').json.mode, 'sta');
});
test('apModeOnlySetupRoutes', () => {
  const { h, api } = wifiHost('ap', 'new');
  assert.deepEqual(call(api, 'GET', '/api/state').json, { error: 'setup' });
  assert.equal(call(api, 'GET', '/api/state').status, 503);
  assert.equal(call(api, 'POST', '/api/alarms', { hour: 7, minute: 0 }).status, 503);
  assert.equal(call(api, 'GET', '/api/monster').status, 503);
  const n = call(api, 'GET', '/api/net');
  assert.equal(n.status, 200);
  assert.deepEqual(n.json, { mode: 'ap', reason: 'new', apName: 'IKEA-Clock-1A2B', ssid: '', ip: '192.168.4.1' });
  assert.equal(call(api, 'GET', '/api/wifi/scan').status, 200);
  assert.equal(call(api, 'GET', '/api/wifi/status').status, 200);
  assert.equal(call(api, 'POST', '/api/pair/start').status, 200, 'pairing allowed in hotspot mode');
  h.wifi.st = { mode: 'sta', reason: 'new', apName: 'IKEA-Clock-1A2B', ssid: 'Home', ip: '192.168.1.23' };
  assert.equal(call(api, 'GET', '/api/state').status, 200, 'back to normal once connected');
});
test('wifiScanSortedAndMerged', () => {
  const { api } = wifiHost('ap', 'new');
  assert.deepEqual(call(api, 'GET', '/api/wifi/scan').json.networks, [
    { ssid: 'Home', rssi: -50, secure: true }, { ssid: 'Cafe', rssi: -60, secure: false }, { ssid: 'Weak', rssi: -85, secure: true }]);
});
test('wifiConnectValidate', () => {
  const { h, api } = wifiHost('ap', 'new');
  const post = (b) => call(api, 'POST', '/api/wifi/connect', b);
  assert.equal(post({ ssid: '', pass: '' }).json.error, 'ssid');
  assert.equal(post({ ssid: 'x'.repeat(33), pass: '' }).json.error, 'ssid');
  assert.equal(post({ ssid: 'Home', pass: '1234567' }).json.error, 'pass');
  assert.equal(post({ ssid: 'Home', pass: 'x'.repeat(64) }).json.error, 'pass');
  assert.equal(post({ ssid: 'Home', pass: 12345678 }).json.error, 'pass');
  assert.equal(h.wifi.connects.length, 0);
  assert.equal(post({ ssid: 'Cafe', pass: '' }).status, 200, 'open network');
  h.wifi.status_ = { phase: 'fail', error: 'auth' };
  assert.equal(post({ ssid: 'Home', pass: '12345678' }).status, 200);
  assert.deepEqual(h.wifi.connects, [['Cafe', ''], ['Home', '12345678']]);
});
test('wifiConnectBusy', () => {
  const { api } = wifiHost('ap', 'new');
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }).status, 200);
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }).json.error, 'busy');
  assert.deepEqual(call(api, 'GET', '/api/wifi/status').json, { phase: 'connecting', ssid: 'Home' });
});
test('wifiFirstTimeNoPairing', () => {
  const { api } = wifiHost('ap', 'new');
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }).status, 200);
});
test('wifiLostNeedsPairing', () => {
  const { h, api } = wifiHost('ap', 'lost');
  assert.equal(call(api, 'GET', '/api/wifi/scan').status, 200, 'scan is open');
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }).json.error, 'pair');
  const tok = pair(h, api);
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }, tok).status, 200);
});
test('wifiInStationModeNeedsPairing', () => {
  const { h, api } = wifiHost('sta', 'new');
  assert.equal(call(api, 'GET', '/api/wifi/scan').status, 401);
  assert.equal(call(api, 'POST', '/api/wifi/connect', { ssid: 'Home', pass: '12345678' }).status, 401);
  const tok = pair(h, api);
  assert.equal(call(api, 'GET', '/api/wifi/scan', null, tok).status, 200);
  assert.equal(call(api, 'GET', '/api/state').status, 200);
});

console.log(`${passed} passed`);

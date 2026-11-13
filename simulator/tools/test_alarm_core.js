// 鬧鐘核心 (simulator/alarm_core.js) 單元測試：node simulator/tools/test_alarm_core.js
const assert = require('node:assert/strict');
const path = require('path');
const AC = require(path.join(__dirname, '..', 'alarm_core.js'));

// 固定 UTC+8，不依賴執行環境的時區
const OFFSET = 8 * 3600;
const localParts = (t) => {
  const d = new Date((t + OFFSET) * 1000);
  const wd = d.getUTCDay();
  return {
    wday: wd === 0 ? 7 : wd, hour: d.getUTCHours(), minute: d.getUTCMinutes(),
    midnight: t - (d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds()),
  };
};
// 2026-11-16 (週一) 00:00 +08:00 起算；day 0 = 週一
const BASE = Date.UTC(2026, 10, 15, 16, 0, 0) / 1000;
const T = (day, h, m, s = 0) => BASE + day * 86400 + h * 3600 + m * 60 + s;
const DAILY = 0x7F, WEEKDAYS = 0x1F;

const fresh = () => AC.createState();
const add = (st, f, now = T(-1, 12, 0)) => {
  const r = AC.addAlarm(st, Object.assign({ hour: 7, minute: 10, days: DAILY, style: AC.STYLE.RANDOM }, f), now);
  assert.ok(r.id, 'add failed: ' + JSON.stringify(r));
  return r.id;
};
const tick = (st, t) => AC.tick(st, t, localParts);
const types = (evs) => evs.map((e) => e.type + ':' + e.id);
// 從 a 到 b 每 30 秒 tick 一次，收集 [時間, 事件]
const run = (st, a, b) => {
  const out = [];
  for (let t = a; t <= b; t += 30) for (const e of tick(st, t)) out.push([t, e]);
  return out;
};
const alarm = (st, id) => st.alarms.find((x) => x.id === id);

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('✓', name); }
  catch (e) { console.log('✗', name, '\n ', e.message); process.exitCode = 1; }
};

test('ringsAtTime', () => {
  const st = fresh(); add(st, { days: WEEKDAYS });
  assert.deepEqual(tick(st, T(0, 7, 9, 59)), []);
  assert.deepEqual(tick(st, T(0, 7, 10)), [{ type: 'ring', id: 1, style: AC.STYLE.RANDOM, theme: 0 }]);
  assert.deepEqual(tick(st, T(0, 7, 10, 30)), []);
});

test('autoSnoozeThenMissed', () => {
  const st = fresh(); add(st, {});
  const ev = run(st, T(0, 7, 9), T(0, 7, 50));
  const at = (type) => ev.filter(([, e]) => e.type === type).map(([t]) => t);
  assert.deepEqual(at('ring'), [T(0, 7, 10), T(0, 7, 21), T(0, 7, 32), T(0, 7, 43)]);
  assert.deepEqual(at('snoozed'), [T(0, 7, 12), T(0, 7, 23), T(0, 7, 34)]);
  assert.deepEqual(at('missed'), [T(0, 7, 45)]);
  assert.ok(ev.filter(([, e]) => e.type === 'snoozed').every(([, e]) => e.auto === true));
  assert.equal(st.active, null);
  assert.deepEqual(st.missed, [{ id: 1, count: 1, last: T(0, 7, 10) }]);
  assert.equal(alarm(st, 1).enabled, true);
});

test('manualSnoozeNotCounted', () => {
  const st = fresh(); add(st, {});
  tick(st, T(0, 7, 10));
  assert.deepEqual(AC.snooze(st, T(0, 7, 11)), [{ type: 'snoozed', id: 1, auto: false }]);
  assert.deepEqual(types(tick(st, T(0, 7, 20))), ['ring:1']);
  assert.equal(st.active.auto, 0);
});

test('dismissOneShotDisables', () => {
  const st = fresh(); const once = add(st, { days: 0 }); const rep = add(st, { minute: 30 });
  tick(st, T(0, 7, 10));
  assert.deepEqual(AC.dismiss(st, T(0, 7, 10, 20)), [{ type: 'dismissed', id: once }]);
  assert.equal(alarm(st, once).enabled, false);
  tick(st, T(0, 7, 30)); AC.dismiss(st, T(0, 7, 30, 5));
  assert.equal(alarm(st, rep).enabled, true);
});

test('missedOneShotDisables', () => {
  const st = fresh(); add(st, { days: 0 });
  run(st, T(0, 7, 9), T(0, 7, 46));
  assert.equal(alarm(st, 1).enabled, false);
  assert.equal(st.missed.length, 1);
});

test('armedAtSuppressesPast', () => {
  const st = fresh(); add(st, {}, T(0, 8, 0));
  assert.deepEqual(tick(st, T(0, 8, 0)), []);
  assert.deepEqual(run(st, T(0, 8, 0), T(0, 9, 0)), []);
  assert.deepEqual(st.missed, []);
  assert.deepEqual(types(tick(st, T(1, 7, 10))), ['ring:1']);
});

test('editActiveAlarmStopsRing', () => {
  const st = fresh(); add(st, {}); add(st, { minute: 40 });
  tick(st, T(0, 7, 10));
  assert.ok(AC.updateAlarm(st, 1, { minute: 20 }, T(0, 7, 11)).ok);
  assert.equal(st.active, null);
  assert.deepEqual(tick(st, T(0, 7, 11, 30)), []);
  run(st, T(0, 7, 40), T(0, 8, 20));
  assert.equal(st.missed.length, 1);
  tick(st, T(1, 7, 40));
  assert.ok(AC.deleteAlarm(st, 2).ok);
  assert.equal(st.active, null);
  assert.deepEqual(st.missed, []);
});

test('sameMinuteRingsOnce', () => {
  const st = fresh(); add(st, {}); add(st, {});
  assert.deepEqual(types(tick(st, T(0, 7, 10))), ['ring:1']);
  assert.equal(alarm(st, 2).lastFired, T(0, 7, 10));
  AC.dismiss(st, T(0, 7, 11));
  assert.deepEqual(run(st, T(0, 7, 11), T(0, 8, 30)), []);
  assert.deepEqual(st.missed, []);
});

test('takeover', () => {
  const st = fresh(); add(st, {}); add(st, { minute: 15 });
  tick(st, T(0, 7, 10)); AC.snooze(st, T(0, 7, 11));
  assert.deepEqual(types(tick(st, T(0, 7, 15))), ['stop:1', 'ring:2']);
  AC.dismiss(st, T(0, 7, 16));
  run(st, T(0, 7, 16), T(0, 8, 30));
  assert.deepEqual(st.missed, []);
});

test('weekWrap', () => {
  const st = fresh(); add(st, { hour: 0, minute: 0, days: 0x01 }, T(6, 23, 0));
  assert.deepEqual(tick(st, T(6, 23, 59, 59)), []);
  assert.deepEqual(types(tick(st, T(7, 0, 0))), ['ring:1']);
});

test('catchUpWithinWindow', () => {
  const st = fresh(); add(st, {});
  tick(st, T(0, 7, 5));
  const ev = tick(st, T(0, 7, 20));
  assert.ok(!ev.some((e) => e.type === 'ring'), 'should not ring while in snooze phase');
  assert.equal(st.active.phase, 'snooze');
  assert.equal(st.active.auto, 1);
  assert.deepEqual(types(tick(st, T(0, 7, 21))), ['ring:1']);
});

test('catchUpBeyondWindowIsMissed', () => {
  const st = fresh(); add(st, {});
  tick(st, T(0, 7, 5));
  const ev = tick(st, T(0, 8, 0));
  assert.ok(ev.some((e) => e.type === 'missed' && e.id === 1));
  assert.ok(!ev.some((e) => e.type === 'ring'));
  assert.equal(st.active, null);
  assert.deepEqual(st.missed, [{ id: 1, count: 1, last: T(0, 7, 10) }]);
});

test('backwardJumpNoRepeat', () => {
  const st = fresh(); add(st, {});
  tick(st, T(0, 7, 10)); AC.dismiss(st, T(0, 7, 10, 30));
  assert.deepEqual(run(st, T(0, 7, 5), T(0, 7, 15)), []);
});

test('validation', () => {
  const st = fresh();
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 0, snooze: 0 }), 'snooze');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 0, snooze: 31 }), 'snooze');
  assert.equal(AC.validate({ hour: 24, minute: 0, days: 0, style: 0, snooze: 9 }), 'hour');
  assert.equal(AC.validate({ hour: 7, minute: 60, days: 0, style: 0, snooze: 9 }), 'minute');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 128, style: 0, snooze: 9 }), 'days');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 3, snooze: 9 }), 'style');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 2, theme: 13, snooze: 9 }), 'theme');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 0, snooze: 9, label: '一二三四五六' }), 'label');
  assert.equal(AC.validate({ hour: 7, minute: 0, days: 0, style: 0, snooze: 9, label: '一二三四五' }), null);
  assert.equal(AC.addAlarm(st, { hour: 7, minute: 0, days: 0, style: 0, snooze: 0 }, T(0, 0, 0)).error, 'snooze');
  for (let i = 0; i < 64; i++) add(st, { minute: i % 60 });
  assert.equal(AC.addAlarm(st, { hour: 7, minute: 0, days: 0, style: 0 }, T(0, 0, 0)).error, 'full');
  assert.equal(alarm(st, 1).snooze, 9, 'snooze defaults to settings.defaultSnooze');
});

test('missedMergeAndAck', () => {
  const st = fresh(); add(st, {}); add(st, { hour: 9, minute: 30 });
  run(st, T(0, 7, 9), T(0, 10, 10)); run(st, T(1, 7, 9), T(1, 10, 10));
  assert.deepEqual(st.missed, [{ id: 1, count: 2, last: T(1, 7, 10) }, { id: 2, count: 2, last: T(1, 9, 30) }]);
  assert.ok(AC.ackMissed(st, 1, 'disable').ok);
  assert.equal(alarm(st, 1).enabled, false);
  assert.ok(AC.ackMissed(st, 2, 'keep').ok);
  assert.equal(alarm(st, 2).enabled, true);
  assert.deepEqual(st.missed, []);
  run(st, T(2, 7, 9), T(2, 10, 10));
  assert.equal(st.missed.length, 1);
  AC.ackAllMissed(st);
  assert.deepEqual(st.missed, []);
});

test('idWrapsWithin255', () => {
  const st = fresh(); const keep = add(st, {});
  for (let i = 0; i < 300; i++) { const id = add(st, {}); assert.ok(id >= 1 && id <= 255 && id !== keep); AC.deleteAlarm(st, id); }
});

test('editOrDeleteRingingEmitsStop', () => {
  const st = fresh(); add(st, {}); add(st, { minute: 30 });
  tick(st, T(0, 7, 10));
  assert.deepEqual(AC.updateAlarm(st, 1, { minute: 50 }, T(0, 7, 11)).events, [{ type: 'stop', id: 1 }]);
  tick(st, T(0, 7, 30));
  assert.deepEqual(AC.deleteAlarm(st, 2).events, [{ type: 'stop', id: 2 }]);
  assert.deepEqual(AC.updateAlarm(st, 1, { minute: 55 }, T(0, 7, 31)).events, []);
});

test('rebootReplaysRing', () => {
  let st = fresh(); add(st, {});
  tick(st, T(0, 7, 10));
  st = JSON.parse(JSON.stringify(st));
  AC.markBooted(st);
  assert.deepEqual(types(tick(st, T(0, 7, 10, 30))), ['ring:1']);
  assert.deepEqual(tick(st, T(0, 7, 11)), []);
});

test('sameMinuteOneShotDisabled', () => {
  const st = fresh(); add(st, {}); add(st, { days: 0 });
  tick(st, T(0, 7, 10));
  assert.equal(alarm(st, 2).enabled, false);
});

console.log(`${passed} passed`);

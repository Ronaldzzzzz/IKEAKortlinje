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
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, theme: 0, style: 0, snooze: 0 }), 'snooze');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, theme: 0, style: 0, snooze: 31 }), 'snooze');
  assert.equal(AC.validate({ enabled: true, hour: 24, minute: 0, days: 0, theme: 0, style: 0, snooze: 9 }), 'hour');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 60, days: 0, theme: 0, style: 0, snooze: 9 }), 'minute');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 128, theme: 0, style: 0, snooze: 9 }), 'days');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, theme: 0, style: 3, snooze: 9 }), 'style');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, style: 2, theme: 13, snooze: 9 }), 'theme');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, theme: 0, style: 0, snooze: 9, label: '一二三四五六' }), 'label');
  assert.equal(AC.validate({ enabled: true, hour: 7, minute: 0, days: 0, theme: 0, style: 0, snooze: 9, label: '一二三四五' }), null);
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

// 欄位型別 (規格書第八節「欄位型別檢查」)：enabled 必須是布林；theme 不論響法都要是 0..12 的整數
test('fieldTypes', () => {
  const st = fresh();
  const base = { hour: 7, minute: 10, days: DAILY, style: AC.STYLE.RANDOM };
  for (const [f, err] of [[{ enabled: 'yes' }, 'enabled'], [{ enabled: 1 }, 'enabled'], [{ enabled: null }, 'enabled'],
    [{ theme: 'x' }, 'theme'], [{ theme: 13 }, 'theme'], [{ theme: -1 }, 'theme'], [{ theme: 1.5 }, 'theme'], [{ label: 5 }, 'label']])
    assert.equal(AC.addAlarm(st, Object.assign({}, base, f), T(-1, 12, 0)).error, err, JSON.stringify(f));
  const id = add(st, { enabled: false, theme: 3 });
  assert.equal(AC.updateAlarm(st, id, { enabled: 'false' }, T(-1, 12, 0)).error, 'enabled');
  assert.equal(AC.updateAlarm(st, id, { theme: '2' }, T(-1, 12, 0)).error, 'theme');
  assert.equal(alarm(st, id).enabled, false);
  assert.equal(AC.updateAlarm(st, id, { enabled: true }, T(-1, 12, 0)).ok, true);
});

// 夏令時間 (規格書第八節)：切換當天鬧鐘仍在當地的 HH:MM 響；跳過的時刻 (02:30) 順延一小時
const zoneParts = (tz) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return (t) => {
    const p = Object.fromEntries(f.formatToParts(t * 1000).map((x) => [x.type, x.value]));
    const h = +p.hour, m = +p.minute, sec = +p.second;
    return { wday: WD[p.weekday], hour: h, minute: m, midnight: t - (h * 3600 + m * 60 + sec) };
  };
};
test('dstBerlin', () => {
  const lp = zoneParts('Europe/Berlin');
  const U = (mo, d, h, m) => Date.UTC(2026, mo - 1, d, h, m) / 1000;
  const ringsAt = (hour, minute, from, to) => {
    const st = fresh();
    add(st, { hour, minute }, from);
    const out = [];
    for (let t = from; t <= to; t += 30) for (const e of AC.tick(st, t, lp)) if (e.type === 'ring') { out.push(t); AC.dismiss(st, t); }
    return out;
  };
  // 3/29 02:00 → 03:00 (CET → CEST)：07:00 = 05:00 UTC；前一天 07:00 = 06:00 UTC
  assert.deepEqual(ringsAt(7, 0, U(3, 27, 12, 0), U(3, 30, 0, 0)), [U(3, 28, 6, 0), U(3, 29, 5, 0)]);
  // 不存在的 02:30 順延到 03:30 (= 01:30 UTC)
  assert.deepEqual(ringsAt(2, 30, U(3, 28, 12, 0), U(3, 30, 0, 0)), [U(3, 29, 1, 30)]);
  // 10/25 03:00 → 02:00 (CEST → CET)：07:00 = 06:00 UTC；前一天 07:00 = 05:00 UTC
  assert.deepEqual(ringsAt(7, 0, U(10, 23, 12, 0), U(10, 26, 0, 0)), [U(10, 24, 5, 0), U(10, 25, 6, 0)]);
  // 重複的 02:30 只響第一次 (00:30 UTC)
  assert.deepEqual(ringsAt(2, 30, U(10, 24, 12, 0), U(10, 26, 0, 0)), [U(10, 25, 0, 30)]);
});

console.log(`${passed} passed`);

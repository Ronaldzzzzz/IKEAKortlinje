// 以 simulator/alarm_core.js (唯一原始碼) 跑一批操作情境，輸出每一步的期望快照，
// 給 test_alarm_schedule.cpp 逐步比對韌體 AlarmSchedule.h。輸出 build/alarm_cases.inc
const fs = require('fs');
const path = require('path');
const AC = require(path.join(__dirname, '..', '..', 'simulator', 'alarm_core.js'));

const OFFSET = 8 * 3600; // 與 C++ 端 TZ=CST-8 相同
const cst8 = (t) => {
  const d = new Date((t + OFFSET) * 1000);
  const wd = d.getUTCDay();
  return { wday: wd === 0 ? 7 : wd, hour: d.getUTCHours(), minute: d.getUTCMinutes(),
    midnight: t - (d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds()) };
};
// 有夏令時間的時區：C++ 端用 POSIX TZ 字串，這裡用對應的 IANA 時區 (Node 內建 ICU)
const ZONES = { 'CET-1CEST,M3.5.0,M10.5.0/3': 'Europe/Berlin', 'EST5EDT,M3.2.0,M11.1.0': 'America/New_York' };
const zoneParts = (tz) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return (t) => {
    const p = Object.fromEntries(f.formatToParts(t * 1000).map((x) => [x.type, x.value]));
    const h = +p.hour, m = +p.minute, sec = +p.second;
    return { wday: WD[p.weekday], hour: h, minute: m, midnight: t - (h * 3600 + m * 60 + sec) };
  };
};
let localParts = cst8;
const BASE = Date.UTC(2026, 10, 15, 16, 0, 0) / 1000; // 2026-11-16 (週一) 00:00 +08:00
const T = (day, h, m, s = 0) => BASE + day * 86400 + h * 3600 + m * 60 + s;
const PRE = T(-1, 12, 0);

// 快照：事件 | 進行中 | 錯過 | 鬧鐘清單
function snap(st, evs) {
  const e = evs.map((x) => x.type + x.id + (x.type === 'snoozed' && x.auto ? 'a' : '')).join(',');
  const a = st.active ? [st.active.id, st.active.occurrence, st.active.phase === 'ring' ? 0 : 1, st.active.phaseStart, st.active.auto].join(',') : '-';
  const m = st.missed.map((x) => `${x.id}:${x.count}:${x.last}`).join(';');
  const l = st.alarms.map((x) => `${x.id}:${x.enabled ? 1 : 0}:${x.lastFired}`).join(';');
  return `${e}|${a}|${m}|${l}`;
}

// op: [name, ...args]
//  add h m days style theme snooze label now  /  upd id h m days enabled style theme snooze now
//  del id / tick now / run a b (每 30 秒 tick) / snooze now / dismiss now / ack id disable / ackall
//  set ringMin maxAuto defaultSnooze / reload (存 NVS 後重新 begin) / tz POSIX 字串 (每個情境開始時回到 CST-8)
const D = 0x7F;
const cases = {
  ring_autosnooze_missed: [['add', 7, 10, D, 0, 0, 9, '上班', PRE], ['run', T(0, 7, 9), T(0, 7, 50)]],
  manual_snooze: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)], ['snooze', T(0, 7, 11)], ['run', T(0, 7, 11), T(0, 7, 25)], ['dismiss', T(0, 7, 25)]],
  one_shot: [['add', 7, 10, 0, 1, 0, 5, '', PRE], ['add', 7, 30, D, 2, 7, 9, '', PRE], ['run', T(0, 7, 9), T(0, 7, 11)], ['dismiss', T(0, 7, 11)], ['run', T(0, 7, 11), T(0, 8, 20)]],
  armed_past: [['add', 7, 10, D, 0, 0, 9, '', T(0, 8, 0)], ['run', T(0, 8, 0), T(0, 8, 5)], ['tick', T(1, 7, 10)]],
  edit_delete_active: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 7, 40, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)],
    ['upd', 1, 7, 20, D, 1, 0, 0, 9, T(0, 7, 11)], ['run', T(0, 7, 40), T(0, 8, 20)], ['tick', T(1, 7, 40)], ['del', 2]],
  same_minute: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 7, 10, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)], ['dismiss', T(0, 7, 11)], ['run', T(0, 7, 11), T(0, 8, 0)]],
  takeover: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 7, 15, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)], ['snooze', T(0, 7, 11)], ['tick', T(0, 7, 15)]],
  week_wrap: [['add', 0, 0, 0x01, 0, 0, 9, '', T(6, 23, 0)], ['tick', T(6, 23, 59, 59)], ['tick', T(7, 0, 0)]],
  catch_up: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 9, 0, 0x60, 0, 0, 3, '', PRE], ['tick', T(0, 7, 5)], ['reload'], ['tick', T(0, 7, 20)], ['tick', T(0, 7, 21)],
    ['reload'], ['tick', T(5, 10, 0)]],
  catch_up_chain: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 7, 40, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 0)], ['reload'], ['tick', T(0, 8, 30)]],
  backward_jump: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)], ['dismiss', T(0, 7, 10, 30)], ['run', T(0, 7, 5), T(0, 7, 15)]],
  missed_ack: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 9, 30, D, 0, 0, 9, '', PRE], ['run', T(0, 7, 9), T(0, 10, 10)], ['run', T(1, 7, 9), T(1, 10, 10)],
    ['ack', 1, 1], ['ack', 2, 0], ['run', T(2, 9, 0), T(2, 10, 10)], ['reload'], ['ackall']],
  settings: [['set', 1, 0, 5], ['add', 7, 10, D, 0, 0, 2, '', PRE], ['run', T(0, 7, 9), T(0, 7, 15)], ['set', 3, 5, 9], ['run', T(1, 7, 9), T(1, 9, 0)]],
  validation: [['add', 7, 0, 0, 0, 0, 0, '', PRE], ['add', 7, 0, 0, 0, 0, 31, '', PRE], ['add', 24, 0, 0, 0, 0, 9, '', PRE], ['add', 7, 0, 0, 2, 13, 9, '', PRE],
    ['add', 7, 0, 0, 0, 0, 9, '一二三四五六', PRE], ['add', 7, 0, 0, 0, 0, 9, '一二三四五', PRE]],
  edit_delete_ringing: [['add', 7, 10, D, 1, 0, 9, '', PRE], ['add', 7, 30, D, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)],
    ['upd', 1, 7, 50, D, 1, 1, 0, 9, T(0, 7, 11)], ['tick', T(0, 7, 30)], ['del', 2], ['upd', 1, 7, 55, D, 1, 1, 0, 9, T(0, 7, 31)]],
  reboot_ringing: [['add', 7, 10, D, 1, 0, 9, '', PRE], ['tick', T(0, 7, 10)], ['reload'], ['tick', T(0, 7, 10, 30)], ['tick', T(0, 7, 11)],
    ['snooze', T(0, 7, 11)], ['reload'], ['tick', T(0, 7, 12)], ['tick', T(0, 7, 20)]],
  same_minute_one_shot: [['add', 7, 10, D, 0, 0, 9, '', PRE], ['add', 7, 10, 0, 0, 0, 9, '', PRE], ['tick', T(0, 7, 10)]],
};
// 夏令時間切換 (2026)：每天 07:00、01:30、02:30、03:30 與只響一次的 02:30，跑過切換前後兩天
const U = (mo, d, h, m) => Date.UTC(2026, mo - 1, d, h, m) / 1000;
const dstCase = (tz, from, to) => [['tz', tz],
  ...[[7, 0, D], [1, 30, D], [2, 30, D], [3, 30, D], [2, 30, 0]].map(([h, m, days]) => ['add', h, m, days, 1, 0, 9, '', from]),
  ['set', 1, 0, 9],
  ['run', from, to]];
cases.dst_berlin_spring = dstCase('CET-1CEST,M3.5.0,M10.5.0/3', U(3, 28, 0, 0), U(3, 30, 0, 0));
cases.dst_berlin_autumn = dstCase('CET-1CEST,M3.5.0,M10.5.0/3', U(10, 24, 0, 0), U(10, 26, 0, 0));
cases.dst_newyork_spring = dstCase('EST5EDT,M3.2.0,M11.1.0', U(3, 7, 12, 0), U(3, 9, 12, 0));
cases.dst_newyork_autumn = dstCase('EST5EDT,M3.2.0,M11.1.0', U(10, 31, 12, 0), U(11, 2, 12, 0));
// 64 個上限 + id 循環
const full = [];
for (let i = 0; i < 64; i++) full.push(['add', 6, i % 60, D, 0, 0, 9, '', PRE]);
full.push(['add', 6, 0, D, 0, 0, 9, '', PRE], ['del', 5], ['add', 6, 0, D, 0, 0, 9, '', PRE], ['reload']);
cases.full_and_ids = full;

const esc = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const out = ['// ⚠️ 自動產生：tests/host/gen_alarm_cases.js', 'static const AlarmCase ALARM_CASES[] = {'];
let steps = 0;
for (const [name, ops] of Object.entries(cases)) {
  let st = AC.createState();
  localParts = cst8;
  for (const op of ops) {
    const [k, ...a] = op;
    let evs = [], res = '';
    if (k === 'add') {
      const r = AC.addAlarm(st, { hour: a[0], minute: a[1], days: a[2], style: a[3], theme: a[4], snooze: a[5], label: a[6] }, a[7]);
      res = r.id ? String(r.id) : (r.error === 'full' ? 'full' : 'invalid');
    } else if (k === 'upd') {
      const r = AC.updateAlarm(st, a[0], { hour: a[1], minute: a[2], days: a[3], enabled: !!a[4], style: a[5], theme: a[6], snooze: a[7] }, a[8]);
      res = r.ok ? 'ok' : 'invalid';
      evs = r.events || [];
    } else if (k === 'del') { const r = AC.deleteAlarm(st, a[0]); res = r.ok ? 'ok' : 'notfound'; evs = r.events || []; }
    else if (k === 'tick') evs = AC.tick(st, a[0], localParts);
    else if (k === 'run') for (let t = a[0]; t <= a[1]; t += 30) evs.push(...AC.tick(st, t, localParts));
    else if (k === 'snooze') evs = AC.snooze(st, a[0]);
    else if (k === 'dismiss') evs = AC.dismiss(st, a[0]);
    else if (k === 'ack') AC.ackMissed(st, a[0], a[1] ? 'disable' : 'keep');
    else if (k === 'ackall') AC.ackAllMissed(st);
    else if (k === 'set') Object.assign(st.settings, { ringMin: a[0], maxAuto: a[1], defaultSnooze: a[2] });
    else if (k === 'reload') { st = JSON.parse(JSON.stringify(st)); AC.markBooted(st); }
    else if (k === 'tz') localParts = zoneParts(ZONES[a[0]]);
    const nums = [];
    let label = '';
    for (const v of a) { if (typeof v === 'string') label = v; else nums.push(v); }
    while (nums.length < 9) nums.push(0);
    out.push(`  {${esc(name)}, ${esc(k)}, {${nums.join(', ')}}, ${esc(label)}, ${esc(res + '#' + snap(st, evs))}},`);
    steps++;
  }
}
out.push('};');
fs.mkdirSync(path.join(__dirname, 'build'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'build', 'alarm_cases.inc'), out.join('\n') + '\n');
console.log(`gen_alarm_cases: ${Object.keys(cases).length} cases, ${steps} steps`);

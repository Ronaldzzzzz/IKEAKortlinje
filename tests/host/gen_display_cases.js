// 由模擬器 (clock_face.js / interlude.js，唯一原始碼) 產生期望結果，給 test_display.cpp 逐像素比對韌體
// ClockFace.h / Interlude.h。輸出 build/display_cases.inc
const fs = require('fs');
const path = require('path');
const SIM = path.join(__dirname, '..', '..', 'simulator');
const C = require(path.join(SIM, 'clock_face.js'));
const I = require(path.join(SIM, 'interlude.js'));

const N = 42 * 9;
const str = (f) => Array.from(f, (v) => (v ? '#' : '.')).join('');
const hash = (f) => { let h = 0x811c9dc5; for (let i = 0; i < N; i++) h = Math.imul(h ^ f[i], 0x01000193) >>> 0; return h; };
const L = [];

// ---------- 時鐘樣式 / 日期 / 星期 ----------
const TIMES = [[0, 0, 0, 0, 1, 1, 4], [12, 34, 56, 0, 11, 17, 2], [23, 59, 59, 999, 12, 31, 3], [1, 11, 11, 499, 2, 9, 0], [10, 7, 30, 500, 9, 30, 6], [20, 48, 5, 250, 7, 4, 5]];
L.push('static const ClockCase CLOCK_CASES[] = {');
for (const [h, m, s, ms, month, day, wday] of TIMES) {
  const t = { h, m, s, ms, month, day, wday };
  C.STYLE_IDS.forEach((st, si) => { const f = new Uint8Array(N); C.render(f, st, t); L.push(`  {${si}, {${h}, ${m}, ${s}, ${ms}, ${month}, ${day}, ${wday}}, "${str(f)}"},`); });
  for (const [k, fn] of [[10, (f) => C.renderDate(f, t, 'num')], [11, (f) => C.renderDate(f, t, 'en')], [12, (f) => C.renderWeekday(f, t)]]) {
    const f = new Uint8Array(N); fn(f); L.push(`  {${k}, {${h}, ${m}, ${s}, ${ms}, ${month}, ${day}, ${wday}}, "${str(f)}"},`);
  }
}
// 數字字型：kind = 100 + 字型 * 10 + 樣式 (只套用在原廠 / 折衷 / 時間＋日期，其他樣式也列入以確認不受影響)
for (const [h, m, s, ms, month, day, wday] of TIMES) {
  const t = { h, m, s, ms, month, day, wday };
  C.DIGIT_FONTS.forEach((d, fi) => { if (fi) C.STYLE_IDS.forEach((st, si) => { const f = new Uint8Array(N); C.render(f, st, t, d.id); L.push(`  {${100 + fi * 10 + si}, {${h}, ${m}, ${s}, ${ms}, ${month}, ${day}, ${wday}}, "${str(f)}"},`); }); });
}
// 中文日期 / 星期：13 = 11月17日、14 = NOV 17日、15 = 星期二、16 = 週二
for (let mo = 1; mo <= 12; mo++) for (const day of [1, 9, 10, 28, 31]) {
  const t = { h: 0, m: 0, s: 0, ms: 0, month: mo, day, wday: (mo + day) % 7 };
  for (const [k, fn] of [[13, (f) => C.renderDate(f, t, 'zh')], [14, (f) => C.renderDate(f, t, 'enzh')], [15, (f) => C.renderWeekday(f, t, 'zh')], [16, (f) => C.renderWeekday(f, t, 'short')]]) {
    const f = new Uint8Array(N); fn(f); L.push(`  {${k}, {0, 0, 0, 0, ${mo}, ${day}, ${t.wday}}, "${str(f)}"},`);
  }
}
L.push('};');

// ---------- 配網熱點畫面：kind 0 = Wi-Fi 圖示 (arg = 弧數)、1 = 熱點 (圖示 / 末碼交替)、2 = 連線中、3 = 捲動 IP ----------
const SETUP_RUNS = [[0, '', [0, 1, 2, 3]], [1, '1A2B', [0, 1999, 2000, 3999, 4000, 6500]], [1, 'F00D', [2500]], [2, '', [0, 399, 400, 800, 1200, 1600, 5000]],
  [3, '192.168.1.23', [0, 50, 1000, 2100, 3000, 5000, 5049, 5050, 7000, 10099]], [3, '10.0.0.7', [0, 777, 2000, 3999]]];
L.push('static const SetupCase SETUP_CASES[] = {');
for (const [kind, text, list] of SETUP_RUNS) for (const ms of list) {
  const f = new Uint8Array(N);
  if (kind === 0) C.renderWifi(f, ms); else if (kind === 1) C.renderSetupAp(f, text, ms); else if (kind === 2) C.renderConnecting(f, ms); else C.renderIp(f, text, ms);
  L.push(`  {${kind}, "${text}", ${ms}u, "${str(f)}"},`);
}
L.push('};');
L.push(`static const IpLen IP_LENS[] = {${['192.168.1.23', '10.0.0.7', '172.16.254.100'].map((ip) => `{"${ip}", ${C.ipScrollMs(ip)}u}`).join(', ')}};`);
L.push(`static const int64_t AP_HINT_SECS[] = {${[0, 39, 40, 44, 45, 59, 100, 1000000].map((x) => `${x}LL`).join(', ')}};`);
L.push(`static const bool AP_HINT_SHOWS[] = {${[0, 39, 40, 44, 45, 59, 100, 1000000].map((x) => C.apHintShows(x)).join(', ')}};`);
const day0 = 20000 * 86400;
const infoCfgs = [C.INFO_DEFAULT, { enabled: true, clockSec: 20, dateSec: 0, weekdaySec: 7, dateFormat: 'num' }, { enabled: false, clockSec: 50, dateSec: 5, weekdaySec: 5, dateFormat: 'num' },
  { enabled: true, clockSec: 50, dateSec: 0, weekdaySec: 0, dateFormat: 'en' }];
L.push('static const InfoCase INFO_CASES[] = {');
const PAGE = { clock: 0, date: 1, weekday: 2 };
infoCfgs.forEach((c) => {
  for (const sec of [0, 19, 20, 26, 27, 49, 50, 54, 55, 59, 60, 3601, 86399]) for (const dis of [-1, Math.floor((day0 + sec) / (c.clockSec + c.dateSec + c.weekdaySec))]) {
    const r = C.infoPage(c, day0 + sec, dis);
    L.push(`  {{${c.enabled}, ${c.clockSec}, ${c.dateSec}, ${c.weekdaySec}}, ${day0 + sec}LL, ${dis}LL, ${PAGE[r.page]}, ${r.cycle}LL},`);
  }
});
L.push('};');
L.push('static const MainCase MAIN_CASES[] = {');
const mains = [{ mode: 'clock' }, { mode: 'work', work: 1, timeShow: 'interval', everyMin: 5, showSec: 10 }, { mode: 'work', work: 1, timeShow: 'key', everyMin: 5, showSec: 10 }, { mode: 'work', work: 2, timeShow: 'interval', everyMin: 1, showSec: 3 }];
mains.forEach((m) => { for (const sec of [0, 2, 3, 9, 10, 59, 60, 299, 300, 305, 310]) for (const ku of [0, day0 + 5]) {
  L.push(`  {{${m.mode === 'work'}, ${m.work || 0}, ${m.timeShow === 'interval'}, ${m.everyMin || 0}, ${m.showSec || 0}}, ${day0 + sec}LL, ${ku}LL, ${C.mainShowsTime(m, day0 + sec, ku)}},`);
} });
L.push('};');

// ---------- 穿插動畫 ----------
const MONSTER = { frames: [['.###.', '#o#o#', '#####', '.#.#.'], ['.###.', '#o#o#', '#####', '#...#']] };
const mask = (row) => [...row].reduce((a, ch) => (a << 1) | (ch === '#' ? 1 : 0), 0);
L.push(`static const uint16_t MONSTER_ROWS[] = {${MONSTER.frames.flat().map(mask).join(', ')}};`);
L.push(`static const Interlude::Sprite MONSTER_SPRITE = {${MONSTER.frames[0][0].length}, ${MONSTER.frames[0].length}, ${MONSTER.frames.length}, MONSTER_ROWS};`);

// 與 C++ 相同的時間推進：每次 advance 100ms，每 10 次過 1 秒，從 12:34:50 開始 (崩解會遇到換分鐘)
const clockAt = (sec) => { const f = new Uint8Array(N); C.render(f, 'original', { h: Math.floor(sec / 3600) % 24, m: Math.floor(sec / 60) % 60, s: sec % 60, ms: 0, month: 11, day: 17, wday: 2 }); return f; };
const START = 12 * 3600 + 34 * 60 + 50;
const runs = [];
L.push('static const uint32_t ANIM_HASHES[] = {');
let hOff = 0;
for (const id of I.IDS) for (const seed of [1234, 99]) {
  const p = I.createPlayer(id, seed, { monster: MONSTER });
  const out = new Uint8Array(N), hashes = [], full = [];
  let sec = START, i = 0;
  for (; i < 400 && !p.done; i++) {
    if (i % 10 === 0 && i) sec++;
    const input = { clock: clockAt(sec), minute: Math.floor(sec / 60) % 1440 };
    p.advance(100, input);
    p.render(out, input);
    hashes.push(hash(out));
    if (i % 25 === 0) full.push([i, str(out)]);
  }
  L.push(`  ${hashes.join(', ')},`);
  runs.push({ id: I.IDS.indexOf(id), name: id, seed, n: hashes.length, off: hOff, elapsed: p.elapsed, full });
  hOff += hashes.length;
}
L.push('};');
L.push('static const AnimFull ANIM_FULL[] = {');
runs.forEach((r, ri) => r.full.forEach(([i, s]) => L.push(`  {${ri}, ${i}, "${s}"},`)));
L.push('};');
L.push('static const AnimRun ANIM_RUNS[] = {');
for (const r of runs) L.push(`  {${r.id}, "${r.name}", ${r.seed}u, ${r.n}, ${r.off}, ${r.elapsed}u},`);
L.push('};');
L.push(`static const uint32_t START_SEC = ${START};`);

// 長時間的自動遊戲統計 (直接呼叫 step，不受段長限制)
L.push('static const GameCase GAME_CASES[] = {');
for (const seed of [1, 2, 3]) {
  const s = I.createPlayer('snake', seed, {}), inp = { clock: new Uint8Array(N), minute: 0 };
  for (let k = 0; k < 4000; k++) s.anim.step(inp);
  const f = new Uint8Array(N); s.anim.render(f, inp);
  L.push(`  {${I.IDS.indexOf('snake')}, ${seed}u, 4000, ${s.anim.restarts}, ${s.anim.eaten}, ${hash(f)}u},`);
  const g = I.createPlayer('pong', seed, {});
  for (let k = 0; k < 3000; k++) g.anim.step(inp);
  const f2 = new Uint8Array(N); g.anim.render(f2, inp);
  L.push(`  {${I.IDS.indexOf('pong')}, ${seed}u, 3000, ${g.anim.points}, 0, ${hash(f2)}u},`);
}
L.push('};');

// ---------- 作品播放 ----------
const pack = (f) => Array.from(Buffer.from(I.frameToB64(f), 'base64'));
const wf = [0, 1, 2].map((k) => { const f = new Uint8Array(N); for (let i = k; i < N; i += 7) f[i] = 1; return f; });
L.push(`static const uint8_t WORK_FRAMES[] = {${wf.map(pack).flat().join(', ')}};`);
const works = [{ n: 1, delays: [1000] }, { n: 3, delays: [300, 200, 500] }, { n: 2, delays: [5000, 4000] }, { n: 3, delays: [20, 20, 20] }];
L.push('static const WorkCase WORK_CASES[] = {');
works.forEach((w, wi) => {
  const p = I.createWorkPlayer({ id: 1, frames: wf.slice(0, w.n).map(I.frameToB64), delays: w.delays });
  const out = new Uint8Array(N);
  for (let t = 0; t <= 21000; t += 350) {
    p.render(out);
    L.push(`  {${wi}, ${w.n}, {${w.delays.concat([0, 0, 0]).slice(0, 3).join(', ')}}, ${p.elapsed}u, ${p.done}, ${hash(out)}u},`);
    p.advance(350);
  }
});
L.push('};');

// ---------- 天氣 / 降雨 / 室內溫度 / 濕度頁與 SNOOZE 換頁 ----------
L.push('struct WeatherCase { int page; bool has; int code, isDay, temp, pop; uint32_t hash; };');   // page 0 = 天氣、1 = 降雨
L.push('static const WeatherCase WEATHER_CASES[] = {');
{
  const codes = [0, 1, 2, 3, 45, 48, 51, 61, 67, 71, 77, 80, 82, 85, 86, 95, 99, 42];
  const ws = codes.map((c, i) => ({ code: c, isDay: i % 2, temp: [-12, -5, 0, 7, 23, 38][i % 6], pop: [0, 5, 60, 100][i % 4] })).concat([null]);
  for (const w of ws) for (const page of [0, 1]) {
    const f = new Uint8Array(N); if (page) C.renderRain(f, w); else C.renderWeather(f, w);
    L.push(w ? `  {${page}, true, ${w.code}, ${w.isDay}, ${w.temp}, ${w.pop}, ${hash(f)}u},` : `  {${page}, false, 0, 0, 0, 0, ${hash(f)}u},`);
  }
}
L.push('};');
L.push('struct IndoorCase { int page; bool has; int tenthsC, humidity; uint32_t hash; };');   // page 0 = 溫度、1 = 濕度
L.push('static const IndoorCase INDOOR_CASES[] = {');
for (const c of [{ tenthsC: 245, humidity: 58 }, { tenthsC: 244, humidity: 100 }, { tenthsC: -55, humidity: 3 }, { tenthsC: -54, humidity: 0 }, { tenthsC: 5, humidity: 45 }, null])
  for (const page of [0, 1]) {
    const f = new Uint8Array(N); if (page) C.renderHumidity(f, c); else C.renderIndoor(f, c);
    L.push(c ? `  {${page}, true, ${c.tenthsC}, ${c.humidity}, ${hash(f)}u},` : `  {${page}, false, 0, 0, ${hash(f)}u},`);
  }
L.push('};');
{
  // SNOOZE：按鍵 (k) 與查看 (p) 的時間序列，記錄每次查看的頁
  const steps = [['p', 0], ['k', 1000], ['p', 1000], ['p', 5999], ['p', 6000], ['k', 7000], ['k', 7500], ['p', 9000], ['k', 10000], ['k', 10500], ['k', 11000], ['p', 15999],
    ['k', 16000], ['p', 16000], ['k', 17000], ['p', 17000], ['p', 22000], ['k', 30000], ['p', 30000]];
  const st = C.createManual(), out = [];
  for (const [op, ms] of steps) {
    if (op === 'k') C.manualKey(st, ms);
    else { const pg = C.manualPage(st, ms); out.push(pg === null ? -1 : C.MANUAL_PAGES.indexOf(pg)); }
  }
  L.push(`static const char *MANUAL_STEPS = "${steps.map(([o, m]) => o + m).join(' ')}";`);
  L.push(`static const char *MANUAL_EXPECT = "${out.join(' ')}";`);
}

// ---------- 全靜音：長按判斷與切換畫面 ----------
{
  const steps = [['d', 1000], ['t', 2999], ['u', 2999], ['d', 5000], ['t', 6999], ['t', 7000], ['t', 7500], ['u', 8000], ['d', 10000], ['u', 12500], ['u', 13000], ['t', 14000]];
  const h = C.createHold(), out = [];
  for (const [op, ms] of steps) {
    if (op === 'd') C.holdDown(h, ms);
    else if (op === 't') out.push(C.holdTick(h, ms) ? 'T' : '-');
    else { const r = C.holdUp(h, ms); out.push(r === 'short' ? 'S' : r === 'long' ? 'L' : '0'); }
  }
  L.push(`static const char *HOLD_STEPS = "${steps.map(([o, m]) => o + m).join(' ')}";`);
  L.push(`static const char *HOLD_EXPECT = "${out.join('')}";`);
  const on = new Uint8Array(N), off = new Uint8Array(N);
  C.renderSilent(on, true); C.renderSilent(off, false);
  L.push(`static const uint32_t SILENT_HASH[2] = {${hash(off)}u, ${hash(on)}u};`);
}

// ---------- 鬧鐘主題當穿插：每個主題 × 2 個種子，每 100ms 一格，畫面雜湊依序折成一個值 ----------
const FC = new Function(fs.readFileSync(path.join(SIM, 'firmware_clips.js'), 'utf8') + ';return FIRMWARE_CLIPS')();
L.push('struct AlarmRun { int theme; uint32_t seed; int clip; uint32_t duration; int steps; uint32_t fold; };');
L.push('static const AlarmRun ALARM_RUNS[] = {');
{
  const seeds = I.makeRng(77);
  I.ALARM_IL.forEach((a, ti) => {
    for (let k = 0; k < 2; k++) {
      const seed = seeds.next(), p = I.createAlarmPlayer(FC, a.id, seed), out = new Uint8Array(N);
      let fold = 0x811c9dc5, steps = 0;
      while (!p.done) { p.render(out); fold = Math.imul(fold ^ hash(out), 0x01000193) >>> 0; p.advance(100); steps++; }
      L.push(`  {${ti}, ${seed}u, ${p.clip}, ${p.duration}u, ${steps}, ${fold}u},`);
    }
  });
}
L.push('};');

// ---------- 排程 ----------
const ID = (x) => (x.startsWith('work:') ? 1000 + +x.slice(5) : x.startsWith('alarm:') ? 3000 + I.ALARM_IL.findIndex((a) => a.id === x) : I.IDS.indexOf(x));
const sched = [
  { name: 'random', cfg: Object.assign({}, I.SCHED_DEFAULT, { hourly: false }), ctx: { canPlay: true, night: false, hasMonster: true, works: [] }, secs: 6 * 3600 },
  { name: 'hourly_fixed', cfg: Object.assign({}, I.SCHED_DEFAULT, { mode: 'fixed', fixedMin: 7 }), ctx: { canPlay: true, night: false, hasMonster: false, works: [] }, secs: 3 * 3600 },
  { name: 'works', cfg: Object.assign({}, I.SCHED_DEFAULT, { ids: ['rain', 'work:3', 'work:9', 'monster'] }), ctx: { canPlay: true, night: false, hasMonster: false, works: [3] }, secs: 4 * 3600 },
  { name: 'night', cfg: Object.assign({}, I.SCHED_DEFAULT), ctx: { canPlay: true, night: true, hasMonster: true, works: [] }, secs: 2 * 3600 },
  { name: 'busy', cfg: Object.assign({}, I.SCHED_DEFAULT), ctx: { canPlay: false, night: false, hasMonster: true, works: [] }, secs: 2 * 3600 },
  { name: 'off', cfg: Object.assign({}, I.SCHED_DEFAULT, { enabled: false }), ctx: { canPlay: true, night: false, hasMonster: true, works: [] }, secs: 3600 },
];
const base = day0 + 10 * 3600 + 7 * 60;
L.push('static const SchedCase SCHED_CASES[] = {');
sched.forEach((sc, si) => {
  const st = I.createSchedule(), rng = I.makeRng(3), plays = [];
  for (let t = 0; t < sc.secs; t++) { const id = I.scheduleTick(sc.cfg, st, base + t, sc.ctx, rng); if (id) plays.push(`${t}:${ID(id)}`); }
  const c = sc.cfg;
  L.push(`  {"${sc.name}", {${c.enabled}, ${c.mode === 'fixed'}, ${c.fixedMin}, ${c.minMin}, ${c.maxMin}, ${c.hourly}, ${c.nightQuiet}}, "${c.ids.map(ID).join(',')}",`);
  L.push(`   {${sc.ctx.canPlay}, ${sc.ctx.night}, ${sc.ctx.hasMonster}}, "${sc.ctx.works.join(',')}", ${sc.secs}, "${plays.join(' ')}"},`);
});
L.push('};');
L.push(`static const int64_t SCHED_BASE = ${base}LL;`);

// ---------- 怪獸在時鐘模式下的提醒 (規格書第四節第 7 點) ----------
const ONE = { frames: [MONSTER.frames[0]] };   // 單幀造型 (走路時上下跳)
L.push(`static const Interlude::Sprite ONE_SPRITE = {${MONSTER.frames[0][0].length}, ${MONSTER.frames[0].length}, 1, MONSTER_ROWS};`);
const PET_CODE = { petCall: 100 };
const petRuns = [['petCall', 1, false, 0, 2], ['petCall', 2, true, 0, 2], ['petCall', 7, true, 0, 1], ['petCall', 8, false, 0, 1]];
const petOut = [];
let pOff = 0;
L.push('static const uint32_t PET_HASHES[] = {');
for (const [id, seed, sick, dur, nf] of petRuns) {
  const p = I.createPlayer(id, seed, { monster: nf === 2 ? MONSTER : ONE, alert: { sick } });
  const out = new Uint8Array(N), hs = [];
  let sec = START;
  for (let i = 0; i < 1000 && !p.done; i++) {
    if (i % 20 === 0 && i) sec++;
    const input = { clock: clockAt(sec), minute: 0 };
    p.advance(50, input); p.render(out, input); hs.push(hash(out));
  }
  L.push(`  ${hs.join(', ')},`);
  petOut.push(`  {${PET_CODE[id]}, ${seed}u, ${sick}, ${dur}u, ${nf}, ${hs.length}, ${pOff}, ${p.elapsed}u},`);
  pOff += hs.length;
}
L.push('};');
L.push('static const PetRun PET_RUNS[] = {', ...petOut, '};');
// 提醒時機：每秒的狀態 = '0' + (需要照顧 1 | 睡覺 2 | 能播 4)
let lcg = 12345;
const rnd = () => { lcg = (Math.imul(lcg, 1103515245) + 12345) >>> 0; return lcg >>> 16; };
const remCases = [
  ['steady', true, (t) => 1 | 4, 4000],
  ['cared', true, (t) => (t >= 100 && t < 1000 ? 1 : 0) | 4, 2000],
  ['blocked', true, (t) => 1 | (t >= 40 && (t < 1000 || t > 1300) ? 4 : 0), 3000],
  ['sleep', true, (t) => 1 | (t < 500 ? 2 : 0) | 4, 3000],
  ['off', false, (t) => 1 | 4, 2000],
  ['random', true, (() => { const seq = []; let v = 5; for (let t = 0; t < 6000; t++) { if (rnd() % 97 === 0) v = rnd() % 8; seq.push(v); } return (t) => seq[t]; })(), 6000],
];
L.push(`static const int PET_REMIND_SEC_JS = ${I.PET_REMIND_SEC};`);
L.push('static const RemCase REM_CASES[] = {');
for (const [name, en, f, secs] of remCases) {
  const st = I.createPetReminder(), plays = [], ctxs = [];
  for (let t = 0; t < secs; t++) {
    const v = f(t); ctxs.push(String(v));
    if (I.petReminderTick(en, st, day0 + t, { need: !!(v & 1), sleeping: !!(v & 2), canPlay: !!(v & 4) })) plays.push(t);
  }
  L.push(`  {"${name}", ${en}, "${ctxs.join('')}", "${plays.join(',')}"},`);
}
L.push('};');

// ---------- 跑馬燈 ----------
const mkStrip = (w, h, fn) => { const b = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = fn(x, y) ? 1 : 0; return b; };
const tks = [
  { id: 1, w: 145, h: 9, breaks: [0, 45, 75, 115], mode: 'page', speed: 'mid', fn: (x, y) => (x * 7 + y * 3) % 11 < 4 && x % 45 < 38 },
  { id: 2, w: 80, h: 7, breaks: [0, 40], mode: 'page', speed: 'fast', fn: (x, y) => (x + y) % 3 === 0 },
  { id: 3, w: 60, h: 16, breaks: [0, 33], mode: 'page', speed: 'slow', fn: (x, y) => (x ^ y) % 5 === 0 },
  { id: 4, w: 90, h: 9, breaks: [0], mode: 'scroll', speed: 'fast', fn: (x, y) => (x * y) % 7 === 1 },
  { id: 5, w: 30, h: 8, breaks: [0], mode: 'scroll', speed: 'slow', fn: (x, y) => y === x % 8 },
  { id: 6, w: 100, h: 11, breaks: [0, 30, 70], mode: 'page', speed: 'mid', fn: (x, y) => (x * 5 + y * 2) % 9 < 3 && x % 30 < 26 },
];
const tkBytes = [], tkRuns = [], tkHashes = [];
for (const t of tks) {
  const bits = mkStrip(t.w, t.h, t.fn), b64 = I.packStrip(bits, t.w, t.h), raw = Buffer.from(b64, 'base64');
  const p = I.createTickerPlayer(Object.assign({ b64 }, t)), out = new Uint8Array(N), hs = [];
  for (let i = 0; i < 2000 && !p.done; i++) { p.render(out); hs.push(hash(out)); p.advance(50); }
  p.render(out); hs.push(hash(out));
  tkRuns.push(`  {${t.id}, ${t.w}, ${t.h}, ${tkBytes.length}, "${t.breaks.join(',')}", ${t.mode === 'scroll'}, ${['slow', 'mid', 'fast'].indexOf(t.speed)}, ${tkHashes.length}, ${hs.length}, ${p.elapsed}u},`);
  tkBytes.push(...raw); tkHashes.push(...hs);
}
L.push(`static const uint8_t TICKER_BYTES[] = {${tkBytes.join(', ')}};`);
L.push(`static const uint32_t TICKER_HASHES[] = {${tkHashes.join(', ')}};`);
L.push('static const TickerRun TICKER_RUNS[] = {', ...tkRuns, '};');
// 固定時刻：每秒狀態 = '0' + (能播 1 | 夜間 2 | 夜間不播 4)；跑兩天
{
  // 23:50 測跨午夜補播；第二天 07:40 模擬一次紀錄遺失的重開機 (07:30 那兩則在 30 分鐘內 → 補播)
  const list = [{ id: 1, at: '07:30' }, { id: 2, at: null }, { id: 4, at: '07:30' }, { id: 5, at: '23:10' }, { id: 3, at: '12:59' }, { id: 6, at: '23:50' }];
  let lcg2 = 777;
  const r2 = () => { lcg2 = (Math.imul(lcg2, 1103515245) + 12345) >>> 0; return lcg2 >>> 16; };
  let st = I.createTickerClock();
  const ctxs = [], plays = [];
  let v = 1;
  const start = day0 + 6 * 3600, reboot = 86400 + 100 * 60;   // start + 1 天 1 小時 40 分 = 第二天 07:40
  for (let t = 0; t < 2 * 86400; t += 1) {
    if (t === reboot) st = I.createTickerClock();
    if (r2() % 600 === 0) v = r2() % 8;
    if (t >= reboot - 11 * 60 && t < reboot + 60) v = 1;          // 07:29 ~ 07:40 能播：07:30 播過、重開機後再補一次
    const sec = start + t, mod = Math.floor(sec / 60) % 1440, night = mod >= 23 * 60 || mod < 7 * 60;
    const c = (v & 1) | (night ? 2 : 0) | (v & 4);
    ctxs.push(String(c));
    const id = I.tickerTimeTick(list, st, sec, { canPlay: !!(c & 1), night: !!(c & 2), nightQuiet: !!(c & 4) });
    if (id) plays.push(`${t}:${id.slice(7)}`);
  }
  L.push(`static const TickerTimeItem TICKER_TIMES[] = {${list.map((x) => `{${x.id}, ${x.at ? +x.at.slice(0, 2) * 60 + +x.at.slice(3) : -1}}`).join(', ')}};`);
  L.push(`static const int64_t TICKER_TIME_START = ${start}LL;`);
  L.push(`static const int TICKER_TIME_REBOOT = ${reboot};`);
  L.push(`static const char TICKER_TIME_CTX[] = "${ctxs.join('')}";`);
  L.push(`static const char TICKER_TIME_PLAYS[] = "${plays.join(' ')}";`);
}
// 排程清單裡的跑馬燈 (代碼 2000 + id)
{
  const st = I.createSchedule(), rng = I.makeRng(5), plays = [];
  const cfg = Object.assign({}, I.SCHED_DEFAULT, { ids: ['rain', 'ticker:2', 'ticker:7', 'work:3'], hourly: false });
  for (let t = 0; t < 4 * 3600; t++) { const id = I.scheduleTick(cfg, st, base + t, { canPlay: true, night: false, hasMonster: false, works: [3], tickers: [2] }, rng); if (id) plays.push(`${t}:${id.startsWith('ticker:') ? 2000 + +id.slice(7) : ID(id)}`); }
  L.push(`static const char TICKER_SCHED_PLAYS[] = "${plays.join(' ')}";`);
}

const out = path.join(__dirname, 'build');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'display_cases.inc'), L.join('\n') + '\n');
console.log(`gen_display_cases: ${TIMES.length * 8} clock frames, ${runs.length} animation runs, ${sched.length} schedules`);

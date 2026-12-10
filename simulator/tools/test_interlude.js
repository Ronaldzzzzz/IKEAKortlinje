#!/usr/bin/env node
// 穿插動畫 (simulator/interlude.js)：每種動畫、自動遊戲與排程
'use strict';
const I = require('../interlude.js');
const C = require('../clock_face.js');

let fails = 0, total = 0;
const check = (ok, what) => { total++; if (!ok) { fails++; console.log('✗ ' + what); } };
const N = 42 * 9;
const lit = (f) => f.reduce((a, b) => a + b, 0);
const clockAt = (h, m, s = 0) => { const f = new Uint8Array(N); C.render(f, 'original', { h, m, s, ms: 0, month: 11, day: 17, wday: 2 }); return f; };
const MONSTER = { frames: [['.###.', '#o#o#', '#####', '.#.#.'], ['.###.', '#o#o#', '#####', '#...#']] };
const env = { monster: MONSTER };

// 依 1 秒 1 秒推進，畫面時鐘照真實時間走 (從 12:34:50 開始)
function run(id, seed, seconds, onFrame) {
  const p = I.createPlayer(id, seed, env);
  const out = new Uint8Array(N);
  let sec = 12 * 3600 + 34 * 60 + 50, frames = 0;
  for (let i = 0; i < seconds * 10 && !p.done; i++) {
    if (i % 10 === 0 && i) sec++;
    const input = { clock: clockAt(Math.floor(sec / 3600) % 24, Math.floor(sec / 60) % 60, sec % 60), minute: Math.floor(sec / 60) % 1440 };
    p.advance(100, input);
    p.render(out, input);
    frames++;
    if (onFrame) onFrame(out, input, p);
  }
  return { p, out, frames };
}

check(I.IDS.length === 21, `21 animations (got ${I.IDS.length})`);
check(!I.ANIMS.glitter && !I.ANIMS.aurora && I.ANIMS.electric, 'glitter removed, aurora replaced by electric');
check(I.IDS.every((id) => I.ANIMS[id].name && I.ANIMS[id].source), 'every animation has a name and a source');
check(I.SIN[0] === 0 && I.SIN[64] === 127 && I.SIN[192] === -127, 'sine table');

// 亂數：固定種子可重現
const a = I.makeRng(42), b = I.makeRng(42);
check([...Array(50)].every(() => a.next() === b.next()), 'rng: same seed, same sequence');
const r = I.makeRng(7); let inRange = true; for (let i = 0; i < 1000; i++) { const v = r.range(-3, 4); if (v < -3 || v > 3) inRange = false; }
check(inRange, 'rng: range(lo, hi) stays in [lo, hi)');

// 每種動畫：跑完不出錯、有畫面變化、會結束、同種子結果相同
for (const id of I.IDS) {
  let changes = 0, prev = null, empty = 0, err = null, res;
  try {
    res = run(id, 1234, 75, (out) => { if (prev && out.some((v, i) => v !== prev[i])) changes++; if (!lit(out)) empty++; prev = Uint8Array.from(out); });
  } catch (e) { err = e; }
  check(!err, `${id}: runs without throwing${err ? ' — ' + err.message : ''}`);
  if (err) continue;
  check(res.p.done, `${id}: ends (elapsed ${res.p.elapsed}ms)`);
  check(changes > 10, `${id}: animates (${changes} changed frames)`);
  check(empty < res.frames / 2, `${id}: not mostly blank (${empty}/${res.frames})`);
  const again = run(id, 1234, 75).out;
  check(again.every((v, i) => v === res.out[i]), `${id}: deterministic with the same seed`);
}

// 長度：一般動畫 10~20 秒
for (const id of I.IDS) {
  const d = I.createPlayer(id, 1, env).anim.durationMs;
  if (!['crumble', 'snake', 'pong', 'monster', 'stack'].includes(id)) check(d >= 10000 && d <= 20000, `${id}: duration 10-20s (${d})`);
}

// 全畫面：播放時不顯示時間 —— 換一個時間畫面，結果完全相同 (數字崩解以時間數字當素材，除外)
for (const id of I.IDS.filter((x) => x !== 'crumble' && x !== 'monster')) {
  const show = (clock) => { const p = I.createPlayer(id, 21, env), out = new Uint8Array(N), inp = { clock, minute: 1 }; const frames = [];
    for (let k = 0; k < 40; k++) { p.advance(250, inp); p.render(out, inp); frames.push(out.join('')); } return frames.join('|'); };
  check(show(clockAt(12, 34)) === show(clockAt(8, 8)), `${id}: full screen, never shows the clock`);
}

// 生命遊戲：每一代都照規則演化 (環形畫面)，不夾帶雜訊；停滯時重新激活，畫面不會長時間不動
{ const frames = []; run('life', 8, 15, (out) => frames.push(Uint8Array.from(out)));
  let longestStill = 0, still = 0;
  for (let i = 1; i < frames.length; i++) { still = frames[i].every((v, k) => v === frames[i - 1][k]) ? still + 1 : 0; longestStill = Math.max(longestStill, still); }
  check(longestStill * 100 < 2500, `life: never frozen for more than 2.5s (${longestStill * 100}ms)`);
  check(frames.filter((f) => lit(f) === 0).length < 5, 'life: never stays empty');
  const p = I.createPlayer('life', 8, env), g = new Uint8Array(N), inp = { clock: clockAt(1, 1), minute: 61 };
  let rule = 0, gens = 0, prev = null;
  for (let k = 0; k < 120; k++) {
    p.anim.step(inp); g.fill(0); p.anim.render(g, inp);
    if (prev && p.anim.generated && !p.anim.reseeded) {
      gens++;
      let ok = true;
      for (let y = 0; y < 9; y++) for (let x = 0; x < 42; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && prev[((y + dy + 9) % 9) * 42 + (x + dx + 42) % 42]) n++;
        if (g[y * 42 + x] !== (n === 3 || (prev[y * 42 + x] && n === 2) ? 1 : 0)) ok = false;
      }
      if (ok) rule++;
    }
    prev = Uint8Array.from(g);
  }
  check(gens > 60 && rule === gens, `life: every normal generation follows Conway's rules on a torus (${rule}/${gens})`); }

// 生命遊戲：從幾個小圖案開始生長 (一開始只有少數亮點，先停一下讓人看到起點，之後族群明顯長大)
{ const pops = []; run('life', 3, 8, (out) => pops.push(lit(out)));
  check(pops[0] > 0 && pops[0] <= 25, `life: starts from a few small seeds (${pops[0]} cells)`);
  check(pops[3] === pops[0], 'life: holds the starting seeds briefly');
  check(Math.max(...pops) >= pops[0] * 3, `life: grows from the seeds (max ${Math.max(...pops)})`); }

// 左右堆疊：最後填滿整個畫面才結束
{ let full = false; run('stack', 1, 30, (out) => { if (lit(out) === N) full = true; }); check(full, 'stack: fills the whole screen'); }

// 怪獸串場：怪獸從時間前方走過；後方的時間照常更新
{ const p = I.createPlayer('monster', 3, env), out = new Uint8Array(N);
  const first = { clock: clockAt(12, 34), minute: 754 }, later = { clock: clockAt(12, 35), minute: 755 };
  p.render(out, first);
  check(out.every((v, i) => v === first.clock[i]), 'monster: starts on the clock');
  let frozen = true, covered = false;
  for (let k = 0; k < 40; k++) {
    p.advance(150, later); p.render(out, later);
    for (let i = 0; i < N; i++) if (out[i] !== later.clock[i]) covered = true;
    // 怪獸以外的地方 = 目前的時間
    check(Number.isInteger(p.anim.x) && p.anim.w > 0, 'monster: exposes position');
    const x0 = p.anim.x - 1, x1 = p.anim.x + p.anim.w;
    for (let y = 0; y < 9; y++) for (let x = 0; x < 42; x++) if ((x < x0 || x > x1) && out[y * 42 + x] !== later.clock[y * 42 + x]) frozen = false;
  }
  check(frozen, 'monster: the clock behind it keeps updating');
  check(covered, 'monster: walks in front of the digits'); }

// 數字崩解：一開始就把當下的時間碎掉，最後組回時間並結束
{ let first = null, final = null;
  const res = run('crumble', 5, 30, (out, input) => { if (!first) first = { out: Uint8Array.from(out), clock: input.clock }; final = { out: Uint8Array.from(out), clock: input.clock }; });
  check(first.out.every((v, i) => v === first.clock[i]), 'crumble: starts from the current time');
  check(res.p.done && res.p.elapsed < 10000, `crumble: ends within 10s (${res.p.elapsed}ms)`);
  check(final.out.every((v, i) => v === final.clock[i]), 'crumble: ends on the time'); }

// 怪獸串場：從一側走到另一側後結束；沒有怪獸時不列入排程
{ const res = run('monster', 3, 30); check(res.p.done && res.p.elapsed < 15000, `monster: walks across and ends (${res.p.elapsed}ms)`); }

// 自動貪食蛇：會吃果實、有盡頭 (死掉 / 上限時重新開局)
{ const res = run('snake', 11, 30);
  check(res.p.anim.eaten >= 5, `snake: eats fruit (${res.p.anim.eaten})`);
  let maxLen = 0, restarts = 0;
  for (let seed = 1; seed <= 6; seed++) { const p = I.createPlayer('snake', seed, env); const inp = { clock: clockAt(1, 2), minute: 62 };
    for (let k = 0; k < 4000; k++) { p.anim.step(inp); maxLen = Math.max(maxLen, p.anim.length); }
    restarts += p.anim.restarts; }
  check(maxLen <= 40, `snake: never longer than the cap (${maxLen})`);
  check(restarts > 0, `snake: restarts after death or the cap (${restarts} over 6 long runs)`); }

// 自動乒乓：會得分 (不會無限對打)
{ const p = I.createPlayer('pong', 4, env); const inp = { clock: clockAt(1, 2), minute: 62 };
  for (let k = 0; k < 3000; k++) p.anim.step(inp);
  check(p.anim.points >= 3, `pong: points are scored (${p.anim.points} in 120s)`); }

// ---------- 排程 ----------
const cfg = Object.assign({}, I.SCHED_DEFAULT);
const ctx = { canPlay: true, night: false, hasMonster: true };
const base = 20000 * 86400 + 10 * 3600 + 7 * 60;   // 10:07:00 當地
function simulate(c, seconds, cx, startAt = base) {
  const st = I.createSchedule(), rng = I.makeRng(3), plays = [];
  for (let t = 0; t < seconds; t++) { const id = I.scheduleTick(c, st, startAt + t, cx(t), rng); if (id) plays.push({ t, id }); }
  return plays;
}
{ const plays = simulate(Object.assign({}, cfg, { hourly: false }), 6 * 3600, () => ctx);
  const gaps = plays.slice(1).map((p, i) => p.t - plays[i].t);
  check(plays.length >= 6 * 60 / 15 && plays.length <= 6 * 60 / 5 + 1, `schedule: random 5-15 min (${plays.length} in 6h)`);
  check(gaps.every((g) => g >= 300 && g <= 900), 'schedule: every gap is 5-15 minutes');
  check(plays.slice(1).every((p, i) => p.id !== plays[i].id), 'schedule: never the same animation twice in a row');
  check(new Set(plays.map((p) => p.id)).size >= 10, 'schedule: picks from the whole list'); }
{ const plays = simulate(Object.assign({}, cfg, { mode: 'fixed', fixedMin: 7, hourly: false }), 3600, () => ctx);
  check(plays.length === 8 && plays.every((p) => p.t % 420 === 0 && p.t > 0), 'schedule: fixed 7 min'); }
{ const plays = simulate(Object.assign({}, cfg, { mode: 'fixed', fixedMin: 60 }), 3 * 3600, () => ctx);
  check([53 * 60, 113 * 60, 173 * 60].every((t) => plays.some((p) => p.t === t)), 'schedule: plays on every hour'); }
check(simulate(Object.assign({}, cfg, { enabled: false }), 7200, () => ctx).length === 0, 'schedule: disabled -> never');
check(simulate(cfg, 7200, () => Object.assign({}, ctx, { night: true })).length === 0, 'schedule: quiet at night (incl. hourly)');
check(simulate(Object.assign({}, cfg, { nightQuiet: false }), 7200, () => Object.assign({}, ctx, { night: true })).length > 0, 'schedule: night quiet can be turned off');
check(simulate(cfg, 7200, () => Object.assign({}, ctx, { canPlay: false })).length === 0, 'schedule: nothing outside clock mode');
check(simulate(Object.assign({}, cfg, { ids: ['monster'] }), 7200, () => Object.assign({}, ctx, { hasMonster: false })).length === 0, 'schedule: monster only when there is one');
check(simulate(Object.assign({}, cfg, { ids: ['rain'] }), 7200, () => ctx).every((p) => p.id === 'rain'), 'schedule: single selection repeats');

// ---------- 作品 (塗鴉 / 自訂動畫) ----------
{ const f = new Uint8Array(N); f[0] = 1; f[41] = 1; f[N - 1] = 1;
  const b64 = I.frameToB64(f);
  check(b64.length === 64 && I.frameFromB64(b64).every((v, i) => v === f[i]), 'work frame: 48-byte base64 round trip');
  const bytes = Buffer.from(b64, 'base64');
  check(bytes.length === 48 && bytes[0] === 1 && bytes[5] === 2 && bytes[47] === 0x02, 'work frame: bit idx = y*42+x, byte idx>>3, bit idx&7');
  const still = I.createWorkPlayer({ id: 7, frames: [b64], delays: [1000] }), out = new Uint8Array(N), inp = { clock: clockAt(1, 1), minute: 61 };
  still.render(out, inp);
  check(still.id === 'work:7' && out.every((v, i) => v === f[i]), 'work player: shows the drawing');
  still.advance(7900, inp); check(!still.done, 'work player: still image stays ~8s'); still.advance(200, inp); check(still.done, 'work player: still image ends at 8s');
  const g = new Uint8Array(N); g[100] = 1;
  const anim = I.createWorkPlayer({ id: 8, frames: [b64, I.frameToB64(g)], delays: [300, 700] });
  const seen = [];
  for (let t = 0; t < 30000 && !anim.done; t += 100) { anim.render(out, inp); seen.push(out[100] ? 'g' : 'f'); anim.advance(100, inp); }
  check(seen.slice(0, 10).join('') === 'fffggggggg', `work player: follows per-frame delays (${seen.slice(0, 10).join('')})`);
  check(seen.length === 80, `work player: short animation loops to ~8s (${seen.length * 100}ms)`);
  const long = I.createWorkPlayer({ id: 9, frames: Array(300).fill(b64), delays: Array(300).fill(100) });
  let tl = 0; while (!long.done && tl < 60000) { long.advance(100, inp); tl += 100; }
  check(tl === 20000, `work player: long animation capped at 20s (${tl}ms)`); }

{ const plays = simulate(Object.assign({}, cfg, { ids: ['rain', 'work:3'], hourly: false }), 6 * 3600, () => Object.assign({}, ctx, { works: [3] }));
  check(plays.some((p) => p.id === 'work:3'), 'schedule: picks uploaded works');
  const none = simulate(Object.assign({}, cfg, { ids: ['work:3'], hourly: false }), 6 * 3600, () => Object.assign({}, ctx, { works: [] }));
  check(none.length === 0, 'schedule: skips deleted works'); }

// ---------- 怪獸在時鐘模式下的提醒 (規格書第四節第 7 點) ----------
const px = (f, x, y) => (x >= 0 && x < 42 && y >= 0 && y < 9 ? f[y * 42 + x] : 0);
const isBang = (f, x, y) => px(f, x, y) && px(f, x + 1, y) && px(f, x, y + 2) && !px(f, x, y + 3) && px(f, x, y + 4) && x + 1 < 42 && x >= 0;
const isPlus = (f, x, y) => !px(f, x, y) && !px(f, x, y + 1) && px(f, x + 1, y + 1) && px(f, x, y + 2) && px(f, x + 2, y + 2) && !px(f, x, y + 3) && x >= 0 && x + 2 < 42;
check(I.PET_IDS && I.PET_IDS.join() === 'petCall', 'pet: one pet animation (wild challenge also uses petCall, author 2026-11-18)');
check(!I.ANIMS.petChallenge, 'pet: no separate wild-challenge animation');
check(I.PET_IDS && I.PET_IDS.every((id) => I.ANIMS[id] && !I.IDS.includes(id)), 'pet: not selectable in the interlude list');
check(!I.SCHED_DEFAULT.ids.includes('petCall'), 'pet: not in the default schedule list');

// 怪獸提醒：時間照常顯示、怪獸走進來停在中間、頭旁閃驚嘆號、走出去後結束
for (const dirSeed of [1, 2, 3, 4]) {
  const p = I.createPlayer('petCall', dirSeed, { monster: MONSTER, alert: { sick: false } }), out = new Uint8Array(N);
  let sec = 12 * 3600 + 34 * 60 + 50, centered = 0, bangSeen = false, plusSeen = false, clockKept = true, firstOut = null, steps = 0;
  while (!p.done && steps < 400) {
    if (steps % 10 === 0 && steps) sec++;
    const clk = clockAt(Math.floor(sec / 3600) % 24, Math.floor(sec / 60) % 60, sec % 60), input = { clock: clk, minute: 0 };
    p.advance(150, input); p.render(out, input); steps++;
    if (firstOut === null) firstOut = out.slice();
    const a = p.anim, gx = a.gx, gw = a.gw;
    if (gx === Math.floor((42 - gw) / 2)) centered++;
    // 群組外的欄 = 時鐘
    for (let x = 0; x < 42; x++) if (x < gx - 1 || x > gx + gw) for (let y = 0; y < 9; y++) if (out[y * 42 + x] !== clk[y * 42 + x]) clockKept = false;
    // 驚嘆號：bang 欄 (2 寬) 的 y..y+2 全亮、y+3 暗
    if (isBang(out, a.iconX, a.iconY)) bangSeen = true;
    if (isPlus(out, a.iconX, a.iconY)) plusSeen = true;
  }
  check(p.done, `petCall(${dirSeed}): ends`);
  check(steps * 150 >= 8000 && steps * 150 <= 16000, `petCall(${dirSeed}): ~10s (${steps * 150}ms)`);
  check(centered >= 13, `petCall(${dirSeed}): pauses in the middle ~2s (${centered} steps)`);
  check(bangSeen && !plusSeen, `petCall(${dirSeed}): blinks the exclamation mark (no + when healthy)`);
  check(clockKept, `petCall(${dirSeed}): clock shown and updating outside the monster`);
  check(firstOut.every((v, i) => v === clockAt(12, 34, 50)[i]), `petCall(${dirSeed}): starts off-screen`);
}
{ const p = I.createPlayer('petCall', 5, { monster: MONSTER, alert: { sick: true } }), out = new Uint8Array(N), inp = { clock: new Uint8Array(N), minute: 0 };
  let plus = false, bang = false;
  while (!p.done) {
    p.advance(150, inp); p.render(out, inp);
    if (isPlus(out, p.anim.iconX, p.anim.iconY)) plus = true;
    if (isBang(out, p.anim.iconX, p.anim.iconY)) bang = true;
  }
  check(plus && bang, 'petCall: sick alternates exclamation and +'); }
{ const dirs = new Set(); for (let s = 1; s < 20; s++) dirs.add(I.createPlayer('petCall', s, { monster: MONSTER, alert: { sick: false } }).anim.dir);
  check(dirs.size === 2, 'petCall: walks in from either side'); }

// 提醒排程：需求出現立即提醒、每 15 分鐘再一次；睡覺不提醒、醒來還有需求就提醒；不能播時等到能播再補
{ const st = I.createPetReminder(), base = 20000 * 86400 + 10 * 3600;
  const runR = (secs, ctxAt, enabled = true) => { const out = []; for (let t = 0; t < secs; t++) if (I.petReminderTick(enabled, st, base + t, ctxAt(t))) out.push(t); return out; };
  const ok = { need: true, sleeping: false, canPlay: true };
  check(I.PET_REMIND_SEC === 900, 'pet reminder: every 15 minutes');
  check(runR(3600, () => ok).join() === '0,900,1800,2700', 'pet reminder: immediately, then every 15 min');
  const st2 = I.createPetReminder();
  const r2 = []; for (let t = 0; t < 2000; t++) if (I.petReminderTick(true, st2, base + t, { need: t >= 100 && t < 1000, sleeping: false, canPlay: true })) r2.push(t);
  check(r2.join() === '100', `pet reminder: stops when cared for (${r2})`);
  const st3 = I.createPetReminder();
  const r3 = []; for (let t = 0; t < 1000; t++) if (I.petReminderTick(true, st3, base + t, { need: true, sleeping: false, canPlay: t >= 40 })) r3.push(t);
  check(r3[0] === 40 && r3[1] === 940, `pet reminder: blocked → plays as soon as possible (${r3})`);
  const st4 = I.createPetReminder();
  const r4 = []; for (let t = 0; t < 2000; t++) if (I.petReminderTick(true, st4, base + t, { need: true, sleeping: t < 500, canPlay: true })) r4.push(t);
  check(r4[0] === 500, `pet reminder: not while sleeping, right after waking (${r4})`);
  const st5 = I.createPetReminder();
  const r5 = []; for (let t = 0; t < 2000; t++) if (I.petReminderTick(false, st5, base + t, ok)) r5.push(t);
  check(r5.length === 0, 'pet reminder: switch off'); }

// ---------- 跑馬燈 ----------
// 測試用點陣條：寬 w、高 h，欄 x 亮的條件由 fn 決定
const strip = (w, h, fn) => { const b = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = fn(x, y) ? 1 : 0; return b; };
{ const b = strip(37, 11, (x, y) => (x * 3 + y) % 5 === 0);
  const back = I.unpackStrip(I.packStrip(b, 37, 11), 37, 11);
  check(back.every((v, i) => v === b[i]), 'ticker: strip pack / unpack round trip'); }
const mkTicker = (o) => Object.assign({ id: 3, mode: 'page', speed: 'mid' }, o);
// 兩頁：欄 0..19 第一頁 (全亮列 4)、欄 30..49 第二頁 (全亮列 0..8 的直條)
const S1 = strip(50, 9, (x, y) => (x < 20 && y === 4) || (x >= 30 && x % 4 === 0));
{ const p = I.createTickerPlayer(mkTicker({ w: 50, h: 9, b64: I.packStrip(S1, 50, 9), breaks: [0, 30] })), out = new Uint8Array(N);
  check(p.id === 'ticker:3', 'ticker: id');
  p.render(out);
  // 第一頁：20 格寬的橫線置中 (x 11..30)，在第 4 列
  let line = true; for (let x = 0; x < 42; x++) if (px(out, x, 4) !== (x >= 11 && x <= 30 ? 1 : 0)) line = false;
  check(line && lit(out) === 20, 'ticker page: first page centered and still');
  p.advance(1990); p.render(out); check(px(out, 11, 4) === 1, 'ticker page: holds ~2s (mid)');
  p.advance(30 + 40 * 3); p.render(out); check(px(out, 11, 1) === 1 && px(out, 11, 4) === 0, 'ticker page: pushes up one row per 40ms');
  p.advance(40 * 6); p.render(out);
  const cols = []; for (let x = 0; x < 42; x++) if (px(out, x, 0) && px(out, x, 8)) cols.push(x);
  check(cols.length === 5 && cols[0] === 12, `ticker page: second page (trimmed to 17 cols) fully in after 9 rows (${cols})`);
  check(!p.done, 'ticker page: still playing on last page');
  p.advance(2000); check(p.done, 'ticker page: ends after the last page hold');
  check(p.elapsed === 2000 + 360 + 2000, `ticker page: total time (${p.elapsed})`); }
// 字高 7 (8px 字)：垂直置中
{ const p = I.createTickerPlayer(mkTicker({ w: 10, h: 7, b64: I.packStrip(strip(10, 7, (x, y) => y === 0), 10, 7), breaks: [0] })), out = new Uint8Array(N);
  p.render(out); check(px(out, 16, 1) === 1 && lit(out) === 10, 'ticker page: short glyphs centered vertically'); }
// 字高 16：先停在上方、往下移 7 排、停在下方
{ const p = I.createTickerPlayer(mkTicker({ w: 20, h: 16, b64: I.packStrip(strip(20, 16, (x, y) => y === 0 || y === 15), 20, 16), breaks: [0], speed: 'fast' })), out = new Uint8Array(N);
  p.render(out); check(px(out, 11, 0) === 1 && px(out, 11, 8) === 0, 'ticker tall: starts at the top');
  p.advance(1200 + 90 * 3); p.render(out); check(lit(out) === 0, 'ticker tall: pans down (fast 90ms per row)');
  p.advance(90 * 4); p.render(out); check(px(out, 11, 8) === 1 && px(out, 11, 0) === 0, 'ticker tall: reaches the bottom');
  p.advance(1199); p.render(out); check(!p.done && px(out, 11, 8) === 1, 'ticker tall: holds at the bottom');
  p.advance(1 + 90 * 3); p.render(out); check(lit(out) === 0, 'ticker tall: then pans back up (90ms per row)');
  p.advance(90 * 3); p.render(out); check(!p.done && px(out, 11, 0) === 0, 'ticker tall: not at the top yet');
  p.advance(89); check(!p.done, 'ticker tall: still panning'); p.advance(1); p.render(out);
  check(p.done && px(out, 11, 0) === 1 && px(out, 11, 8) === 0, 'ticker tall: back at the top = one pass, then ends');
  check(p.elapsed === 1200 + 630 + 1200 + 630, `ticker tall: total time (${p.elapsed})`); }
// 字高 11 兩頁：第一頁來回一輪後，從上方推入第二頁
{ const T2 = strip(50, 11, (x, y) => (x < 20 && y === 0) || (x >= 30 && x < 40 && y === 10));
  const p = I.createTickerPlayer(mkTicker({ w: 50, h: 11, b64: I.packStrip(T2, 50, 11), breaks: [0, 30], speed: 'fast' })), out = new Uint8Array(N);
  p.advance(1200 + 180 + 1200 + 180); p.render(out); check(px(out, 11, 0) === 1, 'ticker tall pages: page 1 back at the top');
  p.advance(40); p.render(out); check(px(out, 11, 0) === 0, 'ticker tall pages: then pushes up to the next page');
  p.advance(40 * 8); p.render(out); check(lit(out) === 0, 'ticker tall pages: page 2 shows its top rows first (its line is on row 10)');
  p.advance(1200 + 180); p.render(out); check(px(out, 16, 8) === 1, 'ticker tall pages: page 2 pans down to its bottom row'); }
// 左右捲動：從右邊進、左邊出
{ const p = I.createTickerPlayer(mkTicker({ w: 5, h: 9, b64: I.packStrip(strip(5, 9, (x) => x === 0), 5, 9), breaks: [0], mode: 'scroll', speed: 'slow' })), out = new Uint8Array(N);
  p.render(out); check(lit(out) === 0, 'ticker scroll: starts off-screen right');
  p.advance(80); p.render(out); check(px(out, 41, 0) === 1, 'ticker scroll: enters from the right (80ms per column, slow)');
  p.advance(80 * 41); p.render(out); check(px(out, 0, 0) === 1, 'ticker scroll: reaches the left edge');
  p.advance(80 * 5); check(p.done && p.elapsed === 80 * 47, `ticker scroll: ends when fully out (${p.elapsed})`); }
{ const p = I.createTickerPlayer(mkTicker({ w: 1200, h: 9, b64: I.packStrip(strip(1200, 9, () => 0), 1200, 9), breaks: [0], mode: 'scroll', speed: 'slow' }));
  p.advance(120000); check(p.done && p.elapsed === 60000, 'ticker: capped at 60s'); }
// 排程：清單裡的 ticker:<id>
{ const plays = simulate(Object.assign({}, cfg, { ids: ['ticker:2'], hourly: false }), 6 * 3600, () => Object.assign({}, ctx, { tickers: [2] }));
  check(plays.length > 0 && plays.every((p) => p.id === 'ticker:2'), 'schedule: plays tickers in the list');
  check(simulate(Object.assign({}, cfg, { ids: ['ticker:2'], hourly: false }), 6 * 3600, () => Object.assign({}, ctx, { tickers: [] })).length === 0, 'schedule: skips deleted tickers'); }
// 固定時刻：到該分鐘播一次；不能播就補，但只補到設定時刻後 30 分鐘；夜間不播時略過；紀錄可存檔 (重開機不重播)
{ const day = 20000 * 86400, at = (h, m) => day + h * 3600 + m * 60;
  const run = (from, to, ctxAt, list, st0) => { const st = st0 || I.createTickerClock(), out = []; for (let t = from; t < to; t++) { const id = I.tickerTimeTick(list, st, t, ctxAt(t)); if (id) out.push([t, id]); } return out; };
  const list = [{ id: 1, at: '07:30' }, { id: 2, at: null }, { id: 4, at: '07:30' }];
  const free = () => ({ canPlay: true, night: false, nightQuiet: true });
  const r1 = run(at(7, 0), at(9, 0), free, list);
  check(r1.length === 2 && r1[0][0] === at(7, 30) && r1[0][1] === 'ticker:1' && r1[1][1] === 'ticker:4', `ticker time: plays at 07:30, one at a time (${r1.map((x) => x[1])})`);
  check(r1[1][0] > r1[0][0], 'ticker time: second one waits for its turn');
  const r2 = run(at(7, 0), at(32, 0), free, [{ id: 1, at: '07:30' }]);
  check(r2.length === 2 && r2[1][0] === at(31, 30), `ticker time: once per day (${r2.map((x) => x[0] - day)})`);
  const r3 = run(at(7, 0), at(9, 0), (t) => ({ canPlay: t >= at(7, 41), night: false, nightQuiet: true }), [{ id: 1, at: '07:30' }]);
  check(r3.length === 1 && r3[0][0] === at(7, 41), 'ticker time: catches up when it can play');
  const r4 = run(at(7, 0), at(9, 0), (t) => ({ canPlay: t >= at(8, 0), night: false, nightQuiet: true }), [{ id: 1, at: '07:30' }]);
  check(r4.length === 0, 'ticker time: no catch-up 30 minutes after');
  const r4b = run(at(7, 0), at(9, 0), (t) => ({ canPlay: t >= at(7, 59) + 59, night: false, nightQuiet: true }), [{ id: 1, at: '07:30' }]);
  check(r4b.length === 1 && r4b[0][0] === at(7, 59) + 59, 'ticker time: catches up until minute 29 after');
  const r4c = run(at(7, 0), at(9, 0), (t) => ({ canPlay: t >= at(8, 10), night: false, nightQuiet: true }), [{ id: 1, at: '07:50' }]);
  check(r4c.length === 1 && r4c[0][0] === at(8, 10), 'ticker time: catch-up crosses the hour');
  const r4d = run(at(23, 40), at(24, 30), (t) => ({ canPlay: t >= at(24, 10), night: false, nightQuiet: true }), [{ id: 1, at: '23:50' }]);
  check(r4d.length === 1 && r4d[0][0] === at(24, 10), 'ticker time: catch-up crosses midnight');
  // 重開機：新的紀錄 (沒播過) 在 30 分鐘內補播；之後不補；存檔的紀錄還原後不重播
  const r7 = run(at(7, 45), at(9, 0), free, [{ id: 1, at: '07:30' }]);
  check(r7.length === 1 && r7[0][0] === at(7, 45), 'ticker time: boot within 30 minutes plays once');
  check(run(at(8, 5), at(9, 0), free, [{ id: 1, at: '07:30' }]).length === 0, 'ticker time: boot after 30 minutes skips');
  const st8 = I.createTickerClock();
  run(at(7, 0), at(7, 40), free, [{ id: 1, at: '07:30' }], st8);
  check(st8.dirty === true, 'ticker time: marks the record dirty after playing');
  const saved = JSON.parse(JSON.stringify(st8.last)), st9 = I.createTickerClock(saved);
  check(run(at(7, 45), at(9, 0), free, [{ id: 1, at: '07:30' }], st9).length === 0, 'ticker time: restored record does not replay after boot');
  const r10 = run(at(7, 45), at(9, 0), free, [{ id: 1, at: '07:50' }], I.createTickerClock(saved));
  check(r10.length === 1 && r10[0][0] === at(7, 50), 'ticker time: changed time plays again the same day');
  const r5 = run(at(23, 0), at(24, 0), () => ({ canPlay: true, night: true, nightQuiet: true }), [{ id: 1, at: '23:30' }]);
  const r6 = run(at(23, 0), at(24, 0), () => ({ canPlay: true, night: true, nightQuiet: false }), [{ id: 1, at: '23:30' }]);
  check(r5.length === 0 && r6.length === 1, 'ticker time: night quiet skips it'); }

// ---------- 鬧鐘主題當穿插 (作者 2026-12-03：靜音、隨機一段＋反轉彩蛋、13 項各自勾選、預設全勾) ----------
{
  const fs = require('fs'), path = require('path');
  const FC = new Function(fs.readFileSync(path.join(__dirname, '..', 'firmware_clips.js'), 'utf8') + ';return FIRMWARE_CLIPS')();
  check(I.ALARM_IL.length === 13 && I.ALARM_IL.every((x, i) => x.id === 'alarm:' + FC.themes[i].key && x.name === '鬧鐘・' + FC.themes[i].name),
    'alarm interludes: 13 ids in theme order (alarm:<key>), named after the theme');
  check(I.ALARM_IL.every((x) => I.SCHED_DEFAULT.ids.includes(x.id)), 'alarm interludes: all in the default playlist');
  const hex = (h) => { const f = new Uint8Array(N); for (let y = 0; y < 9; y++) for (let x = 0; x < 42; x++) f[y * 42 + x] = (parseInt(h.substr((y * 6 + (x >> 3)) * 2, 2), 16) >> (7 - (x & 7))) & 1; return f; };
  const len = (seq) => seq.reduce((t, x) => t + x[1], 0);
  let framesOk = true, durOk = true, sameSeed = true;
  const picked = new Set();
  const seeds = I.makeRng(99);
  for (let ti = 0; ti < 13; ti++) for (let k = 0; k < 40; k++) {
    const seed = seeds.next();   // 實際播放時種子來自 ilRng.next()
    const p = I.createAlarmPlayer(FC, I.ALARM_IL[ti].id, seed);
    const q = I.createAlarmPlayer(FC, I.ALARM_IL[ti].id, seed);
    if (p.clip !== q.clip) sameSeed = false;
    const th = FC.themes[ti], clip = th.clips[p.clip], seq = clip.seq.concat(th.dismiss[clip.dismiss].seq);
    if (p.duration !== len(seq)) durOk = false;
    if (ti === 7) picked.add(p.clip);
    // 每一步的畫面 = 劇本對應的畫格；播完才 done
    const out = new Uint8Array(N);
    let t = 0, start = 0;
    for (const [fi, ms] of seq) {
      for (const at of [start, start + ms - 1]) {
        while (t < at) { const d = Math.min(37, at - t); p.advance(d); t += d; }
        if (p.done) framesOk = false;
        p.render(out);
        if (!hex(FC.frames[fi]).every((v, i) => v === out[i])) framesOk = false;
      }
      start += ms;
    }
    while (t < start) { p.advance(1); t++; }
    if (!p.done) durOk = false;
  }
  check(sameSeed, 'alarm interlude: same seed, same clip');
  check(framesOk, 'alarm interlude: frames follow the clip, then the twist');
  check(durOk, 'alarm interlude: duration = clip + twist, done at the end');
  check(picked.size === FC.themes[7].clips.length, `alarm interlude: random clip covers all ${FC.themes[7].clips.length} tetris clips (got ${picked.size})`);
  check(I.createAlarmPlayer(FC, 'alarm:nope', 1) === null, 'alarm interlude: unknown theme -> null');
  // 排程：清單裡的鬧鐘主題會被挑到
  const st = I.createSchedule(), rng = I.makeRng(3);
  const c = Object.assign({}, I.SCHED_DEFAULT, { ids: ['alarm:pong', 'rain'], hourly: false, fixedMin: 1, mode: 'fixed' });
  const seen = new Set();
  for (let t = 0; t < 3600; t++) { const id = I.scheduleTick(c, st, 1795000000 + t, { canPlay: true, night: false, hasMonster: true, works: [], tickers: [] }, rng); if (id) seen.add(id); }
  check(seen.has('alarm:pong') && seen.has('rain'), 'schedule: alarm interludes are picked from the playlist');
}

console.log(`interlude: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

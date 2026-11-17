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

console.log(`interlude: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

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

check(I.IDS.length === 22, `22 animations (got ${I.IDS.length})`);
check(I.IDS.every((id) => ['full', 'overlay'].includes(I.ANIMS[id].mode) && I.ANIMS[id].name), 'every animation has a name and a screen mode');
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

// 「並存」動畫：時間數字一直完整顯示 (怪獸與數字崩解除外，它們會改動數字)
for (const id of I.IDS.filter((x) => I.ANIMS[x].mode === 'overlay' && !['monster', 'crumble'].includes(x))) {
  let kept = true;
  run(id, 99, 20, (out, input) => { for (let i = 0; i < N; i++) if (input.clock[i] && !out[i]) kept = false; });
  check(kept, `${id}: clock stays visible`);
}

// 左右堆疊：最後填滿整個畫面才結束
{ let full = false; run('stack', 1, 30, (out) => { if (lit(out) === N) full = true; }); check(full, 'stack: fills the whole screen'); }

// 生命遊戲：從時間數字開始演化
{ const p = I.createPlayer('life', 1, env), out = new Uint8Array(N), input = { clock: clockAt(12, 34), minute: 754 };
  p.advance(200, input); p.render(out, input); check(out.every((v, i) => v === input.clock[i]), 'life: first generation is the clock'); }

// 數字崩解：等到換分鐘才開始，最後組回新的時間並結束
{ let sawOld = false, final = null;
  const res = run('crumble', 5, 80, (out, input) => { if (input.minute === 754 && out.every((v, i) => v === input.clock[i])) sawOld = true; final = { out: Uint8Array.from(out), clock: input.clock }; });
  check(sawOld, 'crumble: shows the normal clock until the minute changes');
  check(res.p.done && res.p.elapsed > 10000 && res.p.elapsed < 30000, `crumble: ends a few seconds after 12:35 (${res.p.elapsed}ms)`);
  check(final.out.every((v, i) => v === final.clock[i]), 'crumble: ends on the new time'); }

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

console.log(`interlude: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

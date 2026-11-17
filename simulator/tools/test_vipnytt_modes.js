#!/usr/bin/env node
// VIPnytt 模式對照頁 (simulator/vipnytt/) 的煙霧測試：每個模式跑一段時間不出錯，並抽查幾個模式的行為。
'use strict';
const V = require('../vipnytt/modes.js');

let seed = 12345;
V.setRandom(() => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; });

let fails = 0, total = 0;
const check = (ok, what) => { total++; if (!ok) { fails++; console.log('✗ ' + what); } };
const lit = () => V.display.frame.reduce((a, b) => a + b, 0);
const fixed = new Date(2026, 10, 16, 12, 34, 56);   // 2026-11-16 (一) 12:34:56
V.inputs.now = () => fixed;

check(V.modeNames.length === 30, `30 modes (got ${V.modeNames.length})`);

// 每個模式跑 20 秒，不得丟例外
const sample = new Uint8Array(48); sample[0] = 0xff;
V.inputs.drawFrame = sample;
V.inputs.animationFrames = [sample, new Uint8Array(48)];
V.inputs.streamFrame = sample;
for (const name of V.modeNames) {
  try { V.runner.select(name); V.runner.advance(20000); check(true, name); }
  catch (e) { check(false, `${name} threw: ${e.message}`); }
}

// 靜態畫面：時鐘、日期、星期、溫濕度、天氣都有畫出東西
for (const name of ['Clock', 'Date', 'Weekday', 'Temperature', 'Humidity', 'Weather', 'Draw', 'Stream']) {
  V.runner.select(name); V.runner.advance(10);
  check(lit() > 0, `${name} draws something`);
}
V.runner.select('Bright'); V.runner.advance(1);
check(lit() === 42 * 9, 'Bright lights every pixel');

// 時鐘：與上游相同的版面，12:34 左右對稱地擺在中間
V.runner.select('Clock'); V.runner.advance(1);
const px = (x, y) => V.display.getPixel(x, y);
check(px(20, 1) && px(21, 2) && px(20, 6) && px(21, 7) && !px(20, 0) && !px(20, 4), 'Clock colon at columns 20-21');
check(px(3, 0) && px(1, 8) && px(40, 0), 'Clock digits at upstream positions (12:34)');

// 文字寬度：Kortlinje 字型 "NOV 16" 置中
const t = new V.Text('NOV 16', V.FONTS.Kortlinje);
check(t.height === 9 && t.width > 30 && t.width <= 42, `Date text fits (w=${t.width}, h=${t.height})`);

// 打磚塊：開場整片磚塊，跑一陣子後有磚塊被打掉
V.runner.select('Breakout'); V.runner.advance(1);
const bricks0 = lit();
V.runner.advance(30000);
check(bricks0 > 300 && lit() < bricks0, `Breakout removes bricks (${bricks0} -> ${lit()})`);

// 貪食蛇：會吃到果實而變長
V.runner.select('Snake');
let maxLen = 0;
for (let i = 0; i < 600; i++) { V.runner.advance(128); maxLen = Math.max(maxLen, V.runner.current.snake.length); }
check(maxLen >= 5, `Snake grows (max length ${maxLen})`);

// 倒數：歸零時顯示 00:00，之後每秒反相閃爍
let now = new Date(2026, 10, 16, 12, 0, 0).getTime();
V.inputs.now = () => new Date(now);
V.inputs.countdownEpoch = now + 3000;
V.runner.select('Countdown');
V.runner.advance(10); now += 1000; V.runner.advance(10);
const before = lit();
check(before > 0, 'Countdown shows remaining time');
now += 2000; V.runner.advance(10);
const zero = lit();
now += 1000; V.runner.advance(10);
check(lit() === 42 * 9 - zero, 'Countdown inverts the display after reaching zero');

// 二進位時間：epoch = 1 時只有最右邊一條亮
V.inputs.now = () => new Date(1000);
V.runner.select('Epoch counter'); V.runner.advance(1);
check(lit() === 4 && V.display.getPixel(40, 5), 'Epoch counter shows bit 0 at the right');

console.log(`vipnytt modes: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

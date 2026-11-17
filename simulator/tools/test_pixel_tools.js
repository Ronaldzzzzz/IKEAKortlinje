#!/usr/bin/env node
// 網頁「🎨 畫面」分頁的轉換工具 (simulator/webui/index.html 內 // <pixel-tools> 區塊)：GIF 解碼、縮放裁切、黑白化、編碼
'use strict';
const fs = require('fs');
const path = require('path');
const I = require('../interlude.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'webui', 'index.html'), 'utf8');
const m = /\/\/ <pixel-tools>([\s\S]*?)\/\/ <\/pixel-tools>/.exec(html);
if (!m) { console.log('✗ pixel-tools block not found in webui/index.html'); process.exit(1); }
const PT = new Function(`${m[1]}; return { decodeGif, fitRect, lumToBits, packFrame, W: PX_W, H: PX_H, packStrip: typeof packStrip === 'function' ? packStrip : null, tickerLayout: typeof tickerLayout === 'function' ? tickerLayout : null };`)();

let fails = 0, total = 0;
const check = (ok, what) => { total++; if (!ok) { fails++; console.log('✗ ' + what); } };
const N = 42 * 9;
const px = (rgba, w, x, y) => Array.from(rgba.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

// ---- GIF 解碼 ----
const move = PT.decodeGif(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'move.gif'))));
check(move.width === 8 && move.height === 4 && move.frames.length === 3, `gif: 3 frames of 8x4 (${move.width}x${move.height}, ${move.frames.length})`);
check(move.frames.map((f) => f.delay).join() === '100,200,300', `gif: per-frame delays (${move.frames.map((f) => f.delay)})`);
const white = (f, x) => px(f.rgba, 8, x, 2).slice(0, 3).join() === '255,255,255';
check(white(move.frames[0], 0) && white(move.frames[0], 1) && !white(move.frames[0], 3), 'gif: frame 1 block at x=0..1');
check(white(move.frames[1], 3) && white(move.frames[1], 4) && !white(move.frames[1], 0), 'gif: frame 2 composited, block at x=3..4');
check(white(move.frames[2], 6) && white(move.frames[2], 7) && !white(move.frames[2], 4), 'gif: frame 3 block at x=6..7');
const tr = PT.decodeGif(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'transparent_interlaced.gif'))));
const f0 = tr.frames[0].rgba;
check(tr.width === 16 && tr.height === 8, 'gif: interlaced size');
check([0, 2, 4, 6].every((y) => px(f0, 16, 2, y).join() === '255,0,0,255') && [1, 3, 5, 7].every((y) => px(f0, 16, 2, y).join() === '0,255,0,255'),
  'gif: interlaced rows land in the right place (even rows red, odd rows green)');
check(px(f0, 16, 12, 4)[3] === 0, 'gif: transparent pixels have alpha 0');
let threw = false; try { PT.decodeGif(new Uint8Array([1, 2, 3])); } catch (e) { threw = true; }
check(threw, 'gif: rejects non-GIF data');

// ---- 縮放裁切：來源 → 42×9 ----
let r = PT.fitRect(420, 90, 'cover', 0);
check(r.sx === 0 && r.sw === 420 && r.dw === 42 && r.dh === 9, 'fit: same aspect fills exactly');
r = PT.fitRect(100, 100, 'cover', 0);
check(r.sw === 100 && Math.abs(r.sh - 100 * 9 / 42) < 1e-9 && Math.abs(r.sy - (100 - r.sh) / 2) < 1e-9 && r.dw === 42 && r.dh === 9, 'fit: cover crops the middle band of a square');
check(PT.fitRect(100, 100, 'cover', -1).sy === 0 && Math.abs(PT.fitRect(100, 100, 'cover', 1).sy - (100 - r.sh)) < 1e-9, 'fit: offset -1/1 crops top/bottom');
r = PT.fitRect(100, 100, 'contain', 0);
check(r.dh === 9 && r.dw === 9 && r.dx === 16.5 && r.sw === 100, 'fit: contain letterboxes');
r = PT.fitRect(100, 100, 'stretch', 0);
check(r.dw === 42 && r.dh === 9 && r.sw === 100 && r.sh === 100, 'fit: stretch uses everything');

// ---- 黑白化 ----
const ramp = new Float32Array(N).map((_, i) => (i % 42) / 41 * 255);
let bits = PT.lumToBits(ramp, { threshold: 128, dither: false, invert: false });
check(bits[0] === 0 && bits[41] === 1 && bits.slice(0, 42).reduce((a, b) => a + b, 0) === 21, 'bits: threshold splits a ramp in half');
check(PT.lumToBits(ramp, { threshold: 128, dither: false, invert: true })[0] === 1, 'bits: invert');
const gray = new Float32Array(N).fill(128);
bits = PT.lumToBits(gray, { threshold: 128, dither: true, invert: false });
const on = bits.reduce((a, b) => a + b, 0);
check(Math.abs(on - N / 2) < 20, `bits: dithering 50% gray lights about half (${on})`);
check(PT.lumToBits(new Float32Array(N).fill(255), { threshold: 128, dither: true, invert: false }).every((v) => v === 1), 'bits: dithering keeps white white');

// ---- 編碼：與時鐘端 (interlude.js) 相同 ----
const f = new Uint8Array(N); f[0] = 1; f[50] = 1; f[N - 1] = 1;
check(PT.packFrame(f) === I.frameToB64(f), 'pack: same 48-byte base64 as the clock');

// ---- 跑馬燈：排成點陣條、分頁、編碼 ----
check(!!PT.packStrip && !!PT.tickerLayout, 'ticker: packStrip / tickerLayout exist');
if (PT.packStrip && PT.tickerLayout) {
  const bits = Uint8Array.from({ length: 13 * 5 }, (_, i) => (i * 7) % 3 === 0);
  check(PT.packStrip(bits, 13, 5) === I.packStrip(bits, 13, 5), 'ticker: same encoding as the clock');
  // 測試字：寬 w，第 0 欄整欄亮 (方便辨識位置)
  const G = (ch, w, h = 9) => { const b = new Uint8Array(w * h); if (ch !== ' ') for (let y = 0; y < h; y++) b[y * w] = 1; return { ch, w, bits: b }; };
  const cjk = (s) => [...s].map((ch) => G(ch, 10));
  const lat = (s) => [...s].map((ch) => G(ch, 5));
  let L = PT.tickerLayout(cjk('一二三四五'), 9);
  check(L.w === 50 && L.h === 9 && L.breaks.join() === '0,40', `ticker layout: 4 CJK per page (${L.breaks})`);
  check(L.bits[0] === 1 && L.bits[10] === 1 && L.bits[40] === 1 && L.bits[1] === 0, 'ticker layout: glyphs placed side by side');
  L = PT.tickerLayout(lat('Hello world'), 9);
  check(L.breaks.join() === '0,30', `ticker layout: wraps at the space, not inside a word (${L.breaks})`);
  L = PT.tickerLayout(lat('  ab'), 9);
  check(L.breaks.join() === '10', `ticker layout: leading spaces skipped (${L.breaks})`);
  L = PT.tickerLayout(lat('abcdefghijkl'), 9);
  check(L.breaks.join() === '0,40', `ticker layout: word longer than a page is split (${L.breaks})`);
  L = PT.tickerLayout([...cjk('記得'), ...lat(' OK'), ...cjk('帶傘')], 9);
  check(L.breaks.join() === '0,35', `ticker layout: mixed CJK and latin (${L.breaks})`);
  L = PT.tickerLayout([G('高', 16, 16)], 16);
  check(L.h === 16 && L.w === 16 && L.bits[15 * 16] === 1, 'ticker layout: tall glyphs keep their height');
}

console.log(`pixel tools: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

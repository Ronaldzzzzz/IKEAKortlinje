#!/usr/bin/env node
// 把時鐘畫面 (clock_face.js) 與穿插動畫 (interlude.js) 用到的字型、資料表匯出成 firmware/ikea_clock/DisplayData.h。
// 模擬器是唯一原始碼：改字型或資料表 → 重新執行本工具 → 重新燒錄。
// 用法：node simulator/tools/export_display.js
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../clock_face.js');
const I = require('../interlude.js');

const F = C.FONTS;
const L = [];
const arr2 = (type, name, rows) => L.push(`const ${type} ${name}[${rows.length}][${rows[0].length}] = {\n${rows.map((r) => `  {${r.join(', ')}},`).join('\n')}\n};`);
const arr1 = (type, name, xs) => L.push(`const ${type} ${name}[${xs.length}] = {${xs.join(', ')}};`);
const strs = (name, xs) => L.push(`const char *const ${name}[${xs.length}] = {${xs.map((x) => JSON.stringify(x)).join(', ')}};`);

L.push('#pragma once');
L.push('// ⚠️ 自動產生的檔案，請勿手動修改 —— 來源：simulator/clock_face.js、simulator/interlude.js，產生器：simulator/tools/export_display.js');
L.push('// 星期 / 月份字母取自 VIPnytt/Kortlinje 的 Kortlinje 字型 (https://github.com/VIPnytt/Kortlinje)，MIT License, Copyright (c) 2026 Jan-Petter Gundersen');
L.push('// 字型每列為整數，最左欄為最高位元 (寬 w 的字：第 c 欄 = bit (w-1-c))');
L.push('#include <stdint.h>');
L.push('');
L.push('namespace DisplayData {');
L.push('');
L.push('// ---- 時鐘樣式 (順序 = ClockFace::Style) ----');
strs('STYLE_IDS', C.STYLE_IDS);
L.push('');
L.push('// ---- 時鐘字型 ----');
arr2('uint8_t', 'KORTLINJE_7x9', F.KORTLINJE_FONT_7x9.map((g) => g.rows));
arr1('uint8_t', 'KORTLINJE_7x9_W', F.KORTLINJE_FONT_7x9.map((g) => g.w));
arr2('uint8_t', 'BOLD_6x9', F.KORTLINJE_BOLD_6x9);
arr2('uint8_t', 'TINY_3x5', F.TINY_SECONDS_3x5);
arr2('uint16_t', 'WIDE_9x9', F.WIDE_9x9);
arr2('uint8_t', 'SEG7_5x9', F.SEG7_5x9);
arr2('uint8_t', 'TINY_3x4', F.TINY_3x4);
L.push('// ---- 數字字型 (順序 = ClockFace::DigitFont；第 0 個 default = 各版面原本的字型，沒有字形表) ----');
strs('DIGIT_FONT_IDS', C.DIGIT_FONTS.map((d) => d.id));
strs('DIGIT_FONT_NAMES', C.DIGIT_FONTS.map((d) => d.name));
L.push('// 可換數字字型的版面、日期 / 星期格式代號 (網頁 API 用)');
strs('FONT_STYLES', C.FONT_STYLES);
strs('DATE_FORMATS', C.DATE_FORMATS);
strs('WEEKDAY_FORMATS', C.WEEKDAY_FORMATS);
const dfs = C.DIGIT_FONTS.slice(1);
L.push(`const uint8_t DIGIT_FONT_W[${dfs.length}][10] = {\n${dfs.map((d) => `  {${d.glyphs.map((g) => g.w).join(', ')}},`).join('\n')}\n};`);
L.push(`const uint8_t DIGIT_FONT_ROWS[${dfs.length}][10][9] = {\n${dfs.map((d) => `  {${d.glyphs.map((g) => `{${g.rows.join(', ')}}`).join(', ')}},`).join('\n')}\n};`);
L.push('');
L.push('// ---- 日期 / 星期用 9 列高字型 (數字用 KORTLINJE_7x9) ----');
const chars = C.GLYPH_CHARS;
L.push(`const char GLYPH_CHARS[] = ${JSON.stringify(chars)};`);
arr2('uint8_t', 'GLYPH_ROWS', [...chars].map((ch) => C.glyph9(ch).rows));
arr1('uint8_t', 'GLYPH_W', [...chars].map((ch) => C.glyph9(ch).w));
// 9x9 圖示 (天氣、傘、房子、水滴)：順序 = ICON_NAMES，ClockFace::Icon 列舉照這個順序
const iconNames = Object.keys(C.ICON9);
strs('ICON_NAMES', iconNames);
arr2('uint16_t', 'ICON9', iconNames.map((k) => C.ICON9[k].map((r) => parseInt(r.replace(/#/g, '1').replace(/\./g, '0'), 2))));
strs('WEEKDAYS', C.WEEKDAYS);
strs('MONTHS', C.MONTHS);
L.push('');
L.push('// ---- 中文日期 / 星期小字：Fusion Pixel 10px 繁體 (Copyright (c) 2022 TakWolf, SIL OFL 1.1，見 licenses/OFL-fusion-pixel-font.txt) ----');
L.push('// FP10_CHARS 為 UTF-8 字元；FP10_W = 字寬含字距 (半形 5、全形 10)；每列最左欄為最高位');
const fpChars = Object.keys(C.FP10);
strs('FP10_CHARS', fpChars);
arr1('uint8_t', 'FP10_W', fpChars.map((ch) => C.FP10[ch].w));
arr2('uint16_t', 'FP10_ROWS', fpChars.map((ch) => C.FP10[ch].rows));
strs('WEEKDAYS_ZH', ['日', '一', '二', '三', '四', '五', '六']);
L.push('// ---- 配網熱點畫面：Wi-Fi 圖示 11x8 (第 0 層 = 點，第 1~3 層 = 由內往外的弧) ----');
arr2('uint16_t', 'WIFI_ROWS', C.WIFI_ROWS);
L.push('// ---- 穿插動畫 (順序 = Interlude::Id) ----');
strs('ANIM_IDS', I.IDS);
strs('ANIM_NAMES', I.IDS.map((id) => I.ANIMS[id].name));
// 鬧鐘主題當穿插：id = alarm:<key>，順序 = 鬧鐘主題編號 (韌體代碼 ALARM_BASE + 編號)
strs('ALARM_IL_IDS', I.ALARM_IL.map((x) => x.id));
strs('ALARM_IL_NAMES', I.ALARM_IL.map((x) => x.name));
L.push('// 正弦表：SIN[i] = round(sin(2πi/256) * 127)');
arr1('int8_t', 'SIN', I.SIN);
L.push('// 心電圖一拍 (相對基線，負 = 往上)');
arr1('int8_t', 'ECG_BEAT', I.ECG_BEAT);
L.push('// 生命遊戲開場圖案：R-pentomino (也用於重新激活)、acorn、pi-heptomino、B-heptomino；不足 7 點以 -1 補齊');
arr1('uint8_t', 'LIFE_SEED_LEN', I.LIFE_SEEDS.map((s) => s.length));
L.push(`const int8_t LIFE_SEEDS[${I.LIFE_SEEDS.length}][7][2] = {\n${I.LIFE_SEEDS.map((s) => `  {${[...s, ...Array(7 - s.length).fill([-1, -1])].map(([x, y]) => `{${x}, ${y}}`).join(', ')}},`).join('\n')}\n};`);
L.push('');
L.push('} // namespace DisplayData');
L.push('');

const dest = path.join(__dirname, '..', '..', 'firmware', 'ikea_clock', 'DisplayData.h');
fs.writeFileSync(dest, L.join('\n'));
console.log(`✅ 已輸出 firmware/ikea_clock/DisplayData.h：${C.STYLE_IDS.length} 種時鐘樣式、${chars.length} 個字母符號、${I.IDS.length} 種穿插動畫`);

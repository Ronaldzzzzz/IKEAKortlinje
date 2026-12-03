#!/usr/bin/env node
// 時鐘畫面 (simulator/clock_face.js)：時鐘樣式、日期 / 星期、資訊輪播
'use strict';
const C = require('../clock_face.js');

let fails = 0, total = 0;
const check = (ok, what) => { total++; if (!ok) { fails++; console.log('✗ ' + what); } };
const frame = () => new Uint8Array(C.W * C.H);
const px = (f, x, y) => f[y * C.W + x];
const lit = (f) => f.reduce((a, b) => a + b, 0);
const draw = (style, t) => { const f = frame(); C.render(f, style, Object.assign({ s: 0, ms: 0, month: 11, day: 17, wday: 2 }, t)); return f; };
const same = (a, b) => a.every((v, i) => v === b[i]);
const colsLit = (f) => { const c = []; for (let x = 0; x < C.W; x++) { let any = 0; for (let y = 0; y < C.H; y++) any |= f[y * C.W + x]; c.push(any); } return c; };

check(C.STYLE_IDS.join() === 'original,hybrid,big,seg7,date', 'style list: 5 decided styles');

// 每個樣式、每個時刻都畫得出東西，且不同時間畫面不同
for (const st of C.STYLE_IDS) {
  let ok = true, prev = null, changed = 0;
  for (let h = 0; h < 24; h += 5) for (let m = 0; m < 60; m += 7) {
    const f = draw(st, { h, m, s: (h + m) % 60 });
    if (!lit(f)) ok = false;
    if (prev && !same(prev, f)) changed++;
    prev = f;
  }
  check(ok && changed > 30, `${st}: draws every time and changes with time`);
}

// 已定案 A/B 的版面不變 (冒號位置)
let f = draw('original', { h: 12, m: 34 });
check(px(f, 20, 1) && px(f, 21, 7) && !px(f, 20, 4), 'original: colon at x=20..21');
f = draw('hybrid', { h: 12, m: 34, s: 56 });
check(px(f, 15, 1) && px(f, 16, 7) && px(f, 34, 4), 'hybrid: colon x=15..16, seconds at x=34');

// C 滿版大字：4 個 9 寬數字 + 冒號剛好排滿 42 格、數字用滿 9 列
f = draw('big', { h: 8, m: 8 });
check(colsLit(f).every((v, x) => v === (x === 9 || x === 19 || x === 22 || x === 32 ? 0 : 1)), 'big: 88:88 fills all columns except 4 gaps');
check([0, 8].every((y) => px(f, 1, y)), 'big: digits use rows 0 and 8');

// D 七段：顯示 HH:MM:SS，8 = 全部 7 段，冒號半秒閃
const eight = C.FONTS.SEG7_5x9[8];
check(eight.join() === [14, 17, 17, 17, 14, 17, 17, 17, 14].join(), 'seg7: 8 lights all 7 segments');
check(C.FONTS.SEG7_5x9[1].every((r) => (r & 0b11110) === 0), 'seg7: 1 uses only the right segments');
check(px(draw('seg7', { h: 1, m: 2, s: 3, ms: 0 }), 13, 2) && !px(draw('seg7', { h: 1, m: 2, s: 3, ms: 600 }), 13, 2), 'seg7: colon blinks each half second');
check(!same(draw('seg7', { h: 1, m: 2, s: 3 }), draw('seg7', { h: 1, m: 2, s: 4 })), 'seg7: shows seconds');

// E 時間＋日期：右側月 / 日，數字不重疊
f = draw('date', { h: 23, m: 59, month: 12, day: 31 });
check(!same(f, draw('date', { h: 23, m: 59, month: 1, day: 31 })) && !same(f, draw('date', { h: 23, m: 59, month: 12, day: 30 })), 'date style: month and day both shown');
check(C.FONTS.TINY_3x4.every((g, i) => C.FONTS.TINY_3x4.every((h, j) => i === j || g.join() !== h.join())), 'date style: 3x4 digits all distinct');

// 錯過提示的像素在每個樣式都落在沒亮的位置 (閃爍看得見)
for (const st of C.STYLE_IDS) {
  let clear = true;
  for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m += 3) {
    const g = draw(st, { h, m, s: m, ms: 700 });
    for (const [x, y] of C.missedPixels(st)) if (px(g, x, y)) clear = false;
  }
  check(clear, `${st}: missed-alarm pixels never overlap the time`);
}

// 日期 / 星期：每一天都放得進 42 格，置中
let fits = true;
for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= 31; d++) if (C.textWidth(`${String(mo).padStart(2, '0')}/${String(d).padStart(2, '0')}`) > 42) fits = false;
check(fits, 'date page: every MM/DD fits');
let enFits = true;
for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= 31; d++) if (C.textWidth(C.dateText({ month: mo, day: d }, 'en')) > 42) enFits = false;
check(enFits, 'date page: every English date (e.g. SEP 30) fits');
check(C.dateText({ month: 11, day: 7 }, 'en') === 'NOV 7' && C.dateText({ month: 11, day: 7 }, 'num') === '11/07', 'date page: formats');
check([...C.MONTHS.join('')].every((ch) => C.textWidth(ch) >= 5), 'date page: font has every month letter');
f = frame(); C.renderDate(f, { month: 9, day: 30 }, 'en');
check(lit(f) > lit((() => { const g = frame(); C.renderDate(g, { month: 9, day: 30 }, 'num'); return g; })()) * 0.5, 'date page: English date drawn');
check(C.WEEKDAYS.every((w) => C.textWidth(w) > 15 && C.textWidth(w) <= 42), 'weekday page: every name fits');
f = frame(); C.renderDate(f, { month: 11, day: 17 });
const cols = colsLit(f), first = cols.indexOf(1), last = cols.lastIndexOf(1);
check(Math.abs(first - (41 - last)) <= 1, `date page: centered (${first}..${last})`);
f = frame(); C.renderWeekday(f, { wday: 1 });
check(lit(f) > 40, 'weekday page: MON drawn');

// 資訊輪播：預設 50/5/5 對齊整分鐘；跳過後該輪不再出現；可關閉
const day0 = 20000 * 86400;
const page = (sec, cfg, dis) => C.infoPage(cfg || C.INFO_DEFAULT, day0 + sec, dis).page;
check(page(0) === 'clock' && page(49) === 'clock' && page(50) === 'date' && page(54) === 'date' && page(55) === 'weekday' && page(59) === 'weekday' && page(60) === 'clock',
  'info: clock :00-:49, date :50-:54, weekday :55-:59');
const cyc = C.infoPage(C.INFO_DEFAULT, day0 + 51).cycle;
check(page(51, null, cyc) === 'clock' && page(56, null, cyc) === 'clock' && page(110, null, cyc) === 'date', 'info: key press skips rest of this cycle only');
check(page(52, Object.assign({}, C.INFO_DEFAULT, { enabled: false })) === 'clock', 'info: disabled -> always clock');
check(page(52, { enabled: true, clockSec: 50, dateSec: 0, weekdaySec: 0 }) === 'clock', 'info: zero info seconds -> always clock');
check(page(57, { enabled: true, clockSec: 50, dateSec: 0, weekdaySec: 10 }) === 'weekday', 'info: weekday only');

// 主畫面對調：作品當主畫面時，時間何時出現
const mainI = { mode: 'work', work: 1, timeShow: 'interval', everyMin: 5, showSec: 10 };
check(C.mainShowsTime({ mode: 'clock' }, day0 + 123, 0) === true, 'main: clock mode always shows the time');
check(C.mainShowsTime(mainI, day0 + 0, 0) && C.mainShowsTime(mainI, day0 + 9, 0) && !C.mainShowsTime(mainI, day0 + 10, 0) && !C.mainShowsTime(mainI, day0 + 299, 0) && C.mainShowsTime(mainI, day0 + 300, 0),
  'main: interval -> time for 10s every 5 min (aligned to the clock)');
const mainK = Object.assign({}, mainI, { timeShow: 'key' });
check(!C.mainShowsTime(mainK, day0 + 0, 0) && C.mainShowsTime(mainK, day0 + 50, day0 + 55) && !C.mainShowsTime(mainK, day0 + 55, day0 + 55), 'main: key -> time only until keyUntil');
check(C.mainShowsTime(mainI, day0 + 100, day0 + 105), 'main: key press also shows the time in interval mode');

// ---------- 數字字型 (字型與版面分開選) ----------
const FONT_IDS = C.DIGIT_FONTS ? C.DIGIT_FONTS.map((d) => d.id) : [];
check(FONT_IDS.join() === 'default,thin,heavy', `digit fonts: author kept default / thin / heavy (2026-11-18) (${FONT_IDS})`);
check(C.FONT_STYLES && C.FONT_STYLES.join() === 'original,hybrid,date', 'digit fonts: apply to original / hybrid / date layouts');
for (const d of (C.DIGIT_FONTS || []).slice(1)) {
  check(d.name && d.glyphs.length === 10, `${d.id}: name and 10 digits`);
  check(d.glyphs.every((g) => g.rows.length === 9 && g.w >= 3 && g.w <= 6 && g.rows.every((r) => r >> g.w === 0)), `${d.id}: 9 rows, width <= 6`);
  check(d.glyphs.every((g, i) => d.glyphs.every((h, j) => i === j || g.rows.join() !== h.rows.join())), `${d.id}: digits all distinct`);
}
const drawF = (style, t, font) => { const f = frame(); C.render(f, style, Object.assign({ s: 7, ms: 0, month: 11, day: 17, wday: 2 }, t), font); return f; };
for (const st of C.STYLE_IDS) check(same(drawF(st, { h: 12, m: 34 }, 'default'), draw(st, { h: 12, m: 34, s: 7 })), `${st}: default font = original look`);
for (const st of ['big', 'seg7']) for (const id of FONT_IDS) check(same(drawF(st, { h: 12, m: 34 }, id), draw(st, { h: 12, m: 34, s: 7 })), `${st}: ${id} font does not change this layout`);
const COLON = { original: 20, hybrid: 15, date: 14 };
for (const st of ['original', 'hybrid', 'date']) for (const id of FONT_IDS.slice(1)) {
  check(!same(drawF(st, { h: 12, m: 34 }, id), drawF(st, { h: 12, m: 34 }, 'default')), `${st}/${id}: looks different from default`);
  let distinct = true, colonClear = true;
  const seen = new Set();
  for (const [h, m] of [[0, 0], [11, 11], [12, 34], [23, 59], [19, 28], [6, 47], [20, 35]]) {
    const f = drawF(st, { h, m }, id), key = Array.from(f).join('');
    if (seen.has(key)) distinct = false;
    seen.add(key);
    for (let y = 0; y < 9; y++) for (const x of [COLON[st], COLON[st] + 1]) if (f[y * 42 + x] !== ([1, 2, 6, 7].includes(y) ? 1 : 0)) colonClear = false;
    for (let y = 0; y < 9; y++) for (const x of [COLON[st] - 1, COLON[st] + 2]) if (f[y * 42 + x]) colonClear = false;   // 數字和冒號之間至少空 1 格
  }
  check(distinct, `${st}/${id}: different times look different`);
  check(colonClear, `${st}/${id}: digits keep clear of the colon`);
}
check(same(drawF('hybrid', { h: 1, m: 2 }, 'nope'), drawF('hybrid', { h: 1, m: 2 }, 'default')), 'unknown font falls back to default');

// ---------- 中文日期與星期 (字形取自 Fusion Pixel 10px) ----------
check(C.DATE_FORMATS.join() === 'num,en,zh,enzh', `date formats (${C.DATE_FORMATS})`);
check(C.WEEKDAY_FORMATS && C.WEEKDAY_FORMATS.join() === 'en,zh,short', 'weekday formats: TUE / 星期二 / 週二');
check(C.INFO_DEFAULT.weekdayFormat === 'en', 'info default weekday format stays English');
const T = (month, day, wday = 2) => ({ h: 0, m: 0, s: 0, ms: 0, month, day, wday });
check(C.dateText(T(11, 17), 'zh') === '11月17日' && C.dateText(T(1, 5), 'zh') === '1月5日', 'date zh: 11月17日 / 1月5日 (no leading zero)');
check(C.dateText(T(11, 17), 'enzh') === 'NOV 17日' && C.dateText(T(9, 3), 'enzh') === 'SEP 3日', 'date enzh: NOV 17日');
check(C.weekdayText && C.weekdayText(T(1, 1, 2), 'zh') === '星期二' && C.weekdayText(T(1, 1, 0), 'short') === '週日' && C.weekdayText(T(1, 1, 6), 'en') === 'SAT', 'weekday text');
let fitsAll = true, distinctDays = new Set(), litOk = true;
for (let mo = 1; mo <= 12; mo++) for (const d of [1, 9, 10, 11, 28, 30, 31]) for (const fmt of ['zh', 'enzh']) {
  if (C.dateWidth(C.dateText(T(mo, d), fmt)) > 42) fitsAll = false;
  const f = frame(); C.renderDate(f, T(mo, d), fmt);
  if (!lit(f)) litOk = false;
  distinctDays.add(fmt + Array.from(f).join(''));
}
check(fitsAll, 'chinese dates always fit in 42 columns');
check(litOk && distinctDays.size === 12 * 7 * 2, `chinese dates all drawn and distinct (${distinctDays.size})`);
{ const f = frame(); C.renderDate(f, T(11, 17), 'zh'); const cols = colsLit(f); const first = cols.indexOf(1), last = cols.lastIndexOf(1);
  check(Math.abs(first - (41 - last)) <= 1, `chinese date centered (${first}..${last})`); }
let wk = new Set(), wkLit = true;
for (const fmt of ['en', 'zh', 'short']) for (let w = 0; w < 7; w++) { const f = frame(); C.renderWeekday(f, T(1, 1, w), fmt); if (!lit(f)) wkLit = false; wk.add(fmt + Array.from(f).join('')); }
check(wkLit && wk.size === 21, `weekdays drawn and distinct in all formats (${wk.size})`);
{ const a = frame(), b = frame(); C.renderWeekday(a, T(1, 1, 2)); C.renderWeekday(b, T(1, 1, 2), 'en'); check(same(a, b), 'weekday default format = en'); }
check(C.FP10 && '月日星期週一二三四五六'.split('').every((ch) => C.FP10[ch] && C.FP10[ch].w === 10 && C.FP10[ch].rows.length === 9), 'CJK glyphs present, 10 wide (incl. spacing), 9 rows');

// ---------- 配網熱點畫面 (規格書第五節第 6-1 點) ----------
check(C.FP10 && C.FP10['.'] && C.FP10['.'].w === 5 && C.FP10['.'].rows.join() === '0,0,0,0,0,0,0,4,0', 'setup: FP10 has "." (from Fusion Pixel 10px)');
const wifiF = (arcs) => { const f = frame(); if (C.renderWifi) C.renderWifi(f, arcs); return f; };
const bbox = (f) => { let x0 = 99, x1 = -1, y0 = 99, y1 = -1; for (let y = 0; y < 9; y++) for (let x = 0; x < 42; x++) if (f[y * 42 + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, x1, y0, y1]; };
check(lit(wifiF(0)) === 1, 'setup: wifi icon with 0 arcs = just the dot');
check([0, 1, 2].every((k) => lit(wifiF(k)) < lit(wifiF(k + 1))), 'setup: each arc adds pixels');
check([0, 1, 2].every((k) => wifiF(k).every((v, i) => !v || wifiF(k + 1)[i])), 'setup: arcs light from the inside out');
{ const [x0, x1, y0, y1] = bbox(wifiF(3)); check(Math.abs(x0 + x1 - 41) <= 1 && x1 - x0 === 10 && y1 - y0 === 7, `setup: full icon 11x8, centered (${x0}..${x1}, ${y0}..${y1})`); }
const setupF = (ms) => { const f = frame(); if (C.renderSetupAp) C.renderSetupAp(f, '1A2B', ms); return f; };
const t9 = (s) => { const f = frame(); C.renderText9 ? C.renderText9(f, s) : 0; return f; };
check(same(setupF(0), wifiF(3)) && same(setupF(1999), wifiF(3)), 'setup hotspot: wifi icon for 2s');
check(same(setupF(2000), t9('1A2B')) && same(setupF(3999), t9('1A2B')) && lit(t9('1A2B')) > 20, 'setup hotspot: then the hotspot name suffix for 2s');
check(same(setupF(4000), wifiF(3)), 'setup hotspot: alternates');
const connF = (ms) => { const f = frame(); if (C.renderConnecting) C.renderConnecting(f, ms); return f; };
check(same(connF(0), wifiF(0)) && same(connF(400), wifiF(1)) && same(connF(1200), wifiF(3)) && same(connF(1600), wifiF(0)), 'setup connecting: arcs light up every 400ms');
const IP = '192.168.1.23', ipW = 12 * 5 - 1;
const ipF = (ms) => { const f = frame(); if (C.renderIp) C.renderIp(f, IP, ms); return f; };
check(C.IP_COL_MS === 50 && C.ipScrollMs && C.ipScrollMs(IP) === 2 * (42 + ipW + 1) * 50, `setup ip: scrolls twice at 50ms per column (${C.ipScrollMs && C.ipScrollMs(IP)})`);
check(lit(ipF(0)) === 0, 'setup ip: starts off-screen right');
{ const f = ipF(42 * 50), g = ipF(41 * 50); let a = false, b = false; for (let y = 0; y < 9; y++) { if (f[y * 42 + 1]) a = true; if (g[y * 42 + 2]) b = true; } check(a && b, 'setup ip: moves one column per 50ms (glyph 1 has a blank left column)'); }
check(lit(ipF((42 + ipW + 1) * 50 - 1)) === 0 && lit(ipF((42 + ipW + 1 + 42) * 50)) > 0, 'setup ip: second pass starts again from the right');
check(C.apHintShows && [39, 40, 44, 45].map((s) => C.apHintShows(20000 * 86400 + 600 + s)).join() === 'false,true,true,false', 'setup lost: hotspot hint at :40~:44 every minute');

// ---------- SNOOZE 切換資訊頁 (規格書第二節「天氣、室內溫濕度與 SNOOZE 切換鍵」) ----------
{
  const st = C.createManual();
  check(C.manualPage(st, 0) === null, 'manual: nothing shown before a key');
  const seq = [];
  for (let k = 0; k < 7; k++) { C.manualKey(st, k * 1000); seq.push(C.manualPage(st, k * 1000)); }
  check(seq.join() === 'date,weekday,weather,rain,indoor,humidity,', `manual: date -> weekday -> weather -> rain -> indoor -> humidity -> clock (got ${seq.join()})`);
  C.manualKey(st, 10000);
  check(C.manualPage(st, 14999) === 'date' && C.manualPage(st, 15000) === null, 'manual: a page stays 5 s, then back to the clock');
  C.manualKey(st, 16000);
  check(C.manualPage(st, 16000) === 'date', 'manual: after timing out, the next press starts again at the date');
}
// 天氣圖示 (WMO 代碼)
{
  const I = C.weatherIcon;
  const ok = [[0, 1, 'sun'], [0, 0, 'moon'], [1, 1, 'partly'], [2, 0, 'partly'], [3, 1, 'cloud'], [45, 1, 'fog'], [48, 1, 'fog'], [51, 1, 'rain'], [61, 1, 'rain'],
    [67, 1, 'rain'], [80, 1, 'rain'], [82, 1, 'rain'], [71, 1, 'snow'], [77, 1, 'snow'], [85, 1, 'snow'], [86, 1, 'snow'], [95, 1, 'thunder'], [99, 1, 'thunder'], [42, 1, 'cloud']]
    .every(([c, d, want]) => I(c, d) === want);
  check(ok, 'weather icon: WMO codes map to sun / moon / partly / cloud / fog / rain / snow / thunder');
  check(C.WEATHER_ICONS.every((k) => C.ICON9[k] && C.ICON9[k].length === 9), 'weather icons: 9 rows each');
}
// 四個資訊頁：每種內容都放得下 (不超出 42 欄)、置中；沒有資料時看得出來
{
  const fits = (fn) => { const f = frame(); fn(f); const c = colsLit(f); return { f, first: c.indexOf(1), last: c.lastIndexOf(1), n: lit(f) }; };
  const good = (r) => r.n && r.first >= 0 && r.last <= 41 && Math.abs(r.first - (41 - r.last)) <= 1;
  const ws = [{ code: 0, isDay: 1, temp: 23, pop: 60 }, { code: 95, isDay: 0, temp: -12, pop: 100 }, { code: 3, isDay: 1, temp: 8, pop: 0 }, null];
  check(ws.every((w) => good(fits((f) => C.renderWeather(f, w)))), 'weather page: icon + temperature, inside the screen, centred (incl. -12°, no data)');
  check(ws.every((w) => good(fits((f) => C.renderRain(f, w)))), 'rain page: umbrella + chance of rain, inside the screen, centred (incl. 100%, no data)');
  const cs = [{ tenthsC: 245, humidity: 58 }, { tenthsC: -55, humidity: 100 }, { tenthsC: 5, humidity: 3 }, null];
  check(cs.every((c) => good(fits((f) => C.renderIndoor(f, c)))), 'indoor page: house + temperature, inside the screen, centred');
  check(cs.every((c) => good(fits((f) => C.renderHumidity(f, c)))), 'humidity page: drop + %, inside the screen, centred');
  const w = { code: 0, isDay: 1, temp: 23, pop: 60 }, a = frame(), b = frame(), n = frame();
  C.renderWeather(a, w); C.renderRain(b, w); C.renderWeather(n, null);
  check(!same(a, b) && !same(a, n), 'weather / rain / no-data pages all differ');
  check(C.roundTenths(245) === 25 && C.roundTenths(244) === 24 && C.roundTenths(-55) === -6 && C.roundTenths(-54) === -5, 'indoor: tenths of °C round half away from zero');
  check(C.weatherFresh(1000, 1000 + 3 * 3600) && !C.weatherFresh(1000, 1001 + 3 * 3600) && !C.weatherFresh(0, 5), 'weather data older than 3 h (or never fetched) counts as no data');
}

// ---------- 全靜音模式 (規格書第二節)：長按 2 秒判斷、切換畫面 ----------
{
  const h = C.createHold();
  C.holdDown(h, 1000);
  check(!C.holdTick(h, 2999) && C.holdUp(h, 2999) === 'short', 'hold: released before 2 s = short press');
  C.holdDown(h, 5000);
  check(!C.holdTick(h, 6999) && C.holdTick(h, 7000) && !C.holdTick(h, 7500), 'hold: fires once when it reaches 2 s');
  check(C.holdUp(h, 8000) === null, 'hold: release after a long press does nothing more');
  C.holdDown(h, 10000);
  check(C.holdUp(h, 12500) === 'long', 'hold: released past 2 s without a tick still counts as long');
  check(C.holdUp(h, 13000) === null, 'hold: release without a press does nothing');
  check(C.HOLD_MS === 2000 && C.SILENT_SHOW_MS === 1500, 'hold 2 s, toggle screen 1.5 s');
  const on = frame(), off = frame();
  C.renderSilent(on, true); C.renderSilent(off, false);
  const c = colsLit(on);
  check(lit(on) && lit(off) && !same(on, off) && c.indexOf(1) >= 0 && c.lastIndexOf(1) <= 41, 'silent screen: muted speaker + OFF / speaker + ON, inside the screen');
}

console.log(`clock face: ${total - fails}/${total} passed`);
process.exit(fails ? 1 : 0);

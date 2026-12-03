// 產生 docs/GALLERY.md 用的預覽 GIF (docs/images/gallery/)。
// 畫面全部來自唯一原始碼：clock_face.js、interlude.js，以及鬧鐘匯出資料 firmware_clips.js (與韌體同一份)。
// 用法：node simulator/tools/export_gallery.js
const fs = require('fs');
const path = require('path');
const SIM = path.join(__dirname, '..');
const OUT = path.join(SIM, '..', 'docs', 'images', 'gallery');
const C = require(path.join(SIM, 'clock_face.js'));
const I = require(path.join(SIM, 'interlude.js'));
const FC = new Function(fs.readFileSync(path.join(SIM, 'firmware_clips.js'), 'utf8') + ';return FIRMWARE_CLIPS')();

const W = 42, H = 9, N = W * H;

// ---------- LED 畫面 → 像素 ----------
const CELL = 10, PAD = 10, R = 3.9;
const PW = W * CELL + PAD * 2, PH = H * CELL + PAD * 2;
const PALETTE = [[0x11, 0x11, 0x11], [0x2a, 0x12, 0x12], [0xff, 0x3b, 0x30], [0, 0, 0]];
const DISK = [];
for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
  const dx = x + 0.5 - CELL / 2, dy = y + 0.5 - CELL / 2;
  if (dx * dx + dy * dy <= R * R) DISK.push([x, y]);
}
function toPixels(f) {
  const p = new Uint8Array(PW * PH);
  for (let i = 0; i < N; i++) {
    const ox = PAD + (i % W) * CELL, oy = PAD + Math.floor(i / W) * CELL, c = f[i] ? 2 : 1;
    for (const [x, y] of DISK) p[(oy + y) * PW + ox + x] = c;
  }
  return p;
}

// ---------- 最小 GIF 編碼器 (4 色、LZW、只更新有變化的區塊) ----------
function lzw(indices, minCode) {
  const out = [];
  let cur = 0, nbits = 0;
  const put = (code, size) => { cur |= code << nbits; nbits += size; while (nbits >= 8) { out.push(cur & 255); cur >>>= 8; nbits -= 8; } };
  const clear = 1 << minCode, eoi = clear + 1;
  let dict = new Map(), next = eoi + 1, size = minCode + 1;
  put(clear, size);
  let w = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = w * 4096 + k;
    if (dict.has(key)) { w = dict.get(key); continue; }
    put(w, size);
    if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
    else { put(clear, size); dict = new Map(); next = eoi + 1; size = minCode + 1; }
    w = k;
  }
  put(w, size); put(eoi, size);
  if (nbits) out.push(cur & 255);
  const blocks = [];
  for (let i = 0; i < out.length; i += 255) { const s = out.slice(i, i + 255); blocks.push(s.length, ...s); }
  blocks.push(0);
  return blocks;
}
function encodeGif(frames) {   // frames: [{f, ms}]
  const b = [];
  const u16 = (v) => b.push(v & 255, v >> 8);
  b.push(...Buffer.from('GIF89a')); u16(PW); u16(PH); b.push(0xf1, 0, 0);
  for (const c of PALETTE) b.push(...c);
  b.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  let prev = null, clock = 0, shown = 0;
  for (const { f, ms } of frames) {
    const px = toPixels(f);
    let x0 = 0, y0 = 0, x1 = PW - 1, y1 = PH - 1;
    if (prev) {
      x0 = PW; y0 = PH; x1 = -1; y1 = -1;
      for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) if (px[y * PW + x] !== prev[y * PW + x]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) { x0 = y0 = 0; x1 = y1 = 0; }
    }
    clock += ms;
    const cs = Math.max(2, Math.round((clock - shown) / 10));
    shown += cs * 10;
    b.push(0x21, 0xf9, 4, 0x04); u16(cs); b.push(0, 0);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    b.push(0x2c); u16(x0); u16(y0); u16(w); u16(h); b.push(0);
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sub[y * w + x] = px[(y0 + y) * PW + x0 + x];
    b.push(2, ...lzw(sub, 2));
    prev = px;
  }
  b.push(0x3b);
  return Buffer.from(b);
}

// 相鄰相同的畫面合併成一格
function compact(frames) {
  const out = [];
  for (const fr of frames) {
    const last = out[out.length - 1];
    if (last && last.f.every((v, i) => v === fr.f[i])) last.ms += fr.ms;
    else out.push({ f: Uint8Array.from(fr.f), ms: fr.ms });
  }
  return out;
}
const written = [];
function save(name, frames) {
  const buf = encodeGif(compact(frames));
  fs.writeFileSync(path.join(OUT, name + '.gif'), buf);
  written.push([name, buf.length]);
}
const blank = (ms) => ({ f: new Uint8Array(N), ms });

// ---------- 時鐘 ----------
const BASE = 12 * 3600 + 34 * 60 + 56;   // 12:34:56，跑過換分鐘
const T = (ms) => { const s = BASE + Math.floor(ms / 1000); return { h: Math.floor(s / 3600) % 24, m: Math.floor(s / 60) % 60, s: s % 60, ms: ms % 1000, month: 11, day: 17, wday: 2 }; };
function clockRun(style, font, from, to, extra) {
  const fr = [];
  for (let ms = from; ms < to; ms += 250) {
    const f = new Uint8Array(N); C.render(f, style, T(ms), font);
    if (extra) extra(f, ms);
    fr.push({ f, ms: 250 });
  }
  return fr;
}
const one = (fn, ms) => { const f = new Uint8Array(N); fn(f); return { f, ms }; };

function clocks() {
  for (const st of C.STYLE_IDS) save('clock-' + st, clockRun(st, 'default', 0, 8000));
  const fonts = [];
  C.DIGIT_FONTS.forEach((d, k) => fonts.push(...clockRun('original', d.id, k * 2000, k * 2000 + 2000)));
  save('clock-fonts', fonts);
  const t = T(0);
  save('clock-info', [...clockRun('original', 'default', 0, 4000), one((f) => C.renderDate(f, t, 'num'), 2000), one((f) => C.renderWeekday(f, t, 'en'), 2000)]);
  save('clock-date-formats', [...C.DATE_FORMATS.map((k) => one((f) => C.renderDate(f, t, k), 1500)), ...C.WEEKDAY_FORMATS.map((k) => one((f) => C.renderWeekday(f, t, k), 1500))]);
  save('clock-missed', clockRun('original', 'default', 0, 4000, (f, ms) => {
    if (Math.floor(ms / 500) % 2 === 0) for (const [x, y] of C.missedPixels('original')) f[y * W + x] = 1;
  }));
}

// ---------- SNOOZE 資訊頁、天氣圖示、全靜音 (示範資料) ----------
function infoPages() {
  const t = T(0), w = { code: 1, isDay: 1, temp: 23, pop: 60 }, c = { tenthsC: 245, humidity: 58 };
  save('snooze-pages', [
    ...clockRun('original', 'default', 0, 1500),
    one((f) => C.renderDate(f, t, 'num'), 1500), one((f) => C.renderWeekday(f, t, 'en'), 1500),
    one((f) => C.renderWeather(f, w), 1500), one((f) => C.renderRain(f, w), 1500),
    one((f) => C.renderIndoor(f, c), 1500), one((f) => C.renderHumidity(f, c), 1500),
  ]);
  const cases = [[0, 1, 26], [0, 0, 18], [2, 1, 22], [3, 1, 19], [45, 1, 15], [61, 1, 17], [71, 1, -3], [95, 1, 24]];
  save('weather-icons', cases.map(([code, isDay, temp]) => one((f) => C.renderWeather(f, { code, isDay, temp, pop: 0 }), 1200)));
  save('silent-mode', [one((f) => C.renderSilent(f, true), 1500), ...clockRun('original', 'default', 0, 1500), one((f) => C.renderSilent(f, false), 1500), ...clockRun('original', 'default', 1500, 3000)]);
}

// ---------- 連網與配對 ----------
function network() {
  const fr = [];
  for (let ms = 0; ms < 8000; ms += 100) fr.push(one((f) => C.renderSetupAp(f, '3F7A', ms), 100));
  for (let ms = 0; ms < 3200; ms += 100) fr.push(one((f) => C.renderConnecting(f, ms), 100));
  const ip = '192.168.1.23';
  for (let ms = 0; ms < C.ipScrollMs(ip); ms += C.IP_COL_MS) fr.push(one((f) => C.renderIp(f, ip, ms), C.IP_COL_MS));
  save('net-setup', fr);
  const code = '482915';
  save('pair-code', [one((f) => { [...code].forEach((d, i) => {
    const rows = C.FONTS.KORTLINJE_BOLD_6x9[+d];
    rows.forEach((r, y) => { for (let x = 0; x < 6; x++) if (r & (1 << (5 - x))) f[y * W + i * 7 + x] = 1; });
  }); }, 3000)]);
}

// ---------- 鬧鐘 (韌體同一份資料：第一段劇本 → 按鍵後的反轉彩蛋) ----------
function frameFromHex(hex) {
  const f = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = (parseInt(hex.substr((y * 6 + (x >> 3)) * 2, 2), 16) & (0x80 >> (x & 7))) ? 1 : 0;
  return f;
}
const seqFrames = (seq) => seq.map(([fi, ms]) => ({ f: frameFromHex(FC.frames[fi]), ms }));
function alarms() {
  for (const th of FC.themes) {
    const clip = th.clips[0];
    save('alarm-' + th.key, [...seqFrames(clip.seq), ...seqFrames(th.dismiss[clip.dismiss].seq), blank(800)]);
  }
  const fr = [];
  for (let k = 0; k < 8; k++) fr.push({ f: new Uint8Array(N).fill(k % 2 ? 0 : 1), ms: 500 });
  save('alarm-simple', fr);
}

// ---------- 穿插動畫 ----------
// 怪獸串場用模擬器的怪獸造型 (與 export_monster.js 相同的讀法)：角角獸完全體
function monsterForm() {
  const html = fs.readFileSync(path.join(SIM, 'index.html'), 'utf8');
  const SCRIPT = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const el = () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {}, dataset: {}, textContent: '', value: '', addEventListener() {}, appendChild() {}, append() {}, querySelectorAll: () => [],
    getContext: () => new Proxy({}, { get: () => () => {} }) });
  const g = { document: { getElementById: el, createElement: el, addEventListener() {}, querySelectorAll: () => [] }, window: { addEventListener() {} },
    performance: { now: () => 0 }, requestAnimationFrame: () => {}, setTimeout: () => 0, clearTimeout() {}, console,
    ClockFace: C, Interlude: I, AlarmCore: require(path.join(SIM, 'alarm_core.js')), DeviceApi: require(path.join(SIM, 'device_api.js')) };
  const names = Object.keys(g);
  const S = new Function(...names, `${SCRIPT}\n;return { MON_FORMS, monFormKey };`)(...names.map((n) => g[n]));
  return { frames: S.MON_FORMS[S.monFormKey(0, 4)].frames };
}
const INTERLUDES = I.IDS;
function interludes() {
  const env = { monster: monsterForm() };
  for (const id of INTERLUDES) {
    const p = I.createPlayer(id, 1234, env);
    const fr = [];
    for (let ms = 0; !p.done && ms < 60000; ms += 100) {
      const t = T(ms), clock = new Uint8Array(N);
      C.render(clock, 'original', t);
      const input = { clock, minute: t.h * 60 + t.m };
      p.advance(100, input);
      const f = new Uint8Array(N); p.render(f, input);
      fr.push({ f, ms: 100 });
    }
    save('interlude-' + id, fr);
  }
}

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.gif')) fs.unlinkSync(path.join(OUT, f));
clocks(); infoPages(); network(); alarms(); interludes();
let total = 0;
for (const [n, s] of written) { total += s; console.log(`${n}.gif  ${(s / 1024).toFixed(1)} KB`); }
console.log(`${written.length} 個檔案，共 ${(total / 1024 / 1024).toFixed(2)} MB → ${path.relative(process.cwd(), OUT)}`);

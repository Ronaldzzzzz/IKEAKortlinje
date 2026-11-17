/* =====================================================================
 * 穿插動畫：在時鐘畫面上每隔一段時間插播的短動畫與自動遊戲 (規格書「二、穿插動畫 / 自動遊戲」)
 *
 * 唯一原始碼：日後韌體逐行移植此檔，並以相同的亂數產生器與種子在 tests/host 逐像素比對。
 * 因此只用整數運算 (正弦改查表)，不讀系統時間、不碰 DOM。
 *
 * 動畫介面：ANIMS[id].make(rng, env) -> { stepMs, durationMs, done, step(input), render(out, input) }
 *   input = { clock: Uint8Array(42*9) 目前的時鐘畫面, minute: 當地 h*60+m }
 *   render 寫入全黑的 out；「並存」動畫自己把 clock 畫進去。
 *   env.monster：目前怪獸的造型 { frames: [['#..', ...], ...] }（'#' 亮，其他暗），沒有則為 null。
 *
 * 下雨、落葉、生命遊戲、頻譜、波形、同心圓、閃粉、雜訊、煙火參考 VIPnytt/Kortlinje 的同名模式
 * (https://github.com/VIPnytt/Kortlinje  MIT License, Copyright (c) 2026 Jan-Petter Gundersen)，
 * 依本專案的介面與 42×9 畫面改寫。
 * ===================================================================== */
(function (root) {
  const W = 42, H = 9, N = W * H;
  const at = (x, y) => y * W + x;
  const inside = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
  const set = (f, x, y, v = 1) => { if (inside(x, y)) f[at(x, y)] = v; };
  const get = (f, x, y) => (inside(x, y) ? f[at(x, y)] : 0);

  // ---------- 亂數：xorshift32 (韌體照抄) ----------
  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
    const rand = (n) => (n > 0 ? next() % n : 0);                 // 0..n-1
    const range = (lo, hi) => lo + rand(hi - lo);                   // lo..hi-1
    return { next, rand, range, chance: (n) => rand(n) === 0 };
  }

  // ---------- 正弦表：SIN[i] = round(sin(2πi/256) * 127)，相位 0..255 ----------
  const SIN = Array.from({ length: 256 }, (_, i) => Math.round(Math.sin((2 * Math.PI * i) / 256) * 127));
  const sin8 = (p) => SIN[p & 255];

  const isqrt = (v) => { let r = Math.floor(Math.sqrt(v)); while (r * r > v) r--; while ((r + 1) * (r + 1) <= v) r++; return r; };
  const copy = (out, src) => { for (let i = 0; i < N; i++) out[i] = src[i]; };
  // 「並存」：時間照常顯示，動畫只畫在沒亮的像素上
  const overlay = (out, clock, layer) => { for (let i = 0; i < N; i++) out[i] = clock[i] | layer[i]; };

  const ANIMS = {};
  const def = (id, meta, make) => { ANIMS[id] = Object.assign({ id, make }, meta); };

  // ===== VIPnytt 來源 =====

  def('rain', { name: '下雨', source: 'VIPnytt', mode: 'overlay' }, (rng) => {
    const drops = Array.from({ length: 10 }, () => ({ x: rng.rand(W), y: H + 9, len: 2, delay: 1, ticks: 0 }));
    return {
      stepMs: 16, durationMs: 15000,
      step() {
        for (const d of drops) {
          if (++d.ticks < d.delay) continue;
          d.ticks = 0;
          if (d.y - d.len >= H - 1) {
            const nx = rng.rand(W);
            if (!drops.some((o) => o.x === nx)) d.x = nx;
            d.y = 0; d.len = rng.range(2, 5); d.delay = rng.range(3, 12);
          } else d.y++;
        }
      },
      render(out, { clock }) {
        const layer = new Uint8Array(N);
        for (const d of drops) for (let k = 0; k < d.len; k++) set(layer, d.x, d.y - k);
        overlay(out, clock, layer);
      },
    };
  });

  def('leaf', { name: '落葉', source: 'VIPnytt', mode: 'overlay' }, (rng) => {
    const leaves = Array.from({ length: 14 }, () => ({ x: rng.rand(W), y: -rng.rand(H) }));
    let clockNow = new Uint8Array(N);
    const blocked = (x, y, self) => y >= H || get(clockNow, x, y) || leaves.some((o) => o !== self && o.x === x && o.y === y);
    return {
      stepMs: 64, durationMs: 15000,
      step({ clock }) {
        clockNow = clock;
        for (const l of leaves) {
          if (!rng.chance(3)) continue;
          if (l.y >= H - 1 || (l.y >= 0 && blocked(l.x, l.y + 1, l) && blocked(l.x - 1, l.y + 1, l) && blocked(l.x + 1, l.y + 1, l))) {
            if (rng.chance(6)) { l.x = rng.rand(W); l.y = 0; }     // 停住一陣子後重新從上方飄下
            continue;
          }
          let nx = l.x, ny = l.y;
          const dir = rng.rand(4);
          if (dir === 0 && l.x > 0) nx--;
          else if (dir === 1 && l.x < W - 1) nx++;
          else ny++;
          if (!blocked(nx, ny, l)) { l.x = nx; l.y = ny; }
        }
      },
      render(out, { clock }) {
        const layer = new Uint8Array(N);
        for (const l of leaves) set(layer, l.x, l.y);
        overlay(out, clock, layer);
      },
    };
  });

  def('life', { name: '生命遊戲', source: 'VIPnytt', mode: 'full' }, (rng) => {
    let grid = null, births = 0;
    return {
      stepMs: 200, durationMs: 15000,
      step({ clock }) {
        if (!grid) { grid = Uint8Array.from(clock); births = 255; return; }   // 從時間數字開始演化
        for (let i = births; i < Math.floor(N / 16); i++) grid[at(rng.range(1, W - 1), rng.range(1, H - 1))] = 1;   // 停滯時補播種
        const next = new Uint8Array(N);
        births = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && get(grid, x + dx, y + dy)) n++;
          const live = grid[at(x, y)];
          next[at(x, y)] = n === 3 || (live && n === 2) ? 1 : 0;
          if (!live && next[at(x, y)] && births < 255) births++;
        }
        grid = next;
      },
      render(out, { clock }) { copy(out, grid || clock); },
    };
  });

  def('equalizer', { name: '頻譜', source: 'VIPnytt', mode: 'full' }, (rng) => {
    const bars = Array.from({ length: 10 }, () => ({ h: 0, target: rng.rand(H + 1) }));
    return {
      stepMs: 16, durationMs: 12000,
      step() {
        for (const b of bars) {
          if (b.h === b.target) b.target = rng.rand(H + 1);
          else if (rng.chance(4)) b.h += b.h < b.target ? 1 : -1;
        }
      },
      render(out) {
        bars.forEach((b, i) => { for (let y = H - b.h; y < H; y++) for (let x = i * 4 + 1; x < i * 4 + 4; x++) set(out, x, y); });
      },
    };
  });

  def('waveform', { name: '波形', source: 'VIPnytt', mode: 'full' }, (rng) => {
    const cols = new Array(W).fill(4);
    let wave = rng.rand(256), amp = rng.rand(256), freq = rng.rand(256);
    const column = () => {
      const a = 288 + (sin8(amp) * 112 >> 7);                        // 振幅 (1/100 格)：約 1.8 ~ 4.0
      const f = 17 + (sin8(freq) * 6 >> 7);                          // 每欄相位步進
      const y = 4 + Math.floor((a * sin8(wave) + 6350) / 12700);       // 四捨五入 (整數運算，韌體一致)
      wave = (wave + f) & 255; amp = (amp + 2) & 255; freq = (freq + 1) & 255;
      return Math.max(0, Math.min(H - 1, y));
    };
    for (let x = 0; x < W; x++) cols[x] = column();
    return {
      stepMs: 64, durationMs: 12000,
      step() { cols.shift(); cols.push(column()); },
      render(out) {
        for (let x = 0; x < W; x++) {
          const y0 = cols[x], y1 = x ? cols[x - 1] : y0;            // 與前一欄連起來，陡處不斷線
          for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) if (y === y0 || Math.abs(y - y0) < Math.abs(y - y1)) set(out, x, y);
        }
      },
    };
  });

  def('circle', { name: '同心圓', source: 'VIPnytt', mode: 'full' }, () => {
    let phase = 0;
    return {
      stepMs: 90, durationMs: 12000,
      step() { phase = (phase + 1) % 6; },
      render(out) {
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const dx = 2 * x - (W - 1), dy = 2 * y - (H - 1);          // 以半格為單位，中心在畫面正中
          const r = isqrt(dx * dx + dy * dy) >> 1;
          if ((r - phase + 600) % 6 < 3) set(out, x, y);
        }
      },
    };
  });

  def('lines', { name: '條紋', source: 'VIPnytt', mode: 'full' }, () => {
    let phase = 0;
    return {
      stepMs: 100, durationMs: 12000,
      step() { phase = (phase + 1) % 6; },
      render(out) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x + y + phase) % 6 < 3) set(out, x, y); },
    };
  });

  def('glitter', { name: '閃粉', source: 'VIPnytt', mode: 'overlay' }, (rng) => {
    const sparks = [];                                                   // 每顆亮 2~6 步後熄滅，同時約 20 顆
    return {
      stepMs: 30, durationMs: 12000,
      step() {
        for (let i = sparks.length - 1; i >= 0; i--) if (--sparks[i].life <= 0) sparks.splice(i, 1);
        while (sparks.length < 20) sparks.push({ i: rng.rand(N), life: rng.range(2, 7) });
      },
      render(out, { clock }) {
        const layer = new Uint8Array(N);
        for (const sp of sparks) layer[sp.i] = 1;
        overlay(out, clock, layer);
      },
    };
  });

  def('noise', { name: '雜訊', source: 'VIPnytt', mode: 'full' }, (rng) => {
    const dots = Array.from({ length: Math.floor(N / 9) }, () => rng.rand(N));
    let it = 0;
    return {
      stepMs: 20, durationMs: 10000,
      step() { for (let k = 0; k < 4; k++) { dots[it] = rng.rand(N); it = (it + 1) % dots.length; } },
      render(out) { for (const i of dots) out[i] = 1; },
    };
  });

  def('firework', { name: '煙火', source: 'VIPnytt', mode: 'full' }, (rng) => {
    const shells = [];
    let wait = 0;
    // 圓環上的點：以半格計算距離，橫向拉寬 2 倍 (畫面 42×9 很扁)
    const ring = (s, r, cb) => { for (let dy = -r; dy <= r; dy++) for (let dx = -2 * r; dx <= 2 * r; dx++) if ((isqrt(dx * dx + 4 * dy * dy) + 1) >> 1 === r) cb(dx, dy); };
    return {
      stepMs: 20, durationMs: 15000,
      step() {
        if (--wait <= 0 && shells.length < 2) {
          shells.push({ x: rng.range(6, W - 6), y: H, top: rng.range(2, 5), r: 0, maxR: rng.range(2, 5), t: 0, stage: 0, seed: rng.rand(256) });
          wait = rng.range(30, 90);
        }
        for (const s of shells) {
          s.t++;
          if (s.stage === 0) { if (s.t % 3 === 0 && --s.y <= s.top) { s.stage = 1; s.t = 0; } }          // 升空
          else if (s.stage === 1) { if (s.t % 4 === 0 && ++s.r >= s.maxR) { s.stage = 2; s.t = 0; } }    // 爆開擴散
          else if (s.t >= 40) s.stage = 3;                                                              // 火花下墜、逐漸熄滅
        }
        for (let i = shells.length - 1; i >= 0; i--) if (shells[i].stage === 3) shells.splice(i, 1);
      },
      render(out) {
        for (const s of shells) {
          if (s.stage === 0) { set(out, s.x, s.y); if (s.t & 2) set(out, s.x, s.y + 1); continue; }
          if (s.stage === 1) { ring(s, s.r, (dx, dy) => set(out, s.x + dx, s.y + dy)); continue; }
          const fall = s.t >> 3, keep = 40 - s.t;                       // 剩下的火花比例隨時間降低
          ring(s, s.maxR, (dx, dy) => { if (((dx * 37 + dy * 11 + s.seed) & 63) < keep + 24) set(out, s.x + dx, s.y + dy + fall); });
        }
      },
    };
  });

  // ===== 作者提案 =====

  // 心電圖：一拍的波形 (相對基線的高度，負 = 往上)，後面接長短不一的平線
  const ECG_BEAT = [0, -1, -1, 0, 0, 0, 1, -6, 3, 0, 0, 0, 0, -1, -2, -2, -1, 0];
  def('ecg', { name: '心電圖', source: '作者', mode: 'full' }, (rng) => {
    const BASE = 5, cols = new Array(W).fill(BASE);
    let pos = 0, rest = rng.range(8, 16);
    return {
      stepMs: 30, durationMs: 12000,
      step() {
        let y = BASE;
        if (pos < ECG_BEAT.length) y = BASE + ECG_BEAT[pos];
        if (++pos >= ECG_BEAT.length + rest) { pos = 0; rest = rng.range(8, 16); }
        cols.shift(); cols.push(y);
      },
      render(out) {
        for (let x = 0; x < W; x++) {
          const y0 = cols[x], y1 = x ? cols[x - 1] : y0;
          for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) set(out, x, y);
        }
      },
    };
  });

  // 水面波紋：整數波動方程 (波速² = 1/4，穩定)，水滴落下成一圈圈波峰向外擴散、互相干涉
  def('ripple', { name: '水面波紋', source: '作者', mode: 'full' }, (rng) => {
    let cur = new Int32Array(N), prev = new Int32Array(N), wait = 0;
    return {
      stepMs: 40, durationMs: 15000,
      step() {
        if (--wait <= 0) {                                                 // 水滴：中心加上下左右的小凸起
          const x = rng.range(3, W - 3), y = rng.range(2, H - 2);
          cur[at(x, y)] += 1600;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) cur[at(x + dx, y + dy)] += 800;
          wait = rng.range(12, 30);
        }
        const next = new Int32Array(N);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const c = cur[at(x, y)];
          const lap = get32(cur, x - 1, y) + get32(cur, x + 1, y) + get32(cur, x, y - 1) + get32(cur, x, y + 1) - 4 * c;
          let v = 2 * c - prev[at(x, y)] + (lap >> 2);
          v -= v >> 5;                                                     // 阻尼
          next[at(x, y)] = v;
        }
        prev = cur; cur = next;
      },
      render(out) { for (let i = 0; i < N; i++) if (cur[i] > 90) out[i] = 1; },   // 只畫波峰
    };
  });
  const get32 = (a, x, y) => (inside(x, y) ? a[at(x, y)] : 0);

  // 時光飛逝：橫向的雨，光線由右往左飛過，越近 (越長) 越快，整段逐漸加速
  def('timeflow', { name: '時光飛逝', source: '作者', mode: 'full' }, (rng) => {
    const spawn = (s, anywhere) => {
      s.speed = rng.range(8, 40);                                       // 每步移動 speed/16 格
      s.len = 1 + (s.speed >> 3);
      s.y = rng.rand(H);
      s.x = (anywhere ? rng.rand(W) : W + rng.rand(20)) * 16;
    };
    const streaks = Array.from({ length: 14 }, () => { const s = {}; spawn(s, true); return s; });
    let t = 0;
    return {
      stepMs: 20, durationMs: 12000,
      step() {
        t++;
        const boost = 16 + Math.min(32, t >> 4);                        // 1x → 3x
        for (const s of streaks) { s.x -= (s.speed * boost) >> 4; if ((s.x >> 4) + s.len * (boost >> 4) < 0) spawn(s, false); }
      },
      render(out) {
        const stretch = 1 + Math.min(2, t >> 8);
        for (const s of streaks) for (let k = 0; k < s.len * stretch; k++) set(out, (s.x >> 4) + k, s.y);
      },
    };
  });

  // 左右堆疊：2×9 方塊由右往左推進，逐塊疊到填滿畫面
  def('stack', { name: '左右堆疊', source: '作者', mode: 'full' }, () => {
    const BW = 2, MAX = W / BW;
    let count = 0, x = W, hold = 0;
    const self = {
      stepMs: 15, durationMs: 20000, done: false,
      step() {
        if (count >= MAX) { if (++hold > 60) self.done = true; return; }   // 填滿後停 0.9 秒
        if (--x <= count * BW) { x = count * BW; count++; if (count < MAX) x = W; }
      },
      render(out) {
        for (let i = 0; i < count; i++) for (let y = 0; y < H; y++) { set(out, i * BW, y); set(out, i * BW + 1, y); }
        if (count < MAX) for (let y = 0; y < H; y++) { set(out, x, y); set(out, x + 1, y); }
      },
    };
    return self;
  });

  // ===== Claude 提案 =====

  // 積雪：雪花落下，堆在數字頂端與底部
  def('snow', { name: '積雪', source: 'Claude 提案', mode: 'overlay' }, (rng) => {
    const piled = new Uint8Array(N), flakes = [];
    let wait = 0, clockNow = new Uint8Array(N);
    const solid = (x, y) => y >= H || get(clockNow, x, y) || get(piled, x, y);
    return {
      stepMs: 110, durationMs: 18000,
      step({ clock }) {
        clockNow = clock;
        if (--wait <= 0) { flakes.push({ x: rng.rand(W), y: 0 }); wait = rng.range(1, 4); }
        for (let i = flakes.length - 1; i >= 0; i--) {
          const f = flakes[i];
          if (solid(f.x, f.y)) { flakes.splice(i, 1); continue; }    // 剛生成就落在亮點上：直接消失
          if (solid(f.x, f.y + 1)) { piled[at(f.x, f.y)] = 1; flakes.splice(i, 1); continue; }
          const drift = rng.rand(5);
          const nx = drift === 0 ? f.x - 1 : drift === 1 ? f.x + 1 : f.x;
          if (nx >= 0 && nx < W && !solid(nx, f.y + 1)) f.x = nx;
          f.y++;
        }
      },
      render(out, { clock }) {
        const layer = Uint8Array.from(piled);
        for (const f of flakes) set(layer, f.x, f.y);
        overlay(out, clock, layer);
      },
    };
  });

  // 數字崩解：等到下一次換分鐘，舊數字碎成沙落下，新數字再由上方落回原位
  def('crumble', { name: '數字崩解', source: 'Claude 提案', mode: 'overlay' }, (rng) => {
    let stage = 0, startMinute = null, last = null, grains = [], t = 0;
    const self = {
      stepMs: 30, durationMs: 70000, done: false,
      step({ clock, minute }) {
        if (stage === 0) {
          if (startMinute === null) startMinute = minute;
          if (minute === startMinute) { last = Uint8Array.from(clock); return; }
          grains = [];                                                     // 舊數字的每個亮點變成沙粒
          for (let i = 0; i < N; i++) if (last[i]) grains.push({ x: i % W, y: Math.floor(i / W), delay: rng.rand(20) });
          stage = 1; t = 0;
          return;
        }
        t++;
        if (stage === 1) {
          let alive = 0;
          for (const g of grains) {
            if (g.delay > 0) { g.delay--; alive++; continue; }
            if (g.y < H) { g.y++; if (rng.chance(4)) g.x += rng.chance(2) ? 1 : -1; alive++; }
          }
          if (!alive) {
            grains = [];                                                   // 新數字：每個亮點從上方掉回原位
            for (let i = 0; i < N; i++) if (clock[i]) { const y = Math.floor(i / W); grains.push({ x: i % W, y: y - H - rng.rand(10), ty: y }); }
            stage = 2;
          }
        } else if (stage === 2) {
          let moving = 0;
          for (const g of grains) if (g.y < g.ty) { g.y++; moving++; }
          if (!moving) self.done = true;
        }
      },
      render(out, { clock }) {
        if (stage === 0) { copy(out, clock); return; }
        for (const g of grains) set(out, g.x, g.y);
      },
    };
    return self;
  });

  // 怪獸串場：目前養的怪獸從畫面一側走到另一側 (擋住後方的時間)
  def('monster', { name: '怪獸串場', source: 'Claude 提案', mode: 'overlay', needsMonster: true }, (rng, env) => {
    const frames = env.monster.frames, w = frames[0][0].length, h = frames[0].length;
    const dir = rng.chance(2) ? 1 : -1;
    let x = dir > 0 ? -w : W, t = 0;
    const self = {
      stepMs: 150, durationMs: 20000, done: false,
      step() { x += dir; t++; if ((dir > 0 && x >= W) || (dir < 0 && x <= -w)) self.done = true; },
      render(out, { clock }) {
        copy(out, clock);
        const rows = frames[t % frames.length], y0 = H - h - (frames.length === 1 && t % 2 ? 1 : 0);
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
          const cx = dir > 0 ? x + (w - 1 - c) : x + c;                     // 面向前進方向
          if (inside(cx, y0 + r)) out[at(cx, y0 + r)] = rows[r][c] === '#' ? 1 : 0;
        }
        for (let r = 0; r < h; r++) for (const cx of [x - 1, x + w]) set(out, cx, y0 + r, 0);   // 左右各留 1 格黑邊
      },
    };
    return self;
  });

  // 流星：偶爾一道斜向流星劃過 (頭亮、拖 3 格尾巴)
  def('meteor', { name: '流星', source: 'Claude 提案', mode: 'overlay' }, (rng) => {
    const meteors = [];
    let wait = 5;
    return {
      stepMs: 30, durationMs: 12000,
      step() {
        if (--wait <= 0) { meteors.push({ x: rng.range(10, W + 8), y: -1, t: 0 }); wait = rng.range(20, 80); }
        for (const m of meteors) { m.x--; m.t++; if (m.t % 2 === 0) m.y++; }
        for (let i = meteors.length - 1; i >= 0; i--) if (meteors[i].x < -6 || meteors[i].y > H + 2) meteors.splice(i, 1);
      },
      render(out, { clock }) {
        const layer = new Uint8Array(N);
        for (const m of meteors) for (let k = 0; k < 4; k++) set(layer, m.x + k, m.y - ((m.t % 2 + k) >> 1));
        overlay(out, clock, layer);
      },
    };
  });

  // 極光：兩組正弦疊加的光帶緩慢流動、粗細變化
  def('aurora', { name: '極光', source: 'Claude 提案', mode: 'full' }, (rng) => {
    let t = rng.rand(256);
    return {
      stepMs: 60, durationMs: 15000,
      step() { t++; },
      render(out) {
        for (let x = 0; x < W; x++) {
          const mid = 4 * 128 + sin8(x * 5 + t * 2) * 2 + sin8(x * 11 - t * 3);           // 中心 (1/128 格)
          const half = 64 + ((sin8(x * 7 + t) + 127) >> 1);                               // 半寬 0.5 ~ 1.5 格
          for (let y = 0; y < H; y++) {
            const d = Math.abs(y * 128 + 64 - mid);
            if (d < half || (d < half + 64 && ((x + y + t) & 1))) set(out, x, y);     // 邊緣半透明
          }
        }
      },
    };
  });

  // 螢火蟲：幾個亮點緩慢飄移、一亮一暗 (LED 只有亮 / 暗，以亮滅節奏表現)
  def('firefly', { name: '螢火蟲', source: 'Claude 提案', mode: 'overlay' }, (rng) => {
    const flies = Array.from({ length: 6 }, () => ({ x: rng.rand(W) * 16, y: rng.rand(H) * 16, vx: 0, vy: 0, on: rng.range(10, 30), off: 0 }));
    return {
      stepMs: 40, durationMs: 15000,
      step() {
        for (const f of flies) {
          if (rng.chance(10)) { f.vx = rng.range(-3, 4); f.vy = rng.range(-2, 3); }
          f.x = Math.max(0, Math.min((W - 1) * 16, f.x + f.vx));
          f.y = Math.max(0, Math.min((H - 1) * 16, f.y + f.vy));
          if (f.on > 0) { if (--f.on === 0) f.off = rng.range(8, 40); }
          else if (--f.off <= 0) f.on = rng.range(10, 25);
        }
      },
      render(out, { clock }) {
        const layer = new Uint8Array(N);
        for (const f of flies) if (f.on > 0) set(layer, f.x >> 4, f.y >> 4);
        overlay(out, clock, layer);
      },
    };
  });

  // ===== 自動遊戲：有盡頭的無限 =====

  // 貪食蛇：BFS 找果實，走之前確認還追得到尾巴；死掉、太久吃不到 (疑似繞圈)、長到上限 → 重新開局
  const SNAKE_MAX_LEN = 40, SNAKE_HUNGRY_STEPS = 400;
  def('snake', { name: '自動貪食蛇', source: '本專案', mode: 'full', game: true }, (rng) => {
    let snake, food, hungry, dying, restarts = 0, eaten = 0, t = 0;
    const occupied = (x, y, upto) => { for (let i = 0; i < upto; i++) if (snake[i][0] === x && snake[i][1] === y) return true; return false; };
    const placeFood = () => { do food = [rng.rand(W), rng.rand(H)]; while (occupied(food[0], food[1], snake.length)); };
    const reset = () => {
      const y = rng.range(2, H - 2);
      snake = [[20, y], [19, y], [18, y], [17, y]];
      hungry = 0; dying = 0; placeFood();
    };
    const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    // 從 (sx,sy) 出發可到達的格數 (body 的前 upto 節視為障礙)
    const flood = (sx, sy, body) => {
      const seen = new Uint8Array(N); let n = 0; const q = [[sx, sy]]; seen[at(sx, sy)] = 1;
      for (const b of body) seen[at(b[0], b[1])] = 1;
      while (q.length) {
        const [x, y] = q.shift(); n++;
        for (const [dx, dy] of DIRS) { const nx = x + dx, ny = y + dy; if (inside(nx, ny) && !seen[at(nx, ny)]) { seen[at(nx, ny)] = 1; q.push([nx, ny]); } }
      }
      return n;
    };
    const firstStepTo = (tx, ty) => {
      const prevDir = new Int8Array(N).fill(-1), seen = new Uint8Array(N);
      for (let i = 0; i < snake.length - 1; i++) seen[at(snake[i][0], snake[i][1])] = 1;   // 尾巴下一步會讓開
      const [hx, hy] = snake[0]; const q = [[hx, hy]]; seen[at(hx, hy)] = 1;
      while (q.length) {
        const [x, y] = q.shift();
        if (x === tx && y === ty) { let cx = x, cy = y, d = -1; while (cx !== hx || cy !== hy) { d = prevDir[at(cx, cy)]; cx -= DIRS[d][0]; cy -= DIRS[d][1]; } return d; }
        for (let d = 0; d < 4; d++) {
          const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
          if (inside(nx, ny) && !seen[at(nx, ny)]) { seen[at(nx, ny)] = 1; prevDir[at(nx, ny)] = d; q.push([nx, ny]); }
        }
      }
      return -1;
    };
    const legal = (d) => { const nx = snake[0][0] + DIRS[d][0], ny = snake[0][1] + DIRS[d][1]; return inside(nx, ny) && !occupied(nx, ny, snake.length - 1); };
    const roomAfter = (d) => { const nx = snake[0][0] + DIRS[d][0], ny = snake[0][1] + DIRS[d][1]; return flood(nx, ny, snake.slice(0, -1)); };
    reset();
    return {
      stepMs: 90, durationMs: 25000,
      get restarts() { return restarts; }, get eaten() { return eaten; }, get length() { return snake.length; },
      step() {
        t++;
        if (dying) { if (--dying === 0) { restarts++; reset(); } return; }
        let d = firstStepTo(food[0], food[1]);
        if (d >= 0 && roomAfter(d) < snake.length) d = -1;               // 吃得到但會把自己困住：改走空間最大的方向
        if (d < 0) { let best = -1; for (let k = 0; k < 4; k++) if (legal(k)) { const r = roomAfter(k); if (r > best) { best = r; d = k; } } }
        if (d < 0 || !legal(d)) { dying = 12; return; }                   // 無路可走：閃爍後重新開局
        const head = [snake[0][0] + DIRS[d][0], snake[0][1] + DIRS[d][1]];
        snake.unshift(head);
        if (head[0] === food[0] && head[1] === food[1]) {
          eaten++; hungry = 0;
          if (snake.length >= SNAKE_MAX_LEN) { dying = 12; return; }      // 長到上限：結束這局
          placeFood();
        } else { snake.pop(); if (++hungry > SNAKE_HUNGRY_STEPS) dying = 12; }
      },
      render(out) {
        if (!dying || (dying >> 1) & 1) for (const [x, y] of snake) set(out, x, y);
        if (!dying && (t >> 1) & 1) set(out, food[0], food[1]);
      },
    };
  });

  // 乒乓：雙方 AI 預測落點，回合越長越容易失誤 (不會無限對打)；不顯示比分
  def('pong', { name: '自動乒乓', source: '本專案', mode: 'full', game: true }, (rng) => {
    const PH = 3;
    let bx, by, dx, dy, rally, pause, points = 0;                         // by 以半格為單位 (0..16)
    const pads = [{ x: 0, top: 3, target: 3 }, { x: W - 1, top: 3, target: 3 }];
    const serve = () => { bx = 20 + rng.rand(2); by = 2 * rng.range(2, 7); dx = rng.chance(2) ? 1 : -1; dy = [-2, -1, 1, 2][rng.rand(4)]; rally = 0; pause = 15; };
    const predict = (towardX) => {                                         // 模擬反彈，算出球到達 towardX 時的格子 y
      let x = bx, y = by, vy = dy;
      for (let guard = 0; x !== towardX && guard < 200; guard++) { x += dx; y += vy; if (y < 0) { y = -y; vy = -vy; } if (y > 16) { y = 32 - y; vy = -vy; } }
      return y >> 1;
    };
    const aim = (p) => {
      const miss = rally > 4 && rng.rand(30) < rally;                     // 回合越長越容易失誤
      const err = miss ? (rng.chance(2) ? 3 : -3) : rng.range(-1, 2);
      p.target = Math.max(0, Math.min(H - PH, predict(p.x === 0 ? 1 : W - 2) - 1 + err));
    };
    serve();
    return {
      stepMs: 40, durationMs: 25000,
      get points() { return points; },
      step() {
        for (const p of pads) if (p.top !== p.target) p.top += p.top < p.target ? 1 : -1;
        if (pause) { if (--pause === 0) aim(pads[dx > 0 ? 1 : 0]); return; }
        bx += dx; by += dy;
        if (by < 0) { by = -by; dy = -dy; } if (by > 16) { by = 32 - by; dy = -dy; }
        const p = dx < 0 ? pads[0] : pads[1];
        if ((dx < 0 && bx === 1) || (dx > 0 && bx === W - 2)) {
          const off = (by >> 1) - p.top;
          if (off >= 0 && off < PH) {                                       // 擊中：依擊球位置決定角度
            dx = -dx; dy = off === 0 ? -2 : off === PH - 1 ? 2 : (dy > 0 ? 1 : -1);
            rally++;
            aim(dx > 0 ? pads[1] : pads[0]);
            p.target = 3;                                                   // 擊球方回中
          }
        } else if (bx <= -1 || bx >= W) { points++; serve(); }
      },
      render(out) {
        for (let y = 1; y < H; y += 2) { set(out, 20, y); set(out, 21, y); }
        for (const p of pads) for (let k = 0; k < PH; k++) set(out, p.x, p.top + k);
        if (!pause || (pause >> 2) & 1) set(out, bx, by >> 1);
      },
    };
  });

  const IDS = Object.keys(ANIMS);

  // ---------- 播放器：一段穿插動畫的生命週期 ----------
  // start 後以 advance(ms, input) 推進固定步長；長度到或動畫自己結束 (done) 即結束
  function createPlayer(id, seed, env) {
    const spec = ANIMS[id];
    const anim = spec.make(makeRng(seed), env || {});
    let acc = 0, elapsed = 0, finished = false;
    return {
      id, anim,
      get done() { return finished; },
      get elapsed() { return elapsed; },
      advance(ms, input) {
        acc += ms;
        while (!finished && acc >= anim.stepMs) {
          acc -= anim.stepMs; elapsed += anim.stepMs;
          anim.step(input);
          if (anim.done || elapsed >= anim.durationMs) finished = true;
        }
      },
      render(out, input) { out.fill(0); anim.render(out, input); },
    };
  }

  // ---------- 排程 ----------
  const SCHED_DEFAULT = { enabled: true, mode: 'random', fixedMin: 10, minMin: 5, maxMin: 15, ids: IDS.slice(), hourly: true, nightQuiet: true };

  function createSchedule() { return { nextAt: null, lastId: null, lastHour: null }; }

  const intervalSec = (cfg, rng) => 60 * (cfg.mode === 'fixed' ? cfg.fixedMin : rng.range(cfg.minMin, cfg.maxMin + 1));

  // 每秒呼叫一次。localSec = 當地時間 epoch 秒；ctx = { canPlay, night, hasMonster }。回傳要播放的 id 或 null。
  function scheduleTick(cfg, st, localSec, ctx, rng) {
    const c = cfg || SCHED_DEFAULT;
    const hour = Math.floor(localSec / 3600);
    if (st.lastHour === null) st.lastHour = hour;
    if (!c.enabled) { st.nextAt = null; st.lastHour = hour; return null; }
    if (st.nextAt === null) st.nextAt = localSec + intervalSec(c, rng);
    const pool = c.ids.filter((id) => ANIMS[id] && (!ANIMS[id].needsMonster || ctx.hasMonster));
    const hourly = c.hourly && hour !== st.lastHour;
    st.lastHour = hour;
    if (!hourly && localSec < st.nextAt) return null;
    st.nextAt = localSec + intervalSec(c, rng);                         // 不論播不播，都從現在重新計時
    if (!ctx.canPlay || (c.nightQuiet && ctx.night) || !pool.length) return null;
    const choices = pool.length > 1 ? pool.filter((id) => id !== st.lastId) : pool;   // 不連續重複
    const id = choices[rng.rand(choices.length)];
    st.lastId = id;
    return id;
  }

  const api = { W, H, ANIMS, IDS, SIN, makeRng, createPlayer, SCHED_DEFAULT, createSchedule, scheduleTick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Interlude = api;
})(typeof window !== 'undefined' ? window : globalThis);

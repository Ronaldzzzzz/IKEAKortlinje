/* =====================================================================
 * 穿插動畫：在時鐘畫面上每隔一段時間插播的短動畫與自動遊戲 (規格書「二、穿插動畫 / 自動遊戲」)
 *
 * 唯一原始碼：日後韌體逐行移植此檔，並以相同的亂數產生器與種子在 tests/host 逐像素比對。
 * 因此只用整數運算 (正弦改查表)，不讀系統時間、不碰 DOM。
 *
 * 動畫介面：ANIMS[id].make(rng, env) -> { stepMs, durationMs, done, step(input), render(out, input) }
 *   input = { clock: Uint8Array(42*9) 目前的時鐘畫面, minute: 當地 h*60+m }
 *   render 寫入全黑的 out。所有動畫都是全畫面，播放時不顯示時間 (只有數字崩解以時間數字當素材)。
 *   env.monster：目前怪獸的造型 { frames: [['#..', ...], ...] }（'#' 亮，其他暗），沒有則為 null。
 *
 * 下雨、落葉、生命遊戲、頻譜、波形、同心圓、雜訊、煙火參考 VIPnytt/Kortlinje 的同名模式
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

  const ANIMS = {};
  const def = (id, meta, make) => { ANIMS[id] = Object.assign({ id, make }, meta); };

  // ===== VIPnytt 來源 =====

  def('rain', { name: '下雨', source: 'VIPnytt' }, (rng) => {
    const drops = Array.from({ length: 12 }, () => ({ x: rng.rand(W), y: H + 9, len: 2, delay: 1, ticks: 0 }));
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
      render(out) { for (const d of drops) for (let k = 0; k < d.len; k++) set(out, d.x, d.y - k); },
    };
  });

  def('leaf', { name: '落葉', source: 'VIPnytt' }, (rng) => {
    const leaves = Array.from({ length: 18 }, () => ({ x: rng.rand(W), y: -rng.rand(H) }));
    const blocked = (x, y, self) => y >= H || leaves.some((o) => o !== self && o.x === x && o.y === y);
    return {
      stepMs: 64, durationMs: 15000,
      step() {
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
      render(out) { for (const l of leaves) set(out, l.x, l.y); },
    };
  });

  // 生命遊戲：環形畫面 (上下左右相連，42×9 太小，有邊界會很快死光)。開場在畫面上放 2~3 個會長很久的小圖案，
  // 先停 0.7 秒讓人看到起點，之後每一代只照 Conway 規則演化；
  // 停滯 (12 代內出現重複畫面) 或快死光時，在隨機位置放一個 R-pentomino 重新激活。
  const R_PENTOMINO = [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]];
  const LIFE_SEEDS = [
    R_PENTOMINO,
    [[1, 0], [3, 1], [0, 2], [1, 2], [4, 2], [5, 2], [6, 2]],              // acorn
    [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],              // pi-heptomino
    [[0, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [1, 2]],              // B-heptomino
  ];
  const stamp = (grid, shape, ox, oy) => { for (const [dx, dy] of shape) grid[((oy + dy) % H) * W + (ox + dx) % W] = 1; };
  const frameHash = (f) => { let h = 0x811c9dc5; for (let i = 0; i < N; i++) h = Math.imul(h ^ f[i], 0x01000193) >>> 0; return h; };   // FNV-1a
  def('life', { name: '生命遊戲', source: 'VIPnytt' }, (rng) => {
    let grid = new Uint8Array(N), history = [], hold = 4;
    const seeds = rng.range(2, 4);                                         // 2~3 個圖案，平均分散在畫面寬度上
    for (let k = 0; k < seeds; k++) stamp(grid, LIFE_SEEDS[rng.rand(LIFE_SEEDS.length)], Math.floor((k * W) / seeds) + rng.rand(Math.floor(W / seeds) - 7), rng.rand(H - 3));
    const self = {
      stepMs: 180, durationMs: 15000, reseeded: false, generated: false,
      step() {
        self.generated = false;
        if (hold > 0) { hold--; return; }                                  // 開場停一下
        self.generated = true;
        const next = new Uint8Array(N);
        let pop = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && grid[((y + dy + H) % H) * W + (x + dx + W) % W]) n++;
          const v = n === 3 || (grid[at(x, y)] && n === 2) ? 1 : 0;
          next[at(x, y)] = v; pop += v;
        }
        grid = next;
        const h = frameHash(grid);
        self.reseeded = false;
        if (pop < 8 || history.includes(h)) {                             // 少於 8 格 (例如只剩一隻滑翔機繞圈) 也算停滯
          stamp(grid, R_PENTOMINO, rng.rand(W), rng.rand(H));
          history = [];
          self.reseeded = true;
        } else {
          history.push(h);
          if (history.length > 12) history.shift();
        }
      },
      render(out) { copy(out, grid); },
    };
    return self;
  });

  def('equalizer', { name: '頻譜', source: 'VIPnytt' }, (rng) => {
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

  def('waveform', { name: '波形', source: 'VIPnytt' }, (rng) => {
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

  def('circle', { name: '同心圓', source: 'VIPnytt' }, () => {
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

  def('lines', { name: '條紋', source: 'VIPnytt' }, () => {
    let phase = 0;
    return {
      stepMs: 100, durationMs: 12000,
      step() { phase = (phase + 1) % 6; },
      render(out) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x + y + phase) % 6 < 3) set(out, x, y); },
    };
  });

  def('noise', { name: '雜訊', source: 'VIPnytt' }, (rng) => {
    const dots = Array.from({ length: Math.floor(N / 9) }, () => rng.rand(N));
    let it = 0;
    return {
      stepMs: 20, durationMs: 10000,
      step() { for (let k = 0; k < 4; k++) { dots[it] = rng.rand(N); it = (it + 1) % dots.length; } },
      render(out) { for (const i of dots) out[i] = 1; },
    };
  });

  // 煙火：4 種花型隨機 —— 圓環、放射 (光芒向外射出)、菊花 (整條光芒)、星芒 (火花拖尾飛散)
  // 光芒方向用正弦表：每條光芒在半徑 rr 的位置 = (2·rr·cos, rr·sin)，橫向拉寬 2 倍 (畫面 42×9 很扁)
  const rdiv = (a, b) => Math.floor((2 * a + b) / (2 * b));               // 四捨五入的整數除法 (b > 0)
  const rayPoint = (a, rr) => [rdiv(2 * rr * sin8(a + 64), 127), rdiv(rr * sin8(a), 127)];
  const FW_TYPES = ['ring', 'burst', 'chrys', 'star'];
  def('firework', { name: '煙火', source: 'VIPnytt' }, (rng) => {
    const shells = [];
    let wait = 0;
    const ring = (r, cb) => { for (let dy = -r; dy <= r; dy++) for (let dx = -2 * r; dx <= 2 * r; dx++) if ((isqrt(dx * dx + 4 * dy * dy) + 1) >> 1 === r) cb(dx, dy); };
    const rays = (s, from, to, cb) => { for (let k = 0; k < s.rays; k++) { const a = s.phase + ((k * 256) / s.rays | 0); for (let rr = Math.max(1, from); rr <= to; rr++) { const [dx, dy] = rayPoint(a, rr); cb(dx, dy, k); } } };
    return {
      stepMs: 20, durationMs: 15000,
      step() {
        if (--wait <= 0 && shells.length < 2) {
          const type = FW_TYPES[rng.rand(FW_TYPES.length)];
          shells.push({ type, x: rng.range(8, W - 8), y: H, top: rng.range(2, 5), r: 0, maxR: type === 'ring' ? rng.range(2, 5) : rng.range(3, 6),
            rays: rng.chance(2) ? 8 : 12, phase: rng.rand(32), t: 0, stage: 0, seed: rng.rand(256) });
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
          const p = (dx, dy, fall = 0) => set(out, s.x + dx, s.y + dy + fall);
          if (s.stage === 0) { set(out, s.x, s.y); if (s.t & 2) set(out, s.x, s.y + 1); continue; }
          const fading = s.stage === 2, fall = fading ? s.t >> 3 : 0, keep = 40 - (fading ? s.t : 0);
          const alive = (dx, dy) => !fading || ((dx * 37 + dy * 11 + s.seed) & 63) < keep + 24;      // 熄滅中：火花逐漸變少
          const r = fading ? s.maxR : s.r;
          if (s.type === 'ring') ring(r, (dx, dy) => { if (alive(dx, dy)) p(dx, dy, fall); });
          else if (s.type === 'burst') rays(s, r - 1, r, (dx, dy) => { if (alive(dx, dy)) p(dx, dy, fall); });          // 一段段光芒往外射
          else if (s.type === 'chrys') rays(s, fading ? r - 1 : 1, r, (dx, dy) => { if (alive(dx, dy)) p(dx, dy, fall); }); // 整條光芒，熄滅時剩末端
          else rays(s, r, r, (dx, dy) => { if (alive(dx, dy)) { p(dx, dy, fall); if (!fading) set(out, s.x + (dx >> 1), s.y + (dy >> 1)); } }); // 星芒：火花＋半途拖尾
          if (!fading && s.r <= 1) set(out, s.x, s.y);                                                // 爆炸中心閃一下
        }
      },
    };
  });

  // ===== 作者提案 =====

  // 心電圖：一拍的波形 (相對基線的高度，負 = 往上)，後面接長短不一的平線
  const ECG_BEAT = [0, -1, -1, 0, 0, 0, 1, -6, 3, 0, 0, 0, 0, -1, -2, -2, -1, 0];
  def('ecg', { name: '心電圖', source: '作者' }, (rng) => {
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
  def('ripple', { name: '水面波紋', source: '作者' }, (rng) => {
    let cur = new Int32Array(N), prev = new Int32Array(N), wait = 3;
    return {
      stepMs: 40, durationMs: 15000,
      step() {
        if (--wait <= 0) {                                                 // 水滴：中心加上下左右的小凸起
          const x = rng.range(3, W - 3), y = rng.range(2, H - 2);
          cur[at(x, y)] += 1600;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) cur[at(x + dx, y + dy)] += 800;
          wait = rng.range(45, 100);                                       // 1.8~4 秒一滴，讓波紋有時間擴散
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
  def('timeflow', { name: '時光飛逝', source: '作者' }, (rng) => {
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
  def('stack', { name: '左右堆疊', source: '作者' }, () => {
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

  // 積雪：雪花飄落，在地面越積越高 (積雪是凹凸的小山丘)
  def('snow', { name: '積雪', source: 'Claude 提案' }, (rng) => {
    const piled = new Uint8Array(N), flakes = [];
    let wait = 0;
    const solid = (x, y) => y >= H || get(piled, x, y);
    return {
      stepMs: 110, durationMs: 18000,
      step() {
        if (--wait <= 0) { flakes.push({ x: rng.rand(W), y: 0 }); wait = rng.range(1, 4); }
        for (let i = flakes.length - 1; i >= 0; i--) {
          const f = flakes[i];
          if (solid(f.x, f.y)) { flakes.splice(i, 1); continue; }    // 落在已積滿的位置：直接消失
          if (solid(f.x, f.y + 1)) { piled[at(f.x, f.y)] = 1; flakes.splice(i, 1); continue; }
          const drift = rng.rand(5);
          const nx = drift === 0 ? f.x - 1 : drift === 1 ? f.x + 1 : f.x;
          if (nx >= 0 && nx < W && !solid(nx, f.y + 1)) f.x = nx;
          f.y++;
        }
      },
      render(out) {
        copy(out, piled);
        for (const f of flakes) set(out, f.x, f.y);
      },
    };
  });

  // 數字崩解：以時間數字當素材的轉場 —— 數字碎成沙落下、畫面清空後，再由上方落回組成時間
  def('crumble', { name: '數字崩解', source: 'Claude 提案' }, (rng) => {
    let stage = 0, grains = [], t = 0;
    const self = {
      stepMs: 60, durationMs: 15000, done: false,
      step({ clock }) {
        if (stage === 0) {
          grains = [];                                                     // 數字的每個亮點變成沙粒
          for (let i = 0; i < N; i++) if (clock[i]) grains.push({ x: i % W, y: Math.floor(i / W), delay: rng.rand(20) });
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
            grains = [];                                                   // 畫面清空後：每個亮點從上方掉回原位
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

  // 怪獸串場：目前養的怪獸從時間數字前方走過，後方的時間照常更新。
  def('monster', { name: '怪獸串場', source: 'Claude 提案', needsMonster: true }, (rng, env) => {
    const frames = env.monster.frames, w = frames[0][0].length, h = frames[0].length;
    const dir = rng.chance(2) ? 1 : -1;
    let x = dir > 0 ? -w - 1 : W + 1, t = 0;
    const self = {
      stepMs: 150, durationMs: 20000, done: false, w,
      get x() { return x; },
      step() { x += dir; t++; if ((dir > 0 && x > W) || (dir < 0 && x < -w - 1)) self.done = true; },
      render(out, { clock }) {
        copy(out, clock);
        const rows = frames[t % frames.length], y0 = H - h - (frames.length === 1 && t % 2 ? 1 : 0);
        for (let r = 0; r < H; r++) for (const cx of [x - 1, x + w]) set(out, cx, r, 0);   // 左右各留 1 格黑邊，和數字分開
        for (let r = 0; r < H; r++) for (let c = 0; c < w; c++) set(out, x + c, r, 0);       // 怪獸那幾欄整欄擋住
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
          const cx = dir > 0 ? x + (w - 1 - c) : x + c;                     // 面向前進方向
          if (rows[r][c] === '#') set(out, cx, y0 + r);
        }
      },
    };
    return self;
  });

  // 流星：星空中不時有斜向流星劃過 (拖 3 格尾巴)
  def('meteor', { name: '流星', source: 'Claude 提案' }, (rng) => {
    const meteors = [], stars = Array.from({ length: 8 }, () => ({ x: rng.rand(W), y: rng.rand(H), tw: rng.rand(40) }));
    let wait = 5, tick = 0;
    return {
      stepMs: 30, durationMs: 12000,
      step() {
        tick++;
        if (--wait <= 0) { meteors.push({ x: rng.range(10, W + 8), y: -1, t: 0 }); wait = rng.range(15, 50); }
        for (const m of meteors) { m.x--; m.t++; if (m.t % 2 === 0) m.y++; }
        for (let i = meteors.length - 1; i >= 0; i--) if (meteors[i].x < -6 || meteors[i].y > H + 2) meteors.splice(i, 1);
      },
      render(out) {
        for (const s of stars) if ((s.tw + tick) % 40) set(out, s.x, s.y);    // 背景星星偶爾閃一下
        for (const m of meteors) for (let k = 0; k < 4; k++) set(out, m.x + k, m.y - ((m.t % 2 + k) >> 1));
      },
    };
  });

  // 電流：左右兩端電極之間的鋸齒電弧，每一下重新放電、偶爾分岔或同時兩道
  def('electric', { name: '電流', source: 'Claude 提案' }, (rng) => {
    let arcs = [], hold = 0, dark = 0;
    // 從左到右的隨機折線：y 每格最多變 1，被拉回中央附近 (兩端接在電極上)
    const bolt = (y0) => {
      const ys = [y0];
      for (let x = 1; x < W; x++) {
        let y = ys[x - 1] + rng.range(-1, 2);
        const pull = 4 - y;                                                // 越靠兩端越拉向中央
        if ((x < 4 || x > W - 5) && pull) y += pull > 0 ? 1 : -1;
        ys.push(Math.max(0, Math.min(H - 1, y)));
      }
      return ys;
    };
    const fire = () => {
      arcs = [bolt(4)];
      if (rng.chance(3)) arcs.push(bolt(4));                               // 偶爾兩道
      if (rng.chance(2)) {                                                 // 分岔：從主電弧中段往上或下散開幾格
        const x0 = rng.range(8, W - 8), dir = rng.chance(2) ? 1 : -1, len = rng.range(3, 7);
        const br = []; let y = arcs[0][x0];
        for (let k = 0; k < len; k++) { y += dir * (rng.chance(3) ? 0 : 1); br.push([x0 + k, y]); }
        arcs.branch = br;
      }
      hold = rng.range(1, 4);                                              // 每道電弧亮 1~3 步
    };
    return {
      stepMs: 50, durationMs: 12000,
      step() {
        if (dark > 0) { dark--; if (!dark) fire(); return; }
        if (--hold <= 0) { if (rng.chance(4)) { arcs = []; dark = rng.range(2, 8); } else fire(); }   // 偶爾斷電一下再放電
      },
      render(out) {
        for (let y = 2; y <= 6; y++) { set(out, 0, y); set(out, W - 1, y); }    // 電極
        for (const ys of arcs) for (let x = 0; x < W; x++) {
          set(out, x, ys[x]);
          if (x && Math.abs(ys[x] - ys[x - 1]) > 0) set(out, x, ys[x - 1]);       // 斜向處補點，線不斷
        }
        if (arcs.branch) for (const [x, y] of arcs.branch) set(out, x, y);
      },
    };
  });

  // 螢火蟲：幾個亮點緩慢飄移、一亮一暗 (LED 只有亮 / 暗，以亮滅節奏表現)
  def('firefly', { name: '螢火蟲', source: 'Claude 提案' }, (rng) => {
    const flies = Array.from({ length: 10 }, () => ({ x: rng.rand(W) * 16, y: rng.rand(H) * 16, vx: 0, vy: 0, on: rng.range(10, 30), off: 0 }));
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
      render(out) { for (const f of flies) if (f.on > 0) set(out, f.x >> 4, f.y >> 4); },
    };
  });

  // ===== 自動遊戲：有盡頭的無限 =====

  // 貪食蛇：BFS 找果實，走之前確認還追得到尾巴；死掉、太久吃不到 (疑似繞圈)、長到上限 → 重新開局
  const SNAKE_MAX_LEN = 40, SNAKE_HUNGRY_STEPS = 400;
  def('snake', { name: '自動貪食蛇', source: '本專案', game: true }, (rng) => {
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
  def('pong', { name: '自動乒乓', source: '本專案', game: true }, (rng) => {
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

  // ===== 怪獸在時鐘模式下的提醒 (規格書第四節第 7 點)：不列入穿插動畫清單 (hidden)，由提醒規則插播 =====
  const BANG = ['##', '##', '##', '..', '##'];       // 2x5 粗驚嘆號 (與怪獸模式相同)
  const PLUS = ['.#.', '###', '.#.'];                // 3x3 生病提示
  const blitRows = (out, rows, x, y) => { for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) if (rows[r][c] === '#') set(out, x + c, y + r); };

  // 怪獸提醒：時間照常顯示，怪獸走進來、停在中間約 2 秒、再走出去；頭旁閃驚嘆號 (生病時與 + 交替)
  // 群組 = 怪獸 (w) + 1 格間隔 + 圖示欄 (3)，寬 w+4；群組連同左右各 1 格整欄清空
  // env.alert = { sick }
  def('petCall', { name: '怪獸提醒', source: '本專案', needsMonster: true, hidden: true }, (rng, env) => {
    const frames = env.monster.frames, w = frames[0][0].length, h = frames[0].length, sick = !!(env.alert && env.alert.sick);
    const gw = w + 4, center = Math.floor((W - gw) / 2), PAUSE = 14;
    const dir = rng.chance(2) ? 1 : -1;
    let gx = dir > 0 ? -gw - 2 : W + 2, t = 0, phase = 0, wait = PAUSE;   // 第一步後群組與黑邊都還在畫面外
    const self = {
      stepMs: 150, durationMs: 20000, done: false, dir, gw,
      get gx() { return gx; },
      get iconX() { return dir > 0 ? gx + w + 1 : gx; },
      get iconY() { return Math.min(H - 5, H - h); },
      step() {
        t++;
        if (phase === 1) { if (--wait <= 0) phase = 2; return; }
        gx += dir;
        if (phase === 0 && gx === center) phase = 1;
        if ((dir > 0 && gx > W) || (dir < 0 && gx < -gw - 1)) self.done = true;
      },
      render(out, { clock }) {
        copy(out, clock);
        for (let r = 0; r < H; r++) for (let cx = gx - 1; cx <= gx + gw; cx++) set(out, cx, r, 0);
        const mx = dir > 0 ? gx : gx + 4;
        const rows = frames[t % frames.length], y0 = H - h - (frames.length === 1 && t % 2 && phase !== 1 ? 1 : 0);
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
          const cx = dir > 0 ? mx + (w - 1 - c) : mx + c;                     // 面向前進方向
          if (rows[r][c] === '#') set(out, cx, y0 + r);
        }
        const ph = Math.floor(t / 2) % 4;                                     // 每 300ms：0,1 = 驚嘆號、2 = 生病時 +、3 = 暗
        if (ph < 2 || (ph === 2 && !sick)) blitRows(out, BANG, self.iconX, self.iconY);
        else if (ph === 2) blitRows(out, PLUS, self.iconX, self.iconY + 1);
      },
    };
    return self;
  });

  const IDS = Object.keys(ANIMS).filter((id) => !ANIMS[id].hidden);
  const PET_IDS = Object.keys(ANIMS).filter((id) => ANIMS[id].hidden);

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

  // ---------- 作品 (網頁上傳的塗鴉 / 自訂動畫) ----------
  // 每格 48 bytes：位元 idx = y*42+x 存在 byte idx>>3 的第 idx&7 位；網頁以 base64 傳輸
  function frameToB64(f) {
    const b = new Uint8Array(48);
    for (let i = 0; i < N; i++) if (f[i]) b[i >> 3] |= 1 << (i & 7);
    return btoa(String.fromCharCode.apply(null, b));
  }
  function frameFromB64(str) {
    const raw = atob(str), f = new Uint8Array(N);
    for (let i = 0; i < N; i++) f[i] = (raw.charCodeAt(i >> 3) >> (i & 7)) & 1;
    return f;
  }
  // 播放長度：靜態圖 8 秒；動畫至少播完一輪、整輪重複到 8 秒以上，最長 20 秒
  const WORK_MIN_MS = 8000, WORK_MAX_MS = 20000;
  function createWorkPlayer(work) {
    const frames = work.frames.map(frameFromB64), delays = work.delays;
    const loop = delays.reduce((a, b) => a + b, 0);
    const duration = frames.length === 1 ? WORK_MIN_MS : Math.min(WORK_MAX_MS, Math.max(WORK_MIN_MS, Math.ceil(WORK_MIN_MS / loop) * loop));
    let elapsed = 0;
    const frameAt = (t) => { let r = t % loop; for (let i = 0; i < frames.length; i++) { if (r < delays[i]) return frames[i]; r -= delays[i]; } return frames[0]; };
    return {
      id: `work:${work.id}`,
      get done() { return elapsed >= duration; },
      get elapsed() { return elapsed; },
      advance(ms) { elapsed = Math.min(duration, elapsed + ms); },
      render(out) { copy(out, frames.length === 1 ? frames[0] : frameAt(elapsed)); },
      frameAt,
    };
  }

  // ---------- 鬧鐘主題當穿插 (作者 2026-12-03)：靜音，隨機一段劇本播一輪，最後接反轉彩蛋 ----------
  // 畫格用匯出給韌體的同一份資料 (firmware_clips.js 的 FIRMWARE_CLIPS)，韌體逐格比對。順序 = 鬧鐘主題編號 0..12
  const ALARM_THEMES = [['pacman', '小精靈'], ['dino', '恐龍'], ['mario', '瑪利歐'], ['invaders', '太空侵略者'], ['pokemon', '寶可夢'],
    ['continue', '接關倒數'], ['bsod', '藍白當機'], ['tetris', '俄羅斯方塊'], ['snake', '貪食蛇'], ['flappy', '笨鳥先飛'],
    ['rhythm', '節奏音軌'], ['racer', '公路賽車'], ['pong', '乒乓球']];
  const ALARM_IL = ALARM_THEMES.map(([key, name], theme) => ({ id: 'alarm:' + key, name: '鬧鐘・' + name, theme }));
  const alarmIndex = (id) => ALARM_IL.findIndex((x) => x.id === id);
  function createAlarmPlayer(clips, id, seed) {
    const ti = alarmIndex(id);
    if (ti < 0 || !clips || !clips.themes[ti]) return null;
    const th = clips.themes[ti], rng = makeRng(seed);
    const clip = rng.rand(th.clips.length);
    const seq = th.clips[clip].seq.concat(th.dismiss[th.clips[clip].dismiss].seq);
    const duration = seq.reduce((t, x) => t + x[1], 0);
    const cache = new Map();
    const frame = (fi) => {
      if (!cache.has(fi)) {
        const h = clips.frames[fi], f = new Uint8Array(N);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = (parseInt(h.substr((y * 6 + (x >> 3)) * 2, 2), 16) >> (7 - (x & 7))) & 1;
        cache.set(fi, f);
      }
      return cache.get(fi);
    };
    let elapsed = 0;
    return {
      id, clip, duration,
      get done() { return elapsed >= duration; },
      advance(ms) { elapsed = Math.min(duration, elapsed + ms); },
      render(out) {
        let t = Math.min(elapsed, duration - 1);
        for (const [fi, ms] of seq) { if (t < ms) { copy(out, frame(fi)); return; } t -= ms; }
      },
    };
  }

  // ---------- 跑馬燈 (規格書第二節「數字字型、中文日期與跑馬燈」第 3 點) ----------
  // 網頁把整則文字排成一條 w×h 的點陣條 (位元 idx = y*w+x 存在 byte idx>>3 的第 idx&7 位，base64)，breaks = 每頁起始欄
  function packStrip(bits, w, h) {
    const b = new Uint8Array(Math.ceil((w * h) / 8));
    for (let i = 0; i < w * h; i++) if (bits[i]) b[i >> 3] |= 1 << (i & 7);
    let str = '';
    for (let i = 0; i < b.length; i++) str += String.fromCharCode(b[i]);
    return btoa(str);
  }
  function unpackStrip(b64, w, h) {
    const raw = atob(b64), f = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) f[i] = (raw.charCodeAt(i >> 3) >> (i & 7)) & 1;
    return f;
  }
  const TICKER_SPEED = { slow: { hold: 3000, pan: 200, col: 80 }, mid: { hold: 2000, pan: 140, col: 50 }, fast: { hold: 1200, pan: 90, col: 30 } };
  const TICKER_PUSH_MS = 40, TICKER_MAX_MS = 60000;
  // t = { id, w, h, b64, breaks, mode: 'page' | 'scroll', speed: 'slow' | 'mid' | 'fast' }
  function createTickerPlayer(t) {
    const w = t.w, h = t.h, bits = unpackStrip(t.b64, w, h), sp = TICKER_SPEED[t.speed] || TICKER_SPEED.mid;
    const colLit = (x) => { for (let y = 0; y < h; y++) if (bits[y * w + x]) return true; return false; };
    const yPad = h < H ? Math.floor((H - h) / 2) : 0, travel = Math.max(0, h - H);
    // 每頁：欄 [breaks[i], breaks[i+1]) 去掉前後空白欄，在畫面置中
    const pages = t.breaks.map((b0, i) => {
      let a = b0, z = (i + 1 < t.breaks.length ? t.breaks[i + 1] : w) - 1;
      while (a <= z && !colLit(a)) a++;
      while (z >= a && !colLit(z)) z--;
      return { a, n: z - a + 1 };
    });
    // 時間軸：hold (停住，off = 檢視的起始排)、push (整頁往上推到下一頁)、pan (高字往下移) / panUp (再移回上方)
    // 高字一輪 = 停在上方 → 往下 → 停在下方 → 回到上方 (作者 2026-11-18)，之後才推入下一頁
    const segs = [];
    if (t.mode !== 'scroll') {
      pages.forEach((pg, i) => {
        segs.push({ k: 'hold', i, off: 0, d: sp.hold });
        if (travel) segs.push({ k: 'pan', i, d: travel * sp.pan }, { k: 'hold', i, off: travel, d: sp.hold }, { k: 'panUp', i, d: travel * sp.pan });
        if (i + 1 < pages.length) segs.push({ k: 'push', i, d: H * TICKER_PUSH_MS });
      });
    }
    const total = t.mode === 'scroll' ? (W + w) * sp.col : segs.reduce((a, g) => a + g.d, 0);
    const duration = Math.min(total, TICKER_MAX_MS);
    let elapsed = 0;
    // 畫第 i 頁：dy = 往下位移 (推入時為正)、off = 從點陣條第幾排開始看
    const drawPage = (out, i, dy, off) => {
      const pg = pages[i], x0 = Math.floor((W - pg.n) / 2);
      for (let y = 0; y < H; y++) {
        const sy = y - dy - yPad + off;
        if (sy < 0 || sy >= h) continue;
        for (let c = 0; c < pg.n; c++) if (bits[sy * w + pg.a + c]) set(out, x0 + c, y);
      }
    };
    return {
      id: `ticker:${t.id}`,
      get done() { return elapsed >= duration; },
      get elapsed() { return elapsed; },
      advance(ms) { elapsed = Math.min(duration, elapsed + ms); },
      render(out) {
        out.fill(0);
        if (t.mode === 'scroll') {
          const x0 = W - Math.floor(elapsed / sp.col);
          for (let y = 0; y < H; y++) { const sy = y - yPad; if (sy < 0 || sy >= h) continue; for (let x = 0; x < w; x++) if (bits[sy * w + x]) set(out, x0 + x, y); }
          return;
        }
        let tt = elapsed, g = null;
        for (const s2 of segs) { if (tt < s2.d) { g = s2; break; } tt -= s2.d; }
        if (!g) { g = segs[segs.length - 1]; tt = g.d; }      // 播完：停在最後一段的終點
        if (g.k === 'hold') drawPage(out, g.i, 0, g.off);
        else if (g.k === 'pan') drawPage(out, g.i, 0, Math.floor(tt / sp.pan));
        else if (g.k === 'panUp') drawPage(out, g.i, 0, travel - Math.floor(tt / sp.pan));
        else { const k = Math.floor(tt / TICKER_PUSH_MS); drawPage(out, g.i, -k, 0); drawPage(out, g.i + 1, H - k, 0); }
      },
    };
  }
  // 固定時刻：每秒呼叫。list = [{ id, at: 'HH:MM' | null }]；st = createTickerClock(saved)；ctx = { canPlay, night, nightQuiet }
  // 到該分鐘播一次 (每天)；不能播就等，但只補到設定時刻後 30 分鐘 (可跨整點 / 午夜)；夜間不播時略過。一次只回傳一則
  // st.last[id] = 這次時刻的「當地分鐘數」(哪一天的哪個時刻)，已播或已略過；改變時 st.dirty = true，呼叫端存檔 (重開機不重播)
  const TICKER_CATCHUP_MIN = 30;
  function createTickerClock(saved) { return { last: Object.assign({}, saved || {}), dirty: false }; }
  function tickerTimeTick(list, st, localSec, ctx) {
    const nowMin = Math.floor(localSec / 60), mod = ((nowMin % 1440) + 1440) % 1440;
    for (const it of list) {
      if (!it.at) continue;
      const atMin = +it.at.slice(0, 2) * 60 + +it.at.slice(3, 5);
      const after = (mod - atMin + 1440) % 1440;              // 設定時刻後第幾分鐘
      if (after >= TICKER_CATCHUP_MIN) continue;
      const occ = nowMin - after;                             // 這次時刻 (當地分鐘數)
      if (st.last[it.id] === occ) continue;
      if (ctx.night && ctx.nightQuiet) { st.last[it.id] = occ; st.dirty = true; continue; }
      if (!ctx.canPlay) return null;
      st.last[it.id] = occ; st.dirty = true;
      return `ticker:${it.id}`;
    }
    return null;
  }

  // ---------- 排程 ----------
  const SCHED_DEFAULT = { enabled: true, mode: 'random', fixedMin: 10, minMin: 5, maxMin: 15, ids: IDS.concat(ALARM_IL.map((x) => x.id)), hourly: true, nightQuiet: true };

  function createSchedule() { return { nextAt: null, lastId: null, lastHour: null }; }

  const intervalSec = (cfg, rng) => 60 * (cfg.mode === 'fixed' ? cfg.fixedMin : rng.range(cfg.minMin, cfg.maxMin + 1));

  // 每秒呼叫一次。localSec = 當地時間 epoch 秒；ctx = { canPlay, night, hasMonster, works: 目前存在的作品 id }。回傳要播放的 id 或 null。
  function scheduleTick(cfg, st, localSec, ctx, rng) {
    const c = cfg || SCHED_DEFAULT;
    const hour = Math.floor(localSec / 3600);
    if (st.lastHour === null) st.lastHour = hour;
    if (!c.enabled) { st.nextAt = null; st.lastHour = hour; return null; }
    if (st.nextAt === null) st.nextAt = localSec + intervalSec(c, rng);
    const pool = c.ids.filter((id) => (ANIMS[id] ? !ANIMS[id].needsMonster || ctx.hasMonster
      : alarmIndex(id) >= 0 ? true
      : /^work:\d+$/.test(id) ? !!ctx.works && ctx.works.includes(+id.slice(5))
      : /^ticker:\d+$/.test(id) && !!ctx.tickers && ctx.tickers.includes(+id.slice(7))));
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

  // ---------- 怪獸提醒的時機 ----------
  // 每秒呼叫一次。ctx = { need: 有需要照顧 (飽食 0 / 心情 0 / 便便 / 生病，蛋不算), sleeping: 怪獸睡覺中, canPlay: 現在能插播 }
  // 需求出現 (或醒來時還在) 立即提醒，之後每 15 分鐘一次；不能播時保持「該播」，能播時立刻補。回傳 true = 現在插播
  const PET_REMIND_SEC = 15 * 60;
  function createPetReminder() { return { nextAt: null }; }
  function petReminderTick(enabled, st, localSec, ctx) {
    if (!enabled || !ctx.need || ctx.sleeping) { st.nextAt = null; return false; }
    if (st.nextAt === null) st.nextAt = localSec;
    if (localSec < st.nextAt || !ctx.canPlay) return false;
    st.nextAt = localSec + PET_REMIND_SEC;
    return true;
  }

  const api = { W, H, ANIMS, IDS, PET_IDS, ALARM_IL, createAlarmPlayer, packStrip, unpackStrip, createTickerPlayer, createTickerClock, tickerTimeTick, TICKER_SPEED, PET_REMIND_SEC, createPetReminder, petReminderTick, SIN, ECG_BEAT, LIFE_SEEDS, makeRng, createPlayer, createWorkPlayer, frameToB64, frameFromB64, SCHED_DEFAULT, createSchedule, scheduleTick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Interlude = api;
})(typeof window !== 'undefined' ? window : globalThis);

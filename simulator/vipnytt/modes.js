// VIPnytt/Kortlinje 顯示模式的瀏覽器移植，只用來對照參考，不是本專案的功能。
// 逐行改寫自 https://github.com/VIPnytt/Kortlinje firmware/src/modes/*.cpp
// MIT License, Copyright (c) 2026 Jan-Petter Gundersen
//
// 時間模型：上游在 RP2350 的 loop() 不斷呼叫 handle()，計時器 / alarm 到期時設 tick。
// 這裡以 1 ms 為一步模擬：先觸發到期的計時器，再呼叫 handle()。實機 loop 的實際頻率未知，
// 只有 Glitter（每次 handle 翻一顆像素）和 Firework（每次 handle 重排發射時間）的節奏會受影響。
'use strict';
(function (global) {
  const FONTS = typeof VIPNYTT_FONTS !== 'undefined' ? VIPNYTT_FONTS : require('./fonts.js');
  const W = 42, H = 9, N = W * H;
  const DEG_TO_RAD = Math.PI / 180;

  // ---------- Arduino random() ----------
  let rng = Math.random;
  function random(a, b) {
    if (b === undefined) { b = a; a = 0; }
    if (b <= a) return a;
    return a + Math.floor(rng() * (b - a));
  }
  const lround = (v) => (v < 0 ? -Math.round(-v) : Math.round(v));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- DisplayService ----------
  const display = {
    frame: new Uint8Array(N),
    setPixel(a, b, c) {
      if (c === undefined) { if (a >= 0 && a < N) this.frame[a] = b ? 1 : 0; return; }
      if (a >= 0 && a < W && b >= 0 && b < H) this.frame[a + b * W] = c ? 1 : 0;
    },
    getPixel(a, b) {
      if (b === undefined) return this.frame[a] === 1;
      return this.frame[a + b * W] === 1;
    },
    fillFrame(lit) { this.frame.fill(lit ? 1 : 0); },
    invertFrame() { for (let i = 0; i < N; i++) this.frame[i] ^= 1; },
    fillColumn(x, lit) { for (let i = x; i < N; i += W) this.frame[i] = lit ? 1 : 0; },
    drawLineVertical(x, y0, y1, lit) { for (let y = y0; y <= y1; y++) this.setPixel(x, y, lit); },
    drawLineHorizontal(x0, columns, y, lit) { for (let x = x0; x < x0 + columns; x++) this.setPixel(x, y, lit); },
    drawRectangleSolid(x0, columns, y0, y1, lit) { for (let y = y0; y <= y1; y++) this.drawLineHorizontal(x0, columns, y, lit); },
    drawEllipseOutline(x, y, radius, lit) {
      const r2 = radius * radius;
      for (let _x = Math.max(0, Math.ceil(x - radius)); _x <= Math.min(W - 1, Math.floor(x + radius)); _x++) {
        const dx = _x - x;
        const dy = Math.sqrt(Math.max(0, r2 - dx * dx));
        const top = Math.ceil(y - dy);
        for (let _y = Math.max(0, top - 1); _y <= Math.min(H - 1, top + 1); _y++) {
          const d = _y - y;
          if (Math.abs(dx * dx + d * d - r2) < radius) this.frame[_x + _y * W] = lit ? 1 : 0;
        }
        const bottom = Math.floor(y + dy);
        for (let _y = Math.max(0, bottom - 1); _y <= Math.min(H - 1, bottom + 1); _y++) {
          const d = _y - y;
          if (Math.abs(dx * dx + d * d - r2) < radius) this.frame[_x + _y * W] = lit ? 1 : 0;
        }
      }
      for (let _y = Math.max(0, Math.ceil(y - radius)); _y <= Math.min(H - 1, Math.floor(y + radius)); _y++) {
        const dy = _y - y;
        const dx = Math.sqrt(Math.max(0, r2 - dy * dy));
        const left = Math.ceil(x - dx);
        for (let _x = Math.max(0, left - 1); _x <= Math.min(W - 1, left + 1); _x++) {
          const d = _x - x;
          if (Math.abs(d * d + dy * dy - r2) < radius) this.frame[_x + _y * W] = lit ? 1 : 0;
        }
        const right = Math.floor(x + dx);
        for (let _x = Math.max(0, right - 1); _x <= Math.min(W - 1, right + 1); _x++) {
          const d = _x - x;
          if (Math.abs(d * d + dy * dy - r2) < radius) this.frame[_x + _y * W] = lit ? 1 : 0;
        }
      }
    },
    drawEllipseSolid(x, y, radius, lit) {
      const r2 = radius * radius;
      for (let _y = Math.max(0, Math.ceil(y - radius)); _y <= Math.min(H - 1, Math.floor(y + radius)); _y++) {
        const dy = _y - y;
        const dx = Math.sqrt(Math.max(0, r2 - dy * dy));
        const minX = Math.max(0, Math.ceil(x - dx));
        const maxX = Math.min(W - 1, Math.floor(x + dx));
        for (let _x = minX; _x <= maxX; _x++) this.frame[_x + _y * W] = lit ? 1 : 0;
      }
    },
    // 位元組格式：第 idx 顆像素 = bytes[idx >> 3] 的第 (idx & 7) 位
    setFrameBytes(bytes) { for (let i = 0; i < N; i++) this.frame[i] = (bytes[i >> 3] >> (i & 7)) & 1; },
    getFrameBytes() {
      const out = new Uint8Array((N + 7) >> 3);
      for (let i = 0; i < N; i++) if (this.frame[i]) out[i >> 3] |= 1 << (i & 7);
      return out;
    },
  };

  // ---------- BitmapHandler / TextHandler ----------
  const msbMax = (bitmap) => bitmap.reduce((m, v) => (v ? Math.max(m, 31 - Math.clz32(v)) : m), 0);
  function drawBitmap(bitmap, x, y) {
    const m = msbMax(bitmap);
    for (let _y = 0; _y < bitmap.length; _y++)
      for (let _x = 0; _x <= m; _x++)
        if ((bitmap[_y] >> (m - _x)) & 1) display.setPixel(x + _x, y + _y, true);
  }
  const bitmapWidth = (bitmap) => (bitmap.length ? msbMax(bitmap) + 1 : 0);

  class Text {
    constructor(text, font) {
      this.chars = [...text].map((c) => font.getChar(c.codePointAt(0)) || { bitmap: [], offsetX: 0, offsetY: 0 });
      let yMax = 0, yMin = 0;
      for (const ch of this.chars) {
        if (ch.bitmap.length) yMax = Math.max(yMax, ch.bitmap.length + ch.offsetY);
        yMin = Math.min(yMin, ch.offsetY);
      }
      this.height = this.chars.length ? yMax - yMin : 0;
      this.tracking = Math.ceil(this.height / 10);
      let width = 0;
      for (const ch of this.chars) {
        if (ch.bitmap.length) width += msbMax(ch.bitmap) + 1 + ch.offsetX + this.tracking;
        else if (ch.offsetX) width += ch.offsetX + this.tracking;
      }
      this.width = width > this.tracking ? width - this.tracking : width;
    }
    drawCentered() {
      this.draw(W > this.width ? Math.floor((W - this.width) / 2) : 0, Math.trunc((H - this.height) / 2));
    }
    draw(x, y) {
      for (const ch of this.chars) {
        const h = ch.bitmap.length;
        if (h) {
          const m = msbMax(ch.bitmap);
          for (let _x = 0; _x <= m; _x++)
            for (let _y = 0; _y < h; _y++)
              if ((ch.bitmap[_y] >> (m - _x)) & 1)
                display.setPixel(x + ch.offsetX + _x, y + this.height - h - ch.offsetY + _y, true);
          x += m + 1 + ch.offsetX + this.tracking;
        } else if (ch.offsetX) {
          x += ch.offsetX + this.tracking;
        }
      }
    }
  }
  const KORTLINJE = FONTS.Kortlinje;
  const pad2 = (n) => String(n).padStart(2, '0');

  // ---------- 排程（取代 RP2350 的 repeating timer / alarm） ----------
  const sched = { now: 0, timers: [] };
  // 週期計時器：每 period ms 設一次 mode.tick
  function repeating(mode, period) { const t = { mode, period, due: sched.now + period }; sched.timers.push(t); return t; }
  // 一次性 alarm：delay ms 後設 mode.tick（重排會先取消前一個）
  function alarm(mode, delay) {
    cancelAlarm(mode);
    mode._alarm = { mode, due: sched.now + delay, once: true };
    sched.timers.push(mode._alarm);
  }
  function cancelAlarm(mode) {
    if (mode._alarm) { sched.timers = sched.timers.filter((t) => t !== mode._alarm); mode._alarm = null; }
    mode.tick = false;
  }
  function cancelAll() { sched.timers = []; }
  function fireTimers() {
    for (const t of sched.timers.slice()) {
      while (t.due <= sched.now) {
        t.mode.tick = true;
        if (t.once) { sched.timers = sched.timers.filter((x) => x !== t); t.mode._alarm = null; break; }
        t.due += t.period;
      }
    }
  }

  // ---------- 外部輸入（網頁 / 感測器 / MQTT 在上游的對應） ----------
  const inputs = {
    now: () => new Date(),
    temperature: 23.5,       // °C，上游由 U6 溫濕度晶片更新
    humidity: 48,            // %
    weather: { condition: 'CLEAR', temperature: 12 },
    tickerMessage: 'Hello Kortlinje!',
    tickerFont: 'Small',
    countdownEpoch: 0,       // ms since epoch；0 = 未設定
    drawFrame: new Uint8Array((N + 7) >> 3),
    animationFrames: [],
    animationInterval: 1 << 9,
    streamFrame: null,       // 外部串流送來的最新一格（Uint8Array）
  };

  // ---------- 模式 ----------
  const MODES = {};
  const def = (name, impl) => { MODES[name] = impl; };

  def('Animation', {
    begin() { this.index = 0; if (inputs.animationFrames.length) repeating(this, inputs.animationInterval); },
    handle() {
      if (this.tick && inputs.animationFrames.length) {
        this.tick = false;
        if (this.index >= inputs.animationFrames.length) this.index = 0;
        display.setFrameBytes(inputs.animationFrames[this.index]);
        this.index++;
      }
    },
  });

  def('Blinds', {
    begin() { this.moduloMax = Math.floor(W / 3); this.modulo = this.moduloMax; this.direction = false; repeating(this, 1 << 8); },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      if (this.modulo <= 1) { display.fillFrame(true); this.direction = true; this.modulo++; return; }
      display.fillFrame(false);
      for (let x = Math.floor((this.modulo - 1 + (W % this.modulo)) / 2); x < W; x += this.modulo) display.fillColumn(x, true);
      if (this.modulo >= this.moduloMax) this.direction = false;
      this.modulo = this.direction ? Math.floor(W / Math.floor(W / (this.modulo + 1)))
                                   : Math.floor(W / (Math.floor(W / this.modulo) + 1));
    },
  });

  def('Blink', {
    begin() { this.lit = false; repeating(this, 1 << 10); },
    handle() { if (this.tick) { this.tick = false; this.lit = !this.lit; display.fillFrame(this.lit); } },
  });

  // 打磚塊：磚塊 = 整面點亮後再畫上時間；球打掉像素，每分鐘換新時間
  def('Breakout', {
    begin() {
      display.fillFrame(false);
      for (let c = 0; c <= W - 4; c++) display.fillColumn(c, true);
      this.hour = 24; this.minute = 60;
      this.paddleY = random(1, H - 1);
      display.drawLineVertical(W - 1, this.paddleY - 1, this.paddleY + 1, true);
      this.deg = random(150, 211);
      this.xDec = this.x = W - 2;
      this.yDec = this.y = this.paddleY;
      display.setPixel(this.x, this.y, true);
      this.startAlarm();
    },
    startAlarm() {
      const rad = this.deg * DEG_TO_RAD;
      alarm(this, (1 << 16) / Math.max(0.01, Math.max(Math.abs(Math.cos(rad)), Math.abs(Math.sin(rad)))) / 1000);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      if (this.x === W - 2) {
        const t = inputs.now();
        if (this.minute !== t.getMinutes() || this.hour !== t.getHours()) {
          this.hour = t.getHours(); this.minute = t.getMinutes();
          const text = new Text(`${pad2(this.hour)}:${pad2(this.minute)}`, KORTLINJE);
          text.draw(0, Math.floor((H - text.height) / 2));
        }
      }
      const rad = this.deg * DEG_TO_RAD;
      const dx = Math.cos(rad), dy = -Math.sin(rad);
      const mc = Math.max(Math.abs(dx), Math.abs(dy));
      const nextX = clamp(lround(this.xDec + dx / mc), 0, W - 1);
      const nextY = clamp(lround(this.yDec + dy / mc), 0, H - 1);
      const invX = () => { this.deg = this.deg >= 180 ? 540 - this.deg : 180 - this.deg; };
      if (this.x === 0 && this.deg >= 90 && this.deg < 270) invX();
      if ((this.y === 0 && this.deg < 180) || (this.y >= H - 1 && this.deg > 180)) this.deg = 360 - this.deg;
      if (nextX >= W - 1 && (this.deg < 90 || this.deg > 270)) {
        this.deg = random(150, 211);
      } else if ((nextX !== this.x || nextY !== this.y) && display.getPixel(nextX, nextY)) {
        display.setPixel(nextX, nextY, false);
        if (nextX === this.x) this.deg = 360 - this.deg;
        else invX();
      }
      const mr = this.deg * DEG_TO_RAD;
      const mdx = Math.cos(mr), mdy = -Math.sin(mr);
      const mmc = Math.max(Math.abs(mdx), Math.abs(mdy));
      display.setPixel(this.x, this.y, false);
      this.xDec = clamp(this.xDec + mdx / mmc, 0, W - 1);
      this.yDec = clamp(this.yDec + mdy / mmc, 0, H - 1);
      this.x = clamp(lround(this.xDec), 0, W - 1);
      this.y = clamp(lround(this.yDec), 0, H - 1);
      display.setPixel(this.x, this.y, true);
      const angle = Math.atan(Math.max(0, W - 2 - this.xDec) / Math.max(0.1, Math.abs(this.paddleY - this.yDec)));
      if (this.yDec < this.paddleY - 1 && angle < 1 && this.paddleY > 1) {
        display.setPixel(W - 1, this.paddleY + 1, false); this.paddleY--; display.setPixel(W - 1, this.paddleY - 1, true);
      } else if (this.yDec > this.paddleY + 1 && angle < 1 && this.paddleY < H - 2) {
        display.setPixel(W - 1, this.paddleY - 1, false); this.paddleY++; display.setPixel(W - 1, this.paddleY + 1, true);
      }
      this.startAlarm();
    },
  });

  def('Bright', { begin() { display.fillFrame(true); }, handle() {} });

  def('Circle', {
    begin() {
      this.cx = (W - 1) / 2; this.cy = (H - 1) / 2;
      this.maxRadius = Math.ceil(Math.hypot(this.cx, this.cy));
      this.lit = true; this.radius = 0;
      repeating(this, 1 << 6);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      let lit = this.lit;
      for (let r = this.radius; r <= this.maxRadius; r += 3) { display.drawEllipseOutline(this.cx, this.cy, r, lit); lit = !lit; }
      if (++this.radius > 3) { this.radius = 1; this.lit = !this.lit; }
    },
  });

  def('Clock', {
    begin() { this.pending = true; this.hour = 24; this.minute = 60; },
    handle() {
      const t = inputs.now();
      if (this.minute === t.getMinutes() && this.hour === t.getHours() && !this.pending) return;
      this.pending = false;
      this.hour = t.getHours(); this.minute = t.getMinutes();
      display.fillFrame(false);
      const d = KORTLINJE.arrays.digitZero_digitNine;
      const cx = W / 2, cy = H / 2;
      const h10 = Math.floor(this.hour / 10), m10 = Math.floor(this.minute / 10);
      drawBitmap(d[h10], h10 === 1 ? cx - 20 : cx - 21, Math.floor(cy) - 4);
      drawBitmap(d[this.hour % 10], cx - 12, Math.floor(cy) - 4);
      drawBitmap(KORTLINJE.arrays.colon, cx - 1, Math.floor(cy) - 3);
      drawBitmap(d[m10], m10 === 1 ? cx + 6 : cx + 5, Math.floor(cy) - 4);
      drawBitmap(d[this.minute % 10], cx + 14, Math.floor(cy) - 4);
    },
  });

  def('Countdown', {
    begin() { this.blink = 0; this.seconds = 0; this.minutes = 0; this.odd = false; this.epoch = inputs.countdownEpoch; },
    handle() {
      if (this.epoch !== inputs.countdownEpoch) { this.epoch = inputs.countdownEpoch; this.blink = 0; }
      const ms = this.epoch - inputs.now().getTime();
      const absMinutes = Math.trunc(ms / 60000);
      const absSeconds = Math.trunc((ms - absMinutes * 60000) / 1000);
      const relMinutes = clamp(absMinutes, 0, 99);
      const relSeconds = clamp(absMinutes > 99 ? 59 : absSeconds, 0, 59);
      if (relSeconds !== this.seconds || relMinutes !== this.minutes) {
        this.minutes = relMinutes; this.seconds = relSeconds;
        if (absSeconds >= 0 && absMinutes >= 0) {
          display.fillFrame(false);
          new Text(`${pad2(this.minutes)}:${pad2(this.seconds)}`, KORTLINJE).drawCentered();
          if (absSeconds === 0 && absMinutes === 0) { this.blink = 0xff; this.odd = true; }
        }
      } else if (this.blink !== 0 && this.odd === ((absSeconds & 1) !== 0)) {
        this.blink--; this.odd = !this.odd; display.invertFrame();
      }
    },
  });

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  def('Date', {
    begin() { this.pending = true; },
    handle() {
      const t = inputs.now();
      if (this.day === t.getDate() && this.month === t.getMonth() && !this.pending) return;
      this.pending = false; this.day = t.getDate(); this.month = t.getMonth();
      display.fillFrame(false);
      new Text(`${MONTHS[this.month]} ${this.day}`, KORTLINJE).drawCentered();
    },
  });

  def('Draw', {
    begin() { this.shown = null; },
    handle() {
      if (this.shown !== inputs.drawFrame) { this.shown = inputs.drawFrame; display.setFrameBytes(inputs.drawFrame); }
    },
  });

  // 以二進位顯示 Unix 時間：32 位元排成上下兩列、每列 4 組 4 位元，每個位元是 1×4 直條
  def('Epoch counter', {
    begin() { display.fillFrame(false); this.epoch = -1; },
    handle() {
      const e = Math.floor(inputs.now().getTime() / 1000);
      if (e === this.epoch) return;
      this.epoch = e;
      for (let i = 0; i < 32; i++) {
        const column = i % 16;
        const y = H - 4 - Math.floor(i / 16) * 5;
        display.drawLineVertical(W - 2 - column * 2 - Math.floor(column / 4) * 3, y, y + 3, ((e >>> i) & 1) !== 0);
      }
    },
  });

  def('Equalizer', {
    begin() {
      this.width = 3;
      this.bars = Array.from({ length: Math.floor(W / (this.width + 1)) }, () => [0, 0]);
      for (let x = this.width; x < W; x += this.width + 1) for (let y = 0; y < H; y++) display.setPixel(x, y, false);
      repeating(this, 1 << 4);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      this.bars.forEach((bar, idx) => {
        if (bar[1] === bar[0]) bar[1] = random(H);
        else if (random(1 << 3) === 0) {
          const minX = idx * (this.width + 1);
          if (bar[0] < bar[1]) { display.drawLineHorizontal(minX, this.width, bar[0], false); bar[0]++; }
          else if (bar[0] > bar[1]) bar[0]--;
          display.drawRectangleSolid(minX, this.width, bar[0], H - 1, true);
        }
      });
    },
  });

  def('Firework', {
    begin() { this.stage = 0; this.rocketY = H; this.radius = 0; this.maxRadius = 1; this.rocketX = 0; },
    handle() {
      if (this.stage === 1) {
        if (!this.tick) return;
        this.tick = false;
        if (this.rocketY < H) display.setPixel(this.rocketX, this.rocketY, false);
        this.rocketY--;
        display.setPixel(this.rocketX, this.rocketY, true);
        if (this.rocketY <= random(Math.floor(H / 2) + 1)) {
          this.radius = 0; this.maxRadius = random(1, Math.floor(H / 2) + 1); this.stage = 2;
        }
        alarm(this, 1 << 7);
      } else if (this.stage === 2) {
        if (!this.tick) return;
        this.tick = false;
        if (this.radius < this.maxRadius) {
          this.radius++;
          display.drawEllipseSolid(this.rocketX, this.rocketY, this.radius, true);
          alarm(this, this.radius < this.maxRadius ? 1 << 8 : random(1 << 8, 1 << 11));
        } else {
          display.drawEllipseSolid(this.rocketX, this.rocketY, this.radius, false);
          this.stage = 0;
        }
      } else {
        if (this.tick) { this.tick = false; this.rocketX = random(W); this.rocketY = H; this.stage = 1; }
        alarm(this, random(1 << 8));   // 上游每次 handle 都重排，等於隨機等一段時間才發射
      }
    },
  });

  def('Game of Life', {
    begin() { this.active = 0; repeating(this, 1 << 8); },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      const grid = Array.from(display.frame, (v) => v === 1);
      for (let i = this.active; i < Math.floor(N / 16); i++) grid[random(1, W - 1) + random(1, H - 1) * W] = true;
      this.active = 0;
      for (let x = 0; x < W; x++)
        for (let y = 0; y < H; y++) {
          let count = 0;
          for (let _x = Math.max(0, x - 1); _x <= Math.min(x + 1, W - 1); _x++)
            for (let _y = Math.max(0, y - 1); _y <= Math.min(y + 1, H - 1); _y++)
              if ((_x !== x || _y !== y) && grid[_x + _y * W]) count++;
          const lit = grid[x + y * W];
          const next = count === 3 || (lit && count === 2);
          display.setPixel(x, y, next);
          if (!lit && next && this.active !== 0xff) this.active++;
        }
    },
  });

  def('Glitter', {
    begin() {},
    handle() { const i = random(N); display.setPixel(i, !display.getPixel(i)); },
  });

  def('Humidity', {
    begin() { this.shown = null; },
    handle() {
      if (this.shown === inputs.humidity) return;
      this.shown = inputs.humidity;
      display.fillFrame(false);
      new Text(`${Math.round(inputs.humidity)}%`, KORTLINJE).drawCentered();
    },
  });

  def('Leaf fall', {
    begin() {
      display.fillFrame(false);
      this.leaves = Array.from({ length: Math.floor(N / 20) }, () => ({ x: 0, y: 0 }));
      for (const leaf of this.leaves) {
        do { leaf.x = random(W); leaf.y = random(H); } while (display.getPixel(leaf.x, leaf.y));
        display.setPixel(leaf.x, leaf.y, true);
      }
      repeating(this, 1 << 6);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      for (const leaf of this.leaves) {
        if (random(1 << 3) !== 0) continue;
        if (leaf.y >= H - 1) {
          display.setPixel(leaf.x, leaf.y, false);
          leaf.y = 0;
          do { leaf.x = random(W); } while (display.getPixel(leaf.x, leaf.y));
          display.setPixel(leaf.x, leaf.y, true);
        } else {
          let nx = leaf.x, ny = leaf.y;
          const dir = random(1 << 2);
          if (dir === 0 && leaf.x !== 0) nx--;
          else if (dir === 1 && leaf.x < W - 1) nx++;
          else ny++;
          if (!display.getPixel(nx, ny)) {
            display.setPixel(leaf.x, leaf.y, false);
            leaf.x = nx; leaf.y = ny;
            display.setPixel(leaf.x, leaf.y, true);
          }
        }
      }
    },
  });

  def('Lines', {
    begin() { this.x = 0; repeating(this, 1 << 8); },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      let lit = this.x < 2;
      for (let col = this.x & 1; col < W; col += 2) { display.fillColumn(col, lit); lit = !lit; }
      this.x = (this.x + 1) & 3;
    },
  });

  def('Noise', {
    begin() { this.dots = new Array(Math.floor(N / 9)).fill(0); this.it = 0; repeating(this, 5); },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      display.setPixel(this.dots[this.it], false);
      this.dots[this.it] = random(N);
      display.setPixel(this.dots[this.it], true);
      if (++this.it === this.dots.length) this.it = 0;
    },
  });

  def('Ping-pong', {
    begin() {
      display.fillFrame(false);
      this.paddleL = this.paddleR = random(1, H - 1);
      display.drawLineVertical(0, this.paddleL - 1, this.paddleL + 1, true);
      display.drawLineVertical(W - 1, this.paddleR - 1, this.paddleR + 1, true);
      this.xDec = this.x = W - 2;
      this.yDec = this.y = this.paddleR;
      this.deg = random(150, 211);
      display.setPixel(this.x, this.y, true);
      this.startAlarm();
    },
    startAlarm() {
      const rad = this.deg * DEG_TO_RAD;
      alarm(this, (1 << 15) / Math.max(0.01, Math.max(Math.abs(Math.cos(rad)), Math.abs(Math.sin(rad)))) / 1000);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      if (this.xDec <= 1 && this.deg >= 90 && this.deg < 270) this.deg = (random(60, 121) + 270) % 360;
      else if (this.xDec >= W - 2 && (this.deg < 90 || this.deg >= 270)) this.deg = random(150, 211);
      if (this.xDec <= 0 || this.xDec >= W - 1) {
        this.deg = this.deg >= 180 ? 540 - this.deg : 180 - this.deg;
        this.xDec = clamp(this.xDec, 0, W - 1);
      }
      if (this.yDec <= 0 || this.yDec >= H - 1) {
        this.deg = 360 - this.deg;
        this.yDec = clamp(this.yDec, 0, H - 1);
      }
      const rad = this.deg * DEG_TO_RAD;
      const dx = Math.cos(rad), dy = -Math.sin(rad);
      const mc = Math.max(Math.abs(dx), Math.abs(dy));
      display.setPixel(this.x, this.y, false);
      this.xDec += dx / mc; this.yDec += dy / mc;
      this.x = clamp(lround(this.xDec), 0, W - 1);
      this.y = clamp(lround(this.yDec), 0, H - 1);
      display.setPixel(this.x, this.y, true);
      const lRad = Math.atan((this.xDec - 1) / Math.max(0.1, Math.abs(this.paddleL - this.yDec)));
      const rRad = Math.atan((W - 2 - this.xDec) / Math.max(0.1, Math.abs(this.paddleR - this.yDec)));
      if (this.yDec > this.paddleL + 1 && lRad < 1.3 && this.paddleL < H - 2) {
        display.setPixel(0, this.paddleL - 1, false); this.paddleL++; display.setPixel(0, this.paddleL + 1, true);
      } else if (this.yDec < this.paddleL - 1 && lRad < 1.3 && this.paddleL > 1) {
        display.setPixel(0, this.paddleL + 1, false); this.paddleL--; display.setPixel(0, this.paddleL - 1, true);
      }
      if (this.yDec > this.paddleR + 1 && rRad < 1.3 && this.paddleR < H - 2) {
        display.setPixel(W - 1, this.paddleR - 1, false); this.paddleR++; display.setPixel(W - 1, this.paddleR + 1, true);
      } else if (this.yDec < this.paddleR - 1 && rRad < 1.3 && this.paddleR > 1) {
        display.setPixel(W - 1, this.paddleR + 1, false); this.paddleR--; display.setPixel(W - 1, this.paddleR - 1, true);
      }
      this.startAlarm();
    },
  });

  def('Rain', {
    begin() {
      this.drops = Array.from({ length: Math.floor(W / 4) }, () => ({ x: 0, y: H, length: 0, delay: 1, ticks: 0 }));
      repeating(this, 1 << 4);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      for (const drop of this.drops) {
        if (++drop.ticks !== drop.delay) continue;
        drop.ticks = 0;
        if (drop.y >= H + drop.length - 1) {
          const nx = random(W);
          if (!this.drops.some((d) => d.x === nx)) drop.x = nx;
          drop.y = 0; drop.length = random(2, 5); drop.delay = random(3, 12);
        } else drop.y++;
        if (drop.y >= drop.length) display.setPixel(drop.x, drop.y - drop.length, false);
        if (drop.y < H) display.setPixel(drop.x, drop.y, true);
      }
    },
  });

  def('Scan', {
    begin() { this.x = 0; repeating(this, 1 << 6); },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      if (this.x < W) display.fillColumn(this.x, true);
      if (this.x >= 2) display.fillColumn(this.x - 2, false);
      if (++this.x >= W + 2) this.x = 0;
    },
  });

  // 貪食蛇：自己用 BFS 找路吃果實、無限循環；死掉後閃爍、由尾巴消失再重來
  def('Snake', {
    begin() {
      display.fillFrame(false);
      this.snake = []; this.occupied = new Uint8Array(N);
      this.target = random(N); this.stage = 'READY'; this.blinkCount = 0;
      repeating(this, 1 << 7);
    },
    head() { return this.snake[this.snake.length - 1]; },
    push(p) { if (this.snake.length >= N) return false; this.snake.push(p); this.occupied[p] = 1; return true; },
    popFront() { const p = this.snake.shift(); this.occupied[p] = 0; return p; },
    setTarget() {
      const free = [];
      for (let i = 0; i < N; i++) if (!this.occupied[i]) free.push(i);
      if (!free.length) { this.blinkCount = 0; this.stage = 'DEATH'; return; }
      this.target = free[random(free.length)];
      display.setPixel(this.target, true);
    },
    neighbors(p) {
      const out = [];
      if (p % W !== 0) out.push(p - 1);
      if (p % W < W - 1) out.push(p + 1);
      if (Math.floor(p / W) > 0) out.push(p - W);
      if (Math.floor(p / W) < H - 1) out.push(p + W);
      return out;
    },
    findStep() {
      const start = this.head();
      const from = new Int32Array(N), visited = new Uint8Array(N);
      const frontier = [start]; from[start] = start; visited[start] = 1;
      for (let qi = 0; qi < frontier.length; qi++) {
        const cur = frontier[qi];
        if (cur === this.target) { let s = this.target; while (from[s] !== start) s = from[s]; return s; }
        for (const n of this.neighbors(cur)) {
          if (visited[n] || this.occupied[n]) continue;
          visited[n] = 1; from[n] = cur; frontier.push(n);
        }
      }
      // 找不到路：往離果實最近的空格走
      let best = null, bestD = Infinity;
      for (const n of this.neighbors(start)) {
        if (this.occupied[n]) continue;
        const d = Math.abs((n % W) - (this.target % W)) + Math.abs(Math.floor(n / W) - Math.floor(this.target / W));
        if (d < bestD) { best = n; bestD = d; }
      }
      return best;
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      if (this.stage === 'READY') {
        this.snake = []; this.occupied.fill(0);
        this.push(random(N));
        display.setPixel(this.head(), true);
        this.setTarget();
        this.stage = 'MOVE';
      } else if (this.stage === 'MOVE') {
        const step = this.findStep();
        if (step === null || !this.push(step)) { this.blinkCount = 0; this.stage = 'DEATH'; return; }
        if (this.head() === this.target) { display.setPixel(this.target, true); this.setTarget(); }
        else { for (const p of this.snake) display.setPixel(p, true); display.setPixel(this.popFront(), false); }
      } else if (this.stage === 'DEATH') {
        const lit = (this.blinkCount & 2) !== 0;
        for (const p of this.snake) display.setPixel(p, lit);
        if (++this.blinkCount >= 16) this.stage = 'REMOVE';
      } else {
        if (this.snake.length) display.setPixel(this.popFront(), false);
        else { display.setPixel(this.target, false); this.stage = 'READY'; }
      }
    },
  });

  def('Stars', {
    begin() {
      display.fillFrame(false);
      this.stars = Array.from({ length: Math.floor(N / 16) }, () => ({ idx: 0, lit: false, delay: 0 }));
      repeating(this, 1 << 6);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      for (const s of this.stars) {
        if (s.delay !== 0) s.delay--;
        else if (s.lit) { display.setPixel(s.idx, false); s.lit = false; s.delay = random(1 << 10) & 0xff; }
        else {
          do { s.idx = random(N); } while (display.getPixel(s.idx));
          display.setPixel(s.idx, true); s.lit = true; s.delay = random(1 << 12) & 0xff;   // 上游存進 uint8_t，會截斷
        }
      }
    },
  });

  def('Stream', {
    begin() { this.shown = null; },
    handle() { if (inputs.streamFrame && inputs.streamFrame !== this.shown) { this.shown = inputs.streamFrame; display.setFrameBytes(this.shown); } },
  });

  def('Temperature', {
    begin() { this.shown = null; },
    handle() {
      if (this.shown === inputs.temperature) return;
      this.shown = inputs.temperature;
      display.fillFrame(false);
      new Text(`${inputs.temperature.toFixed(1)}°C`, KORTLINJE).drawCentered();
    },
  });

  def('Ticker', {
    begin() { this.key = null; repeating(this, 1 << 7); },
    handle() {
      const key = inputs.tickerMessage + '\u0000' + inputs.tickerFont;
      if (key !== this.key) {
        this.key = key;
        this.text = new Text(inputs.tickerMessage, FONTS[inputs.tickerFont] || FONTS.Small);
        this.offsetX = W;
        this.offsetY = Math.floor((H - this.text.height) / 2);
        this.tick = false;
        return;
      }
      if (!this.tick || this.text.width <= 0) return;
      this.tick = false;
      if (this.text.width + this.offsetX < 0) this.offsetX = W;
      display.fillFrame(false);
      this.text.draw(this.offsetX, this.offsetY);
      this.offsetX--;
    },
  });

  def('Waveform', {
    begin() {
      const cy = (H - 1) / 2;
      Object.assign(this, { centerY: cy, ampDrift: cy * 0.28, baseAmp: cy * 0.72, baseFreq: 0.26, freqDrift: 0.1 });
      this.wavePhase = random(360) * DEG_TO_RAD;
      this.ampPhase = random(360) * DEG_TO_RAD;
      this.freqPhase = random(360) * DEG_TO_RAD;
      for (let x = 0; x < W; x++) this.renderColumn(x);
      repeating(this, 1 << 6);
    },
    wrap(p) { return p >= 2 * Math.PI ? p - 2 * Math.PI : p; },
    renderColumn(x) {
      const amp = this.baseAmp + this.ampDrift * Math.sin(this.ampPhase);
      const freq = this.baseFreq + this.freqDrift * Math.sin(this.freqPhase);
      display.setPixel(x, clamp(lround(this.centerY + amp * Math.sin(this.wavePhase)), 0, H - 1), true);
      this.wavePhase = this.wrap(this.wavePhase + freq);
      this.ampPhase = this.wrap(this.ampPhase + 0.053);
      this.freqPhase = this.wrap(this.freqPhase + 0.037);
    },
    handle() {
      if (!this.tick) return;
      this.tick = false;
      for (let x = 0; x < W - 1; x++) for (let y = 0; y < H; y++) display.setPixel(x, y, display.getPixel(x + 1, y));
      display.fillColumn(W - 1, false);
      this.renderColumn(W - 1);
    },
  });

  // 上游從 Open-Meteo / wttr.in / yr.no 抓天氣；這裡改由頁面輸入，不連網
  const WEATHER_ICONS = {
    CLEAR: [0b000111000, 0b011111110, 0b011111110, 0b111111111, 0b111111111, 0b111111111, 0b011111110, 0b011111110, 0b000111000],
    CLOUDY: [0b000001110000000, 0b000011001111000, 0b001110000000110, 0b011000000000011, 0b110001000000011, 0b011111111111110],
    CLOUDY_PARTLY: [0b000000000011100, 0b000000000111110, 0b000001110111110, 0b000011001111110, 0b001110000000111, 0b011000000000011, 0b110001000000011, 0b011111111111110],
    FOG: [0b000000111111111, 0b011111111000000, 0b000011111111111, 0b111111111000000, 0b000001111111100, 0b011111111100000],
    RAIN: [0b000001110000000, 0b000011001111000, 0b001110000000110, 0b011000000000011, 0b110001000000011, 0b011111111111110, 0b001001001001000, 0b001001001001000, 0b001001001001000],
    SNOW: [0b000001110000000, 0b000011001111000, 0b001110000000110, 0b011000000000011, 0b110001000000011, 0b011111111111110, 0b000100010001000, 0b010001000100010, 0b000100010001000],
    THUNDER: [0b000001110000000, 0b000011001111000, 0b001110000000110, 0b011000001000011, 0b110001010000011, 0b011110101111110, 0b000001111000000, 0b000000100000000, 0b000001000000000],
    WIND: [0b1011110000000, 0b1010001111000, 0b1110000000111, 0b1010001111000, 0b1011110000000, 0b1000000000000, 0b1000000000000, 0b1000000000000, 0b1000000000000],
  };
  def('Weather', {
    begin() { this.key = null; },
    handle() {
      const w = inputs.weather;
      const key = w.condition + '/' + w.temperature;
      if (key === this.key) return;
      this.key = key;
      const icon = WEATHER_ICONS[w.condition];
      const text = new Text(`${Math.round(w.temperature)}°`, KORTLINJE);
      const margin = Math.floor(Math.max(0, W - bitmapWidth(icon) - text.width) / 3);
      display.fillFrame(false);
      drawBitmap(icon, margin, Math.floor((H - icon.length) / 2));
      text.draw(W - text.width - margin - 1, Math.floor((H - text.height) / 2));
    },
  });

  const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  def('Weekday', {
    begin() { this.pending = true; },
    handle() {
      const d = inputs.now().getDay();
      if (d === this.weekday && !this.pending) return;
      this.pending = false; this.weekday = d;
      display.fillFrame(false);
      new Text(DAYS[d], KORTLINJE).drawCentered();
    },
  });

  // ---------- 執行器 ----------
  const runner = {
    current: null,
    name: null,
    select(name) {
      cancelAll();
      display.fillFrame(false);
      const impl = MODES[name];
      this.current = Object.assign(Object.create(impl), { tick: false, _alarm: null });
      this.name = name;
      this.current.begin();
    },
    // 推進 ms 毫秒（每 1 ms 觸發計時器並呼叫一次 handle）
    advance(ms) {
      if (!this.current) return;
      for (let i = 0; i < ms; i++) {
        sched.now += 1;
        fireTimers();
        this.current.handle();
      }
    },
  };

  const api = {
    W, H, display, inputs, runner, FONTS, Text,
    modeNames: Object.keys(MODES),
    weatherConditions: Object.keys(WEATHER_ICONS),
    setRandom(fn) { rng = fn; },
  };
  if (typeof module !== 'undefined') module.exports = api;
  else global.VIPNYTT = api;
})(typeof window !== 'undefined' ? window : globalThis);

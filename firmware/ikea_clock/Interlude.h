#pragma once
/**
 * 穿插動畫：時鐘畫面上每隔一段時間插播的短動畫與自動遊戲、上傳作品的播放、排程 (規格書「二、穿插動畫 / 自動遊戲」)
 *
 * 逐行移植自 simulator/interlude.js (唯一原始碼)；資料表由 simulator/tools/export_display.js 匯出成 DisplayData.h。
 * 亂數 (xorshift32) 與整數運算都與 JS 相同，tests/host/test_display.cpp 以相同種子逐像素比對。
 *
 * ⚠️ 移植注意：JS 依序 (由左到右) 計算參數，C++ 不保證；凡是一行裡呼叫多次亂數的地方都拆成依序的敘述。
 *    JS 的 Math.floor 對負數往下取整，C++ 整數除法往 0 取整，負數一律用 floorDiv。
 *
 * 下雨、落葉、生命遊戲、頻譜、波形、同心圓、雜訊、煙火參考 VIPnytt/Kortlinje 的同名模式
 * (https://github.com/VIPnytt/Kortlinje  MIT License, Copyright (c) 2026 Jan-Petter Gundersen)，依本專案的介面改寫。
 *
 * 用法 (主程式)：
 *   Interlude::Player player;  player.start(Interlude::RAIN, esp_random(), &monsterSprite);
 *   每圈：player.advance(dtMs, {clockBuf, minute}); player.render(buf, {clockBuf, minute}); if (player.done()) ...
 *   每秒：int code = Interlude::scheduleTick(cfg, sched, localSec, ctx, rng);  // -1 = 不播；< WORK_BASE = 動畫；否則作品
 */
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <vector>
#include "DisplayData.h"
#include "AlarmClips.h"

namespace Interlude {

static const int W = 42, H = 9, N = W * H;

enum Id : uint8_t {
  RAIN, LEAF, LIFE, EQUALIZER, WAVEFORM, CIRCLE, LINES, NOISE, FIREWORK, ECG, RIPPLE, TIMEFLOW, STACK, SNOW, CRUMBLE,
  MONSTER, METEOR, ELECTRIC, FIREFLY, SNAKE, PONG, ID_COUNT
};
static const int WORK_BASE = 1000;   // 排程清單裡的作品代碼 = WORK_BASE + 作品 id
static const int TICKER_BASE = 2000; // 排程清單裡的跑馬燈代碼 = TICKER_BASE + 跑馬燈 id
static const int ALARM_BASE = 3000;  // 鬧鐘主題當穿插的代碼 = ALARM_BASE + 主題編號 (0..12)
static const int ALARM_IL_COUNT = 13;
// 怪獸在時鐘模式下的提醒 (規格書第四節第 7 點)：不在穿插清單裡，由提醒規則插播
enum PetAnim { PET_CALL = 100 };   // 野生挑戰上門也播這一段 (作者 2026-11-18)

inline int idFromName(const char *s) {
  for (int i = 0; i < ID_COUNT; i++) if (strcmp(s, DisplayData::ANIM_IDS[i]) == 0) return i;
  return -1;
}

// ---------- 亂數：xorshift32 ----------
struct Rng {
  uint32_t s;
  explicit Rng(uint32_t seed = 0) : s(seed ? seed : 0x9e3779b9u) {}
  uint32_t next() { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return s; }
  int rand(int n) { return n > 0 ? (int)(next() % (uint32_t)n) : 0; }   // 0..n-1
  int range(int lo, int hi) { return lo + rand(hi - lo); }              // lo..hi-1
  bool chance(int n) { return rand(n) == 0; }
};

// ---------- 小工具 ----------
inline int at(int x, int y) { return y * W + x; }
inline bool inside(int x, int y) { return x >= 0 && x < W && y >= 0 && y < H; }
inline void set(uint8_t *f, int x, int y, uint8_t v = 1) { if (inside(x, y)) f[at(x, y)] = v; }
inline int get(const uint8_t *f, int x, int y) { return inside(x, y) ? f[at(x, y)] : 0; }
inline int sin8(int p) { return DisplayData::SIN[p & 255]; }
inline int isqrt(int v) { int r = (int)floor(sqrt((double)v)); while (r * r > v) r--; while ((r + 1) * (r + 1) <= v) r++; return r; }
inline int floorDiv(int a, int b) { int q = a / b; if ((a % b != 0) && ((a < 0) != (b < 0))) q--; return q; }   // = Math.floor(a / b)
inline int imin(int a, int b) { return a < b ? a : b; }
inline int imax(int a, int b) { return a > b ? a : b; }
inline int iabs(int a) { return a < 0 ? -a : a; }

// 怪獸造型：rows[f * h + r]，第 c 欄 = bit (w-1-c)，1 = 亮 (對應模擬器的 '#')
struct Sprite { uint8_t w, h, frames; const uint16_t *rows; };

// 由 MonsterSprites::Form 轉成 Sprite (body = 亮)。匯出時單幀造型會複製成兩幀，兩幀相同即視為單幀 (與模擬器的 frames.length 一致)。
// buf 至少 18 個 uint16_t，需在播放期間有效。
template <typename F> Sprite spriteFromForm(const F &f, uint16_t *buf) {
  const int h = f.h[0];
  bool same = f.h[0] == f.h[1];
  for (int r = 0; r < h; r++) if (f.body[0][r] != f.body[1][r]) same = false;
  const int frames = same ? 1 : 2;
  for (int k = 0; k < frames; k++) for (int r = 0; r < h; r++) buf[k * h + r] = f.body[k][r];
  return {f.w, (uint8_t)h, (uint8_t)frames, buf};
}

struct Input { const uint8_t *clock; int minute; };

struct Anim {
  uint16_t stepMs = 20, durationMs = 15000;
  bool done = false;
  virtual ~Anim() {}
  virtual void step(const Input &in) = 0;
  virtual void render(uint8_t *out, const Input &in) = 0;   // out 已清空
};

// ===================================================================== VIPnytt 來源

struct Rain : Anim {
  Rng &rng;
  struct Drop { int x, y, len, delay, ticks; } d[12];
  explicit Rain(Rng &r) : rng(r) {
    stepMs = 16; durationMs = 15000;
    for (auto &o : d) { o.x = rng.rand(W); o.y = H + 9; o.len = 2; o.delay = 1; o.ticks = 0; }
  }
  void step(const Input &) override {
    for (auto &o : d) {
      if (++o.ticks < o.delay) continue;
      o.ticks = 0;
      if (o.y - o.len >= H - 1) {
        const int nx = rng.rand(W);
        bool used = false;
        for (auto &p : d) if (p.x == nx) used = true;
        if (!used) o.x = nx;
        o.y = 0; o.len = rng.range(2, 5); o.delay = rng.range(3, 12);
      } else o.y++;
    }
  }
  void render(uint8_t *out, const Input &) override { for (auto &o : d) for (int k = 0; k < o.len; k++) set(out, o.x, o.y - k); }
};

struct Leaf : Anim {
  Rng &rng;
  struct L { int x, y; } l[18];
  explicit Leaf(Rng &r) : rng(r) {
    stepMs = 64; durationMs = 15000;
    for (auto &o : l) { o.x = rng.rand(W); o.y = -rng.rand(H); }
  }
  bool blocked(int x, int y, const L *self) const {
    if (y >= H) return true;
    for (auto &o : l) if (&o != self && o.x == x && o.y == y) return true;
    return false;
  }
  void step(const Input &) override {
    for (auto &o : l) {
      if (!rng.chance(3)) continue;
      if (o.y >= H - 1 || (o.y >= 0 && blocked(o.x, o.y + 1, &o) && blocked(o.x - 1, o.y + 1, &o) && blocked(o.x + 1, o.y + 1, &o))) {
        if (rng.chance(6)) { o.x = rng.rand(W); o.y = 0; }
        continue;
      }
      int nx = o.x, ny = o.y;
      const int dir = rng.rand(4);
      if (dir == 0 && o.x > 0) nx--;
      else if (dir == 1 && o.x < W - 1) nx++;
      else ny++;
      if (!blocked(nx, ny, &o)) { o.x = nx; o.y = ny; }
    }
  }
  void render(uint8_t *out, const Input &) override { for (auto &o : l) set(out, o.x, o.y); }
};

inline void stampSeed(uint8_t *grid, int seed, int ox, int oy) {
  for (int i = 0; i < DisplayData::LIFE_SEED_LEN[seed]; i++)
    grid[((oy + DisplayData::LIFE_SEEDS[seed][i][1]) % H) * W + (ox + DisplayData::LIFE_SEEDS[seed][i][0]) % W] = 1;
}
inline uint32_t frameHash(const uint8_t *f) { uint32_t h = 0x811c9dc5u; for (int i = 0; i < N; i++) h = (h ^ f[i]) * 0x01000193u; return h; }   // FNV-1a

struct Life : Anim {
  Rng &rng;
  uint8_t grid[N] = {};
  uint32_t history[12];
  int hlen = 0, hold = 4;
  bool reseeded = false, generated = false;
  explicit Life(Rng &r) : rng(r) {
    stepMs = 180; durationMs = 15000;
    const int seeds = rng.range(2, 4);
    for (int k = 0; k < seeds; k++) {
      const int s = rng.rand(4);
      const int ox = (k * W) / seeds + rng.rand(W / seeds - 7);
      const int oy = rng.rand(H - 3);
      stampSeed(grid, s, ox, oy);
    }
  }
  void step(const Input &) override {
    generated = false;
    if (hold > 0) { hold--; return; }
    generated = true;
    uint8_t next[N];
    int pop = 0;
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      int n = 0;
      for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) if ((dx || dy) && grid[((y + dy + H) % H) * W + (x + dx + W) % W]) n++;
      const uint8_t v = (n == 3 || (grid[at(x, y)] && n == 2)) ? 1 : 0;
      next[at(x, y)] = v; pop += v;
    }
    memcpy(grid, next, N);
    const uint32_t h = frameHash(grid);
    reseeded = false;
    bool seen = false;
    for (int i = 0; i < hlen; i++) if (history[i] == h) seen = true;
    if (pop < 8 || seen) {
      const int ox = rng.rand(W);
      const int oy = rng.rand(H);
      stampSeed(grid, 0, ox, oy);
      hlen = 0;
      reseeded = true;
    } else {
      if (hlen == 12) { memmove(history, history + 1, 11 * sizeof(uint32_t)); hlen = 11; }
      history[hlen++] = h;
    }
  }
  void render(uint8_t *out, const Input &) override { memcpy(out, grid, N); }
};

struct Equalizer : Anim {
  Rng &rng;
  struct B { int h, target; } b[10];
  explicit Equalizer(Rng &r) : rng(r) { stepMs = 16; durationMs = 12000; for (auto &o : b) { o.h = 0; o.target = rng.rand(H + 1); } }
  void step(const Input &) override {
    for (auto &o : b) {
      if (o.h == o.target) o.target = rng.rand(H + 1);
      else if (rng.chance(4)) o.h += o.h < o.target ? 1 : -1;
    }
  }
  void render(uint8_t *out, const Input &) override {
    for (int i = 0; i < 10; i++) for (int y = H - b[i].h; y < H; y++) for (int x = i * 4 + 1; x < i * 4 + 4; x++) set(out, x, y);
  }
};

struct Waveform : Anim {
  Rng &rng;
  int cols[W];
  int wave, amp, freq;
  explicit Waveform(Rng &r) : rng(r) {
    stepMs = 64; durationMs = 12000;
    wave = rng.rand(256); amp = rng.rand(256); freq = rng.rand(256);
    for (int x = 0; x < W; x++) cols[x] = column();
  }
  int column() {
    const int a = 288 + ((sin8(amp) * 112) >> 7);
    const int f = 17 + ((sin8(freq) * 6) >> 7);
    const int y = 4 + floorDiv(a * sin8(wave) + 6350, 12700);
    wave = (wave + f) & 255; amp = (amp + 2) & 255; freq = (freq + 1) & 255;
    return imax(0, imin(H - 1, y));
  }
  void step(const Input &) override { memmove(cols, cols + 1, (W - 1) * sizeof(int)); cols[W - 1] = column(); }
  void render(uint8_t *out, const Input &) override {
    for (int x = 0; x < W; x++) {
      const int y0 = cols[x], y1 = x ? cols[x - 1] : y0;
      for (int y = imin(y0, y1); y <= imax(y0, y1); y++) if (y == y0 || iabs(y - y0) < iabs(y - y1)) set(out, x, y);
    }
  }
};

struct Circle : Anim {
  int phase = 0;
  Circle() { stepMs = 90; durationMs = 12000; }
  void step(const Input &) override { phase = (phase + 1) % 6; }
  void render(uint8_t *out, const Input &) override {
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      const int dx = 2 * x - (W - 1), dy = 2 * y - (H - 1);
      const int r = isqrt(dx * dx + dy * dy) >> 1;
      if ((r - phase + 600) % 6 < 3) set(out, x, y);
    }
  }
};

struct Lines : Anim {
  int phase = 0;
  Lines() { stepMs = 100; durationMs = 12000; }
  void step(const Input &) override { phase = (phase + 1) % 6; }
  void render(uint8_t *out, const Input &) override { for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) if ((x + y + phase) % 6 < 3) set(out, x, y); }
};

struct Noise : Anim {
  Rng &rng;
  int dots[N / 9];
  int it = 0;
  explicit Noise(Rng &r) : rng(r) { stepMs = 20; durationMs = 10000; for (auto &d : dots) d = rng.rand(N); }
  void step(const Input &) override { for (int k = 0; k < 4; k++) { dots[it] = rng.rand(N); it = (it + 1) % (N / 9); } }
  void render(uint8_t *out, const Input &) override { for (int i : dots) out[i] = 1; }
};

// 煙火：4 種花型 —— 圓環、放射、菊花、星芒
enum FwType { FW_RING, FW_BURST, FW_CHRYS, FW_STAR };
inline int rdiv(int a, int b) { return floorDiv(2 * a + b, 2 * b); }   // 四捨五入的整數除法 (b > 0)
struct Firework : Anim {
  Rng &rng;
  struct Shell { int type, x, y, top, r, maxR, rays, phase, t, stage, seed; };
  std::vector<Shell> shells;
  int wait = 0;
  explicit Firework(Rng &r) : rng(r) { stepMs = 20; durationMs = 15000; }
  void step(const Input &) override {
    if (--wait <= 0 && shells.size() < 2) {
      Shell s;
      s.type = rng.rand(4);
      s.x = rng.range(8, W - 8); s.y = H; s.top = rng.range(2, 5); s.r = 0;
      s.maxR = s.type == FW_RING ? rng.range(2, 5) : rng.range(3, 6);
      s.rays = rng.chance(2) ? 8 : 12;
      s.phase = rng.rand(32); s.t = 0; s.stage = 0;
      s.seed = rng.rand(256);
      shells.push_back(s);
      wait = rng.range(30, 90);
    }
    for (auto &s : shells) {
      s.t++;
      if (s.stage == 0) { if (s.t % 3 == 0 && --s.y <= s.top) { s.stage = 1; s.t = 0; } }
      else if (s.stage == 1) { if (s.t % 4 == 0 && ++s.r >= s.maxR) { s.stage = 2; s.t = 0; } }
      else if (s.t >= 40) s.stage = 3;
    }
    for (int i = (int)shells.size() - 1; i >= 0; i--) if (shells[i].stage == 3) shells.erase(shells.begin() + i);
  }
  template <typename CB> void ring(int r, CB cb) {
    for (int dy = -r; dy <= r; dy++) for (int dx = -2 * r; dx <= 2 * r; dx++) if (((isqrt(dx * dx + 4 * dy * dy) + 1) >> 1) == r) cb(dx, dy);
  }
  template <typename CB> void raysOf(const Shell &s, int from, int to, CB cb) {
    for (int k = 0; k < s.rays; k++) {
      const int a = s.phase + (k * 256) / s.rays;
      for (int rr = imax(1, from); rr <= to; rr++) cb(rdiv(2 * rr * sin8(a + 64), 127), rdiv(rr * sin8(a), 127));
    }
  }
  void render(uint8_t *out, const Input &) override {
    for (const auto &s : shells) {
      if (s.stage == 0) { set(out, s.x, s.y); if (s.t & 2) set(out, s.x, s.y + 1); continue; }
      const bool fading = s.stage == 2;
      const int fall = fading ? s.t >> 3 : 0, keep = 40 - (fading ? s.t : 0);
      auto alive = [&](int dx, int dy) { return !fading || ((dx * 37 + dy * 11 + s.seed) & 63) < keep + 24; };
      auto p = [&](int dx, int dy) { set(out, s.x + dx, s.y + dy + fall); };
      const int r = fading ? s.maxR : s.r;
      if (s.type == FW_RING) ring(r, [&](int dx, int dy) { if (alive(dx, dy)) p(dx, dy); });
      else if (s.type == FW_BURST) raysOf(s, r - 1, r, [&](int dx, int dy) { if (alive(dx, dy)) p(dx, dy); });
      else if (s.type == FW_CHRYS) raysOf(s, fading ? r - 1 : 1, r, [&](int dx, int dy) { if (alive(dx, dy)) p(dx, dy); });
      else raysOf(s, r, r, [&](int dx, int dy) { if (alive(dx, dy)) { p(dx, dy); if (!fading) set(out, s.x + (dx >> 1), s.y + (dy >> 1)); } });
      if (!fading && s.r <= 1) set(out, s.x, s.y);
    }
  }
};

// ===================================================================== 作者提案

struct Ecg : Anim {
  Rng &rng;
  static const int BASE = 5, BEAT = sizeof(DisplayData::ECG_BEAT);
  int cols[W], pos = 0, rest;
  explicit Ecg(Rng &r) : rng(r) { stepMs = 30; durationMs = 12000; for (int &c : cols) c = BASE; rest = rng.range(8, 16); }
  void step(const Input &) override {
    int y = BASE;
    if (pos < BEAT) y = BASE + DisplayData::ECG_BEAT[pos];
    if (++pos >= BEAT + rest) { pos = 0; rest = rng.range(8, 16); }
    memmove(cols, cols + 1, (W - 1) * sizeof(int)); cols[W - 1] = y;
  }
  void render(uint8_t *out, const Input &) override {
    for (int x = 0; x < W; x++) {
      const int y0 = cols[x], y1 = x ? cols[x - 1] : y0;
      for (int y = imin(y0, y1); y <= imax(y0, y1); y++) set(out, x, y);
    }
  }
};

struct Ripple : Anim {
  Rng &rng;
  int32_t a[N] = {}, b[N] = {}, c[N] = {};
  int32_t *cur = a, *prev = b, *spare = c;
  int wait = 3;
  explicit Ripple(Rng &r) : rng(r) { stepMs = 40; durationMs = 15000; }
  int32_t g(const int32_t *v, int x, int y) const { return inside(x, y) ? v[at(x, y)] : 0; }
  void step(const Input &) override {
    if (--wait <= 0) {
      const int x = rng.range(3, W - 3);
      const int y = rng.range(2, H - 2);
      cur[at(x, y)] += 1600;
      cur[at(x + 1, y)] += 800; cur[at(x - 1, y)] += 800; cur[at(x, y + 1)] += 800; cur[at(x, y - 1)] += 800;
      wait = rng.range(45, 100);
    }
    int32_t *next = spare;
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      const int32_t v0 = cur[at(x, y)];
      const int32_t lap = g(cur, x - 1, y) + g(cur, x + 1, y) + g(cur, x, y - 1) + g(cur, x, y + 1) - 4 * v0;
      int32_t v = 2 * v0 - prev[at(x, y)] + (lap >> 2);
      v -= v >> 5;
      next[at(x, y)] = v;
    }
    spare = prev; prev = cur; cur = next;
  }
  void render(uint8_t *out, const Input &) override { for (int i = 0; i < N; i++) if (cur[i] > 90) out[i] = 1; }
};

struct Timeflow : Anim {
  Rng &rng;
  struct S { int speed, len, y, x; } s[14];
  int t = 0;
  void spawn(S &o, bool anywhere) {
    o.speed = rng.range(8, 40);
    o.len = 1 + (o.speed >> 3);
    o.y = rng.rand(H);
    o.x = (anywhere ? rng.rand(W) : W + rng.rand(20)) * 16;
  }
  explicit Timeflow(Rng &r) : rng(r) { stepMs = 20; durationMs = 12000; for (auto &o : s) spawn(o, true); }
  void step(const Input &) override {
    t++;
    const int boost = 16 + imin(32, t >> 4);
    for (auto &o : s) { o.x -= (o.speed * boost) >> 4; if ((o.x >> 4) + o.len * (boost >> 4) < 0) spawn(o, false); }
  }
  void render(uint8_t *out, const Input &) override {
    const int stretch = 1 + imin(2, t >> 8);
    for (auto &o : s) for (int k = 0; k < o.len * stretch; k++) set(out, (o.x >> 4) + k, o.y);
  }
};

struct Stack : Anim {
  static const int BW = 2, MAX = W / BW;
  int count = 0, x = W, hold = 0;
  Stack() { stepMs = 15; durationMs = 20000; }
  void step(const Input &) override {
    if (count >= MAX) { if (++hold > 60) done = true; return; }
    if (--x <= count * BW) { x = count * BW; count++; if (count < MAX) x = W; }
  }
  void render(uint8_t *out, const Input &) override {
    for (int i = 0; i < count; i++) for (int y = 0; y < H; y++) { set(out, i * BW, y); set(out, i * BW + 1, y); }
    if (count < MAX) for (int y = 0; y < H; y++) { set(out, x, y); set(out, x + 1, y); }
  }
};

// ===================================================================== Claude 提案

struct Snow : Anim {
  Rng &rng;
  uint8_t piled[N] = {};
  struct F { int x, y; };
  std::vector<F> flakes;
  int wait = 0;
  explicit Snow(Rng &r) : rng(r) { stepMs = 110; durationMs = 18000; }
  bool solid(int x, int y) const { return y >= H || get(piled, x, y); }
  void step(const Input &) override {
    if (--wait <= 0) { F f; f.x = rng.rand(W); f.y = 0; flakes.push_back(f); wait = rng.range(1, 4); }
    for (int i = (int)flakes.size() - 1; i >= 0; i--) {
      F &f = flakes[i];
      if (solid(f.x, f.y)) { flakes.erase(flakes.begin() + i); continue; }
      if (solid(f.x, f.y + 1)) { piled[at(f.x, f.y)] = 1; flakes.erase(flakes.begin() + i); continue; }
      const int drift = rng.rand(5);
      const int nx = drift == 0 ? f.x - 1 : drift == 1 ? f.x + 1 : f.x;
      if (nx >= 0 && nx < W && !solid(nx, f.y + 1)) f.x = nx;
      f.y++;
    }
  }
  void render(uint8_t *out, const Input &) override { memcpy(out, piled, N); for (auto &f : flakes) set(out, f.x, f.y); }
};

struct Crumble : Anim {
  Rng &rng;
  struct G { int x, y, delay, ty; };
  std::vector<G> grains;
  int stage = 0, t = 0;
  explicit Crumble(Rng &r) : rng(r) { stepMs = 60; durationMs = 15000; }
  void step(const Input &in) override {
    if (stage == 0) {
      grains.clear();
      for (int i = 0; i < N; i++) if (in.clock[i]) { G g; g.x = i % W; g.y = i / W; g.delay = rng.rand(20); g.ty = 0; grains.push_back(g); }
      stage = 1; t = 0;
      return;
    }
    t++;
    if (stage == 1) {
      int alive = 0;
      for (auto &g : grains) {
        if (g.delay > 0) { g.delay--; alive++; continue; }
        if (g.y < H) { g.y++; if (rng.chance(4)) g.x += rng.chance(2) ? 1 : -1; alive++; }
      }
      if (!alive) {
        grains.clear();
        for (int i = 0; i < N; i++) if (in.clock[i]) { G g; g.x = i % W; g.ty = i / W; g.y = g.ty - H - rng.rand(10); g.delay = 0; grains.push_back(g); }
        stage = 2;
      }
    } else if (stage == 2) {
      int moving = 0;
      for (auto &g : grains) if (g.y < g.ty) { g.y++; moving++; }
      if (!moving) done = true;
    }
  }
  void render(uint8_t *out, const Input &in) override {
    if (stage == 0) { memcpy(out, in.clock, N); return; }
    for (auto &g : grains) set(out, g.x, g.y);
  }
};

struct Monster : Anim {
  Rng &rng;
  Sprite sp;
  int dir, x, t = 0, w;
  Monster(Rng &r, const Sprite &s) : rng(r), sp(s) {
    stepMs = 150; durationMs = 20000; w = sp.w;
    dir = rng.chance(2) ? 1 : -1;
    x = dir > 0 ? -w - 1 : W + 1;
  }
  void step(const Input &) override { x += dir; t++; if ((dir > 0 && x > W) || (dir < 0 && x < -w - 1)) done = true; }
  void render(uint8_t *out, const Input &in) override {
    memcpy(out, in.clock, N);
    const uint16_t *rows = sp.rows + (t % sp.frames) * sp.h;
    const int h = sp.h, y0 = H - h - ((sp.frames == 1 && t % 2) ? 1 : 0);
    for (int r = 0; r < H; r++) { set(out, x - 1, r, 0); set(out, x + w, r, 0); }
    for (int r = 0; r < H; r++) for (int c = 0; c < w; c++) set(out, x + c, r, 0);
    for (int r = 0; r < h; r++) for (int c = 0; c < w; c++) {
      const int cx = dir > 0 ? x + (w - 1 - c) : x + c;
      if (rows[r] & (1u << (w - 1 - c))) set(out, cx, y0 + r);
    }
  }
};

struct Meteor : Anim {
  Rng &rng;
  struct Star { int x, y, tw; } stars[8];
  struct M { int x, y, t; };
  std::vector<M> meteors;
  int wait = 5, tick = 0;
  explicit Meteor(Rng &r) : rng(r) {
    stepMs = 30; durationMs = 12000;
    for (auto &s : stars) { s.x = rng.rand(W); s.y = rng.rand(H); s.tw = rng.rand(40); }
  }
  void step(const Input &) override {
    tick++;
    if (--wait <= 0) { M m; m.x = rng.range(10, W + 8); m.y = -1; m.t = 0; meteors.push_back(m); wait = rng.range(15, 50); }
    for (auto &m : meteors) { m.x--; m.t++; if (m.t % 2 == 0) m.y++; }
    for (int i = (int)meteors.size() - 1; i >= 0; i--) if (meteors[i].x < -6 || meteors[i].y > H + 2) meteors.erase(meteors.begin() + i);
  }
  void render(uint8_t *out, const Input &) override {
    for (auto &s : stars) if ((s.tw + tick) % 40) set(out, s.x, s.y);
    for (auto &m : meteors) for (int k = 0; k < 4; k++) set(out, m.x + k, m.y - ((m.t % 2 + k) >> 1));
  }
};

struct Electric : Anim {
  Rng &rng;
  int arcs[2][W];
  int nArcs = 0, hold = 0, dark = 0;
  int branch[6][2], nBranch = 0;
  explicit Electric(Rng &r) : rng(r) { stepMs = 50; durationMs = 12000; }
  void bolt(int *ys, int y0) {
    ys[0] = y0;
    for (int x = 1; x < W; x++) {
      int y = ys[x - 1] + rng.range(-1, 2);
      const int pull = 4 - y;
      if ((x < 4 || x > W - 5) && pull) y += pull > 0 ? 1 : -1;
      ys[x] = imax(0, imin(H - 1, y));
    }
  }
  void fire() {
    bolt(arcs[0], 4); nArcs = 1; nBranch = 0;
    if (rng.chance(3)) { bolt(arcs[1], 4); nArcs = 2; }
    if (rng.chance(2)) {
      const int x0 = rng.range(8, W - 8);
      const int dir = rng.chance(2) ? 1 : -1;
      const int len = rng.range(3, 7);
      int y = arcs[0][x0];
      for (int k = 0; k < len; k++) { y += dir * (rng.chance(3) ? 0 : 1); branch[k][0] = x0 + k; branch[k][1] = y; }
      nBranch = len;
    }
    hold = rng.range(1, 4);
  }
  void step(const Input &) override {
    if (dark > 0) { dark--; if (!dark) fire(); return; }
    if (--hold <= 0) { if (rng.chance(4)) { nArcs = 0; nBranch = 0; dark = rng.range(2, 8); } else fire(); }
  }
  void render(uint8_t *out, const Input &) override {
    for (int y = 2; y <= 6; y++) { set(out, 0, y); set(out, W - 1, y); }
    for (int a = 0; a < nArcs; a++) for (int x = 0; x < W; x++) {
      set(out, x, arcs[a][x]);
      if (x && iabs(arcs[a][x] - arcs[a][x - 1]) > 0) set(out, x, arcs[a][x - 1]);
    }
    for (int k = 0; k < nBranch; k++) set(out, branch[k][0], branch[k][1]);
  }
};

struct Firefly : Anim {
  Rng &rng;
  struct F { int x, y, vx, vy, on, off; } f[10];
  explicit Firefly(Rng &r) : rng(r) {
    stepMs = 40; durationMs = 15000;
    for (auto &o : f) { o.x = rng.rand(W) * 16; o.y = rng.rand(H) * 16; o.vx = 0; o.vy = 0; o.on = rng.range(10, 30); o.off = 0; }
  }
  void step(const Input &) override {
    for (auto &o : f) {
      if (rng.chance(10)) { o.vx = rng.range(-3, 4); o.vy = rng.range(-2, 3); }
      o.x = imax(0, imin((W - 1) * 16, o.x + o.vx));
      o.y = imax(0, imin((H - 1) * 16, o.y + o.vy));
      if (o.on > 0) { if (--o.on == 0) o.off = rng.range(8, 40); }
      else if (--o.off <= 0) o.on = rng.range(10, 25);
    }
  }
  void render(uint8_t *out, const Input &) override { for (auto &o : f) if (o.on > 0) set(out, o.x >> 4, o.y >> 4); }
};

// ===================================================================== 自動遊戲：有盡頭的無限

struct Snake : Anim {
  static const int MAX_LEN = 40, HUNGRY_STEPS = 400;
  Rng &rng;
  int sx[MAX_LEN + 2], sy[MAX_LEN + 2], len = 0;
  int fx = 0, fy = 0, hungry = 0, dying = 0, restarts = 0, eaten = 0, t = 0;
  static constexpr int DX[4] = {1, 0, -1, 0}, DY[4] = {0, 1, 0, -1};
  explicit Snake(Rng &r) : rng(r) { stepMs = 90; durationMs = 25000; reset(); }
  bool occupied(int x, int y, int upto) const { for (int i = 0; i < upto; i++) if (sx[i] == x && sy[i] == y) return true; return false; }
  void placeFood() { do { fx = rng.rand(W); fy = rng.rand(H); } while (occupied(fx, fy, len)); }
  void reset() {
    const int y = rng.range(2, H - 2);
    len = 4;
    for (int i = 0; i < 4; i++) { sx[i] = 20 - i; sy[i] = y; }
    hungry = 0; dying = 0; placeFood();
  }
  // 從 (x0,y0) 可到達的格數；身體前 nb 節視為障礙
  int flood(int x0, int y0, int nb) const {
    uint8_t seen[N] = {};
    int16_t q[N];
    int qh = 0, qt = 0, n = 0;
    q[qt++] = at(x0, y0); seen[at(x0, y0)] = 1;
    for (int i = 0; i < nb; i++) seen[at(sx[i], sy[i])] = 1;
    while (qh < qt) {
      const int c = q[qh++], x = c % W, y = c / W;
      n++;
      for (int d = 0; d < 4; d++) { const int nx = x + DX[d], ny = y + DY[d]; if (inside(nx, ny) && !seen[at(nx, ny)]) { seen[at(nx, ny)] = 1; q[qt++] = at(nx, ny); } }
    }
    return n;
  }
  int firstStepTo(int tx, int ty) const {
    int8_t prevDir[N];
    uint8_t seen[N] = {};
    memset(prevDir, -1, sizeof prevDir);
    for (int i = 0; i < len - 1; i++) seen[at(sx[i], sy[i])] = 1;
    const int hx = sx[0], hy = sy[0];
    int16_t q[N];
    int qh = 0, qt = 0;
    q[qt++] = at(hx, hy); seen[at(hx, hy)] = 1;
    while (qh < qt) {
      const int c = q[qh++], x = c % W, y = c / W;
      if (x == tx && y == ty) {
        int cx = x, cy = y, d = -1;
        while (cx != hx || cy != hy) { d = prevDir[at(cx, cy)]; cx -= DX[d]; cy -= DY[d]; }
        return d;
      }
      for (int d = 0; d < 4; d++) {
        const int nx = x + DX[d], ny = y + DY[d];
        if (inside(nx, ny) && !seen[at(nx, ny)]) { seen[at(nx, ny)] = 1; prevDir[at(nx, ny)] = d; q[qt++] = at(nx, ny); }
      }
    }
    return -1;
  }
  bool legal(int d) const { const int nx = sx[0] + DX[d], ny = sy[0] + DY[d]; return inside(nx, ny) && !occupied(nx, ny, len - 1); }
  int roomAfter(int d) const { return flood(sx[0] + DX[d], sy[0] + DY[d], len - 1); }
  void step(const Input &) override {
    t++;
    if (dying) { if (--dying == 0) { restarts++; reset(); } return; }
    int d = firstStepTo(fx, fy);
    if (d >= 0 && roomAfter(d) < len) d = -1;
    if (d < 0) { int best = -1; for (int k = 0; k < 4; k++) if (legal(k)) { const int r = roomAfter(k); if (r > best) { best = r; d = k; } } }
    if (d < 0 || !legal(d)) { dying = 12; return; }
    const int hx = sx[0] + DX[d], hy = sy[0] + DY[d];
    memmove(sx + 1, sx, len * sizeof(int)); memmove(sy + 1, sy, len * sizeof(int));
    sx[0] = hx; sy[0] = hy; len++;
    if (hx == fx && hy == fy) {
      eaten++; hungry = 0;
      if (len >= MAX_LEN) { dying = 12; return; }
      placeFood();
    } else { len--; if (++hungry > HUNGRY_STEPS) dying = 12; }
  }
  void render(uint8_t *out, const Input &) override {
    if (!dying || ((dying >> 1) & 1)) for (int i = 0; i < len; i++) set(out, sx[i], sy[i]);
    if (!dying && ((t >> 1) & 1)) set(out, fx, fy);
  }
};
constexpr int Snake::DX[4];
constexpr int Snake::DY[4];

struct Pong : Anim {
  static const int PH = 3;
  Rng &rng;
  int bx, by, dx, dy, rally, pause, points = 0;   // by 以半格為單位 (0..16)
  struct Pad { int x, top, target; } pads[2] = {{0, 3, 3}, {W - 1, 3, 3}};
  explicit Pong(Rng &r) : rng(r) { stepMs = 40; durationMs = 25000; serve(); }
  void serve() {
    static const int DYS[4] = {-2, -1, 1, 2};
    bx = 20 + rng.rand(2);
    by = 2 * rng.range(2, 7);
    dx = rng.chance(2) ? 1 : -1;
    dy = DYS[rng.rand(4)];
    rally = 0; pause = 15;
  }
  int predict(int towardX) const {
    int x = bx, y = by, vy = dy;
    for (int guard = 0; x != towardX && guard < 200; guard++) { x += dx; y += vy; if (y < 0) { y = -y; vy = -vy; } if (y > 16) { y = 32 - y; vy = -vy; } }
    return y >> 1;
  }
  void aim(Pad &p) {
    const bool miss = rally > 4 && rng.rand(30) < rally;
    const int err = miss ? (rng.chance(2) ? 3 : -3) : rng.range(-1, 2);
    p.target = imax(0, imin(H - PH, predict(p.x == 0 ? 1 : W - 2) - 1 + err));
  }
  void step(const Input &) override {
    for (auto &p : pads) if (p.top != p.target) p.top += p.top < p.target ? 1 : -1;
    if (pause) { if (--pause == 0) aim(pads[dx > 0 ? 1 : 0]); return; }
    bx += dx; by += dy;
    if (by < 0) { by = -by; dy = -dy; }
    if (by > 16) { by = 32 - by; dy = -dy; }
    Pad &p = dx < 0 ? pads[0] : pads[1];
    if ((dx < 0 && bx == 1) || (dx > 0 && bx == W - 2)) {
      const int off = (by >> 1) - p.top;
      if (off >= 0 && off < PH) {
        dx = -dx; dy = off == 0 ? -2 : off == PH - 1 ? 2 : (dy > 0 ? 1 : -1);
        rally++;
        aim(dx > 0 ? pads[1] : pads[0]);
        p.target = 3;
      }
    } else if (bx <= -1 || bx >= W) { points++; serve(); }
  }
  void render(uint8_t *out, const Input &) override {
    for (int y = 1; y < H; y += 2) { set(out, 20, y); set(out, 21, y); }
    for (auto &p : pads) for (int k = 0; k < PH; k++) set(out, p.x, p.top + k);
    if (!pause || ((pause >> 2) & 1)) set(out, bx, by >> 1);
  }
};

// ===================================================================== 怪獸提醒 (規格書第四節第 7 點)

// sick = 生病 (驚嘆號與 + 交替)
struct PetEnv { bool sick; };

inline void blitStr(uint8_t *out, const char *const *rows, int n, int x, int y) {
  for (int r = 0; r < n; r++) for (int c = 0; rows[r][c]; c++) if (rows[r][c] == '#') set(out, x + c, y + r);
}
static const char *const PET_BANG[5] = {"##", "##", "##", "..", "##"};   // 2x5 粗驚嘆號
static const char *const PET_PLUS[3] = {".#.", "###", ".#."};            // 3x3 生病提示
inline void blitSprite(uint8_t *out, const Sprite &sp, int frame, int x, int y) {
  const uint16_t *rows = sp.rows + frame * sp.h;
  for (int r = 0; r < sp.h; r++) for (int c = 0; c < sp.w; c++) if (rows[r] & (1u << (sp.w - 1 - c))) set(out, x + c, y + r);
}

// 怪獸提醒：時間照常顯示，怪獸走進來、停在中間約 2 秒、再走出去；頭旁閃驚嘆號 (生病時與 + 交替)
struct PetCall : Anim {
  Sprite sp;
  bool sick;
  int w, h, gw, center, dir, gx, t = 0, phase = 0, wait = 14;
  PetCall(Rng &rng, const Sprite &s, bool sk) : sp(s), sick(sk) {
    stepMs = 150; durationMs = 20000;
    w = sp.w; h = sp.h; gw = w + 4; center = floorDiv(W - gw, 2);
    dir = rng.chance(2) ? 1 : -1;
    gx = dir > 0 ? -gw - 2 : W + 2;
  }
  int iconX() const { return dir > 0 ? gx + w + 1 : gx; }
  int iconY() const { return imin(H - 5, H - h); }
  void step(const Input &) override {
    t++;
    if (phase == 1) { if (--wait <= 0) phase = 2; return; }
    gx += dir;
    if (phase == 0 && gx == center) phase = 1;
    if ((dir > 0 && gx > W) || (dir < 0 && gx < -gw - 1)) done = true;
  }
  void render(uint8_t *out, const Input &in) override {
    memcpy(out, in.clock, N);
    for (int r = 0; r < H; r++) for (int cx = gx - 1; cx <= gx + gw; cx++) set(out, cx, r, 0);
    const int mx = dir > 0 ? gx : gx + 4;
    const uint16_t *rows = sp.rows + (t % sp.frames) * h;
    const int y0 = H - h - ((sp.frames == 1 && t % 2 && phase != 1) ? 1 : 0);
    for (int r = 0; r < h; r++) for (int c = 0; c < w; c++) {
      const int cx = dir > 0 ? mx + (w - 1 - c) : mx + c;
      if (rows[r] & (1u << (w - 1 - c))) set(out, cx, y0 + r);
    }
    const int ph = (t / 2) % 4;
    if (ph < 2 || (ph == 2 && !sick)) blitStr(out, PET_BANG, 5, iconX(), iconY());
    else if (ph == 2) blitStr(out, PET_PLUS, 3, iconX(), iconY() + 1);
  }
};

// 提醒時機：每秒呼叫一次。需求出現 (或醒來時還在) 立即提醒，之後每 15 分鐘一次；不能播時保持「該播」，能播時立刻補
static const int PET_REMIND_SEC = 15 * 60;
struct PetReminder { bool has = false; int64_t nextAt = 0; };
struct PetCtx { bool need, sleeping, canPlay; };
inline bool petReminderTick(bool enabled, PetReminder &st, int64_t localSec, const PetCtx &ctx) {
  if (!enabled || !ctx.need || ctx.sleeping) { st.has = false; return false; }
  if (!st.has) { st.has = true; st.nextAt = localSec; }
  if (localSec < st.nextAt || !ctx.canPlay) return false;
  st.nextAt = localSec + PET_REMIND_SEC;
  return true;
}

// ===================================================================== 建立 / 播放器

inline Anim *make(int id, Rng &rng, const Sprite *monster, const PetEnv *pet = nullptr) {
  switch (id) {
    case RAIN: return new Rain(rng);
    case LEAF: return new Leaf(rng);
    case LIFE: return new Life(rng);
    case EQUALIZER: return new Equalizer(rng);
    case WAVEFORM: return new Waveform(rng);
    case CIRCLE: return new Circle();
    case LINES: return new Lines();
    case NOISE: return new Noise(rng);
    case FIREWORK: return new Firework(rng);
    case ECG: return new Ecg(rng);
    case RIPPLE: return new Ripple(rng);
    case TIMEFLOW: return new Timeflow(rng);
    case STACK: return new Stack();
    case SNOW: return new Snow(rng);
    case CRUMBLE: return new Crumble(rng);
    case MONSTER: return monster ? new Monster(rng, *monster) : nullptr;
    case METEOR: return new Meteor(rng);
    case ELECTRIC: return new Electric(rng);
    case FIREFLY: return new Firefly(rng);
    case SNAKE: return new Snake(rng);
    case PONG: return new Pong(rng);
    case PET_CALL: return monster ? new PetCall(rng, *monster, pet && pet->sick) : nullptr;
  }
  return nullptr;
}

// 一段穿插動畫的生命週期：固定步長推進，長度到或動畫自己結束即結束
class Player {
public:
  ~Player() { stop(); }
  bool start(int id, uint32_t seed, const Sprite *monster, const PetEnv *pet = nullptr) {
    stop();
    rng_ = Rng(seed);
    anim_ = make(id, rng_, monster, pet);
    acc_ = elapsed_ = 0; finished_ = false; id_ = id;
    return anim_ != nullptr;
  }
  void stop() { delete anim_; anim_ = nullptr; finished_ = true; }
  bool active() const { return anim_ != nullptr; }
  bool done() const { return finished_; }
  int id() const { return id_; }
  uint32_t elapsed() const { return elapsed_; }
  Anim *anim() { return anim_; }
  void advance(uint32_t ms, const Input &in) {
    if (!anim_) return;
    acc_ += ms;
    while (!finished_ && acc_ >= anim_->stepMs) {
      acc_ -= anim_->stepMs; elapsed_ += anim_->stepMs;
      anim_->step(in);
      if (anim_->done || elapsed_ >= anim_->durationMs) finished_ = true;
    }
  }
  void render(uint8_t *out, const Input &in) { memset(out, 0, N); if (anim_) anim_->render(out, in); }
private:
  Rng rng_;
  Anim *anim_ = nullptr;
  uint32_t acc_ = 0, elapsed_ = 0;
  bool finished_ = true;
  int id_ = -1;
};

// ---------- 作品 (網頁上傳的塗鴉 / 自訂動畫) ----------
// 每格 48 bytes：位元 idx = y*42+x 存在 byte idx>>3 的第 idx&7 位
static const int FRAME_BYTES = 48;
inline void unpackFrame(uint8_t *out, const uint8_t *bytes) { for (int i = 0; i < N; i++) out[i] = (bytes[i >> 3] >> (i & 7)) & 1; }
static const uint32_t WORK_MIN_MS = 8000, WORK_MAX_MS = 20000;
// 鬧鐘主題當穿插 (interlude.js createAlarmPlayer)：靜音；種子挑一段劇本播一輪，最後接反轉彩蛋。
// 畫格直接讀鬧鐘用的 AlarmClips (與模擬器 firmware_clips.js 同一份匯出資料)
class AlarmPlayer {
public:
  bool start(int theme, uint32_t seed) {
    active_ = false;
    if (theme < 0 || theme >= ALARM_IL_COUNT) return false;
    AlarmClips::Theme th;
    memcpy_P(&th, &AlarmClips::THEMES[theme], sizeof(th));
    Rng rng(seed);
    clip_ = rng.rand(th.clipCount);
    AlarmClips::Clip c;
    memcpy_P(&c, &th.clips[clip_], sizeof(c));
    AlarmClips::Dismiss d;
    memcpy_P(&d, &th.dismiss[c.dismiss], sizeof(d));
    part_[0] = c.steps; n_[0] = c.stepCount;
    part_[1] = d.steps; n_[1] = d.stepCount;
    duration_ = 0;
    for (int p = 0; p < 2; p++) for (int i = 0; i < n_[p]; i++) duration_ += step(p, i).ms;
    elapsed_ = 0;
    active_ = duration_ > 0;
    return active_;
  }
  void advance(uint32_t ms) { elapsed_ = elapsed_ + ms > duration_ ? duration_ : elapsed_ + ms; }
  bool done() const { return !active_ || elapsed_ >= duration_; }
  int clip() const { return clip_; }
  uint32_t duration() const { return duration_; }
  void render(uint8_t *out) const {
    if (!active_) return;
    uint32_t t = elapsed_ < duration_ ? elapsed_ : duration_ - 1;
    for (int p = 0; p < 2; p++) for (int i = 0; i < n_[p]; i++) {
      const AlarmClips::ClipStep s = step(p, i);
      if (t < s.ms) { draw(out, s.frame); return; }
      t -= s.ms;
    }
  }

private:
  const AlarmClips::ClipStep *part_[2] = {nullptr, nullptr};
  uint16_t n_[2] = {0, 0};
  int clip_ = 0;
  uint32_t duration_ = 0, elapsed_ = 0;
  bool active_ = false;
  AlarmClips::ClipStep step(int p, int i) const { AlarmClips::ClipStep s; memcpy_P(&s, &part_[p][i], sizeof(s)); return s; }
  static void draw(uint8_t *out, uint16_t frame) {
    uint8_t buf[54];
    AlarmClips::frameBytes(frame, buf);
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) out[y * W + x] = (buf[y * 6 + (x >> 3)] >> (7 - (x & 7))) & 1;
  }
};

class WorkPlayer {
public:
  // frames = n 格 × 48 bytes、delays = 每格毫秒；呼叫端保證資料在播放期間有效
  void start(const uint8_t *frames, const uint16_t *delays, int n) {
    frames_ = frames; delays_ = delays; n_ = n; elapsed_ = 0; loop_ = 0;
    for (int i = 0; i < n; i++) loop_ += delays[i];
    if (n == 1) duration_ = WORK_MIN_MS;
    else {
      uint32_t d = ((WORK_MIN_MS + loop_ - 1) / loop_) * loop_;      // ceil(8000 / loop) * loop
      if (d < WORK_MIN_MS) d = WORK_MIN_MS;
      duration_ = d < WORK_MAX_MS ? d : WORK_MAX_MS;
    }
  }
  bool done() const { return elapsed_ >= duration_; }
  uint32_t elapsed() const { return elapsed_; }
  void advance(uint32_t ms) { elapsed_ = elapsed_ + ms < duration_ ? elapsed_ + ms : duration_; }
  int frameIndexAt(uint32_t t) const {
    uint32_t r = t % loop_;
    for (int i = 0; i < n_; i++) { if (r < delays_[i]) return i; r -= delays_[i]; }
    return 0;
  }
  void render(uint8_t *out) const { unpackFrame(out, frames_ + FRAME_BYTES * (n_ == 1 ? 0 : frameIndexAt(elapsed_))); }
private:
  const uint8_t *frames_ = nullptr;
  const uint16_t *delays_ = nullptr;
  int n_ = 0;
  uint32_t loop_ = 1, elapsed_ = 0, duration_ = 0;
};

// ---------- 跑馬燈 (網頁轉好的點陣條) ----------
// 點陣條 w×h：位元 idx = y*w+x 存在 byte idx>>3 的第 idx&7 位；breaks = 每頁起始欄
enum TickerSpeed : uint8_t { TICKER_SLOW, TICKER_MID, TICKER_FAST };
static const uint16_t TICKER_HOLD[3] = {3000, 2000, 1200}, TICKER_PAN[3] = {200, 140, 90}, TICKER_COL[3] = {80, 50, 30};
static const uint32_t TICKER_PUSH_MS = 40, TICKER_MAX_MS = 60000;
class TickerPlayer {
public:
  // 呼叫端保證 bytes / breaks 在播放期間有效 (nBreaks <= 200)
  void start(const uint8_t *bytes, int w, int h, const uint16_t *breaks, int nBreaks, bool scroll, TickerSpeed speed) {
    bytes_ = bytes; w_ = w; h_ = h; scroll_ = scroll; sp_ = speed; elapsed_ = 0;
    yPad_ = h < H ? (H - h) / 2 : 0; travel_ = h > H ? h - H : 0;
    nPages_ = nBreaks > 200 ? 200 : nBreaks;
    for (int i = 0; i < nPages_; i++) {           // 去掉前後空白欄
      int a = breaks[i], z = (i + 1 < nBreaks ? breaks[i + 1] : w) - 1;
      while (a <= z && !colLit(a)) a++;
      while (z >= a && !colLit(z)) z--;
      pageA_[i] = (uint16_t)a; pageN_[i] = (int16_t)(z - a + 1);
    }
    uint32_t total = 0;
    if (scroll) total = (uint32_t)(W + w) * TICKER_COL[sp_];
    else for (int i = 0; i < nPages_; i++) total += pageMs(i);
    duration_ = total < TICKER_MAX_MS ? total : TICKER_MAX_MS;
  }
  bool done() const { return elapsed_ >= duration_; }
  uint32_t elapsed() const { return elapsed_; }
  void advance(uint32_t ms) { elapsed_ = elapsed_ + ms < duration_ ? elapsed_ + ms : duration_; }
  void render(uint8_t *out) const {
    memset(out, 0, N);
    if (scroll_) {
      const int x0 = W - (int)(elapsed_ / TICKER_COL[sp_]);
      for (int y = 0; y < H; y++) { const int sy = y - yPad_; if (sy < 0 || sy >= h_) continue; for (int x = 0; x < w_; x++) if (bitAt(x, sy)) set(out, x0 + x, y); }
      return;
    }
    // 找出目前在哪一頁的哪一段：停在上方 → (高字：往下 → 停在下方 → 回到上方) → 往上推入下一頁
    uint32_t t = elapsed_;
    int i = 0;
    while (i < nPages_ - 1 && t >= pageMs(i)) { t -= pageMs(i); i++; }
    const uint32_t hold = TICKER_HOLD[sp_], step = TICKER_PAN[sp_], pan = (uint32_t)travel_ * step;
    if (t < hold) { drawPage(out, i, 0, 0); return; }
    t -= hold;
    if (travel_) {
      if (t < pan) { drawPage(out, i, 0, (int)(t / step)); return; }
      t -= pan;
      if (t < hold) { drawPage(out, i, 0, travel_); return; }
      t -= hold;
      if (t < pan || i == nPages_ - 1) { const int k = (int)(t / step); drawPage(out, i, 0, travel_ - (k < travel_ ? k : travel_)); return; }
      t -= pan;
    }
    if (i == nPages_ - 1) { drawPage(out, i, 0, 0); return; }
    const int k = (int)(t / TICKER_PUSH_MS);
    drawPage(out, i, -k, 0); drawPage(out, i + 1, H - k, 0);
  }
private:
  bool bitAt(int x, int y) const { const int idx = y * w_ + x; return (bytes_[idx >> 3] >> (idx & 7)) & 1; }
  bool colLit(int x) const { for (int y = 0; y < h_; y++) if (bitAt(x, y)) return true; return false; }
  uint32_t pageMs(int i) const {
    return TICKER_HOLD[sp_] + (travel_ ? TICKER_HOLD[sp_] + 2u * travel_ * TICKER_PAN[sp_] : 0) + (i + 1 < nPages_ ? H * TICKER_PUSH_MS : 0);
  }
  void drawPage(uint8_t *out, int i, int dy, int off) const {
    const int a = pageA_[i], n = pageN_[i], x0 = floorDiv(W - n, 2);
    for (int y = 0; y < H; y++) {
      const int sy = y - dy - yPad_ + off;
      if (sy < 0 || sy >= h_) continue;
      for (int c = 0; c < n; c++) if (bitAt(a + c, sy)) set(out, x0 + c, y);
    }
  }
  const uint8_t *bytes_ = nullptr;
  int w_ = 0, h_ = 0, yPad_ = 0, travel_ = 0, nPages_ = 0;
  bool scroll_ = false;
  TickerSpeed sp_ = TICKER_MID;
  uint16_t pageA_[200];
  int16_t pageN_[200];
  uint32_t elapsed_ = 0, duration_ = 0;
};

// 固定時刻：每秒呼叫。到該分鐘播一次 (每天)；不能播就等，但只補到設定時刻後 30 分鐘 (可跨整點 / 午夜)；夜間不播時略過。
// 回傳 TICKER_BASE + id 或 -1。st.occ = 這次時刻的當地分鐘數 (已播或已略過)；改變時 dirty = true，主程式存進 NVS (重開機不重播)
static const int TICKER_CATCHUP_MIN = 30;
struct TickerTime { uint16_t id; int16_t atMin; };            // atMin = -1 表示沒設定
struct TickerClock { int32_t n = 0; uint16_t id[8] = {}; int64_t occ[8] = {}; bool dirty = false; };
struct TickerCtx { bool canPlay, night, nightQuiet; };
inline int tickerTimeTick(const TickerTime *list, int nList, TickerClock &st, int64_t localSec, const TickerCtx &ctx) {
  const int64_t nowMin = localSec / 60;
  const int mod = (int)(((nowMin % 1440) + 1440) % 1440);
  for (int i = 0; i < nList; i++) {
    const TickerTime &it = list[i];
    if (it.atMin < 0) continue;
    const int after = (mod - it.atMin + 1440) % 1440;             // 設定時刻後第幾分鐘
    if (after >= TICKER_CATCHUP_MIN) continue;
    const int64_t occ = nowMin - after;                           // 這次時刻 (當地分鐘數)
    int slot = -1;
    for (int k = 0; k < st.n; k++) if (st.id[k] == it.id) slot = k;
    if (slot >= 0 && st.occ[slot] == occ) continue;
    if (!(ctx.night && ctx.nightQuiet) && !ctx.canPlay) return -1;
    if (slot < 0) {
      if (st.n < 8) slot = st.n++;
      else {                                                      // 滿了：換掉最舊的 (通常是已刪除的跑馬燈)
        slot = 0;
        for (int k = 1; k < 8; k++) if (st.occ[k] < st.occ[slot]) slot = k;
      }
      st.id[slot] = it.id;
    }
    st.occ[slot] = occ;
    st.dirty = true;
    if (ctx.night && ctx.nightQuiet) continue;
    return TICKER_BASE + it.id;
  }
  return -1;
}

// ---------- 排程 ----------
struct SchedConfig {
  bool enabled = true, fixed = false;
  int fixedMin = 10, minMin = 5, maxMin = 15;
  bool hourly = true, nightQuiet = true;
  int16_t ids[64];   // 動畫 Id，或 WORK_BASE + 作品 id
  int nIds = 0;
};
struct Schedule { bool hasNext = false; int64_t nextAt = 0; int lastId = -1; bool hasHour = false; int64_t lastHour = 0; };
struct SchedContext { bool canPlay, night, hasMonster; const uint16_t *works; int nWorks; const uint16_t *tickers = nullptr; int nTickers = 0; };

inline int intervalSec(const SchedConfig &c, Rng &rng) { return 60 * (c.fixed ? c.fixedMin : rng.range(c.minMin, c.maxMin + 1)); }

// 每秒呼叫一次。localSec = 當地時間 epoch 秒 (≥ 0)。回傳要播放的代碼或 -1
inline int scheduleTick(const SchedConfig &c, Schedule &st, int64_t localSec, const SchedContext &ctx, Rng &rng) {
  const int64_t hour = localSec / 3600;
  if (!st.hasHour) { st.lastHour = hour; st.hasHour = true; }
  if (!c.enabled) { st.hasNext = false; st.lastHour = hour; return -1; }
  if (!st.hasNext) { st.nextAt = localSec + intervalSec(c, rng); st.hasNext = true; }
  int16_t pool[64];
  int n = 0;
  for (int i = 0; i < c.nIds; i++) {
    const int id = c.ids[i];
    bool ok = false;
    if (id >= 0 && id < ID_COUNT) ok = id != MONSTER || ctx.hasMonster;
    else if (id >= ALARM_BASE) ok = id - ALARM_BASE < ALARM_IL_COUNT;
    else if (id >= TICKER_BASE) { for (int k = 0; k < ctx.nTickers; k++) if (ctx.tickers[k] == id - TICKER_BASE) ok = true; }
    else if (id >= WORK_BASE) for (int k = 0; k < ctx.nWorks; k++) if (ctx.works[k] == id - WORK_BASE) ok = true;
    if (ok) pool[n++] = id;
  }
  const bool hourly = c.hourly && hour != st.lastHour;
  st.lastHour = hour;
  if (!hourly && localSec < st.nextAt) return -1;
  st.nextAt = localSec + intervalSec(c, rng);
  if (!ctx.canPlay || (c.nightQuiet && ctx.night) || !n) return -1;
  int16_t choices[64];
  int m = 0;
  for (int i = 0; i < n; i++) if (n == 1 || pool[i] != st.lastId) choices[m++] = pool[i];
  const int id = choices[rng.rand(m)];
  st.lastId = id;
  return id;
}

} // namespace Interlude

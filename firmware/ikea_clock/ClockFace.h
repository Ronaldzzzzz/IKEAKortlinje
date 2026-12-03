#pragma once
/**
 * 時鐘畫面：5 種時鐘樣式、日期 / 星期畫面、資訊輪播、主畫面對調 (規格書「二、模式狀態機與時鐘待機顯示規格」)
 *
 * 逐行移植自 simulator/clock_face.js (唯一原始碼)；字型由 simulator/tools/export_display.js 匯出成 DisplayData.h。
 * tests/host/test_display.cpp 與模擬器逐像素比對。
 *
 * 畫面緩衝：uint8_t f[42*9]，索引 y*42+x，1 = 亮 (與模擬器相同)。呼叫端負責清空與送到顯示器：
 *   uint8_t buf[ClockFace::N] = {};
 *   ClockFace::render(buf, ClockFace::HYBRID, t, ClockFace::FONT_THIN);   // 字型可省略 (= 原本字型)
 *   for (int i = 0; i < ClockFace::N; i++) display.drawPixel(i % 42, i / 42, buf[i]);
 */
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#include "DisplayData.h"

namespace ClockFace {

static const int W = 42, H = 9, N = W * H;

enum Style : uint8_t { ORIGINAL, HYBRID, BIG, SEG7, DATE, STYLE_COUNT };
enum Page : uint8_t { PAGE_CLOCK, PAGE_DATE, PAGE_WEEKDAY };
enum DateFormat : uint8_t { DATE_NUM, DATE_EN, DATE_ZH, DATE_ENZH };
enum WeekdayFormat : uint8_t { WEEKDAY_EN, WEEKDAY_ZH, WEEKDAY_SHORT };
// 數字字型 (只套用在 ORIGINAL / HYBRID / DATE；作者 2026-11-18 留下細線、粗黑)
enum DigitFont : uint8_t { FONT_DEFAULT, FONT_THIN, FONT_HEAVY, FONT_COUNT };

struct Time { int h, m, s, ms, month, day, wday; };   // month 1..12、wday 0 = 週日

// 設定字串 (網頁 / NVS) ↔ 列舉
inline int styleFromId(const char *id) {
  for (int i = 0; i < STYLE_COUNT; i++) if (strcmp(id, DisplayData::STYLE_IDS[i]) == 0) return i;
  return -1;
}

inline int digitFontFromId(const char *id) {
  for (int i = 0; i < FONT_COUNT; i++) if (strcmp(id, DisplayData::DIGIT_FONT_IDS[i]) == 0) return i;
  return -1;
}

// ---------- 繪圖工具 (超出畫面自動裁切) ----------
inline void px(uint8_t *f, int x, int y) { if (x >= 0 && x < W && y >= 0 && y < H) f[y * W + x] = 1; }
template <typename T> inline void blit(uint8_t *f, const T *rows, int nrows, int w, int x, int y) {
  for (int r = 0; r < nrows; r++) for (int c = 0; c < w; c++) if (rows[r] & (1u << (w - 1 - c))) px(f, x + c, y + r);
}
inline void colon(uint8_t *f, int x, const int ys[4]) { for (int i = 0; i < 4; i++) { px(f, x, ys[i]); px(f, x + 1, ys[i]); } }
static const int COLON_YS[4] = {1, 2, 6, 7};

// 9 列高字型：數字用 7x9，其他查 GLYPH_CHARS；找不到回傳 -1
inline int glyphIndex(char ch) {
  for (int i = 0; DisplayData::GLYPH_CHARS[i]; i++) if (DisplayData::GLYPH_CHARS[i] == ch) return i;
  return -1;
}
inline int glyphWidth(char ch) {
  if (ch >= '0' && ch <= '9') return DisplayData::KORTLINJE_7x9_W[ch - '0'];
  const int g = glyphIndex(ch);
  return g < 0 ? -1 : DisplayData::GLYPH_W[g];
}
inline void drawGlyph(uint8_t *f, char ch, int x) {
  if (ch >= '0' && ch <= '9') blit(f, DisplayData::KORTLINJE_7x9[ch - '0'], 9, DisplayData::KORTLINJE_7x9_W[ch - '0'], x, 0);
  else { const int g = glyphIndex(ch); if (g >= 0) blit(f, DisplayData::GLYPH_ROWS[g], 9, DisplayData::GLYPH_W[g], x, 0); }
}
// 9 列高文字置中 (字距 1)
inline int textWidth(const char *s) {
  int w = -1;
  for (; *s; s++) { const int gw = glyphWidth(*s); if (gw >= 0) w += gw + 1; }
  return w < 0 ? 0 : w;
}
inline void drawText9(uint8_t *f, const char *s) {
  int x = (W - textWidth(s)) / 2;                       // 寬度 ≤ 42，非負，整數除法 = floor
  for (; *s; s++) { const int gw = glyphWidth(*s); if (gw >= 0) { drawGlyph(f, *s, x); x += gw + 1; } }
}

// 樣式 A 的時分 (原廠版位置)
inline void drawKortlinjeHHMM(uint8_t *f, int h, int m) {
  const int d[4] = {h / 10, h % 10, m / 10, m % 10};
  const int xs[4] = {d[0] == 1 ? 1 : 0, 9, d[2] == 1 ? 27 : 26, 35};
  for (int i = 0; i < 4; i++) blit(f, DisplayData::KORTLINJE_7x9[d[i]], 9, DisplayData::KORTLINJE_7x9_W[d[i]], xs[i], 0);
}

// ---------- 時鐘樣式 ----------
// 數字：自選字型 (寬 <= 6，在 6 格的位置內置中) 或原本的 6x9 粗體
inline void digit6(uint8_t *f, int font, int d, int x) {
  using namespace DisplayData;
  if (font) { const int w = DIGIT_FONT_W[font - 1][d]; blit(f, DIGIT_FONT_ROWS[font - 1][d], 9, w, x + ((6 - w) >> 1), 0); }
  else blit(f, BOLD_6x9[d], 9, 6, x, 0);
}
inline void render(uint8_t *f, Style style, const Time &t, DigitFont font = FONT_DEFAULT) {
  using namespace DisplayData;
  const int h = t.h, m = t.m, s = t.s, ms = t.ms;
  const int fg = (style == ORIGINAL || style == HYBRID || style == DATE) && font < FONT_COUNT ? font : 0;
  if (style == ORIGINAL && fg) {
    // 原廠版面換字型：6 寬數字以冒號為中心左右對稱 (3、11 | 冒號 20 | 25、33)
    const int d[4] = {h / 10, h % 10, m / 10, m % 10}, xs[4] = {3, 11, 25, 33};
    for (int i = 0; i < 4; i++) digit6(f, fg, d[i], xs[i]);
    colon(f, 20, COLON_YS);
  } else if (style == ORIGINAL) {
    drawKortlinjeHHMM(f, h, m);
    colon(f, 20, COLON_YS);
  } else if (style == HYBRID) {
    digit6(f, fg, h / 10, 1); digit6(f, fg, h % 10, 8);
    colon(f, 15, COLON_YS);
    digit6(f, fg, m / 10, 18); digit6(f, fg, m % 10, 25);
    blit(f, TINY_3x5[s / 10], 5, 3, 34, 4); blit(f, TINY_3x5[s % 10], 5, 3, 38, 4);
  } else if (style == BIG) {
    const int d[4] = {h / 10, h % 10, m / 10, m % 10}, xs[4] = {0, 10, 23, 33};
    for (int i = 0; i < 4; i++) blit(f, WIDE_9x9[d[i]], 9, 9, xs[i], 0);
    colon(f, 20, COLON_YS);
  } else if (style == SEG7) {
    const int d[6] = {h / 10, h % 10, m / 10, m % 10, s / 10, s % 10}, xs[6] = {1, 7, 15, 21, 29, 35};
    for (int i = 0; i < 6; i++) blit(f, SEG7_5x9[d[i]], 9, 5, xs[i], 0);
    if (ms < 500) { px(f, 13, 2); px(f, 13, 6); px(f, 27, 2); px(f, 27, 6); }
  } else if (style == DATE) {
    digit6(f, fg, h / 10, 0); digit6(f, fg, h % 10, 7);
    colon(f, 14, COLON_YS);
    digit6(f, fg, m / 10, 17); digit6(f, fg, m % 10, 24);
    blit(f, TINY_3x4[t.month / 10], 4, 3, 34, 0); blit(f, TINY_3x4[t.month % 10], 4, 3, 38, 0);
    blit(f, TINY_3x4[t.day / 10], 4, 3, 34, 5); blit(f, TINY_3x4[t.day % 10], 4, 3, 38, 5);
  }
}

// 錯過鬧鐘提示的閃爍像素 (無文字)：回傳點數，座標寫入 xs / ys
inline int missedPixels(Style style, int xs[5], int ys[5]) {
  static const int X[5] = {39, 41, 40, 39, 41}, Y[5] = {0, 0, 1, 2, 2};
  if (style == HYBRID) { for (int i = 0; i < 5; i++) { xs[i] = X[i]; ys[i] = Y[i]; } return 5; }
  int a = 20, b = 21;
  if (style == SEG7) { a = 13; b = 27; } else if (style == DATE) { a = 14; b = 15; }
  xs[0] = a; xs[1] = b; ys[0] = ys[1] = 4;
  return 2;
}

// ---------- 中文日期 / 星期小字 (Fusion Pixel 10px，UTF-8 字串逐字比對 FP10_CHARS) ----------
// 回傳 s 開頭這個字在 FP10_CHARS 的索引，*len = 位元組數；找不到回傳 -1 (並跳過一個 UTF-8 字元)
inline int fpGlyph(const char *s, int *len) {
  for (int i = 0; i < (int)(sizeof DisplayData::FP10_CHARS / sizeof *DisplayData::FP10_CHARS); i++) {
    const char *c = DisplayData::FP10_CHARS[i];
    const int n = (int)strlen(c);
    if (strncmp(s, c, n) == 0) { *len = n; return i; }
  }
  int n = 1; while ((s[n] & 0xC0) == 0x80) n++;
  *len = n;
  return -1;
}
inline int fpWidth(const char *s) {
  int w = 0, n;
  while (*s) { const int g = fpGlyph(s, &n); if (g >= 0) w += DisplayData::FP10_W[g]; s += n; }
  return w > 0 ? w - 1 : 0;
}
inline void drawTextFPAt(uint8_t *f, const char *s, int x) {
  int n;
  while (*s) {
    const int g = fpGlyph(s, &n);
    if (g >= 0) { blit(f, DisplayData::FP10_ROWS[g], 9, DisplayData::FP10_W[g], x, 0); x += DisplayData::FP10_W[g]; }
    s += n;
  }
}
inline void drawTextFP(uint8_t *f, const char *s) { drawTextFPAt(f, s, (W - fpWidth(s)) / 2); }   // 置中；寬度 <= 42，非負

// ---------- 配網熱點畫面 (規格書第五節第 6-1 點；無文字說明，只有圖示與熱點名稱末碼) ----------
// Wi-Fi 圖示 11x8：第 0 層 = 點、第 1~3 層 = 由內往外的弧；放在 x = 15、y = 1
inline void renderWifi(uint8_t *f, int arcs) {
  for (int k = 0; k <= (arcs < 3 ? arcs : 3); k++) blit(f, DisplayData::WIFI_ROWS[k], 8, 11, 15, 1);
}
// 熱點模式：圖示與熱點名稱末 4 碼每 2 秒交替
inline void renderSetupAp(uint8_t *f, const char *suffix, uint32_t ms) { if ((ms / 2000) % 2) drawText9(f, suffix); else renderWifi(f, 3); }
// 連線中：弧線由內往外每 400ms 亮一道
inline void renderConnecting(uint8_t *f, uint32_t ms) { renderWifi(f, (int)((ms / 400) % 4)); }
// 連線成功：IP 從右往左捲 2 次 (每欄 50ms)
static const uint32_t IP_COL_MS = 50;
inline int ipPass(const char *ip) { return W + fpWidth(ip) + 1; }
inline uint32_t ipScrollMs(const char *ip) { return 2u * ipPass(ip) * IP_COL_MS; }
inline void renderIp(uint8_t *f, const char *ip, uint32_t ms) { drawTextFPAt(f, ip, W - (int)((ms / IP_COL_MS) % ipPass(ip))); }
// 連不上而退回熱點時：時鐘照常，每分鐘 :40~:44 改顯示熱點提示
inline bool apHintShows(int64_t localSec) { const int s = (int)(((localSec % 60) + 60) % 60); return s >= 40 && s <= 44; }

inline void appendStr(char *buf, int &n, const char *s) { while (*s) buf[n++] = *s++; buf[n] = 0; }
inline void appendInt(char *buf, int &n, int v) { if (v >= 10) buf[n++] = '0' + v / 10; buf[n++] = '0' + v % 10; buf[n] = 0; }

// ---------- 日期 / 星期與資訊輪播 ----------
// 日期文字：DATE_NUM = "11/17"、DATE_EN = "NOV 17"、DATE_ZH = "11月17日"、DATE_ENZH = "NOV 17日"；buf 至少 16 bytes
inline void dateText(char *buf, const Time &t, DateFormat fmt) {
  if (fmt == DATE_ZH || fmt == DATE_ENZH) {
    int n = 0; buf[0] = 0;
    if (fmt == DATE_ZH) { appendInt(buf, n, t.month); appendStr(buf, n, "月"); }
    else { appendStr(buf, n, DisplayData::MONTHS[t.month - 1]); appendStr(buf, n, " "); }
    appendInt(buf, n, t.day); appendStr(buf, n, "日");
    return;
  }
  if (fmt == DATE_EN) {
    const char *mo = DisplayData::MONTHS[t.month - 1];
    int n = 0;
    for (; mo[n]; n++) buf[n] = mo[n];
    buf[n++] = ' ';
    if (t.day >= 10) buf[n++] = '0' + t.day / 10;
    buf[n++] = '0' + t.day % 10;
    buf[n] = 0;
  } else {
    buf[0] = '0' + t.month / 10; buf[1] = '0' + t.month % 10; buf[2] = '/';
    buf[3] = '0' + t.day / 10; buf[4] = '0' + t.day % 10; buf[5] = 0;
  }
}
inline void renderDate(uint8_t *f, const Time &t, DateFormat fmt) {
  char b[16]; dateText(b, t, fmt);
  if (fmt == DATE_ZH || fmt == DATE_ENZH) drawTextFP(f, b); else drawText9(f, b);
}
// 星期：WEEKDAY_EN = "TUE"、WEEKDAY_ZH = "星期二"、WEEKDAY_SHORT = "週二"
inline void renderWeekday(uint8_t *f, const Time &t, WeekdayFormat fmt = WEEKDAY_EN) {
  if (fmt == WEEKDAY_EN) { drawText9(f, DisplayData::WEEKDAYS[t.wday]); return; }
  char b[16]; int n = 0; b[0] = 0;
  appendStr(b, n, fmt == WEEKDAY_ZH ? "星期" : "週"); appendStr(b, n, DisplayData::WEEKDAYS_ZH[t.wday]);
  drawTextFP(f, b);
}

struct InfoConfig { bool enabled; int clockSec, dateSec, weekdaySec; DateFormat dateFormat; WeekdayFormat weekdayFormat; };
static const InfoConfig INFO_DEFAULT = {true, 50, 5, 5, DATE_NUM, WEEKDAY_EN};
struct InfoResult { Page page; int64_t cycle; };

// localSec = 當地時間 epoch 秒 (≥ 0)，讓輪播對齊整分鐘；dismissedCycle = 按鍵跳過的輪次
inline InfoResult infoPage(const InfoConfig &c, int64_t localSec, int64_t dismissedCycle) {
  const int total = c.clockSec + c.dateSec + c.weekdaySec;
  if (!c.enabled || total <= c.clockSec) return {PAGE_CLOCK, -1};
  const int64_t cycle = localSec / total, pos = localSec - cycle * total;
  if (cycle == dismissedCycle || pos < c.clockSec) return {PAGE_CLOCK, cycle};
  return {pos < c.clockSec + c.dateSec ? PAGE_DATE : PAGE_WEEKDAY, cycle};
}

// 主畫面對調：作品當主畫面時，這一秒要不要顯示時間
struct MainConfig { bool work; int workId; bool timeShowInterval; int everyMin, showSec; };
inline bool mainShowsTime(const MainConfig &m, int64_t localSec, int64_t keyUntil) {
  if (!m.work) return true;
  if (localSec < keyUntil) return true;
  return m.timeShowInterval && localSec % (m.everyMin * 60) < m.showSec;
}

// ---------- SNOOZE 切換資訊頁、天氣、室內溫濕度 (clock_face.js，作者 2026-12-03) ----------
// 每按一下：日期 → 星期 → 天氣 → 降雨機率 → 室內溫度 → 濕度 → 回時鐘；停在某頁 5 秒沒按就回時鐘
enum ManualPage : int8_t { MP_NONE = -1, MP_DATE, MP_WEEKDAY, MP_WEATHER, MP_RAIN, MP_INDOOR, MP_HUMIDITY, MP_COUNT };
static const uint32_t MANUAL_MS = 5000;
struct Manual { int8_t idx = -1; uint32_t since = 0, until = 0; };
inline ManualPage manualPage(const Manual &st, uint32_t ms) { return st.idx >= 0 && (int32_t)(ms - st.until) < 0 ? (ManualPage)st.idx : MP_NONE; }
inline void manualKey(Manual &st, uint32_t ms) {
  st.idx = manualPage(st, ms) == MP_NONE ? 0 : st.idx + 1;
  if (st.idx >= MP_COUNT) { st.idx = -1; st.until = 0; return; }
  st.since = ms;
  st.until = ms + MANUAL_MS;
}

// 圖示代號 = DisplayData::ICON_NAMES 的順序
enum Icon : uint8_t { ICON_SUN, ICON_MOON, ICON_PARTLY, ICON_CLOUD, ICON_FOG, ICON_RAIN, ICON_SNOW, ICON_THUNDER, ICON_UMBRELLA, ICON_HOUSE, ICON_SPEAKER, ICON_MUTED, ICON_DROP };
inline Icon weatherIcon(int code, bool isDay) {
  if (code == 0) return isDay ? ICON_SUN : ICON_MOON;
  if (code == 1 || code == 2) return ICON_PARTLY;
  if (code == 45 || code == 48) return ICON_FOG;
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return ICON_RAIN;
  if ((code >= 71 && code <= 77) || code == 85 || code == 86) return ICON_SNOW;
  if (code >= 95 && code <= 99) return ICON_THUNDER;
  return ICON_CLOUD;
}
static const int64_t WEATHER_STALE_SEC = 3 * 3600;
inline bool weatherFresh(int64_t updated, int64_t now) { return updated > 0 && now - updated <= WEATHER_STALE_SEC; }
inline int roundTenths(int t) { return t >= 0 ? (t + 5) / 10 : -((-t + 5) / 10); }
// 圖示 + 間隔 2 + 9 列高文字，整組置中 ('^' = 度數符號)
inline void iconText(uint8_t *f, Icon icon, const char *s) {
  const int total = 9 + 2 + textWidth(s);
  int x = (W - total) / 2;                              // 最寬 41 欄，不會是負數
  blit(f, DisplayData::ICON9[icon], 9, 9, x, 0);
  x += 11;
  for (; *s; s++) { const int gw = glyphWidth(*s); if (gw >= 0) { drawGlyph(f, *s, x); x += gw + 1; } }
}
struct Weather { int code; bool isDay; int temp, pop; };
struct Indoor { int tenthsC, humidity; };
// w / c 為 nullptr = 沒有資料
inline void renderWeather(uint8_t *f, const Weather *w) {
  char b[12];
  if (w) snprintf(b, sizeof(b), "%d^", w->temp); else strcpy(b, "--^");
  iconText(f, w ? weatherIcon(w->code, w->isDay) : ICON_CLOUD, b);
}
inline void renderRain(uint8_t *f, const Weather *w) {
  char b[12];
  if (w) snprintf(b, sizeof(b), "%d%%", w->pop); else strcpy(b, "--%");
  iconText(f, ICON_UMBRELLA, b);
}
inline void renderIndoor(uint8_t *f, const Indoor *c) {
  char b[12];
  if (c) snprintf(b, sizeof(b), "%d^", roundTenths(c->tenthsC)); else strcpy(b, "--^");
  iconText(f, ICON_HOUSE, b);
}
inline void renderHumidity(uint8_t *f, const Indoor *c) {
  char b[12];
  if (c) snprintf(b, sizeof(b), "%d%%", c->humidity); else strcpy(b, "--%");
  iconText(f, ICON_DROP, b);
}

// ---------- 全靜音模式 (clock_face.js，作者 2026-12-03)：長按 ALARM 2 秒切換，切換畫面 1.5 秒 ----------
static const uint32_t HOLD_MS = 2000, SILENT_SHOW_MS = 1500;
struct Hold { bool down = false; uint32_t start = 0; bool fired = false; };
enum HoldResult : uint8_t { HOLD_NONE, HOLD_SHORT, HOLD_LONG };
inline void holdDown(Hold &st, uint32_t ms) { st.down = true; st.start = ms; st.fired = false; }
// 按住中每圈呼叫：剛好按滿 2 秒時回傳 true (只一次)
inline bool holdTick(Hold &st, uint32_t ms) {
  if (!st.down || st.fired || ms - st.start < HOLD_MS) return false;
  st.fired = true;
  return true;
}
// 放開：SHORT = 沒按滿 2 秒；LONG = 按滿了但還沒觸發過；NONE = 已觸發過或根本沒按
inline HoldResult holdUp(Hold &st, uint32_t ms) {
  if (!st.down) return HOLD_NONE;
  st.down = false;
  if (st.fired) return HOLD_NONE;
  return ms - st.start >= HOLD_MS ? HOLD_LONG : HOLD_SHORT;
}
inline void renderSilent(uint8_t *f, bool on) { iconText(f, on ? ICON_MUTED : ICON_SPEAKER, on ? "OFF" : "ON"); }

} // namespace ClockFace

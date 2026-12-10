#pragma once
/**
 * 時鐘端 HTTP API 的路由與規則：逐條移植自 simulator/device_api.js (唯一原始碼)。
 * tests/host/test_device_api.cpp 以 gen_api_cases.js 從 JS 錄下的請求 / 回應逐步比對。
 *
 * 已移植：/api/state、鬧鐘新增 / 修改 / 刪除、錯過處理、配對 (start / cancel / confirm)、
 *   設定、畫面設定 (/api/display)、作品 (/api/works)、跑馬燈 (/api/tickers)、遠端測試 (/api/test)、系統資訊、Log、已配對裝置。
 * /api/monster 由 Host::monster 提供 (沒有怪獸時回 503 unavailable)。
 * OTA：POST /api/update {name, size} 只做檢查與開始 (與模擬器相同)；韌體的二進位內容由 NetPortal 串流寫入，
 *   主程式用 otaProgress / otaVerify / otaFail / otaReboot 回報進度，重開機後 otaBooted 顯示完成。
 * 作品與跑馬燈存在檔案區 (Host::fileGet / fileSet)：/works.json = 作品摘要、/w<id>.bin = 每件作品的畫格、/tickers.json = 跑馬燈。
 * /api/net 與 /api/wifi/... 由 NetPortal.h 處理 (需配對時呼叫 authorize)。
 *
 * 不依賴 Arduino：時間、儲存、亂數、時鐘螢幕都由 Host 提供。
 */
#include <stdint.h>
#include <string>
#include <vector>
#include <cstring>
#include <cctype>
#include "MiniJson.h"
#include "AlarmSchedule.h"
#include "DisplayData.h"

namespace DeviceApi {

using MiniJson::Value;

static const int PAIR_SECONDS = 30, PAIR_MAX_TRIES = 5, MAX_DEVICES = 8;
static const int PAIR_COOLDOWN = 3;
static const int PAIR_FAIL_WINDOW = 3600, PAIR_FAIL_LIMIT = 20, PAIR_LOCKOUT = 600;
static const uint32_t LAST_USED_SAVE_EVERY = 86400;
static const char *const DEVICES_KEY = "kortlinje_devices_v1";
static const char *const CLOCK_STYLES[5] = {"original", "hybrid", "big", "seg7", "date"};
static const char *const THEMES[13] = {"小精靈", "恐龍", "瑪利歐", "太空侵略者", "寶可夢", "街機接關", "藍屏", "俄羅斯方塊", "貪食蛇", "笨鳥先飛", "節奏音軌", "公路賽車", "乒乓球"};
static const char *const PROTECTED[9] = {"/api/settings", "/api/system", "/api/log", "/api/test", "/api/devices", "/api/update", "/api/display", "/api/works", "/api/tickers"};
static const char *const DISPLAY_KEYS[6] = {"clockStyle", "digitFont", "info", "interlude", "main", "petAlert"};
static const int MAX_WORKS = 32, MAX_FRAMES = 300, WORK_NAME_BYTES = 24, MAX_TICKERS = 5, TICKER_TEXT_BYTES = 300, TICKER_MAX_W = 1200;
static const int MAX_TOTAL_FRAMES = 7000, DELAY_MIN = 20, DELAY_MAX = 5000, TICKER_MAX_H = 16, WORK_FRAME_BYTES = 48;
static const char *const WORKS_FILE = "/works.json";
static const char *const TICKERS_FILE = "/tickers.json";
static const long OTA_MAX_BYTES = 1728L * 1024;   // 韌體分區 1728 KB × 2
static const char *const SETUP_ROUTES[7] = {"/api/net", "/api/wifi/scan", "/api/wifi/status", "/api/wifi/connect", "/api/pair/start", "/api/pair/cancel", "/api/pair/confirm"};

struct Response { int status; Value json; };
inline Response ok(const Value &v) { return {200, v}; }
inline Response ok() { Value v = Value::object(); v.set("ok", Value::boolean(true)); return {200, v}; }
inline Response fail(int status, const char *err) { Value v = Value::object(); v.set("error", Value::str(err)); return {status, v}; }

// ---------- Log 環形緩衝 (createLog)：以 UTF-16 字元數近似，超過上限從最舊的丟掉；seq 從 1 遞增 ----------
// 記錄環形緩衝 (模擬器 createLog)：上限以實際佔用估算 = 每行 UTF-8 位元組 + LOG_LINE_OVERHEAD；seq 從 1 遞增
// since(n) 一次最多回 LOG_PAGE 行，直接組出 JSON 文字 (逐行建 Value 物件時 300 行就要 240 KB 以上，實機當機)
static const size_t LOG_LINE_OVERHEAD = 48, LOG_PAGE = 100;
class LogBuffer {
public:
  explicit LogBuffer(size_t limit) : limit(limit) {}
  void add(uint32_t t, const std::string &text) {
    lines.push_back({++seq, t, text});
    bytes += text.size() + LOG_LINE_OVERHEAD;
    size_t drop = 0;
    while (bytes > limit && lines.size() - drop > 1) { bytes -= lines[drop].text.size() + LOG_LINE_OVERHEAD; drop++; }
    if (drop) lines.erase(lines.begin(), lines.begin() + drop);
  }
  Value since(uint32_t n) const {
    std::string a = "[";
    size_t count = 0;
    uint32_t last = 0;
    for (const Line &l : lines) {
      if (l.seq <= n) continue;
      if (count == LOG_PAGE) break;
      if (count++) a += ',';
      a += "{\"seq\":"; a += std::to_string(l.seq);
      a += ",\"t\":"; a += std::to_string(l.t);
      a += ",\"text\":"; MiniJson::dumpString(a, l.text);
      a += '}';
      last = l.seq;
    }
    a += ']';
    Value o = Value::object();
    o.set("lines", Value::raw(std::move(a)));
    o.set("next", Value::num(count == LOG_PAGE ? last : seq));
    return o;
  }
private:
  struct Line { uint32_t seq, t; std::string text; };
  std::vector<Line> lines;
  size_t limit, bytes = 0;
  uint32_t seq = 0;
};

// ---------- 主程式提供的介面 (對應 JS 的 host) ----------
struct Host {
  virtual ~Host() {}
  virtual uint32_t now() = 0;                                  // epoch 秒
  virtual bool timeValid() { return true; }
  virtual void log(const std::string &text) = 0;
  virtual void showPairCode(const std::string &code, int sec) = 0;
  virtual void hidePairCode() = 0;
  virtual std::string storageGet(const char *key) = 0;
  virtual void storageSet(const char *key, const std::string &value) = 0;
  virtual Value getSettings() = 0;                             // 一般設定 (不含鬧鐘全域設定)
  virtual void applySettings(const Value &rest) = 0;
  virtual Value system() = 0;
  virtual Value logSince(uint32_t n) = 0;
  virtual void randomBytes(uint8_t *out, size_t n) = 0;
  virtual void onAlarmEvents(const AlarmSchedule::Event *, uint8_t) {}
  virtual bool apMode() { return false; }                      // 熱點模式 (只開放配網與配對)
  virtual bool runTest(const std::string &) { return true; }   // 遠端測試；回傳 false = 忙碌 (409)
  virtual bool monster(Value &) { return false; }               // 怪獸分頁 (唯讀)；false = 沒有怪獸 (503)
  virtual bool isRinging() { return false; }                   // 鬧鐘響鈴中不接受 OTA
  virtual int32_t utcOffset(uint32_t) { return 0; }            // 時鐘時區在某時刻的 UTC 偏移秒數 (網頁顯示時間用)
  // 檔案區 (作品 / 跑馬燈)：讀不到回傳空字串；寫入失敗 (空間不足) 回傳 false
  virtual std::string fileGet(const char *) { return ""; }
  virtual bool fileSet(const char *, const std::string &) { return false; }
  virtual void fileRemove(const char *) {}
};

// ---------- base64 (作品每格 48 bytes = 64 字元；跑馬燈點陣條) ----------
static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
inline std::string b64Encode(const uint8_t *p, size_t n) {
  std::string o;
  for (size_t i = 0; i < n; i += 3) {
    const uint32_t v = (uint32_t)p[i] << 16 | (i + 1 < n ? (uint32_t)p[i + 1] << 8 : 0) | (i + 2 < n ? p[i + 2] : 0);
    o += B64[v >> 18 & 63]; o += B64[v >> 12 & 63];
    o += i + 1 < n ? B64[v >> 6 & 63] : '=';
    o += i + 2 < n ? B64[v & 63] : '=';
  }
  return o;
}
inline int b64Val(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  return c == '+' ? 62 : c == '/' ? 63 : -1;
}
inline std::vector<uint8_t> b64Decode(const std::string &s) {
  std::vector<uint8_t> o;
  uint32_t acc = 0;
  int bits = 0;
  for (char c : s) {
    const int v = b64Val(c);
    if (v < 0) break;
    acc = acc << 6 | (uint32_t)v; bits += 6;
    if (bits >= 8) { bits -= 8; o.push_back((uint8_t)(acc >> bits)); }
  }
  return o;
}
// /^[A-Za-z0-9+/]*={0,2}$/
inline bool b64Chars(const std::string &s) {
  size_t i = 0;
  while (i < s.size() && b64Val(s[i]) >= 0) i++;
  const size_t pad = s.size() - i;
  if (pad > 2) return false;
  for (; i < s.size(); i++) if (s[i] != '=') return false;
  return true;
}

// JS String.prototype.trim (空白與換行、全形空白等)
inline bool jsSpaceAt(const std::string &s, size_t i, size_t &len) {
  const unsigned char c = (unsigned char)s[i];
  if (c == ' ' || (c >= 0x09 && c <= 0x0d)) { len = 1; return true; }
  static const char *const U[] = {"\xc2\xa0", "\xe1\x9a\x80", "\xe2\x80\x80", "\xe2\x80\x81", "\xe2\x80\x82", "\xe2\x80\x83", "\xe2\x80\x84",
    "\xe2\x80\x85", "\xe2\x80\x86", "\xe2\x80\x87", "\xe2\x80\x88", "\xe2\x80\x89", "\xe2\x80\x8a", "\xe2\x80\xa8", "\xe2\x80\xa9",
    "\xe2\x80\xaf", "\xe2\x81\x9f", "\xe3\x80\x80", "\xef\xbb\xbf"};
  for (const char *u : U) { const size_t n = strlen(u); if (s.compare(i, n, u) == 0) { len = n; return true; } }
  return false;
}
inline std::string jsTrim(const std::string &s) {
  size_t a = 0, len;
  while (a < s.size() && jsSpaceAt(s, a, len)) a += len;
  size_t z = s.size();
  for (;;) {     // 從尾端往回找：試每個可能的起點
    bool cut = false;
    for (size_t k = 1; k <= 3 && k <= z - a; k++) if (jsSpaceAt(s, z - k, len) && len == k) { z -= k; cut = true; break; }
    if (!cut) break;
  }
  return s.substr(a, z - a);
}

// ---------- 驗證 ----------
inline bool hhmm(const Value *v) {
  if (!v || !v->isStr() || v->s.size() != 5 || v->s[2] != ':') return false;
  const char *s = v->s.c_str();
  if (!isdigit((unsigned char)s[0]) || !isdigit((unsigned char)s[1]) || !isdigit((unsigned char)s[3]) || !isdigit((unsigned char)s[4])) return false;
  const int h = (s[0] - '0') * 10 + (s[1] - '0');
  return h <= 23 && s[3] <= '5';
}
inline bool inRange(const Value *v, double lo, double hi) { return v && v->isInt(lo, hi); }
inline bool oneOf(const Value *v, const char *const *list, size_t n) {
  if (!v || !v->isStr()) return false;
  for (size_t i = 0; i < n; i++) if (v->s == list[i]) return true;
  return false;
}

// validateSettings：回傳錯誤欄位名或 nullptr
inline const char *validateSettings(const Value &b) {
  if (const Value *v = b.get("tz")) if (!(v->isStr() && MiniJson::utf16Len(v->s) > 0 && MiniJson::utf16Len(v->s) <= 64)) return "tz";
  if (b.has("brightness") && !inRange(b.get("brightness"), 1, 8)) return "brightness";
  if (const Value *n = b.get("nightDim")) {
    const Value *en = n->get("enabled");
    if (!MiniJson::truthy(*n) || !en || !en->isBool() || !hhmm(n->get("from")) || !hhmm(n->get("to")) || !inRange(n->get("level"), 1, 8)) return "nightDim";
  }
  if (b.has("clockStyle") && !oneOf(b.get("clockStyle"), CLOCK_STYLES, 5)) return "clockStyle";
  if (b.has("ringMin") && !inRange(b.get("ringMin"), 1, 10)) return "ringMin";
  if (b.has("maxAuto") && !inRange(b.get("maxAuto"), 0, 5)) return "maxAuto";
  if (b.has("defaultSnooze") && !inRange(b.get("defaultSnooze"), 1, 30)) return "defaultSnooze";
  if (const Value *w = b.get("wifi")) {
    const Value *s = w->get("ssid"), *p = w->get("pass");
    if (!(MiniJson::truthy(*w) && s && s->isStr() && MiniJson::utf16Len(s->s) > 0 && MiniJson::utf16Len(s->s) <= 32 &&
          p && p->isStr() && MiniJson::utf16Len(p->s) <= 64)) return "wifi";
  }
  if (const Value *v = b.get("silent")) if (!v->isBool()) return "silent";   // 全靜音
  // 天氣地點：null = 未設定；{name (1~60 bytes), lat (|v| ≤ 90), lon (|v| ≤ 180)}
  if (const Value *w = b.get("weather")) {
    if (!w->isNull()) {
      const Value *n = w->isObj() ? w->get("name") : nullptr, *la = w->isObj() ? w->get("lat") : nullptr, *lo = w->isObj() ? w->get("lon") : nullptr;
      auto num = [](const Value *v, double lim) { return v && v->isNum() && std::isfinite(v->n) && fabs(v->n) <= lim; };
      if (!n || !n->isStr() || n->s.empty() || n->s.size() > 60 || !num(la, 90) || !num(lo, 180)) return "weather";
    }
  }
  return nullptr;
}

inline bool isBool(const Value *v) { return v && v->isBool(); }
inline bool hasId(const std::vector<int> &ids, long long id) { for (int x : ids) if (x == id) return true; return false; }
// "work:12" 這種：prefix 後面全是數字
inline bool prefixedId(const std::string &s, const char *prefix, long long &id) {
  const size_t n = strlen(prefix);
  if (s.compare(0, n, prefix) != 0 || s.size() == n) return false;
  for (size_t i = n; i < s.size(); i++) if (!isdigit((unsigned char)s[i])) return false;
  id = s.size() - n > 12 ? -1 : atoll(s.c_str() + n);
  return true;
}

// 畫面設定驗證 (validateDisplay)：回傳錯誤欄位名或 nullptr
inline const char *validateDisplay(const Value &b, const std::vector<int> &workIds, const std::vector<int> &tickerIds) {
  using namespace DisplayData;
  if (b.has("clockStyle") && !oneOf(b.get("clockStyle"), CLOCK_STYLES, 5)) return "clockStyle";
  if (const Value *i = b.get("info")) {
    if (!MiniJson::truthy(*i) || !isBool(i->get("enabled")) || !inRange(i->get("clockSec"), 5, 600) || !inRange(i->get("dateSec"), 0, 60) ||
        !inRange(i->get("weekdaySec"), 0, 60) || !oneOf(i->get("dateFormat"), DATE_FORMATS, 4) ||
        (i->has("weekdayFormat") && !oneOf(i->get("weekdayFormat"), WEEKDAY_FORMATS, 3))) return "info";
  }
  if (const Value *c = b.get("interlude")) {
    static const char *const MODES[2] = {"random", "fixed"};
    bool bad = !MiniJson::truthy(*c) || !isBool(c->get("enabled")) || !oneOf(c->get("mode"), MODES, 2) || !inRange(c->get("fixedMin"), 1, 120) ||
               !inRange(c->get("minMin"), 1, 120) || !inRange(c->get("maxMin"), c->get("minMin")->n, 120) || !isBool(c->get("hourly")) ||
               !isBool(c->get("nightQuiet"));
    const Value *ids = bad ? nullptr : c->get("ids");
    if (!bad && (!ids || !ids->isArr() || ids->arr.size() > 64)) bad = true;
    if (!bad) {
      for (size_t k = 0; k < ids->arr.size() && !bad; k++) {
        const Value &x = ids->arr[k];
        long long id;
        bool ok = false;
        if (x.isStr()) {
          if (oneOf(&x, ANIM_IDS, sizeof(ANIM_IDS) / sizeof(ANIM_IDS[0])) || oneOf(&x, ALARM_IL_IDS, sizeof(ALARM_IL_IDS) / sizeof(ALARM_IL_IDS[0]))) ok = true;
          else if (prefixedId(x.s, "work:", id)) ok = hasId(workIds, id);
          else if (prefixedId(x.s, "ticker:", id)) ok = hasId(tickerIds, id);
        }
        if (!ok) bad = true;
        for (size_t j = 0; j < k && !bad; j++) if (ids->arr[j].s == x.s) bad = true;   // 不可重複
      }
    }
    if (bad) return "interlude";
  }
  if (b.has("digitFont") && !oneOf(b.get("digitFont"), DIGIT_FONT_IDS, sizeof(DIGIT_FONT_IDS) / sizeof(DIGIT_FONT_IDS[0]))) return "digitFont";
  if (const Value *p = b.get("petAlert")) if (!(MiniJson::truthy(*p) && isBool(p->get("enabled")))) return "petAlert";
  if (const Value *m = b.get("main")) {
    const Value *mode = m->get("mode");
    static const char *const SHOW[2] = {"interval", "key"};
    const bool okClock = MiniJson::truthy(*m) && mode && mode->isStr() && mode->s == "clock" && m->obj.size() == 1;
    const Value *w = m->get("work");
    const bool okWork = MiniJson::truthy(*m) && mode && mode->isStr() && mode->s == "work" && w && w->isNum() && hasId(workIds, w->n == floor(w->n) ? w->asInt() : -1) &&
                        oneOf(m->get("timeShow"), SHOW, 2) && inRange(m->get("everyMin"), 1, 60) && inRange(m->get("showSec"), 3, 60);
    if (!okClock && !okWork) return "main";
  }
  return nullptr;
}

// TEST_CMD：/^(theme:(\d|1[0-2])(:clip:\d{1,2})?|simple|missed|pet:(...|skip \d{1,5})|interlude:([a-z]+|work:\d{1,4}|ticker:\d{1,4}))$/
inline bool allDigits(const std::string &s, size_t from, size_t minN, size_t maxN) {
  const size_t n = s.size() - from;
  if (n < minN || n > maxN) return false;
  for (size_t i = from; i < s.size(); i++) if (!isdigit((unsigned char)s[i])) return false;
  return true;
}
inline bool validTestCmd(const std::string &c) {
  if (c == "simple" || c == "missed") return true;
  if (c.rfind("theme:", 0) == 0) {
    std::string t = c.substr(6);
    const size_t clip = t.find(":clip:");
    if (clip != std::string::npos) {
      if (!allDigits(t, clip + 6, 1, 2)) return false;
      t = t.substr(0, clip);
    }
    return t.size() == 1 ? isdigit((unsigned char)t[0]) : (t == "10" || t == "11" || t == "12");
  }
  if (c.rfind("pet:", 0) == 0) {
    static const char *const P[] = {"hunger", "mood", "poop", "sick", "power", "snack", "battle", "challenge", "evolve", "fill", "reset"};
    const std::string t = c.substr(4);
    for (const char *x : P) if (t == x) return true;
    return t.rfind("skip ", 0) == 0 && allDigits(t, 5, 1, 5);
  }
  if (c.rfind("interlude:", 0) == 0) {
    const std::string t = c.substr(10);
    if (t.rfind("work:", 0) == 0) return allDigits(t, 5, 1, 4);
    if (t.rfind("ticker:", 0) == 0) return allDigits(t, 7, 1, 4);
    if (t.rfind("alarm:", 0) == 0) {   // alarm:[a-z]+
      if (t.size() == 6) return false;
      for (size_t i = 6; i < t.size(); i++) if (t[i] < 'a' || t[i] > 'z') return false;
      return true;
    }
    if (t.empty()) return false;
    for (char ch : t) if (ch < 'a' || ch > 'z') return false;
    return true;
  }
  return false;
}

// validateWork：回傳錯誤欄位名或 nullptr；partial = PUT (只改名稱 / 穿插)
inline bool frameB64(const Value &f) {   // /^[A-Za-z0-9+/]{64}$/
  if (!f.isStr() || f.s.size() != 64) return false;
  for (char c : f.s) if (b64Val(c) < 0) return false;
  return true;
}
inline const char *validateWork(const Value &b, bool partial) {
  if (!partial || b.has("name")) {
    const Value *n = b.get("name");
    if (!n || !n->isStr() || jsTrim(n->s).empty() || n->s.size() > (size_t)WORK_NAME_BYTES) return "name";
  }
  if (partial && b.has("interlude") && !isBool(b.get("interlude"))) return "interlude";
  if (partial) return nullptr;
  const Value *fr = b.get("frames"), *de = b.get("delays");
  if (!fr || !fr->isArr() || fr->arr.empty() || fr->arr.size() > (size_t)MAX_FRAMES) return "frames";
  for (const Value &f : fr->arr) if (!frameB64(f)) return "frames";
  if (!de || !de->isArr() || de->arr.size() != fr->arr.size()) return "delays";
  for (const Value &d : de->arr) if (!d.isInt(DELAY_MIN, DELAY_MAX)) return "delays";
  return nullptr;
}

// validateTicker：PUT 時只改 at / interlude 可以單獨送；文字或點陣有改就要整組重送
static const char *const TICKER_BITMAP_KEYS[8] = {"text", "px", "mode", "speed", "w", "h", "b64", "breaks"};
static const char *const TICKER_MODES[2] = {"page", "scroll"};
static const char *const TICKER_SPEEDS[3] = {"slow", "mid", "fast"};
inline const char *validateTicker(const Value &b, bool partial) {
  bool any = false, all = true;
  for (const char *k : TICKER_BITMAP_KEYS) { if (b.has(k)) any = true; else all = false; }
  const bool full = !partial || any;
  if (const Value *at = b.get("at")) if (!at->isNull() && !hhmm(at)) return "at";
  if (partial && b.has("interlude") && !isBool(b.get("interlude"))) return "interlude";
  if (!full) return nullptr;
  if (partial && !all) return "bitmap";
  const Value *t = b.get("text");
  if (!t || !t->isStr() || jsTrim(t->s).empty() || t->s.size() > (size_t)TICKER_TEXT_BYTES) return "text";
  const Value *px = b.get("px");
  if (!px || !px->isNum() || !(px->n == 8 || px->n == 10 || px->n == 12)) return "px";
  if (!oneOf(b.get("speed"), TICKER_SPEEDS, 3)) return "speed";
  if (!oneOf(b.get("mode"), TICKER_MODES, 2)) return "mode";
  const Value *w = b.get("w"), *h = b.get("h"), *s = b.get("b64");
  if (!inRange(w, 1, TICKER_MAX_W) || !inRange(h, 1, TICKER_MAX_H) || !s || !s->isStr()) return "bitmap";
  const long long bytes = (w->asInt() * h->asInt() + 7) / 8;
  if ((long long)s->s.size() != 4 * ((bytes + 2) / 3) || !b64Chars(s->s)) return "bitmap";
  if (b.get("mode")->s == "scroll" && h->n > 9) return "mode";
  const Value *br = b.get("breaks");
  if (!br || !br->isArr() || br->arr.empty() || br->arr.size() > 200 || !br->arr[0].isNum() || br->arr[0].n != 0) return "breaks";
  for (size_t i = 0; i < br->arr.size(); i++) {
    const Value &x = br->arr[i];
    if (!x.isInt(-9e15, 9e15) || x.n >= w->n || (i > 0 && !(x.n > br->arr[i - 1].n))) return "breaks";
  }
  return nullptr;
}

// alarm_core.js validate()：回傳錯誤欄位名或 nullptr
inline const char *validateAlarm(const Value &f) {
  if (!inRange(f.get("hour"), 0, 23)) return "hour";
  if (!inRange(f.get("minute"), 0, 59)) return "minute";
  if (!inRange(f.get("days"), 0, 127)) return "days";
  if (!inRange(f.get("style"), 0, 2)) return "style";
  if (!inRange(f.get("theme"), 0, AlarmSchedule::THEME_COUNT - 1)) return "theme";   // 不論響法都檢查
  if (!inRange(f.get("snooze"), 1, 30)) return "snooze";
  if (!isBool(f.get("enabled"))) return "enabled";
  const Value *l = f.get("label");
  if (l && !l->isNull() && (!l->isStr() || l->s.size() > AlarmSchedule::LABEL_MAX_BYTES)) return "label";
  return nullptr;
}

inline Value alarmToJson(const AlarmSchedule::Alarm &a) {
  Value o = Value::object();
  o.set("id", Value::num(a.id));
  o.set("hour", Value::num(a.hour));
  o.set("minute", Value::num(a.minute));
  o.set("days", Value::num(a.days));
  o.set("enabled", Value::boolean(a.enabled));
  o.set("style", Value::num(a.style));
  o.set("theme", Value::num(a.theme));
  o.set("snooze", Value::num(a.snooze));
  o.set("label", Value::str(a.label));
  o.set("armedAt", Value::num(a.armedAt));
  o.set("lastFired", Value::num(a.lastFired));
  return o;
}

inline AlarmSchedule::Alarm alarmFromJson(const Value &f) {
  AlarmSchedule::Alarm a;
  memset(&a, 0, sizeof(a));
  a.hour = (uint8_t)f.get("hour")->asInt();
  a.minute = (uint8_t)f.get("minute")->asInt();
  a.days = (uint8_t)f.get("days")->asInt();
  a.style = (uint8_t)f.get("style")->asInt();
  const Value *e = f.get("enabled");
  a.enabled = e ? MiniJson::truthy(*e) : 1;
  const Value *t = f.get("theme");
  a.theme = (t && t->isInt(0, 255)) ? (uint8_t)t->asInt() : 0;
  a.snooze = (uint8_t)f.get("snooze")->asInt();
  const Value *l = f.get("label");
  if (l && l->isStr()) strncpy(a.label, l->s.c_str(), sizeof(a.label) - 1);
  return a;
}

static const char *const ALARM_FIELDS[8] = {"hour", "minute", "days", "enabled", "style", "theme", "snooze", "label"};

class Api {
public:
  Api(Host &h, AlarmSchedule::Scheduler &s) : host(h), alarms(s) {}

  void begin() {
    devices = Value::array();
    Value d;
    if (MiniJson::parse(host.storageGet(DEVICES_KEY), d) && d.isArr()) devices = d;
    lastSaved.clear();
    for (const Value &x : devices.arr) lastSaved.push_back({(int)x.get("id")->asInt(), (uint32_t)x.get("lastUsed")->n});
    works_.clear();
    Value w;
    if (MiniJson::parse(host.fileGet(WORKS_FILE), w) && w.isArr())
      for (const Value &x : w.arr) {
        const Value *id = x.get("id"), *nm = x.get("name"), *fr = x.get("frames"), *th = x.get("thumb");
        if (id && id->isNum() && nm && nm->isStr() && fr && fr->isNum() && th && th->isStr()) works_.push_back({(int)id->asInt(), nm->s, (int)fr->asInt(), th->s});
      }
    tickers_ = Value::array();
    Value t;
    if (MiniJson::parse(host.fileGet(TICKERS_FILE), t) && t.isArr()) tickers_ = t;
  }

  // ---- 給主程式：作品 / 跑馬燈清單與作品畫格 ----
  struct WorkMeta { int id; std::string name; int frames; std::string thumb; };
  const std::vector<WorkMeta> &works() const { return works_; }
  const Value &tickers() const { return tickers_; }
  const WorkMeta *findWork(long long id) const { for (const WorkMeta &w : works_) if (w.id == id) return &w; return nullptr; }
  const Value *findTicker(long long id) const { for (const Value &t : tickers_.arr) if (t.get("id")->asInt() == id) return &t; return nullptr; }
  // /w<id>.bin = 格數 (uint16) + 每格毫秒 (uint16 × n) + 畫格 (48 bytes × n)，little-endian
  bool loadWork(int id, std::vector<uint8_t> &frames, std::vector<uint16_t> &delays) const {
    const std::string d = host.fileGet(workPath(id).c_str());
    if (d.size() < 2) return false;
    const size_t n = (uint8_t)d[0] | (size_t)(uint8_t)d[1] << 8;
    if (!n || d.size() != 2 + n * 2 + n * WORK_FRAME_BYTES) return false;
    delays.resize(n);
    for (size_t i = 0; i < n; i++) delays[i] = (uint16_t)((uint8_t)d[2 + 2 * i] | (uint8_t)d[3 + 2 * i] << 8);
    frames.assign(d.begin() + 2 + 2 * n, d.end());
    return true;
  }

  // 回傳已配對裝置的索引，-1 = 未配對
  int authorize(const std::string &token) {
    if (token.empty()) return -1;
    for (size_t i = 0; i < devices.arr.size(); i++) {
      Value &d = devices.arr[i];
      if (d.get("token")->s != token) continue;
      const uint32_t now = host.now();
      d.set("lastUsed", Value::num(now));
      const int id = (int)d.get("id")->asInt();
      if (now - lastSavedOf(id) >= LAST_USED_SAVE_EVERY) { setLastSaved(id, now); saveDevices(); }
      return (int)i;
    }
    return -1;
  }

  // 取消驗證碼：時鐘任一實體鍵、或網頁離開畫面時。保留 started，冷卻照算
  void cancelPair(const char *reason) {
    host.hidePairCode();
    const uint32_t now = host.now();
    if (!pair.active || pair.locked || now > pair.expires) return;
    pair.expires = now - 1;
    host.log(std::string("配對驗證碼已取消（") + reason + "）");
  }
  bool pairShowing() const { return pair.active && !pair.locked && host.now() <= pair.expires; }

  // path 可含查詢字串；body 為原始 JSON 字串 (解析失敗視為沒有 body)
  Response handle(const std::string &method, const std::string &path, const std::string &bodyText, const std::string &token) {
    const std::string p = path.substr(0, path.find('?'));
    Value body;
    const bool hasBody = !bodyText.empty() && MiniJson::parse(bodyText, body);
    if (!hasBody) body = Value();
    if (host.apMode()) {
      bool setup = false;
      for (const char *r : SETUP_ROUTES) if (p == r) setup = true;
      if (!setup) return fail(503, "setup");
    }
    int dev = -1;
    bool prot = false;
    for (const char *x : PROTECTED) if (p == x || p.rfind(std::string(x) + "/", 0) == 0) prot = true;
    if (prot && (dev = authorize(token)) < 0) return fail(401, "pair");
    return route(method, p, path, body, dev);
  }

  // ---------- OTA 進度 (主程式寫入韌體時回報；狀態由 GET /api/update/status 讀取) ----------
  bool otaActive() const { return ota.active; }
  const std::string &otaName() const { return ota.name; }
  void otaProgress(int pct) { if (ota.active) { ota.phase = "upload"; ota.pct = pct < 0 ? 0 : pct > 100 ? 100 : pct; } }
  void otaVerify() { if (ota.active) { ota.phase = "verify"; ota.pct = 100; } }
  void otaReboot() { if (ota.active) { ota.phase = "reboot"; ota.pct = 100; host.log("OTA 驗證通過，重新開機"); } }
  void otaFail(const std::string &err) {
    ota.active = false; ota.phase = "error"; ota.error = err;
    host.log("OTA 更新失敗（" + err + "），繼續使用目前版本");
  }
  // 重開機後：上一次 OTA 完成 (名稱由主程式存在 NVS)
  void otaBooted(const std::string &name) {
    ota = {false, "done", 100, "", name};
    host.log("OTA 更新完成：" + name);
  }

private:
  Host &host;
  AlarmSchedule::Scheduler &alarms;
  Value devices = Value::array();
  std::vector<std::pair<int, uint32_t>> lastSaved;
  struct Pair { bool active = false; std::string code, key; uint32_t started = 0, expires = 0; int tries = 0; bool locked = false; } pair;
  std::vector<uint32_t> pairFails;
  uint32_t pairLockedUntil = 0;

  std::vector<WorkMeta> works_;
  Value tickers_ = Value::array();

  struct Ota { bool active = false; std::string phase = "idle"; int pct = 0; std::string error, name; } ota;
  Value otaStatusJson() const {
    Value o = Value::object();
    o.set("phase", Value::str(ota.phase));
    o.set("pct", Value::num(ota.pct));
    o.set("error", ota.error.empty() ? Value() : Value::str(ota.error));
    return o;
  }
  static bool iequalsTail(const std::string &s, const char *tail) {
    const size_t n = strlen(tail);
    if (s.size() < n) return false;
    for (size_t i = 0; i < n; i++) if (tolower((unsigned char)s[s.size() - n + i]) != tail[i]) return false;
    return true;
  }

  static std::string workPath(int id) { return "/w" + std::to_string(id) + ".bin"; }
  bool saveWorks() {
    Value a = Value::array();
    for (const WorkMeta &w : works_) {
      Value x = Value::object();
      x.set("id", Value::num(w.id)); x.set("name", Value::str(w.name)); x.set("frames", Value::num(w.frames)); x.set("thumb", Value::str(w.thumb));
      a.push(x);
    }
    return host.fileSet(WORKS_FILE, MiniJson::dump(a));
  }
  bool saveTickers() { return host.fileSet(TICKERS_FILE, MiniJson::dump(tickers_)); }
  std::vector<int> workIds() const { std::vector<int> v; for (const WorkMeta &w : works_) v.push_back(w.id); return v; }
  std::vector<int> tickerIds() const { std::vector<int> v; for (const Value &t : tickers_.arr) v.push_back((int)t.get("id")->asInt()); return v; }
  int usedFrames() const { int n = 0; for (const WorkMeta &w : works_) n += w.frames; return n; }
  // 穿插動畫清單裡有沒有 key (work:<id> / ticker:<id>)
  bool inInterlude(const std::string &key) {
    const Value cur = host.getSettings();
    const Value *il = cur.get("interlude"), *ids = il ? il->get("ids") : nullptr;
    if (ids) for (const Value &x : ids->arr) if (x.isStr() && x.s == key) return true;
    return false;
  }
  void setInterlude(const std::string &key, bool on) {
    const Value cur = host.getSettings();
    const Value *il = cur.get("interlude");
    if (!il || !il->get("ids")) return;
    if (inInterlude(key) == on) return;
    Value next = *il, ids = Value::array();
    for (const Value &x : il->get("ids")->arr) if (!(x.isStr() && x.s == key)) ids.push(x);
    if (on) ids.push(Value::str(key));
    next.set("ids", ids);
    Value rest = Value::object();
    rest.set("interlude", next);
    host.applySettings(rest);
  }
  Value workSummary(const WorkMeta &w) {
    Value x = Value::object();
    x.set("id", Value::num(w.id)); x.set("name", Value::str(w.name)); x.set("frames", Value::num(w.frames));
    x.set("interlude", Value::boolean(inInterlude("work:" + std::to_string(w.id)))); x.set("thumb", Value::str(w.thumb));
    return x;
  }
  Value tickerSummary(const Value &t) {
    Value x = Value::object();
    for (const char *k : {"id", "text", "px", "mode", "speed", "at"}) x.set(k, *t.get(k));
    x.set("interlude", Value::boolean(inInterlude("ticker:" + std::to_string(t.get("id")->asInt()))));
    return x;
  }
  static void tickerFields(Value &t, const Value &b) {
    t.set("text", Value::str(jsTrim(b.get("text")->s)));
    for (const char *k : {"px", "mode", "speed", "w", "h", "b64", "breaks"}) t.set(k, *b.get(k));
  }

  uint32_t lastSavedOf(int id) const { for (const auto &x : lastSaved) if (x.first == id) return x.second; return 0; }
  void setLastSaved(int id, uint32_t t) { for (auto &x : lastSaved) if (x.first == id) { x.second = t; return; } lastSaved.push_back({id, t}); }
  void saveDevices() { host.storageSet(DEVICES_KEY, MiniJson::dump(devices)); }

  std::string randomHex(size_t bytes) {
    uint8_t buf[32];
    host.randomBytes(buf, bytes);
    std::string o;
    char h[3];
    for (size_t i = 0; i < bytes; i++) { snprintf(h, sizeof(h), "%02x", buf[i]); o += h; }
    return o;
  }
  std::string randomCode() {
    const uint32_t v = (uint32_t)strtoul(randomHex(4).c_str(), nullptr, 16);
    char b[8];
    snprintf(b, sizeof(b), "%06u", (unsigned)(v % 1000000));
    return b;
  }

  bool pairLocked(uint32_t now) {
    if (now < pairLockedUntil) return true;
    std::vector<uint32_t> keep;
    for (uint32_t t : pairFails) if ((int64_t)t > (int64_t)now - PAIR_FAIL_WINDOW) keep.push_back(t);
    pairFails = keep;
    if ((int)pairFails.size() >= PAIR_FAIL_LIMIT) {
      pairLockedUntil = now + PAIR_LOCKOUT;
      pairFails.clear();
      host.log("配對錯誤太多次，暫停配對 10 分鐘");
      return true;
    }
    return false;
  }

  // "/api/alarms/123" 這類路徑：取出數字 (JS 的 +m[1])；不是純數字回傳 false
  static bool idAfter(const std::string &p, const char *prefix, std::string &raw, long long &id) {
    const size_t n = strlen(prefix);
    if (p.compare(0, n, prefix) != 0 || p.size() == n) return false;
    raw = p.substr(n);
    for (char c : raw) if (c < '0' || c > '9') return false;
    id = raw.size() > 12 ? -1 : atoll(raw.c_str());
    return true;
  }
  static bool alarmId(long long id) { return id >= 1 && id <= 255; }

  Value stateJson() {
    Value o = Value::object();
    const uint32_t now = host.now();
    o.set("now", Value::num(now));
    o.set("utcOffset", Value::num(host.utcOffset(now)));
    o.set("timeValid", Value::boolean(host.timeValid()));
    Value list = Value::array();
    for (uint8_t i = 0; i < alarms.count(); i++) list.push(alarmToJson(alarms.at(i)));
    o.set("alarms", list);
    o.set("settings", alarmSettingsJson());
    const AlarmSchedule::Active &a = alarms.active();
    if (a.id) {
      Value act = Value::object();
      act.set("id", Value::num(a.id));
      act.set("occurrence", Value::num(a.occurrence));
      act.set("phase", Value::str(a.phase == 0 ? "ring" : "snooze"));
      act.set("phaseStart", Value::num(a.phaseStart));
      act.set("auto", Value::num(a.autoRounds));
      o.set("active", act);
    } else o.set("active", Value());
    Value missed = Value::array();
    for (uint8_t i = 0; i < alarms.missedCount(); i++) {
      const AlarmSchedule::Missed &m = alarms.missedAt(i);
      Value x = Value::object();
      x.set("id", Value::num(m.id)); x.set("count", Value::num(m.count)); x.set("last", Value::num(m.last));
      missed.push(x);
    }
    o.set("missed", missed);
    Value th = Value::array();
    for (const char *t : THEMES) th.push(Value::str(t));
    o.set("themes", th);
    return o;
  }
  Value alarmSettingsJson() {
    const AlarmSchedule::Settings &s = alarms.settings();
    Value o = Value::object();
    o.set("ringMin", Value::num(s.ringMin));
    o.set("maxAuto", Value::num(s.maxAuto));
    o.set("defaultSnooze", Value::num(s.defaultSnooze));
    return o;
  }

  Response route(const std::string &method, const std::string &p, const std::string &fullPath, const Value &body, int dev) {
    const Value empty = Value::object();
    const Value &b = body.isNull() ? empty : body;
    std::string raw;
    long long id;

    // ---- 不需配對 ----
    if (method == "GET" && p == "/api/state") return ok(stateJson());

    if (method == "POST" && p == "/api/alarms") {
      if (alarms.count() >= AlarmSchedule::MAX_ALARMS) return fail(400, "full");
      Value a = Value::object();
      a.set("enabled", Value::boolean(true));
      a.set("theme", Value::num(0));
      a.set("snooze", Value::num(alarms.settings().defaultSnooze));
      a.set("label", Value::str(""));
      for (const char *k : ALARM_FIELDS) if (const Value *v = b.get(k)) a.set(k, *v);
      if (const char *err = validateAlarm(a)) return fail(400, err);
      const int newId = alarms.add(alarmFromJson(a), host.now());
      if (newId < 0) return fail(400, newId == AlarmSchedule::ERR_FULL ? "full" : "invalid");
      host.log("網頁新增鬧鐘 #" + std::to_string(newId));
      Value o = Value::object();
      o.set("id", Value::num(newId));
      return ok(o);
    }
    if (method == "PUT" && idAfter(p, "/api/alarms/", raw, id)) {
      const AlarmSchedule::Scheduler &ca = alarms;
      const AlarmSchedule::Alarm *cur = alarmId(id) ? ca.find((uint8_t)id) : nullptr;
      if (!cur) return fail(404, "notfound");
      Value merged = alarmToJson(*cur);
      for (const char *k : ALARM_FIELDS) if (const Value *v = b.get(k)) merged.set(k, *v);
      if (const char *err = validateAlarm(merged)) return fail(400, err);
      AlarmSchedule::Event ev[2];
      uint8_t n = 0;
      alarms.update((uint8_t)id, alarmFromJson(merged), host.now(), ev, &n);
      if (n) host.onAlarmEvents(ev, n);
      host.log("網頁修改鬧鐘 #" + raw);
      return ok();
    }
    if (method == "DELETE" && idAfter(p, "/api/alarms/", raw, id)) {
      AlarmSchedule::Event ev[2];
      uint8_t n = 0;
      if (!alarmId(id) || !alarms.remove((uint8_t)id, ev, &n)) return fail(404, "notfound");
      if (n) host.onAlarmEvents(ev, n);
      host.log("網頁刪除鬧鐘 #" + raw);
      return ok();
    }
    if (method == "POST" && idAfter(p, "/api/missed/", raw, id)) {
      const Value *a = b.get("action");
      const bool disable = a && a->isStr() && a->s == "disable", keep = a && a->isStr() && a->s == "keep";
      if (!disable && !keep) return fail(400, "action");
      if (alarmId(id)) alarms.ackMissed((uint8_t)id, disable);
      host.log("網頁處理錯過鬧鐘 #" + raw + "：" + (disable ? "關閉" : "保留"));
      return ok();
    }

    if (method == "GET" && p == "/api/monster") {
      Value m;
      return host.monster(m) ? Response{200, m} : fail(503, "unavailable");
    }

    if (method == "POST" && p == "/api/pair/start") {
      const uint32_t now = host.now();
      if (pairLocked(now)) return fail(429, "locked");
      if (pair.active && now < pair.started + PAIR_COOLDOWN) {
        Value o = Value::object();
        o.set("error", Value::str("wait"));
        o.set("retryAfter", Value::num(pair.started + PAIR_COOLDOWN - now));
        return {429, o};
      }
      pair.active = true;
      pair.code = randomCode();
      pair.key = randomHex(8);     // cancelKey：只有要求配對的那個網頁知道 (別台裝置不能收起驗證碼)
      pair.started = now;
      pair.expires = now + PAIR_SECONDS;
      pair.tries = 0;
      pair.locked = false;
      host.showPairCode(pair.code, PAIR_SECONDS);
      host.log("網頁要求配對");
      Value o = Value::object();
      o.set("seconds", Value::num(PAIR_SECONDS));
      o.set("cancelKey", Value::str(pair.key));
      return ok(o);
    }
    if (method == "POST" && p == "/api/pair/cancel") {
      if (!pair.active) return ok();
      const Value *k = body.isNull() ? nullptr : body.get("key");
      if (!k || !k->isStr() || k->s != pair.key) return fail(403, "key");
      cancelPair("網頁離開");
      return ok();
    }
    if (method == "POST" && p == "/api/pair/confirm") {
      if (!pair.active) return fail(403, "expired");
      if (pair.locked) return fail(403, "locked");
      if (host.now() > pair.expires) return fail(403, "expired");
      const Value *code = body.isNull() ? nullptr : body.get("code");
      const std::string given = code ? MiniJson::jsString(*code) : "undefined";
      if (body.isNull() || given != pair.code) {
        pairFails.push_back(host.now());
        if (++pair.tries >= PAIR_MAX_TRIES) { pair.locked = true; host.hidePairCode(); return fail(403, "locked"); }
        return fail(403, "code");
      }
      pair = Pair();
      host.hidePairCode();
      const uint32_t now = host.now();
      long long maxId = 0;
      for (const Value &x : devices.arr) if (x.get("id")->asInt() > maxId) maxId = x.get("id")->asInt();
      setLastSaved((int)maxId + 1, now);
      const Value *nm = body.get("name");
      const std::string name = MiniJson::utf16Slice(nm && MiniJson::truthy(*nm) ? MiniJson::jsString(*nm) : std::string("未命名裝置"), 32);
      Value d = Value::object();
      d.set("id", Value::num((double)(maxId + 1)));
      d.set("name", Value::str(name));
      const std::string token = randomHex(16);
      d.set("token", Value::str(token));
      d.set("pairedAt", Value::num(now));
      d.set("lastUsed", Value::num(now));
      devices.push(d);
      while ((int)devices.arr.size() > MAX_DEVICES) {
        size_t oldest = 0;
        for (size_t i = 1; i < devices.arr.size(); i++) if (devices.arr[i].get("lastUsed")->n < devices.arr[oldest].get("lastUsed")->n) oldest = i;
        devices.arr.erase(devices.arr.begin() + oldest);
      }
      saveDevices();
      host.log("裝置配對成功：" + name);
      Value o = Value::object();
      o.set("token", Value::str(token));
      return ok(o);
    }

    // ---- 需配對 ----
    if (method == "GET" && p == "/api/settings") {
      Value o = host.getSettings();
      if (!o.isObj()) o = Value::object();
      const Value s = alarmSettingsJson();
      for (const auto &kv : s.obj) o.set(kv.first, kv.second);
      return ok(o);
    }
    if (method == "POST" && p == "/api/settings") {
      if (const char *err = validateSettings(b)) return fail(400, err);
      AlarmSchedule::Settings s = alarms.settings();
      Value rest = Value::object();
      bool alarmChanged = false;
      std::string keys;
      for (const auto &kv : b.obj) {
        if (!keys.empty()) keys += ", ";
        keys += kv.first;
        if (kv.first == "ringMin") { s.ringMin = (uint8_t)kv.second.asInt(); alarmChanged = true; }
        else if (kv.first == "maxAuto") { s.maxAuto = (uint8_t)kv.second.asInt(); alarmChanged = true; }
        else if (kv.first == "defaultSnooze") { s.defaultSnooze = (uint8_t)kv.second.asInt(); alarmChanged = true; }
        else rest.set(kv.first, kv.second);
      }
      if (alarmChanged) alarms.setSettings(s);
      if (!rest.obj.empty()) host.applySettings(rest);
      host.log("網頁修改設定：" + keys);
      return ok();
    }
    if (method == "GET" && p == "/api/display") {
      using namespace DisplayData;
      const Value cur = host.getSettings();
      Value o = Value::object();
      for (const char *k : DISPLAY_KEYS) if (const Value *v = cur.get(k)) o.set(k, *v);
      Value styles = Value::array();
      for (const char *x : CLOCK_STYLES) styles.push(Value::str(x));
      o.set("styles", styles);
      Value fonts = Value::array();
      for (size_t i = 0; i < sizeof(DIGIT_FONT_IDS) / sizeof(DIGIT_FONT_IDS[0]); i++) {
        Value f = Value::object();
        f.set("id", Value::str(DIGIT_FONT_IDS[i])); f.set("name", Value::str(DIGIT_FONT_NAMES[i]));
        fonts.push(f);
      }
      o.set("fonts", fonts);
      Value fs = Value::array();
      for (const char *x : FONT_STYLES) fs.push(Value::str(x));
      o.set("fontStyles", fs);
      Value anims = Value::array();
      for (size_t i = 0; i < sizeof(ANIM_IDS) / sizeof(ANIM_IDS[0]); i++) {
        Value a = Value::object();
        a.set("id", Value::str(ANIM_IDS[i])); a.set("name", Value::str(ANIM_NAMES[i]));
        anims.push(a);
      }
      for (size_t i = 0; i < sizeof(ALARM_IL_IDS) / sizeof(ALARM_IL_IDS[0]); i++) {   // 鬧鐘主題當穿插
        Value a = Value::object();
        a.set("id", Value::str(ALARM_IL_IDS[i])); a.set("name", Value::str(ALARM_IL_NAMES[i]));
        anims.push(a);
      }
      o.set("anims", anims);
      Value wl = Value::array();
      for (const WorkMeta &w : works_) wl.push(workSummary(w));
      o.set("works", wl);
      Value tl = Value::array();
      for (const Value &t : tickers_.arr) tl.push(tickerSummary(t));
      o.set("tickers", tl);
      Value lim = Value::object();
      lim.set("works", Value::num(MAX_WORKS)); lim.set("frames", Value::num(MAX_FRAMES)); lim.set("totalFrames", Value::num(MAX_TOTAL_FRAMES)); lim.set("nameBytes", Value::num(WORK_NAME_BYTES));
      lim.set("tickers", Value::num(MAX_TICKERS)); lim.set("tickerBytes", Value::num(TICKER_TEXT_BYTES)); lim.set("tickerWidth", Value::num(TICKER_MAX_W));
      o.set("limits", lim);
      return ok(o);
    }
    if (method == "POST" && p == "/api/display") {
      if (const char *err = validateDisplay(b, workIds(), tickerIds())) return fail(400, err);
      Value rest = Value::object();
      std::string keys;
      for (const char *k : DISPLAY_KEYS) if (const Value *v = b.get(k)) { rest.set(k, *v); if (!keys.empty()) keys += ", "; keys += k; }
      host.applySettings(rest);
      host.log("網頁修改畫面設定：" + keys);
      return ok();
    }
    // OTA (模擬器 device_api.js 的檢查與訊息；進度改由實際寫入回報)
    if (method == "POST" && p == "/api/update") {
      if (ota.active) return fail(409, "busy");
      if (host.isRinging()) return fail(409, "ringing");
      const Value *n = b.get("name"), *sz = b.get("size");
      if (!n || !n->isStr() || n->s.size() < 4 || !iequalsTail(n->s, ".bin")) return fail(400, "type");
      if (!sz || !sz->isInt(1, OTA_MAX_BYTES)) return fail(400, "size");
      ota = {true, "upload", 0, "", n->s};
      host.log("OTA 更新開始：" + n->s + "（" + std::to_string(sz->asInt()) + " bytes）");
      return ok();
    }
    if (method == "GET" && p == "/api/update/status") return ok(otaStatusJson());
    if (method == "POST" && p == "/api/test") {
      const Value *c = b.get("cmd");
      const std::string cmd = c && c->isStr() ? c->s : "";
      if (!validTestCmd(cmd)) return fail(400, "cmd");
      if (cmd.rfind("interlude:", 0) == 0) {
        // 動畫 / 作品 / 跑馬燈要存在
        const std::string id = cmd.substr(10);
        bool known = false;
        for (const char *x : DisplayData::ANIM_IDS) if (id == x) known = true;
        for (const char *x : DisplayData::ALARM_IL_IDS) if (id == x) known = true;
        long long n;
        if (prefixedId(id, "work:", n)) known = hasId(workIds(), n);
        else if (prefixedId(id, "ticker:", n)) known = hasId(tickerIds(), n);
        if (!known) return fail(400, "cmd");
      }
      host.log("遠端測試：" + cmd);
      return host.runTest(cmd) ? ok() : fail(409, "busy");
    }
    // ---- 作品 ----
    if (method == "POST" && p == "/api/works") {
      if (const char *err = validateWork(b, false)) return fail(400, err);
      if ((int)works_.size() >= MAX_WORKS) return fail(400, "full");
      const Value &fr = *b.get("frames"), &de = *b.get("delays");
      const size_t n = fr.arr.size();
      if (usedFrames() + (int)n > MAX_TOTAL_FRAMES) return fail(400, "space");
      int newId = 0;
      for (const WorkMeta &w : works_) if (w.id > newId) newId = w.id;
      newId++;
      std::string data;
      data.reserve(2 + n * 2 + n * WORK_FRAME_BYTES);
      data += (char)(n & 255); data += (char)(n >> 8);
      for (const Value &d : de.arr) { const int v = (int)d.asInt(); data += (char)(v & 255); data += (char)(v >> 8); }
      for (const Value &f : fr.arr) { const std::vector<uint8_t> bytes = b64Decode(f.s); data.append((const char *)bytes.data(), bytes.size()); }
      const std::string name = jsTrim(b.get("name")->s);
      if (!host.fileSet(workPath(newId).c_str(), data)) { host.fileRemove(workPath(newId).c_str()); return fail(400, "space"); }
      works_.push_back({newId, name, (int)n, fr.arr[0].s});
      if (!saveWorks()) { works_.pop_back(); host.fileRemove(workPath(newId).c_str()); return fail(400, "space"); }
      host.log("網頁新增作品 #" + std::to_string(newId) + "「" + name + "」（" + std::to_string(n) + " 格）");
      Value o = Value::object();
      o.set("id", Value::num(newId));
      return ok(o);
    }
    if (method == "GET" && idAfter(p, "/api/works/", raw, id)) {
      const WorkMeta *w = findWork(id);
      std::vector<uint8_t> frames;
      std::vector<uint16_t> delays;
      if (!w || !loadWork(w->id, frames, delays)) return fail(404, "notfound");
      Value o = Value::object(), fl = Value::array(), dl = Value::array();
      for (size_t i = 0; i < delays.size(); i++) { fl.push(Value::str(b64Encode(frames.data() + i * WORK_FRAME_BYTES, WORK_FRAME_BYTES))); dl.push(Value::num(delays[i])); }
      o.set("id", Value::num(w->id)); o.set("name", Value::str(w->name)); o.set("frames", fl); o.set("delays", dl);
      o.set("interlude", Value::boolean(inInterlude("work:" + std::to_string(w->id))));
      return ok(o);
    }
    if (method == "PUT" && idAfter(p, "/api/works/", raw, id)) {
      WorkMeta *w = nullptr;
      for (WorkMeta &x : works_) if (x.id == id) w = &x;
      if (!w) return fail(404, "notfound");
      if (const char *err = validateWork(b, true)) return fail(400, err);
      if (const Value *nm = b.get("name")) w->name = jsTrim(nm->s);
      if (const Value *il = b.get("interlude")) setInterlude("work:" + std::to_string(w->id), il->b);
      saveWorks();
      return ok();
    }
    if (method == "DELETE" && idAfter(p, "/api/works/", raw, id)) {
      size_t i = 0;
      while (i < works_.size() && works_[i].id != id) i++;
      if (i == works_.size()) return fail(404, "notfound");
      const WorkMeta w = works_[i];
      works_.erase(works_.begin() + i);
      saveWorks();
      host.fileRemove(workPath(w.id).c_str());
      setInterlude("work:" + std::to_string(w.id), false);
      const Value cur = host.getSettings();
      const Value *m = cur.get("main");
      const Value *mm = m ? m->get("mode") : nullptr, *mw = m ? m->get("work") : nullptr;
      if (mm && mm->isStr() && mm->s == "work" && mw && mw->isNum() && mw->n == w.id) {   // 主畫面作品被刪 → 回到時鐘
        Value rest = Value::object(), clock = Value::object();
        clock.set("mode", Value::str("clock"));
        rest.set("main", clock);
        host.applySettings(rest);
      }
      host.log("網頁刪除作品 #" + std::to_string(w.id) + "「" + w.name + "」");
      return ok();
    }

    // ---- 跑馬燈 ----
    if (method == "POST" && p == "/api/tickers") {
      if (const char *err = validateTicker(b, false)) return fail(400, err);
      if ((int)tickers_.arr.size() >= MAX_TICKERS) return fail(400, "full");
      long long newId = 0;
      for (const Value &t : tickers_.arr) if (t.get("id")->asInt() > newId) newId = t.get("id")->asInt();
      newId++;
      Value t = Value::object();
      t.set("id", Value::num((double)newId));
      const Value *at = b.get("at");
      t.set("at", at && MiniJson::truthy(*at) ? *at : Value());
      tickerFields(t, b);
      tickers_.push(t);
      if (!saveTickers()) { tickers_.arr.pop_back(); return fail(400, "space"); }
      host.log("網頁新增跑馬燈 #" + std::to_string(newId) + "「" + t.get("text")->s + "」");
      Value o = Value::object();
      o.set("id", Value::num((double)newId));
      return ok(o);
    }
    if (method == "GET" && idAfter(p, "/api/tickers/", raw, id)) {
      const Value *t = findTicker(id);
      if (!t) return fail(404, "notfound");
      Value o = *t;
      o.set("interlude", Value::boolean(inInterlude("ticker:" + std::to_string(id))));
      return ok(o);
    }
    if (method == "PUT" && idAfter(p, "/api/tickers/", raw, id)) {
      Value *t = nullptr;
      for (Value &x : tickers_.arr) if (x.get("id")->asInt() == id) t = &x;
      if (!t) return fail(404, "notfound");
      if (const char *err = validateTicker(b, true)) return fail(400, err);
      bool bitmap = false;
      for (const char *k : TICKER_BITMAP_KEYS) if (b.has(k)) bitmap = true;
      if (bitmap) tickerFields(*t, b);
      if (const Value *at = b.get("at")) t->set("at", *at);
      if (const Value *il = b.get("interlude")) setInterlude("ticker:" + std::to_string(id), il->b);
      saveTickers();
      return ok();
    }
    if (method == "DELETE" && idAfter(p, "/api/tickers/", raw, id)) {
      size_t i = 0;
      while (i < tickers_.arr.size() && tickers_.arr[i].get("id")->asInt() != id) i++;
      if (i == tickers_.arr.size()) return fail(404, "notfound");
      const Value t = tickers_.arr[i];
      tickers_.arr.erase(tickers_.arr.begin() + i);
      saveTickers();
      setInterlude("ticker:" + std::to_string(id), false);
      host.log("網頁刪除跑馬燈 #" + std::to_string(id) + "「" + t.get("text")->s + "」");
      return ok();
    }

    if (method == "GET" && p == "/api/system") return ok(host.system());
    if (method == "GET" && p == "/api/log") {
      uint32_t since = 0;
      size_t q = fullPath.find("since=");
      while (q != std::string::npos) {
        const char before = q > 0 ? fullPath[q - 1] : 0;
        if ((before == '?' || before == '&') && q + 6 < fullPath.size() && isdigit((unsigned char)fullPath[q + 6])) {
          since = (uint32_t)strtoul(fullPath.c_str() + q + 6, nullptr, 10);
          break;
        }
        q = fullPath.find("since=", q + 1);
      }
      return ok(host.logSince(since));
    }
    if (method == "GET" && p == "/api/devices") {
      Value list = Value::array();
      for (size_t i = 0; i < devices.arr.size(); i++) {
        const Value &d = devices.arr[i];
        Value x = Value::object();
        x.set("id", *d.get("id")); x.set("name", *d.get("name"));
        x.set("pairedAt", *d.get("pairedAt")); x.set("lastUsed", *d.get("lastUsed"));
        x.set("self", Value::boolean((int)i == dev));
        list.push(x);
      }
      return ok(list);
    }
    if (method == "DELETE" && idAfter(p, "/api/devices/", raw, id)) {
      for (size_t i = 0; i < devices.arr.size(); i++) {
        if (devices.arr[i].get("id")->asInt() != id) continue;
        host.log("取消配對：" + devices.arr[i].get("name")->s);
        devices.arr.erase(devices.arr.begin() + i);
        saveDevices();
        return ok();
      }
      return fail(404, "notfound");
    }
    return fail(404, "notfound");
  }
};

}  // namespace DeviceApi

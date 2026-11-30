#pragma once
/**
 * 時鐘端 HTTP API 的路由與規則：逐條移植自 simulator/device_api.js (唯一原始碼)。
 * tests/host/test_device_api.cpp 以 gen_api_cases.js 從 JS 錄下的請求 / 回應逐步比對。
 *
 * 已移植：/api/state、鬧鐘新增 / 修改 / 刪除、錯過處理、配對 (start / cancel / confirm)、
 *   設定、畫面設定 (/api/display)、遠端測試 (/api/test)、系統資訊、Log、已配對裝置。
 * 尚未移植 (回 404)：作品、跑馬燈、OTA (作品 / 跑馬燈清單暫時是空的)；/api/monster 回 503 unavailable。
 * /api/net 與 /api/wifi/... 由 NetPortal.h 處理 (需配對時呼叫 authorize)。
 *
 * 不依賴 Arduino：時間、儲存、亂數、時鐘螢幕都由 Host 提供。
 */
#include <stdint.h>
#include <string>
#include <vector>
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
static const char *const SETUP_ROUTES[7] = {"/api/net", "/api/wifi/scan", "/api/wifi/status", "/api/wifi/connect", "/api/pair/start", "/api/pair/cancel", "/api/pair/confirm"};

struct Response { int status; Value json; };
inline Response ok(const Value &v) { return {200, v}; }
inline Response ok() { Value v = Value::object(); v.set("ok", Value::boolean(true)); return {200, v}; }
inline Response fail(int status, const char *err) { Value v = Value::object(); v.set("error", Value::str(err)); return {status, v}; }

// ---------- Log 環形緩衝 (createLog)：以 UTF-16 字元數近似，超過上限從最舊的丟掉；seq 從 1 遞增 ----------
class LogBuffer {
public:
  explicit LogBuffer(size_t limit) : limit(limit) {}
  void add(uint32_t t, const std::string &text) {
    lines.push_back({++seq, t, text});
    chars += MiniJson::utf16Len(text);
    while (chars > limit && lines.size() > 1) { chars -= MiniJson::utf16Len(lines.front().text); lines.erase(lines.begin()); }
  }
  Value since(uint32_t n) const {
    Value o = Value::object(), arr = Value::array();
    for (const Line &l : lines) {
      if (l.seq <= n) continue;
      Value x = Value::object();
      x.set("seq", Value::num(l.seq)); x.set("t", Value::num(l.t)); x.set("text", Value::str(l.text));
      arr.push(x);
    }
    o.set("lines", arr);
    o.set("next", Value::num(seq));
    return o;
  }
private:
  struct Line { uint32_t seq, t; std::string text; };
  std::vector<Line> lines;
  size_t limit, chars = 0;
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
};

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
          if (oneOf(&x, ANIM_IDS, sizeof(ANIM_IDS) / sizeof(ANIM_IDS[0]))) ok = true;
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
    if (t.empty()) return false;
    for (char ch : t) if (ch < 'a' || ch > 'z') return false;
    return true;
  }
  return false;
}

// alarm_core.js validate()：回傳錯誤欄位名或 nullptr
inline const char *validateAlarm(const Value &f) {
  if (!inRange(f.get("hour"), 0, 23)) return "hour";
  if (!inRange(f.get("minute"), 0, 59)) return "minute";
  if (!inRange(f.get("days"), 0, 127)) return "days";
  if (!inRange(f.get("style"), 0, 2)) return "style";
  if (f.get("style")->asInt() == AlarmSchedule::STYLE_THEME && !inRange(f.get("theme"), 0, AlarmSchedule::THEME_COUNT - 1)) return "theme";
  if (!inRange(f.get("snooze"), 1, 30)) return "snooze";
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

private:
  Host &host;
  AlarmSchedule::Scheduler &alarms;
  Value devices = Value::array();
  std::vector<std::pair<int, uint32_t>> lastSaved;
  struct Pair { bool active = false; std::string code; uint32_t started = 0, expires = 0; int tries = 0; bool locked = false; } pair;
  std::vector<uint32_t> pairFails;
  uint32_t pairLockedUntil = 0;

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
    o.set("now", Value::num(host.now()));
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

    if (method == "GET" && p == "/api/monster") return fail(503, "unavailable");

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
      pair.started = now;
      pair.expires = now + PAIR_SECONDS;
      pair.tries = 0;
      pair.locked = false;
      host.showPairCode(pair.code, PAIR_SECONDS);
      host.log("網頁要求配對");
      Value o = Value::object();
      o.set("seconds", Value::num(PAIR_SECONDS));
      return ok(o);
    }
    if (method == "POST" && p == "/api/pair/cancel") { cancelPair("網頁離開"); return ok(); }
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
      o.set("anims", anims);
      o.set("works", Value::array());       // 作品、跑馬燈尚未移植
      o.set("tickers", Value::array());
      Value lim = Value::object();
      lim.set("works", Value::num(MAX_WORKS)); lim.set("frames", Value::num(MAX_FRAMES)); lim.set("nameBytes", Value::num(WORK_NAME_BYTES));
      lim.set("tickers", Value::num(MAX_TICKERS)); lim.set("tickerBytes", Value::num(TICKER_TEXT_BYTES)); lim.set("tickerWidth", Value::num(TICKER_MAX_W));
      o.set("limits", lim);
      return ok(o);
    }
    if (method == "POST" && p == "/api/display") {
      if (const char *err = validateDisplay(b, {}, {})) return fail(400, err);
      Value rest = Value::object();
      std::string keys;
      for (const char *k : DISPLAY_KEYS) if (const Value *v = b.get(k)) { rest.set(k, *v); if (!keys.empty()) keys += ", "; keys += k; }
      host.applySettings(rest);
      host.log("網頁修改畫面設定：" + keys);
      return ok();
    }
    if (method == "POST" && p == "/api/test") {
      const Value *c = b.get("cmd");
      const std::string cmd = c && c->isStr() ? c->s : "";
      if (!validTestCmd(cmd)) return fail(400, "cmd");
      if (cmd.rfind("interlude:", 0) == 0) {
        // 動畫要存在；作品 / 跑馬燈尚未移植 (清單是空的)，一律不存在
        const std::string id = cmd.substr(10);
        bool known = false;
        for (const char *x : DisplayData::ANIM_IDS) if (id == x) known = true;
        if (!known) return fail(400, "cmd");
      }
      host.log("遠端測試：" + cmd);
      return host.runTest(cmd) ? ok() : fail(409, "busy");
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

/**
 * IKEA KORTLINJE × XIAO ESP32-C6 正式韌體
 *
 * 階段 1 (實機整合)：顯示時鐘畫面、8 顆按鍵、蜂鳴器、溫濕度 U6、環境光讀值、序列埠狀態輸出。
 * 階段 2：配網熱點、captive portal、NTP 對時、設定網頁 (NetPortal.h)。
 * 階段 3：網頁 API (DeviceApi.h，移植自 simulator/device_api.js)：鬧鐘清單、配對、設定、系統資訊、Log。
 * 階段 4：畫面設定 (/api/display)：時鐘樣式、數字字型、日期 / 星期輪播、穿插動畫排程；夜間調暗；AM / PM 指示燈。
 * 階段 5：鬧鐘響鈴 (13 主題 / 隨機 / 簡單響法)、貪睡、解除反轉彩蛋、錯過提示；遠端測試 (/api/test)。
 * 尚未包含：作品 / 跑馬燈、OTA、怪獸模式 (依規格書第八節逐步加入)。
 *
 * 時間來源：NTP (規格書第五節 3-1：校時前不顯示時間，改顯示連線中 / 熱點畫面)。
 * 序列埠指令：f = 清除存的 Wi-Fi 並重開機。
 *
 * 按鍵 (暫定，完整映射見規格書第八節「延後事項」第 1 點)：
 *   CYCLE 切換時鐘樣式、BRIGHTNESS 亮度 1~8 循環 (都會存進設定)，其他鍵只嗶一聲並在序列埠顯示鍵名。
 *   配對驗證碼顯示中按任一鍵 = 作廢驗證碼 (規格書第五節第 4 點)。
 *   穿插動畫播放中、日期 / 星期輪播中：任一鍵回到時鐘 (吃掉這次按鍵，與模擬器相同)。
 *   鬧鐘響鈴中：SNOOZE (頂部最左) = 貪睡，其他任一鍵 = 解除 (作者 2026-11-30)。
 *   時鐘上有錯過提示：任一鍵確認 (吃掉這次按鍵)。
 *
 * 序列埠 115200：每 2 秒印出按鍵電壓 / 閒置值、溫濕度、光感 mV、記憶體、重開機原因。
 */
#include <Arduino.h>
#include <time.h>
#include <sys/time.h>
#include "esp_system.h"
#include "esp_random.h"
#include "esp_ota_ops.h"
#include "nvs.h"
#include <Preferences.h>

#include "PinSettings.h"
#include "KortlinjeHardware.h"
#include "DisplayData.h"
#include "ClockFace.h"
#include "RetroSounds.h"
#include "NetPortal.h"
#include "AlarmSchedule.h"
#include "DeviceApi.h"
#include "Interlude.h"
#include "RetroAlarms.h"

static const char *FW_VERSION = "v0.1-dev";

using namespace Kortlinje;

static Display display;
static Buttons keys;
static Climate climate;
static Photocell photocell;
namespace RetroSounds { SoundPlayer player; }
static RetroAlarms::AlarmEngine engine;
static NetPortal::Portal net;
static AlarmSchedule::Scheduler alarms;

static uint8_t frame[ClockFace::N];
static ClockFace::Style style = ClockFace::HYBRID;
static uint8_t level = 5;                      // 顯示亮度 0..7 = 設定的 brightness 1..8
static esp_reset_reason_t resetWhy;
static uint32_t ntpLast = 0;

// ---------- 設定 (JSON 存 NVS；鍵與模擬器 SIM_SETTINGS 相同，鬧鐘全域設定另存在 AlarmSchedule) ----------
using MiniJson::Value;
static Value settings;
static Preferences cfgPrefs;
// 預設值 = 模擬器 SIM_SETTINGS (info = ClockFace.INFO_DEFAULT、interlude = Interlude.SCHED_DEFAULT + 全部動畫)
static const char *DEFAULT_SETTINGS =
    "{\"tz\":\"CST-8\",\"brightness\":6,\"nightDim\":{\"enabled\":true,\"from\":\"23:00\",\"to\":\"07:00\",\"level\":1},"
    "\"clockStyle\":\"hybrid\",\"info\":{\"enabled\":true,\"clockSec\":50,\"dateSec\":5,\"weekdaySec\":5,\"dateFormat\":\"num\",\"weekdayFormat\":\"en\"},"
    "\"interlude\":{\"enabled\":true,\"mode\":\"random\",\"fixedMin\":10,\"minMin\":5,\"maxMin\":15,\"ids\":[],\"hourly\":true,\"nightQuiet\":true},"
    "\"main\":{\"mode\":\"clock\"},\"petAlert\":{\"enabled\":true},\"digitFont\":\"default\"}";

// 由設定換算成各模組的設定結構
static ClockFace::InfoConfig infoCfg = ClockFace::INFO_DEFAULT;
static ClockFace::DigitFont digitFont = ClockFace::FONT_DEFAULT;
static Interlude::SchedConfig schedCfg;
static bool nightOn = false;
static int nightFrom = 23 * 60, nightTo = 7 * 60, nightLevel = 0, dayLevel = 5;

static int listIndex(const Value *v, const char *const *list, int n) {
  if (!v || !v->isStr()) return -1;
  for (int i = 0; i < n; i++) if (v->s == list[i]) return i;
  return -1;
}
static int hhmmMin(const Value *v) { return v && v->isStr() && v->s.size() == 5 ? atoi(v->s.c_str()) * 60 + atoi(v->s.c_str() + 3) : 0; }

static void saveSettings() { cfgPrefs.putString("json", MiniJson::dump(settings).c_str()); }
static const char *tzSetting() { const Value *v = settings.get("tz"); return v && v->isStr() ? v->s.c_str() : "CST-8"; }

// 把設定套用到硬體 / 畫面
static int64_t infoDismissedCycle = -1;
static void applyEffects() {
  setenv("TZ", tzSetting(), 1);
  tzset();
  if (const Value *b = settings.get("brightness")) if (b->isInt(1, 8)) dayLevel = (int)b->asInt() - 1;
  if (const Value *n = settings.get("nightDim")) {
    const Value *en = n->get("enabled"), *lv = n->get("level");
    nightOn = en && en->isBool() && en->b;
    nightFrom = hhmmMin(n->get("from"));
    nightTo = hhmmMin(n->get("to"));
    nightLevel = lv && lv->isInt(1, 8) ? (int)lv->asInt() - 1 : 0;
  }
  if (const Value *c = settings.get("clockStyle")) if (c->isStr()) { const int i = ClockFace::styleFromId(c->s.c_str()); if (i >= 0) style = (ClockFace::Style)i; }
  if (const Value *f = settings.get("digitFont")) { const int i = listIndex(f, DisplayData::DIGIT_FONT_IDS, ClockFace::FONT_COUNT); if (i >= 0) digitFont = (ClockFace::DigitFont)i; }
  if (const Value *i = settings.get("info")) {
    const Value *e = i->get("enabled");
    infoCfg.enabled = e && e->isBool() && e->b;
    if (i->get("clockSec") && i->get("clockSec")->isNum()) infoCfg.clockSec = (int)i->get("clockSec")->asInt();
    if (i->get("dateSec") && i->get("dateSec")->isNum()) infoCfg.dateSec = (int)i->get("dateSec")->asInt();
    if (i->get("weekdaySec") && i->get("weekdaySec")->isNum()) infoCfg.weekdaySec = (int)i->get("weekdaySec")->asInt();
    const int df = listIndex(i->get("dateFormat"), DisplayData::DATE_FORMATS, 4), wf = listIndex(i->get("weekdayFormat"), DisplayData::WEEKDAY_FORMATS, 3);
    if (df >= 0) infoCfg.dateFormat = (ClockFace::DateFormat)df;
    infoCfg.weekdayFormat = wf >= 0 ? (ClockFace::WeekdayFormat)wf : ClockFace::WEEKDAY_EN;
    infoDismissedCycle = -1;
  }
  if (const Value *c = settings.get("interlude")) {
    auto b = [&](const char *k, bool d) { const Value *v = c->get(k); return v && v->isBool() ? v->b : d; };
    auto n = [&](const char *k, int d) { const Value *v = c->get(k); return v && v->isNum() ? (int)v->asInt() : d; };
    schedCfg.enabled = b("enabled", true);
    const Value *m = c->get("mode");
    schedCfg.fixed = m && m->isStr() && m->s == "fixed";
    schedCfg.fixedMin = n("fixedMin", 10); schedCfg.minMin = n("minMin", 5); schedCfg.maxMin = n("maxMin", 15);
    schedCfg.hourly = b("hourly", true); schedCfg.nightQuiet = b("nightQuiet", true);
    schedCfg.nIds = 0;
    if (const Value *ids = c->get("ids"))
      for (const Value &x : ids->arr) {
        const int id = x.isStr() ? Interlude::idFromName(x.s.c_str()) : -1;   // 作品 / 跑馬燈尚未移植
        if (id >= 0 && schedCfg.nIds < 64) schedCfg.ids[schedCfg.nIds++] = (int16_t)id;
      }
  }
}

// 當地時間的 epoch 秒 (= 模擬器的 nowSec - getTimezoneOffset()*60)：輪播與排程都以它對齊
static int64_t daysFromCivil(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = (unsigned)(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return (int64_t)era * 146097 + (int64_t)doe - 719468;
}
static int64_t localEpoch(const struct tm &lt) {
  return daysFromCivil(lt.tm_year + 1900, lt.tm_mon + 1, lt.tm_mday) * 86400 + lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec;
}

static bool isNightDim(int64_t localSec) {
  if (!nightOn) return false;
  const int m = (int)((localSec / 60) % 1440);
  return nightFrom <= nightTo ? (m >= nightFrom && m < nightTo) : (m >= nightFrom || m < nightTo);
}

static void loadSettings() {
  cfgPrefs.begin("cfg", false);
  MiniJson::parse(DEFAULT_SETTINGS, settings);
  for (const char *id : DisplayData::ANIM_IDS) settings.get("interlude")->get("ids")->push(Value::str(id));
  Value saved;
  if (MiniJson::parse(cfgPrefs.getString("json", "").c_str(), saved) && saved.isObj())
    for (const auto &kv : saved.obj) settings.set(kv.first, kv.second);
}

// ---------- 配對驗證碼畫面 ----------
static std::string pairCode;
static uint32_t pairUntil = 0, pairTotal = 0;
static const Indicator PAIR_LAMPS[5] = {IND_AM, IND_PM, IND_AL1, IND_ZZ, IND_AL2};

static void releasePairLamps() { for (Indicator i : PAIR_LAMPS) display.setIndicator(i, false); }

// 剩餘時間用 5 顆指示燈當倒數條 (模擬器 pairLampStates)
static bool renderPairCode(uint32_t ms) {
  if (pairCode.empty()) return false;
  if ((int32_t)(pairUntil - ms) <= 0) { pairCode.clear(); releasePairLamps(); return false; }
  const uint32_t left = pairUntil - ms;
  for (int i = 0; i < 6; i++) ClockFace::blit(frame, DisplayData::BOLD_6x9[pairCode[i] - '0'], 9, 6, i * 7, 0);
  int lit = (int)((left + pairTotal / 5 - 1) / (pairTotal / 5));
  lit = lit < 1 ? 1 : lit > 5 ? 5 : lit;
  const bool blinkOn = (ms / (lit == 1 ? 250 : 500)) % 2 == 0;
  for (int i = 0; i < 5; i++) display.setIndicator(PAIR_LAMPS[i], i < lit - 1 || (i == lit - 1 && blinkOn));
  return true;
}

// ---------- 穿插動畫與日期 / 星期輪播 ----------
static Interlude::Player player;
static Interlude::Schedule sched;
static Interlude::Rng ilRng(esp_random());
static ClockFace::InfoResult info = {ClockFace::PAGE_CLOCK, -1};

// ---------- 鬧鐘響鈴 (模擬器 alarmEvent / userSnooze / userDismiss) ----------
enum Mode : uint8_t { M_CLOCK, M_ALARM, M_SIMPLE };
static Mode mode = M_CLOCK;
static uint8_t ringingId = 0;              // 排程觸發的鬧鐘 (手動試播 = 0)
static uint32_t simpleStart = 0;
static int simpleLastBeat = -1;
static void logLine(const std::string &text);

static void startSimple() {
  mode = M_SIMPLE;
  simpleStart = millis();
  simpleLastBeat = -1;
}
static void startTheme(int theme) {
  if (theme < 0) engine.triggerRandom(); else engine.trigger((uint8_t)theme);
  mode = M_ALARM;
}
static void stopRinging() {
  engine.isActive = false;
  RetroSounds::player.stop();
  mode = M_CLOCK;
  display.setIndicator(IND_AL1, false);
}
static std::string alarmName(uint8_t id) {
  const AlarmSchedule::Alarm *a = static_cast<const AlarmSchedule::Scheduler &>(alarms).find(id);
  if (!a) return "#" + std::to_string(id);
  char b[48];
  snprintf(b, sizeof(b), "%02u:%02u", a->hour, a->minute);
  std::string n = b;
  if (a->label[0]) n += std::string("（") + a->label + "）";
  return n;
}
static void handleAlarmEvents(const AlarmSchedule::Event *ev, uint8_t n) {
  for (uint8_t i = 0; i < n; i++) {
    const AlarmSchedule::Event &e = ev[i];
    static const char *WHAT[] = {"響鈴", "貪睡", "解除", "錯過", "被下一個鬧鐘接手"};
    logLine("鬧鐘 " + alarmName(e.id) + "：" + (e.type == AlarmSchedule::EV_SNOOZED && e.autoSnooze ? "無人處理，自動貪睡" : WHAT[e.type]));
    if (e.type == AlarmSchedule::EV_RING) {
      const AlarmSchedule::Alarm *a = static_cast<const AlarmSchedule::Scheduler &>(alarms).find(e.id);
      ringingId = e.id;
      player.stop();
      if (a && a->style == AlarmSchedule::STYLE_SIMPLE) startSimple();
      else startTheme(a && a->style == AlarmSchedule::STYLE_THEME ? a->theme : -1);
    } else if (e.type != AlarmSchedule::EV_DISMISSED && ringingId == e.id) {
      ringingId = 0;
      if (mode != M_CLOCK) stopRinging();      // 貪睡 / 接手 / 錯過：安靜回到時鐘
    }
  }
}
static void userDismiss() {
  AlarmSchedule::Event ev[2];
  if (alarms.active().id) handleAlarmEvents(ev, alarms.dismiss((uint32_t)time(nullptr), ev, 2));
  ringingId = 0;
  if (mode == M_SIMPLE) stopRinging();
  else if (mode == M_ALARM && !engine.isDismissed) engine.dismiss();   // 播反轉彩蛋，播完自動回時鐘
}
static void userSnooze() {
  AlarmSchedule::Event ev[2];
  if (alarms.active().id && alarms.active().phase == 0) handleAlarmEvents(ev, alarms.snooze((uint32_t)time(nullptr), ev, 2));
  else if (mode != M_CLOCK) stopRinging();      // 手動試播的鬧鐘沒有排程，直接回時鐘
}

// 讓 RetroAlarms 畫進 frame
struct FrameSink { void drawPixel(int x, int y, bool on) { if (on && x >= 0 && x < ClockFace::W && y >= 0 && y < ClockFace::H) frame[y * ClockFace::W + x] = 1; } };

// ---------- 網頁 API 的時鐘端 (DeviceApi::Host) ----------
static DeviceApi::LogBuffer logBuf(16384);

struct ClockHost : DeviceApi::Host {
  Preferences prefs;
  void begin() { prefs.begin("api", false); }
  uint32_t now() override { return (uint32_t)time(nullptr); }
  bool timeValid() override { return net.timeValid(); }
  void log(const std::string &text) override { logLine(text); }
  void showPairCode(const std::string &code, int sec) override { pairCode = code; pairTotal = sec * 1000u; pairUntil = millis() + pairTotal; }
  void hidePairCode() override { pairCode.clear(); releasePairLamps(); }
  // NVS 鍵長上限 15 字元：DEVICES_KEY 對應到 "dev"
  std::string storageGet(const char *) override { return std::string(prefs.getString("dev", "").c_str()); }
  void storageSet(const char *, const std::string &v) override { prefs.putString("dev", v.c_str()); }
  Value getSettings() override {
    Value o = settings;
    Value w = Value::object();
    w.set("ssid", Value::str(net.savedSsid().c_str()));
    w.set("rssi", Value::num(net.rssi()));
    o.set("wifi", w);
    return o;
  }
  void applySettings(const Value &rest) override {
    for (const auto &kv : rest.obj) {
      if (kv.first == "wifi") {
        const Value *s = kv.second.get("ssid"), *p = kv.second.get("pass");
        net.changeWifi(s->s.c_str(), p->s.c_str());
        continue;
      }
      settings.set(kv.first, kv.second);
    }
    saveSettings();
    applyEffects();
  }
  Value system() override {
    static const char *RESET[] = {"UNKNOWN", "POWERON", "EXT", "SW", "PANIC", "INT_WDT", "TASK_WDT", "WDT", "DEEPSLEEP", "BROWNOUT", "SDIO", "USB", "JTAG", "EFUSE", "PWR_GLITCH", "CPU_LOCKUP"};
    Value o = Value::object();
    o.set("version", Value::str(FW_VERSION));
    o.set("buildTime", Value::str(__DATE__ " " __TIME__));
    o.set("ip", Value::str(net.ip().c_str()));
    o.set("host", Value::str("ikea-pixel-clock.local"));
    o.set("mac", Value::str(WiFi.macAddress().c_str()));
    o.set("rssi", Value::num(net.rssi()));
    o.set("uptimeSec", Value::num(millis() / 1000));
    o.set("resetReason", Value::str(resetWhy < 16 ? RESET[resetWhy] : "UNKNOWN"));
    o.set("heapFree", Value::num(ESP.getFreeHeap()));
    o.set("flashUsed", Value::num(ESP.getSketchSize()));
    const esp_partition_t *run = esp_ota_get_running_partition();
    o.set("flashTotal", Value::num(run ? run->size : 0));
    o.set("otaSlot", Value::str(run ? run->label : "?"));
    Value ntp = Value::object();
    ntp.set("synced", Value::boolean(NetPortal::Portal::ntpSynced()));
    ntp.set("last", Value::num(ntpLast));
    o.set("ntp", ntp);
    o.set("mode", Value::str("CLOCK"));
    nvs_stats_t st;
    if (nvs_get_stats(nullptr, &st) == ESP_OK) {
      o.set("nvsUsed", Value::num(st.used_entries * 32));
      o.set("nvsTotal", Value::num(st.total_entries * 32));
    }
    return o;
  }
  Value logSince(uint32_t n) override { return logBuf.since(n); }
  void randomBytes(uint8_t *out, size_t n) override { esp_fill_random(out, n); }
  bool apMode() override { return net.logic.mode == NetSetup::AP; }
  // 遠端測試 (模擬器 runRemoteTest)；怪獸指令要等怪獸模式移植
  bool runTest(const std::string &cmd) override {
    if (cmd.rfind("theme:", 0) == 0) { player.stop(); ringingId = 0; startTheme(atoi(cmd.c_str() + 6)); return true; }
    if (cmd == "simple") { player.stop(); ringingId = 0; startSimple(); return true; }
    if (cmd == "missed") { alarms.testMissed(now()); return true; }
    if (cmd.rfind("interlude:", 0) == 0) {
      if (mode != M_CLOCK) return false;
      const int id = Interlude::idFromName(cmd.c_str() + 10);
      if (id < 0 || !player.start(id, ilRng.next(), nullptr)) return false;   // 怪獸串場需要怪獸
      logLine(std::string("穿插動畫：") + DisplayData::ANIM_NAMES[id] + "（遠端試播）");
      return true;
    }
    return false;
  }
};
static void logLine(const std::string &text) { logBuf.add((uint32_t)time(nullptr), text); Serial.printf("[log] %s\n", text.c_str()); }
static ClockHost apiHost;
static DeviceApi::Api api(apiHost, alarms);

static const char *keyName(Key k) {
  static const char *N[] = {"NONE", "SNOOZE", "ALARM_TOP", "BRIGHTNESS", "CYCLE", "SET", "ALARM_REAR", "PLUS", "MINUS"};
  return k <= KEY_MINUS ? N[k] : "?";
}

static void beep(uint32_t hz, uint32_t ms) {
  ledcWriteTone(PIN_BUZZER, hz);
  delay(ms);
  ledcWriteTone(PIN_BUZZER, 0);
}

static ClockFace::Time now() {
  timeval tv;
  gettimeofday(&tv, nullptr);
  struct tm t;
  localtime_r(&tv.tv_sec, &t);
  return {t.tm_hour, t.tm_min, t.tm_sec, (int)(tv.tv_usec / 1000), t.tm_mon + 1, t.tm_mday, t.tm_wday};
}

static void pushFrame() {
  for (int y = 0; y < ClockFace::H; y++)
    for (int x = 0; x < ClockFace::W; x++) display.drawPixel(x, y, frame[y * ClockFace::W + x]);
  display.show();
}

static void printStatus() {
  const ClockFace::Time t = now();
  Serial.printf("%02d:%02d:%02d  top=%4u(idle %4d) rear=%4u(idle %4d) held=%s  ",
                t.h, t.m, t.s, (unsigned)Buttons::readAvg(PIN_TOP), keys.top.idle,
                (unsigned)Buttons::readAvg(PIN_REAR), keys.rear.idle, keyName(keys.held()));
  if (climate.valid) Serial.printf("U6=%d.%dC %u%%  ", climate.tenthsC / 10, abs(climate.tenthsC % 10), climate.humidity);
  else Serial.print("U6=----  ");
  Serial.printf("light=%umV(%s)  lvl=%u  heap=%u  net=%s%s ip=%s time=%s\n", (unsigned)photocell.lastMv,
                photocell.detected ? "lit" : "dark", level, (unsigned)ESP.getFreeHeap(),
                net.logic.mode == NetSetup::AP ? "AP-" : "STA", net.logic.mode == NetSetup::AP ? (net.logic.reason == NetSetup::NEW ? "new" : "lost") : "",
                net.ip().c_str(), net.timeValid() ? "ok" : "-");
}

// 時鐘畫面：配網相關畫面優先 (與模擬器 renderWifiScreen 相同)，校時前不顯示時間
static void renderScreen(uint32_t ms) {
  memset(frame, 0, sizeof(frame));
  timeval tv;
  gettimeofday(&tv, nullptr);
  struct tm lt;
  localtime_r(&tv.tv_sec, &lt);
  const int64_t localSec = localEpoch(lt);
  if (mode == M_ALARM) {
    FrameSink sink;
    engine.render(sink, ms);
    display.setIndicator(IND_AL1, true);
    return;
  }
  if (mode == M_SIMPLE) {
    const int beat = (int)((ms - simpleStart) / 500);
    if (beat % 2 == 0) memset(frame, 1, sizeof(frame));
    if (beat != simpleLastBeat && beat % 2 == 0) RetroSounds::player.tone(2000, 200);
    simpleLastBeat = beat;
    display.setIndicator(IND_AL1, true);
    return;
  }
  if (renderPairCode(ms)) return;
  const String ip = net.ip();
  switch (net.logic.screen(ms, ClockFace::ipScrollMs(ip.c_str()), localSec)) {
    case NetSetup::SCR_IP: ClockFace::renderIp(frame, ip.c_str(), net.logic.ipElapsed(ms)); return;
    case NetSetup::SCR_CONNECTING: ClockFace::renderConnecting(frame, net.logic.connectElapsed(ms)); return;
    case NetSetup::SCR_SETUP_AP: ClockFace::renderSetupAp(frame, net.apSuffix(), ms); return;
    case NetSetup::SCR_AP_HINT: ClockFace::renderSetupAp(frame, net.apSuffix(), (uint32_t)(lt.tm_sec - 40) * 1000 + tv.tv_usec / 1000); return;
    default: break;
  }
  if (!net.timeValid()) {
    if (net.logic.mode == NetSetup::AP) ClockFace::renderSetupAp(frame, net.apSuffix(), ms);
    else ClockFace::renderConnecting(frame, ms);
    return;
  }
  const ClockFace::Time t = now();
  display.setIndicator(IND_AM, t.h < 12);
  display.setIndicator(IND_PM, t.h >= 12);
  if (player.active()) {
    // 穿插動畫：整個畫面換成動畫 (時鐘畫面只給數字崩解當素材)
    static uint8_t ilClock[ClockFace::N];
    memset(ilClock, 0, sizeof(ilClock));
    ClockFace::render(ilClock, style, t, digitFont);
    const Interlude::Input in{ilClock, t.h * 60 + t.m};
    static uint32_t lastMs = 0;
    const uint32_t dt = lastMs ? (ms - lastMs < 250 ? ms - lastMs : 250) : 0;
    lastMs = ms;
    player.advance(dt, in);
    player.render(frame, in);
    if (player.done()) { player.stop(); lastMs = 0; apiHost.log("穿插動畫結束（播完）"); }
    return;
  }
  info = ClockFace::infoPage(infoCfg, localSec, infoDismissedCycle);
  if (info.page == ClockFace::PAGE_DATE) ClockFace::renderDate(frame, t, infoCfg.dateFormat);
  else if (info.page == ClockFace::PAGE_WEEKDAY) ClockFace::renderWeekday(frame, t, infoCfg.weekdayFormat);
  else {
    ClockFace::render(frame, style, t, digitFont);
    // 錯過提示 (無文字)：各樣式的閃爍位置由 ClockFace 決定
    if (alarms.missedCount() && (ms / 500) % 2 == 0) {
      int xs[5], ys[5];
      const int n = ClockFace::missedPixels(style, xs, ys);
      for (int i = 0; i < n; i++) ClockFace::px(frame, xs[i], ys[i]);
    }
  }
}

void setup() {
  // 先把蜂鳴器腳拉低，避免開機亂響
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  Serial.begin(115200);
  delay(300);                                  // 分段啟動：電源穩定後再點亮顯示

  resetWhy = esp_reset_reason();
  Serial.printf("\n== KORTLINJE ikea_clock  reset=%d%s\n", (int)resetWhy,
                resetWhy == ESP_RST_BROWNOUT ? " (BROWNOUT)" : "");

  loadSettings();
  RetroSounds::player.begin(PIN_BUZZER);
  display.begin(level);
  applyEffects();
  keys.begin();
  climate.begin();
  photocell.begin();
  delay(200);                                  // 顯示先亮，再開 Wi-Fi (錯開啟動電流)
  net.begin(tzSetting());
  alarms.begin();
  apiHost.begin();
  api.begin();
  net.authorizer = [](const String &token) { return api.authorize(token.c_str()) >= 0; };
  net.apiHandler = [](const String &method, const String &path, const String &body, const String &token, String &json) {
    DeviceApi::Response r = api.handle(method.c_str(), path.c_str(), body.c_str(), token.c_str());
    json = MiniJson::dump(r.json).c_str();
    return r.status;
  };
  apiHost.log("時鐘開機");

  beep(2000, 60);
  if (resetWhy == ESP_RST_BROWNOUT) { delay(100); beep(600, 400); }
}

void loop() {
  const uint32_t ms = millis();

  const Key k = keys.poll(ms);
  if (k != KEY_NONE) {
    Serial.printf("key %s\n", keyName(k));
    if ((mode == M_ALARM && !engine.isDismissed) || mode == M_SIMPLE) {
      if (k == KEY_SNOOZE) userSnooze(); else userDismiss();
    }
    else if (mode == M_ALARM) {}                                       // 反轉彩蛋播放中：不理會
    else if (api.pairShowing()) api.cancelPair("時鐘按鍵");             // 這次按鍵不做其他事
    else if (alarms.missedCount()) { alarms.ackAllMissed(); logLine("錯過鬧鐘提示已在時鐘上確認"); }
    else if (player.active()) { player.stop(); apiHost.log("穿插動畫結束（按鍵）"); }
    else if (info.page != ClockFace::PAGE_CLOCK) infoDismissedCycle = info.cycle;
    else if (k == KEY_CYCLE) {
      style = (ClockFace::Style)((style + 1) % ClockFace::STYLE_COUNT);
      settings.set("clockStyle", Value::str(DisplayData::STYLE_IDS[style]));
      saveSettings();
    } else if (k == KEY_BRIGHTNESS) {
      dayLevel = (dayLevel + 1) & 7;
      settings.set("brightness", Value::num(dayLevel + 1));
      saveSettings();
    }
    if (mode == M_CLOCK) RetroSounds::player.tone(2400, 25);   // 按鍵回饋 (響鈴中不蓋掉鬧鐘聲)
  }

  engine.update();
  RetroSounds::player.update();
  if (mode == M_ALARM && !engine.isActive) stopRinging();      // 反轉彩蛋播完 -> 回到時鐘

  climate.loop(ms);
  static uint32_t lastLight = 0;
  if (ms - lastLight >= 500) { lastLight = ms; photocell.poll(ms); }

  static uint32_t lastFrame = 0;
  if (ms - lastFrame >= 30) {
    lastFrame = ms;
    renderScreen(ms);
    pushFrame();
  }

  net.loop();
  static bool ntpLogged = false;
  if (!ntpLogged && NetPortal::Portal::ntpSynced()) {
    ntpLogged = true;
    ntpLast = (uint32_t)time(nullptr);
    apiHost.log("NTP 校時完成");
  }
  if (Serial.available()) {
    const int c = Serial.read();
    if (c == 'f') { Serial.println("forget Wi-Fi, restarting"); net.forget(); delay(200); ESP.restart(); }
  }

  // 每秒：亮度 (夜間調暗)、穿插動畫排程 (校時後、非第一次設定)
  static time_t lastSec = 0;
  const time_t nowSec = time(nullptr);
  if (nowSec != lastSec && net.timeValid()) {
    lastSec = nowSec;
    struct tm lt;
    localtime_r(&nowSec, &lt);
    const int64_t localSec = localEpoch(lt);
    const uint8_t want = (uint8_t)(isNightDim(localSec) ? nightLevel : dayLevel);
    if (want != level) { level = want; display.setBrightness(level); }
    // 鬧鐘：NTP 校時後才排程 (規格書第五節第 3-1 點)
    if (NetPortal::Portal::ntpSynced() && !net.logic.setupNoTime()) {
      AlarmSchedule::Event ev[8];
      handleAlarmEvents(ev, alarms.tick((uint32_t)nowSec, ev, 8));
    }
    if (!net.logic.setupNoTime() && mode == M_CLOCK) {
      const Interlude::SchedContext ctx{!player.active() && !api.pairShowing(), isNightDim(localSec), false, nullptr, 0};
      const int id = Interlude::scheduleTick(schedCfg, sched, localSec, ctx, ilRng);
      if (id >= 0 && id < Interlude::ID_COUNT && player.start(id, ilRng.next(), nullptr)) {
        apiHost.log(std::string("穿插動畫：") + DisplayData::ANIM_NAMES[id] + (lt.tm_min == 0 && lt.tm_sec < 2 ? "（整點）" : "（排程）"));
      }
    }
  }

  static uint32_t lastPrint = 0;
  if (ms - lastPrint >= 2000) { lastPrint = ms; printStatus(); }
}

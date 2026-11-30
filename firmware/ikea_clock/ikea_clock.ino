/**
 * IKEA KORTLINJE × XIAO ESP32-C6 正式韌體
 *
 * 階段 1 (實機整合)：顯示時鐘畫面、8 顆按鍵、蜂鳴器、溫濕度 U6、環境光讀值、序列埠狀態輸出。
 * 階段 2：配網熱點、captive portal、NTP 對時、設定網頁 (NetPortal.h)。
 * 階段 3：網頁 API (DeviceApi.h，移植自 simulator/device_api.js)：鬧鐘清單、配對、設定、系統資訊、Log。
 * 尚未包含：鬧鐘響鈴 (排程先不跑)、畫面 / 作品 / 跑馬燈 API、OTA、怪獸模式、穿插動畫 (依規格書第八節逐步加入)。
 *
 * 時間來源：NTP (規格書第五節 3-1：校時前不顯示時間，改顯示連線中 / 熱點畫面)。
 * 序列埠指令：f = 清除存的 Wi-Fi 並重開機。
 *
 * 按鍵 (暫定，完整映射見規格書第八節「延後事項」第 1 點)：
 *   CYCLE 切換時鐘樣式、BRIGHTNESS 亮度 1~8 循環 (都會存進設定)，其他鍵只嗶一聲並在序列埠顯示鍵名。
 *   配對驗證碼顯示中按任一鍵 = 作廢驗證碼 (規格書第五節第 4 點)。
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

static const char *FW_VERSION = "v0.1-dev";

using namespace Kortlinje;

static Display display;
static Buttons keys;
static Climate climate;
static Photocell photocell;
static RetroSounds::SoundPlayer sound;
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
static const char *DEFAULT_SETTINGS =
    "{\"tz\":\"CST-8\",\"brightness\":6,\"nightDim\":{\"enabled\":true,\"from\":\"23:00\",\"to\":\"07:00\",\"level\":1},"
    "\"clockStyle\":\"hybrid\",\"digitFont\":\"default\"}";

static void saveSettings() { cfgPrefs.putString("json", MiniJson::dump(settings).c_str()); }
static const char *tzSetting() { const Value *v = settings.get("tz"); return v && v->isStr() ? v->s.c_str() : "CST-8"; }

// 把設定套用到硬體 / 畫面
static void applyEffects() {
  setenv("TZ", tzSetting(), 1);
  tzset();
  if (const Value *b = settings.get("brightness")) if (b->isInt(1, 8)) { level = (uint8_t)(b->asInt() - 1); display.setBrightness(level); }
  if (const Value *c = settings.get("clockStyle")) if (c->isStr()) { const int i = ClockFace::styleFromId(c->s.c_str()); if (i >= 0) style = (ClockFace::Style)i; }
}

static void loadSettings() {
  cfgPrefs.begin("cfg", false);
  MiniJson::parse(DEFAULT_SETTINGS, settings);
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

// ---------- 網頁 API 的時鐘端 (DeviceApi::Host) ----------
static DeviceApi::LogBuffer logBuf(16384);

struct ClockHost : DeviceApi::Host {
  Preferences prefs;
  void begin() { prefs.begin("api", false); }
  uint32_t now() override { return (uint32_t)time(nullptr); }
  bool timeValid() override { return net.timeValid(); }
  void log(const std::string &text) override { logBuf.add(now(), text); Serial.printf("[log] %s\n", text.c_str()); }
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
};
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
  const int64_t localSec = (int64_t)lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec;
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
  ClockFace::render(frame, style, now());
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
  sound.begin(PIN_BUZZER);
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
    if (api.pairShowing()) api.cancelPair("時鐘按鍵");             // 這次按鍵不做其他事
    else if (k == KEY_CYCLE) {
      style = (ClockFace::Style)((style + 1) % ClockFace::STYLE_COUNT);
      settings.set("clockStyle", Value::str(DisplayData::STYLE_IDS[style]));
      saveSettings();
    } else if (k == KEY_BRIGHTNESS) {
      level = (level + 1) & 7;
      display.setBrightness(level);
      settings.set("brightness", Value::num(level + 1));
      saveSettings();
    }
    beep(2400, 25);
  }

  climate.loop(ms);
  static uint32_t lastLight = 0;
  if (ms - lastLight >= 500) { lastLight = ms; photocell.poll(ms); }

  static uint32_t lastFrame = 0;
  if (ms - lastFrame >= 50) {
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

  static uint32_t lastPrint = 0;
  if (ms - lastPrint >= 2000) { lastPrint = ms; printStatus(); }
}

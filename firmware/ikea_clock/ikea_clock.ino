/**
 * IKEA KORTLINJE × XIAO ESP32-C6 正式韌體
 *
 * 階段 1 (實機整合)：顯示時鐘畫面、8 顆按鍵、蜂鳴器、溫濕度 U6、環境光讀值、序列埠狀態輸出。
 * 階段 2：配網熱點、captive portal、NTP 對時、設定網頁 (NetPortal.h)。
 * 階段 3：網頁 API (DeviceApi.h，移植自 simulator/device_api.js)：鬧鐘清單、配對、設定、系統資訊、Log。
 * 階段 4：畫面設定 (/api/display)：時鐘樣式、數字字型、日期 / 星期輪播、穿插動畫排程；夜間調暗；AM / PM 指示燈。
 * 階段 5：鬧鐘響鈴 (13 主題 / 隨機 / 簡單響法)、貪睡、解除反轉彩蛋、錯過提示；遠端測試 (/api/test)。
 * 階段 6：作品 / 跑馬燈 (/api/works、/api/tickers，存在檔案區 LittleFS)：穿插播放、跑馬燈固定時刻、主畫面作品。
 *   分區表 partitions.csv：韌體 A / B 各 1728 KB、檔案區 576 KB。
 * 階段 7：怪獸模式 (Tamagotchi.h)：時鐘按 ALARM 進入、背面任一鍵或閒置 60 秒回時鐘；時鐘上的怪獸提醒 / 野生挑戰插播、怪獸串場、/api/monster。
 * 階段 8：OTA 無線更新：網頁上傳 .bin (NetPortal 串流 → Update)，驗證通過後重開機，失敗時維持目前版本；鬧鐘響鈴中不接受。
 *
 * 時間來源：NTP (規格書第五節 3-1：校時前不顯示時間，改顯示連線中 / 熱點畫面)。
 * 序列埠指令：f = 清除存的 Wi-Fi 並重開機。
 *
 * 按鍵 (暫定，完整映射見規格書第八節「延後事項」第 1 點)：
 *   CYCLE 切換時鐘樣式、BRIGHTNESS 亮度 1~8 循環 (都會存進設定)、ALARM (頂部) 進入怪獸模式，其他鍵只嗶一聲並在序列埠顯示鍵名。
 *   怪獸模式：SNOOZE / ALARM / BRIGHTNESS / CYCLE = K1 ~ K4 (餵食 / 訓練 / 打掃 / 狀態)，背面任一鍵回到時鐘 (作者 2026-12-03)。
 *   (實機頂部由左到右的排列是 SNOOZE、BRIGHTNESS、CYCLE、ALARM)
 *   怪獸提醒播放中：任一鍵進入怪獸模式。
 *   ALARM 長按 2 秒 (時鐘 / 怪獸模式)：切換全靜音 (除了開機聲與鬧鐘都不出聲，ZZ 燈常亮)；時鐘模式的短按改為放開時才進怪獸模式。
 *   SNOOZE (時鐘模式)：日期 → 星期 → 天氣 → 降雨機率 → 室內溫度 → 濕度 → 回時鐘，停 5 秒沒按自動回時鐘 (作者 2026-12-03)。
 *   配對驗證碼顯示中按任一鍵 = 作廢驗證碼 (規格書第五節第 4 點)。
 *   穿插動畫播放中、日期 / 星期輪播中：任一鍵回到時鐘 (吃掉這次按鍵，與模擬器相同)。
 *   主畫面為作品、正在播作品：任一鍵顯示時間 showSec 秒。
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
#include "esp_heap_caps.h"
#include "esp_attr.h"
#include "esp_ota_ops.h"
#include "nvs.h"
#include <Preferences.h>
#include <LittleFS.h>
#include <Update.h>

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
#include "Tamagotchi.h"

static const char *FW_VERSION = "v0.4-dev";   // 發佈時改成版本號並打 git tag；之後的開發版寫下一版加 -dev (見 CLAUDE.md)

using namespace Kortlinje;

static Display display;
static Buttons keys;
static Climate climate;
static Photocell photocell;
namespace RetroSounds { SoundPlayer player; }
Tamagotchi::MonsterPet Tamagotchi::pet;
static Tamagotchi::MonsterPet &pet = Tamagotchi::pet;
static RetroAlarms::AlarmEngine engine;
static NetPortal::Portal net;
static AlarmSchedule::Scheduler alarms;

static uint8_t frame[ClockFace::N];
static ClockFace::Style style = ClockFace::HYBRID;
static uint8_t level = 5;                      // 顯示亮度 0..7 = 設定的 brightness 1..8
static esp_reset_reason_t resetWhy;
// 當機前的記憶體快照：放在重開機不清除的 RTC 記憶體，每 2 秒更新；不正常重開 (PANIC / 看門狗) 後寫進記錄
struct CrashTrace { uint32_t magic, upSec, heap, minHeap, blk; };
static const uint32_t TRACE_MAGIC = 0x4B4C4D31;   // "KLM1"
RTC_NOINIT_ATTR static CrashTrace rtcTrace;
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
    "\"main\":{\"mode\":\"clock\"},\"petAlert\":{\"enabled\":true},\"digitFont\":\"default\",\"weather\":null,\"silent\":false}";

// 由設定換算成各模組的設定結構
static ClockFace::InfoConfig infoCfg = ClockFace::INFO_DEFAULT;
static ClockFace::DigitFont digitFont = ClockFace::FONT_DEFAULT;
static Interlude::SchedConfig schedCfg;
static ClockFace::MainConfig mainCfg = {false, 0, true, 5, 10};
static int mainLoadedId = -1;                  // 主畫面作品已載入的 id (-1 = 要重新載入)
static int64_t mainKeyUntil = 0;               // 主畫面為作品時：按鍵後顯示時間到幾點 (當地秒)
static int mainFailedId = -1;                  // 讀不到畫格的作品，不要每一格都重讀
static int64_t wxUpdated = 0;                    // 天氣：最近一次成功的 epoch 秒 (0 = 沒有)
static uint32_t wxNextTry = 0;                   // 天氣：下次抓的 millis (0 = 盡快)

// 穿插清單的字串 → 排程代碼：動畫 Id、WORK_BASE + 作品 id、TICKER_BASE + 跑馬燈 id
static int interludeCode(const std::string &s) {
  const bool work = s.rfind("work:", 0) == 0, ticker = s.rfind("ticker:", 0) == 0;
  for (int i = 0; i < Interlude::ALARM_IL_COUNT; i++) if (s == DisplayData::ALARM_IL_IDS[i]) return Interlude::ALARM_BASE + i;
  if (!work && !ticker) return Interlude::idFromName(s.c_str());
  const long n = atol(s.c_str() + (work ? 5 : 7));
  if (n < 1 || n >= 1000) return -1;
  return (work ? Interlude::WORK_BASE : Interlude::TICKER_BASE) + (int)n;
}
static bool silentOn = false;                   // 全靜音 (設定 silent)
static uint32_t silentShowUntil = 0;           // 切換畫面顯示到 (millis，0 = 不顯示)
static bool petAlertOn = true;                 // 怪獸提醒 (時鐘畫面上的照顧提醒 + 野生挑戰上門)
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
        const int id = x.isStr() ? interludeCode(x.s) : -1;
        if (id >= 0 && schedCfg.nIds < 64) schedCfg.ids[schedCfg.nIds++] = (int16_t)id;
      }
  }
  {
    const Value *sv = settings.get("silent");
    const bool s = sv && sv->isBool() && sv->b;
    static bool first = true;
    if (s != silentOn && !first) silentShowUntil = millis() + ClockFace::SILENT_SHOW_MS;   // 網頁切換也顯示 1.5 秒
    silentOn = s;
    first = false;
  }
  if (const Value *pa = settings.get("petAlert")) { const Value *e = pa->get("enabled"); petAlertOn = !(e && e->isBool() && !e->b); }
  // 主畫面：時鐘或作品 (時間短暫出現)
  mainCfg = {false, 0, true, 5, 10};
  if (const Value *m = settings.get("main")) {
    const Value *mode = m->get("mode"), *w = m->get("work"), *ts = m->get("timeShow"), *e = m->get("everyMin"), *s = m->get("showSec");
    if (mode && mode->isStr() && mode->s == "work" && w && w->isNum()) {
      mainCfg.work = true;
      mainCfg.workId = (int)w->asInt();
      mainCfg.timeShowInterval = !(ts && ts->isStr() && ts->s == "key");
      if (e && e->isNum()) mainCfg.everyMin = (int)e->asInt();
      if (s && s->isNum()) mainCfg.showSec = (int)s->asInt();
    }
  }
  mainLoadedId = -1;
  mainFailedId = -1;
  mainKeyUntil = 0;
  // 天氣地點改了：清掉舊資料、馬上重抓
  static std::string wxKey;
  const Value *wp = settings.get("weather");
  const std::string k = wp ? MiniJson::dump(*wp) : "null";
  if (k != wxKey) { wxKey = k; wxUpdated = 0; wxNextTry = 0; }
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
  for (const char *id : DisplayData::ALARM_IL_IDS) settings.get("interlude")->get("ids")->push(Value::str(id));   // 鬧鐘主題預設全勾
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
// 穿插可以是內建動畫 (player)、作品 (ilWork) 或跑馬燈 (ilTicker)，同時只會播一個
static Interlude::Player player;
static Interlude::WorkPlayer ilWork, mainWork;
static Interlude::TickerPlayer ilTicker;
enum IlKind : uint8_t { IL_NONE, IL_ANIM, IL_WORK, IL_TICKER, IL_ALARM };
static Interlude::AlarmPlayer ilAlarm;          // 鬧鐘主題當穿插 (靜音)
static IlKind ilKind = IL_NONE;
static std::vector<uint8_t> ilFrames, mainFrames, tickerBits;
static std::vector<uint16_t> ilDelays, mainDelays, tickerBreaks;
static Interlude::TickerClock tickerClock;
static bool mainShowingWork = false;           // 主畫面作品正在畫面上 (按鍵 = 顯示時間)
static int64_t screenLocalSec = 0;             // 最近一次畫面的當地秒 (按鍵顯示時間用)
static bool ilPet = false;                     // 正在播的是怪獸提醒 (按鍵 → 怪獸模式)
static bool ilActive() { return ilKind != IL_NONE; }
static void ilStop() { player.stop(); ilKind = IL_NONE; ilPet = false; }
// 怪獸造型 (怪獸串場 / 怪獸提醒用目前這隻；播放期間 buffer 要有效)
static uint16_t monSpriteBuf[18];
static Interlude::Sprite monSprite;
static const Interlude::Sprite *currentMonsterSprite() {
  monSprite = Interlude::spriteFromForm(MonsterSprites::FORMS[pet.data().form], monSpriteBuf);
  return &monSprite;
}
static bool ilStartCode(int code, const char *why);   // 定義在 api 之後
static Interlude::Schedule sched;
static Interlude::Rng ilRng(esp_random());
static ClockFace::InfoResult info = {ClockFace::PAGE_CLOCK, -1};
static ClockFace::Manual manualPages;            // SNOOZE 切換的資訊頁

static void logLine(const std::string &text);
// ---------- 天氣 (Open-Meteo，HTTP)：背景工作抓資料，主迴圈套用；每 30 分鐘更新，失敗 5 分鐘後重試 ----------
static const uint32_t WX_EVERY_MS = 30UL * 60 * 1000, WX_RETRY_MS = 5UL * 60 * 1000;
struct WxJob { char path[200]; volatile bool running = false, done = false, ok = false; ClockFace::Weather w{}; };
static WxJob wxJob;
static ClockFace::Weather wxNow{};
// 只用 WiFiClient 送一個 HTTP/1.0 GET (HTTPClient 會連帶加進 TLS，韌體會多 120 KB)
static const char *WX_HOST = "api.open-meteo.com";
static bool wxGet(const char *path, std::string &body) {
  WiFiClient c;
  c.setTimeout(5);
  if (!c.connect(WX_HOST, 80, 5000)) return false;
  c.printf("GET %s HTTP/1.0\r\nHost: %s\r\nUser-Agent: kortlinje-clock\r\nConnection: close\r\n\r\n", path, WX_HOST);
  std::string resp;
  const uint32_t start = millis();
  while ((c.connected() || c.available()) && millis() - start < 8000 && resp.size() < 8192) {
    if (c.available()) { char b[256]; const int n = c.read((uint8_t *)b, sizeof(b)); if (n > 0) resp.append(b, n); }
    else delay(10);
  }
  c.stop();
  if (resp.compare(0, 12, "HTTP/1.1 200") != 0 && resp.compare(0, 12, "HTTP/1.0 200") != 0) return false;
  const size_t h = resp.find("\r\n\r\n");
  if (h == std::string::npos) return false;
  body = resp.substr(h + 4);
  return true;
}
// 抓資料與解析放在獨立函式：body 與 JSON 在函式返回時釋放。
// 直接寫在 wxTask 裡會漏記憶體：vTaskDelete(nullptr) 不會返回，區域變數的解構子永遠不會執行
static void wxFetch() {
  wxJob.ok = false;
  std::string body;
  if (wxGet(wxJob.path, body)) {
    Value j;
    if (MiniJson::parse(body, j) && j.isObj()) {
      const Value *cur = j.get("current"), *daily = j.get("daily");
      const Value *t = cur ? cur->get("temperature_2m") : nullptr, *c = cur ? cur->get("weather_code") : nullptr, *d = cur ? cur->get("is_day") : nullptr;
      const Value *pa = daily ? daily->get("precipitation_probability_max") : nullptr;
      if (t && t->isNum() && c && c->isNum()) {
        wxJob.w.temp = (int)floor(t->n + 0.5);                       // 同 JS Math.round
        wxJob.w.code = (int)c->n;
        wxJob.w.isDay = !(d && d->isNum() && d->n == 0);
        wxJob.w.pop = pa && pa->isArr() && !pa->arr.empty() && pa->arr[0].isNum() ? (int)pa->arr[0].n : 0;
        wxJob.ok = true;
      }
    }
  }
}
static void wxTask(void *) {
  wxFetch();
  wxJob.done = true;
  wxJob.running = false;
  vTaskDelete(nullptr);
}
static const Value *wxPlace() { const Value *w = settings.get("weather"); return w && w->isObj() ? w : nullptr; }
static void wxTick(uint32_t ms) {
  if (wxJob.done) {
    wxJob.done = false;
    Serial.printf("[wx] %s heap=%u\n", wxJob.ok ? "ok" : "fail", (unsigned)ESP.getFreeHeap());   // 診斷
    if (wxJob.ok) { wxNow = wxJob.w; wxUpdated = time(nullptr); wxNextTry = ms + WX_EVERY_MS; }
    else { wxNextTry = ms + WX_RETRY_MS; logLine("天氣更新失敗，5 分鐘後重試"); }
  }
  const Value *p = wxPlace();
  if (!p || wxJob.running || !WiFi.isConnected() || !NetPortal::Portal::ntpSynced()) return;
  if (wxNextTry && (int32_t)(ms - wxNextTry) < 0) return;
  snprintf(wxJob.path, sizeof(wxJob.path),
           "/v1/forecast?latitude=%.4f&longitude=%.4f&current=temperature_2m,weather_code,is_day&daily=precipitation_probability_max&forecast_days=1&timezone=auto",
           p->get("lat")->n, p->get("lon")->n);
  wxJob.running = true;
  wxNextTry = ms + WX_RETRY_MS;                  // 工作卡住也不會一直重開
  if (xTaskCreate(wxTask, "weather", 8192, nullptr, 1, nullptr) != pdPASS) wxJob.running = false;
}
static bool wxValid() { return wxPlace() && ClockFace::weatherFresh(wxUpdated, time(nullptr)); }

// ---------- 鬧鐘響鈴 (模擬器 alarmEvent / userSnooze / userDismiss) ----------
enum Mode : uint8_t { M_CLOCK, M_ALARM, M_SIMPLE, M_MONSTER };
static Mode mode = M_CLOCK;
static const char *const MODE_NAMES[] = {"CLOCK", "ALARM", "SIMPLE", "TAMA"};   // 同模擬器 currentMode
// 怪獸模式 (規格書第四節第 4 點)：60 秒沒按鍵、怪獸也閒著時自動回到時鐘
static const uint32_t MON_IDLE_BACK_MS = 60000;
static uint32_t monLastKeyMs = 0;
static Interlude::PetReminder petRem;
static uint32_t petChallengeShown = 0;          // 已在時鐘上提醒過的野生挑戰 (challengeSerial)
static uint8_t ringingId = 0;              // 排程觸發的鬧鐘 (手動試播 = 0)
static uint32_t simpleStart = 0;
static int simpleLastBeat = -1;
static void logLine(const std::string &text);

static void startSimple() {
  RetroSounds::player.muted = false;           // 鬧鐘不受全靜音影響
  mode = M_SIMPLE;
  simpleStart = millis();
  simpleLastBeat = -1;
}
static void logLine(const std::string &text);
static ClockFace::Hold alarmHold;               // ALARM 鍵長按判斷
static bool alarmPendingShort = false;          // 時鐘模式 ALARM 短按：放開時才進怪獸模式
static void saveSettings();
static void toggleSilent() {
  silentOn = !silentOn;
  settings.set("silent", Value::boolean(silentOn));
  saveSettings();
  silentShowUntil = millis() + ClockFace::SILENT_SHOW_MS;
  logLine(silentOn ? "全靜音：開（長按 ALARM）" : "全靜音：關（長按 ALARM）");
}
static void enterMonster(const char *why) {
  ilStop();
  if (mode != M_MONSTER) monLastKeyMs = millis();
  mode = M_MONSTER;
  display.setIndicator(IND_AM, false);
  display.setIndicator(IND_PM, false);
  logLine(std::string("進入怪獸模式（") + why + "）");
}
static void exitMonster(const char *why) {
  mode = M_CLOCK;
  logLine(std::string("回到時鐘（") + why + "）");
}
static void startTheme(int theme) {
  RetroSounds::player.muted = false;           // 鬧鐘不受全靜音影響 (前奏在 trigger 裡就會發聲)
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
      ilStop();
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
  bool isRinging() override { return mode == M_ALARM || mode == M_SIMPLE; }
  int32_t utcOffset(uint32_t t) override {
    const time_t tt = t;
    struct tm lt;
    localtime_r(&tt, &lt);
    return (int32_t)(localEpoch(lt) - (int64_t)t);
  }
  bool timeValid() override { return net.timeValid(); }
  void log(const std::string &text) override { logLine(text); }
  void showPairCode(const std::string &code, int sec) override { pairCode = code; pairTotal = sec * 1000u; pairUntil = millis() + pairTotal; }
  void hidePairCode() override { pairCode.clear(); releasePairLamps(); }
  // 作品 / 跑馬燈：檔案區 (LittleFS)。先寫暫存檔再改名，空間不足時舊檔不會被截斷
  std::string fileGet(const char *p) override {
    if (!LittleFS.exists(p)) return "";
    File f = LittleFS.open(p, "r");
    if (!f) return "";
    std::string s;
    s.resize(f.size());
    const size_t n = f.read((uint8_t *)&s[0], s.size());
    f.close();
    s.resize(n);
    return s;
  }
  bool fileSet(const char *p, const std::string &v) override {
    const std::string tmp = std::string(p) + ".tmp";
    File f = LittleFS.open(tmp.c_str(), "w");
    if (!f) return false;
    const size_t n = f.write((const uint8_t *)v.data(), v.size());
    f.close();
    if (n != v.size()) { LittleFS.remove(tmp.c_str()); return false; }
    return LittleFS.rename(tmp.c_str(), p);
  }
  void fileRemove(const char *p) override { if (LittleFS.exists(p)) LittleFS.remove(p); }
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
    o.set("mode", Value::str(MODE_NAMES[mode]));
    o.set("fsUsed", Value::num(LittleFS.usedBytes()));
    // 天氣與室內溫濕度 (網頁設定頁顯示)
    if (wxValid()) {
      Value w = Value::object();
      w.set("temp", Value::num(wxNow.temp)); w.set("code", Value::num(wxNow.code));
      w.set("isDay", Value::boolean(wxNow.isDay)); w.set("pop", Value::num(wxNow.pop)); w.set("updated", Value::num((double)wxUpdated));
      o.set("weather", w);
    } else o.set("weather", Value());
    if (climate.valid) {
      Value c = Value::object();
      c.set("tenthsC", Value::num(climate.tenthsC)); c.set("humidity", Value::num(climate.humidity));
      o.set("indoor", c);
    } else o.set("indoor", Value());
    o.set("fsTotal", Value::num(LittleFS.totalBytes()));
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
  // 遠端測試 (模擬器 runRemoteTest)
  bool runTest(const std::string &cmd) override {
    if (cmd.rfind("pet:", 0) == 0) {
      if (mode == M_ALARM || mode == M_SIMPLE) return false;
      const std::string c = cmd.substr(4);
      pet.debug(c.c_str());
      if (c != "sound") enterMonster("遠端測試");      // 同模擬器 monDebug：切到怪獸模式
      return true;
    }
    if (cmd.rfind("theme:", 0) == 0) { ilStop(); ringingId = 0; startTheme(atoi(cmd.c_str() + 6)); return true; }
    if (cmd == "simple") { ilStop(); ringingId = 0; startSimple(); return true; }
    if (cmd == "missed") { alarms.testMissed(now()); return true; }
    if (cmd.rfind("interlude:", 0) == 0) {
      if (mode == M_MONSTER) exitMonster("遠端試播");   // 同模擬器 startInterlude：切回時鐘
      if (mode != M_CLOCK) return false;
      const int code = interludeCode(cmd.substr(10));
      if (code < 0) return false;
      ilStop();
      mainKeyUntil = 0;
      return ilStartCode(code, "遠端試播");
    }
    return false;
  }
  // 怪獸分頁 (唯讀)：同模擬器 monsterStatus，造型點陣一併回傳 ('#' = 亮)
  static Value spriteRows(uint8_t form) {
    const MonsterSprites::Form &f = MonsterSprites::FORMS[form];
    Value rows = Value::array();
    for (int r = 0; r < f.h[0]; r++) {
      std::string line;
      for (int c = 0; c < f.w; c++) line += (f.body[0][r] >> (f.w - 1 - c)) & 1 ? '#' : '.';
      rows.push(Value::str(line));
    }
    return rows;
  }
  bool monster(Value &o) override {
    static const char *const STAGE_NAMES[] = {"蛋", "幼年期", "成長期", "成熟期", "完全體"};
    const Tamagotchi::PetData &m = pet.data();
    auto spName = [](const Tamagotchi::PetData &d) { return d.species >= 0 ? MonsterSprites::SPECIES_NAMES[d.species] : ""; };
    const uint8_t stage = pet.stage();
    o = Value::object();
    o.set("form", Value::num(m.form));
    o.set("species", Value::num(m.species));
    o.set("speciesName", Value::str(spName(m)));
    o.set("formName", Value::str(MonsterSprites::FORM_NAMES[m.form]));
    o.set("stage", Value::num(stage));
    o.set("stageName", Value::str(STAGE_NAMES[stage]));
    o.set("ageMin", Value::num(m.ageMin));
    o.set("hunger", Value::num(m.hunger));
    o.set("mood", Value::num(m.mood));
    o.set("power", Value::num(m.power));
    o.set("poop", Value::num(m.poop));
    o.set("sick", Value::boolean(m.sick));
    o.set("sleeping", Value::boolean(pet.sleeping()));
    o.set("wins", Value::num(m.wins));
    o.set("losses", Value::num(m.losses));
    o.set("nextEvolveMin", stage <= 3 ? Value::num(m.ageMin >= Tamagotchi::EVOLVE_AT[stage] ? 0 : Tamagotchi::EVOLVE_AT[stage] - m.ageMin) : Value());
    o.set("sprite", spriteRows(m.form));
    Value dex = Value::array();
    for (uint8_t i = 0; i < pet.dexCount(); i++) {
      const Tamagotchi::PetData &d = pet.dexAt(i);
      Value e = Value::object();
      e.set("form", Value::num(d.form));
      e.set("speciesName", Value::str(spName(d)));
      e.set("formName", Value::str(MonsterSprites::FORM_NAMES[d.form]));
      e.set("stage", Value::num(Tamagotchi::MonsterPet::stageOf(d.form)));
      e.set("ageMin", Value::num(d.ageMin));
      e.set("active", Value::boolean(i == pet.activeIndex()));
      e.set("sprite", spriteRows(d.form));
      dex.push(e);
    }
    o.set("dex", dex);
    return true;
  }
};
static void logLine(const std::string &text) { logBuf.add((uint32_t)time(nullptr), text); Serial.printf("[log] %s\n", text.c_str()); }
static ClockHost apiHost;
static size_t otaSize = 1, otaGot = 0;
static bool otaBadImage = false;                 // 第一段就不是 ESP32 韌體
static uint32_t otaRebootAt = 0;                 // OTA 驗證通過後重開機的時間 (0 = 無)
static DeviceApi::Api api(apiHost, alarms);

// 開始一段穿插：code = 動畫 Id / WORK_BASE + 作品 id / TICKER_BASE + 跑馬燈 id (模擬器 startInterlude)
static bool ilStartCode(int code, const char *why) {
  std::string name;
  if (code >= Interlude::ALARM_BASE) {
    if (code - Interlude::ALARM_BASE >= Interlude::ALARM_IL_COUNT || !ilAlarm.start(code - Interlude::ALARM_BASE, ilRng.next())) return false;
    player.stop();
    ilKind = IL_ALARM;
    name = DisplayData::ALARM_IL_NAMES[code - Interlude::ALARM_BASE];
  } else if (code >= Interlude::TICKER_BASE) {
    const Value *t = api.findTicker(code - Interlude::TICKER_BASE);
    if (!t) return false;
    tickerBits = DeviceApi::b64Decode(t->get("b64")->s);
    tickerBreaks.clear();
    for (const Value &b : t->get("breaks")->arr) tickerBreaks.push_back((uint16_t)b.asInt());
    const std::string &sp = t->get("speed")->s;
    ilTicker.start(tickerBits.data(), (int)t->get("w")->asInt(), (int)t->get("h")->asInt(), tickerBreaks.data(), (int)tickerBreaks.size(),
                   t->get("mode")->s == "scroll", sp == "slow" ? Interlude::TICKER_SLOW : sp == "fast" ? Interlude::TICKER_FAST : Interlude::TICKER_MID);
    player.stop();
    ilKind = IL_TICKER;
    name = "跑馬燈「" + t->get("text")->s + "」";
  } else if (code >= Interlude::WORK_BASE) {
    const DeviceApi::Api::WorkMeta *w = api.findWork(code - Interlude::WORK_BASE);
    if (!w || !api.loadWork(w->id, ilFrames, ilDelays)) return false;
    ilWork.start(ilFrames.data(), ilDelays.data(), (int)ilDelays.size());
    player.stop();
    ilKind = IL_WORK;
    name = "作品「" + w->name + "」";
  } else if (code == Interlude::PET_CALL) {
    // 怪獸提醒 (規格書第四節第 7 點；野生挑戰上門也用這一段)
    const Interlude::PetEnv env{pet.data().sick != 0};
    if (!player.start(code, ilRng.next(), currentMonsterSprite(), &env)) return false;
    ilKind = IL_ANIM;
    ilPet = true;
    name = "怪獸提醒";
  } else {
    if (code >= Interlude::ID_COUNT || !player.start(code, ilRng.next(), currentMonsterSprite())) return false;
    ilKind = IL_ANIM;
    name = DisplayData::ANIM_NAMES[code];
  }
  apiHost.log("穿插動畫：" + name + "（" + why + "）");
  return true;
}

// 主畫面作品：需要時才從檔案區載入畫格
static bool mainWorkReady() {
  if (mainLoadedId == mainCfg.workId) return true;
  if (mainFailedId == mainCfg.workId || !api.findWork(mainCfg.workId)) return false;
  if (!api.loadWork(mainCfg.workId, mainFrames, mainDelays)) { mainFailedId = mainCfg.workId; return false; }
  mainWork.start(mainFrames.data(), mainDelays.data(), (int)mainDelays.size());
  mainLoadedId = mainCfg.workId;
  return true;
}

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
  rtcTrace = {TRACE_MAGIC, millis() / 1000, ESP.getFreeHeap(), ESP.getMinFreeHeap(), ESP.getMaxAllocHeap()};
  const ClockFace::Time t = now();
  Serial.printf("%02d:%02d:%02d  top=%4u(idle %4d) rear=%4u(idle %4d) held=%s  ",
                t.h, t.m, t.s, (unsigned)Buttons::readAvg(PIN_TOP), keys.top.idle,
                (unsigned)Buttons::readAvg(PIN_REAR), keys.rear.idle, keyName(keys.held()));
  if (climate.valid) Serial.printf("U6=%d.%dC %u%%  ", climate.tenthsC / 10, abs(climate.tenthsC % 10), climate.humidity);
  else Serial.print("U6=----  ");
  // heap = 目前可用 / min = 開機以來最低 / blk = 最大連續區塊 (診斷記憶體洩漏與碎片)；up = 開機分鐘數
  Serial.printf("light=%umV(%s)  lvl=%u  heap=%u min=%u blk=%u up=%lum  net=%s%s ip=%s time=%s\n", (unsigned)photocell.lastMv,
                photocell.detected ? "lit" : "dark", level, (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMinFreeHeap(),
                (unsigned)ESP.getMaxAllocHeap(), (unsigned long)(millis() / 60000),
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
  display.setIndicator(IND_ZZ, silentOn);       // 全靜音期間 ZZ 燈常亮
  if (silentShowUntil && (int32_t)(ms - silentShowUntil) < 0) { ClockFace::renderSilent(frame, silentOn); return; }
  silentShowUntil = 0;
  if (mode == M_MONSTER) {
    struct PetSink { void drawPixel(int x, int y, bool on) { if (x >= 0 && x < ClockFace::W && y >= 0 && y < ClockFace::H) frame[y * ClockFace::W + x] = on; } } sink;
    pet.render(sink, ms);
    return;
  }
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
  static uint32_t lastMs = 0;
  const uint32_t dt = lastMs ? (ms - lastMs < 250 ? ms - lastMs : 250) : 0;
  lastMs = ms;
  screenLocalSec = localSec;
  if (ilActive()) {
    // 穿插動畫：整個畫面換成動畫 / 作品 / 跑馬燈 (時鐘畫面只給數字崩解當素材)
    bool done;
    if (ilKind == IL_ANIM) {
      static uint8_t ilClock[ClockFace::N];
      memset(ilClock, 0, sizeof(ilClock));
      ClockFace::render(ilClock, style, t, digitFont);
      const Interlude::Input in{ilClock, t.h * 60 + t.m};
      player.advance(dt, in);
      player.render(frame, in);
      done = player.done();
    } else if (ilKind == IL_WORK) { ilWork.advance(dt); ilWork.render(frame); done = ilWork.done(); }
    else if (ilKind == IL_ALARM) { ilAlarm.advance(dt); ilAlarm.render(frame); done = ilAlarm.done(); }
    else { ilTicker.advance(dt); ilTicker.render(frame); done = ilTicker.done(); }
    if (done) { ilStop(); apiHost.log("穿插動畫結束（播完）"); }
    return;
  }
  // SNOOZE 切換的資訊頁 (優先於主畫面作品與自動輪播)
  const ClockFace::ManualPage mp = ClockFace::manualPage(manualPages, ms);
  if (mp != ClockFace::MP_NONE) {
    const ClockFace::Weather *wx = wxValid() ? &wxNow : nullptr;
    const ClockFace::Indoor in{climate.tenthsC, climate.humidity};
    if (mp == ClockFace::MP_DATE) ClockFace::renderDate(frame, t, infoCfg.dateFormat);
    else if (mp == ClockFace::MP_WEEKDAY) ClockFace::renderWeekday(frame, t, infoCfg.weekdayFormat);
    else if (mp == ClockFace::MP_WEATHER) ClockFace::renderWeather(frame, wx);
    else if (mp == ClockFace::MP_RAIN) ClockFace::renderRain(frame, wx);
    else if (mp == ClockFace::MP_INDOOR) ClockFace::renderIndoor(frame, climate.valid ? &in : nullptr);
    else ClockFace::renderHumidity(frame, climate.valid ? &in : nullptr);
    mainShowingWork = false;
    return;
  }
  if (mainCfg.work && !ClockFace::mainShowsTime(mainCfg, localSec, mainKeyUntil) && mainWorkReady()) {
    // 主畫面為作品：循環播放；時間只在 mainShowsTime 為真時出現
    if (mainWork.done()) mainWork.start(mainFrames.data(), mainDelays.data(), (int)mainDelays.size());
    mainWork.advance(dt);
    mainWork.render(frame);
    info = {ClockFace::PAGE_CLOCK, -1};
    mainShowingWork = true;
    return;
  }
  mainShowingWork = false;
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
  pet.begin();
  apiHost.begin();
  if (!LittleFS.begin(true)) Serial.println("LittleFS mount failed");   // 第一次 (或分區變更後) 會自動格式化
  api.begin();
  net.authorizer = [](const String &token) { return api.authorize(token.c_str()) >= 0; };
  net.apiHandler = [](const String &method, const String &path, const String &body, const String &token, String &json) {
    // 診斷：/api/log 從開始處理到 JSON 字串組好為止，可用記憶體最低掉到多少
    const bool isLog = path.startsWith("/api/log");
    const uint32_t before = ESP.getFreeHeap();
    if (isLog) heap_caps_monitor_local_minimum_free_size_start();
    DeviceApi::Response r = api.handle(method.c_str(), path.c_str(), body.c_str(), token.c_str());
    json = MiniJson::dump(r.json).c_str();
    if (isLog) {
      const uint32_t low = heap_caps_get_minimum_free_size(MALLOC_CAP_DEFAULT);
      heap_caps_monitor_local_minimum_free_size_stop();
      Serial.printf("[api] %s status=%d json=%u heap=%u low=%u (used %u)\n", path.c_str(), r.status, (unsigned)json.length(),
                    (unsigned)before, (unsigned)low, (unsigned)(before - low));
    }
    return r.status;
  };
  // OTA：WebServer 把 .bin 一段段交給 Update；檢查與狀態都在 DeviceApi (與模擬器相同)
  net.ota.begin = [](const String &name, size_t size, const String &token, String &json) {
    Value b = Value::object();
    b.set("name", Value::str(name.c_str()));
    b.set("size", Value::num((double)size));
    DeviceApi::Response r = api.handle("POST", "/api/update", MiniJson::dump(b), token.c_str());
    if (r.status == 200 && !Update.begin(size, U_FLASH)) { api.otaFail("write"); r = DeviceApi::fail(500, "write"); }
    if (r.status == 200) { otaSize = size; otaGot = 0; otaBadImage = false; ilStop(); }
    json = MiniJson::dump(r.json).c_str();
    return r.status;
  };
  net.ota.write = [](const uint8_t *buf, size_t len) {
    // 第一段先看 ESP32 韌體標頭 (0xE9)：Update 遇到沒有標頭的檔案會當成加密韌體去解密，錯誤碼看不出是檔案不對
    if (otaGot == 0 && len && buf[0] != 0xE9) { otaBadImage = true; return false; }
    if (Update.write(const_cast<uint8_t *>(buf), len) != len) return false;
    otaGot += len;
    api.otaProgress((int)(otaGot * 100 / otaSize));
    return true;
  };
  net.ota.end = [](bool complete, String &json) {
    DeviceApi::Response r = DeviceApi::ok();
    if (!complete) {
      // 寫入失敗 (第一段不是 ESP32 韌體 = 驗證失敗) 或上傳中斷：放棄寫入，維持目前版本
      const uint8_t e = Update.getError();
      const char *err = otaBadImage || e == UPDATE_ERROR_MAGIC_BYTE || e == UPDATE_ERROR_DECRYPT ? "verify" : !Update.hasError() ? "aborted" : "write";
      Update.abort();
      api.otaFail(err);
      r = DeviceApi::fail(400, err);
    } else {
      api.otaVerify();
      if (Update.end()) {
        apiHost.prefs.putString("otaName", api.otaName().c_str());
        api.otaReboot();
        otaRebootAt = millis() | 1;              // 留 1.5 秒讓網頁看到「重新開機中」
      } else {
        api.otaFail("verify");
        r = DeviceApi::fail(400, "verify");
      }
    }
    json = MiniJson::dump(r.json).c_str();
    return r.status;
  };
  apiHost.log("時鐘開機");
  if (rtcTrace.magic == TRACE_MAGIC && (resetWhy == ESP_RST_PANIC || resetWhy == ESP_RST_INT_WDT || resetWhy == ESP_RST_TASK_WDT ||
                                         resetWhy == ESP_RST_WDT)) {
    char b[160];
    snprintf(b, sizeof(b), "上次當機前：可用 %u KB、最低 %u KB、最大區塊 %u KB、已開機 %u 分", (unsigned)(rtcTrace.heap / 1024),
             (unsigned)(rtcTrace.minHeap / 1024), (unsigned)(rtcTrace.blk / 1024), (unsigned)(rtcTrace.upSec / 60));
    apiHost.log(b);
  }
  rtcTrace.magic = 0;
  if (apiHost.prefs.isKey("otaName")) {           // 上一次 OTA 完成後的第一次開機
    api.otaBooted(apiHost.prefs.getString("otaName", "").c_str());
    apiHost.prefs.remove("otaName");
  }
  // 跑馬燈固定時刻的「已播」紀錄 (重開機不重播；30 分鐘內沒播過才補播)
  if (apiHost.prefs.getBytesLength("tkClock") == sizeof(tickerClock)) apiHost.prefs.getBytes("tkClock", &tickerClock, sizeof(tickerClock));
  tickerClock.dirty = false;

  beep(2000, 60);
  if (resetWhy == ESP_RST_BROWNOUT) { delay(100); beep(600, 400); }
}

void loop() {
  const uint32_t ms = millis();

  // 顯示晶片定期重設 (每秒一顆輪流)：被雜訊 / 瞬間掉電打成關顯示時自動恢復
  static uint32_t refreshMs = 0;
  if (ms - refreshMs >= 1000) { refreshMs = ms; display.refreshStep(); }

  const Key k = keys.poll(ms);
  if (k != KEY_NONE) {
    Serial.printf("key %s\n", keyName(k));
    const Mode before = mode;
    // ALARM 長按 2 秒切換全靜音 (時鐘與怪獸模式；響鈴中不算)
    if (k == KEY_ALARM_TOP && !((mode == M_ALARM && !engine.isDismissed) || mode == M_SIMPLE)) { ClockFace::holdDown(alarmHold, ms); alarmPendingShort = false; }
    if ((mode == M_ALARM && !engine.isDismissed) || mode == M_SIMPLE) {
      if (k == KEY_SNOOZE) userSnooze(); else userDismiss();
    }
    else if (mode == M_ALARM) {}                                       // 反轉彩蛋播放中：不理會
    else if (api.pairShowing()) api.cancelPair("時鐘按鍵");             // 這次按鍵不做其他事
    else if (mode == M_MONSTER) {
      // 怪獸模式：頂部 4 鍵 = K1 ~ K4，背面任一鍵 = 回到時鐘
      monLastKeyMs = ms;
      if (k >= KEY_SET) exitMonster("背面鍵");
      else pet.key((uint8_t)(k - KEY_SNOOZE + 1));
    }
    else if (alarms.missedCount()) { alarms.ackAllMissed(); logLine("錯過鬧鐘提示已在時鐘上確認"); }
    else if (ilPet) { ilStop(); apiHost.log("穿插動畫結束（按鍵 → 怪獸模式）"); enterMonster("按鍵"); }   // 怪獸提醒：任一鍵進入怪獸模式
    else if (ilActive()) { ilStop(); apiHost.log("穿插動畫結束（按鍵）"); }
    else if (k == KEY_SNOOZE) {                                         // 資訊頁切換 (日期 → 星期 → 天氣 → 降雨 → 室內溫度 → 濕度 → 時鐘)
      if (info.page != ClockFace::PAGE_CLOCK) infoDismissedCycle = info.cycle;
      ClockFace::manualKey(manualPages, ms);
    }
    else if (mainShowingWork) { mainKeyUntil = screenLocalSec + mainCfg.showSec; mainShowingWork = false; }   // 主畫面作品：按鍵顯示時間
    else if (info.page != ClockFace::PAGE_CLOCK) infoDismissedCycle = info.cycle;
    else if (k == KEY_CYCLE) {
      style = (ClockFace::Style)((style + 1) % ClockFace::STYLE_COUNT);
      settings.set("clockStyle", Value::str(DisplayData::STYLE_IDS[style]));
      saveSettings();
    } else if (k == KEY_BRIGHTNESS) {
      dayLevel = (dayLevel + 1) & 7;
      settings.set("brightness", Value::num(dayLevel + 1));
      saveSettings();
    } else if (k == KEY_ALARM_TOP) alarmPendingShort = true;   // 短按 = 放開時才進怪獸模式 (分辨長按)
    if (mode == M_CLOCK || before == M_CLOCK) RetroSounds::player.tone(2400, 25);   // 按鍵回饋 (響鈴中不蓋掉鬧鐘聲；怪獸模式由怪獸自己發聲)
  }

  // ALARM 長按：按滿 2 秒切換全靜音；放開時若是短按才進怪獸模式
  if (alarmHold.down) {
    if (keys.held() != KEY_ALARM_TOP) {
      const ClockFace::HoldResult r = ClockFace::holdUp(alarmHold, ms);
      if (r == ClockFace::HOLD_LONG) toggleSilent();
      else if (r == ClockFace::HOLD_SHORT && alarmPendingShort && mode == M_CLOCK) enterMonster("按鍵");
      alarmPendingShort = false;
    } else if (ClockFace::holdTick(alarmHold, ms)) { alarmPendingShort = false; toggleSilent(); }
  }
  // 全靜音：鬧鐘以外不出聲
  {
    const bool m = silentOn && mode != M_ALARM && mode != M_SIMPLE;
    if (m != RetroSounds::player.muted) { if (m) RetroSounds::player.stop(); RetroSounds::player.muted = m; }
  }
  engine.update();
  // 怪獸世界不論顯示哪個模式都在走；鬧鐘響時不自動發聲
  pet.quiet = mode == M_ALARM || mode == M_SIMPLE;
  pet.update();
  if (mode == M_MONSTER) {
    if (ms - monLastKeyMs > MON_IDLE_BACK_MS && pet.idle()) exitMonster("閒置 60 秒");
    // 主人正在看怪獸：算是提醒過了，回到時鐘後 15 分鐘內不再插播提醒
    else if (net.timeValid() && (petRem.has || pet.needsCare())) {
      struct tm lt; const time_t t = time(nullptr); localtime_r(&t, &lt);
      petRem.has = true;
      petRem.nextAt = localEpoch(lt) + Interlude::PET_REMIND_SEC;
    }
  }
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
  wxTick(ms);
  if (otaRebootAt && millis() - otaRebootAt >= 1500) { Serial.println("OTA done, restarting"); delay(50); ESP.restart(); }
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

  // 野生挑戰上門 (時鐘畫面)：立即插播怪獸提醒 (中斷一般穿插動畫)，每次挑戰只播一次
  if (mode == M_CLOCK && net.timeValid() && !net.logic.setupNoTime() && petAlertOn && pet.challengeActive() &&
      pet.challengeSerial() != petChallengeShown && !api.pairShowing() && !ilPet && pet.stage() >= 1) {
    petChallengeShown = pet.challengeSerial();
    if (ilActive()) { ilStop(); apiHost.log("穿插動畫結束（野生挑戰）"); }
    ilStartCode(Interlude::PET_CALL, "野生挑戰上門");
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
      // 怪獸提醒 (規格書第四節第 7 點，模擬器 petClockTick)：需要照顧時立即插播，之後每 15 分鐘
      const bool pairing = api.pairShowing(), night = isNightDim(localSec);
      if (Interlude::petReminderTick(petAlertOn, petRem, localSec, {pet.needsCare(), pet.sleeping(), !ilActive() && !pairing}))
        ilStartCode(Interlude::PET_CALL, "怪獸需要照顧");
      // 跑馬燈固定時刻 (優先於一般排程；主畫面是作品時照樣播)
      Interlude::TickerTime tt[DeviceApi::MAX_TICKERS];
      uint16_t tids[DeviceApi::MAX_TICKERS], wids[DeviceApi::MAX_WORKS];
      int nt = 0, nw = 0;
      for (const Value &t : api.tickers().arr) {
        if (nt >= DeviceApi::MAX_TICKERS) break;
        const Value *at = t.get("at");
        const int id = (int)t.get("id")->asInt();
        tt[nt] = {(uint16_t)id, (int16_t)(at && at->isStr() ? hhmmMin(at) : -1)};
        tids[nt++] = (uint16_t)id;
      }
      for (const DeviceApi::Api::WorkMeta &w : api.works()) if (nw < DeviceApi::MAX_WORKS) wids[nw++] = (uint16_t)w.id;
      const int tid = Interlude::tickerTimeTick(tt, nt, tickerClock, localSec, {!ilActive() && !pairing, night, schedCfg.nightQuiet});
      if (tickerClock.dirty) {                       // 存檔前去掉已刪除的跑馬燈
        tickerClock.dirty = false;
        Interlude::TickerClock keep;
        for (int k = 0; k < tickerClock.n; k++)
          for (int i = 0; i < nt; i++)
            if (tids[i] == tickerClock.id[k]) { keep.id[keep.n] = tickerClock.id[k]; keep.occ[keep.n++] = tickerClock.occ[k]; break; }
        tickerClock = keep;
        apiHost.prefs.putBytes("tkClock", &tickerClock, sizeof(tickerClock));
      }
      if (tid >= 0) ilStartCode(tid, "固定時刻");
      else {
        // 主畫面是作品時不穿插 (主次對調)
        const Interlude::SchedContext ctx{!(ilActive() || pairing || mainCfg.work), night, true, wids, nw, tids, nt};
        const int id = Interlude::scheduleTick(schedCfg, sched, localSec, ctx, ilRng);
        if (id >= 0) ilStartCode(id, lt.tm_min == 0 && lt.tm_sec < 2 ? "整點" : "排程");
      }
    }
  }

  static uint32_t lastPrint = 0;
  if (ms - lastPrint >= 2000) { lastPrint = ms; printStatus(); }
}

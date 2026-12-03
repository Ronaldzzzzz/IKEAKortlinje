#pragma once
#include <Arduino.h>
#include <Preferences.h>
#include <time.h>

/**
 * 鬧鐘排程：資料模型、響鈴 / 貪睡 / 錯過狀態機、斷電補判、NVS 存檔
 *
 * 逐行移植自 simulator/alarm_core.js (唯一原始碼)，tests/host/test_alarm_schedule.cpp 逐步比對兩者。
 * 函式對照：addAlarm→add、updateAlarm→update、deleteAlarm→remove、tick、snooze、dismiss、
 *           ackMissed、ackAllMissed、latestOccurrence、advance、recordMissed、disableIfOneShot、allocId。
 *
 * 用法 (主迴圈)：
 *   alarms.begin();                                  // setup()，NVS 命名空間 "alarms"
 *   // 時區由主程式 setenv("TZ", ...) + tzset() 設定；NTP 校時成功前不要呼叫 tick()
 *   AlarmSchedule::Event ev[8];                      // 緩衝不夠時會少報 EV_MISSED，但一定保留 EV_RING
 *   uint8_t n = alarms.tick(time(nullptr), ev, 8);   // 每秒一次
 *   for (i < n) EV_RING → 依 alarms.find(ev[i].id)->style 播放；EV_SNOOZED / EV_STOP / EV_MISSED → 停止響鈴回時鐘；
 *               EV_DISMISSED → 播反轉彩蛋
 */
namespace AlarmSchedule {

static const uint8_t MAX_ALARMS = 64;
static const uint8_t THEME_COUNT = 13;
static const uint8_t LABEL_MAX_BYTES = 15;
static const uint32_t DAY = 86400;
enum Style : uint8_t { STYLE_RANDOM = 0, STYLE_SIMPLE = 1, STYLE_THEME = 2 };
enum { ERR_FULL = -1, ERR_INVALID = -2 };

struct Alarm {
  uint8_t id, hour, minute, days /*bit0=週一…bit6=週日，0=只響一次*/, enabled, style, theme, snooze;
  char label[16];      // UTF-8，最多 15 bytes
  uint32_t armedAt;    // 新增 / 修改的時間點：早於此的應響時間不算
  uint32_t lastFired;  // 最後一次觸發的應響時間 (0 = 從未)
};
struct Settings { uint8_t ringMin = 2, maxAuto = 3, defaultSnooze = 9; };
struct Active { uint8_t id = 0 /*0 = 無*/, phase = 0 /*0 ring, 1 snooze*/, autoRounds = 0, pad = 0; uint32_t occurrence = 0, phaseStart = 0; };
struct Missed { uint8_t id, count, pad[2]; uint32_t last; };
enum EventType : uint8_t { EV_RING, EV_SNOOZED, EV_DISMISSED, EV_MISSED, EV_STOP };
struct Event { EventType type; uint8_t id; bool autoSnooze; };

class Scheduler {
public:
  void begin() {
    bootPending = true;   // 開機後第一次 tick 重新發出目前響鈴狀態 (避免接回後第一輪靜音)
    prefs.begin("alarms", false);
    if (prefs.getUChar("ver", 0) != 1) { save(); return; }
    prefs.getBytes("set", &cfg, sizeof(cfg));
    n = prefs.getUChar("n", 0);
    if (n > MAX_ALARMS) n = 0;
    if (n) prefs.getBytes("list", list, n * sizeof(Alarm));
    nextId = prefs.getUChar("nid", 1);
    prefs.getBytes("act", &act, sizeof(act));
    nMissed = prefs.getUChar("nm", 0);
    if (nMissed > MAX_ALARMS) nMissed = 0;
    if (nMissed) prefs.getBytes("miss", missed, nMissed * sizeof(Missed));
  }

  static bool valid(const Alarm &a) {
    if (a.hour > 23 || a.minute > 59 || a.days > 127 || a.style > 2) return false;
    if (a.style == STYLE_THEME && a.theme >= THEME_COUNT) return false;
    if (a.snooze < 1 || a.snooze > 30) return false;
    return strnlen(a.label, sizeof(a.label)) <= LABEL_MAX_BYTES;
  }

  int add(const Alarm &in, uint32_t now) {
    if (n >= MAX_ALARMS) return ERR_FULL;
    Alarm a = in;
    a.label[sizeof(a.label) - 1] = 0;
    if (!valid(a)) return ERR_INVALID;
    a.id = allocId();
    a.armedAt = now;
    a.lastFired = 0;
    list[n++] = a;
    save();
    return a.id;
  }

  // 修改 / 刪除正在響或貪睡的鬧鐘會產生 EV_STOP (寫入 out，數量寫入 *nOut)
  bool update(uint8_t id, const Alarm &in, uint32_t now, Event *out = nullptr, uint8_t *nOut = nullptr) {
    if (nOut) *nOut = 0;
    Alarm *a = find(id);
    if (!a) return false;
    Alarm m = in;
    m.label[sizeof(m.label) - 1] = 0;
    m.id = id; m.lastFired = a->lastFired;
    if (!valid(m)) return false;
    m.armedAt = now;
    *a = m;
    clearActiveIf(id, out, nOut);
    save();
    return true;
  }

  bool remove(uint8_t id, Event *out = nullptr, uint8_t *nOut = nullptr) {
    if (nOut) *nOut = 0;
    int i = indexOf(id);
    if (i < 0) return false;
    memmove(&list[i], &list[i + 1], (n - i - 1) * sizeof(Alarm));
    n--;
    clearActiveIf(id, out, nOut);
    for (int k = 0; k < nMissed;) {
      if (missed[k].id == id) { memmove(&missed[k], &missed[k + 1], (nMissed - k - 1) * sizeof(Missed)); nMissed--; }
      else k++;
    }
    save();
    return true;
  }

  uint8_t tick(uint32_t now, Event *out, uint8_t max) {
    const Active before = bootPending ? Active() : act;
    bootPending = false;
    uint8_t missedIds[MAX_ALARMS + 1];
    uint8_t nm = 0;

    // 1. 未觸發的應響時間，依時間先後 (同時間 id 小者優先) 逐一處理
    struct Due { uint32_t occ; uint8_t id; } due[MAX_ALARMS];
    uint8_t nd = 0;
    for (uint8_t i = 0; i < n; i++) {
      const Alarm &a = list[i];
      if (!a.enabled) continue;
      uint32_t occ = latestOccurrence(a, now);
      if (occ && occ > a.lastFired && occ >= a.armedAt) {
        uint8_t j = nd++;
        while (j > 0 && (due[j - 1].occ > occ || (due[j - 1].occ == occ && due[j - 1].id > a.id))) { due[j] = due[j - 1]; j--; }
        due[j] = {occ, a.id};
      }
    }
    bool dirty = nd > 0;
    for (uint8_t k = 0; k < nd; k++) {
      advance(due[k].occ, missedIds, nm);
      find(due[k].id)->lastFired = due[k].occ;
      if (act.id && act.occurrence == due[k].occ) { disableIfOneShot(due[k].id); continue; }  // 同一分鐘只響一次
      if (act.id) disableIfOneShot(act.id);                   // 被新鬧鐘接手
      act = Active();
      act.id = due[k].id; act.occurrence = due[k].occ; act.phaseStart = due[k].occ;
    }
    advance(now, missedIds, nm);

    // 2. 比較前後狀態產生事件
    uint8_t ne = 0;
    auto push = [&](EventType t, uint8_t id, bool au) { if (ne < max) out[ne++] = {t, id, au}; };
    const bool same = before.id && act.id && before.id == act.id && before.occurrence == act.occurrence;
    bool beforeMissed = false;
    for (uint8_t k = 0; k < nm; k++) if (missedIds[k] == before.id) beforeMissed = true;
    const bool changed = act.id && (!same || before.phase != act.phase || before.phaseStart != act.phaseStart);
    const bool ring = changed && act.phase == 0;
    const uint8_t room = (ring && max) ? max - 1 : max;   // 緩衝不夠時保留最後一格給 EV_RING，錯過事件可以少報，響鈴不能
    auto pushLimited = [&](EventType t, uint8_t id, bool au) { if (ne < room) out[ne++] = {t, id, au}; };
    if (before.id && !same && !beforeMissed) pushLimited(EV_STOP, before.id, false);
    for (uint8_t k = 0; k < nm; k++) pushLimited(EV_MISSED, missedIds[k], false);
    if (ring) push(EV_RING, act.id, false);
    else if (changed && same && act.phase == 1) push(EV_SNOOZED, act.id, true);
    if (dirty || ne) save();
    return ne;
  }

  uint8_t snooze(uint32_t now, Event *out, uint8_t max) {
    if (!act.id || act.phase != 0) return 0;
    act.phase = 1;
    act.phaseStart = now;
    save();
    if (!max) return 0;
    out[0] = {EV_SNOOZED, act.id, false};
    return 1;
  }

  uint8_t dismiss(uint32_t /*now*/, Event *out, uint8_t max) {
    if (!act.id) return 0;
    uint8_t id = act.id;
    act = Active();
    disableIfOneShot(id);
    save();
    if (!max) return 0;
    out[0] = {EV_DISMISSED, id, false};
    return 1;
  }

  void ackMissed(uint8_t id, bool disable) {
    if (disable) { Alarm *a = find(id); if (a) a->enabled = 0; }
    for (int k = 0; k < nMissed;) {
      if (missed[k].id == id) { memmove(&missed[k], &missed[k + 1], (nMissed - k - 1) * sizeof(Missed)); nMissed--; }
      else k++;
    }
    save();
  }
  void ackAllMissed() { nMissed = 0; save(); }

  // 遠端測試「錯過鬧鐘提示」(模擬器 runRemoteTest('missed'))：第一個鬧鐘記一次錯過；沒有鬧鐘時先建一個停用的「測試」鬧鐘
  void testMissed(uint32_t now) {
    if (!n) {
      Alarm a;
      memset(&a, 0, sizeof(a));
      a.hour = 7; a.snooze = cfg.defaultSnooze;
      strncpy(a.label, "測試", sizeof(a.label) - 1);
      add(a, now);
    }
    const uint8_t id = list[0].id;
    for (uint8_t k = 0; k < nMissed; k++) if (missed[k].id == id) { if (missed[k].count < 255) missed[k].count++; save(); return; }
    if (nMissed < MAX_ALARMS) missed[nMissed++] = {id, 1, {0, 0}, now};
    save();
  }

  uint8_t count() const { return n; }
  const Alarm &at(uint8_t i) const { return list[i]; }
  const Alarm *find(uint8_t id) const { int i = indexOf(id); return i < 0 ? nullptr : &list[i]; }
  const Active &active() const { return act; }
  uint8_t missedCount() const { return nMissed; }
  const Missed &missedAt(uint8_t i) const { return missed[i]; }
  const Settings &settings() const { return cfg; }
  void setSettings(const Settings &s) { cfg = s; save(); }

  // 最近一次應觸發時間 (≤ now 且 > now - 24h)，沒有則回傳 0
  static uint32_t latestOccurrence(const Alarm &a, uint32_t now) {
    if (a.days == 0) {
      uint32_t t = occurrenceOn(a, a.armedAt);
      if (t < a.armedAt) t = occurrenceOn(a, a.armedAt + DAY);
      return (t <= now && t + DAY > now) ? t : 0;
    }
    for (uint32_t back : {(uint32_t)0, DAY}) {
      uint32_t day = now - back;
      if (!(a.days & (1 << (wdayOf(day) - 1)))) continue;
      uint32_t t = occurrenceOn(a, day);
      if (t <= now && t + DAY > now) return t;
    }
    return 0;
  }

  // ref 所在那一天的 HH:MM (alarm_core.js occurrenceOn)：夏令時間切換當天依實際當地時間校正；
  // 不存在的時刻取較晚的 (順延一小時)，出現兩次的時刻取第一次
  static uint32_t occurrenceOn(const Alarm &a, uint32_t ref) {
    const int want = a.hour * 60 + a.minute;
    auto localMin = [](uint32_t t) { struct tm m; parts(t, m); return m.tm_hour * 60 + m.tm_min; };
    uint32_t t = midnightOf(ref) + want * 60u;
    if (localMin(t) != want) {
      const int diff = ((localMin(t) - want) % 1440 + 1440 + 720) % 1440 - 720;
      const uint32_t t2 = t - diff * 60;
      t = localMin(t2) == want ? t2 : (t2 > t ? t2 : t);
    }
    if (localMin(t - 3600) == want) t -= 3600;
    return t;
  }

private:
  Preferences prefs;
  Settings cfg;
  Alarm list[MAX_ALARMS];
  uint8_t n = 0, nextId = 1, nMissed = 0;
  bool bootPending = false;
  Active act;
  Missed missed[MAX_ALARMS];

  static void parts(uint32_t t, struct tm &tmv) { time_t tt = t; localtime_r(&tt, &tmv); }
  static uint32_t midnightOf(uint32_t t) { struct tm m; parts(t, m); return t - (m.tm_hour * 3600u + m.tm_min * 60u + m.tm_sec); }
  static uint8_t wdayOf(uint32_t t) { struct tm m; parts(t, m); return m.tm_wday == 0 ? 7 : m.tm_wday; }

  int indexOf(uint8_t id) const { for (uint8_t i = 0; i < n; i++) if (list[i].id == id) return i; return -1; }
  Alarm *find(uint8_t id) { int i = indexOf(id); return i < 0 ? nullptr : &list[i]; }

  // id 為 1..255 循環配發，跳過仍在使用中的
  uint8_t allocId() {
    uint8_t id = nextId;
    while (indexOf(id) >= 0) id = id % 255 + 1;
    nextId = id % 255 + 1;
    return id;
  }

  void clearActiveIf(uint8_t id, Event *out, uint8_t *nOut) {
    if (act.id != id) return;
    act = Active();
    if (out && nOut) { out[0] = {EV_STOP, id, false}; *nOut = 1; }
  }

  void disableIfOneShot(uint8_t id) { Alarm *a = find(id); if (a && a->days == 0) a->enabled = 0; }

  void recordMissed(uint8_t id, uint32_t occurrence) {
    for (uint8_t k = 0; k < nMissed; k++)
      if (missed[k].id == id) { if (missed[k].count < 255) missed[k].count++; missed[k].last = occurrence; disableIfOneShot(id); return; }
    if (nMissed < MAX_ALARMS) missed[nMissed++] = {id, 1, {0, 0}, occurrence};
    disableIfOneShot(id);
  }

  // 把 act 推進到 until (可一次跨多個階段)；錯過的 id 寫入 missedOut
  void advance(uint32_t until, uint8_t *missedOut, uint8_t &nm) {
    while (act.id) {
      const Alarm *a = find(act.id);
      if (act.phase == 0) {
        uint32_t end = act.phaseStart + cfg.ringMin * 60u;
        if (until < end) return;
        if (act.autoRounds < cfg.maxAuto) {
          act.phase = 1; act.phaseStart = end; act.autoRounds++;
        } else {
          recordMissed(act.id, act.occurrence);
          if (nm < MAX_ALARMS + 1) missedOut[nm++] = act.id;
          act = Active();
        }
      } else {
        uint32_t end = act.phaseStart + (a ? a->snooze : cfg.defaultSnooze) * 60u;
        if (until < end) return;
        act.phase = 0; act.phaseStart = end;
      }
    }
  }

  void save() {
    prefs.putUChar("ver", 1);
    prefs.putBytes("set", &cfg, sizeof(cfg));
    prefs.putUChar("n", n);
    prefs.putBytes("list", list, n * sizeof(Alarm));
    prefs.putUChar("nid", nextId);
    prefs.putBytes("act", &act, sizeof(act));
    prefs.putUChar("nm", nMissed);
    prefs.putBytes("miss", missed, nMissed * sizeof(Missed));
  }
};

}  // namespace AlarmSchedule

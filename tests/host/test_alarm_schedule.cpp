// 韌體 AlarmSchedule.h 與模擬器 alarm_core.js 逐步比對 (期望資料由 gen_alarm_cases.js 產生)
#include "Arduino.h"
#include "Preferences.h"
#include "AlarmSchedule.h"
#include <cstdio>
#include <string>

struct AlarmCase { const char *name; const char *op; uint32_t a[9]; const char *label; const char *expected; };
#include "alarm_cases.inc"

using namespace AlarmSchedule;

static std::string snap(Scheduler &s, const Event *ev, int n) {
  std::string e, r;
  for (int i = 0; i < n; i++) {
    static const char *NAMES[] = {"ring", "snoozed", "dismissed", "missed", "stop"};
    if (i) e += ",";
    e += NAMES[ev[i].type] + std::to_string(ev[i].id) + (ev[i].type == EV_SNOOZED && ev[i].autoSnooze ? "a" : "");
  }
  const Active &a = s.active();
  std::string act = a.id ? std::to_string(a.id) + "," + std::to_string(a.occurrence) + "," + std::to_string(a.phase) + "," +
                               std::to_string(a.phaseStart) + "," + std::to_string(a.autoRounds) : "-";
  std::string m;
  for (uint8_t i = 0; i < s.missedCount(); i++) {
    const Missed &x = s.missedAt(i);
    if (i) m += ";";
    m += std::to_string(x.id) + ":" + std::to_string(x.count) + ":" + std::to_string(x.last);
  }
  std::string l;
  for (uint8_t i = 0; i < s.count(); i++) {
    const Alarm &x = s.at(i);
    if (i) l += ";";
    l += std::to_string(x.id) + ":" + std::to_string(x.enabled) + ":" + std::to_string(x.lastFired);
  }
  return e + "|" + act + "|" + m + "|" + l;
}

int main() {
  setenv("TZ", "CST-8", 1);
  tzset();
  int fails = 0, total = 0;
  static_assert(sizeof(Alarm) == 32, "Alarm must stay 32 bytes (NVS layout)");

  Scheduler *s = nullptr;
  const char *cur = "";
  for (const AlarmCase &c : ALARM_CASES) {
    if (std::string(c.name) != cur) {
      cur = c.name;
      setenv("TZ", "CST-8", 1);
      tzset();
      g_nvs.clear();
      delete s;
      s = new Scheduler();
      s->begin();
    }
    std::string op = c.op, res;
    Event ev[160];
    int n = 0;
    const uint32_t *a = c.a;
    if (op == "add") {
      Alarm x{};
      x.hour = a[0]; x.minute = a[1]; x.days = a[2]; x.enabled = 1; x.style = a[3]; x.theme = a[4]; x.snooze = a[5];
      strncpy(x.label, c.label, sizeof(x.label) - 1);
      int id = (strlen(c.label) > LABEL_MAX_BYTES) ? ERR_INVALID : s->add(x, a[6]);
      res = id > 0 ? std::to_string(id) : (id == ERR_FULL ? "full" : "invalid");
    } else if (op == "upd") {
      Alarm x{};
      x.hour = a[1]; x.minute = a[2]; x.days = a[3]; x.enabled = a[4]; x.style = a[5]; x.theme = a[6]; x.snooze = a[7];
      uint8_t ne = 0;
      res = s->update(a[0], x, a[8], ev, &ne) ? "ok" : "invalid";
      n = ne;
    } else if (op == "del") { uint8_t ne = 0; res = s->remove(a[0], ev, &ne) ? "ok" : "notfound"; n = ne; }
    else if (op == "tick") n = s->tick(a[0], ev, 160);
    else if (op == "run") for (uint32_t t = a[0]; t <= a[1]; t += 30) n += s->tick(t, ev + n, 160 - n);
    else if (op == "snooze") n = s->snooze(a[0], ev, 160);
    else if (op == "dismiss") n = s->dismiss(a[0], ev, 160);
    else if (op == "ack") s->ackMissed(a[0], a[1]);
    else if (op == "ackall") s->ackAllMissed();
    else if (op == "set") { Settings st; st.ringMin = a[0]; st.maxAuto = a[1]; st.defaultSnooze = a[2]; s->setSettings(st); }
    else if (op == "reload") { delete s; s = new Scheduler(); s->begin(); }
    else if (op == "tz") { setenv("TZ", c.label, 1); tzset(); }
    std::string got = res + "#" + snap(*s, ev, n);
    total++;
    if (got != c.expected) {
      if (++fails <= 5) printf("✗ %s / %s\n  expected %s\n  got      %s\n", c.name, c.op, c.expected, got.c_str());
    }
  }
  printf("alarm cases: %d/%d match simulator\n", total - fails, total);

  // 事件緩衝不足時 ring 不可被丟掉 (長時間停電後一次補判出很多錯過)
  {
    g_nvs.clear();
    Scheduler b; b.begin();
    const uint32_t MON = 1794758400u;              // 2026-11-16 (週一) 00:00 +08:00
    const uint32_t PRE = MON - 3600;               // 前一晚 23:00 建立
    // 每 36 分鐘一個 (00:00 ~ 04:48)：每個都會完整響完記成錯過；05:00 那個在 05:00:30 正要響
    for (int i = 0; i < 9; i++) { Alarm x{}; x.hour = i * 36 / 60; x.minute = i * 36 % 60; x.days = 0x7F; x.enabled = 1; x.snooze = 9; b.add(x, PRE); }
    Alarm last{}; last.hour = 5; last.minute = 0; last.days = 0x7F; last.enabled = 1; last.snooze = 9; b.add(last, PRE);
    Event small[4];
    uint8_t k = b.tick(MON + 5 * 3600 + 30, small, 4);
    bool rang = false;
    for (int i = 0; i < k; i++) if (small[i].type == EV_RING) rang = true;
    total++;
    if (!rang || b.active().id == 0) { fails++; printf("✗ ring event dropped when event buffer is full (%d events)\n", k); }
    else printf("ring kept with small event buffer: ok\n");
  }
  return fails ? 1 : 0;
}

// 韌體 ClockFace.h / Interlude.h 與模擬器 clock_face.js / interlude.js 逐像素比對 (期望資料由 gen_display_cases.js 產生)
#include "ClockFace.h"
#include "Interlude.h"
#include <cstdio>
#include <string>
#include <vector>
#include <sstream>
#include <algorithm>

struct ClockCase { int kind; ClockFace::Time t; const char *expected; };   // kind: 0..4 樣式、10 日期數字、11 日期英文、12 星期
struct InfoCase { struct { bool enabled; int clockSec, dateSec, weekdaySec; } c; long long sec, dismissed; int page; long long cycle; };
struct MainCase { ClockFace::MainConfig m; long long sec, keyUntil; bool expected; };
struct AnimRun { int id; const char *name; uint32_t seed; int n, off; uint32_t elapsed; };
struct AnimFull { int run, step; const char *expected; };
struct GameCase { int id; uint32_t seed; int steps, a, b; uint32_t hash; };
struct WorkCase { int work, n; uint16_t delays[3]; uint32_t elapsed; bool done; uint32_t hash; };
struct SchedCase { const char *name; struct { bool enabled, fixed; int fixedMin, minMin, maxMin; bool hourly, nightQuiet; } c; const char *ids;
                   struct { bool canPlay, night, hasMonster; } ctx; const char *works; int secs; const char *plays; };
struct PetRun { int id; uint32_t seed; bool sick; uint32_t dur; int nf, n, off; uint32_t elapsed; };
struct RemCase { const char *name; bool enabled; const char *ctx; const char *plays; };
struct TickerRun { int id, w, h, off; const char *breaks; bool scroll; int speed, hoff, n; uint32_t elapsed; };
struct TickerTimeItem { int id, atMin; };
struct SetupCase { int kind; const char *text; uint32_t ms; const char *expected; };
struct IpLen { const char *ip; uint32_t ms; };
#include "display_cases.inc"

using namespace ClockFace;
static const int NPX = 42 * 9;
static int fails = 0, total = 0;
static std::string str(const uint8_t *f) { std::string s; for (int i = 0; i < NPX; i++) s += f[i] ? '#' : '.'; return s; }
static uint32_t hashOf(const uint8_t *f) { uint32_t h = 0x811c9dc5u; for (int i = 0; i < NPX; i++) h = (h ^ f[i]) * 0x01000193u; return h; }
static void showDiff(const char *name, const std::string &exp, const std::string &got) {
  printf("FAIL %s\n  expected | got\n", name);
  for (int y = 0; y < 9; y++) printf("  %.42s | %.42s\n", exp.c_str() + y * 42, got.c_str() + y * 42);
}
static std::vector<int> ints(const char *s) { std::vector<int> v; std::stringstream ss(s); std::string x; while (std::getline(ss, x, ',')) if (!x.empty()) v.push_back(std::stoi(x)); return v; }

int main() {
  // ---- 時鐘樣式 / 日期 / 星期 ----
  int cf = 0;
  for (const ClockCase &c : CLOCK_CASES) {
    uint8_t f[NPX] = {};
    if (c.kind >= 100) render(f, (Style)(c.kind % 10), c.t, (DigitFont)((c.kind - 100) / 10));
    else if (c.kind < 10) render(f, (Style)c.kind, c.t);
    else if (c.kind == 10) renderDate(f, c.t, DATE_NUM);
    else if (c.kind == 11) renderDate(f, c.t, DATE_EN);
    else if (c.kind == 12) renderWeekday(f, c.t);
    else if (c.kind == 13) renderDate(f, c.t, DATE_ZH);
    else if (c.kind == 14) renderDate(f, c.t, DATE_ENZH);
    else if (c.kind == 15) renderWeekday(f, c.t, WEEKDAY_ZH);
    else renderWeekday(f, c.t, WEEKDAY_SHORT);
    total++;
    if (str(f) != c.expected) { if (++cf <= 4) { char n[64]; snprintf(n, sizeof n, "clock kind %d %02d:%02d:%02d", c.kind, c.t.h, c.t.m, c.t.s); showDiff(n, c.expected, str(f)); } }
  }
  fails += cf;
  printf("clock face: %d/%d frames match simulator\n", (int)(sizeof CLOCK_CASES / sizeof *CLOCK_CASES) - cf, (int)(sizeof CLOCK_CASES / sizeof *CLOCK_CASES));
  for (int i = 0; i < STYLE_COUNT; i++) { total++; if (styleFromId(DisplayData::STYLE_IDS[i]) != i) { fails++; printf("FAIL styleFromId %d\n", i); } }
  for (int i = 0; i < FONT_COUNT; i++) { total++; if (digitFontFromId(DisplayData::DIGIT_FONT_IDS[i]) != i) { fails++; printf("FAIL digitFontFromId %d\n", i); } }
  total++; if (digitFontFromId("dots") != -1) { fails++; printf("FAIL digitFontFromId removed font\n"); }
  // 錯過提示的像素一律落在沒亮的位置 (與模擬器的檢查相同)
  for (int st = 0; st < STYLE_COUNT; st++) for (int h = 0; h < 24; h++) for (int m = 0; m < 60; m += 3) {
    uint8_t f[NPX] = {}; render(f, (Style)st, {h, m, m, 700, 11, 17, 2});
    int xs[5], ys[5]; const int n = missedPixels((Style)st, xs, ys);
    total++;
    for (int k = 0; k < n; k++) if (f[ys[k] * 42 + xs[k]]) { fails++; printf("FAIL missed pixel overlaps style %d %02d:%02d\n", st, h, m); break; }
  }

  // ---- 配網熱點畫面 ----
  int sf = 0;
  for (const SetupCase &c : SETUP_CASES) {
    uint8_t f[NPX] = {};
    if (c.kind == 0) renderWifi(f, (int)c.ms); else if (c.kind == 1) renderSetupAp(f, c.text, c.ms);
    else if (c.kind == 2) renderConnecting(f, c.ms); else renderIp(f, c.text, c.ms);
    total++;
    if (str(f) != c.expected) { if (++sf <= 3) { char n[64]; snprintf(n, sizeof n, "setup kind %d %s %ums", c.kind, c.text, (unsigned)c.ms); showDiff(n, c.expected, str(f)); } }
  }
  fails += sf;
  printf("setup screens: %d/%d frames match simulator\n", (int)(sizeof SETUP_CASES / sizeof *SETUP_CASES) - sf, (int)(sizeof SETUP_CASES / sizeof *SETUP_CASES));
  for (const IpLen &c : IP_LENS) { total++; if (ipScrollMs(c.ip) != c.ms) { fails++; printf("FAIL ipScrollMs %s %u != %u\n", c.ip, (unsigned)ipScrollMs(c.ip), (unsigned)c.ms); } }
  for (int i = 0; i < (int)(sizeof AP_HINT_SECS / sizeof *AP_HINT_SECS); i++) { total++; if (apHintShows(AP_HINT_SECS[i]) != AP_HINT_SHOWS[i]) { fails++; printf("FAIL apHintShows %lld\n", (long long)AP_HINT_SECS[i]); } }

  int inf = 0;
  for (const InfoCase &c : INFO_CASES) {
    const InfoConfig cfg = {c.c.enabled, c.c.clockSec, c.c.dateSec, c.c.weekdaySec, DATE_NUM, WEEKDAY_EN};
    const InfoResult r = infoPage(cfg, c.sec, c.dismissed);
    total++;
    if (r.page != c.page || r.cycle != c.cycle) { inf++; if (inf <= 3) printf("FAIL infoPage sec=%lld got %d/%lld want %d/%lld\n", c.sec, r.page, (long long)r.cycle, c.page, c.cycle); }
  }
  int mf = 0;
  for (const MainCase &c : MAIN_CASES) { total++; if (mainShowsTime(c.m, c.sec, c.keyUntil) != c.expected) mf++; }
  fails += inf + mf;
  printf("info rotation: %d/%d, main screen: %d/%d\n", (int)(sizeof INFO_CASES / sizeof *INFO_CASES) - inf, (int)(sizeof INFO_CASES / sizeof *INFO_CASES),
         (int)(sizeof MAIN_CASES / sizeof *MAIN_CASES) - mf, (int)(sizeof MAIN_CASES / sizeof *MAIN_CASES));

  // ---- 穿插動畫：同種子、同時間推進，逐步比對每一格 ----
  for (int i = 0; i < Interlude::ID_COUNT; i++) { total++; if (Interlude::idFromName(DisplayData::ANIM_IDS[i]) != i) { fails++; printf("FAIL idFromName %d\n", i); } }
  int animOk = 0;
  const int nRuns = sizeof ANIM_RUNS / sizeof *ANIM_RUNS;
  for (int ri = 0; ri < nRuns; ri++) {
    const AnimRun &r = ANIM_RUNS[ri];
    Interlude::Player p;
    p.start(r.id, r.seed, &MONSTER_SPRITE);
    uint8_t out[NPX], clock[NPX];
    uint32_t sec = START_SEC;
    int bad = -1, steps = 0;
    for (int i = 0; i < 400 && !p.done(); i++, steps++) {
      if (i % 10 == 0 && i) sec++;
      memset(clock, 0, NPX);
      render(clock, ORIGINAL, {(int)(sec / 3600 % 24), (int)(sec / 60 % 60), (int)(sec % 60), 0, 11, 17, 2});
      const Interlude::Input in = {clock, (int)(sec / 60 % 1440)};
      p.advance(100, in);
      p.render(out, in);
      if (i >= r.n || hashOf(out) != ANIM_HASHES[r.off + i]) { if (bad < 0) bad = i; }
    }
    total++;
    const bool ok = bad < 0 && steps == r.n && p.elapsed() == r.elapsed;
    if (ok) animOk++;
    else {
      fails++;
      printf("FAIL anim %s seed %u: first diff at step %d, steps %d/%d, elapsed %u/%u\n", r.name, r.seed, bad, steps, r.n, p.elapsed(), r.elapsed);
      // 重跑到第一個不同的完整畫面並顯示
      for (const AnimFull &a : ANIM_FULL) if (a.run == ri && a.step >= (bad < 0 ? 0 : bad)) {
        Interlude::Player q; q.start(r.id, r.seed, &MONSTER_SPRITE);
        uint32_t s2 = START_SEC;
        for (int i = 0; i <= a.step; i++) {
          if (i % 10 == 0 && i) s2++;
          memset(clock, 0, NPX);
          render(clock, ORIGINAL, {(int)(s2 / 3600 % 24), (int)(s2 / 60 % 60), (int)(s2 % 60), 0, 11, 17, 2});
          const Interlude::Input in = {clock, (int)(s2 / 60 % 1440)};
          q.advance(100, in); q.render(out, in);
        }
        char n[64]; snprintf(n, sizeof n, "%s step %d", r.name, a.step); showDiff(n, a.expected, str(out));
        break;
      }
    }
  }
  printf("interlude: %d/%d animation runs match simulator step by step\n", animOk, nRuns);

  for (const GameCase &g : GAME_CASES) {
    Interlude::Rng rng(g.seed);
    Interlude::Anim *a = Interlude::make(g.id, rng, nullptr);
    uint8_t z[NPX] = {}, f[NPX] = {};
    const Interlude::Input in = {z, 0};
    for (int k = 0; k < g.steps; k++) a->step(in);
    a->render(f, in);
    int x = 0, y = 0;
    if (g.id == Interlude::SNAKE) { x = ((Interlude::Snake *)a)->restarts; y = ((Interlude::Snake *)a)->eaten; }
    else x = ((Interlude::Pong *)a)->points;
    total++;
    if (x != g.a || y != g.b || hashOf(f) != g.hash) { fails++; printf("FAIL game %s seed %u: %d/%d vs %d/%d\n", DisplayData::ANIM_IDS[g.id], g.seed, x, y, g.a, g.b); }
    else printf("game %s seed %u after %d steps: %s %d%s\n", DisplayData::ANIM_IDS[g.id], g.seed, g.steps, g.id == Interlude::SNAKE ? "restarts" : "points", x,
                g.id == Interlude::SNAKE ? (" eaten " + std::to_string(y)).c_str() : "");
    delete a;
  }

  // ---- 怪獸造型轉換：與測試用造型 (兩幀) 相同；兩幀相同的造型 (例如蛋) 視為單幀 ----
  {
    struct FakeForm { uint8_t w; uint8_t h[2]; uint16_t body[2][9]; } two = {MONSTER_SPRITE.w, {MONSTER_SPRITE.h, MONSTER_SPRITE.h}, {}}, egg = {6, {7, 7}, {}};
    for (int k = 0; k < 2; k++) for (int r = 0; r < MONSTER_SPRITE.h; r++) two.body[k][r] = MONSTER_ROWS[k * MONSTER_SPRITE.h + r];
    for (int r = 0; r < 7; r++) egg.body[0][r] = egg.body[1][r] = 0x0C + r;
    uint16_t b1[18], b2[18];
    const Interlude::Sprite s1 = Interlude::spriteFromForm(two, b1), s2 = Interlude::spriteFromForm(egg, b2);
    bool ok = s1.frames == 2 && s1.w == MONSTER_SPRITE.w && s1.h == MONSTER_SPRITE.h && s2.frames == 1 && s2.h == 7;
    for (int i = 0; i < 2 * MONSTER_SPRITE.h; i++) if (s1.rows[i] != MONSTER_ROWS[i]) ok = false;
    total++;
    if (!ok) { fails++; printf("FAIL spriteFromForm\n"); } else printf("monster sprite conversion ok\n");
  }

  // ---- 作品播放 ----
  int wfail = 0, wtot = 0, lastWork = -1;
  Interlude::WorkPlayer wp;
  for (const WorkCase &w : WORK_CASES) {
    if (w.work != lastWork) { wp.start(WORK_FRAMES, w.delays, w.n); lastWork = w.work; }
    uint8_t f[NPX];
    wp.render(f);
    wtot++; total++;
    if (wp.elapsed() != w.elapsed || wp.done() != w.done || hashOf(f) != w.hash) { wfail++; if (wfail <= 3) printf("FAIL work %d at %u\n", w.work, w.elapsed); }
    wp.advance(350);
  }
  fails += wfail;
  printf("works: %d/%d samples match\n", wtot - wfail, wtot);

  // ---- 天氣 / 降雨 / 室內溫度 / 濕度頁與 SNOOZE 換頁 ----
  {
    int wf = 0, wn = 0;
    for (const WeatherCase &c : WEATHER_CASES) {
      uint8_t f[ClockFace::N] = {0};
      const ClockFace::Weather w{c.code, c.isDay != 0, c.temp, c.pop};
      if (c.page) ClockFace::renderRain(f, c.has ? &w : nullptr); else ClockFace::renderWeather(f, c.has ? &w : nullptr);
      wn++;
      if (hashOf(f) != c.hash) { wf++; printf("FAIL weather page %d code %d temp %d pop %d\n", c.page, c.code, c.temp, c.pop); }
    }
    for (const IndoorCase &c : INDOOR_CASES) {
      uint8_t f[ClockFace::N] = {0};
      const ClockFace::Indoor in{c.tenthsC, c.humidity};
      if (c.page) ClockFace::renderHumidity(f, c.has ? &in : nullptr); else ClockFace::renderIndoor(f, c.has ? &in : nullptr);
      wn++;
      if (hashOf(f) != c.hash) { wf++; printf("FAIL indoor page %d %d / %d\n", c.page, c.tenthsC, c.humidity); }
    }
    ClockFace::Manual st;
    std::string got;
    const char *p = MANUAL_STEPS;
    while (*p) {
      const char op = *p++;
      const uint32_t ms = (uint32_t)strtoul(p, (char **)&p, 10);
      while (*p == ' ') p++;
      if (op == 'k') ClockFace::manualKey(st, ms);
      else { if (!got.empty()) got += ' '; got += std::to_string((int)ClockFace::manualPage(st, ms)); }
    }
    wn++;
    if (got != MANUAL_EXPECT) { wf++; printf("FAIL snooze pages\n  want %s\n  got  %s\n", MANUAL_EXPECT, got.c_str()); }
    fails += wf;
    total += wn;
    printf("weather / rain / indoor / humidity / snooze pages: %d/%d match simulator\n", wn - wf, wn);
  }

  // ---- 全靜音：長按判斷與切換畫面 ----
  {
    ClockFace::Hold h;
    std::string got;
    const char *p = HOLD_STEPS;
    while (*p) {
      const char op = *p++;
      const uint32_t ms = (uint32_t)strtoul(p, (char **)&p, 10);
      while (*p == ' ') p++;
      if (op == 'd') ClockFace::holdDown(h, ms);
      else if (op == 't') got += ClockFace::holdTick(h, ms) ? 'T' : '-';
      else { const ClockFace::HoldResult r = ClockFace::holdUp(h, ms); got += r == ClockFace::HOLD_SHORT ? 'S' : r == ClockFace::HOLD_LONG ? 'L' : '0'; }
    }
    int sf = got != HOLD_EXPECT;
    if (sf) printf("FAIL hold\n  want %s\n  got  %s\n", HOLD_EXPECT, got.c_str());
    for (int on = 0; on < 2; on++) {
      uint8_t f[ClockFace::N] = {0};
      ClockFace::renderSilent(f, on);
      if (hashOf(f) != SILENT_HASH[on]) { sf++; printf("FAIL silent screen %d\n", on); }
    }
    fails += sf;
    total += 3;
    printf("silent mode: %d/3 match simulator\n", 3 - sf);
  }

  // ---- 鬧鐘主題當穿插 (AlarmPlayer vs interlude.js createAlarmPlayer) ----
  {
    int afail = 0;
    for (const AlarmRun &r : ALARM_RUNS) {
      Interlude::AlarmPlayer p;
      p.start(r.theme, r.seed);
      uint8_t out[ClockFace::N];
      uint32_t fold = 0x811c9dc5u;
      int steps = 0;
      while (!p.done()) { memset(out, 0, sizeof(out)); p.render(out); fold = (fold ^ hashOf(out)) * 0x01000193u; p.advance(100); steps++; }
      if (p.clip() != r.clip || p.duration() != r.duration || steps != r.steps || fold != r.fold) {
        afail++;
        printf("FAIL alarm interlude theme %d seed %u: clip %d/%d duration %u/%u steps %d/%d\n", r.theme, r.seed, p.clip(), r.clip, p.duration(), r.duration, steps, r.steps);
      }
    }
    const int an = sizeof(ALARM_RUNS) / sizeof(ALARM_RUNS[0]);
    fails += afail;
    total += an;
    printf("alarm interludes: %d/%d runs match simulator frame by frame\n", an - afail, an);
  }

  // ---- 排程 ----
  for (const SchedCase &s : SCHED_CASES) {
    Interlude::SchedConfig c;
    c.enabled = s.c.enabled; c.fixed = s.c.fixed; c.fixedMin = s.c.fixedMin; c.minMin = s.c.minMin; c.maxMin = s.c.maxMin;
    c.hourly = s.c.hourly; c.nightQuiet = s.c.nightQuiet;
    std::vector<int> ids = ints(s.ids), works = ints(s.works);
    c.nIds = ids.size(); for (int i = 0; i < c.nIds; i++) c.ids[i] = ids[i];
    std::vector<uint16_t> w(works.begin(), works.end());
    const Interlude::SchedContext ctx = {s.ctx.canPlay, s.ctx.night, s.ctx.hasMonster, w.data(), (int)w.size()};
    Interlude::Schedule st;
    Interlude::Rng rng(3);
    std::string plays;
    for (int t = 0; t < s.secs; t++) {
      const int id = Interlude::scheduleTick(c, st, SCHED_BASE + t, ctx, rng);
      if (id >= 0) { if (!plays.empty()) plays += ' '; plays += std::to_string(t) + ":" + std::to_string(id); }
    }
    total++;
    if (plays != s.plays) { fails++; printf("FAIL schedule %s\n  want %.120s\n  got  %.120s\n", s.name, s.plays, plays.c_str()); }
    else printf("schedule %s: %d plays match\n", s.name, plays.empty() ? 0 : (int)std::count(plays.begin(), plays.end(), ' ') + 1);
  }

  // ---- 怪獸在時鐘模式下的提醒 ----
  for (const PetRun &r : PET_RUNS) {
    Interlude::Player p;
    const Interlude::PetEnv env = {r.sick};
    p.start(r.id, r.seed, r.nf == 2 ? &MONSTER_SPRITE : &ONE_SPRITE, &env);
    uint8_t out[NPX], clock[NPX];
    uint32_t sec = START_SEC;
    int bad = -1, steps = 0;
    for (int i = 0; i < 1000 && !p.done(); i++, steps++) {
      if (i % 20 == 0 && i) sec++;
      memset(clock, 0, NPX);
      render(clock, ORIGINAL, {(int)(sec / 3600 % 24), (int)(sec / 60 % 60), (int)(sec % 60), 0, 11, 17, 2});
      const Interlude::Input in = {clock, 0};
      p.advance(50, in); p.render(out, in);
      if ((i >= r.n || hashOf(out) != PET_HASHES[r.off + i]) && bad < 0) bad = i;
    }
    total++;
    if (bad >= 0 || steps != r.n || p.elapsed() != r.elapsed) { fails++; printf("FAIL pet anim %d seed %u: first diff %d, steps %d/%d, elapsed %u/%u\n", r.id, r.seed, bad, steps, r.n, p.elapsed(), r.elapsed); }
    else printf("pet anim %d seed %u: %d steps match\n", r.id, r.seed, steps);
  }
  total++;
  if (Interlude::PET_REMIND_SEC != PET_REMIND_SEC_JS) { fails++; printf("FAIL PET_REMIND_SEC\n"); }
  for (const RemCase &c : REM_CASES) {
    Interlude::PetReminder st;
    std::string plays;
    for (int t = 0; c.ctx[t]; t++) {
      const int v = c.ctx[t] - '0';
      if (Interlude::petReminderTick(c.enabled, st, 20000LL * 86400 + t, {(v & 1) != 0, (v & 2) != 0, (v & 4) != 0})) { if (!plays.empty()) plays += ','; plays += std::to_string(t); }
    }
    total++;
    if (plays != c.plays) { fails++; printf("FAIL pet reminder %s\n  want %.120s\n  got  %.120s\n", c.name, c.plays, plays.c_str()); }
    else printf("pet reminder %s: match\n", c.name);
  }

  // ---- 跑馬燈 ----
  for (const TickerRun &r : TICKER_RUNS) {
    std::vector<int> bv = ints(r.breaks);
    std::vector<uint16_t> br(bv.begin(), bv.end());
    Interlude::TickerPlayer p;
    p.start(TICKER_BYTES + r.off, r.w, r.h, br.data(), (int)br.size(), r.scroll, (Interlude::TickerSpeed)r.speed);
    uint8_t out[NPX];
    int bad = -1, n = 0;
    for (int i = 0; i < 2000 && !p.done(); i++) { p.render(out); if ((n >= r.n || hashOf(out) != TICKER_HASHES[r.hoff + n]) && bad < 0) bad = n; n++; p.advance(50); }
    p.render(out); if ((n >= r.n || hashOf(out) != TICKER_HASHES[r.hoff + n]) && bad < 0) bad = n; n++;
    total++;
    if (bad >= 0 || n != r.n || p.elapsed() != r.elapsed) { fails++; printf("FAIL ticker %d: first diff %d, frames %d/%d, elapsed %u/%u\n", r.id, bad, n, r.n, p.elapsed(), r.elapsed); }
    else printf("ticker %d: %d frames match\n", r.id, n);
  }
  {
    Interlude::TickerClock st;
    const int nItems = sizeof TICKER_TIMES / sizeof *TICKER_TIMES;
    Interlude::TickerTime items[8];
    for (int i = 0; i < nItems; i++) items[i] = {(uint16_t)TICKER_TIMES[i].id, (int16_t)TICKER_TIMES[i].atMin};
    std::string plays;
    for (int t = 0; TICKER_TIME_CTX[t]; t++) {
      if (t == TICKER_TIME_REBOOT) st = Interlude::TickerClock();   // 重開機且紀錄遺失
      const int c = TICKER_TIME_CTX[t] - '0';
      const int id = Interlude::tickerTimeTick(items, nItems, st, TICKER_TIME_START + t, {(c & 1) != 0, (c & 2) != 0, (c & 4) != 0});
      if (id >= 0) { if (!plays.empty()) plays += ' '; plays += std::to_string(t) + ":" + std::to_string(id - Interlude::TICKER_BASE); }
    }
    total++;
    if (plays != TICKER_TIME_PLAYS) { fails++; printf("FAIL ticker time\n  want %.160s\n  got  %.160s\n", TICKER_TIME_PLAYS, plays.c_str()); }
    else printf("ticker time: %d plays match\n", plays.empty() ? 0 : (int)std::count(plays.begin(), plays.end(), ' ') + 1);
  }
  {
    Interlude::SchedConfig c;
    c.hourly = false;
    const int ids[4] = {Interlude::RAIN, Interlude::TICKER_BASE + 2, Interlude::TICKER_BASE + 7, Interlude::WORK_BASE + 3};
    c.nIds = 4; for (int i = 0; i < 4; i++) c.ids[i] = ids[i];
    const uint16_t works[1] = {3}, tickers[1] = {2};
    Interlude::SchedContext ctx = {true, false, false, works, 1};
    ctx.tickers = tickers; ctx.nTickers = 1;
    Interlude::Schedule st; Interlude::Rng rng(5);
    std::string plays;
    for (int t = 0; t < 4 * 3600; t++) { const int id = Interlude::scheduleTick(c, st, SCHED_BASE + t, ctx, rng); if (id >= 0) { if (!plays.empty()) plays += ' '; plays += std::to_string(t) + ":" + std::to_string(id); } }
    total++;
    if (plays != TICKER_SCHED_PLAYS) { fails++; printf("FAIL ticker schedule\n  want %.160s\n  got  %.160s\n", TICKER_SCHED_PLAYS, plays.c_str()); }
    else printf("ticker schedule: match\n");
  }

  printf("%s display: %d/%d checks\n", fails ? "FAILED" : "ALL DISPLAY OK", total - fails, total);
  return fails ? 1 : 0;
}

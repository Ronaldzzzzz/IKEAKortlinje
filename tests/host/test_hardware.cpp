// 硬體驅動 (KortlinjeHardware.h) 的電腦端測試：
//   顯示：像素對應與上游 LED_MAP 完全一致、VK1640 通訊時序 (以假晶片從腳位紀錄解碼)
//   按鍵：分壓梯解碼 (實測 mV)、閒置追蹤、雜訊、連續 3 次防彈跳
//   溫濕度：U6 脈衝解碼、檢查碼
//   光感：亮立即偵測、暗 32.768 秒後才判定
#include "Arduino.h"
#include "KortlinjeHardware.h"
#include <cstdio>
#include <string>
#include <vector>

#include "upstream_led_map.inc"

using namespace Kortlinje;

static int fails = 0, total = 0;
static void check(bool ok, const char *what) {
  total++;
  if (!ok) { fails++; printf("✗ %s\n", what); }
}

// ---------- 假 VK1640：從腳位紀錄解碼出每顆晶片收到的封包 ----------
struct FakeChip {
  int sclk, sda;
  int clk = 1, din = 1;
  bool inFrame = false;
  int bitCount = 0; uint8_t cur = 0;
  std::vector<uint8_t> bytes;
  std::vector<std::vector<uint8_t>> frames;
  void write(int pin, int level) {
    if (pin == sda) {
      if (clk == 1 && din == 1 && level == 0) { inFrame = true; bytes.clear(); bitCount = 0; cur = 0; }   // start
      else if (clk == 1 && din == 0 && level == 1 && inFrame) { frames.push_back(bytes); inFrame = false; } // stop
      din = level;
    } else if (pin == sclk) {
      if (clk == 0 && level == 1 && inFrame) {                 // 上升緣取樣，LSB 先
        cur |= (uint8_t)(din << bitCount);
        if (++bitCount == 8) { bytes.push_back(cur); bitCount = 0; cur = 0; }
      }
      clk = level;
    }
  }
};

static std::vector<FakeChip> replay() {
  std::vector<FakeChip> chips(3);
  for (int c = 0; c < 3; c++) { chips[c].sclk = PIN_SCLK[c]; chips[c].sda = PIN_SDA[c]; }
  for (const PinWrite &w : g_pinLog) for (FakeChip &c : chips) c.write(w.pin, w.level);
  g_pinLog.clear();
  return chips;
}

static void testLedMap() {
  bool same = true;
  for (int y = 0; y < 9; y++)
    for (int x = 0; x < 42; x++)
      if (Display::ledAddress(x, y) != UPSTREAM_LED_MAP[y * 42 + x]) same = false;
  check(same, "pixel address matches upstream LED_MAP for all 378 pixels");
  bool ind = true;
  for (int i = 0; i < IND_COUNT; i++) if (Display::indicatorAddress((Indicator)i) != UPSTREAM_LED_MAP[378 + i]) ind = false;
  check(ind, "indicator addresses match upstream (AM, PM, AL1, ZZ, AL2, STATUS)");
}

static void testDisplayProtocol() {
  g_logPins = true; g_pinLog.clear();
  Display d;
  d.begin();
  auto chips = replay();
  for (int c = 0; c < 3; c++) {
    const auto &f = chips[c].frames;
    check(f.size() == 3, "begin sends 3 frames per chip");
    if (f.size() != 3) continue;
    check(f[0] == std::vector<uint8_t>{0x40}, "begin: data command auto-increment 0x40");
    check(f[1].size() == 17 && f[1][0] == 0xC0, "begin: clear RAM from 0xC0 with 16 bytes");
    check(f[2] == std::vector<uint8_t>{0x8F}, "begin: display on, max brightness 0x8F");
  }

  d.drawPixel(0, 0, true);        // 晶片 0 grid 0 bit 0
  d.drawPixel(41, 8, true);       // 晶片 2 最後一格
  d.show();
  chips = replay();
  check(chips[0].frames.size() == 1 && chips[0].frames[0].size() == 17 && chips[0].frames[0][1] == 0x01,
        "show: chip 0 gets 0xC0 + RAM with pixel (0,0)");
  check(chips[1].frames.empty(), "show: unchanged chip 1 not sent");
  const uint16_t a = UPSTREAM_LED_MAP[8 * 42 + 41];
  check(chips[2].frames.size() == 1 && chips[2].frames[0][1 + ((a & 0x7F) >> 3)] == (1 << (a & 7)),
        "show: chip 2 gets pixel (41,8) at upstream address");

  d.show();
  chips = replay();
  check(chips[0].frames.empty() && chips[2].frames.empty(), "show without changes sends nothing");

  d.setIndicator(IND_AL1, true);
  d.clear();                      // clear 只清點陣，不動指示燈
  d.show();
  chips = replay();
  const uint16_t al1 = Display::indicatorAddress(IND_AL1);
  check(chips[1].frames.size() == 1 && chips[1].frames[0][1 + ((al1 & 0x7F) >> 3)] == (1 << (al1 & 7)),
        "indicator kept after clear()");
  check(chips[0].frames.size() == 1 && chips[0].frames[0][1] == 0, "clear() erased pixel (0,0)");

  d.setBrightness(2);
  chips = replay();
  check(chips[0].frames.size() == 1 && chips[0].frames[0] == std::vector<uint8_t>{0x8A}, "brightness 2 -> 0x8A");
  d.setPower(false);
  chips = replay();
  check(chips[2].frames.size() == 1 && chips[2].frames[0] == std::vector<uint8_t>{0x80}, "power off -> 0x80");
  d.setPower(true);
  chips = replay();
  check(chips[2].frames.size() == 1 && chips[2].frames[0] == std::vector<uint8_t>{0x8A}, "power on restores brightness");

  // 定期重設：每次只重送一顆晶片 (0x40 + 完整 RAM + 顯示控制)，輪流 0 → 1 → 2 → 0
  // 晶片被雜訊或瞬間掉電打成「關顯示」時，幾秒內自動恢復
  for (int round = 0; round < 4; round++) {
    d.refreshStep();
    chips = replay();
    const int want = round % 3;
    for (int c = 0; c < 3; c++) {
      const auto &f = chips[c].frames;
      if (c != want) { check(f.empty(), "refreshStep: other chips untouched"); continue; }
      check(f.size() == 3, "refreshStep: 3 frames to the chip");
      if (f.size() != 3) continue;
      check(f[0] == std::vector<uint8_t>{0x40}, "refreshStep: data command 0x40");
      check(f[1].size() == 17 && f[1][0] == 0xC0, "refreshStep: full RAM from 0xC0");
      check(f[2] == std::vector<uint8_t>{0x8A}, "refreshStep: display control keeps brightness 2");
    }
  }
  d.setIndicator(IND_AL1, true);
  d.show(); replay();
  d.refreshStep(); d.refreshStep(); replay();          // 晶片 1、晶片 2
  d.refreshStep(); chips = replay();                   // 晶片 0
  d.refreshStep(); chips = replay();                   // 晶片 1
  check(chips[1].frames.size() == 3 && chips[1].frames[1][1 + ((al1 & 0x7F) >> 3)] == (1 << (al1 & 7)),
        "refreshStep resends current RAM (indicator kept)");
  d.setPower(false); replay();
  d.refreshStep(); chips = replay();
  check(chips[2].frames.size() == 3 && chips[2].frames[2] == std::vector<uint8_t>{0x80},
        "refreshStep keeps display off while powered off");
  d.setPower(true); replay();
  g_logPins = false;
}

// ---------- 按鍵 ----------
static Key feed(Ladder &l, uint32_t mv, int times) {
  Key k = KEY_NONE;
  for (int i = 0; i < times; i++) { Key r = l.sample(mv); if (r != KEY_NONE) k = r; }
  return k;
}

static void testButtons() {
  Ladder top = Ladder::top();
  feed(top, 3297, 3);                                  // 第一筆當閒置
  check(feed(top, 3297, 5) == KEY_NONE, "idle reads as no key");
  check(feed(top, 2470, 2) == KEY_NONE, "two samples are not a press (debounce)");
  check(top.sample(2470) == KEY_CYCLE, "3/4 of idle (measured 2470) = CYCLE after 3 samples");
  check(feed(top, 2470, 10) == KEY_NONE, "holding does not repeat");
  check(top.held() == KEY_CYCLE, "held() reports the key while down");
  feed(top, 3297, 3);
  check(top.held() == KEY_NONE, "released after 3 idle samples");
  check(feed(top, 2190, 3) == KEY_BRIGHTNESS, "2/3 (measured 2190) = BRIGHTNESS");
  feed(top, 3297, 3);
  check(feed(top, 1640, 3) == KEY_ALARM_TOP, "1/2 (measured 1640) = top ALARM");
  feed(top, 3297, 3);
  check(feed(top, 0, 3) == KEY_SNOOZE, "0 V = SNOOZE");
  feed(top, 3297, 3);
  check(feed(top, 1000, 5) == KEY_NONE, "voltage between steps is ignored");
  feed(top, 3297, 3);
  // 雜訊：在閒置附近 ±150 mV 跳動不算按鍵，也不會把閒置墊高
  int noisy[] = {3400, 3150, 3420, 3200, 3380, 3180, 3410, 3170};
  Key k = KEY_NONE;
  for (int v : noisy) { Key r = top.sample(v); if (r != KEY_NONE) k = r; }
  check(k == KEY_NONE, "noise around idle is not a key");
  check(top.idle > 3200 && top.idle < 3400, "idle stays near the true idle under noise");
  check(feed(top, 2470, 3) == KEY_CYCLE, "keys still decode after noise");
  feed(top, 3297, 3);
  // 一筆雜訊夾在按鍵中間：重新計數，不會誤判成別的鍵
  top.sample(2470); top.sample(2190); top.sample(2470);
  check(feed(top, 2470, 1) == KEY_NONE && feed(top, 2470, 1) == KEY_CYCLE, "a stray sample restarts the count");
  feed(top, 3297, 3);

  Ladder rear = Ladder::rear();
  feed(rear, 3270, 3);
  check(feed(rear, 2470, 3) == KEY_MINUS, "rear 3/4 = MINUS (bottom-right)");
  feed(rear, 3270, 3);
  check(feed(rear, 2187, 3) == KEY_PLUS, "rear 2/3 = PLUS (bottom-left)");
  feed(rear, 3270, 3);
  check(feed(rear, 1640, 3) == KEY_ALARM_REAR, "rear 1/2 = rear ALARM (top-right)");
  feed(rear, 3270, 3);
  check(feed(rear, 0, 3) == KEY_SET, "rear 0 V = SET (top-left)");

  Ladder late = Ladder::top();
  feed(late, 2470, 3);                                 // 開機時按著鍵：先把按鍵電壓當閒置
  for (int i = 0; i < 60; i++) late.sample(3297);      // 放開後慢慢追上真正的閒置
  check(late.idle > 3200, "idle recovers when booted with a key held");
  check(feed(late, 2470, 3) == KEY_CYCLE, "keys decode after recovery");
}

// ---------- 溫濕度 ----------
// 依上游取樣規則產生波形：前導 (高→低 2.5ms→高)，之後 40 位元，每位元先低後高；低 > 1.1ms 代表 1
static std::vector<ClimateEdge> wave(uint8_t b0, uint8_t b1, uint8_t b2, uint8_t b3, uint8_t sum) {
  std::vector<ClimateEdge> e;
  uint32_t t = 1000;
  e.push_back({t, 1}); t += 800;
  e.push_back({t, 0}); t += 2500;
  e.push_back({t, 1}); t += 600;
  const uint8_t bytes[5] = {b0, b1, b2, b3, sum};
  for (int i = 0; i < 5; i++)
    for (int b = 7; b >= 0; b--) {
      const bool one = (bytes[i] >> b) & 1;
      e.push_back({t, 0}); t += one ? 1600 : 500;
      e.push_back({t, 1}); t += 600;
    }
  e.push_back({t, 0});
  return e;
}

static void testClimate() {
  int16_t tenths = 0; uint8_t rh = 0;
  // 23.5°C (235 = 0x00EB)、濕度 48%
  auto w = wave(0xA5, 0xEB, 0x00, 48, (uint8_t)(0xA5 + 0xEB + 0x00 + 48));
  check(decodeClimate(w.data(), (int)w.size(), tenths, rh) && tenths == 235 && rh == 48, "decode 23.5 C / 48 %");
  // -4.2°C (-42 = 0xFFD6)
  w = wave(0xA5, 0xD6, 0xFF, 61, (uint8_t)(0xA5 + 0xD6 + 0xFF + 61));
  check(decodeClimate(w.data(), (int)w.size(), tenths, rh) && tenths == -42 && rh == 61, "decode negative temperature");
  w = wave(0xA5, 0xEB, 0x00, 48, 0x12);
  check(!decodeClimate(w.data(), (int)w.size(), tenths, rh), "bad checksum rejected");
  w = wave(0x5A, 0xEB, 0x00, 48, (uint8_t)(0x5A + 0xEB + 48));
  check(!decodeClimate(w.data(), (int)w.size(), tenths, rh), "bad header rejected");
  w.resize(30);
  check(!decodeClimate(w.data(), (int)w.size(), tenths, rh), "truncated frame rejected");
}

// ---------- 光感 ----------
static void testPhotocell() {
  Photocell p;
  check(!p.update(false, 0), "starts dark");
  check(p.update(true, 100), "light detected immediately");
  check(p.update(false, 200), "short dark keeps detected");
  check(p.update(false, 200 + 32767), "still detected just before 32.768 s");
  check(!p.update(false, 200 + 32768), "dark for 32.768 s -> not detected");
  p.update(true, 40000);
  p.update(false, 41000);
  check(p.update(true, 41000 + 30000), "light again cancels the dark timer");
  check(p.update(false, 80000) && p.update(false, 80000 + 32767), "timer restarts from the new dark edge");
}

int main() {
  testLedMap();
  testDisplayProtocol();
  testButtons();
  testClimate();
  testPhotocell();
  printf("hardware: %d/%d passed\n", total - fails, total);
  return fails ? 1 : 0;
}

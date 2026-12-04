#pragma once
/**
 * KORTLINJE 原廠硬體驅動 (XIAO ESP32-C6)
 *
 * 依照 VIPnytt/Kortlinje 的逆向成果與韌體 (RP2350 版) 在 ESP32 上重新實作：
 *   https://github.com/VIPnytt/Kortlinje
 *   上游以 MIT License 發佈，Copyright (c) 2026 Jan-Petter Gundersen。
 *   像素對應 (LED_MAP)、VK1640 指令、按鍵分壓梯比例、U6 溫濕度協定、光感判定規則皆取自上游；
 *   上游用 RP2350 的 PIO / DMA，這裡改成 ESP32 的 GPIO 位元操作、ADC 輪詢與 GPIO 中斷。
 *
 * 內容：
 *   Display   3 顆 VK1640 → 42×9 點陣 + 5 顆側邊指示燈；提供 drawPixel / clear / show (相容 RetroAlarms、Tamagotchi 的 FrameType)
 *   Ladder    頂部 / 背面各 4 鍵的類比分壓梯解碼 (閒置電壓慢速追蹤、連續 3 次相同才算按下 / 放開)
 *   Buttons   輪流讀兩組分壓梯
 *   Climate   U6 溫濕度：拉高 EN → 以中斷記錄波形 → decodeClimate()
 *   Photocell 環境光 (類比讀值，低於門檻 = 亮)：亮立即判定，暗 32.768 秒後才判定 (避免揮手經過就關螢幕)
 *
 * 用法 (主程式)：
 *   Kortlinje::Display display;  display.begin();
 *   display.clear(); alarm.render(display, millis()); display.show();
 *   Kortlinje::Buttons keys;     keys.begin();      Key k = keys.poll(millis());
 *   Kortlinje::Climate climate;  climate.begin();   climate.loop(millis()); if (climate.fresh()) ...
 *
 * 實機 (2026-11-26，firmware/hwtest)：顯示、按鍵比例、U6 已驗證；光感待補 470kΩ 上拉後驗證。
 * 電壓注意事項見改裝指南：ESP32-C6 的腳位不耐 5V。
 */
#include <Arduino.h>
#include "PinSettings.h"

namespace Kortlinje {

static const int COLS = 42, ROWS = 9, CHIPS = 3;

enum Indicator : uint8_t { IND_AM, IND_PM, IND_AL1, IND_ZZ, IND_AL2, IND_STATUS, IND_COUNT };

// ============================================================ 顯示
class Display {
public:
  // 像素位址 = 晶片 << 7 | grid << 3 | bit。每顆晶片負責 14 欄：前 8 欄佔 grid 0~8，後 6 欄接在 grid 9 之後
  static uint16_t ledAddress(int x, int y) {
    const int chip = x / 14, c = x % 14;
    const int idx = c < 8 ? y * 8 + c : 72 + y * 6 + (c - 8);
    return (uint16_t)((chip << 7) | idx);
  }
  // 指示燈位於各晶片 grid 15 的 bit 6 / 7
  static uint16_t indicatorAddress(Indicator i) {
    static const uint16_t A[IND_COUNT] = {0x07E, 0x07F, 0x0FE, 0x17E, 0x0FF, 0x17F};
    return A[i];
  }

  void begin(uint8_t brightness = 7) {
    for (int c = 0; c < CHIPS; c++) {
      pinMode(PIN_SCLK[c], OUTPUT);
      pinMode(PIN_SDA[c], OUTPUT);
      digitalWrite(PIN_SCLK[c], HIGH);
      digitalWrite(PIN_SDA[c], HIGH);
    }
    level = brightness & 7;
    powered = true;
    memset(ram, 0, sizeof(ram));
    memset(sent, 0, sizeof(sent));
    for (int c = 0; c < CHIPS; c++) {
      command(c, 0x40);                              // 資料指令：位址自動遞增
      writeRam(c);                                   // 清空顯示 RAM
      command(c, controlByte());
    }
  }

  void drawPixel(int x, int y, bool on) {
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
    setBit(ledAddress(x, y), on);
  }
  bool getPixel(int x, int y) const {
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return false;
    const uint16_t a = ledAddress(x, y);
    return ram[a >> 7][(a & 0x7F) >> 3] >> (a & 7) & 1;
  }
  void setIndicator(Indicator i, bool on) { setBit(indicatorAddress(i), on); }

  // 只清點陣，保留指示燈 (指示燈由主程式另外控制)
  void clear() {
    for (int c = 0; c < CHIPS; c++) {
      const uint8_t keep = ram[c][15] & 0xC0;
      memset(ram[c], 0, 16);
      ram[c][15] = keep;
    }
  }

  // 只送出有變動的晶片
  void show() {
    for (int c = 0; c < CHIPS; c++)
      if (memcmp(ram[c], sent[c], 16) != 0) writeRam(c);
  }

  void setBrightness(uint8_t l) {                    // 0..7 (上游：1/16、2/16、4/16、10/16 ~ 14/16 佔空比)
    level = l & 7;
    powered = true;
    for (int c = 0; c < CHIPS; c++) command(c, controlByte());
  }
  uint8_t brightness() const { return level; }

  // 定期重設：每次呼叫只重送一顆晶片 (資料指令 0x40 + 完整 RAM + 顯示控制)，三顆輪流。
  // show() 只送有變動的 RAM，不會再送 0x40 / 顯示控制；晶片若被雜訊或瞬間掉電打成「關顯示」
  // (VK1640 上電預設)，畫面會一直黑到重開機。主程式每秒呼叫一次 → 每顆晶片最多 3 秒內恢復。
  // 一顆約 19 位元組 ≈ 6 ms (TICK_US = 20)。
  void refreshStep() {
    const int c = refreshChip;
    refreshChip = (refreshChip + 1) % CHIPS;
    command(c, 0x40);
    writeRam(c);
    command(c, controlByte());
  }

  void setPower(bool on) {
    powered = on;
    for (int c = 0; c < CHIPS; c++) command(c, controlByte());
  }
  bool power() const { return powered; }

private:
  uint8_t ram[CHIPS][16];
  uint8_t sent[CHIPS][16];
  uint8_t level = 7;
  bool powered = true;
  int refreshChip = 0;

  uint8_t controlByte() const { return powered ? (uint8_t)(0x88 | level) : (uint8_t)0x80; }

  void setBit(uint16_t a, bool on) {
    uint8_t &b = ram[a >> 7][(a & 0x7F) >> 3];
    const uint8_t m = (uint8_t)(1 << (a & 7));
    b = on ? (b | m) : (b & ~m);
  }

  // VK1640 兩線協定 (與 TM1640 相同)：閒置時 CLK、DIN 皆高
  //   start：CLK 高時 DIN 拉低；位元：CLK 低時放資料、上升緣取樣、LSB 先；stop：CLK 高時 DIN 拉高
  // 經電位轉換模組，HV 側靠上拉電阻拉高、邊緣較慢；hwtest 用 20 µs 實測正常 (更短是否可行待實機確認)
  static const uint32_t TICK_US = 20;
  static void tick() { delayMicroseconds(TICK_US); }
  static void start(int c) {
    digitalWrite(PIN_SDA[c], LOW); tick();
    digitalWrite(PIN_SCLK[c], LOW); tick();
  }
  static void writeByte(int c, uint8_t v) {
    for (int i = 0; i < 8; i++) {
      digitalWrite(PIN_SDA[c], (v >> i) & 1); tick();
      digitalWrite(PIN_SCLK[c], HIGH); tick();
      digitalWrite(PIN_SCLK[c], LOW);
    }
  }
  static void stop(int c) {
    digitalWrite(PIN_SDA[c], LOW); tick();
    digitalWrite(PIN_SCLK[c], HIGH); tick();
    digitalWrite(PIN_SDA[c], HIGH); tick();
  }
  static void command(int c, uint8_t cmd) { start(c); writeByte(c, cmd); stop(c); }
  void writeRam(int c) {
    start(c);
    writeByte(c, 0xC0);                              // 位址 0 起連續寫 16 個 grid
    for (int g = 0; g < 16; g++) writeByte(c, ram[c][g]);
    stop(c);
    memcpy(sent[c], ram[c], 16);
  }
};

// ============================================================ 按鍵
enum Key : uint8_t {
  KEY_NONE,
  // 頂部 4 鍵
  KEY_SNOOZE, KEY_ALARM_TOP, KEY_BRIGHTNESS, KEY_CYCLE,
  // 背面 4 鍵
  KEY_SET, KEY_ALARM_REAR, KEY_PLUS, KEY_MINUS,
};

// 4 鍵共用一條分壓線：閒置 = 最高電壓；按下後電壓分別降到 3/4、2/3、1/2 或 0 (比例取自上游，實機一致)
// 實機：Wi-Fi 發射時單次讀值跳動約 ±300 mV → Buttons 每次取 8 次平均，這裡再要求連續 3 次相同。
// 閒置電壓只用接近閒置的讀值慢速追蹤 (不取最大值，避免雜訊把閒置墊高後誤判按鍵)。
// 每階容許範圍 = 與最近一階距離的一半：3/4、2/3 為 ±idle/24，1/2 為 ±idle/12，0 為 ≤ idle/4。
struct Ladder {
  static const int CONFIRM = 3;
  Key kHigh, kMedium, kLow, kZero;
  int idle = 0;
  int candidate = -1;      // 最近一次分類：-1 無法分類、0 閒置、其他 = Key
  int count = 0;           // candidate 連續出現次數
  Key down = KEY_NONE;     // 目前按住的鍵 (已確認)

  static Ladder top()  { return Ladder{KEY_CYCLE, KEY_BRIGHTNESS, KEY_ALARM_TOP, KEY_SNOOZE}; }
  static Ladder rear() { return Ladder{KEY_MINUS, KEY_PLUS, KEY_ALARM_REAR, KEY_SET}; }

  static bool near(int mv, int target, int tol) { return mv >= target - tol && mv <= target + tol; }

  int classify(int mv) const {
    if (mv >= idle * 7 / 8) return 0;
    if (near(mv, idle * 3 / 4, idle / 24)) return kHigh;
    if (near(mv, idle * 2 / 3, idle / 24)) return kMedium;
    if (near(mv, idle / 2, idle / 12)) return kLow;
    if (mv <= idle / 4) return kZero;
    return -1;
  }

  // 送入一次 (平均後的) 讀值 mV；回傳剛確認按下的鍵，按住期間不重複回報
  Key sample(uint32_t mvIn) {
    const int mv = (int)mvIn;
    if (idle == 0) { idle = mv; return KEY_NONE; }          // 第一筆當作閒置
    const int c = classify(mv);
    if (c == 0 && down == KEY_NONE) idle = (idle * 15 + mv) / 16;   // 只在沒按鍵時追蹤閒置
    count = (c == candidate) ? count + 1 : 1;
    candidate = c;
    if (count < CONFIRM || c < 0) return KEY_NONE;
    if (c == 0) { down = KEY_NONE; return KEY_NONE; }
    if (down == KEY_NONE) { down = (Key)c; return down; }
    return KEY_NONE;
  }
  Key held() const { return down; }
};

class Buttons {
public:
  void begin() {
    pinMode(PIN_TOP, INPUT);
    pinMode(PIN_REAR, INPUT);
  }
  static const int SAMPLES = 8;
  static uint32_t readAvg(int pin) {
    uint32_t sum = 0;
    for (int i = 0; i < SAMPLES; i++) sum += analogReadMilliVolts(pin);
    return sum / SAMPLES;
  }
  // 每 5 ms 輪流讀一組 (每組 10 ms 一筆，確認按下約 30 ms)；回傳新按下的鍵
  Key poll(uint32_t now) {
    if (now - last < 5) return KEY_NONE;
    last = now;
    turn = !turn;
    return turn ? top.sample(readAvg(PIN_TOP)) : rear.sample(readAvg(PIN_REAR));
  }
  Key held() const { return top.held() != KEY_NONE ? top.held() : rear.held(); }
  Ladder top = Ladder::top(), rear = Ladder::rear();

private:
  uint32_t last = 0;
  bool turn = false;
};

// ============================================================ 溫濕度 (U6)
struct ClimateEdge { uint32_t us; uint8_t level; };

// 波形：EN 拉高後 U6 先送前導 (高 → 一段長低 → 高)，接著 40 位元，每位元 = 一段低 + 一段高；
// 上游在下降緣後約 1.1 ms 取樣並反相 → 低電位持續超過 1.1 ms 代表 1。
// 前 32 位元 (先送高位) = 0xA5、溫度低位元組、溫度高位元組 (int16，0.1°C)、濕度 %；後 8 位元 = 前四個位元組總和。
static const uint32_t CLIMATE_BIT_THRESHOLD_US = 1100;

inline bool decodeClimate(const ClimateEdge *e, int n, int16_t &tenthsC, uint8_t &humidity) {
  uint8_t bytes[5] = {0};
  int lows = 0, bits = 0;
  for (int i = 0; i + 1 < n && bits < 40; i++) {
    if (e[i].level != 0 || e[i + 1].level != 1) continue;   // 只看完整的「低段」
    const uint32_t width = e[i + 1].us - e[i].us;
    if (lows++ == 0) continue;                              // 第一段低是前導
    bytes[bits / 8] = (uint8_t)(bytes[bits / 8] << 1 | (width > CLIMATE_BIT_THRESHOLD_US));
    bits++;
  }
  if (bits < 40 || bytes[0] != 0xA5) return false;
  if ((uint8_t)(bytes[0] + bytes[1] + bytes[2] + bytes[3]) != bytes[4]) return false;
  tenthsC = (int16_t)(bytes[2] << 8 | bytes[1]);
  humidity = bytes[3];
  return true;
}

class Climate {
public:
  static const uint32_t INTERVAL_MS = 15000;   // 上游約每 15 秒量一次
  static const uint32_t TIMEOUT_MS = 500;

  void begin() {
    pinMode(PIN_EN, OUTPUT);
    digitalWrite(PIN_EN, LOW);
    pinMode(PIN_PDM, INPUT_PULLDOWN);
    instance() = this;
  }

  // 每圈呼叫；不阻塞 (波形由中斷記錄)
  void loop(uint32_t now) {
    if (!measuring) {
      if (started && now - startedAt < INTERVAL_MS) return;
      count = 0;
      measuring = true;
      started = true;
      startedAt = now;
      attachInterrupt(digitalPinToInterrupt(PIN_PDM), &onEdge, CHANGE);
      digitalWrite(PIN_EN, HIGH);
      return;
    }
    if (count < 2 + 2 + 80 && now - startedAt < TIMEOUT_MS) return;
    digitalWrite(PIN_EN, LOW);
    detachInterrupt(digitalPinToInterrupt(PIN_PDM));
    measuring = false;
    int16_t t; uint8_t h;
    if (decodeClimate(edges, count, t, h)) { tenthsC = t; humidity = h; valid = true; updated = true; }
  }

  bool fresh() { const bool f = updated; updated = false; return f; }
  bool valid = false;
  int16_t tenthsC = 0;      // 0.1°C
  uint8_t humidity = 0;     // %

  // 中斷：記錄每個變化的時間與電位
  static void IRAM_ATTR onEdge() {
    Climate *c = instance();
    if (!c || c->count >= MAX_EDGES) return;
    c->edges[c->count++] = {micros(), (uint8_t)digitalRead(PIN_PDM)};
  }

private:
  static const int MAX_EDGES = 96;
  ClimateEdge edges[MAX_EDGES];
  volatile int count = 0;
  bool measuring = false, started = false, updated = false;
  uint32_t startedAt = 0;
  static Climate *&instance() { static Climate *p = nullptr; return p; }
};

// ============================================================ 環境光 (選配)
// 光電晶體接在 Q3 基極與 GND 之間，經 470kΩ 上拉到 3V3：照光時電晶體導通、電壓降低。
// 預估 (未實機)：遮光約 0.6 V (被 Q3 基極鉗住)、照光約 0.25 V → 門檻 400 mV，ADC 用 0 dB (量程約 0 ~ 0.75 V)。
// 亮立即判定；變暗後持續 32.768 秒才判定為暗 (上游規則)
class Photocell {
public:
  static const uint32_t DARK_HOLD_MS = 32768;
  static const uint32_t LIGHT_BELOW_MV = 400;     // 待 470kΩ 補上後實測調整
  void begin() {
    pinMode(PIN_LIGHT, INPUT);
    analogSetPinAttenuation(PIN_LIGHT, ADC_0db);
  }
  uint32_t lastMv = 0;
  bool poll(uint32_t now) {
    lastMv = analogReadMilliVolts(PIN_LIGHT);
    return update(lastMv < LIGHT_BELOW_MV, now);
  }
  bool update(bool light, uint32_t now) {
    if (light) { detected = true; darkSince = 0; dark = false; }
    else if (detected) {
      if (!dark) { dark = true; darkSince = now; }
      else if (now - darkSince >= DARK_HOLD_MS) detected = false;
    }
    return detected;
  }
  bool detected = false;

private:
  bool dark = false;
  uint32_t darkSince = 0;
};

}  // namespace Kortlinje

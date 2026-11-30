/**
 * KORTLINJE 硬體測試韌體 (XIAO ESP32-C6)
 *
 * 焊接完成後第一次燒錄用：不需要 Wi-Fi 帳密，結果直接顯示在時鐘螢幕上，
 * 接著 USB 時也會從序列埠 (115200) 印出。
 *
 * 腳位必須與 ../ikea_clock/PinSettings.h 相同 (Arduino 無法 include 草稿碼資料夾以外的檔案，所以這裡複製一份)。
 * VK1640 兩線協定與像素位址取自 VIPnytt/Kortlinje (MIT, Copyright (c) 2026 Jan-Petter Gundersen)。
 *
 * 流程：
 *   開機   蜂鳴器腳先拉低 → 等 0.5 秒 → 顯示從最暗慢慢調亮 (避免開機瞬間電流太大)
 *   自檢   三顆顯示晶片依序全亮各 3 秒 → 整面全亮 → 嗶兩聲
 *   之後三個畫面自動輪替：
 *     MON   40 秒  上排左 = 頂部按鍵 mV、右 = 背面按鍵 mV；按任一鍵會嗶一聲
 *                 下排三個小方塊：左 = 上次重開機是電壓不足 (brownout)、中 = 溫濕度有讀到、右 = 正在按鍵
 *     LOAD  30 秒  整面全亮 + Wi-Fi 持續掃描 (最大耗電)；這段時間量 XIAO 的 5V 腳
 *     U6    10 秒  上排 = 溫度 (0.1°C)、下排 = 濕度 %；讀不到顯示 ----
 *   如果在 LOAD 期間重開機，下次的 MON 畫面左下方塊會亮，並長嗶一聲。
 */
#include <WiFi.h>
#include <esp_system.h>

// ---- 腳位 (與 PinSettings.h 相同) ----
static const uint8_t PIN_SCLK[3] = {17, 20, 23};   // D7, D9, D5  → CLK1, CLK2, CLK3
static const uint8_t PIN_SDA[3]  = {19, 18, 16};   // D8, D10, D6 → DA1,  DA2,  DA3
static const uint8_t PIN_TOP     = 0;              // D0  頂部按鍵 (ADC)
static const uint8_t PIN_REAR    = 1;              // D1  背面按鍵 (ADC)
static const uint8_t PIN_BUZZER  = 2;              // D2  蜂鳴器
static const uint8_t PIN_U6_A    = 21;             // D3  U6 EN 或 Data (自動判斷)
static const uint8_t PIN_U6_B    = 22;             // D4  U6 EN 或 Data
static const uint8_t PIN_LIGHT   = 6;              // MTCK 光感 (尚未接上拉，只印數值)

// ============================================================ 顯示
static const int COLS = 42, ROWS = 9, CHIPS = 3;
static uint8_t ram[CHIPS][16];
static uint8_t level = 0;

static void tick() { delayMicroseconds(20); }   // 經電位轉換模組，HV 側靠上拉電阻拉高，邊緣較慢
static void vkStart(int c) { digitalWrite(PIN_SDA[c], LOW); tick(); digitalWrite(PIN_SCLK[c], LOW); tick(); }
static void vkByte(int c, uint8_t v) {
  for (int i = 0; i < 8; i++) {
    digitalWrite(PIN_SDA[c], (v >> i) & 1); tick();
    digitalWrite(PIN_SCLK[c], HIGH); tick();
    digitalWrite(PIN_SCLK[c], LOW);
  }
}
static void vkStop(int c) {
  digitalWrite(PIN_SDA[c], LOW); tick();
  digitalWrite(PIN_SCLK[c], HIGH); tick();
  digitalWrite(PIN_SDA[c], HIGH); tick();
}
static void vkCommand(int c, uint8_t cmd) { vkStart(c); vkByte(c, cmd); vkStop(c); }

static void show() {
  for (int c = 0; c < CHIPS; c++) {
    vkCommand(c, 0x40);
    vkStart(c);
    vkByte(c, 0xC0);
    for (int g = 0; g < 16; g++) vkByte(c, ram[c][g]);
    vkStop(c);
    vkCommand(c, 0x88 | level);
  }
}
static void setBrightness(uint8_t l) { level = l & 7; for (int c = 0; c < CHIPS; c++) vkCommand(c, 0x88 | level); }
static void clearAll() { memset(ram, 0, sizeof(ram)); }
static void fillAll(bool on) { memset(ram, on ? 0xFF : 0x00, sizeof(ram)); }
static void fillChip(int chip) { clearAll(); memset(ram[chip], 0xFF, 16); }

static void pixel(int x, int y, bool on) {
  if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
  const int chip = x / 14, c = x % 14;
  const int idx = c < 8 ? y * 8 + c : 72 + y * 6 + (c - 8);
  uint8_t &b = ram[chip][idx >> 3];
  const uint8_t m = (uint8_t)(1 << (idx & 7));
  b = on ? (b | m) : (b & ~m);
}

// 3×5 數字字型；10 = '-'
static const uint8_t FONT[11][5] = {
  {7,5,5,5,7},{2,6,2,2,7},{7,1,7,4,7},{7,1,7,1,7},{5,5,7,1,1},
  {7,4,7,1,7},{7,4,7,5,7},{7,1,1,1,1},{7,5,7,5,7},{7,5,7,1,7},{0,0,7,0,0},
};
static void digit(int x, int y, int d) {
  for (int r = 0; r < 5; r++)
    for (int c = 0; c < 3; c++)
      if (FONT[d][r] >> (2 - c) & 1) pixel(x + c, y + r, true);
}
// 4 位數 (0..9999)；負數顯示 ----
static void number4(int x, int y, int v) {
  for (int i = 0; i < 4; i++) {
    int d = 10;
    if (v >= 0) { int p = 1; for (int k = 0; k < 3 - i; k++) p *= 10; d = (v / p) % 10; }
    digit(x + i * 4, y, d);
  }
}
static void block(int x, int y, bool on) { for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) pixel(x + i, y + j, on); }

// ============================================================ 蜂鳴器
static void beep(uint32_t hz, uint32_t ms) { ledcWriteTone(PIN_BUZZER, hz); delay(ms); ledcWriteTone(PIN_BUZZER, 0); }

// ============================================================ U6 溫濕度 (協定同 KortlinjeHardware.h)
struct Edge { uint32_t us; uint8_t level; };
static const int MAX_EDGES = 96;
static volatile int edgeCount = 0;
static Edge edges[MAX_EDGES];
static uint8_t enPin = PIN_U6_A, dataPin = PIN_U6_B;   // 實機確認：D3 = EN、D4 = Data
static void IRAM_ATTR onEdge() {
  if (edgeCount >= MAX_EDGES) return;
  edges[edgeCount] = {micros(), (uint8_t)digitalRead(dataPin)};
  edgeCount = edgeCount + 1;
}
static bool decodeClimate(int n, int16_t &tenthsC, uint8_t &hum) {
  uint8_t bytes[5] = {0};
  int lows = 0, bits = 0;
  for (int i = 0; i + 1 < n && bits < 40; i++) {
    if (edges[i].level != 0 || edges[i + 1].level != 1) continue;
    const uint32_t width = edges[i + 1].us - edges[i].us;
    if (lows++ == 0) continue;
    bytes[bits / 8] = (uint8_t)(bytes[bits / 8] << 1 | (width > 1100));
    bits++;
  }
  if (bits < 40 || bytes[0] != 0xA5) return false;
  if ((uint8_t)(bytes[0] + bytes[1] + bytes[2] + bytes[3]) != bytes[4]) return false;
  tenthsC = (int16_t)(bytes[2] << 8 | bytes[1]);
  hum = bytes[3];
  return true;
}
// 用目前的 EN / Data 配置量一次 (阻塞最多 500 ms)
static bool measureClimate(int16_t &t, uint8_t &h) {
  pinMode(enPin, OUTPUT);
  digitalWrite(enPin, LOW);
  pinMode(dataPin, INPUT);
  delay(20);
  edgeCount = 0;
  attachInterrupt(digitalPinToInterrupt(dataPin), onEdge, CHANGE);
  digitalWrite(enPin, HIGH);
  const uint32_t t0 = millis();
  while (edgeCount < MAX_EDGES && millis() - t0 < 500) delay(1);
  digitalWrite(enPin, LOW);
  detachInterrupt(digitalPinToInterrupt(dataPin));
  Serial.printf("U6 EN=GPIO%d DATA=GPIO%d edges=%d\n", enPin, dataPin, (int)edgeCount);
  return decodeClimate(edgeCount, t, h);
}
static bool climateOk = false;
static bool climateLocked = false;   // 找到正確配置後就不再對調
static int16_t tempTenths = 0;
static uint8_t humidity = 0;
static void readClimate() {
  int16_t t; uint8_t h;
  for (int attempt = 0; attempt < (climateLocked ? 1 : 2); attempt++) {
    if (measureClimate(t, h)) {
      climateOk = true; climateLocked = true; tempTenths = t; humidity = h;
      Serial.printf("U6 OK: EN=GPIO%d DATA=GPIO%d  %d.%d C  %d %%\n", enPin, dataPin, t / 10, abs(t % 10), h);
      return;
    }
    if (!climateLocked) { uint8_t s = dataPin; dataPin = enPin; enPin = s; }
  }
  climateOk = false;
  Serial.println("U6: no valid reading");
}

// ============================================================ 主程式
enum Page { MON, LOAD, U6PAGE };
static const uint32_t PAGE_MS[3] = {40000, 30000, 10000};
static Page page = MON;
static uint32_t pageStart = 0;
static bool lastBrownout = false;
static bool keyDown = false;

// 按鍵：平均 8 次取樣；閒置電壓用慢速平均追蹤 (只在接近閒置時更新)；
// 低於閒置 300 mV 連續 3 圈 (約 60 ms) 才算按下，回到閒置附近連續 3 圈才算放開。
// Wi-Fi 發射時 ADC 雜訊很大 (實測會跳 ±300 mV)，所以 LOAD 畫面不偵測按鍵。
static int readAvg(uint8_t pin, int n) { int32_t sum = 0; for (int i = 0; i < n; i++) sum += analogReadMilliVolts(pin); return sum / n; }
struct KeyLine {
  uint8_t pin; const char *name;
  int idle = 0, low = 0, high = 0; bool down = false;
  void begin() { idle = readAvg(pin, 16); }
  bool poll(int v) {                     // 回傳 true = 剛按下
    if (!down) {
      if (v > idle - 150) { idle = (idle * 15 + v) / 16; low = 0; return false; }
      if (v < idle - 300 && ++low >= 3) { down = true; high = 0; return true; }
      return false;
    }
    if (v > idle - 150 && ++high >= 3) { down = false; low = 0; }
    return false;
  }
};
static KeyLine kTop{PIN_TOP, "top"}, kRear{PIN_REAR, "rear"};

static void setPage(int p) {             // int：Arduino 自動產生的函式宣告在 enum 之前
  page = (Page)p;
  pageStart = millis();
  if (p == LOAD) {
    Serial.println("== LOAD: all LEDs on + Wi-Fi scanning. Measure XIAO 5V now.");
    WiFi.mode(WIFI_STA);
    WiFi.scanNetworks(true);
    fillAll(true); setBrightness(7); show();
  } else {
    if (WiFi.getMode() != WIFI_OFF) { WiFi.scanDelete(); WiFi.mode(WIFI_OFF); }
    setBrightness(4);
    if (p == U6PAGE) readClimate();
  }
}

void setup() {
  pinMode(PIN_BUZZER, OUTPUT);           // 先把蜂鳴器關掉，避免開機亂響
  digitalWrite(PIN_BUZZER, LOW);
  pinMode(PIN_U6_A, INPUT);
  pinMode(PIN_U6_B, INPUT);
  Serial.begin(115200);
  delay(500);                            // 分段啟動：電源穩定後再點亮顯示

  const esp_reset_reason_t why = esp_reset_reason();
  lastBrownout = (why == ESP_RST_BROWNOUT);
  Serial.printf("\n== KORTLINJE hwtest  reset reason=%d%s\n", (int)why, lastBrownout ? " (BROWNOUT!)" : "");

  ledcAttach(PIN_BUZZER, 2000, 10);
  ledcWriteTone(PIN_BUZZER, 0);
  analogSetPinAttenuation(PIN_LIGHT, ADC_0db);

  for (int c = 0; c < CHIPS; c++) {
    pinMode(PIN_SCLK[c], OUTPUT); pinMode(PIN_SDA[c], OUTPUT);
    digitalWrite(PIN_SCLK[c], HIGH); digitalWrite(PIN_SDA[c], HIGH);
  }
  // 自檢 1：三顆晶片依序全亮 (左 → 中 → 右)
  level = 7;
  for (int c = 0; c < CHIPS; c++) { fillChip(c); show(); Serial.printf("chip %d on\n", c); delay(3000); }
  // 自檢 2：整面全亮，亮度 0 → 7 慢慢調高，最亮停 3 秒
  fillAll(true); show();
  Serial.println("all on");
  for (int l = 0; l <= 7; l++) { setBrightness(l); delay(400); }
  delay(3000);
  beep(2000, 120); delay(120); beep(2000, 120);
  if (lastBrownout) { delay(300); beep(800, 800); }

  kTop.begin();
  kRear.begin();
  Serial.printf("idle top=%d rear=%d mV\n", kTop.idle, kRear.idle);
  setPage(MON);
}

void loop() {
  const uint32_t now = millis();
  if (now - pageStart >= PAGE_MS[page]) setPage((page + 1) % 3);

  const int top = readAvg(PIN_TOP, 8);
  const int rear = readAvg(PIN_REAR, 8);
  if (page != LOAD) {
    KeyLine *lines[2] = {&kTop, &kRear};
    const int vals[2] = {top, rear};
    for (int i = 0; i < 2; i++) {
      if (lines[i]->poll(vals[i])) {
        delay(50);                       // 等電壓穩定再量一次
        Serial.printf("KEY %s = %d mV  (idle %d)\n", lines[i]->name, readAvg(lines[i]->pin, 32), lines[i]->idle);
        beep(3000, 40);
      }
    }
  }
  keyDown = kTop.down || kRear.down;

  if (page == LOAD) {
    const int n = WiFi.scanComplete();
    if (n >= 0) { Serial.printf("wifi scan: %d networks\n", n); WiFi.scanDelete(); WiFi.scanNetworks(true); }
    else if (n == WIFI_SCAN_FAILED) WiFi.scanNetworks(true);
  } else {
    clearAll();
    if (page == MON) {
      number4(0, 0, top);
      number4(22, 0, rear);
      block(0, 6, lastBrownout);
      block(19, 6, climateOk);
      block(39, 6, keyDown);
    } else {
      number4(0, 0, climateOk ? tempTenths : -1);
      number4(22, 0, climateOk ? humidity : -1);
    }
    show();
  }

  static uint32_t lastPrint = 0;
  if (now - lastPrint >= 1000) {
    lastPrint = now;
    Serial.printf("top=%d rear=%d light=%d mV  page=%d\n", top, rear, (int)analogReadMilliVolts(PIN_LIGHT), (int)page);
  }
  delay(20);
}

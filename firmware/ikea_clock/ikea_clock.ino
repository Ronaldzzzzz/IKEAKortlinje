/**
 * IKEA KORTLINJE × XIAO ESP32-C6 正式韌體
 *
 * 階段 1 (實機整合)：顯示時鐘畫面、8 顆按鍵、蜂鳴器、溫濕度 U6、環境光讀值、序列埠狀態輸出。
 * 尚未包含：配網熱點 / Web 伺服器 / OTA、鬧鐘響鈴、怪獸模式、穿插動畫 (依規格書第八節逐步加入)。
 *
 * 時間來源：
 *   有 secrets.h (複製 secrets.example.h，已列入 .gitignore) → 連 Wi-Fi 以 NTP 對時；
 *   沒有 → 以編譯時間起算 (斷電後會回到編譯時間，僅供開發)。
 *
 * 按鍵 (暫定，完整映射見規格書第八節「延後事項」第 1 點)：
 *   CYCLE 切換時鐘樣式、BRIGHTNESS 亮度 0~7 循環，其他鍵只嗶一聲並在序列埠顯示鍵名。
 *
 * 序列埠 115200：每 2 秒印出按鍵電壓 / 閒置值、溫濕度、光感 mV、記憶體、重開機原因。
 */
#include <Arduino.h>
#include <WiFi.h>
#include <time.h>
#include <sys/time.h>
#include "esp_system.h"

#include "PinSettings.h"
#include "KortlinjeHardware.h"
#include "DisplayData.h"
#include "ClockFace.h"
#include "RetroSounds.h"

#if __has_include("secrets.h")
#include "secrets.h"            // WIFI_SSID、WIFI_PASS、TZ_INFO
#define HAVE_SECRETS 1
#else
#define HAVE_SECRETS 0
#endif
#ifndef TZ_INFO
#define TZ_INFO "CST-8"         // 台灣
#endif

using namespace Kortlinje;

static Display display;
static Buttons keys;
static Climate climate;
static Photocell photocell;
static RetroSounds::SoundPlayer sound;

static uint8_t frame[ClockFace::N];
static ClockFace::Style style = ClockFace::HYBRID;
static uint8_t level = 4;
static esp_reset_reason_t resetWhy;

static const char *keyName(Key k) {
  static const char *N[] = {"NONE", "SNOOZE", "ALARM_TOP", "BRIGHTNESS", "CYCLE", "SET", "ALARM_REAR", "PLUS", "MINUS"};
  return k <= KEY_MINUS ? N[k] : "?";
}

static void beep(uint32_t hz, uint32_t ms) {
  ledcWriteTone(PIN_BUZZER, hz);
  delay(ms);
  ledcWriteTone(PIN_BUZZER, 0);
}

// 編譯時間 → 系統時間 (沒有 Wi-Fi 時的起點)
static void setCompileTime() {
  static const char *MON = "JanFebMarAprMayJunJulAugSepOctNovDec";
  char m[4] = {0};
  struct tm t = {};
  sscanf(__DATE__, "%3s %d %d", m, &t.tm_mday, &t.tm_year);
  sscanf(__TIME__, "%d:%d:%d", &t.tm_hour, &t.tm_min, &t.tm_sec);
  t.tm_mon = (int)((strstr(MON, m) - MON) / 3);
  t.tm_year -= 1900;
  setenv("TZ", TZ_INFO, 1);
  tzset();
  const time_t epoch = mktime(&t);
  const timeval tv = {epoch, 0};
  settimeofday(&tv, nullptr);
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
  Serial.printf("light=%umV(%s)  lvl=%u  heap=%u  wifi=%s\n", (unsigned)photocell.lastMv,
                photocell.detected ? "lit" : "dark", level, (unsigned)ESP.getFreeHeap(),
                WiFi.status() == WL_CONNECTED ? "ok" : "-");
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

  sound.begin(PIN_BUZZER);
  display.begin(level);
  keys.begin();
  climate.begin();
  photocell.begin();
  setCompileTime();

#if HAVE_SECRETS
  delay(200);                                  // 顯示先亮，再開 Wi-Fi (錯開啟動電流)
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  configTzTime(TZ_INFO, "pool.ntp.org", "time.google.com");
#endif

  beep(2000, 60);
  if (resetWhy == ESP_RST_BROWNOUT) { delay(100); beep(600, 400); }
}

void loop() {
  const uint32_t ms = millis();

  const Key k = keys.poll(ms);
  if (k != KEY_NONE) {
    Serial.printf("key %s\n", keyName(k));
    if (k == KEY_CYCLE) style = (ClockFace::Style)((style + 1) % ClockFace::STYLE_COUNT);
    if (k == KEY_BRIGHTNESS) { level = (level + 1) & 7; display.setBrightness(level); }
    beep(2400, 25);
  }

  climate.loop(ms);
  static uint32_t lastLight = 0;
  if (ms - lastLight >= 500) { lastLight = ms; photocell.poll(ms); }

  static uint32_t lastFrame = 0;
  if (ms - lastFrame >= 50) {
    lastFrame = ms;
    memset(frame, 0, sizeof(frame));
    ClockFace::render(frame, style, now());
    pushFrame();
  }

  static uint32_t lastPrint = 0;
  if (ms - lastPrint >= 2000) { lastPrint = ms; printStatus(); }
}

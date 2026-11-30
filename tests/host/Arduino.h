#pragma once
#include <cstdint>
#include <cstring>
#include <cstddef>
#include <cmath>
#include <vector>
#include <random>
#define PROGMEM
#define OUTPUT 1
#define LOW 0
inline uint32_t g_millis = 0;
inline uint32_t millis() { return g_millis; }
inline std::mt19937 g_rng(12345);
inline uint32_t esp_random() { return g_rng(); }
inline void *memcpy_P(void *d, const void *s, size_t n) { return memcpy(d, s, n); }
inline uint8_t pgm_read_byte(const void *p) { return *(const uint8_t *)p; }
inline uint16_t pgm_read_word(const void *p) { return *(const uint16_t *)p; }
#define INPUT 0
#define INPUT_PULLDOWN 9
#define HIGH 1
inline void pinMode(int, int) {}
// 腳位紀錄：硬體驅動測試用 (g_logPins = true 時記下每次 digitalWrite)
struct PinWrite { int pin; int level; };
inline bool g_logPins = false;
inline std::vector<PinWrite> g_pinLog;
inline void digitalWrite(int pin, int level) { if (g_logPins) g_pinLog.push_back({pin, level}); }
inline int g_digitalIn[64] = {0};
inline int digitalRead(int pin) { return g_digitalIn[pin & 63]; }
inline uint32_t g_analogMv[64] = {0};
inline uint32_t analogReadMilliVolts(int pin) { return g_analogMv[pin & 63]; }
#define ADC_0db 0
inline void analogSetPinAttenuation(int, int) {}
inline uint32_t g_micros = 0;
inline uint32_t micros() { return g_micros; }
inline void delayMicroseconds(uint32_t us) { g_micros += us; }
#define IRAM_ATTR
#define CHANGE 3
inline int digitalPinToInterrupt(int p) { return p; }
inline void attachInterrupt(int, void (*)(), int) {}
inline void detachInterrupt(int) {}
struct ToneLog { uint32_t t; uint32_t f; };
inline std::vector<ToneLog> g_tones;
inline bool ledcAttach(int, int, int) { return true; }
inline void ledcWriteTone(int, uint32_t f) { g_tones.push_back({g_millis, f}); }
using std::min; using std::max;
#include <ctime>
#include <cstdlib>
#include <cstdio>
#include <algorithm>
inline const void *pgm_read_ptr(const void *p){return *(const void* const*)p;}

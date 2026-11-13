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
inline void pinMode(int, int) {}
inline void digitalWrite(int, int) {}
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

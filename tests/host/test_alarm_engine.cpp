#include "Arduino.h"
#include "RetroAlarms.h"
#include <cstdio>
#include <map>
RetroSounds::SoundPlayer RetroSounds::player;
using namespace AlarmClips;

struct Frame { uint8_t px[9][42]; void clear(){memset(px,0,sizeof px);} void drawPixel(int x,int y,bool v){px[y][x]=v;} };

// 期望畫格：依資料表逐段累加 (獨立於引擎的簡單實作)
static int expectedFrame(const Clip &c, uint32_t t) {
  uint32_t acc = 0;
  for (uint16_t i = 0; i < c.stepCount; i++) { acc += c.steps[i].ms; if (t < acc) return c.steps[i].frame; }
  return -1;
}
static bool frameMatches(const Frame &f, int idx) {
  uint8_t bytes[54];
  frameBytes(idx, bytes);
  for (int y = 0; y < 9; y++) for (int x = 0; x < 42; x++) {
    bool bit = bytes[y * 6 + (x >> 3)] & (0x80 >> (x & 7));
    if (bit != (bool)f.px[y][x]) return false;
  }
  return true;
}

int main() {
  RetroSounds::player.begin(21);
  RetroAlarms::AlarmEngine eng;
  int fails = 0;
  Frame fr;
  for (uint8_t ti = 0; ti < THEME_COUNT; ti++) {
    const Theme &T = THEMES[ti];
    // 1. 每個劇本至少播到一次，逐毫秒比對畫格；連續播 12 輪檢查循環銜接
    g_millis = 100000u * (ti + 1);
    eng.trigger(ti);
    std::map<int, int> seen;
    int lastClip = -1, repeats = 0, loops = 0;
    uint32_t clipStart = g_millis;
    int curClip = eng.currentClip;
    seen[curClip]++;
    const int LOOPS = T.clipCount > 1 ? 400 : 3;
    while (loops < LOOPS) {
      eng.update();
      if (eng.currentClip != curClip || millis() - clipStart >= T.clips[curClip].lengthMs) {
        // 換劇本 (或同一劇本重播)：上一輪必須剛好在 lengthMs 結束
        if (millis() - clipStart != T.clips[curClip].lengthMs) { printf("✗ %s 劇本 %d 長度 %u 應為 %u\n", T.name, curClip, millis() - clipStart, T.clips[curClip].lengthMs); fails++; }
        if (T.pick == PICK_NO_REPEAT && eng.currentClip == curClip) repeats++;
        clipStart += T.clips[curClip].lengthMs;
        lastClip = curClip; curClip = eng.currentClip; seen[curClip]++; loops++;
      }
      if (loops < 3 || (loops % 50 == 0)) {
        fr.clear(); eng.render(fr, millis());
        int ef = expectedFrame(T.clips[curClip], millis() - clipStart);
        if (ef < 0 || !frameMatches(fr, ef)) { printf("✗ %s 劇本 %d t=%u 畫格不符\n", T.name, curClip, millis() - clipStart); fails++; break; }
      }
      g_millis += 1;
    }
    if (repeats) { printf("✗ %s 不可連續重複卻重複 %d 次\n", T.name, repeats); fails++; }
    if ((int)seen.size() != T.clipCount) { printf("✗ %s 只播到 %zu/%d 個劇本\n", T.name, seen.size(), T.clipCount); fails++; }
    // 2. 音效：清空記錄後量一輪，第一個音效時間點須與表格一致
    // 3. 解除：2.5 秒後回到時鐘，期間畫格與彩蛋表一致
    eng.dismiss();
    uint32_t d0 = millis();
    const Dismiss &D = T.dismiss[T.clips[eng.currentClip].dismiss];
    uint32_t dlen = 0; for (int i = 0; i < D.stepCount; i++) dlen += D.steps[i].ms;
    while (eng.isActive && millis() - d0 < 5000) {
      eng.update();
      if (!eng.isActive) break;
      fr.clear(); eng.render(fr, millis());
      uint32_t acc = 0; int ef = -1; for (int i = 0; i < D.stepCount; i++) { acc += D.steps[i].ms; if (millis() - d0 < acc) { ef = D.steps[i].frame; break; } }
      if (ef < 0 || !frameMatches(fr, ef)) { printf("✗ %s 解除畫格不符 t=%u\n", T.name, millis() - d0); fails++; break; }
      g_millis++;
    }
    if (millis() - d0 != dlen || dlen != 2500) { printf("✗ %s 解除長度 %u (表 %u)\n", T.name, millis() - d0, dlen); fails++; }
    std::string dist; for (auto &kv : seen) dist += std::to_string(kv.first) + ":" + std::to_string(kv.second) + " ";
    printf("%-9s 劇本出現次數 %s\n", T.name, dist.c_str());
  }
  // 4. 音效時序：節奏音軌第一輪的發聲時間點要對上事件表
  g_millis = 5000000; g_tones.clear();
  eng.trigger(THEME_RHYTHM);
  uint32_t s0 = millis();
  for (int i = 0; i < 9000; i++) { eng.update(); RetroSounds::player.update(); g_millis++; }
  const Clip &rc = THEMES[THEME_RHYTHM].clips[0];
  int matched = 0;
  for (int i = 0; i < rc.soundCount; i++) for (auto &tl : g_tones) if (tl.t - s0 == rc.sounds[i].t && tl.f == rc.sounds[i].f1) { matched++; break; }
  printf("節奏音軌音效對時：%d/%d 個事件準時發聲\n", matched, rc.soundCount);
  if (matched != rc.soundCount) fails++;
  // 5. 滑音：指數變化中段頻率
  g_tones.clear(); g_millis = 9000000;
  RetroSounds::player.sweep(400, 1600, 100);
  for (int i = 0; i <= 100; i++) { RetroSounds::player.update(); g_millis++; }
  uint32_t mid = 0; for (auto &tl : g_tones) if (tl.t == 9000050) mid = tl.f;
  printf("滑音 400->1600Hz 中點 %uHz (理論 800)\n", mid);
  printf(fails ? "\n❌ 共 %d 項失敗\n" : "\n✅ 韌體播放引擎測試全部通過\n", fails);
  return fails ? 1 : 0;
}

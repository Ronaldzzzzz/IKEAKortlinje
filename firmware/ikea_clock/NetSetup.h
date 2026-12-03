#pragma once
/**
 * 配網熱點的狀態機 (規格書第五節第 6-1 點)：只有邏輯，不碰 Wi-Fi 硬體，電腦上以 tests/host/test_net.cpp 測試。
 * 主程式負責把 Wi-Fi 事件餵進來，並依 wantAp() / takeRetry() / takeStartConnect() 操作硬體。
 *
 *   沒存過 Wi-Fi           → 開機直接開熱點 (reason = NEW)，不需配對、不顯示時間
 *   存過但連續 5 分鐘連不上 → 開熱點 (reason = LOST)，背景每分鐘重試原本的網路，連回來就關熱點
 *   網頁要求連線            → CONNECTING，最多等 15 秒；成功存帳密、IP 捲動，在熱點模式下熱點再留 30 秒
 *                             失敗回報 auth / notfound，並回頭重試原本存的網路
 *
 * 模擬器的 simWifi (simulator/index.html) 只模擬結果 (連線 3 秒、熱點保留 10 秒)；畫面規則與模擬器
 * renderWifiScreen() 相同，見 screen()。
 */
#include <stdint.h>
#include <string.h>
#include <ctype.h>

namespace NetSetup {

static const uint32_t LOST_TO_AP_MS = 5UL * 60 * 1000;   // 連續連不上多久才開熱點
static const uint32_t RETRY_MS = 60UL * 1000;            // 熱點模式下重試原本網路的間隔
static const uint32_t CONNECT_TIMEOUT_MS = 15UL * 1000;  // 網頁要求連線的等待上限 (規格「約 10 秒」，實機留餘裕)
static const uint32_t AP_KEEP_MS = 30UL * 1000;          // 連線成功後熱點保留

enum Mode : uint8_t { STA, AP };
enum Reason : uint8_t { NEW, LOST };
enum Phase : uint8_t { IDLE, CONNECTING, OK, FAIL };
enum Error : uint8_t { ERR_NONE, ERR_AUTH, ERR_NOTFOUND };
// 寫入類請求的來源檢查 (CSRF)：瀏覽器帶的 Origin 必須就是這台時鐘 (Host)。沒有 Origin (curl 等非瀏覽器) 放行；
// 驗證碼 / token 本來就要求配對，這裡擋的是「別的網站趁使用者開著頁面，替他送出新增鬧鐘之類的請求」。
inline bool sameOrigin(const char *origin, const char *host) {
  if (!origin || !*origin) return true;
  if (!host || !*host) return false;
  const char *o = origin;
  if (!strncmp(o, "http://", 7)) o += 7;
  else if (!strncmp(o, "https://", 8)) o += 8;
  else return false;
  const size_t n = strlen(host);
  if (strlen(o) != n) return false;
  for (size_t i = 0; i < n; i++) if (tolower((unsigned char)o[i]) != tolower((unsigned char)host[i])) return false;
  return true;
}

// 時鐘畫面要顯示什麼 (與模擬器 renderWifiScreen 的判斷順序相同)
enum Screen : uint8_t { SCR_NONE, SCR_IP, SCR_CONNECTING, SCR_SETUP_AP, SCR_AP_HINT };

class Logic {
public:
  // hasCreds：NVS 裡有沒有存過 Wi-Fi
  void begin(bool hasCreds, uint32_t now) {
    creds = hasCreds;
    mode = hasCreds ? STA : AP;
    reason = NEW;
    phase = IDLE;
    error = ERR_NONE;
    connected = false;
    lostSince = now;
    apCloseAt = 0; apClosing = false;
    ipStart = 0; ipShowing = false;
    retryDue = false; lastRetry = now;
    startConnect = false;
  }

  // ---- Wi-Fi 事件 ----
  void onConnected(uint32_t now) {
    connected = true;
    if (phase == CONNECTING) {
      phase = OK;
      error = ERR_NONE;
      creds = true;
      saveTarget = true;
      ipStart = now; ipShowing = true;
      if (mode == AP) { apCloseAt = now + AP_KEEP_MS; apClosing = true; }
      return;
    }
    // 背景重試連回原本的網路：熱點立刻關閉
    if (mode == AP && reason == LOST) { mode = STA; apClosing = false; }
    if (!bootIpShown) { ipStart = now; ipShowing = true; }
    bootIpShown = true;
  }
  // err：斷線原因 (主程式由 ESP32 的 disconnect reason 轉換)
  void onDisconnected(uint32_t now, Error err) {
    if (connected) lostSince = now;
    connected = false;
    if (phase == CONNECTING) { phase = FAIL; error = err == ERR_NONE ? ERR_NOTFOUND : err; restoreSaved = creds; }
  }

  // ---- 網頁 ----
  // 回傳 false = 正在連線中 (409 busy)
  bool requestConnect(uint32_t now) {
    if (phase == CONNECTING) return false;
    phase = CONNECTING;
    error = ERR_NONE;
    connectStart = now;
    ipShowing = false;
    startConnect = true;
    return true;
  }

  // ---- 每圈呼叫 ----
  void tick(uint32_t now) {
    if (phase == CONNECTING && now - connectStart >= CONNECT_TIMEOUT_MS) {
      phase = FAIL;
      if (error == ERR_NONE) error = ERR_NOTFOUND;
      restoreSaved = creds;
    }
    if (apClosing && (int32_t)(now - apCloseAt) >= 0) { apClosing = false; mode = STA; }
    if (creds && !connected && phase != CONNECTING) {
      if (mode == STA && now - lostSince >= LOST_TO_AP_MS) { mode = AP; reason = LOST; lastRetry = now; }
      else if (mode == AP && reason == LOST && now - lastRetry >= RETRY_MS) { lastRetry = now; retryDue = true; }
    }
  }

  // ---- 給主程式的指令 (take* 讀一次就清除) ----
  bool wantAp() const { return mode == AP; }
  bool takeRetry() { const bool r = retryDue; retryDue = false; return r; }            // 重試原本存的網路
  bool takeStartConnect() { const bool r = startConnect; startConnect = false; return r; }   // 用網頁送來的帳密連線
  bool takeSave() { const bool r = saveTarget; saveTarget = false; return r; }         // 把網頁送來的帳密存進 NVS
  bool takeRestore() { const bool r = restoreSaved; restoreSaved = false; return r; }  // 連線失敗：改回原本存的網路

  // 第一次設定 (還沒校時)：不顯示時間、不響鬧鐘
  bool setupNoTime() const { return mode == AP && reason == NEW && phase != OK; }

  // ipScrollMs：IP 捲動 2 次所需時間；localSec：當地時間秒數 (熱點 LOST 時每分鐘 :40~:44 顯示提示)
  Screen screen(uint32_t now, uint32_t ipScrollMs, int64_t localSec) {
    if (ipShowing && now - ipStart < ipScrollMs) return SCR_IP;
    ipShowing = false;
    if (phase == CONNECTING) return SCR_CONNECTING;
    if (mode != AP || phase == OK) return SCR_NONE;
    if (reason == NEW) return SCR_SETUP_AP;
    const int s = (int)(((localSec % 60) + 60) % 60);
    return (s >= 40 && s <= 44) ? SCR_AP_HINT : SCR_NONE;
  }
  uint32_t ipElapsed(uint32_t now) const { return now - ipStart; }
  uint32_t connectElapsed(uint32_t now) const { return now - connectStart; }

  Mode mode = STA;
  Reason reason = NEW;
  Phase phase = IDLE;
  Error error = ERR_NONE;
  bool connected = false;
  bool creds = false;

private:
  uint32_t lostSince = 0, apCloseAt = 0, ipStart = 0, lastRetry = 0, connectStart = 0;
  bool apClosing = false, ipShowing = false, retryDue = false, startConnect = false;
  bool saveTarget = false, restoreSaved = false, bootIpShown = false;
};

}  // namespace NetSetup

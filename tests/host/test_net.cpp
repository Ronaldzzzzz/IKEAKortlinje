// 配網熱點狀態機 (NetSetup.h) 的電腦端測試：規格書第五節第 6-1 點
#include "Arduino.h"
#include "NetSetup.h"
#include <cstdio>

using namespace NetSetup;

static int fails = 0, total = 0;
static void check(bool ok, const char *what) {
  total++;
  if (!ok) { fails++; printf("✗ %s\n", what); }
}

static void testFirstSetup() {
  Logic n; n.begin(false, 0);
  check(n.wantAp() && n.reason == NEW, "no saved Wi-Fi -> AP (new) at boot");
  check(n.setupNoTime(), "first setup hides the time");
  check(n.screen(100, 5000, 0) == SCR_SETUP_AP, "first setup screen = AP icon / suffix");
  n.tick(10UL * 60 * 1000);
  check(!n.takeRetry(), "no background retry without saved Wi-Fi");

  check(n.requestConnect(1000) && n.takeStartConnect(), "web connect starts a connection");
  check(!n.requestConnect(1100), "second connect while connecting = busy");
  check(n.screen(1200, 5000, 0) == SCR_CONNECTING, "connecting screen");
  n.onDisconnected(3000, ERR_AUTH);
  check(n.phase == FAIL && n.error == ERR_AUTH, "wrong password -> fail auth");
  check(!n.takeRestore(), "nothing saved to restore on first setup");
  check(n.screen(3100, 5000, 0) == SCR_SETUP_AP, "back to AP screen after failure");

  n.requestConnect(4000); n.takeStartConnect();
  n.onConnected(6000);
  check(n.phase == OK && n.takeSave(), "success -> save credentials");
  check(!n.setupNoTime(), "time may show after success");
  check(n.screen(6100, 5000, 0) == SCR_IP, "IP scrolls after success");
  check(n.wantAp(), "AP stays up right after success");
  n.tick(6000 + AP_KEEP_MS - 1);
  check(n.wantAp(), "AP kept just under 30 s");
  n.tick(6000 + AP_KEEP_MS);
  check(!n.wantAp(), "AP closes after 30 s");
  check(n.screen(6000 + 5000, 5000, 0) == SCR_NONE, "clock again after IP scroll");
}

static void testConnectTimeout() {
  Logic n; n.begin(false, 0);
  n.requestConnect(0);
  n.tick(CONNECT_TIMEOUT_MS - 1);
  check(n.phase == CONNECTING, "still connecting before timeout");
  n.tick(CONNECT_TIMEOUT_MS);
  check(n.phase == FAIL && n.error == ERR_NOTFOUND, "timeout -> fail notfound");
}

static void testLost() {
  Logic n; n.begin(true, 0);
  check(!n.wantAp(), "saved Wi-Fi -> STA at boot");
  n.onConnected(2000);
  check(n.screen(2100, 5000, 0) == SCR_IP, "boot connect shows IP once");
  n.onDisconnected(100000, ERR_NONE);                  // 路由器重開
  n.tick(100000 + LOST_TO_AP_MS - 1);
  check(!n.wantAp(), "router reboot under 5 min does not open AP");
  n.onConnected(100000 + 60000);
  check(n.screen(100000 + 60100, 5000, 0) == SCR_NONE, "reconnect does not scroll IP again");
  n.onDisconnected(500000, ERR_NONE);
  n.tick(500000 + LOST_TO_AP_MS);
  check(n.wantAp() && n.reason == LOST, "5 min without Wi-Fi -> AP (lost)");
  check(!n.setupNoTime(), "lost mode keeps showing the time");
  const uint32_t t0 = 500000 + LOST_TO_AP_MS;
  check(n.screen(t0, 5000, 40) == SCR_AP_HINT && n.screen(t0, 5000, 44) == SCR_AP_HINT, "AP hint at :40-:44");
  check(n.screen(t0, 5000, 45) == SCR_NONE && n.screen(t0, 5000, 39) == SCR_NONE, "clock outside :40-:44");
  n.tick(t0 + RETRY_MS - 1);
  check(!n.takeRetry(), "no retry before 1 min");
  n.tick(t0 + RETRY_MS);
  check(n.takeRetry(), "retry saved Wi-Fi every minute");
  check(!n.takeRetry(), "retry flag is taken once");
  n.onConnected(t0 + RETRY_MS + 3000);
  check(!n.wantAp(), "AP closes as soon as saved Wi-Fi is back");
}

static void testLostWebConnectFails() {
  Logic n; n.begin(true, 0);
  n.tick(LOST_TO_AP_MS);
  check(n.wantAp(), "never connected for 5 min -> AP (lost)");
  const uint32_t t0 = LOST_TO_AP_MS;
  n.requestConnect(t0 + RETRY_MS - 5000); n.takeStartConnect();
  n.tick(t0 + RETRY_MS);
  check(!n.takeRetry(), "no background retry while a web connect is running");
  n.onDisconnected(t0 + RETRY_MS + 1000, ERR_NOTFOUND);
  check(n.phase == FAIL && n.error == ERR_NOTFOUND && n.takeRestore(), "failure restores the saved network");
  check(n.wantAp(), "still AP after failure");
}

// 寫入類請求的來源檢查 (規格書第八節「CSRF / 被嵌入防護」)：Origin 與 Host 必須是同一台
static void testSameOrigin() {
  check(sameOrigin("", "192.168.1.116"), "no Origin header (curl, old browsers) -> allowed");
  check(sameOrigin("http://192.168.1.116", "192.168.1.116"), "same host");
  check(sameOrigin("http://IKEA-Pixel-Clock.local", "ikea-pixel-clock.local"), "host compare ignores case");
  check(sameOrigin("http://192.168.4.1", "192.168.4.1"), "setup hotspot");
  check(sameOrigin("http://192.168.1.116:80", "192.168.1.116:80"), "with port");
  check(!sameOrigin("http://evil.example", "192.168.1.116"), "other site");
  check(!sameOrigin("https://192.168.1.116.evil.example", "192.168.1.116"), "prefix trick");
  check(!sameOrigin("http://192.168.1.11", "192.168.1.116"), "shorter host");
  check(!sameOrigin("null", "192.168.1.116"), "sandboxed iframe / file:// (Origin: null)");
  check(!sameOrigin("http://192.168.1.116", ""), "missing Host");
}

int main() {
  testSameOrigin();
  testFirstSetup();
  testConnectTimeout();
  testLost();
  testLostWebConnectFails();
  printf("net: %d/%d passed\n", total - fails, total);
  return fails ? 1 : 0;
}

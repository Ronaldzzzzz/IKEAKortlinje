#pragma once
/**
 * Wi-Fi、配網熱點、captive portal、NTP 與 Web 伺服器 (ESP32 端；邏輯在 NetSetup.h)。
 *
 * 目前開放的 API (路徑與格式照抄 simulator/device_api.js)：
 *   GET  /                 設定網頁 (WebUiGz.h，gzip)
 *   GET  /api/net          { mode, reason, apName, ssid, ip }
 *   GET  /api/wifi/scan    { networks: [{ ssid, rssi, secure }] }   熱點模式不需配對
 *   GET  /api/wifi/status  { phase, error, ssid, ip }               熱點模式不需配對
 *   POST /api/wifi/connect { ssid, pass }                           第一次設定 (熱點 new) 不需配對
 * 其他 /api/* 交給 apiHandler (DeviceApi.h)；更換 Wi-Fi 等需配對的地方用 authorizer 檢查 token。
 */
#include <functional>
#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include "esp_sntp.h"
#include "NetSetup.h"
#include "WebUiGz.h"

namespace NetPortal {

static const char *HOSTNAME = "ikea-pixel-clock";
static const char *TOKEN_HEADER = "X-Kortlinje-Token";
static const char *FILE_NAME_HEADER = "X-File-Name";   // OTA：網頁以 encodeURIComponent 送出檔名

// ---------- 小型 JSON 工具 (只處理本模組用到的格式) ----------
inline String jsonEscape(const String &s) {
  String o;
  o.reserve(s.length() + 2);
  for (size_t i = 0; i < s.length(); i++) {
    const char c = s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += c; }
    else if ((uint8_t)c < 0x20) { char b[8]; snprintf(b, sizeof(b), "\\u%04x", c); o += b; }
    else o += c;
  }
  return o;
}

static void appendUtf8(String &o, uint32_t cp) {
  if (cp < 0x80) o += (char)cp;
  else if (cp < 0x800) { o += (char)(0xC0 | cp >> 6); o += (char)(0x80 | (cp & 0x3F)); }
  else if (cp < 0x10000) { o += (char)(0xE0 | cp >> 12); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
  else { o += (char)(0xF0 | cp >> 18); o += (char)(0x80 | ((cp >> 12) & 0x3F)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
}

// 取出頂層字串欄位 "key": "..."；找不到或不是字串回傳 false
inline bool jsonString(const String &body, const char *key, String &out) {
  const String pat = String('"') + key + '"';
  int i = body.indexOf(pat);
  if (i < 0) return false;
  i += pat.length();
  while (i < (int)body.length() && (body[i] == ' ' || body[i] == ':' || body[i] == '\t' || body[i] == '\n' || body[i] == '\r')) i++;
  if (i >= (int)body.length() || body[i] != '"') return false;
  out = "";
  for (i++; i < (int)body.length(); i++) {
    char c = body[i];
    if (c == '"') return true;
    if (c != '\\') { out += c; continue; }
    if (++i >= (int)body.length()) return false;
    c = body[i];
    switch (c) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'u': {
        if (i + 4 >= (int)body.length()) return false;
        uint32_t cp = strtoul(body.substring(i + 1, i + 5).c_str(), nullptr, 16);
        i += 4;
        if (cp >= 0xD800 && cp <= 0xDBFF && i + 6 < (int)body.length() && body[i + 1] == '\\' && body[i + 2] == 'u') {
          const uint32_t lo = strtoul(body.substring(i + 3, i + 7).c_str(), nullptr, 16);
          cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          i += 6;
        }
        appendUtf8(out, cp);
        break;
      }
      default: out += c;
    }
  }
  return false;
}

// UTF-8 字元數 (網頁以字元數檢查 ssid 1~32、pass 8~63)
inline size_t utf8Len(const String &s) {
  size_t n = 0;
  for (size_t i = 0; i < s.length(); i++) if (((uint8_t)s[i] & 0xC0) != 0x80) n++;
  return n;
}

class Portal {
public:
  NetSetup::Logic logic;
  // 主程式設定：其他 /api/* 的處理 (回傳 HTTP 狀態碼，json 為回應內容) 與 token 檢查
  std::function<int(const String &method, const String &path, const String &body, const String &token, String &json)> apiHandler;
  std::function<bool(const String &token)> authorizer;
  // OTA (POST /api/update，內容是 .bin 本身)：WebServer 以約 1.4 KB 一段串流交給這三個 hook，不整個放進 RAM
  //   begin(name, size, token, json) → HTTP 狀態碼 (200 才開始寫入)；write(buf, len) → 是否寫入成功；
  //   end(complete, json) → 上傳結束 (complete = false 表示連線中斷) 的回應狀態碼
  struct OtaHooks {
    std::function<int(const String &name, size_t size, const String &token, String &json)> begin;
    std::function<bool(const uint8_t *buf, size_t len)> write;
    std::function<int(bool complete, String &json)> end;
  } ota;

  // 設定頁「更換 Wi-Fi」：與熱點連線同一套流程 (失敗時回頭連原本的網路)
  bool changeWifi(const String &s, const String &p) {
    if (logic.phase == NetSetup::CONNECTING) return false;
    pendingSsid = s; pendingPass = p;
    return logic.requestConnect(millis());
  }
  int rssi() const { return WiFi.isConnected() ? WiFi.RSSI() : 0; }
  bool timeValid() const { return time(nullptr) > 1700000000; }
  // NTP 真的校時成功過 (開機前的時間可能是軟體重開時保留下來的)
  static bool &ntpSynced() { static bool v = false; return v; }
  const char *apSuffix() const { return suffix; }
  String ip() const { return logic.mode == NetSetup::AP && !logic.connected ? String("192.168.4.1") : WiFi.localIP().toString(); }
  String savedSsid() const { return ssid; }

  void begin(const char *tz) {
    tzInfo = tz;
    setenv("TZ", tzInfo, 1);
    tzset();
    prefs.begin("net", false);
    ssid = prefs.getString("ssid", "");
    pass = prefs.getString("pass", "");

    // 順序：hostname → 事件 → mode (啟動網路堆疊) → 之後才能讀 MAC、開 Web 伺服器
    WiFi.persistent(false);
    WiFi.setHostname(HOSTNAME);
    WiFi.onEvent([this](WiFiEvent_t e, WiFiEventInfo_t info) { onEvent(e, info); });
    WiFi.mode(WIFI_STA);
    uint8_t mac[6];
    WiFi.macAddress(mac);
    snprintf(suffix, sizeof(suffix), "%02X%02X", mac[4], mac[5]);
    snprintf(apName, sizeof(apName), "IKEA-Clock-%s", suffix);

    logic.begin(ssid.length() > 0, millis());
    if (logic.creds) {
      WiFi.setAutoReconnect(true);
      WiFi.begin(ssid.c_str(), pass.c_str());
      Serial.printf("[net] connecting to saved Wi-Fi \"%s\"\n", ssid.c_str());
    }
    setupRoutes();
    server.begin();
  }

  // 清除存的 Wi-Fi (序列埠指令用)
  void forget() { prefs.remove("ssid"); prefs.remove("pass"); }

  void loop() {
    const uint32_t now = millis();
    // Wi-Fi 事件在另一個工作執行，這裡才餵進狀態機
    if (evConnected) { evConnected = false; logic.onConnected(now); onOnline(); }
    if (evDisconnected) { evDisconnected = false; logic.onDisconnected(now, evError); }
    logic.tick(now);

    if (logic.takeSave()) {
      ssid = pendingSsid; pass = pendingPass;
      prefs.putString("ssid", ssid); prefs.putString("pass", pass);
      Serial.printf("[net] saved Wi-Fi \"%s\"\n", ssid.c_str());
    }
    if (logic.takeStartConnect()) {
      Serial.printf("[net] web connect \"%s\"\n", pendingSsid.c_str());
      WiFi.begin(pendingSsid.c_str(), pendingPass.c_str());
    }
    if (logic.takeRestore() || logic.takeRetry()) {
      Serial.printf("[net] retry saved Wi-Fi \"%s\"\n", ssid.c_str());
      WiFi.begin(ssid.c_str(), pass.c_str());
    }
    applyAp();
    if (apOn) dns.processNextRequest();
    server.handleClient();
  }

private:
  WebServer server{80};
  DNSServer dns;
  Preferences prefs;
  String ssid, pass, pendingSsid, pendingPass;
  char suffix[5] = "0000";
  char apName[20] = "IKEA-Clock-0000";
  const char *tzInfo = "CST-8";
  bool apOn = false, ntpStarted = false, mdnsStarted = false;
  volatile bool evConnected = false, evDisconnected = false;
  volatile NetSetup::Error evError = NetSetup::ERR_NONE;

  void onEvent(WiFiEvent_t e, WiFiEventInfo_t info) {
    if (e == ARDUINO_EVENT_WIFI_STA_GOT_IP) { evConnected = true; return; }
    if (e != ARDUINO_EVENT_WIFI_STA_DISCONNECTED) return;
    const uint8_t r = info.wifi_sta_disconnected.reason;
    Serial.printf("[net] disconnected reason=%u heap=%u\n", (unsigned)r, (unsigned)ESP.getFreeHeap());   // 診斷：斷線原因與當下記憶體
    if (r == WIFI_REASON_ASSOC_LEAVE) return;            // 自己呼叫 WiFi.begin 換網路時的斷線，不算失敗
    NetSetup::Error err = NetSetup::ERR_NONE;
    if (r == WIFI_REASON_NO_AP_FOUND) err = NetSetup::ERR_NOTFOUND;
    else if (r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_AUTH_EXPIRE || r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT ||
             r == WIFI_REASON_HANDSHAKE_TIMEOUT || r == WIFI_REASON_MIC_FAILURE) err = NetSetup::ERR_AUTH;
    // 網頁要求連線時，其他原因 (暫時性) 不判定失敗，等逾時
    if (logic.phase == NetSetup::CONNECTING && err == NetSetup::ERR_NONE) return;
    evError = err;
    evDisconnected = true;
  }

  void onOnline() {
    Serial.printf("[net] online %s  ip=%s heap=%u\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(), (unsigned)ESP.getFreeHeap());
    if (!ntpStarted) {
      sntp_set_time_sync_notification_cb([](struct timeval *) { ntpSynced() = true; });
      configTzTime(tzInfo, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
      ntpStarted = true;
    }
    if (!mdnsStarted && MDNS.begin(HOSTNAME)) { MDNS.addService("http", "tcp", 80); mdnsStarted = true; }
  }

  void applyAp() {
    const bool want = logic.wantAp();
    if (want == apOn) return;
    apOn = want;
    if (want) {
      WiFi.setAutoReconnect(false);                    // 熱點期間改由狀態機每分鐘重試，避免頻繁換頻道
      WiFi.mode(WIFI_AP_STA);                          // 熱點時 STA 仍開著：掃描與連線都需要
      WiFi.softAP(apName);
      dns.setErrorReplyCode(DNSReplyCode::NoError);
      dns.start(53, "*", WiFi.softAPIP());
      Serial.printf("[net] AP on: %s (%s)\n", apName, logic.reason == NetSetup::NEW ? "new" : "lost");
    } else {
      dns.stop();
      WiFi.softAPdisconnect(true);
      WiFi.mode(WIFI_STA);
      WiFi.setAutoReconnect(true);
      Serial.println("[net] AP off");
    }
  }

  // ---------- HTTP ----------
  void sendJson(int code, const String &body) {
    server.sendHeader("Cache-Control", "no-store");
    server.send(code, "application/json", body);
  }
  void sendError(int code, const char *err) { sendJson(code, String("{\"error\":\"") + err + "\"}"); }
  bool apMode() const { return logic.mode == NetSetup::AP; }
  bool wifiOpen() const { return logic.mode == NetSetup::AP && logic.reason == NetSetup::NEW; }

  void redirectToPortal() {
    server.sendHeader("Location", "http://192.168.4.1/", true);
    server.send(302, "text/plain", "");
  }
  // 熱點模式下別的網域 (手機的連線偵測) 一律導向設定頁
  bool captive() {
    if (!apMode()) return false;
    const String host = server.hostHeader();
    if (host.length() == 0 || host == "192.168.4.1" || host.startsWith("192.168.4.1:")) return false;
    redirectToPortal();
    return true;
  }

  void handleRoot() {
    if (captive()) return;
    server.sendHeader("Content-Encoding", "gzip");
    server.sendHeader("Cache-Control", "no-cache");
    // 不可被其他網站以 iframe 嵌入 (規格書第八節)；只限制嵌入，CDN 字型等照常載入
    server.sendHeader("X-Frame-Options", "DENY");
    server.sendHeader("Content-Security-Policy", "frame-ancestors 'none'");
    server.send_P(200, "text/html; charset=utf-8", (const char *)WEBUI_GZ, WEBUI_GZ_LEN);
  }

  void handleNet() {
    String j = "{\"mode\":\"";
    j += apMode() ? "ap" : "sta";
    j += "\",\"reason\":\"";
    j += logic.reason == NetSetup::LOST ? "lost" : "new";
    j += "\",\"apName\":\""; j += apName;
    j += "\",\"ssid\":\""; j += jsonEscape(wifiOpen() ? String("") : ssid);
    j += "\",\"ip\":\""; j += ip();
    j += "\"}";
    sendJson(200, j);
  }

  void handleScan() {
    if (!apMode() && !authorized()) { sendError(401, "pair"); return; }  // 連線模式下更換 Wi-Fi 需配對
    const int n = WiFi.scanNetworks(false, false);
    // 同名合併取最強，依訊號排序
    struct Net { String ssid; int rssi; bool secure; };
    std::vector<Net> list;
    for (int i = 0; i < n; i++) {
      const String s = WiFi.SSID(i);
      if (s.length() == 0) continue;
      bool merged = false;
      for (Net &x : list) if (x.ssid == s) { if (WiFi.RSSI(i) > x.rssi) x.rssi = WiFi.RSSI(i); merged = true; break; }
      if (!merged) list.push_back({s, WiFi.RSSI(i), WiFi.encryptionType(i) != WIFI_AUTH_OPEN});
    }
    WiFi.scanDelete();
    std::sort(list.begin(), list.end(), [](const Net &a, const Net &b) { return a.rssi > b.rssi; });
    String j = "{\"networks\":[";
    for (size_t i = 0; i < list.size(); i++) {
      if (i) j += ',';
      j += "{\"ssid\":\""; j += jsonEscape(list[i].ssid);
      j += "\",\"rssi\":"; j += list[i].rssi;
      j += ",\"secure\":"; j += list[i].secure ? "true" : "false";
      j += '}';
    }
    j += "]}";
    sendJson(200, j);
  }

  void handleStatus() {
    if (!apMode() && !authorized()) { sendError(401, "pair"); return; }
    const char *phase[] = {"idle", "connecting", "ok", "fail"};
    String j = "{\"phase\":\"";
    j += phase[logic.phase];
    j += '"';
    if (logic.phase != NetSetup::IDLE) { j += ",\"ssid\":\""; j += jsonEscape(pendingSsid); j += '"'; }
    if (logic.phase == NetSetup::FAIL) j += logic.error == NetSetup::ERR_AUTH ? ",\"error\":\"auth\"" : ",\"error\":\"notfound\"";
    if (logic.phase == NetSetup::OK) { j += ",\"ip\":\""; j += WiFi.localIP().toString(); j += '"'; }
    j += '}';
    sendJson(200, j);
  }

  void handleConnect() {
    if (!originOk()) { sendError(403, "origin"); return; }
    const String body = server.arg("plain");
    String s, p;
    if (!jsonString(body, "ssid", s) || utf8Len(s) < 1 || utf8Len(s) > 32) { sendError(400, "ssid"); return; }
    if (!jsonString(body, "pass", p) || !(p.length() == 0 || (utf8Len(p) >= 8 && utf8Len(p) <= 63))) { sendError(400, "pass"); return; }
    if (!wifiOpen() && !authorized()) { sendError(401, "pair"); return; }  // 連不上退回熱點、或平常更換 Wi-Fi：需配對
    if (logic.phase == NetSetup::CONNECTING) { sendError(409, "busy"); return; }
    pendingSsid = s; pendingPass = p;
    logic.requestConnect(millis());
    sendJson(200, "{\"ok\":true}");
  }

  bool authorized() { return authorizer && authorizer(server.header(TOKEN_HEADER)); }
  // 寫入類請求 (非 GET) 的 Origin 必須是這台時鐘，擋掉其他網站代送的請求 (規格書第八節 CSRF)
  bool originOk() { return server.method() == HTTP_GET || NetSetup::sameOrigin(server.header("Origin").c_str(), server.hostHeader().c_str()); }

  void handleNotFound() {
    const String uri = server.uri();
    if (uri.startsWith("/api/")) {
      if (!originOk()) { sendError(403, "origin"); return; }
      if (!apiHandler) { sendError(503, "unavailable"); return; }
      // 重組查詢字串 (例如 /api/log?since=12)
      String full = uri, q;
      for (int i = 0; i < server.args(); i++) {
        if (server.argName(i) == "plain") continue;
        q += q.length() ? '&' : '?';
        q += server.argName(i) + "=" + server.arg(i);
      }
      full += q;
      const HTTPMethod m = server.method();
      const char *method = m == HTTP_GET ? "GET" : m == HTTP_POST ? "POST" : m == HTTP_PUT ? "PUT" : m == HTTP_DELETE ? "DELETE" : "OTHER";
      String json;
      const int code = apiHandler(method, full, server.hasArg("plain") ? server.arg("plain") : String(), server.header(TOKEN_HEADER), json);
      sendJson(code, json);
      return;
    }
    if (apMode()) { redirectToPortal(); return; }
    server.send(404, "text/plain", "not found");
  }

  // OTA 串流狀態 (同一時間只會有一個請求)
  int otaCode = 0;
  String otaJson;
  bool otaAccepted = false, otaFailed = false;
  static String urlDecode(const String &in) {
    String out;
    for (size_t i = 0; i < in.length(); i++) {
      const char c = in[i];
      if (c == '%' && i + 2 < in.length()) { out += (char)strtol(in.substring(i + 1, i + 3).c_str(), nullptr, 16); i += 2; }
      else out += c == '+' ? ' ' : c;
    }
    return out;
  }
  void otaRaw() {
    HTTPRaw &raw = server.raw();
    if (raw.status == RAW_START) {
      otaAccepted = otaFailed = false;
      otaJson = "";
      if (apMode()) { otaCode = 503; otaJson = "{\"error\":\"setup\"}"; return; }
      if (!originOk()) { otaCode = 403; otaJson = "{\"error\":\"origin\"}"; return; }
      if (!ota.begin) { otaCode = 503; otaJson = "{\"error\":\"unavailable\"}"; return; }
      const int len = server.clientContentLength();
      otaCode = ota.begin(urlDecode(server.header(FILE_NAME_HEADER)), len > 0 ? (size_t)len : 0, server.header(TOKEN_HEADER), otaJson);
      otaAccepted = otaCode == 200;
    } else if (raw.status == RAW_WRITE) {
      if (otaAccepted && !otaFailed && !ota.write(raw.buf, raw.currentSize)) otaFailed = true;
    } else if (raw.status == RAW_END || raw.status == RAW_ABORTED) {
      if (otaAccepted) { otaCode = ota.end(raw.status == RAW_END && !otaFailed, otaJson); otaAccepted = false; }
    }
  }

  void setupRoutes() {
    const char *headers[] = {TOKEN_HEADER, FILE_NAME_HEADER, "Origin"};
    server.collectHeaders(headers, 3);
    server.on("/api/update", HTTP_POST, [this] { sendJson(otaCode ? otaCode : 400, otaJson.length() ? otaJson : String("{\"error\":\"size\"}")); otaCode = 0; },
              [this] { otaRaw(); });
    server.on("/", HTTP_GET, [this] { handleRoot(); });
    server.on("/index.html", HTTP_GET, [this] { handleRoot(); });
    server.on("/api/net", HTTP_GET, [this] { handleNet(); });
    server.on("/api/wifi/scan", HTTP_GET, [this] { handleScan(); });
    server.on("/api/wifi/status", HTTP_GET, [this] { handleStatus(); });
    server.on("/api/wifi/connect", HTTP_POST, [this] { handleConnect(); });
    // 各手機系統的連線偵測網址：熱點模式導向設定頁
    for (const char *u : {"/generate_204", "/gen_204", "/hotspot-detect.html", "/library/test/success.html",
                          "/connecttest.txt", "/ncsi.txt", "/redirect", "/canonical.html", "/success.txt"})
      server.on(u, [this] { if (apMode()) redirectToPortal(); else server.send(204); });
    server.onNotFound([this] { handleNotFound(); });
  }
};

}  // namespace NetPortal

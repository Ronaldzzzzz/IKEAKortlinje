// 韌體 DeviceApi.h 與模擬器 device_api.js 逐步比對 (期望資料由 gen_api_cases.js 產生)
#include "Arduino.h"
#include "Preferences.h"
#include "DeviceApi.h"
#include <cstdio>
#include <map>
#include <string>

struct ApiStep { const char *name, *kind, *method, *path, *body; int tok; uint32_t dt; int status; const char *json; };
#include "api_cases.inc"

using MiniJson::Value;

static uint32_t rng;
static uint8_t nextByte() { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return rng & 0xff; }

struct TestHost : DeviceApi::Host {
  uint32_t t = 1795000000;
  bool ap = false;
  std::string code;
  std::map<std::string, std::string> store;
  Value settings;
  DeviceApi::LogBuffer logBuf{16384};
  uint32_t now() override { return t; }
  void log(const std::string &text) override { logBuf.add(t, text); }
  void showPairCode(const std::string &c, int) override { code = c; }
  void hidePairCode() override {}
  std::string storageGet(const char *k) override { auto it = store.find(k); return it == store.end() ? "" : it->second; }
  void storageSet(const char *k, const std::string &v) override { store[k] = v; }
  Value getSettings() override { return settings; }
  void applySettings(const Value &rest) override { for (const auto &kv : rest.obj) settings.set(kv.first, kv.second); }
  Value system() override { Value o = Value::object(); o.set("version", Value::str("test")); return o; }
  Value logSince(uint32_t n) override { return logBuf.since(n); }
  void randomBytes(uint8_t *out, size_t n) override { for (size_t i = 0; i < n; i++) out[i] = nextByte(); }
  bool apMode() override { return ap; }
  std::map<std::string, std::string> files;
  std::string fileGet(const char *p) override { auto it = files.find(p); return it == files.end() ? "" : it->second; }
  bool fileSet(const char *p, const std::string &v) override { files[p] = v; return true; }
  void fileRemove(const char *p) override { files.erase(p); }
  Value mon;   // 空 = 沒有怪獸
  bool monster(Value &out) override { if (mon.isNull()) return false; out = mon; return true; }
  bool ringing = false;
  bool isRinging() override { return ringing; }
  int32_t utcOffset(uint32_t) override { return 8 * 3600; }   // TZ=CST-8 (gen_api_cases.js 相同)
};

static std::string replaceAll(std::string s, const std::string &from, const std::string &to) {
  for (size_t i = s.find(from); i != std::string::npos; i = s.find(from, i + to.size())) s.replace(i, from.size(), to);
  return s;
}

int main() {
  setenv("TZ", "CST-8", 1);
  tzset();
  int fails = 0, total = 0;
  const size_t N = sizeof(API_CASES) / sizeof(API_CASES[0]);
  size_t i = 0;
  while (i < N) {
    const std::string name = API_CASES[i].name;
    rng = 0x12345678;
    g_nvs.clear();
    TestHost host;
    MiniJson::parse(API_SETTINGS0, host.settings);
    AlarmSchedule::Scheduler alarms;
    alarms.begin();
    DeviceApi::Api api(host, alarms);
    api.begin();
    std::vector<std::string> toks;
    std::string key;
    for (; i < N && name == API_CASES[i].name; i++) {
      const ApiStep &s = API_CASES[i];
      const std::string kind = s.kind;
      if (kind == "ap") { host.ap = s.tok != 0; continue; }
      host.t += s.dt;
      if (kind == "key") { api.cancelPair("按鍵"); continue; }
      if (kind == "logs") { for (int k = 0; k < s.tok; k++) host.logBuf.add(host.t, "測試 \"引號\" \\ 行" + std::to_string(k)); continue; }
      const std::string body = replaceAll(replaceAll(s.body, "\"$code\"", "\"" + host.code + "\""), "\"$key\"", "\"" + key + "\"");
      const std::string token = s.tok == -1 ? "" : s.tok == -2 ? "deadbeefdeadbeefdeadbeefdeadbeef" : (s.tok < (int)toks.size() ? toks[s.tok] : "");
      DeviceApi::Response r = api.handle(s.method, s.path, body, token);
      if (std::string(s.path) == "/api/pair/confirm" && r.status == 200) toks.push_back(r.json.get("token")->s);
      if (std::string(s.path) == "/api/pair/start" && r.status == 200) key = r.json.get("cancelKey")->s;
      Value expect;
      MiniJson::parse(s.json, expect);
      total++;
      if (r.status != s.status || !MiniJson::equal(r.json, expect)) {
        fails++;
        printf("✗ %s #%zu %s %s %s\n    expect %d %s\n    got    %d %s\n", name.c_str(), i, s.method, s.path, s.body,
               s.status, s.json, r.status, MiniJson::dump(r.json).c_str());
      }
    }
    // 重開機：從檔案區 / NVS 重新載入，作品與跑馬燈清單要一模一樣 (含每件作品的畫格)
    if (!toks.empty() && !host.ap) {
      DeviceApi::Api again(host, alarms);
      again.begin();
      const std::vector<std::string> paths = {"/api/display", "/api/works/1", "/api/works/2", "/api/works/3", "/api/tickers/1", "/api/tickers/3"};
      for (const std::string &p : paths) {
        const DeviceApi::Response a = api.handle("GET", p, "", toks[0]), b = again.handle("GET", p, "", toks[0]);
        total++;
        if (a.status != b.status || !MiniJson::equal(a.json, b.json)) { fails++; printf("✗ %s reload GET %s differs\n", name.c_str(), p.c_str()); }
      }
    }
  }
  // /api/monster：沒有怪獸 503，有的話原樣回傳 (同 test_device_api.js monsterShape)
  {
    TestHost host;
    MiniJson::parse(API_SETTINGS0, host.settings);
    AlarmSchedule::Scheduler alarms;
    DeviceApi::Api api(host, alarms);
    api.begin();
    total++;
    if (api.handle("GET", "/api/monster", "", "").status != 503) { fails++; printf("✗ monster without pet should be 503\n"); }
    MiniJson::parse("{\"form\":5,\"speciesName\":\"角角獸\",\"stage\":4,\"sprite\":[\"#..#\",\"####\"],\"dex\":[{\"active\":true,\"sprite\":[\"#\"]}]}", host.mon);
    const DeviceApi::Response r = api.handle("GET", "/api/monster", "", "");
    total++;
    if (r.status != 200 || !MiniJson::equal(r.json, host.mon)) { fails++; printf("✗ monster passthrough\n"); }
  }
  // OTA 進度 (韌體依實際寫入回報)：upload → verify → reboot → (重開機) done；失敗 → error 並可重試；響鈴中拒絕
  {
    TestHost host;
    MiniJson::parse(API_SETTINGS0, host.settings);
    AlarmSchedule::Scheduler alarms;
    DeviceApi::Api api(host, alarms);
    api.begin();
    auto status = [&]() { return MiniJson::dump(api.handle("GET", "/api/update/status", "", "").json); };
    auto check = [&](bool cond, const char *what) { total++; if (!cond) { fails++; printf("✗ ota %s (status %s)\n", what, status().c_str()); } };
    // 不帶 token 會被擋，這裡直接用 hook 之前先配對一台
    host.store.clear();
    std::string tok;
    {
      api.handle("POST", "/api/pair/start", "", "");
      DeviceApi::Response r = api.handle("POST", "/api/pair/confirm", "{\"code\":\"" + host.code + "\",\"name\":\"t\"}", "");
      tok = r.json.get("token")->s;
    }
    auto st = [&]() { return MiniJson::dump(api.handle("GET", "/api/update/status", "", tok).json); };
    const char *body = "{\"name\":\"fw.bin\",\"size\":1000}";
    check(api.handle("POST", "/api/update", body, tok).status == 200, "start");
    check(api.otaActive(), "active");
    api.otaProgress(42);
    check(st() == "{\"phase\":\"upload\",\"pct\":42,\"error\":null}", "progress");
    check(api.handle("POST", "/api/update", body, tok).json.get("error")->s == "busy", "busy while uploading");
    api.otaVerify();
    check(st() == "{\"phase\":\"verify\",\"pct\":100,\"error\":null}", "verify");
    api.otaReboot();
    check(st() == "{\"phase\":\"reboot\",\"pct\":100,\"error\":null}", "reboot");
    DeviceApi::Api after(host, alarms);
    after.begin();
    after.otaBooted("fw.bin");
    check(MiniJson::dump(after.handle("GET", "/api/update/status", "", tok).json) == "{\"phase\":\"done\",\"pct\":100,\"error\":null}", "done after reboot");
    check(after.handle("POST", "/api/update", body, tok).status == 200, "can update again after done");
    after.otaFail("verify");
    check(MiniJson::dump(after.handle("GET", "/api/update/status", "", tok).json) == "{\"phase\":\"error\",\"pct\":0,\"error\":\"verify\"}", "error");
    check(after.handle("POST", "/api/update", body, tok).status == 200, "retry after error");
    after.otaFail("aborted");
    host.ringing = true;
    check(after.handle("POST", "/api/update", body, tok).json.get("error")->s == "ringing", "ringing");
    (void)status;
  }
  printf("device_api: %d/%d passed\n", total - fails, total);
  return fails ? 1 : 0;
}

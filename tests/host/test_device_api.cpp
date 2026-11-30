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
    for (; i < N && name == API_CASES[i].name; i++) {
      const ApiStep &s = API_CASES[i];
      const std::string kind = s.kind;
      if (kind == "ap") { host.ap = s.tok != 0; continue; }
      host.t += s.dt;
      if (kind == "key") { api.cancelPair("按鍵"); continue; }
      const std::string body = replaceAll(s.body, "\"$code\"", "\"" + host.code + "\"");
      const std::string token = s.tok == -1 ? "" : s.tok == -2 ? "deadbeefdeadbeefdeadbeefdeadbeef" : (s.tok < (int)toks.size() ? toks[s.tok] : "");
      DeviceApi::Response r = api.handle(s.method, s.path, body, token);
      if (std::string(s.path) == "/api/pair/confirm" && r.status == 200) toks.push_back(r.json.get("token")->s);
      Value expect;
      MiniJson::parse(s.json, expect);
      total++;
      if (r.status != s.status || !MiniJson::equal(r.json, expect)) {
        fails++;
        printf("✗ %s #%zu %s %s %s\n    expect %d %s\n    got    %d %s\n", name.c_str(), i, s.method, s.path, s.body,
               s.status, s.json, r.status, MiniJson::dump(r.json).c_str());
      }
    }
  }
  printf("device_api: %d/%d passed\n", total - fails, total);
  return fails ? 1 : 0;
}

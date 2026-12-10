#pragma once
/**
 * 小型 JSON (解析 / 輸出 / 深度比較)：Web API 與電腦端測試共用。
 * 物件保留鍵的順序 (與 JS JSON.stringify 相同)；數字以 double 存，整數輸出不帶小數點。
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <string>
#include <utility>
#include <vector>

namespace MiniJson {

// T_RAW：已經組好的 JSON 文字 (s)，輸出時原樣放入；用在大量資料 (例如記錄)，省下逐項建物件的記憶體
enum Type : uint8_t { T_NULL, T_BOOL, T_NUM, T_STR, T_ARR, T_OBJ, T_RAW };

struct Value {
  Type type = T_NULL;
  bool b = false;
  double n = 0;
  std::string s;
  std::vector<Value> arr;
  std::vector<std::pair<std::string, Value>> obj;

  Value() {}
  static Value null() { return Value(); }
  static Value boolean(bool v) { Value x; x.type = T_BOOL; x.b = v; return x; }
  static Value num(double v) { Value x; x.type = T_NUM; x.n = v; return x; }
  static Value str(const std::string &v) { Value x; x.type = T_STR; x.s = v; return x; }
  static Value array() { Value x; x.type = T_ARR; return x; }
  static Value object() { Value x; x.type = T_OBJ; return x; }
  static Value raw(std::string json) { Value x; x.type = T_RAW; x.s = std::move(json); return x; }

  bool isNull() const { return type == T_NULL; }
  bool isBool() const { return type == T_BOOL; }
  bool isNum() const { return type == T_NUM; }
  bool isStr() const { return type == T_STR; }
  bool isArr() const { return type == T_ARR; }
  bool isObj() const { return type == T_OBJ; }
  // JS Number.isInteger 且在範圍內
  bool isInt(double lo, double hi) const { return type == T_NUM && n == floor(n) && n >= lo && n <= hi; }
  long long asInt() const { return (long long)n; }

  // 物件操作
  const Value *get(const char *k) const {
    if (type != T_OBJ) return nullptr;
    for (const auto &p : obj) if (p.first == k) return &p.second;
    return nullptr;
  }
  Value *get(const char *k) {
    if (type != T_OBJ) return nullptr;
    for (auto &p : obj) if (p.first == k) return &p.second;
    return nullptr;
  }
  bool has(const char *k) const { return get(k) != nullptr; }
  Value &set(const std::string &k, const Value &v) {
    if (type != T_OBJ) { *this = object(); }
    for (auto &p : obj) if (p.first == k) { p.second = v; return p.second; }
    obj.emplace_back(k, v);
    return obj.back().second;
  }
  void remove(const char *k) {
    for (size_t i = 0; i < obj.size(); i++) if (obj[i].first == k) { obj.erase(obj.begin() + i); return; }
  }
  Value &push(const Value &v) { if (type != T_ARR) *this = array(); arr.push_back(v); return arr.back(); }
};

// ---------- 輸出 ----------
inline void dumpString(std::string &o, const std::string &s) {
  o += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      case '\b': o += "\\b"; break;
      case '\f': o += "\\f"; break;
      default:
        if (c < 0x20) { char b[8]; snprintf(b, sizeof(b), "\\u%04x", c); o += b; }
        else o += (char)c;
    }
  }
  o += '"';
}

// JS String(number) 的常見情況：整數不帶小數點，其餘取最短可還原的表示
inline std::string numberToString(double n) {
  char b[32];
  if (n == floor(n) && fabs(n) < 1e15) { snprintf(b, sizeof(b), "%lld", (long long)n); return b; }
  for (int p = 1; p <= 17; p++) {
    snprintf(b, sizeof(b), "%.*g", p, n);
    if (strtod(b, nullptr) == n) break;
  }
  return b;
}

inline void dump(std::string &o, const Value &v) {
  switch (v.type) {
    case T_NULL: o += "null"; break;
    case T_BOOL: o += v.b ? "true" : "false"; break;
    case T_NUM: o += numberToString(v.n); break;
    case T_STR: dumpString(o, v.s); break;
    case T_RAW: o += v.s; break;
    case T_ARR:
      o += '[';
      for (size_t i = 0; i < v.arr.size(); i++) { if (i) o += ','; dump(o, v.arr[i]); }
      o += ']';
      break;
    case T_OBJ:
      o += '{';
      for (size_t i = 0; i < v.obj.size(); i++) {
        if (i) o += ',';
        dumpString(o, v.obj[i].first);
        o += ':';
        dump(o, v.obj[i].second);
      }
      o += '}';
      break;
  }
}
inline std::string dump(const Value &v) { std::string o; dump(o, v); return o; }

// ---------- 解析 ----------
struct Parser {
  const char *p, *end;
  int depth = 0;
  void ws() { while (p < end && (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r')) p++; }
  static void utf8(std::string &o, uint32_t cp) {
    if (cp < 0x80) o += (char)cp;
    else if (cp < 0x800) { o += (char)(0xC0 | cp >> 6); o += (char)(0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) { o += (char)(0xE0 | cp >> 12); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
    else { o += (char)(0xF0 | cp >> 18); o += (char)(0x80 | ((cp >> 12) & 0x3F)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
  }
  bool hex4(uint32_t &v) {
    if (end - p < 4) return false;
    v = 0;
    for (int i = 0; i < 4; i++) {
      const char c = *p++;
      v <<= 4;
      if (c >= '0' && c <= '9') v |= c - '0';
      else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10;
      else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10;
      else return false;
    }
    return true;
  }
  bool str(std::string &o) {
    if (p >= end || *p != '"') return false;
    p++;
    while (p < end) {
      const char c = *p++;
      if (c == '"') return true;
      if ((unsigned char)c < 0x20) return false;
      if (c != '\\') { o += c; continue; }
      if (p >= end) return false;
      const char e = *p++;
      switch (e) {
        case '"': o += '"'; break;
        case '\\': o += '\\'; break;
        case '/': o += '/'; break;
        case 'b': o += '\b'; break;
        case 'f': o += '\f'; break;
        case 'n': o += '\n'; break;
        case 'r': o += '\r'; break;
        case 't': o += '\t'; break;
        case 'u': {
          uint32_t cp;
          if (!hex4(cp)) return false;
          if (cp >= 0xD800 && cp <= 0xDBFF && end - p >= 6 && p[0] == '\\' && p[1] == 'u') {
            const char *save = p;
            p += 2;
            uint32_t lo;
            if (hex4(lo) && lo >= 0xDC00 && lo <= 0xDFFF) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
            else p = save;
          }
          utf8(o, cp);
          break;
        }
        default: return false;
      }
    }
    return false;
  }
  bool lit(const char *w) {
    const size_t n = strlen(w);
    if ((size_t)(end - p) < n || memcmp(p, w, n) != 0) return false;
    p += n;
    return true;
  }
  bool value(Value &v) {
    if (++depth > 32) return false;
    ws();
    if (p >= end) return false;
    bool ok = true;
    const char c = *p;
    if (c == '{') {
      v = Value::object();
      p++; ws();
      if (p < end && *p == '}') { p++; }
      else for (;;) {
        std::string k;
        ws();
        if (!str(k)) { ok = false; break; }
        ws();
        if (p >= end || *p != ':') { ok = false; break; }
        p++;
        Value item;
        if (!value(item)) { ok = false; break; }
        v.set(k, item);                                 // 重複的鍵以後者為準 (同 JSON.parse)
        ws();
        if (p < end && *p == ',') { p++; continue; }
        if (p < end && *p == '}') { p++; break; }
        ok = false; break;
      }
    } else if (c == '[') {
      v = Value::array();
      p++; ws();
      if (p < end && *p == ']') { p++; }
      else for (;;) {
        Value item;
        if (!value(item)) { ok = false; break; }
        v.arr.push_back(item);
        ws();
        if (p < end && *p == ',') { p++; continue; }
        if (p < end && *p == ']') { p++; break; }
        ok = false; break;
      }
    } else if (c == '"') {
      v = Value::str("");
      ok = str(v.s);
    } else if (c == 't') { ok = lit("true"); v = Value::boolean(true); }
    else if (c == 'f') { ok = lit("false"); v = Value::boolean(false); }
    else if (c == 'n') { ok = lit("null"); v = Value(); }
    else if (c == '-' || (c >= '0' && c <= '9')) {
      const char *s = p;
      if (*p == '-') p++;
      if (p >= end || !(*p >= '0' && *p <= '9')) return false;
      if (*p == '0') p++; else while (p < end && *p >= '0' && *p <= '9') p++;
      if (p < end && *p == '.') { p++; if (p >= end || !(*p >= '0' && *p <= '9')) return false; while (p < end && *p >= '0' && *p <= '9') p++; }
      if (p < end && (*p == 'e' || *p == 'E')) {
        p++;
        if (p < end && (*p == '+' || *p == '-')) p++;
        if (p >= end || !(*p >= '0' && *p <= '9')) return false;
        while (p < end && *p >= '0' && *p <= '9') p++;
      }
      v = Value::num(strtod(std::string(s, p - s).c_str(), nullptr));
    } else ok = false;
    depth--;
    return ok;
  }
};

// 整份字串必須是一個完整的 JSON 值
inline bool parse(const char *text, size_t len, Value &out) {
  Parser ps{text, text + len};
  if (!ps.value(out)) return false;
  ps.ws();
  return ps.p == ps.end;
}
inline bool parse(const std::string &t, Value &out) { return parse(t.data(), t.size(), out); }

// 深度比較 (物件不看鍵的順序)
inline bool equal(const Value &a, const Value &b) {
  if (a.type == T_RAW || b.type == T_RAW) {         // 已組好的 JSON：解析後再比 (只有測試會用到)
    Value pa, pb;
    if (a.type == T_RAW) { if (!parse(a.s, pa)) return false; } else pa = a;
    if (b.type == T_RAW) { if (!parse(b.s, pb)) return false; } else pb = b;
    return equal(pa, pb);
  }
  if (a.type != b.type) return false;
  switch (a.type) {
    case T_NULL: return true;
    case T_BOOL: return a.b == b.b;
    case T_NUM: return a.n == b.n;
    case T_STR: return a.s == b.s;
    case T_ARR:
      if (a.arr.size() != b.arr.size()) return false;
      for (size_t i = 0; i < a.arr.size(); i++) if (!equal(a.arr[i], b.arr[i])) return false;
      return true;
    case T_OBJ:
      if (a.obj.size() != b.obj.size()) return false;
      for (const auto &p : a.obj) { const Value *o = b.get(p.first.c_str()); if (!o || !equal(p.second, *o)) return false; }
      return true;
    case T_RAW: return false;
  }
  return false;
}

// ---------- 字串長度 (與 JS 規則一致) ----------
inline size_t utf8Bytes(const std::string &s) { return s.size(); }
// JS 的 .length (UTF-16 單位數)
inline size_t utf16Len(const std::string &s) {
  size_t n = 0;
  for (size_t i = 0; i < s.size(); i++) {
    const unsigned char c = s[i];
    if ((c & 0xC0) == 0x80) continue;
    n += (c >= 0xF0) ? 2 : 1;
  }
  return n;
}
// JS 的 .slice(0, n) (以 UTF-16 單位截斷；不拆開 4 位元組字元)
inline std::string utf16Slice(const std::string &s, size_t n) {
  size_t units = 0, i = 0;
  while (i < s.size()) {
    const unsigned char c = s[i];
    const size_t len = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
    const size_t u = len == 4 ? 2 : 1;
    if (units + u > n) break;
    units += u;
    i += len;
  }
  return s.substr(0, i);
}
// JS 的 String(v)
inline std::string jsString(const Value &v) {
  switch (v.type) {
    case T_NULL: return "null";
    case T_BOOL: return v.b ? "true" : "false";
    case T_NUM: return numberToString(v.n);
    case T_STR: return v.s;
    case T_ARR: {
      std::string o;
      for (size_t i = 0; i < v.arr.size(); i++) { if (i) o += ','; if (!v.arr[i].isNull()) o += jsString(v.arr[i]); }
      return o;
    }
    case T_OBJ: return "[object Object]";
  }
  return "";
}
// JS 的真假值
inline bool truthy(const Value &v) {
  switch (v.type) {
    case T_NULL: return false;
    case T_BOOL: return v.b;
    case T_NUM: return v.n != 0 && !std::isnan(v.n);
    case T_STR: return !v.s.empty();
    default: return true;
  }
}

}  // namespace MiniJson

#pragma once
#include <map>
#include <string>
#include <vector>
inline std::map<std::string, std::vector<uint8_t>> g_nvs;
inline int g_nvsWrites = 0;
struct Preferences {
  bool begin(const char*, bool){return true;}
  uint8_t getUChar(const char*k, uint8_t d){auto it=g_nvs.find(k);return it==g_nvs.end()?d:it->second[0];}
  void putUChar(const char*k, uint8_t v){g_nvs[k]={v};g_nvsWrites++;}
  size_t getBytes(const char*k, void*buf, size_t n){auto it=g_nvs.find(k);if(it==g_nvs.end()||it->second.size()<n)return 0;memcpy(buf,it->second.data(),n);return n;}
  size_t putBytes(const char*k, const void*buf, size_t n){g_nvs[k]=std::vector<uint8_t>((const uint8_t*)buf,(const uint8_t*)buf+n);g_nvsWrites++;return n;}
};

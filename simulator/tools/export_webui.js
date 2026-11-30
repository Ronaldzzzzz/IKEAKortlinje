// 設定網頁 → 韌體：把 simulator/webui/index.html gzip 後輸出成 firmware/ikea_clock/WebUiGz.h (PROGMEM 位元組陣列)
// node simulator/tools/export_webui.js          輸出
// node simulator/tools/export_webui.js --check  只檢查韌體裡的版本是否與網頁一致 (不一致 exit 1)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const src = path.join(__dirname, '..', 'webui', 'index.html');
const dest = path.join(__dirname, '..', '..', 'firmware', 'ikea_clock', 'WebUiGz.h');
const raw = fs.readFileSync(src);
// mtime 固定為 0，同一份網頁每次輸出相同位元組
const gz = zlib.gzipSync(raw, { level: 9 });
gz.writeUInt32LE(0, 4);

const lines = [];
for (let i = 0; i < gz.length; i += 24) lines.push('  ' + Array.from(gz.subarray(i, i + 24), (b) => '0x' + b.toString(16).padStart(2, '0')).join(',') + ',');
const out = `#pragma once
// 由 simulator/tools/export_webui.js 自動產生，請勿手動修改。來源：simulator/webui/index.html
#include <stdint.h>
#include <stddef.h>
#ifndef PROGMEM
#define PROGMEM
#endif
static const size_t WEBUI_GZ_LEN = ${gz.length};
static const uint8_t WEBUI_GZ[] PROGMEM = {
${lines.join('\n')}
};
`;
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
  const same = cur === out;
  console.log(same ? 'WebUiGz.h 與網頁一致' : '✗ WebUiGz.h 過期：請執行 node simulator/tools/export_webui.js');
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(dest, out);
console.log(`✅ 已輸出 firmware/ikea_clock/WebUiGz.h：${(gz.length / 1024).toFixed(1)} KB (gzip)`);

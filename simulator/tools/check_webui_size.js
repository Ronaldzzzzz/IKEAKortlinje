// 網頁設定介面大小檢查：gzip 後須 ≤ 60 KB (之後嵌入 ESP32 韌體)
// node simulator/tools/check_webui_size.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LIMIT_KB = 60;
const file = path.join(__dirname, '..', 'webui', 'index.html');
const raw = fs.readFileSync(file);
const gz = zlib.gzipSync(raw, { level: 9 });
const kb = gz.length / 1024;
const ok = kb <= LIMIT_KB;
console.log(`webui gzip: ${kb.toFixed(1)} KB (raw ${(raw.length / 1024).toFixed(1)} KB, limit ${LIMIT_KB} KB) ${ok ? 'OK' : 'TOO LARGE'}`);
process.exit(ok ? 0 : 1);

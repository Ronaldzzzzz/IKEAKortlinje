#!/usr/bin/env node
// 把 VIPnytt/Kortlinje 韌體的點陣字型 (firmware/include/fonts/*.h + firmware/src/fonts/*.cpp)
// 轉成瀏覽器可用的 simulator/vipnytt/fonts.js，給 VIPnytt 模式對照頁使用。
//
// 用法：node simulator/tools/import_vipnytt_fonts.js <VIPnytt repo 的 firmware 目錄>
//
// 字型資料來源：https://github.com/VIPnytt/Kortlinje  MIT License, Copyright (c) 2026 Jan-Petter Gundersen
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: import_vipnytt_fonts.js <VIPnytt firmware dir>');
  process.exit(1);
}

const FONTS = ['Kortlinje', 'Small', 'Mini', 'Micro', 'Medium', 'MediumBold', 'MediumWide', 'Large'];

function stripComments(s) {
  return s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

// 從 start（指向 '{'）找出對應的 '}'
function matchBrace(s, start) {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces');
}

function parseArrays(header) {
  const src = stripComments(header);
  const arrays = {};
  const re = /static\s+constexpr\s+(std::array<[^;{]*?>)\s+(\w+)\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const [, type, name] = m;
    const open = re.lastIndex - 1;
    const close = matchBrace(src, open);
    let body = src.slice(open, close + 1)
      .replace(/(0b[01]+|0x[0-9a-fA-F]+|\d+)U\b/g, '$1')
      .replace(/\{/g, '[').replace(/\}/g, ']');
    let value = Function(`return ${body};`)();
    if (/^std::array<\s*std::array/.test(type)) value = value[0];   // {{ ... }} 外層多一層
    arrays[name] = value;
    re.lastIndex = close + 1;
  }
  return arrays;
}

function charLiteralToCode(lit) {
  let inner = lit.replace(/^U?'/, '').replace(/'$/, '');
  if (inner.startsWith('\\')) inner = { "\\'": "'", '\\\\': '\\', '\\"': '"' }[inner] ?? inner;
  return String(inner.codePointAt(0));
}

function translateGetChar(cpp, arrayNames) {
  // 先把字元常值換成數字，'{' '}' 這類字元才不會干擾大括號配對
  const src = stripComments(cpp).replace(/U?'(\\.|[^'\\]+)'/gu, (lit) => charLiteralToCode(lit));
  const head = src.search(/FontModule::Symbol\s+\w+::getChar\s*\(\s*char32_t\s+character\s*\)\s*const\s*\{/);
  if (head < 0) throw new Error('getChar not found');
  const open = src.indexOf('{', head);
  let body = src.slice(open + 1, matchBrace(src, open));
  body = body
    .replace(/(0b[01]+|0x[0-9a-fA-F]+|\d+)U\b/g, '$1')
    .replace(/return\s*\{\s*\}\s*;/g, 'return null;')
    .replace(/\btoSymbol\s*\(/g, 'S(')
    .replace(/\bwhitespace\s*\(/g, 'W(');
  for (const name of arrayNames) body = body.replace(new RegExp(`\\b${name}\\b`, 'g'), `A.${name}`);
  if (/static_cast|std::|::/.test(body)) throw new Error('untranslated C++ left in getChar');
  return `function (character) {${body}}`;
}

let out = `// 由 simulator/tools/import_vipnytt_fonts.js 產生，請勿手動修改。
// 字型資料來源：VIPnytt/Kortlinje (https://github.com/VIPnytt/Kortlinje)
// MIT License, Copyright (c) 2026 Jan-Petter Gundersen
'use strict';
const VIPNYTT_FONTS = (() => {
  // 與上游 FontModule 相同：toSymbol(bitmap) / toSymbol(bitmap, offsetY) / toSymbol(bitmap, offsetX, offsetY)
  const S = (bitmap, a, b) => (b === undefined ? { bitmap, offsetX: 0, offsetY: a || 0 } : { bitmap, offsetX: a, offsetY: b });
  const W = (offsetX) => ({ bitmap: [], offsetX, offsetY: 0 });
  const fonts = {};
`;
for (const font of FONTS) {
  const header = fs.readFileSync(path.join(root, 'include/fonts', `${font}Font.h`), 'utf8');
  const cpp = fs.readFileSync(path.join(root, 'src/fonts', `${font}Font.cpp`), 'utf8');
  const arrays = parseArrays(header);
  const nameMatch = /std::string_view\s+name\s*\{\s*"([^"]+)"/.exec(header);
  const displayName = nameMatch ? nameMatch[1] : font;
  const fn = translateGetChar(cpp, Object.keys(arrays));
  out += `  fonts[${JSON.stringify(displayName)}] = (() => {\n    const A = ${JSON.stringify(arrays)};\n    return { name: ${JSON.stringify(displayName)}, arrays: A, getChar: ${fn} };\n  })();\n`;
  console.log(`${displayName}: ${Object.keys(arrays).length} arrays`);
}
out += `  return fonts;\n})();\nif (typeof module !== 'undefined') module.exports = VIPNYTT_FONTS;\n`;

const dest = path.join(__dirname, '..', 'vipnytt', 'fonts.js');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);
console.log(`wrote ${path.relative(process.cwd(), dest)} (${out.length} bytes)`);

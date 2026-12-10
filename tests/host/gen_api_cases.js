// 以 simulator/device_api.js (唯一原始碼) 跑一批 HTTP 請求，錄下每一步的回應，
// 給 test_device_api.cpp 逐步比對韌體 DeviceApi.h。輸出 build/api_cases.inc
//
// 亂數 (驗證碼、token) 改用固定的 xorshift32，C++ 端用同一組，結果才能逐字比對。
// 步驟：
//   ['req', method, path, body, tok, dt]  body 為物件或 null；字串 "$code" 會換成目前螢幕上的驗證碼
//                                         tok：null = 不帶、數字 = 第幾個配對成功拿到的 token、'bogus' = 假 token
//   ['key', dt]                           時鐘實體鍵取消驗證碼
//   ['ap', on]                            切換熱點模式
const fs = require('fs');
const path = require('path');

let rng = 0x12345678;
const nextByte = () => { rng ^= rng << 13; rng >>>= 0; rng ^= rng >>> 17; rng ^= rng << 5; rng >>>= 0; return rng & 0xff; };
Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues(a) { for (let i = 0; i < a.length; i++) a[i] = nextByte(); return a; } }, configurable: true, writable: true });

const ROOT = path.join(__dirname, '..', '..', 'simulator');
const AC = require(path.join(ROOT, 'alarm_core.js'));
const DeviceApi = require(path.join(ROOT, 'device_api.js'));

const T0 = 1795000000;   // 2026-11-18
const IL = require(path.join(ROOT, 'interlude.js'));
const CF = require(path.join(ROOT, 'clock_face.js'));
const SETTINGS0 = { tz: 'CST-8', brightness: 6, nightDim: { enabled: true, from: '23:00', to: '07:00', level: 1 }, clockStyle: 'hybrid', wifi: { ssid: 'MyHome', rssi: -58 },
  info: Object.assign({}, CF.INFO_DEFAULT), interlude: Object.assign({}, IL.SCHED_DEFAULT, { ids: IL.IDS.slice() }), main: { mode: 'clock' }, petAlert: { enabled: true }, digitFont: 'default' };
const IL0 = () => Object.assign({}, IL.SCHED_DEFAULT, { ids: ['rain', 'snow'] });

function run(steps) {
  rng = 0x12345678;
  let now = T0, ap = false, code = '', key = '';
  const st = AC.createState();
  const settings = JSON.parse(JSON.stringify(SETTINGS0));
  const store = new Map();
  const LOG = DeviceApi.createLog(16384);
  const toks = [];
  const api = DeviceApi.create({
    wifi: { net: () => ({ mode: ap ? 'ap' : 'sta', reason: 'new', apName: 'IKEA-Clock-TEST', ssid: '', ip: '' }), scan: () => [], connect() {}, status: () => ({ phase: 'idle' }) },
    now: () => now,
    state: () => st,
    save() {},
    showPairCode(c) { code = c; },
    hidePairCode() {},
    log: (text) => LOG.add(now, text),
    storage: { get: (k) => (store.has(k) ? store.get(k) : null), set: (k, v) => store.set(k, v) },
    getSettings: () => settings,
    applySettings: (b) => { for (const k of Object.keys(b)) settings[k] = b[k]; },
    system: () => ({ version: 'test' }),
    logSince: (n) => LOG.since(n),
    runTest: () => true,
    isRinging: () => false,
    utcOffset: () => 8 * 3600,   // C++ 端 TZ=CST-8
  });
  const out = [];
  for (const s of steps) {
    const [kind] = s;
    if (kind === 'ap') { ap = s[1]; out.push({ kind, method: '', path: '', body: '', tok: s[1] ? 1 : 0, dt: 0, status: 0, json: '' }); continue; }
    if (kind === 'key') { now += s[1]; api.cancelPair('按鍵'); out.push({ kind, method: '', path: '', body: '', tok: 0, dt: s[1], status: 0, json: '' }); continue; }
    // logs：直接寫 N 行記錄 (含中文、引號、反斜線)，測記錄區上限與 /api/log 分批
    if (kind === 'logs') { for (let i = 0; i < s[1]; i++) LOG.add(now, `測試 "引號" \\ 行${i}`); out.push({ kind, method: '', path: '', body: '', tok: s[1], dt: 0, status: 0, json: '' }); continue; }
    const [, method, p, body, tok, dt = 0] = s;
    now += dt;
    const bodyText = body == null ? '' : JSON.stringify(body);
    const sent = bodyText ? JSON.parse(bodyText.split('"$code"').join(JSON.stringify(code)).split('"$key"').join(JSON.stringify(key))) : null;
    const tokIdx = tok == null ? -1 : tok === 'bogus' ? -2 : tok;
    const token = tokIdx === -1 ? null : tokIdx === -2 ? 'deadbeefdeadbeefdeadbeefdeadbeef' : toks[tokIdx];
    const r = api.handle(method, p, sent, token);
    if (p === '/api/pair/confirm' && r.status === 200) toks.push(r.json.token);
    if (p === '/api/pair/start' && r.status === 200) key = r.json.cancelKey;
    out.push({ kind, method, path: p, body: bodyText, tok: tokIdx, dt, status: r.status, json: JSON.stringify(r.json) });
  }
  return out;
}

const alarm = (o) => Object.assign({ hour: 7, minute: 10, days: 31, style: 0 }, o);
const pairSteps = (name, dt = 0) => [['req', 'POST', '/api/pair/start', null, null, dt], ['req', 'POST', '/api/pair/confirm', { code: '$code', name }, null, 1]];

// 作品 / 跑馬燈用的資料
const frameB64 = (k) => { const b = Buffer.alloc(48); for (let i = 0; i < 48; i++) b[i] = (i * 37 + k * 11) & 255; return b.toString('base64'); };
const work = (n, name = 'w', k = 0) => ({ name, frames: Array.from({ length: n }, (_, i) => frameB64(k + i)), delays: Array.from({ length: n }, (_, i) => 20 + i * 7) });
const strip = (w, h) => { const b = Buffer.alloc(Math.ceil(w * h / 8)); for (let i = 0; i < b.length; i++) b[i] = (i * 53 + 7) & 255; return b.toString('base64'); };
const ticker = (o) => Object.assign({ text: '早安 記得帶傘', px: 10, mode: 'page', speed: 'mid', w: 20, h: 9, b64: strip(20, 9), breaks: [0, 10], at: '07:30' }, o);

const cases = {
  alarms: [
    ['req', 'GET', '/api/state', null, null],
    ['req', 'POST', '/api/alarms', alarm({ label: '上班' }), null],
    ['req', 'POST', '/api/alarms', alarm({ hour: 9, minute: 30, days: 96, style: 2, theme: 4, snooze: 5, enabled: false }), null, 10],
    ['req', 'POST', '/api/alarms', alarm({ hour: 24 }), null],
    ['req', 'POST', '/api/alarms', alarm({ minute: 60 }), null],
    ['req', 'POST', '/api/alarms', alarm({ days: 128 }), null],
    ['req', 'POST', '/api/alarms', alarm({ style: 3 }), null],
    ['req', 'POST', '/api/alarms', alarm({ style: 2, theme: 13 }), null],
    ['req', 'POST', '/api/alarms', alarm({ snooze: 0 }), null],
    ['req', 'POST', '/api/alarms', alarm({ snooze: 31 }), null],
    ['req', 'POST', '/api/alarms', alarm({ hour: 7.5 }), null],
    ['req', 'POST', '/api/alarms', alarm({ hour: '7' }), null],
    ['req', 'POST', '/api/alarms', alarm({ label: '一二三四五六' }), null],     // 18 bytes
    ['req', 'POST', '/api/alarms', alarm({ label: 'abcdefghijklmnop' }), null],
    ['req', 'POST', '/api/alarms', alarm({ label: 'abcdefghijklmno' }), null],
    ['req', 'POST', '/api/alarms', { minute: 5, days: 0, style: 1 }, null],
    ...[{ enabled: 'yes' }, { enabled: 1 }, { enabled: null }, { theme: 'x' }, { theme: 13 }, { theme: -1 }, { label: 5 }]
      .map((f) => ['req', 'POST', '/api/alarms', alarm(f), null]),
    ['req', 'POST', '/api/alarms', null, null],
    ['req', 'GET', '/api/state', null, null, 5],
    ['req', 'PUT', '/api/alarms/1', { hour: 6, label: '早起' }, null, 60],
    ['req', 'PUT', '/api/alarms/1', { style: 2 }, null],
    ['req', 'PUT', '/api/alarms/1', { style: 2, theme: 12 }, null],
    ['req', 'PUT', '/api/alarms/1', { enabled: 'false' }, null],
    ['req', 'PUT', '/api/alarms/1', { theme: '2' }, null],
    ['req', 'PUT', '/api/alarms/1', { enabled: false }, null],
    ['req', 'PUT', '/api/alarms/99', { hour: 6 }, null],
    ['req', 'PUT', '/api/alarms/300', { hour: 6 }, null],
    ['req', 'PUT', '/api/alarms/abc', { hour: 6 }, null],
    ['req', 'DELETE', '/api/alarms/2', null, null],
    ['req', 'DELETE', '/api/alarms/2', null, null],
    ['req', 'POST', '/api/missed/1', { action: 'keep' }, null],
    ['req', 'POST', '/api/missed/1', { action: 'disable' }, null],
    ['req', 'POST', '/api/missed/1', { action: 'nope' }, null],
    ['req', 'POST', '/api/missed/1', null, null],
    ['req', 'GET', '/api/state', null, null],
    ['req', 'GET', '/api/monster', null, null],
    ['req', 'GET', '/api/nothing', null, null],
    ['req', 'PUT', '/api/state', null, null],
  ],
  full: [
    ...Array.from({ length: 64 }, (_, i) => ['req', 'POST', '/api/alarms', alarm({ minute: i % 60 }), null]),
    ['req', 'POST', '/api/alarms', alarm({}), null],
    ['req', 'POST', '/api/alarms', alarm({ hour: 99 }), null],
  ],
  pairing: [
    ['req', 'GET', '/api/settings', null, null],
    ['req', 'GET', '/api/system', null, 'bogus'],
    ['req', 'GET', '/api/devices/', null, null],
    ['req', 'POST', '/api/pair/confirm', { code: '$code' }, null],
    ['req', 'POST', '/api/pair/start', null, null],
    ['req', 'POST', '/api/pair/start', null, null, 1],
    ['req', 'POST', '/api/pair/confirm', { code: 'wrong' }, null],
    ['req', 'POST', '/api/pair/confirm', null, null],
    ['req', 'POST', '/api/pair/confirm', { code: '$code', name: 'iPhone 手機' }, null, 1],
    ['req', 'POST', '/api/pair/confirm', { code: '$code' }, null],
    ['req', 'GET', '/api/settings', null, 0],
    ['req', 'POST', '/api/settings', { brightness: 9 }, 0],
    ['req', 'POST', '/api/settings', { tz: '' }, 0],
    ['req', 'POST', '/api/settings', { nightDim: { enabled: 'yes', from: '23:00', to: '07:00', level: 1 } }, 0],
    ['req', 'POST', '/api/settings', { nightDim: { enabled: true, from: '24:00', to: '07:00', level: 1 } }, 0],
    ['req', 'POST', '/api/settings', { nightDim: { enabled: true, from: '23:00', to: '07:60', level: 1 } }, 0],
    ['req', 'POST', '/api/settings', { nightDim: null }, 0],
    ['req', 'POST', '/api/settings', { clockStyle: 'fancy' }, 0],
    ['req', 'POST', '/api/settings', { ringMin: 11 }, 0],
    ['req', 'POST', '/api/settings', { maxAuto: 6 }, 0],
    ['req', 'POST', '/api/settings', { defaultSnooze: 0 }, 0],
    ['req', 'POST', '/api/settings', { wifi: { ssid: '', pass: 'x' } }, 0],
    ['req', 'POST', '/api/settings', { wifi: { ssid: 'a'.repeat(33), pass: '' } }, 0],
    ['req', 'POST', '/api/settings', { brightness: 3, ringMin: 5, maxAuto: 0, defaultSnooze: 12, clockStyle: 'big', nightDim: { enabled: false, from: '22:30', to: '06:15', level: 2 } }, 0, 30],
    ['req', 'GET', '/api/settings', null, 0],
    ['req', 'POST', '/api/alarms', alarm({}), null],
    ['req', 'GET', '/api/state', null, null],
    ['req', 'GET', '/api/system', null, 0],
    ...pairSteps('', 10),
    ['req', 'GET', '/api/devices', null, 1],
    ['req', 'GET', '/api/devices', null, 0, 86400],
    ['req', 'DELETE', '/api/devices/1', null, 1],
    ['req', 'GET', '/api/devices', null, 0],
    ['req', 'DELETE', '/api/devices/9', null, 1],
    ['req', 'GET', '/api/log', null, 1],
    ['req', 'GET', '/api/log?since=5', null, 1],
    ['req', 'GET', '/api/log?x=1&since=3', null, 1],
  ],
  log_paging: [
    ...pairSteps('PC'),
    ['logs', 450],
    ['req', 'GET', '/api/log', null, 0],
    ['req', 'GET', '/api/log?since=300', null, 0],
    ['req', 'GET', '/api/log?since=420', null, 0],
    ['req', 'GET', '/api/log?since=452', null, 0],
    ['req', 'GET', '/api/log?since=999', null, 0],
  ],
  cancel_expire: [
    ['req', 'POST', '/api/pair/start', null, null],
    ['key', 2],
    ['req', 'POST', '/api/pair/confirm', { code: '$code' }, null],
    ['req', 'POST', '/api/pair/start', null, null],
    ['req', 'POST', '/api/pair/cancel', null, null, 1],
    ['req', 'POST', '/api/pair/cancel', { key: 'deadbeefdeadbeef' }, null],
    ['req', 'POST', '/api/pair/cancel', { key: '$key' }, null],
    ['req', 'POST', '/api/pair/cancel', { key: '$key' }, null],
    ['req', 'POST', '/api/pair/start', null, null, 1],
    ['req', 'POST', '/api/pair/start', null, null, 1],
    ['req', 'POST', '/api/pair/confirm', { code: '$code' }, null, 31],
    ['req', 'POST', '/api/pair/start', null, null, 1],
    ['req', 'POST', '/api/pair/confirm', { code: '$code', name: 'x'.repeat(40) }, null, 30],
    ['req', 'GET', '/api/devices', null, 0],
  ],
  lockout: [
    ['req', 'POST', '/api/pair/start', null, null],
    ...Array.from({ length: 5 }, () => ['req', 'POST', '/api/pair/confirm', { code: 'wrong' }, null]),
    ['req', 'POST', '/api/pair/confirm', { code: '$code' }, null],
    ...[0, 1, 2].flatMap(() => [['req', 'POST', '/api/pair/start', null, null, 5], ...Array.from({ length: 5 }, () => ['req', 'POST', '/api/pair/confirm', { code: 'wrong' }, null])]),
    ['req', 'POST', '/api/pair/start', null, null, 5],
    ['req', 'POST', '/api/pair/start', null, null, 600],
    ['req', 'POST', '/api/pair/start', null, null, 5],
    ['req', 'GET', '/api/state', null, null],
  ],
  evict: [
    ...Array.from({ length: 9 }, (_, i) => pairSteps(`dev${i}`, 10)).flat(),
    ['req', 'GET', '/api/devices', null, 8],
    ['req', 'GET', '/api/settings', null, 0],
  ],
  display: [
    ...pairSteps('d'),
    ['req', 'GET', '/api/display', null, null],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'POST', '/api/display', { clockStyle: 'seg7', digitFont: 'thin' }, 0],
    ['req', 'POST', '/api/display', { clockStyle: 'x' }, 0],
    ['req', 'POST', '/api/display', { digitFont: 'fancy' }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: true, clockSec: 4, dateSec: 5, weekdaySec: 5, dateFormat: 'num' } }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: true, clockSec: 30, dateSec: 61, weekdaySec: 5, dateFormat: 'num' } }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: true, clockSec: 30, dateSec: 5, weekdaySec: 5, dateFormat: 'xx' } }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: true, clockSec: 30, dateSec: 5, weekdaySec: 5, dateFormat: 'zh', weekdayFormat: 'jp' } }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: 1, clockSec: 30, dateSec: 5, weekdaySec: 5, dateFormat: 'zh' } }, 0],
    ['req', 'POST', '/api/display', { info: { enabled: false, clockSec: 30, dateSec: 8, weekdaySec: 0, dateFormat: 'enzh', weekdayFormat: 'short' } }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { mode: 'sometimes' }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { minMin: 20, maxMin: 10 }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { fixedMin: 0 }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['rain', 'rain'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['work:1'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['alarm:nope'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['alarm:pong', 'rain', 'alarm:pacman'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['ticker:2'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['bogus'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: [3] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { hourly: 'yes' }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { mode: 'fixed', fixedMin: 30, ids: [] }) }, 0],
    ['req', 'POST', '/api/display', { petAlert: { enabled: false } }, 0],
    ['req', 'POST', '/api/display', { petAlert: {} }, 0],
    ['req', 'POST', '/api/display', { main: { mode: 'clock', x: 1 } }, 0],
    ['req', 'POST', '/api/display', { main: { mode: 'work', work: 1, timeShow: 'key', everyMin: 5, showSec: 5 } }, 0],
    ['req', 'POST', '/api/display', { main: { mode: 'clock' }, info: { enabled: true, clockSec: 50, dateSec: 5, weekdaySec: 5, dateFormat: 'num' }, extra: 1 }, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'GET', '/api/settings', null, 0],
    ['req', 'GET', '/api/log', null, 0],
  ],
  remote_test: [
    ...pairSteps('t'),
    ...['theme:0', 'theme:12', 'theme:13', 'theme:3:clip:2', 'theme:3:clip:123', 'theme:', 'simple', 'missed', 'Simple', 'pet:poop', 'pet:skip 30',
      'pet:skip 123456', 'pet:fly', 'interlude:rain', 'interlude:pong', 'interlude:Rain', 'interlude:bogus', 'interlude:work:1', 'interlude:ticker:3', 'interlude:', '', 'interlude:alarm:pong', 'interlude:alarm:nope', 'interlude:alarm:']
      .map((cmd) => ['req', 'POST', '/api/test', { cmd }, 0]),
    ['req', 'POST', '/api/test', { cmd: 5 }, 0],
    ['req', 'POST', '/api/test', null, 0],
    ['req', 'POST', '/api/test', { cmd: 'simple' }, null],
    ['req', 'GET', '/api/log?since=2', null, 0],
  ],
  works: [
    ...pairSteps('w'),
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'POST', '/api/works', work(2, ' 貓咪 '), null],
    ['req', 'POST', '/api/works', work(2, ' 貓咪 '), 0],
    ['req', 'POST', '/api/works', work(1, ''), 0],
    ['req', 'POST', '/api/works', work(1, '　'), 0],
    ['req', 'POST', '/api/works', work(1, 'x'.repeat(25)), 0],
    ['req', 'POST', '/api/works', work(1, '一二三四五六七八'), 0],
    ['req', 'POST', '/api/works', work(1, '一二三四五六七八九'), 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [], delays: [] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: ['abc'], delays: [100] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1).slice(0, 63) + '='], delays: [100] }, 0],
    ['req', 'POST', '/api/works', work(301), 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1), frameB64(2)], delays: [100] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1)], delays: [19] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1)], delays: [5001] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1)], delays: [100.5] }, 0],
    ['req', 'POST', '/api/works', { name: 'a', frames: [frameB64(1)], delays: ['100'] }, 0],
    ['req', 'POST', '/api/works', { name: 7, frames: [frameB64(1)], delays: [100] }, 0],
    ['req', 'POST', '/api/works', work(3, '靜態', 9), 0],
    ['req', 'GET', '/api/works/1', null, 0],
    ['req', 'GET', '/api/works/2', null, 0],
    ['req', 'GET', '/api/works/9', null, 0],
    ['req', 'GET', '/api/works/abc', null, 0],
    ['req', 'GET', '/api/works/1', null, null],
    ['req', 'PUT', '/api/works/1', { name: ' 小貓 ', interlude: true }, 0],
    ['req', 'PUT', '/api/works/1', { name: '' }, 0],
    ['req', 'PUT', '/api/works/1', { interlude: 'yes' }, 0],
    ['req', 'PUT', '/api/works/1', {}, 0],
    ['req', 'PUT', '/api/works/9', { name: 'x' }, 0],
    ['req', 'PUT', '/api/works/2', { interlude: true }, 0],
    ['req', 'PUT', '/api/works/2', { interlude: false }, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'POST', '/api/display', { main: { mode: 'work', work: 2, timeShow: 'interval', everyMin: 5, showSec: 10 } }, 0],
    ['req', 'POST', '/api/display', { main: { mode: 'work', work: 7, timeShow: 'interval', everyMin: 5, showSec: 10 } }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['rain', 'work:1', 'work:2'] }) }, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['work:3'] }) }, 0],
    ['req', 'POST', '/api/test', { cmd: 'interlude:work:1' }, 0],
    ['req', 'POST', '/api/test', { cmd: 'interlude:work:3' }, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'DELETE', '/api/works/2', null, 0],
    ['req', 'DELETE', '/api/works/2', null, 0],
    ['req', 'GET', '/api/works/2', null, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'POST', '/api/works', work(1, 'new'), 0],
    ['req', 'GET', '/api/log?since=2', null, 0],
  ],
  works_full: [
    ...pairSteps('f'),
    ...Array.from({ length: 32 }, (_, i) => ['req', 'POST', '/api/works', work(1, 'w' + i, i), 0]),
    ['req', 'POST', '/api/works', work(1, 'over'), 0],
    ['req', 'POST', '/api/works', work(1, ''), 0],
  ],
  works_space: [
    ...pairSteps('s'),
    ...Array.from({ length: 23 }, (_, i) => ['req', 'POST', '/api/works', work(300, 'big' + i, i), 0]),
    ['req', 'POST', '/api/works', work(101), 0],
    ['req', 'POST', '/api/works', work(100, 'fits'), 0],
    ['req', 'POST', '/api/works', work(1), 0],
    ['req', 'DELETE', '/api/works/1', null, 0],
    ['req', 'POST', '/api/works', work(300, 'again'), 0],
    ['req', 'GET', '/api/display', null, 0],
  ],
  tickers: [
    ...pairSteps('t'),
    ['req', 'POST', '/api/tickers', ticker({}), null],
    ['req', 'POST', '/api/tickers', ticker({ text: '  早安  ' }), 0],
    ...[{ at: '7:30' }, { at: '24:00' }, { at: '' }, { at: 730 }, { text: '' }, { text: ' \n' }, { text: '字'.repeat(101) }, { text: 5 }, { px: 9 }, { px: '10' }, { speed: 'x' },
      { mode: 'x' }, { w: 0 }, { w: 1201 }, { h: 0 }, { h: 17 }, { w: 2.5 }, { b64: strip(20, 9).slice(4) }, { b64: '!' + strip(20, 9).slice(1) }, { b64: 3 },
      { mode: 'scroll', h: 10, b64: strip(20, 10) }, { breaks: [] }, { breaks: [1] }, { breaks: [0, 0] }, { breaks: [0, 20] }, { breaks: [0, 5.5] }, { breaks: '0' },
      { breaks: Array.from({ length: 201 }, (_, i) => i), w: 400, b64: strip(400, 9) }]
      .map((o) => ['req', 'POST', '/api/tickers', ticker(o), 0]),
    ['req', 'POST', '/api/tickers', ticker({ mode: 'scroll', speed: 'fast', h: 8, w: 30, b64: strip(30, 8), breaks: [0], at: null }), 0],
    ['req', 'POST', '/api/tickers', Object.assign(ticker({ px: 12, h: 11, w: 9, b64: strip(9, 11), breaks: [0, 3, 6] }), { at: undefined }), 0],
    ['req', 'GET', '/api/tickers/1', null, 0],
    ['req', 'GET', '/api/tickers/3', null, 0],
    ['req', 'GET', '/api/tickers/9', null, 0],
    ['req', 'PUT', '/api/tickers/1', { at: null }, 0],
    ['req', 'PUT', '/api/tickers/1', { at: '25:00' }, 0],
    ['req', 'PUT', '/api/tickers/1', { interlude: true }, 0],
    ['req', 'PUT', '/api/tickers/1', { interlude: 1 }, 0],
    ['req', 'PUT', '/api/tickers/1', { text: 'x' }, 0],
    ['req', 'PUT', '/api/tickers/1', ticker({ text: '晚安', at: '22:00' }), 0],
    ['req', 'PUT', '/api/tickers/1', {}, 0],
    ['req', 'PUT', '/api/tickers/9', { at: null }, 0],
    ['req', 'GET', '/api/tickers/1', null, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'POST', '/api/display', { interlude: Object.assign(IL0(), { ids: ['ticker:2', 'snow'] }) }, 0],
    ['req', 'POST', '/api/test', { cmd: 'interlude:ticker:2' }, 0],
    ['req', 'POST', '/api/test', { cmd: 'interlude:ticker:7' }, 0],
    ['req', 'POST', '/api/tickers', ticker({}), 0],
    ['req', 'POST', '/api/tickers', ticker({}), 0],
    ['req', 'POST', '/api/tickers', ticker({}), 0],
    ['req', 'POST', '/api/tickers', ticker({ text: '' }), 0],
    ['req', 'DELETE', '/api/tickers/2', null, 0],
    ['req', 'DELETE', '/api/tickers/2', null, 0],
    ['req', 'GET', '/api/display', null, 0],
    ['req', 'GET', '/api/log?since=2', null, 0],
  ],
  weather: [
    ...pairSteps('wx'),
    ...[5, 'Taipei', {}, { name: '', lat: 25, lon: 121 }, { name: 'x'.repeat(61), lat: 25, lon: 121 }, { name: '台北', lat: 91, lon: 121 },
      { name: '台北', lat: 25, lon: -181 }, { name: '台北', lat: '25', lon: 121 }, { name: 5, lat: 25, lon: 121 }, { name: '台北', lat: 25 }]
      .map((w) => ['req', 'POST', '/api/settings', { weather: w }, 0]),
    ['req', 'POST', '/api/settings', { weather: { name: '臺北市, 臺灣', lat: 25.05306, lon: 121.52639 } }, 0],
    ['req', 'GET', '/api/settings', null, 0],
    ['req', 'POST', '/api/settings', { weather: null }, 0],
    ['req', 'GET', '/api/settings', null, 0],
  ],
  silent: [
    ...pairSteps('sl'),
    ...[1, 'true', null, {}].map((v) => ['req', 'POST', '/api/settings', { silent: v }, 0]),
    ['req', 'POST', '/api/settings', { silent: true }, 0],
    ['req', 'GET', '/api/settings', null, 0],
  ],
  // OTA：檢查與開始 (之後的進度韌體依實際寫入回報，另在 test_device_api.cpp 測)
  update: [
    ['req', 'GET', '/api/update/status', null, null],
    ['req', 'POST', '/api/update', { name: 'x.bin', size: 1000 }, null],
    ...pairSteps('u'),
    ['req', 'GET', '/api/update/status', null, 0],
    ...[{ name: 'x.bin', size: 1728 * 1024 + 1 }, { name: 'x.bin', size: 0 }, { name: 'x.bin', size: 1.5 }, { name: 'x.bin', size: '1000' }, { name: 'x.hex', size: 1000 },
      { name: 'X.BIN', size: 'a' }, { name: 5, size: 1000 }, { size: 1000 }, {}, null]
      .map((b) => ['req', 'POST', '/api/update', b, 0]),
    ['req', 'POST', '/api/update', { name: 'ikea_clock.ino.BIN', size: 1728 * 1024 }, 0],
    ['req', 'GET', '/api/update/status', null, 0],
    ['req', 'POST', '/api/update', { name: 'again.bin', size: 1000 }, 0],
    ['req', 'GET', '/api/log?since=2', null, 0],
  ],
  ap_mode: [
    ['ap', true],
    ['req', 'POST', '/api/update', { name: 'x.bin', size: 1000 }, null],
    ['req', 'GET', '/api/state', null, null],
    ['req', 'POST', '/api/alarms', alarm({}), null],
    ['req', 'GET', '/api/settings', null, null],
    ...pairSteps('ap'),
    ['req', 'GET', '/api/settings', null, 0],
    ['ap', false],
    ['req', 'GET', '/api/settings', null, 0],
  ],
};

const esc = (s) => JSON.stringify(s);
const lines = ['// 由 gen_api_cases.js 自動產生', `static const char *API_SETTINGS0 = ${esc(JSON.stringify(SETTINGS0))};`, 'static const ApiStep API_CASES[] = {'];
let n = 0;
for (const [name, steps] of Object.entries(cases)) {
  for (const r of run(steps)) {
    lines.push(`  {${esc(name)}, ${esc(r.kind)}, ${esc(r.method)}, ${esc(r.path)}, ${esc(r.body)}, ${r.tok}, ${r.dt}, ${r.status}, ${esc(r.json)}},`);
    n++;
  }
}
lines.push('};');
fs.mkdirSync(path.join(__dirname, 'build'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'build', 'api_cases.inc'), lines.join('\n') + '\n');
console.log(`gen_api_cases: ${Object.keys(cases).length} cases, ${n} steps`);

/* =====================================================================
 * 模擬的時鐘端 HTTP API (規格書「五、網頁設定介面與鬧鐘管理」)
 *
 * 網頁介面 simulator/webui/index.html 只依賴這份路由表；日後韌體的 Web 伺服器照抄同一組路徑與 JSON。
 * DeviceApi.create(host).handle(method, path, body, token) -> { status, json }；.cancelPair(reason) 給時鐘按鍵用
 * host 由模擬器 (或 Node 測試) 提供：now() / state() / save() / showPairCode(code, sec) / hidePairCode() /
 *   log(text) / storage {get,set} / getSettings() / applySettings(obj) / monster() / system() / logSince(seq) / runTest(cmd) / utcOffset(t)
 * ===================================================================== */
(function (root) {
  const NODE = typeof module !== 'undefined' && module.exports;
  const AC = NODE ? require('./alarm_core.js') : root.AlarmCore;
  const IL = NODE ? require('./interlude.js') : root.Interlude;   // 穿插動畫清單 (id / 名稱)
  const CF = NODE ? require('./clock_face.js') : root.ClockFace;   // 數字字型清單
  // 時鐘樣式代號 (與 clock_face.js 的 STYLE_IDS 相同；韌體網頁不載入 clock_face.js，因此另列一份並由測試比對)
  const CLOCK_STYLES = ['original', 'hybrid', 'big', 'seg7', 'date'];

  const THEMES = ['小精靈', '恐龍', '瑪利歐', '太空侵略者', '寶可夢', '街機接關', '藍屏', '俄羅斯方塊', '貪食蛇', '笨鳥先飛', '節奏音軌', '公路賽車', '乒乓球'];
  const PAIR_SECONDS = 30, PAIR_MAX_TRIES = 5, MAX_DEVICES = 8;
  const PAIR_COOLDOWN = 3;                                 // 兩次產生驗證碼至少間隔 (秒)：只擋連點；猜碼由每組 5 次 + 每小時 20 次上限擋
  const PAIR_FAIL_WINDOW = 3600, PAIR_FAIL_LIMIT = 20, PAIR_LOCKOUT = 600;   // 1 小時內錯 20 次 → 鎖 10 分鐘
  const LAST_USED_SAVE_EVERY = 86400;                      // lastUsed 只放 RAM，一天最多存一次 (避免 NVS 磨損)
  const DEVICES_KEY = 'kortlinje_devices_v1';
  const PROTECTED = ['/api/settings', '/api/system', '/api/log', '/api/test', '/api/devices', '/api/update', '/api/display', '/api/works', '/api/tickers'];
  // 作品 (塗鴉 / 自訂動畫)：每格 42×9 = 378 位元 → 48 bytes，以 base64 (64 字元) 傳輸；位元順序 idx = y*42+x，byte = idx>>3，bit = idx&7
  const WORKS_KEY = 'kortlinje_works_v1', MAX_WORKS = 32, MAX_FRAMES = 300, WORK_NAME_BYTES = 24, DELAY_MIN = 20, DELAY_MAX = 5000;
  // 全部作品合計的格數上限 (檔案區 576 KB；每格 48 bytes + 每格時間 2 bytes，7000 格約 342 KB，留給檔案系統與跑馬燈)
  const MAX_TOTAL_FRAMES = 7000;
  const FRAME_B64 = /^[A-Za-z0-9+/]{64}$/;
  // 跑馬燈：網頁轉好的點陣條 (w×h，位元 idx = y*w+x)；最多 5 則
  const TICKERS_KEY = 'kortlinje_tickers_v1', MAX_TICKERS = 5, TICKER_TEXT_BYTES = 300, TICKER_MAX_W = 1200, TICKER_MAX_H = 16;
  const TICKER_PX = [8, 10, 12], TICKER_MODES = ['page', 'scroll'], TICKER_SPEEDS = ['slow', 'mid', 'fast'];
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

  const ok = (json = { ok: true }) => ({ status: 200, json });
  const fail = (status, error) => ({ status, json: { error } });

  function randomHex(bytes) {
    const a = new Uint8Array(bytes);
    (root.crypto || globalThis.crypto).getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Log 環形緩衝：上限以實際佔用估算 (每行 UTF-8 位元組 + LOG_LINE_OVERHEAD)，超過從最舊的丟掉；seq 從 1 遞增
  // since(n) 一次最多回 LOG_PAGE 行；next = 這次最後一行的 seq (沒有更多時就是最新的 seq)
  const LOG_LINE_OVERHEAD = 48, LOG_PAGE = 100;
  const utf8Len = (t) => { let n = 0; for (const ch of t) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };
  function createLog(limit) {
    const lines = [];
    let seq = 0, bytes = 0;
    const cost = (l) => utf8Len(l.text) + LOG_LINE_OVERHEAD;
    return {
      add(t, text) {
        const l = { seq: ++seq, t, text };
        lines.push(l);
        bytes += cost(l);
        while (bytes > limit && lines.length > 1) bytes -= cost(lines.shift());
      },
      since(n) {
        const out = lines.filter((l) => l.seq > n).slice(0, LOG_PAGE);
        return { lines: out, next: out.length === LOG_PAGE ? out[LOG_PAGE - 1].seq : seq };
      },
    };
  }

  const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  // 設定驗證：回傳錯誤欄位名或 null
  function validateSettings(b) {
    if ('tz' in b && !(typeof b.tz === 'string' && b.tz.length > 0 && b.tz.length <= 64)) return 'tz';
    if ('brightness' in b && !inRange(b.brightness, 1, 8)) return 'brightness';
    if ('nightDim' in b) {
      const n = b.nightDim;
      if (!n || typeof n.enabled !== 'boolean' || !HHMM.test(n.from) || !HHMM.test(n.to) || !inRange(n.level, 1, 8)) return 'nightDim';
    }
    if ('clockStyle' in b && !CLOCK_STYLES.includes(b.clockStyle)) return 'clockStyle';
    if ('ringMin' in b && !inRange(b.ringMin, 1, 10)) return 'ringMin';
    if ('maxAuto' in b && !inRange(b.maxAuto, 0, 5)) return 'maxAuto';
    if ('defaultSnooze' in b && !inRange(b.defaultSnooze, 1, 30)) return 'defaultSnooze';
    if ('wifi' in b && !(b.wifi && typeof b.wifi.ssid === 'string' && b.wifi.ssid.length > 0 && b.wifi.ssid.length <= 32 &&
        typeof b.wifi.pass === 'string' && b.wifi.pass.length <= 64)) return 'wifi';
    if ('silent' in b && typeof b.silent !== 'boolean') return 'silent';   // 全靜音
    // 天氣地點：null = 未設定；{name, lat, lon} (名稱 1~60 bytes)
    if ('weather' in b && b.weather !== null) {
      const w = b.weather, num = (v, lim) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
      if (!w || typeof w !== 'object' || typeof w.name !== 'string' || !w.name.length || utf8Bytes(w.name) > 60 || !num(w.lat, 90) || !num(w.lon, 180)) return 'weather';
    }
    return null;
  }
  const TEST_CMD = /^(theme:(\d|1[0-2])(:clip:\d{1,2})?|simple|missed|pet:(hunger|mood|poop|sick|power|snack|battle|challenge|evolve|fill|reset|skip \d{1,5})|interlude:([a-z]+|work:\d{1,4}|ticker:\d{1,4}|alarm:[a-z]+))$/;
  const isBool = (v) => typeof v === 'boolean';
  const utf8Bytes = (str) => new TextEncoder().encode(str).length;

  // 畫面設定驗證：回傳錯誤欄位名或 null。workIds = 目前存在的作品 id
  function validateDisplay(b, workIds, tickerIds = []) {
    if ('clockStyle' in b && !CLOCK_STYLES.includes(b.clockStyle)) return 'clockStyle';
    if ('info' in b) {
      const i = b.info;
      if (!i || !isBool(i.enabled) || !inRange(i.clockSec, 5, 600) || !inRange(i.dateSec, 0, 60) || !inRange(i.weekdaySec, 0, 60) ||
          !CF.DATE_FORMATS.includes(i.dateFormat) || ('weekdayFormat' in i && !CF.WEEKDAY_FORMATS.includes(i.weekdayFormat))) return 'info';
    }
    if ('interlude' in b) {
      const c = b.interlude;
      const idOk = (id) => typeof id === 'string' && (IL.IDS.includes(id) || IL.ALARM_IL.some((x) => x.id === id) ? true : /^work:\d+$/.test(id) ? workIds.includes(+id.slice(5)) : /^ticker:\d+$/.test(id) && tickerIds.includes(+id.slice(7)));
      if (!c || !isBool(c.enabled) || !['random', 'fixed'].includes(c.mode) || !inRange(c.fixedMin, 1, 120) || !inRange(c.minMin, 1, 120) ||
          !inRange(c.maxMin, c.minMin, 120) || !isBool(c.hourly) || !isBool(c.nightQuiet) || !Array.isArray(c.ids) || c.ids.length > 64 ||
          !c.ids.every(idOk) || new Set(c.ids).size !== c.ids.length) return 'interlude';
    }
    if ('digitFont' in b && !CF.DIGIT_FONTS.some((x) => x.id === b.digitFont)) return 'digitFont';
    if ('petAlert' in b && !(b.petAlert && isBool(b.petAlert.enabled))) return 'petAlert';   // 怪獸提醒開關
    if ('main' in b) {
      const m = b.main;
      const okClock = m && m.mode === 'clock' && Object.keys(m).length === 1;
      const okWork = m && m.mode === 'work' && workIds.includes(m.work) && ['interval', 'key'].includes(m.timeShow) &&
        inRange(m.everyMin, 1, 60) && inRange(m.showSec, 3, 60);
      if (!okClock && !okWork) return 'main';
    }
    return null;
  }
  // 跑馬燈驗證：partial (PUT) 時只改 at / interlude 可以單獨送；文字或點陣有改就要整組重送
  const TICKER_BITMAP_KEYS = ['text', 'px', 'mode', 'speed', 'w', 'h', 'b64', 'breaks'];
  function validateTicker(b, partial) {
    const full = !partial || TICKER_BITMAP_KEYS.some((k) => k in b);
    if ('at' in b && b.at !== null && !(typeof b.at === 'string' && HHMM.test(b.at))) return 'at';
    if (partial && 'interlude' in b && !isBool(b.interlude)) return 'interlude';
    if (!full) return null;
    if (partial && !TICKER_BITMAP_KEYS.every((k) => k in b)) return 'bitmap';
    if (typeof b.text !== 'string' || !b.text.trim() || utf8Bytes(b.text) > TICKER_TEXT_BYTES) return 'text';
    if (!TICKER_PX.includes(b.px)) return 'px';
    if (!TICKER_SPEEDS.includes(b.speed)) return 'speed';
    if (!TICKER_MODES.includes(b.mode)) return 'mode';
    if (!inRange(b.w, 1, TICKER_MAX_W) || !inRange(b.h, 1, TICKER_MAX_H) || typeof b.b64 !== 'string' ||
        b.b64.length !== 4 * Math.ceil(Math.ceil((b.w * b.h) / 8) / 3) || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.b64)) return 'bitmap';
    if (b.mode === 'scroll' && b.h > 9) return 'mode';
    const br = b.breaks;
    if (!Array.isArray(br) || !br.length || br.length > 200 || br[0] !== 0 || !br.every((x, i) => Number.isInteger(x) && x < b.w && (i === 0 || x > br[i - 1]))) return 'breaks';
    return null;
  }
  function validateWork(b, partial) {
    if (!partial || 'name' in b) {
      if (typeof b.name !== 'string' || !b.name.trim() || utf8Bytes(b.name) > WORK_NAME_BYTES) return 'name';
    }
    if (partial && 'interlude' in b && !isBool(b.interlude)) return 'interlude';
    if (partial) return null;
    if (!Array.isArray(b.frames) || !b.frames.length || b.frames.length > MAX_FRAMES || !b.frames.every((f) => typeof f === 'string' && FRAME_B64.test(f))) return 'frames';
    if (!Array.isArray(b.delays) || b.delays.length !== b.frames.length || !b.delays.every((d) => inRange(d, DELAY_MIN, DELAY_MAX))) return 'delays';
    return null;
  }

  const randomCode = () => String(parseInt(randomHex(4), 16) % 1000000).padStart(6, '0');

  function create(host) {
    let pair = null;   // { code, expires, tries, locked }
    let devices = [];
    try { devices = JSON.parse(host.storage.get(DEVICES_KEY) || '[]'); } catch (e) { devices = []; }
    const saveDevices = () => { try { host.storage.set(DEVICES_KEY, JSON.stringify(devices)); } catch (e) { /* 忽略 */ } };

    let works = [];
    try { works = JSON.parse(host.storage.get(WORKS_KEY) || '[]'); } catch (e) { works = []; }
    const saveWorks = () => { try { host.storage.set(WORKS_KEY, JSON.stringify(works)); } catch (e) { /* 忽略 */ } };
    const workIds = () => works.map((w) => w.id);
    const usedFrames = () => works.reduce((s, w) => s + w.frames.length, 0);
    let tickers = [];
    try { tickers = JSON.parse(host.storage.get(TICKERS_KEY) || '[]'); } catch (e) { tickers = []; }
    const saveTickers = () => { try { host.storage.set(TICKERS_KEY, JSON.stringify(tickers)); } catch (e) { /* 忽略 */ } };
    const tickerIds = () => tickers.map((t) => t.id);
    const tickerInIl = (id) => { const il = host.getSettings().interlude; return !!il && il.ids.includes(`ticker:${id}`); };
    const tickerSummary = (t) => ({ id: t.id, text: t.text, px: t.px, mode: t.mode, speed: t.speed, at: t.at, interlude: tickerInIl(t.id) });
    const inInterlude = (id) => { const il = host.getSettings().interlude; return !!il && il.ids.includes(`work:${id}`); };
    const workSummary = (w) => ({ id: w.id, name: w.name, frames: w.frames.length, interlude: inInterlude(w.id), thumb: w.frames[0] });

    const lastSaved = new Map(devices.map((d) => [d.id, d.lastUsed]));
    function authorize(token) {
      const d = token && devices.find((x) => x.token === token);
      if (!d) return null;
      d.lastUsed = host.now();
      if (d.lastUsed - (lastSaved.get(d.id) || 0) >= LAST_USED_SAVE_EVERY) { lastSaved.set(d.id, d.lastUsed); saveDevices(); }
      return d;
    }
    let pairFails = [];        // 錯誤時間點 (秒)
    let pairLockedUntil = 0;
    function pairLocked(now) {
      if (now < pairLockedUntil) return true;
      pairFails = pairFails.filter((t) => t > now - PAIR_FAIL_WINDOW);
      if (pairFails.length >= PAIR_FAIL_LIMIT) { pairLockedUntil = now + PAIR_LOCKOUT; pairFails = []; host.log('配對錯誤太多次，暫停配對 10 分鐘'); return true; }
      return false;
    }

    const routes = [];
    const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d+)') + '$'), fn });

    // ---- 不需配對 ----
    route('GET', '/api/state', () => {
      const st = host.state();
      const now = host.now();
      // utcOffset：時鐘設定的時區在 now 的 UTC 偏移 (秒)，網頁顯示時間用它而不是瀏覽器的時區
      return ok({ now, utcOffset: host.utcOffset ? host.utcOffset(now) : 0, timeValid: true, alarms: st.alarms, settings: st.settings, active: st.active, missed: st.missed, themes: THEMES });
    });

    route('POST', '/api/alarms', (_, body) => {
      const st = host.state();
      const r = AC.addAlarm(st, body || {}, host.now());
      if (r.error) return fail(400, r.error);
      host.save();
      host.log(`網頁新增鬧鐘 #${r.id}`);
      return ok({ id: r.id });
    });
    route('PUT', '/api/alarms/:id', (m, body) => {
      const r = AC.updateAlarm(host.state(), +m[1], body || {}, host.now());
      if (r.error) return fail(r.error === 'notfound' ? 404 : 400, r.error);
      if (r.events.length && host.onAlarmEvents) host.onAlarmEvents(r.events);
      host.save();
      host.log(`網頁修改鬧鐘 #${m[1]}`);
      return ok();
    });
    route('DELETE', '/api/alarms/:id', (m) => {
      const r = AC.deleteAlarm(host.state(), +m[1]);
      if (r.error) return fail(404, r.error);
      if (r.events.length && host.onAlarmEvents) host.onAlarmEvents(r.events);
      host.save();
      host.log(`網頁刪除鬧鐘 #${m[1]}`);
      return ok();
    });
    route('POST', '/api/missed/:id', (m, body) => {
      const action = body && body.action;
      if (action !== 'disable' && action !== 'keep') return fail(400, 'action');
      AC.ackMissed(host.state(), +m[1], action);
      host.save();
      host.log(`網頁處理錯過鬧鐘 #${m[1]}：${action === 'disable' ? '關閉' : '保留'}`);
      return ok();
    });

    route('GET', '/api/monster', () => (host.monster ? ok(host.monster()) : fail(503, 'unavailable')));

    route('POST', '/api/pair/start', () => {
      const now = host.now();
      if (pairLocked(now)) return fail(429, 'locked');
      if (pair && now < pair.started + PAIR_COOLDOWN) return { status: 429, json: { error: 'wait', retryAfter: Math.ceil(pair.started + PAIR_COOLDOWN - now) } };
      const code = randomCode();
      // cancelKey：只有要求配對的那個網頁知道，用來收起驗證碼 (別台裝置不能干擾)
      pair = { code, key: randomHex(8), started: now, expires: now + PAIR_SECONDS, tries: 0, locked: false };
      host.showPairCode(pair.code, PAIR_SECONDS);
      host.log('網頁要求配對');
      return ok({ seconds: PAIR_SECONDS, cancelKey: pair.key });
    });
    // 取消驗證碼：時鐘任一實體鍵、或網頁離開畫面時。保留 started，冷卻照算
    function cancelPair(reason) {
      host.hidePairCode();
      const now = host.now();
      if (!pair || pair.locked || now > pair.expires) return;
      pair.expires = now - 1;
      host.log(`配對驗證碼已取消（${reason}）`);
    }
    route('POST', '/api/pair/cancel', (_, body) => {
      if (!pair) return ok();
      if (!body || body.key !== pair.key) return fail(403, 'key');
      cancelPair('網頁離開');
      return ok();
    });
    route('POST', '/api/pair/confirm', (_, body) => {
      if (!pair) return fail(403, 'expired');
      if (pair.locked) return fail(403, 'locked');
      if (host.now() > pair.expires) return fail(403, 'expired');   // 保留紀錄，冷卻照算
      if (!body || String(body.code) !== pair.code) {
        pairFails.push(host.now());
        if (++pair.tries >= PAIR_MAX_TRIES) { pair.locked = true; host.hidePairCode(); return fail(403, 'locked'); }
        return fail(403, 'code');
      }
      pair = null;
      host.hidePairCode();
      const now = host.now();
      lastSaved.set(devices.reduce((m, x) => Math.max(m, x.id), 0) + 1, now);
      const d = { id: devices.reduce((m, x) => Math.max(m, x.id), 0) + 1, name: String((body.name || '未命名裝置')).slice(0, 32), token: randomHex(16), pairedAt: now, lastUsed: now };
      devices.push(d);
      while (devices.length > MAX_DEVICES) {
        let oldest = 0;
        for (let i = 1; i < devices.length; i++) if (devices[i].lastUsed < devices[oldest].lastUsed) oldest = i;
        devices.splice(oldest, 1);
      }
      saveDevices();
      host.log(`裝置配對成功：${d.name}`);
      return ok({ token: d.token });
    });

    // ---- 需配對 ----
    const ALARM_KEYS = ['ringMin', 'maxAuto', 'defaultSnooze'];
    route('GET', '/api/settings', () => ok(Object.assign({}, host.getSettings(), host.state().settings)));
    route('POST', '/api/settings', (_, body) => {
      const b = body || {};
      const err = validateSettings(b);
      if (err) return fail(400, err);
      const st = host.state();
      const rest = {};
      for (const k of Object.keys(b)) {
        if (ALARM_KEYS.includes(k)) st.settings[k] = b[k];
        else rest[k] = b[k];
      }
      host.save();
      if (Object.keys(rest).length) host.applySettings(rest);
      host.log(`網頁修改設定：${Object.keys(b).join(', ')}`);
      return ok();
    });
    // ---- 畫面分頁：時鐘樣式、日期 / 星期輪播、穿插動畫、主畫面與作品 ----
    const DISPLAY_KEYS = ['clockStyle', 'digitFont', 'info', 'interlude', 'main', 'petAlert'];
    route('GET', '/api/display', () => {
      const cur = host.getSettings();
      const out = {};
      for (const k of DISPLAY_KEYS) out[k] = cur[k];
      return ok(Object.assign(out, {
        styles: CLOCK_STYLES, fonts: CF.DIGIT_FONTS.map((x) => ({ id: x.id, name: x.name })), fontStyles: CF.FONT_STYLES, anims: IL.IDS.map((id) => ({ id, name: IL.ANIMS[id].name })).concat(IL.ALARM_IL.map((x) => ({ id: x.id, name: x.name }))),
        works: works.map(workSummary), tickers: tickers.map(tickerSummary),
        limits: { works: MAX_WORKS, frames: MAX_FRAMES, totalFrames: MAX_TOTAL_FRAMES, nameBytes: WORK_NAME_BYTES, tickers: MAX_TICKERS, tickerBytes: TICKER_TEXT_BYTES, tickerWidth: TICKER_MAX_W },
      }));
    });
    route('POST', '/api/display', (_, body) => {
      const b = body || {};
      const err = validateDisplay(b, workIds(), tickerIds());
      if (err) return fail(400, err);
      const rest = {};
      for (const k of DISPLAY_KEYS) if (k in b) rest[k] = b[k];
      host.applySettings(rest);
      host.log(`網頁修改畫面設定：${Object.keys(rest).join(', ')}`);
      return ok();
    });
    // 作品的「加入穿插動畫」= 穿插動畫清單裡有沒有 work:<id>
    function setWorkInterlude(id, on) {
      const il = host.getSettings().interlude;
      const key = `work:${id}`, has = il.ids.includes(key);
      if (on === has) return;
      host.applySettings({ interlude: Object.assign({}, il, { ids: on ? il.ids.concat(key) : il.ids.filter((x) => x !== key) }) });
    }
    route('POST', '/api/works', (_, body) => {
      const b = body || {};
      const err = validateWork(b, false);
      if (err) return fail(400, err);
      if (works.length >= MAX_WORKS) return fail(400, 'full');
      if (usedFrames() + b.frames.length > MAX_TOTAL_FRAMES) return fail(400, 'space');
      const id = works.reduce((m, w) => Math.max(m, w.id), 0) + 1;
      works.push({ id, name: b.name.trim(), frames: b.frames.slice(), delays: b.delays.slice() });
      saveWorks();
      if (host.onWorks) host.onWorks(works);
      host.log(`網頁新增作品 #${id}「${b.name.trim()}」（${b.frames.length} 格）`);
      return ok({ id });
    });
    route('GET', '/api/works/:id', (m) => {
      const w = works.find((x) => x.id === +m[1]);
      return w ? ok({ id: w.id, name: w.name, frames: w.frames, delays: w.delays, interlude: inInterlude(w.id) }) : fail(404, 'notfound');
    });
    route('PUT', '/api/works/:id', (m, body) => {
      const w = works.find((x) => x.id === +m[1]);
      if (!w) return fail(404, 'notfound');
      const b = body || {};
      const err = validateWork(b, true);
      if (err) return fail(400, err);
      if ('name' in b) w.name = b.name.trim();
      if ('interlude' in b) setWorkInterlude(w.id, b.interlude);
      saveWorks();
      if (host.onWorks) host.onWorks(works);
      return ok();
    });
    route('DELETE', '/api/works/:id', (m) => {
      const i = works.findIndex((x) => x.id === +m[1]);
      if (i < 0) return fail(404, 'notfound');
      const w = works.splice(i, 1)[0];
      saveWorks();
      setWorkInterlude(w.id, false);
      const main = host.getSettings().main;
      if (main && main.mode === 'work' && main.work === w.id) host.applySettings({ main: { mode: 'clock' } });   // 主畫面作品被刪 → 回到時鐘
      if (host.onWorks) host.onWorks(works);
      host.log(`網頁刪除作品 #${w.id}「${w.name}」`);
      return ok();
    });

    // ---- 跑馬燈 ----
    function setTickerInterlude(id, on) {
      const il = host.getSettings().interlude;
      const key = `ticker:${id}`, has = il.ids.includes(key);
      if (on === has) return;
      host.applySettings({ interlude: Object.assign({}, il, { ids: on ? il.ids.concat(key) : il.ids.filter((x) => x !== key) }) });
    }
    const tickerFields = (b) => ({ text: b.text.trim(), px: b.px, mode: b.mode, speed: b.speed, w: b.w, h: b.h, b64: b.b64, breaks: b.breaks.slice() });
    route('POST', '/api/tickers', (_, body) => {
      const b = body || {};
      const err = validateTicker(b, false);
      if (err) return fail(400, err);
      if (tickers.length >= MAX_TICKERS) return fail(400, 'full');
      const id = tickers.reduce((m, t) => Math.max(m, t.id), 0) + 1;
      tickers.push(Object.assign({ id, at: b.at || null }, tickerFields(b)));
      saveTickers();
      host.log(`網頁新增跑馬燈 #${id}「${b.text.trim()}」`);
      return ok({ id });
    });
    route('GET', '/api/tickers/:id', (m) => {
      const t = tickers.find((x) => x.id === +m[1]);
      return t ? ok(Object.assign({}, t, { interlude: tickerInIl(t.id) })) : fail(404, 'notfound');
    });
    route('PUT', '/api/tickers/:id', (m, body) => {
      const t = tickers.find((x) => x.id === +m[1]);
      if (!t) return fail(404, 'notfound');
      const b = body || {};
      const err = validateTicker(b, true);
      if (err) return fail(400, err);
      if (TICKER_BITMAP_KEYS.some((k) => k in b)) Object.assign(t, tickerFields(b));
      if ('at' in b) t.at = b.at;
      if ('interlude' in b) setTickerInterlude(t.id, b.interlude);
      saveTickers();
      return ok();
    });
    route('DELETE', '/api/tickers/:id', (m) => {
      const i = tickers.findIndex((x) => x.id === +m[1]);
      if (i < 0) return fail(404, 'notfound');
      const t = tickers.splice(i, 1)[0];
      saveTickers();
      setTickerInterlude(t.id, false);
      host.log(`網頁刪除跑馬燈 #${t.id}「${t.text}」`);
      return ok();
    });

    route('GET', '/api/system', () => ok(host.system()));
    route('GET', '/api/log', (m, b, path) => {
      const q = /[?&]since=(\d+)/.exec(path);
      return ok(host.logSince(q ? +q[1] : 0));
    });
    route('POST', '/api/test', (_, body) => {
      const cmd = body && typeof body.cmd === 'string' ? body.cmd : '';
      if (!TEST_CMD.test(cmd)) return fail(400, 'cmd');
      const il = /^interlude:(.+)$/.exec(cmd);
      if (il && !IL.ANIMS[il[1]] && !IL.ALARM_IL.some((x) => x.id === il[1]) && !(il[1].startsWith('work:') && workIds().includes(+il[1].slice(5))) && !(il[1].startsWith('ticker:') && tickerIds().includes(+il[1].slice(7)))) return fail(400, 'cmd');
      host.log(`遠端測試：${cmd}`);
      return host.runTest(cmd) === false ? fail(409, 'busy') : ok();
    });
    // OTA 更新 (模擬)：上傳 4 秒 → 驗證 1 秒 → 重開機 2 秒 → 完成。韌體版改為接收二進位檔並寫入 Update，回報同一組 phase
    const OTA_MAX_BYTES = 1728 * 1024;   // 韌體分區 1728 KB × 2
    let ota = null;   // { name, start }
    let otaLast = { phase: 'idle', pct: 0, error: null };
    function otaStatus() {
      if (!ota) return otaLast;
      const e = host.now() - ota.start;
      let st;
      if (e < 4) st = { phase: 'upload', pct: Math.round(e / 4 * 100), error: null };
      else if (e < 5) st = { phase: 'verify', pct: 100, error: null };
      else if (e < 7) st = { phase: 'reboot', pct: 100, error: null };
      else {
        st = { phase: 'done', pct: 100, error: null };
        host.onUpdated(ota.name);
        host.log(`OTA 更新完成：${ota.name}`);
        ota = null;
      }
      otaLast = st;
      return st;
    }
    route('POST', '/api/update', (_, body) => {
      const b = body || {};
      if (ota) return fail(409, 'busy');
      if (host.isRinging()) return fail(409, 'ringing');
      if (typeof b.name !== 'string' || !/\.bin$/i.test(b.name)) return fail(400, 'type');
      if (!Number.isInteger(b.size) || b.size <= 0 || b.size > OTA_MAX_BYTES) return fail(400, 'size');
      ota = { name: b.name, start: host.now() };
      otaLast = { phase: 'upload', pct: 0, error: null };
      host.log(`OTA 更新開始：${b.name}（${b.size} bytes）`);
      return ok();
    });
    route('GET', '/api/update/status', () => ok(otaStatus()));

    route('GET', '/api/devices', (m, b, path, dev) =>
      ok(devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastUsed: d.lastUsed, self: d === dev }))));
    route('DELETE', '/api/devices/:id', (m) => {
      const i = devices.findIndex((d) => d.id === +m[1]);
      if (i < 0) return fail(404, 'notfound');
      host.log(`取消配對：${devices[i].name}`);
      devices.splice(i, 1);
      saveDevices();
      return ok();
    });

    // ---- 配網熱點 (規格書第五節第 6-1 點)：host.wifi = { net(), scan(), connect(ssid, pass), status() }，沒有時當作已連線 ----
    const net = () => (host.wifi ? host.wifi.net() : { mode: 'sta', reason: 'new', apName: '', ssid: '', ip: '' });
    // 第一次設定 (熱點、沒存過 Wi-Fi) 不需配對；連不上而退回熱點、或平常更換 Wi-Fi 都要配對
    const wifiOpen = () => { const n = net(); return n.mode === 'ap' && n.reason === 'new'; };
    route('GET', '/api/net', () => { const n = net(); return ok({ mode: n.mode, reason: n.reason, apName: n.apName, ssid: n.ssid, ip: n.ip }); });
    route('GET', '/api/wifi/scan', () => {
      const best = new Map();
      for (const x of host.wifi ? host.wifi.scan() : []) if (x.ssid && (!best.has(x.ssid) || x.rssi > best.get(x.ssid).rssi)) best.set(x.ssid, { ssid: x.ssid, rssi: x.rssi, secure: !!x.secure });
      return ok({ networks: [...best.values()].sort((a, b) => b.rssi - a.rssi) });
    });
    route('GET', '/api/wifi/status', () => ok(host.wifi ? host.wifi.status() : { phase: 'idle' }));
    route('POST', '/api/wifi/connect', (_, body) => {
      const b = body || {};
      if (!(typeof b.ssid === 'string' && b.ssid.length >= 1 && b.ssid.length <= 32)) return fail(400, 'ssid');
      if (!(typeof b.pass === 'string' && (b.pass === '' || (b.pass.length >= 8 && b.pass.length <= 63)))) return fail(400, 'pass');
      if (!host.wifi) return fail(503, 'unavailable');
      if (host.wifi.status().phase === 'connecting') return fail(409, 'busy');
      host.wifi.connect(b.ssid, b.pass);
      host.log(`網頁要求連線 Wi-Fi：${b.ssid}`);
      return ok();
    });
    const SETUP_ROUTES = ['/api/net', '/api/wifi/scan', '/api/wifi/status', '/api/wifi/connect', '/api/pair/start', '/api/pair/cancel', '/api/pair/confirm'];

    function handle(method, path, body, token) {
      const p = String(path).split('?')[0];
      let dev = null;
      // 熱點模式只開放配網與配對
      if (net().mode === 'ap' && !SETUP_ROUTES.includes(p)) return fail(503, 'setup');
      const wifiProtected = (p === '/api/wifi/connect' && !wifiOpen()) || ((p === '/api/wifi/scan' || p === '/api/wifi/status') && net().mode === 'sta');
      if ((wifiProtected || PROTECTED.some((x) => p === x || p.startsWith(x + '/'))) && !(dev = authorize(token))) return fail(401, 'pair');
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.re.exec(p);
        if (m) return r.fn(m, body, path, dev);
      }
      return fail(404, 'notfound');
    }

    return { handle, cancelPair, works: () => works, tickers: () => tickers };
  }

  const api = { create, createLog, LOG_LINE_OVERHEAD, LOG_PAGE, validateSettings, validateDisplay, THEMES, CLOCK_STYLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeviceApi = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* =====================================================================
 * 模擬的時鐘端 HTTP API (規格書「五、網頁設定介面與鬧鐘管理」)
 *
 * 網頁介面 simulator/webui/index.html 只依賴這份路由表；日後韌體的 Web 伺服器照抄同一組路徑與 JSON。
 * DeviceApi.create(host).handle(method, path, body, token) -> { status, json }
 * host 由模擬器 (或 Node 測試) 提供：now() / state() / save() / showPairCode(code) / hidePairCode() /
 *   log(text) / storage {get,set} / getSettings() / applySettings(obj) / monster() / system() / logSince(seq) / runTest(cmd)
 * ===================================================================== */
(function (root) {
  const AC = (typeof module !== 'undefined' && module.exports) ? require('./alarm_core.js') : root.AlarmCore;

  const THEMES = ['小精靈', '恐龍', '瑪利歐', '太空侵略者', '寶可夢', '街機接關', '藍屏', '俄羅斯方塊', '貪食蛇', '笨鳥先飛', '節奏音軌', '公路賽車', '乒乓球'];
  const PAIR_SECONDS = 60, PAIR_MAX_TRIES = 5, MAX_DEVICES = 8;
  const DEVICES_KEY = 'kortlinje_devices_v1';
  const PROTECTED = ['/api/settings', '/api/system', '/api/log', '/api/test', '/api/devices', '/api/update'];

  const ok = (json = { ok: true }) => ({ status: 200, json });
  const fail = (status, error) => ({ status, json: { error } });

  function randomHex(bytes) {
    const a = new Uint8Array(bytes);
    (root.crypto || globalThis.crypto).getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const randomCode = () => String(parseInt(randomHex(4), 16) % 1000000).padStart(6, '0');

  function create(host) {
    let pair = null;   // { code, expires, tries, locked }
    let devices = [];
    try { devices = JSON.parse(host.storage.get(DEVICES_KEY) || '[]'); } catch (e) { devices = []; }
    const saveDevices = () => { try { host.storage.set(DEVICES_KEY, JSON.stringify(devices)); } catch (e) { /* 忽略 */ } };

    function authorize(token) {
      const d = token && devices.find((x) => x.token === token);
      if (!d) return null;
      d.lastUsed = host.now();
      saveDevices();
      return d;
    }

    const routes = [];
    const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d+)') + '$'), fn });

    // ---- 不需配對 ----
    route('GET', '/api/state', () => {
      const st = host.state();
      return ok({ now: host.now(), timeValid: true, alarms: st.alarms, settings: st.settings, active: st.active, missed: st.missed, themes: THEMES });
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
      host.save();
      host.log(`網頁修改鬧鐘 #${m[1]}`);
      return ok();
    });
    route('DELETE', '/api/alarms/:id', (m) => {
      const r = AC.deleteAlarm(host.state(), +m[1]);
      if (r.error) return fail(404, r.error);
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
      pair = { code: randomCode(), expires: host.now() + PAIR_SECONDS, tries: 0, locked: false };
      host.showPairCode(pair.code);
      host.log('網頁要求配對');
      return ok({ seconds: PAIR_SECONDS });
    });
    route('POST', '/api/pair/confirm', (_, body) => {
      if (!pair) return fail(403, 'expired');
      if (pair.locked) return fail(403, 'locked');
      if (host.now() > pair.expires) { pair = null; return fail(403, 'expired'); }
      if (!body || String(body.code) !== pair.code) {
        if (++pair.tries >= PAIR_MAX_TRIES) { pair.locked = true; host.hidePairCode(); return fail(403, 'locked'); }
        return fail(403, 'code');
      }
      pair = null;
      host.hidePairCode();
      const now = host.now();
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
    route('GET', '/api/settings', () => ok(host.getSettings()));

    function handle(method, path, body, token) {
      const p = String(path).split('?')[0];
      if (PROTECTED.some((x) => p === x || p.startsWith(x + '/')) && !authorize(token)) return fail(401, 'pair');
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.re.exec(p);
        if (m) return r.fn(m, body, path);
      }
      return fail(404, 'notfound');
    }

    return { handle };
  }

  const api = { create, THEMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeviceApi = api;
})(typeof window !== 'undefined' ? window : globalThis);

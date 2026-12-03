/* =====================================================================
 * 鬧鐘核心：資料模型、排程、響鈴 / 貪睡 / 錯過狀態機 (規格書「五、網頁設定介面與鬧鐘管理」)
 *
 * 唯一原始碼：韌體 firmware/ikea_clock/AlarmSchedule.h 逐行移植自此檔，tests/host 逐步比對兩者結果。
 * 只依賴呼叫端傳入的 now (epoch 秒) 與 localParts(epoch) -> { wday 1=週一..7=週日, hour, minute, midnight }，
 * 不讀系統時間、不碰 DOM。時間未校時前，呼叫端不得呼叫 tick()。
 * ===================================================================== */
(function (root) {
  const MAX_ALARMS = 64;
  const STYLE = { RANDOM: 0, SIMPLE: 1, THEME: 2 };
  const THEME_COUNT = 13;
  const LABEL_MAX_BYTES = 15;
  const DAY = 86400;

  const utf8Len = (s) => new TextEncoder().encode(s).length;

  function createState() {
    return { alarms: [], settings: { ringMin: 2, maxAuto: 3, defaultSnooze: 9 }, active: null, missed: [], nextId: 1 };
  }

  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

  // 回傳錯誤代碼或 null
  function validate(f) {
    if (!isInt(f.hour, 0, 23)) return 'hour';
    if (!isInt(f.minute, 0, 59)) return 'minute';
    if (!isInt(f.days, 0, 127)) return 'days';
    if (!isInt(f.style, 0, 2)) return 'style';
    if (!isInt(f.theme, 0, THEME_COUNT - 1)) return 'theme';   // 不論響法都檢查 (存成 uint8)
    if (!isInt(f.snooze, 1, 30)) return 'snooze';
    if (typeof f.enabled !== 'boolean') return 'enabled';
    if (f.label != null && (typeof f.label !== 'string' || utf8Len(f.label) > LABEL_MAX_BYTES)) return 'label';
    return null;
  }

  const FIELDS = ['hour', 'minute', 'days', 'enabled', 'style', 'theme', 'snooze', 'label'];
  const pick = (f) => { const o = {}; for (const k of FIELDS) if (f[k] !== undefined) o[k] = f[k]; return o; };

  // id 為 1..255 循環配發 (韌體以 uint8_t 存)，跳過仍在使用中的
  function allocId(state) {
    let id = state.nextId;
    while (state.alarms.some((a) => a.id === id)) id = id % 255 + 1;
    state.nextId = id % 255 + 1;
    return id;
  }

  function addAlarm(state, fields, now) {
    if (state.alarms.length >= MAX_ALARMS) return { error: 'full' };
    const a = Object.assign({ enabled: true, theme: 0, snooze: state.settings.defaultSnooze, label: '' }, pick(fields));
    const err = validate(a);
    if (err) return { error: err };
    a.id = allocId(state);
    a.armedAt = now;
    a.lastFired = 0;
    state.alarms.push(a);
    return { id: a.id };
  }

  const find = (state, id) => state.alarms.find((a) => a.id === id);

  // 正在響 / 貪睡的鬧鐘被修改或刪除：停止並通知呼叫端
  function clearActiveIf(state, id) {
    if (!state.active || state.active.id !== id) return [];
    state.active = null;
    return [{ type: 'stop', id }];
  }

  // 開機 (從存檔讀回) 後呼叫：下一次 tick 會重新發出目前響鈴狀態的事件，避免接回後第一輪靜音
  function markBooted(state) {
    state.booted = true;
  }

  function updateAlarm(state, id, fields, now) {
    const a = find(state, id);
    if (!a) return { error: 'notfound' };
    const merged = Object.assign({}, a, pick(fields));
    const err = validate(merged);
    if (err) return { error: err };
    Object.assign(a, merged, { armedAt: now });
    return { ok: true, events: clearActiveIf(state, id) };
  }

  function deleteAlarm(state, id) {
    const i = state.alarms.findIndex((a) => a.id === id);
    if (i < 0) return { error: 'notfound' };
    state.alarms.splice(i, 1);
    const events = clearActiveIf(state, id);
    state.missed = state.missed.filter((m) => m.id !== id);
    return { ok: true, events };
  }

  // 最近一次應觸發時間 (≤ now 且 > now - 24h)，沒有則回傳 0
  // ref 所在那一天的 HH:MM (epoch)。夏令時間切換當天 (規格書第八節)：
  //   先用 ref 當下的偏移算，再看實際落在當地幾點，差多少就移多少；
  //   不存在的時刻 (往前跳的那一小時) 取較晚的那個 (順延一小時)；出現兩次的時刻 (往回撥) 取第一次。
  function occurrenceOn(a, ref, localParts) {
    const want = a.hour * 60 + a.minute;
    const hits = (t) => { const q = localParts(t); return q.hour * 60 + q.minute === want; };
    let t = localParts(ref).midnight + want * 60;
    if (!hits(t)) {
      const q = localParts(t);
      const diff = ((q.hour * 60 + q.minute - want) % 1440 + 1440 + 720) % 1440 - 720;
      const t2 = t - diff * 60;
      t = hits(t2) ? t2 : Math.max(t, t2);
    }
    if (hits(t - 3600)) t -= 3600;
    return t;
  }

  function latestOccurrence(a, now, localParts) {
    if (a.days === 0) {
      // 只響一次：armedAt 之後第一次符合的 HH:MM
      let t = occurrenceOn(a, a.armedAt, localParts);
      if (t < a.armedAt) t = occurrenceOn(a, a.armedAt + DAY, localParts);
      return t <= now && t > now - DAY ? t : 0;
    }
    for (const back of [0, DAY]) {
      const p = localParts(now - back);
      if (!(a.days & (1 << (p.wday - 1)))) continue;
      const t = occurrenceOn(a, now - back, localParts);
      if (t <= now && t > now - DAY) return t;
    }
    return 0;
  }

  function disableIfOneShot(state, id) {
    const a = find(state, id);
    if (a && a.days === 0) a.enabled = false;
  }

  function recordMissed(state, id, occurrence) {
    const m = state.missed.find((x) => x.id === id);
    if (m) { m.count++; m.last = occurrence; } else state.missed.push({ id, count: 1, last: occurrence });
    disableIfOneShot(state, id);
  }

  // 把 active 推進到 until (可一次跨多個階段)；錯過時回傳該 id
  function advance(state, until, missedOut) {
    const s = state.settings;
    while (state.active) {
      const act = state.active;
      const a = find(state, act.id);
      if (act.phase === 'ring') {
        const end = act.phaseStart + s.ringMin * 60;
        if (until < end) return;
        if (act.auto < s.maxAuto) {
          act.phase = 'snooze'; act.phaseStart = end; act.auto++;
        } else {
          recordMissed(state, act.id, act.occurrence);
          missedOut.push(act.id);
          state.active = null;
        }
      } else {
        const end = act.phaseStart + (a ? a.snooze : s.defaultSnooze) * 60;
        if (until < end) return;
        act.phase = 'ring'; act.phaseStart = end;
      }
    }
  }

  function tick(state, now, localParts) {
    const before = state.active && !state.booted ? Object.assign({}, state.active) : null;
    delete state.booted;
    const missedIds = [];

    // 1. 未觸發的應響時間，依時間先後 (同時間 id 小者優先) 逐一處理
    const due = [];
    for (const a of state.alarms) {
      if (!a.enabled) continue;
      const occ = latestOccurrence(a, now, localParts);
      if (occ && occ > a.lastFired && occ >= a.armedAt) due.push({ a, occ });
    }
    due.sort((x, y) => x.occ - y.occ || x.a.id - y.a.id);

    for (const { a, occ } of due) {
      advance(state, occ, missedIds);
      a.lastFired = occ;
      if (state.active && state.active.occurrence === occ) { disableIfOneShot(state, a.id); continue; } // 同一分鐘只響一次
      if (state.active) disableIfOneShot(state, state.active.id);    // 被新鬧鐘接手
      state.active = { id: a.id, occurrence: occ, phase: 'ring', phaseStart: occ, auto: 0 };
    }
    advance(state, now, missedIds);

    // 2. 比較前後狀態產生事件
    const after = state.active;
    const events = [];
    const same = before && after && before.id === after.id && before.occurrence === after.occurrence;
    if (before && !same && !missedIds.includes(before.id)) events.push({ type: 'stop', id: before.id });
    for (const id of missedIds) events.push({ type: 'missed', id });
    if (after) {
      const changed = !same || before.phase !== after.phase || before.phaseStart !== after.phaseStart;
      if (changed && after.phase === 'ring') {
        const a = find(state, after.id);
        events.push({ type: 'ring', id: after.id, style: a.style, theme: a.style === STYLE.THEME ? a.theme : 0 });
      } else if (changed && same && after.phase === 'snooze') {
        events.push({ type: 'snoozed', id: after.id, auto: true });
      }
    }
    return events;
  }

  function snooze(state, now) {
    const act = state.active;
    if (!act || act.phase !== 'ring') return [];
    act.phase = 'snooze';
    act.phaseStart = now;
    return [{ type: 'snoozed', id: act.id, auto: false }];
  }

  function dismiss(state, now) {
    const act = state.active;
    if (!act) return [];
    state.active = null;
    disableIfOneShot(state, act.id);
    return [{ type: 'dismissed', id: act.id }];
  }

  function ackMissed(state, id, action) {
    if (action === 'disable') { const a = find(state, id); if (a) a.enabled = false; }
    state.missed = state.missed.filter((m) => m.id !== id);
    return { ok: true };
  }

  function ackAllMissed(state) {
    state.missed = [];
  }

  const api = {
    MAX_ALARMS, STYLE, THEME_COUNT, LABEL_MAX_BYTES,
    createState, validate, addAlarm, updateAlarm, deleteAlarm,
    tick, snooze, dismiss, ackMissed, ackAllMissed, latestOccurrence, markBooted,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AlarmCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

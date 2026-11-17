/* =====================================================================
 * 時鐘畫面：時鐘樣式、日期 / 星期與資訊輪播 (規格書「二、模式狀態機與時鐘待機顯示規格」)
 *
 * 唯一原始碼：日後韌體逐行移植此檔。只畫進呼叫端給的 frame (Uint8Array(42*9)，索引 y*42+x)，
 * 不讀系統時間、不碰 DOM；時間由呼叫端以 t = { h, m, s, ms, month(1..12), day, wday(0=週日..6) } 傳入。
 *
 * 星期字母取自 VIPnytt/Kortlinje 的 Kortlinje 字型 (https://github.com/VIPnytt/Kortlinje)
 * MIT License, Copyright (c) 2026 Jan-Petter Gundersen
 * ===================================================================== */
(function (root) {
  const W = 42, H = 9;

  // 字串圖 → 每列整數 (最左欄為最高位，與 drawSprite 相同)
  const rowsOf = (pic) => pic.map((r) => parseInt(r.replace(/#/g, '1').replace(/\./g, '0'), 2));

  // 樣式 A：IKEA 原廠 / VIPnytt/Kortlinje 7x9 雙線加粗字體 (數字 1 寬 6)
  const KORTLINJE_FONT_7x9 = [
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b1100011, 0b1100011, 0b1100011, 0b1100011, 0b1100011, 0b0111110] }, // 0
    { w: 6, rows: [0b001100,  0b011100,  0b111100,  0b001100,  0b001100,  0b001100,  0b001100,  0b001100,  0b111111]  }, // 1
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b0000110, 0b0001100, 0b0001100, 0b0011000, 0b0110000, 0b1111111] }, // 2
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b0000011, 0b0001110, 0b0000011, 0b1100011, 0b1100011, 0b0111110] }, // 3
    { w: 7, rows: [0b0000110, 0b0001110, 0b0011110, 0b0110110, 0b1100110, 0b1100110, 0b1111111, 0b0000110, 0b0000110] }, // 4
    { w: 7, rows: [0b1111111, 0b1100000, 0b1100000, 0b1100000, 0b1111110, 0b0000011, 0b0000011, 0b0000011, 0b1111110] }, // 5
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b1100000, 0b1111110, 0b1100011, 0b1100011, 0b1100011, 0b0111110] }, // 6
    { w: 7, rows: [0b1111111, 0b0000011, 0b0000011, 0b0000011, 0b0000110, 0b0000110, 0b0001100, 0b0001100, 0b0001100] }, // 7
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b1100011, 0b0111110, 0b1100011, 0b1100011, 0b1100011, 0b0111110] }, // 8
    { w: 7, rows: [0b0111110, 0b1100011, 0b1100011, 0b1100011, 0b0111111, 0b0000011, 0b1100011, 0b1100011, 0b0111110] }, // 9
  ];

  // 右下角秒數專用 3x5 字體
  const TINY_SECONDS_3x5 = [
    [7,5,5,5,7], [2,6,2,2,7], [7,1,7,4,7], [7,1,7,1,7], [5,5,7,1,1],
    [7,4,7,1,7], [7,4,7,5,7], [7,1,1,1,1], [7,5,7,5,7], [7,5,7,1,7]
  ];

  // 樣式 B：折衷版 6x9 原廠雙線粗胖字體
  const KORTLINJE_BOLD_6x9 = [
    [0b011110, 0b110011, 0b110011, 0b110011, 0b110011, 0b110011, 0b110011, 0b110011, 0b011110], // 0
    [0b001100, 0b011100, 0b111100, 0b001100, 0b001100, 0b001100, 0b001100, 0b001100, 0b111111], // 1
    [0b011110, 0b110011, 0b000011, 0b000110, 0b001100, 0b011000, 0b110000, 0b110000, 0b111111], // 2
    [0b011110, 0b110011, 0b000011, 0b000011, 0b001110, 0b000011, 0b000011, 0b110011, 0b011110], // 3
    [0b000110, 0b001110, 0b011110, 0b110110, 0b110110, 0b111111, 0b000110, 0b000110, 0b000110], // 4
    [0b111111, 0b110000, 0b110000, 0b110000, 0b111110, 0b000011, 0b000011, 0b110011, 0b011110], // 5
    [0b011110, 0b110011, 0b110000, 0b110000, 0b111110, 0b110011, 0b110011, 0b110011, 0b011110], // 6
    [0b111111, 0b000011, 0b000011, 0b000110, 0b000110, 0b001100, 0b001100, 0b001100, 0b001100], // 7
    [0b011110, 0b110011, 0b110011, 0b110011, 0b011110, 0b110011, 0b110011, 0b110011, 0b011110], // 8
    [0b011110, 0b110011, 0b110011, 0b110011, 0b011111, 0b000011, 0b110011, 0b110011, 0b011110], // 9
  ];

  // 候選 C：滿版大字 9x9 (垂直筆畫 3 格、上下橫筆 2 列)
  const WIDE_9x9 = [
    ['.#######.', '#########', '###...###', '###...###', '###...###', '###...###', '###...###', '#########', '.#######.'],
    ['...###...', '..####...', '.#####...', '...###...', '...###...', '...###...', '...###...', '.#######.', '.#######.'],
    ['.#######.', '#########', '......###', '......###', '.#######.', '###......', '###......', '#########', '#########'],
    ['########.', '#########', '......###', '......###', '..#######', '......###', '......###', '#########', '########.'],
    ['###...###', '###...###', '###...###', '###...###', '#########', '......###', '......###', '......###', '......###'],
    ['#########', '#########', '###......', '###......', '########.', '......###', '......###', '#########', '########.'],
    ['.#######.', '#########', '###......', '###......', '########.', '###...###', '###...###', '#########', '.#######.'],
    ['#########', '#########', '......###', '......###', '.....###.', '....###..', '...###...', '...###...', '...###...'],
    ['.#######.', '#########', '###...###', '###...###', '.#######.', '###...###', '###...###', '#########', '.#######.'],
    ['.#######.', '#########', '###...###', '###...###', '.########', '......###', '......###', '#########', '.#######.'],
  ].map(rowsOf);

  // 候選 D：7x8 (由 7x9 每個數字拿掉一列重複的橫列，最底列留給秒進度條)
  const DROP_ROW = [4, 5, 5, 2, 5, 2, 6, 2, 2, 2];
  const KORTLINJE_7x8 = KORTLINJE_FONT_7x9.map((g, d) => ({ w: g.w, rows: g.rows.filter((_, i) => i !== DROP_ROW[d]) }));

  // 候選 F：七段顯示器 5x9 (a 上 / b 右上 / c 右下 / d 下 / e 左下 / f 左上 / g 中)
  const SEG7 = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111]; // bit0=a .. bit6=g
  const SEG7_5x9 = SEG7.map((m) => {
    const on = (seg) => (m >> seg) & 1;
    const rows = [];
    for (let y = 0; y < 9; y++) {
      let r = 0;
      const horiz = (y === 0 && on(0)) || (y === 4 && on(6)) || (y === 8 && on(3));
      if (horiz) r |= 0b01110;
      if ((y >= 1 && y <= 3 && on(5)) || (y >= 5 && y <= 7 && on(4))) r |= 0b10000;
      if ((y >= 1 && y <= 3 && on(1)) || (y >= 5 && y <= 7 && on(2))) r |= 0b00001;
      rows.push(r);
    }
    return rows;
  });

  // 候選 G：日期用 3x4 小數字 (兩列疊起來剛好 9 列高)
  const TINY_3x4 = [
    ['###', '#.#', '#.#', '###'], ['.#.', '##.', '.#.', '###'], ['##.', '..#', '.#.', '###'], ['###', '.##', '..#', '###'],
    ['#.#', '#.#', '###', '..#'], ['###', '##.', '..#', '##.'], ['#..', '###', '#.#', '###'], ['###', '..#', '.#.', '.#.'],
    ['###', '###', '#.#', '###'], ['###', '#.#', '###', '..#'],
  ].map(rowsOf);

  // 日期 / 星期用 9 列高字型：數字同樣式 A；字母取自 VIPnytt Kortlinje 字型；斜線自訂
  const GLYPHS_9 = {
    A: [62, 99, 99, 99, 127, 99, 99, 99, 99], D: [126, 99, 99, 99, 99, 99, 99, 99, 126], E: [127, 96, 96, 96, 127, 96, 96, 96, 127],
    F: [127, 96, 96, 96, 126, 96, 96, 96, 96], H: [99, 99, 99, 99, 127, 99, 99, 99, 99], I: [63, 12, 12, 12, 12, 12, 12, 12, 63],
    M: [99, 119, 127, 107, 99, 99, 99, 99, 99], N: [99, 115, 115, 123, 107, 111, 103, 103, 99], O: [62, 99, 99, 99, 99, 99, 99, 99, 62],
    R: [126, 99, 99, 99, 126, 120, 108, 102, 99], S: [62, 99, 99, 96, 62, 3, 99, 99, 62], T: [63, 12, 12, 12, 12, 12, 12, 12, 12],
    U: [99, 99, 99, 99, 99, 99, 99, 99, 62], W: [99, 99, 99, 99, 99, 107, 127, 119, 99],
    '/': rowsOf(['....#', '....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....', '#....']),
  };
  const glyph9 = (ch) => {
    if (ch >= '0' && ch <= '9') return KORTLINJE_FONT_7x9[+ch];
    const rows = GLYPHS_9[ch];
    if (!rows) return null;
    let w = 1;
    for (const r of rows) while (r >> w) w++;                 // 寬度 = 最高位元
    return { w, rows };
  };

  const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

  // ---------- 繪圖工具 (超出畫面自動裁切) ----------
  function px(f, x, y) { if (x >= 0 && x < W && y >= 0 && y < H) f[y * W + x] = 1; }
  function blit(f, rows, w, x, y) {
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < w; c++) if (rows[r] & (1 << (w - 1 - c))) px(f, x + c, y + r);
  }
  function colon(f, x, ys) { for (const y of ys) { px(f, x, y); px(f, x + 1, y); } }
  const digits = (n) => [Math.floor(n / 10), n % 10];

  // 9 列高文字置中 (字距 1)
  function textWidth(s) { let w = -1; for (const ch of s) { const g = glyph9(ch); if (g) w += g.w + 1; } return Math.max(0, w); }
  function drawText9(f, s) {
    let x = Math.floor((W - textWidth(s)) / 2);
    for (const ch of s) { const g = glyph9(ch); if (g) { blit(f, g.rows, g.w, x, 0); x += g.w + 1; } }
  }

  // 樣式 A 的時分 (原廠版位置；y 可上下位移給滾動樣式用)
  function drawKortlinjeHHMM(f, h, m, yOf) {
    const [h1, h2] = digits(h), [m1, m2] = digits(m);
    const put = (d, x, y) => { const g = KORTLINJE_FONT_7x9[d]; blit(f, g.rows, g.w, x, y); };
    const y = yOf || (() => 0);
    put(h1, h1 === 1 ? 1 : 0, y(0));
    put(h2, 9, y(1));
    put(m1, m1 === 1 ? 27 : 26, y(2));
    put(m2, 35, y(3));
  }

  // ---------- 時鐘樣式 ----------
  const ROLL_MS = 500, ROLL_STEP_MS = 50;      // 候選 E：換分鐘時 10 步、每步 50ms 捲完 (舊字往上、隔 1 列空白、新字由下)

  const STYLES = [
    { id: 'original', name: '原廠 / VIPnytt', desc: '7×9 雙線加粗字體僅顯示 HH:MM，中央 2×2 大方點冒號恆亮。' },
    { id: 'hybrid', name: '折衷版', desc: '原廠雙線粗胖筆畫 (6×9) HH:MM + 2×2 恆亮粗冒號 + 右下角 3×5 小秒數。' },
    { id: 'big', name: '滿版大字', candidate: 'C', desc: '9×9 加寬粗體數字 (垂直筆畫 3 格) 剛好排滿 42 格寬，中央 2×2 冒號。' },
    { id: 'bar', name: '秒進度條', candidate: 'D', desc: '原廠字型壓成 7×8 佔上方 8 列，最底列隨秒數由左往右填滿，每分鐘歸零。' },
    { id: 'roll', name: '翻牌滾動', candidate: 'E', desc: '原廠版面；換分鐘時有變的數字往上捲走、新數字由下捲入 (0.5 秒)。' },
    { id: 'seg7', name: '七段顯示器', candidate: 'F', desc: '老式電子錶的 5×9 七段數字，顯示 HH:MM:SS，冒號每半秒閃一次。' },
    { id: 'date', name: '時間＋日期', candidate: 'G', desc: '折衷版的 HH:MM，右側以 3×4 小字上下疊出月 / 日。' },
  ];
  const STYLE_IDS = STYLES.map((s) => s.id);

  function render(f, style, t) {
    const { h, m, s } = t, ms = t.ms || 0;
    if (style === 'original') {
      drawKortlinjeHHMM(f, h, m);
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'hybrid') {
      const [h1, h2] = digits(h), [m1, m2] = digits(m), [s1, s2] = digits(s);
      blit(f, KORTLINJE_BOLD_6x9[h1], 6, 1, 0); blit(f, KORTLINJE_BOLD_6x9[h2], 6, 8, 0);
      colon(f, 15, [1, 2, 6, 7]);
      blit(f, KORTLINJE_BOLD_6x9[m1], 6, 18, 0); blit(f, KORTLINJE_BOLD_6x9[m2], 6, 25, 0);
      blit(f, TINY_SECONDS_3x5[s1], 3, 34, 4); blit(f, TINY_SECONDS_3x5[s2], 3, 38, 4);
    } else if (style === 'big') {
      const d = [...digits(h), ...digits(m)];
      [0, 10, 23, 33].forEach((x, i) => blit(f, WIDE_9x9[d[i]], 9, x, 0));
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'bar') {
      const [h1, h2] = digits(h), [m1, m2] = digits(m);
      const put = (dg, x) => { const g = KORTLINJE_7x8[dg]; blit(f, g.rows, g.w, x, 0); };
      put(h1, h1 === 1 ? 1 : 0); put(h2, 9); put(m1, m1 === 1 ? 27 : 26); put(m2, 35);
      colon(f, 20, [1, 2, 5, 6]);
      const fill = Math.floor((s * 1000 + ms) * W / 60000);
      for (let x = 0; x < fill; x++) px(f, x, 8);
    } else if (style === 'roll') {
      const k = s === 0 && ms < ROLL_MS ? Math.floor(ms / ROLL_STEP_MS) + 1 : 0;   // 1..10，0 = 不在捲動
      if (!k) drawKortlinjeHHMM(f, h, m);
      else {
        const pm = m === 0 ? 59 : m - 1, ph = m === 0 ? (h + 23) % 24 : h;     // 上一分鐘
        const cur = [...digits(h), ...digits(m)], prev = [...digits(ph), ...digits(pm)];
        drawKortlinjeHHMM(f, ph, pm, (i) => (cur[i] !== prev[i] ? -k : 0));     // 舊字往上捲走
        drawKortlinjeHHMM(f, h, m, (i) => (cur[i] !== prev[i] ? 10 - k : 99));   // 新字由下捲入 (沒變的位數不重畫)
      }
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'seg7') {
      const d = [...digits(h), ...digits(m), ...digits(s)];
      [1, 7, 15, 21, 29, 35].forEach((x, i) => blit(f, SEG7_5x9[d[i]], 5, x, 0));
      if (ms < 500) for (const x of [13, 27]) { px(f, x, 2); px(f, x, 6); }
    } else if (style === 'date') {
      const [h1, h2] = digits(h), [m1, m2] = digits(m);
      blit(f, KORTLINJE_BOLD_6x9[h1], 6, 0, 0); blit(f, KORTLINJE_BOLD_6x9[h2], 6, 7, 0);
      colon(f, 14, [1, 2, 6, 7]);
      blit(f, KORTLINJE_BOLD_6x9[m1], 6, 17, 0); blit(f, KORTLINJE_BOLD_6x9[m2], 6, 24, 0);
      const [mo1, mo2] = digits(t.month), [d1, d2] = digits(t.day);
      blit(f, TINY_3x4[mo1], 3, 34, 0); blit(f, TINY_3x4[mo2], 3, 38, 0);
      blit(f, TINY_3x4[d1], 3, 34, 5); blit(f, TINY_3x4[d2], 3, 38, 5);
    }
  }

  // 錯過鬧鐘提示的閃爍像素 (無文字)：右上角有空位的樣式畫 3x3 X，其餘點亮冒號中間
  const MISSED_X = [[39, 0], [41, 0], [40, 1], [39, 2], [41, 2]];
  function missedPixels(style) {
    if (style === 'hybrid') return MISSED_X;
    if (style === 'seg7') return [[13, 4], [27, 4]];
    if (style === 'date') return [[14, 4], [15, 4]];
    if (style === 'bar') return [[20, 3], [21, 3]];
    return [[20, 4], [21, 4]];
  }

  // ---------- 日期 / 星期與資訊輪播 ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  function renderDate(f, t) { drawText9(f, `${pad2(t.month)}/${pad2(t.day)}`); }
  function renderWeekday(f, t) { drawText9(f, WEEKDAYS[t.wday]); }

  const INFO_DEFAULT = { enabled: true, clockSec: 50, dateSec: 5, weekdaySec: 5 };

  // localSec = 當地時間的 epoch 秒 (epoch + 時區偏移)，讓輪播對齊整分鐘 (預設 :50 日期、:55 星期)。
  // dismissedCycle：使用者按鍵跳過的輪次編號 (該輪剩下的資訊頁不再出現)。回傳 { page, cycle }。
  function infoPage(cfg, localSec, dismissedCycle) {
    const c = cfg || INFO_DEFAULT;
    const total = c.clockSec + c.dateSec + c.weekdaySec;
    if (!c.enabled || total <= c.clockSec) return { page: 'clock', cycle: -1 };
    const cycle = Math.floor(localSec / total), pos = localSec - cycle * total;
    if (cycle === dismissedCycle || pos < c.clockSec) return { page: 'clock', cycle };
    return { page: pos < c.clockSec + c.dateSec ? 'date' : 'weekday', cycle };
  }

  const api = {
    W, H, STYLES, STYLE_IDS, WEEKDAYS, INFO_DEFAULT, ROLL_MS,
    FONTS: { KORTLINJE_FONT_7x9, KORTLINJE_BOLD_6x9, TINY_SECONDS_3x5, WIDE_9x9, KORTLINJE_7x8, SEG7_5x9, TINY_3x4 },
    render, renderDate, renderWeekday, infoPage, missedPixels, textWidth,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClockFace = api;
})(typeof window !== 'undefined' ? window : globalThis);

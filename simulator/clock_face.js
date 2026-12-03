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

  // 樣式 C：滿版大字 9x9 (垂直筆畫 3 格、上下橫筆 2 列)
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

  // 樣式 D：七段顯示器 5x9 (a 上 / b 右上 / c 右下 / d 下 / e 左下 / f 左上 / g 中)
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

  // 樣式 E：日期用 3x4 小數字 (兩列疊起來剛好 9 列高)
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
    B: [126, 99, 99, 99, 126, 99, 99, 99, 126], C: [62, 99, 99, 96, 96, 96, 99, 99, 62], G: [30, 99, 99, 96, 96, 103, 99, 99, 30],
    J: [15, 6, 6, 6, 6, 6, 102, 102, 60], L: [96, 96, 96, 96, 96, 96, 96, 96, 127], P: [126, 99, 99, 99, 99, 126, 96, 96, 96],
    V: [99, 99, 99, 99, 99, 99, 54, 28, 8], Y: [51, 51, 51, 51, 51, 30, 12, 12, 12],
    ' ': [0, 0, 0, 0, 0, 0, 0, 0, 0],
    '/': rowsOf(['....#', '....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....', '#....']),
    // 天氣 / 室內溫濕度頁用 (2026-12-03)。度數符號用 ASCII 的 '^' 當代號 (韌體字元表一個字元一個 byte)
    '^': rowsOf(['.##.', '#..#', '#..#', '.##.', '....', '....', '....', '....', '....']),
    '%': rowsOf(['##....#', '##...##', '....##.', '...##..', '..##...', '.##....', '##...##', '#....##', '.......']),
    '-': rowsOf(['.....', '.....', '.....', '.....', '#####', '#####', '.....', '.....', '.....']),
  };
  const glyph9 = (ch) => {
    if (ch >= '0' && ch <= '9') return KORTLINJE_FONT_7x9[+ch];
    const rows = GLYPHS_9[ch];
    if (!rows) return null;
    let w = 1;
    for (const r of rows) while (r >> w) w++;                 // 寬度 = 最高位元
    return { w, rows };
  };

  // ---------- 數字字型 (字型與版面分開選；套用在原廠 / 折衷 / 附日期三種版面) ----------
  // 'default' = 各版面原本的字型。字型寬 <= 6、高 9；作者篩選後留細線、粗黑 (2026-11-18)
  const g6 = (pics) => pics.map((p) => { const rows = rowsOf(p); return { w: p[0].length, rows }; });
  const THIN_6x9 = g6([
    ['.####.', '#....#', '#....#', '#....#', '#....#', '#....#', '#....#', '#....#', '.####.'],
    ['..##..', '.#.#..', '...#..', '...#..', '...#..', '...#..', '...#..', '...#..', '.#####'],
    ['.####.', '#....#', '.....#', '....#.', '...#..', '..#...', '.#....', '#.....', '######'],
    ['.####.', '#....#', '.....#', '.....#', '..###.', '.....#', '.....#', '#....#', '.####.'],
    ['....#.', '...##.', '..#.#.', '.#..#.', '#...#.', '######', '....#.', '....#.', '....#.'],
    ['######', '#.....', '#.....', '#####.', '.....#', '.....#', '.....#', '#....#', '.####.'],
    ['.####.', '#.....', '#.....', '#####.', '#....#', '#....#', '#....#', '#....#', '.####.'],
    ['######', '.....#', '.....#', '....#.', '...#..', '...#..', '..#...', '..#...', '..#...'],
    ['.####.', '#....#', '#....#', '#....#', '.####.', '#....#', '#....#', '#....#', '.####.'],
    ['.####.', '#....#', '#....#', '#....#', '.#####', '.....#', '.....#', '.....#', '.####.'],
  ]);
  const HEAVY_6x9 = g6([
    ['######', '######', '##..##', '##..##', '##..##', '##..##', '##..##', '######', '######'],
    ['..##..', '####..', '####..', '..##..', '..##..', '..##..', '..##..', '######', '######'],
    ['######', '######', '....##', '....##', '######', '######', '##....', '######', '######'],
    ['######', '######', '....##', '....##', '..####', '..####', '....##', '######', '######'],
    ['##..##', '##..##', '##..##', '##..##', '######', '######', '....##', '....##', '....##'],
    ['######', '######', '##....', '##....', '######', '######', '....##', '######', '######'],
    ['######', '######', '##....', '##....', '######', '######', '##..##', '######', '######'],
    ['######', '######', '....##', '....##', '...##.', '..##..', '..##..', '..##..', '..##..'],
    ['######', '######', '##..##', '##..##', '######', '######', '##..##', '######', '######'],
    ['######', '######', '##..##', '##..##', '######', '######', '....##', '######', '######'],
  ]);
  const DIGIT_FONTS = [
    { id: 'default', name: '預設', glyphs: null },
    { id: 'thin', name: '細線', glyphs: THIN_6x9 },
    { id: 'heavy', name: '粗黑', glyphs: HEAVY_6x9 },
  ];
  const FONT_STYLES = ['original', 'hybrid', 'date'];
  const fontGlyphs = (id) => { const d = DIGIT_FONTS.find((x) => x.id === id); return d ? d.glyphs : null; };

  // ---------- 中文日期 / 星期字形 (Fusion Pixel 10px 繁體，等寬版) ----------
  // Fusion Pixel Font, Copyright (c) 2022 TakWolf (https://github.com/TakWolf/fusion-pixel-font)，SIL Open Font License 1.1
  // (授權全文見 licenses/OFL-fusion-pixel-font.txt)。10px 繁體漢字來自 BoutiqueBitmap9x9 (OFL-1.1)。
  // 由瀏覽器以字型原生大小轉成點陣 (9 排)；w = 字寬含字距 (半形 5、全形 10)，最左欄為最高位。
  const FP10 = {
    '0': { w: 5, rows: [0, 12, 18, 22, 26, 18, 18, 12, 0] },
    '1': { w: 5, rows: [0, 4, 12, 4, 4, 4, 4, 14, 0] },
    '2': { w: 5, rows: [0, 12, 18, 2, 4, 8, 16, 30, 0] },
    '3': { w: 5, rows: [0, 12, 18, 2, 4, 2, 18, 12, 0] },
    '4': { w: 5, rows: [0, 6, 10, 10, 18, 18, 30, 2, 0] },
    '5': { w: 5, rows: [0, 30, 16, 16, 28, 2, 2, 28, 0] },
    '6': { w: 5, rows: [0, 12, 18, 16, 28, 18, 18, 12, 0] },
    '7': { w: 5, rows: [0, 30, 2, 2, 4, 4, 4, 4, 0] },
    '8': { w: 5, rows: [0, 12, 18, 18, 12, 18, 18, 12, 0] },
    '9': { w: 5, rows: [0, 12, 18, 18, 14, 2, 18, 12, 0] },
    'A': { w: 5, rows: [0, 12, 18, 18, 18, 30, 18, 18, 0] },
    'B': { w: 5, rows: [0, 28, 18, 18, 28, 18, 18, 28, 0] },
    'C': { w: 5, rows: [0, 12, 18, 16, 16, 16, 18, 12, 0] },
    'D': { w: 5, rows: [0, 28, 18, 18, 18, 18, 18, 28, 0] },
    'E': { w: 5, rows: [0, 30, 16, 16, 28, 16, 16, 30, 0] },
    'F': { w: 5, rows: [0, 30, 16, 16, 28, 16, 16, 16, 0] },
    'G': { w: 5, rows: [0, 12, 18, 16, 16, 22, 18, 14, 0] },
    'J': { w: 5, rows: [0, 2, 2, 2, 2, 18, 18, 12, 0] },
    'L': { w: 5, rows: [0, 16, 16, 16, 16, 16, 16, 30, 0] },
    'M': { w: 5, rows: [0, 18, 30, 30, 18, 18, 18, 18, 0] },
    'N': { w: 5, rows: [0, 18, 26, 26, 22, 22, 18, 18, 0] },
    'O': { w: 5, rows: [0, 12, 18, 18, 18, 18, 18, 12, 0] },
    'P': { w: 5, rows: [0, 28, 18, 18, 28, 16, 16, 16, 0] },
    'R': { w: 5, rows: [0, 28, 18, 18, 28, 18, 18, 18, 0] },
    'S': { w: 5, rows: [0, 12, 18, 16, 12, 2, 18, 12, 0] },
    'T': { w: 5, rows: [0, 30, 4, 4, 4, 4, 4, 4, 0] },
    'U': { w: 5, rows: [0, 18, 18, 18, 18, 18, 18, 12, 0] },
    'V': { w: 5, rows: [0, 18, 18, 18, 20, 20, 20, 24, 0] },
    'Y': { w: 5, rows: [0, 18, 18, 10, 10, 4, 4, 4, 0] },
    ' ': { w: 5, rows: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
    '.': { w: 5, rows: [0, 0, 0, 0, 0, 0, 0, 4, 0] },   // 配網成功時捲動 IP 用
    '月': { w: 10, rows: [254, 130, 254, 130, 130, 254, 130, 258, 518] },
    '日': { w: 10, rows: [508, 260, 260, 260, 508, 260, 260, 260, 508] },
    '星': { w: 10, rows: [508, 260, 508, 260, 508, 544, 508, 32, 1022] },
    '期': { w: 10, rows: [350, 1010, 350, 466, 338, 1022, 18, 338, 550] },
    '週': { w: 10, rows: [638, 330, 638, 330, 126, 850, 350, 640, 638] },
    '一': { w: 10, rows: [0, 0, 0, 0, 1022, 0, 0, 0, 0] },
    '二': { w: 10, rows: [0, 508, 0, 0, 0, 0, 0, 1022, 0] },
    '三': { w: 10, rows: [508, 0, 0, 0, 248, 0, 0, 0, 1022] },
    '四': { w: 10, rows: [1022, 594, 594, 594, 594, 654, 770, 514, 1022] },
    '五': { w: 10, rows: [508, 32, 32, 32, 508, 68, 68, 68, 1022] },
    '六': { w: 10, rows: [32, 32, 1022, 0, 0, 132, 132, 258, 514] },
  };
  const fpWidth = (s) => { let w = 0; for (const ch of s) if (FP10[ch]) w += FP10[ch].w; return Math.max(0, w - 1); };
  function drawTextFP(f, s, x0) {
    let x = x0 === undefined ? Math.floor((W - fpWidth(s)) / 2) : x0;   // 沒給 x0 = 置中
    for (const ch of s) { const g = FP10[ch]; if (g) { blit(f, g.rows, g.w, x, 0); x += g.w; } }
  }

  const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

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

  // ---------- 配網熱點畫面 (規格書第五節第 6-1 點；無文字說明，只有圖示與熱點名稱末碼) ----------
  // Wi-Fi 圖示 11x8：最下方的點 + 3 道弧 (由內往外)，放在畫面中央 x = 15、y = 1
  const WIFI_ROWS = [
    ['...........', '...........', '...........', '...........', '...........', '...........', '...........', '.....#.....'],   // 點
    ['...........', '...........', '...........', '...........', '....###....', '...#...#...', '...........', '...........'],   // 第 1 道
    ['...........', '...........', '...#####...', '..#.....#..', '...........', '...........', '...........', '...........'],   // 第 2 道
    ['..#######..', '.#.......#.', '#.........#', '...........', '...........', '...........', '...........', '...........'],   // 第 3 道
  ].map(rowsOf);
  const WIFI_X = 15, WIFI_Y = 1;
  function renderWifi(f, arcs) { for (let k = 0; k <= Math.min(3, arcs); k++) blit(f, WIFI_ROWS[k], 11, WIFI_X, WIFI_Y); }
  function renderText9(f, s) { drawText9(f, s); }
  // 熱點模式：圖示與熱點名稱末 4 碼每 2 秒交替
  function renderSetupAp(f, suffix, ms) { if (Math.floor(ms / 2000) % 2) drawText9(f, suffix); else renderWifi(f, 3); }
  // 連線中：弧線由內往外每 400ms 亮一道
  function renderConnecting(f, ms) { renderWifi(f, Math.floor(ms / 400) % 4); }
  // 連線成功：IP 從右往左捲 2 次 (每欄 50ms)
  const IP_COL_MS = 50;
  const ipPass = (ip) => W + fpWidth(ip) + 1;
  const ipScrollMs = (ip) => 2 * ipPass(ip) * IP_COL_MS;
  function renderIp(f, ip, ms) { drawTextFP(f, ip, W - (Math.floor(ms / IP_COL_MS) % ipPass(ip))); }
  // 連不上而退回熱點時：時鐘照常，每分鐘 :40~:44 改顯示熱點提示 (與日期 / 星期輪播錯開)
  const apHintShows = (localSec) => { const s = ((localSec % 60) + 60) % 60; return s >= 40 && s <= 44; };

  // 樣式 A 的時分 (原廠版位置)
  function drawKortlinjeHHMM(f, h, m) {
    const [h1, h2] = digits(h), [m1, m2] = digits(m);
    const put = (d, x) => { const g = KORTLINJE_FONT_7x9[d]; blit(f, g.rows, g.w, x, 0); };
    put(h1, h1 === 1 ? 1 : 0);
    put(h2, 9);
    put(m1, m1 === 1 ? 27 : 26);
    put(m2, 35);
  }

  // ---------- 時鐘樣式 ----------
  // 已定案 5 種 (2026-11-17 作者從候選中留下滿版大字、七段、時間＋日期；翻牌滾動與秒進度條刪除)
  const STYLES = [
    { id: 'original', name: '原廠 / VIPnytt', desc: '7×9 雙線加粗字體僅顯示 HH:MM，中央 2×2 大方點冒號恆亮。' },
    { id: 'hybrid', name: '折衷版', desc: '原廠雙線粗胖筆畫 (6×9) HH:MM + 2×2 恆亮粗冒號 + 右下角 3×5 小秒數。' },
    { id: 'big', name: '滿版大字', desc: '9×9 加寬粗體數字 (垂直筆畫 3 格) 剛好排滿 42 格寬，中央 2×2 冒號。' },
    { id: 'seg7', name: '七段顯示器', desc: '老式電子錶的 5×9 七段數字，顯示 HH:MM:SS，冒號每半秒閃一次。' },
    { id: 'date', name: '時間＋日期', desc: '折衷版的 HH:MM，右側以 3×4 小字上下疊出月 / 日。' },
  ];
  const STYLE_IDS = STYLES.map((s) => s.id);

  function render(f, style, t, font) {
    const { h, m, s } = t, ms = t.ms || 0;
    const fg = FONT_STYLES.includes(style) ? fontGlyphs(font) : null;
    // 數字：自選字型 (寬 <= 6，在 6 格的位置內置中) 或原本的 6x9 粗體
    const dig = (d, x) => { if (fg) blit(f, fg[d].rows, fg[d].w, x + ((6 - fg[d].w) >> 1), 0); else blit(f, KORTLINJE_BOLD_6x9[d], 6, x, 0); };
    if (style === 'original' && fg) {
      // 原廠版面換字型：6 寬數字以冒號為中心左右對稱 (3、11 | 冒號 20 | 25、33)
      const d = [...digits(h), ...digits(m)];
      [3, 11, 25, 33].forEach((x, i) => dig(d[i], x));
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'original') {
      drawKortlinjeHHMM(f, h, m);
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'hybrid') {
      const [h1, h2] = digits(h), [m1, m2] = digits(m), [s1, s2] = digits(s);
      dig(h1, 1); dig(h2, 8);
      colon(f, 15, [1, 2, 6, 7]);
      dig(m1, 18); dig(m2, 25);
      blit(f, TINY_SECONDS_3x5[s1], 3, 34, 4); blit(f, TINY_SECONDS_3x5[s2], 3, 38, 4);
    } else if (style === 'big') {
      const d = [...digits(h), ...digits(m)];
      [0, 10, 23, 33].forEach((x, i) => blit(f, WIDE_9x9[d[i]], 9, x, 0));
      colon(f, 20, [1, 2, 6, 7]);
    } else if (style === 'seg7') {
      const d = [...digits(h), ...digits(m), ...digits(s)];
      [1, 7, 15, 21, 29, 35].forEach((x, i) => blit(f, SEG7_5x9[d[i]], 5, x, 0));
      if (ms < 500) for (const x of [13, 27]) { px(f, x, 2); px(f, x, 6); }
    } else if (style === 'date') {
      const [h1, h2] = digits(h), [m1, m2] = digits(m);
      dig(h1, 0); dig(h2, 7);
      colon(f, 14, [1, 2, 6, 7]);
      dig(m1, 17); dig(m2, 24);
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
    return [[20, 4], [21, 4]];
  }

  // ---------- 日期 / 星期與資訊輪播 ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  // 日期格式：'num' = 11/17、'en' = NOV 17、'zh' = 11月17日、'enzh' = NOV 17日 (含中文的用 Fusion Pixel 10px 小字)
  const DATE_FORMATS = ['num', 'en', 'zh', 'enzh'];
  const isFP = (fmt) => fmt === 'zh' || fmt === 'enzh' || fmt === 'short';
  function dateText(t, fmt) {
    if (fmt === 'en') return `${MONTHS[t.month - 1]} ${t.day}`;
    if (fmt === 'zh') return `${t.month}月${t.day}日`;
    if (fmt === 'enzh') return `${MONTHS[t.month - 1]} ${t.day}日`;
    return `${pad2(t.month)}/${pad2(t.day)}`;
  }
  const dateWidth = (s) => (/[^\x00-\x7f]/.test(s) ? fpWidth(s) : textWidth(s));
  function renderDate(f, t, fmt) { const s = dateText(t, fmt); if (isFP(fmt)) drawTextFP(f, s); else drawText9(f, s); }
  // 星期格式：'en' = TUE、'zh' = 星期二、'short' = 週二
  const WEEKDAY_FORMATS = ['en', 'zh', 'short'];
  const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
  const weekdayText = (t, fmt) => (fmt === 'zh' ? `星期${WEEKDAYS_ZH[t.wday]}` : fmt === 'short' ? `週${WEEKDAYS_ZH[t.wday]}` : WEEKDAYS[t.wday]);
  function renderWeekday(f, t, fmt) { const s = weekdayText(t, fmt); if (fmt === 'zh' || fmt === 'short') drawTextFP(f, s); else drawText9(f, s); }

  const INFO_DEFAULT = { enabled: true, clockSec: 50, dateSec: 5, weekdaySec: 5, dateFormat: 'num', weekdayFormat: 'en' };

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

  // 主畫面對調：作品當主畫面時，這一秒要不要顯示時間。
  // ---------- SNOOZE 切換資訊頁、天氣、室內溫濕度 (規格書第二節，作者 2026-12-03) ----------
  // 每按一下：日期 → 星期 → 天氣 → 降雨機率 → 室內溫度 → 濕度 → 回時鐘；停在某頁 5 秒沒按就回時鐘
  const MANUAL_PAGES = ['date', 'weekday', 'weather', 'rain', 'indoor', 'humidity'];
  const MANUAL_MS = 5000;
  function createManual() { return { idx: -1, since: 0, until: 0 }; }
  function manualPage(st, ms) { return st.idx >= 0 && ms < st.until ? MANUAL_PAGES[st.idx] : null; }
  function manualKey(st, ms) {
    st.idx = manualPage(st, ms) === null ? 0 : st.idx + 1;
    if (st.idx >= MANUAL_PAGES.length) { st.idx = -1; st.until = 0; return; }
    st.since = ms;
    st.until = ms + MANUAL_MS;
  }

  // 9×9 圖示：天氣 (WMO 代碼)、降雨機率 (傘)、室內 (房子)、濕度 (水滴)
  const ICON9 = {
    sun: ['....#....', '.#.....#.', '...###...', '..#####..', '#.#####.#', '..#####..', '...###...', '.#.....#.', '....#....'],
    moon: ['...####..', '..##.....', '.##......', '##.......', '##.......', '##.......', '.##......', '..##.....', '...####..'],
    partly: ['#.#......', '.###.....', '#####....', '.###.##..', '#.######.', '..######.', '.########', '.########', '.........'],
    cloud: ['.........', '...###...', '..#####..', '.######..', '.#######.', '#########', '#########', '.#######.', '.........'],
    fog: ['.........', '#######..', '.........', '..#######', '.........', '#######..', '.........', '..#######', '.........'],
    rain: ['...###...', '..#####..', '.#######.', '#########', '.#######.', '.........', '.#..#..#.', '#..#..#..', '.........'],
    snow: ['...###...', '..#####..', '.#######.', '#########', '.#######.', '.........', '#..#..#..', '.........', '..#..#..#'],
    thunder: ['...###...', '..#####..', '.#######.', '#########', '.##.####.', '...##....', '..##.....', '...##....', '....#....'],
    umbrella: ['....#....', '..#####..', '.#######.', '#########', '....#....', '....#....', '....#....', '..#.#....', '...#.....'],
    house: ['....#....', '...###...', '..#####..', '.#######.', '#########', '.#.....#.', '.#.##..#.', '.#.##..#.', '.#######.'],
    speaker: ['...#.....', '..##...#.', '####.#..#', '####..#.#', '####..#.#', '####..#.#', '####.#..#', '..##...#.', '...#.....'],
    muted: ['...#.....', '..##.....', '####.#..#', '####..##.', '####..##.', '####.#..#', '####.....', '..##.....', '...#.....'],
    drop: ['....#....', '....#....', '...###...', '..#####..', '..#####..', '.#######.', '.#######.', '..#####..', '...###...'],
  };
  const ICON9_ROWS = Object.fromEntries(Object.entries(ICON9).map(([k, v]) => [k, rowsOf(v)]));
  const WEATHER_ICONS = ['sun', 'moon', 'partly', 'cloud', 'fog', 'rain', 'snow', 'thunder'];
  function weatherIcon(code, isDay) {
    if (code === 0) return isDay ? 'sun' : 'moon';
    if (code === 1 || code === 2) return 'partly';
    if (code === 45 || code === 48) return 'fog';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 95 && code <= 99) return 'thunder';
    return 'cloud';
  }
  const WEATHER_STALE_SEC = 3 * 3600;
  const weatherFresh = (updated, now) => updated > 0 && now - updated <= WEATHER_STALE_SEC;
  // 十分之一度 → 整數 (四捨五入，負數往遠離 0 的方向)
  const roundTenths = (t) => (t >= 0 ? Math.floor((t + 5) / 10) : -Math.floor((-t + 5) / 10));
  // 圖示 + 間隔 2 + 9 列高文字，整組置中
  function iconText(f, icon, s) {
    const total = 9 + 2 + textWidth(s);
    let x = Math.floor((W - total) / 2);
    blit(f, ICON9_ROWS[icon], 9, x, 0);
    x += 11;
    for (const ch of s) { const g = glyph9(ch); if (g) { blit(f, g.rows, g.w, x, 0); x += g.w + 1; } }
  }
  // w = { code, isDay, temp, pop } 或 null (沒有資料)
  function renderWeather(f, w) { iconText(f, w ? weatherIcon(w.code, w.isDay) : 'cloud', w ? `${w.temp}^` : '--^'); }
  function renderRain(f, w) { iconText(f, 'umbrella', w ? `${w.pop}%` : '--%'); }
  // c = { tenthsC, humidity } 或 null (感測器讀不到)
  function renderIndoor(f, c) { iconText(f, 'house', c ? `${roundTenths(c.tenthsC)}^` : '--^'); }
  function renderHumidity(f, c) { iconText(f, 'drop', c ? `${c.humidity}%` : '--%'); }

  // ---------- 全靜音模式 (規格書第二節，作者 2026-12-03)：長按 ALARM 2 秒切換，切換畫面 1.5 秒 ----------
  const HOLD_MS = 2000, SILENT_SHOW_MS = 1500;
  function createHold() { return { down: false, start: 0, fired: false }; }
  function holdDown(st, ms) { st.down = true; st.start = ms; st.fired = false; }
  // 按住中每圈呼叫：剛好按滿 2 秒時回傳 true (只一次)
  function holdTick(st, ms) {
    if (!st.down || st.fired || ms - st.start < HOLD_MS) return false;
    st.fired = true;
    return true;
  }
  // 放開：'short' = 沒按滿 2 秒；'long' = 按滿了但還沒觸發過；null = 已觸發過或根本沒按
  function holdUp(st, ms) {
    if (!st.down) return null;
    st.down = false;
    if (st.fired) return null;
    return ms - st.start >= HOLD_MS ? 'long' : 'short';
  }
  function renderSilent(f, on) { iconText(f, on ? 'muted' : 'speaker', on ? 'OFF' : 'ON'); }

  // interval = 每 everyMin 分鐘 (對齊整點) 顯示 showSec 秒；key = 只在按鍵後顯示到 keyUntil；兩種都會因按鍵顯示
  function mainShowsTime(main, localSec, keyUntil) {
    if (!main || main.mode !== 'work') return true;
    if (localSec < keyUntil) return true;
    return main.timeShow === 'interval' && localSec % (main.everyMin * 60) < main.showSec;
  }

  const api = {
    W, H, STYLES, STYLE_IDS, DIGIT_FONTS, FONT_STYLES, WEEKDAYS, WEEKDAY_FORMATS, FP10, weekdayText, dateWidth, MONTHS, DATE_FORMATS, INFO_DEFAULT,
    FONTS: { KORTLINJE_FONT_7x9, KORTLINJE_BOLD_6x9, TINY_SECONDS_3x5, WIDE_9x9, SEG7_5x9, TINY_3x4 },
    WIFI_ROWS, renderWifi, renderText9, renderSetupAp, renderConnecting, renderIp, ipScrollMs, IP_COL_MS, apHintShows,
    MANUAL_PAGES, MANUAL_MS, createManual, manualPage, manualKey,
    HOLD_MS, SILENT_SHOW_MS, createHold, holdDown, holdTick, holdUp, renderSilent,
    ICON9, WEATHER_ICONS, weatherIcon, weatherFresh, roundTenths, renderWeather, renderRain, renderIndoor, renderHumidity,
    render, renderDate, renderWeekday, dateText, infoPage, mainShowsTime, missedPixels, textWidth, glyph9, GLYPH_CHARS: Object.keys(GLYPHS_9).join(''),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClockFace = api;
})(typeof window !== 'undefined' ? window : globalThis);

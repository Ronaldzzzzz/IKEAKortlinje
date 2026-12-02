# 開發說明

給想修改或參與開發的人。一般使用請看 [README](../README.md)。

* 功能規格（唯一依據、含待辦清單）：[`retro_clock_features_spec.md`](../retro_clock_features_spec.md)
* 版本變更：[`CHANGELOG.md`](../CHANGELOG.md)

## 專案結構

```
├── ikea_clock_modding_guide.md      硬體改裝指南 (材料、接線、燒錄、OTA)
├── retro_clock_features_spec.md     功能規格書 (13 大主題、像素怪獸、軟體架構、延後事項)
├── docs/GALLERY.md                  畫面預覽 (GIF)
├── docs/images/                     教學圖片與示意圖（photos/ = 改裝實拍、gallery/ = 畫面預覽 GIF）
├── CHANGELOG.md                     版本變更
├── CLAUDE.md                        給 AI 協作者的專案約定
├── docs/DEVELOPMENT.md              開發說明 (本文件)
├── LICENSE                          MIT License
├── simulator/
│   ├── index.html                   42×9 模擬器 (所有場景與怪獸的唯一原始碼)
│   ├── firmware_preview.html        韌體播放預覽
│   ├── vipnytt.html, vipnytt/       VIPnytt/Kortlinje 30 個顯示模式的對照移植 (只供參考)
│   ├── clock_face.js                時鐘樣式、日期 / 星期與資訊輪播 (之後韌體逐行移植)
│   ├── interlude.js                 穿插動畫 22 種、自動遊戲與排程 (之後韌體逐行移植)
│   ├── alarm_core.js                鬧鐘排程核心 (韌體 AlarmSchedule.h 逐行移植自此)
│   ├── device_api.js                模擬的時鐘端 API (網頁設定介面使用)
│   ├── webui/index.html             手機設定網頁 (正式介面，之後嵌入韌體)
│   └── tools/                       劇本產生器、韌體資料匯出、JS 測試 (Node.js)
├── firmware/
│   ├── ikea_clock/                  正式韌體：ikea_clock.ino + 標頭檔 (原廠硬體驅動、腳位表、鬧鐘播放引擎、鬧鐘排程、像素怪獸、時鐘畫面、穿插動畫、蜂鳴器、字型)
│   └── hwtest/                      硬體測試韌體 (獨立，不 include 其他檔)
└── tests/host/                      電腦上以假 Arduino 環境跑韌體測試
```

## 開發流程

圖形與動畫只寫在模擬器裡，韌體資料一律由工具匯出：

```bash
node simulator/tools/export_firmware.js   # 鬧鐘主題 → firmware/ikea_clock/AlarmClips.h
node simulator/tools/export_monster.js    # 怪獸圖元 → firmware/ikea_clock/MonsterSprites.h
node simulator/tools/export_display.js    # 時鐘字型、穿插動畫資料表 → firmware/ikea_clock/DisplayData.h
node simulator/tools/export_webui.js      # 設定網頁 (gzip) → firmware/ikea_clock/WebUiGz.h；加 --check 只檢查是否過期
node simulator/tools/export_gallery.js    # 畫面預覽 GIF → docs/images/gallery/ (docs/GALLERY.md 使用)
bash tests/host/run.sh                   # 電腦上跑韌體測試 (假 Arduino 環境)
node simulator/tools/test_alarm_core.js  # 鬧鐘核心測試
node simulator/tools/test_device_api.js  # 時鐘端 API 測試
node simulator/tools/test_clock_face.js   # 時鐘樣式、日期 / 星期輪播
node simulator/tools/test_interlude.js    # 穿插動畫、自動遊戲、排程、作品播放
node simulator/tools/test_pixel_tools.js  # 網頁「畫面」分頁的 GIF 解碼、縮放裁切、黑白化 (測試檔在 tools/fixtures/)
node simulator/tools/test_vipnytt_modes.js  # VIPnytt 模式對照頁
node simulator/tools/check_webui_size.js # 網頁 gzip 大小 (≤ 60 KB)
```

## 在瀏覽器測試模擬器

直接開檔即可。設定網頁由模擬器的「📱 手機尺寸 / 🖥️ 電腦」另開視窗並自動連動；若無法連動，或想直接開 `webui/index.html?sim=1`（以 BroadcastChannel 連動），改用本機伺服器：

```bash
python3 simulator/tools/serve.py   # 開 http://127.0.0.1:8765/（不快取；用 http.server 會被瀏覽器快取住舊版）
```

`simulator/firmware_preview.html` 以與 ESP32 韌體完全相同的規則播放匯出的鬧鐘資料。

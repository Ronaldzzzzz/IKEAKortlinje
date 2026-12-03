# 給 AI 協作者的專案說明

本專案在 AI（Claude Code）輔助下開發，作者會在不同電腦上接續工作。這份檔案記錄每次開工都需要知道的約定；功能細節以規格書為準。

## 溝通
* 一律用**繁體中文**回覆；程式碼、commit 訊息可用英文。

## 先讀哪裡
* `retro_clock_features_spec.md`：功能規格（唯一依據）。第八節「目前進度 / 接下來 / 網頁介面移植到韌體時要處理 / 延後事項」就是待辦清單。
* `CHANGELOG.md`「未發佈」：上次發佈之後做了什麼。
* `docs/DEVELOPMENT.md`：專案結構、匯出工具與測試指令。README 是給一般使用者看的，開發資訊不要寫回 README。
* `ikea_clock_modding_guide.md`：硬體改裝指南（內容來自上游，尚未經實機逐條驗證）。

## 開發約定
* **模擬器是唯一原始碼**：畫面、動畫、規則先寫在 `simulator/`，韌體逐行移植，並用 `tests/host` 在電腦上與模擬器逐步 / 逐像素比對。不要只改韌體。
* 新功能流程：討論定規格 → 寫進規格書 → 模擬器實作（測試先寫）→ 移植韌體 → 跑全部測試 → 在瀏覽器實際操作驗證。
* 工作在 feature 分支進行，完成後合併回 `main`；推上 GitHub 前先問作者。
* 全部測試（合併前都要通過）：
  ```bash
  node simulator/tools/test_alarm_core.js
  node simulator/tools/test_device_api.js
  node simulator/tools/test_clock_face.js
  node simulator/tools/test_interlude.js
  node simulator/tools/test_pixel_tools.js
  node simulator/tools/test_vipnytt_modes.js
  node simulator/tools/check_webui_size.js   # 網頁 gzip ≤ 60 KB
  bash tests/host/run.sh                     # 韌體 vs 模擬器
  ```
* 模擬器在瀏覽器測試：`python3 simulator/tools/serve.py`（不快取，改完重新整理就是新版），開 `http://127.0.0.1:8765/`。

## 版本號
* 韌體版本只寫在 `firmware/ikea_clock/ikea_clock.ino` 的 `FW_VERSION`（設定網頁「更新」與 `/api/system` 顯示）。
* **發佈**（作者說要發佈時）：`CHANGELOG.md` 的「未發佈」改成 `## vX.Y —— 日期（一句話）`、`FW_VERSION` 改成 `vX.Y`、規格書開頭的版本行同步，合併到 `main` 後打 git tag `vX.Y`（推上 GitHub 照樣先問作者）。
* **發佈之後**下一個提交就把 `FW_VERSION` 改成下一版加 `-dev`（例如 `v0.3-dev`），開發中的韌體以編譯時間區分。

## 文件與圖片
* 英文版：`README.en.md`、`ikea_clock_modding_guide.en.md`。改中文版時同步更新英文版（標題錨點要和 README 的連結一致）。規格書與開發文件目前只有中文。
* 文件中的圖片 / 示意圖**不放句子、不放中文**：可以用編號、✗ / ✓、板上印的零件與腳位名稱（`U3`、`R31`、`TOP-KEY`、`VDD`、`D5`…）和單一簡單英文字（`REMOVE`、`KEEP`），說明寫在 Markdown 表格裡（中英文版共用同一張圖）。
* 牽涉硬體操作（拆機、焊接、接線、實機燒錄）時，提醒作者在哪些步驟拍照，並在改裝指南加上 `📷 **待補照片**` 標記。

## 授權
* 專案 MIT。上游 `VIPnytt/Kortlinje` 為 MIT；`kobebeefg/ikea-clock-lab` 原作者已同意其程式碼可在本專案以 MIT 發佈。引用上游程式碼時，在該檔案註明出處與原作者著作權。
* 鬧鐘主題是向經典遊戲致敬的原創點陣演繹，不使用原作素材；怪獸角色全部原創。

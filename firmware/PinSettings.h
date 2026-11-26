#pragma once
/**
 * XIAO ESP32-C6 腳位表 (接線見 ikea_clock_modding_guide.md「三、完整接線對照總表」)
 *
 * 訊號名稱依照 VIPnytt/Kortlinje wiki；上游使用 RP2350，這裡改配到 XIAO ESP32-C6：
 *   正面 11 支腳剛好放下必要訊號，選配的光感測器接背面 MTCK 焊點 (GPIO6)。
 *   按鍵分壓梯需要 ADC → 只能放在 GPIO0~6 (D0~D2 或背面焊點)。
 *   GPIO4 / GPIO5 (背面 MTMS / MTDI) 是開機 strapping 腳，不使用。
 */
#include <stdint.h>

namespace Kortlinje {
// 顯示：3 顆 VK1640 (U1 / U2 / U4)，各一條時脈 + 一條資料
// 左排 D0~D6 依作者實機走線：按鍵、蜂鳴器、U6、CLK3/DA3；右排 D7~D10 = CLK1/DA1、CLK2/DA2
static const uint8_t PIN_SCLK[3] = {17, 20, 23};   // D7, D9, D5  → CLK1, CLK2, CLK3
static const uint8_t PIN_SDA[3]  = {19, 18, 16};   // D8, D10, D6 → DA1,  DA2,  DA3
static const uint8_t PIN_TOP     = 0;              // D0  頂部 4 鍵分壓梯 (ADC)
static const uint8_t PIN_REAR    = 1;              // D1  背面 4 鍵分壓梯 (ADC)
static const uint8_t PIN_BUZZER  = 2;              // D2  蜂鳴器
static const uint8_t PIN_EN      = 21;             // D3  溫濕度 U6 啟用 (輸出；實機 hwtest 確認)
static const uint8_t PIN_PDM     = 22;             // D4  溫濕度 U6 資料 (輸入)
static const uint8_t PIN_LIGHT   = 6;              // 背面 MTCK 焊點，選配：環境光 (輸入)
}  // namespace Kortlinje

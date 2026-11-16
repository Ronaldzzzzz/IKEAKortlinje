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
static const uint8_t PIN_SCLK[3] = {23, 17, 20};   // D5, D7, D9  → CLK1, CLK2, CLK3
static const uint8_t PIN_SDA[3]  = {16, 19, 18};   // D6, D8, D10 → DA1,  DA2,  DA3
static const uint8_t PIN_PDM     = 0;              // D0  溫濕度 U6 資料 (輸入)
static const uint8_t PIN_REAR    = 1;              // D1  背面 4 鍵分壓梯 (ADC)
static const uint8_t PIN_TOP     = 2;              // D2  頂部 4 鍵分壓梯 (ADC)
static const uint8_t PIN_BUZZER  = 21;             // D3  蜂鳴器
static const uint8_t PIN_EN      = 22;             // D4  溫濕度 U6 啟用 (輸出)
static const uint8_t PIN_LIGHT   = 6;              // 背面 MTCK 焊點，選配：環境光 (輸入)
}  // namespace Kortlinje

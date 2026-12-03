# IKEA KORTLINJE Dot-Matrix Alarm Clock: ESP32 Mod Guide

[中文](ikea_clock_modding_guide.md) | **English**

The hardware reverse-engineering data in this guide follows the [wiki](https://github.com/VIPnytt/Kortlinje/wiki) of [`VIPnytt/Kortlinje`](https://github.com/VIPnytt/Kortlinje) (its author has completed the mod, using an RP2350 / Raspberry Pi Pico 2 W), with reference to [`kobebeefg/ikea-clock-lab`](https://github.com/kobebeefg/ikea-clock-lab). This project moves the same wiring to a **Seeed Studio XIAO ESP32-C6**.

For the approach with the fewest wires, see [`Pixel-Propeller/FLYGLINJE`](https://github.com/Pixel-Propeller/FLYGLINJE) (ESP32 DevKit, [wiring notes](https://github.com/Pixel-Propeller/FLYGLINJE/blob/main/docs/wiring.md)): it keeps `U3`, wires the display lines straight to the ESP32, uses an external temperature / humidity module and has no light sensor. How it differs from this guide is covered in step 5, "Level shifter or not?".

> [!IMPORTANT]
> **Hardware verification status**: I have finished soldering my own unit and used the hardware test firmware (`firmware/hwtest/`) to confirm that the display, all 8 buttons, the buzzer, temperature / humidity and Wi-Fi work. The light sensor's pull-up resistor is still to be fitted and verified. In the main firmware, the clock, Wi-Fi setup, alarms, the phone settings page, artworks / tickers and the monster mode already run on the real clock; wireless updates are done and awaiting a check on the clock. Values marked "measured on my unit" are for reference only; batches may differ. I took the photos during the mod; the numbers and labels in them are explained in the table under each photo. For the upstream wiring diagrams, refer directly to the [VIPnytt wiki](https://github.com/VIPnytt/Kortlinje/wiki). For the risks of the mod, see the disclaimer in `README.en.md`.

---

## 1. Goal of the mod

Remove the original controller chip `U3` and let the ESP32 drive all the hardware:
* **42×9 dot matrix and 5 side indicator LEDs** (AM / PM / Alarm 1 / Snooze / Alarm 2), driven by 3 `VK1640` chips with 8 brightness levels.
* **8 physical buttons**: 4 on top (snooze, brightness, switch, alarm) and 4 on the back (settings, alarm, +, −), each group read through one analog voltage-divider line.
* **Buzzer**: alarms and 8-bit sound effects.
* **Indoor temperature and humidity**: read from the sensor chip `U6` already in the clock (digital signal).
* **Ambient light sensor** (optional): dim or turn off the display when it gets dark.
* **Wi-Fi**: automatic time sync, settings page on your phone, and wireless (OTA) updates, so the case never needs opening again.

The ESP32 version **does not support battery backup**: upstream battery backup needs the Pico's `VSYS` power input, which the XIAO has no equivalent for. This guide uses the wiki's "simplified wiring" instead, powered over USB only; after a power cut the clock restarts and sets its time from the network. Remove the AAA batteries from the battery compartment.

---

## 2. Parts and tools (BOM)

### 1. Parts

Parts that are easily damaged or lost during the mod, such as the controller board, the modules and the resistors / capacitors, are worth buying a spare of. Apart from the controller board they are all cheap, so a spare is good insurance against waiting for another order after a mistake. For resistors, consider a large assorted pack: it costs little more and is there whenever you need it.

| Item | Suggested spec / model | Needed | Purpose / notes |
|:--|:--|:-:|:--|
| ~~KORTLINJE~~ | (obviously) | 1 | |
| **Controller board** | **Seeed Studio XIAO ESP32-C6** (the version without soldered headers is best) | 1 | About 21×17.5 mm, fits inside the case; the 11 pins on the front are exactly enough for the required signals, and a pad on the back takes the optional light sensor. **The pins are not 5V tolerant**: one wrong measurement or wire can destroy it. |
| **Level shifter** | **BSS138 bidirectional level shifter module** (often sold as "I2C level converter 3.3V-5V", with 10kΩ pull-ups on board) | 2 of the 4-channel version, or 1 of the 8-channel version | Translates 8 lines between 3.3V and 5V: the 6 display signals plus Enable / Data of the temperature / humidity chip `U6`. **Recommended if step 4 measures a 5V pull-up**; the display lines can also be wired directly, with risks (see step 5). On my unit all 6 display lines measured a pull-up, and all 8 channels are used. |
| **Resistors** | One 10kΩ, one 470kΩ (1/4W) | 1 of each | Light sensor (optional): 470kΩ pull-up and 10kΩ protection (see step 7). If you use dividers instead of the level shifter, you also need 10kΩ / 20kΩ. |
| **Capacitor** | 104 (0.1µF) ceramic capacitor | 1 | Light sensor (optional): filters between `MTCK` and GND so the ADC reading is stable (see step 7). |

<p><img src="docs/images/photos/parts.webp" width="70%"></p>

*My parts: XIAO ESP32-C6, BSS138 level shifters, 10kΩ / 20kΩ resistors, plus 30AWG wire in several colours and solder for the wiring. The 470kΩ resistor and 104 capacitor for the light sensor are not in the photo yet; the table above is authoritative for quantities.*

📷 **Photo to add**: once the 470kΩ resistor and 104 capacitor arrive, retake a full parts photo (per the table above).

### 2. Required tools and supplies (skip the ones you have)

Everyday soldering tools and supplies; use whatever you already have.

**Tools**

| Item | Suggested spec | Notes |
|:--|:--|:--|
| **Temperature-controlled soldering iron** | Fine conical or chisel / knife tip | |
| **Multimeter** | | Measure after every soldering step. |
| **Hand tools** | Precision tweezers, flush cutters, precision Phillips screwdriver, plastic pry tool | |
| **For removing `U3`** (pick one) | Low-melt desoldering alloy (e.g. Chip Quik SMD1), a hobby knife / fine needle, or a hot-air station | Depends on the method chosen in step 3; a hot-air station is not required. One kit of low-melt alloy usually removes several chips. |

**Soldering supplies**

| Item | Suggested spec | Notes |
|:--|:--|:--|
| **Solder wire** | 0.6 mm or 0.8 mm | |
| **Flux** | Paste or pen | Essential for removing chips and soldering fine wires. |
| **Desoldering braid** | 2–3 mm wide | Cleans the pads after removal and removes leftover low-melt alloy. |

**Wiring and mounting**

| Item | Suggested spec | Notes |
|:--|:--|:--|
| **Jumper wire** | **30AWG Kynar (wire-wrap) wire** or **30AWG extra-soft silicone wire**, plus 1–2 extra colours | For jumpers to small pads; flexible, so it is less likely to tear pads off. Different colours help tell the 6 display wires and the button wires apart. |
| **Insulating tape** | **Kapton high-temperature tape** | Holds jumper wires in place and insulates the back of the ESP32. |
| **Heat-shrink tubing** | Small diameter, 1.5–2 mm | Covers splices and resistors spliced into wires to prevent shorts. **Slide it onto the wire before twisting.** |
| **Mounting tape / glue** | Thin double-sided foam tape, hot glue | Foam tape sticks the ESP32 onto the main board (insulate with Kapton first); hot glue secures the jumper joints (see the note in step 5). |

**Other**

| Item | Suggested spec | Notes |
|:--|:--|:--|
| **USB-C cable** | Must be a **data** cable | |
| **USB power adapter** | **5V, at least 1A** | After the mod the clock is powered through its original USB cable; with Wi-Fi plus all LEDs on, a weak adapter may be unstable. |

---

## 3. Complete wiring table

### How the wiring works

The original brain is `U3`, which controls everything else over a few lines. The mod removes `U3` and lets the ESP32 drive **the same lines**:

| Function | How it works | What the ESP32 does |
|:--|:--|:--|
| Display | 3 `VK1640` display chips, 14 columns each, each fed serial data over 2 lines (`CLK` clock, `DA` data) | 6 output pins reproduce the original signals |
| Buttons | Each group of 4 buttons uses different resistors to form a divider, so each button gives its own voltage | 2 analog inputs read the voltage; the ESP32 supplies the 3.3V |
| Buzzer | A transistor on the board drives the buzzer | 1 output pin sends the tone to the transistor |
| Temperature / humidity | `U6` is switched on by Enable and returns readings on Data | 1 output + 1 bidirectional pin |
| Light | A phototransistor changes the voltage with light | 1 analog input |
| Power | 5V from the clock's USB cable | Goes to the XIAO's 5V pin; the XIAO makes its own 3.3V |

The one catch is **the voltage difference**: the main board is a 5V system, the ESP32 runs at 3.3V and its pins are not 5V tolerant. So measure every line first (step 4), then decide between a direct wire, a resistor divider or the level shifter.

### Wiring diagram

My build (display lines and `U6` through level shifters). Points on the clock are on the left, XIAO pins on the right; one straight line is one wire.

<p><img src="docs/images/wiring.svg" width="100%"></p>

| Label in the diagram | Meaning |
|:--|:--|
| `U3-3` – `U3-8`, `U3-19` | Pads left empty after removing `U3`; the number is the pin (steps 5 and 7) |
| `U6 EN` / `U6 DATA` | Pins 9 / 10 of the temperature / humidity chip `U6`; it doesn't matter which is which, the hardware test firmware detects it |
| `A` / `B` | The two 4-channel level shifters; `HV` faces the clock, `LV` faces the XIAO |
| `TOP-KEY` / `POWER P1` + dot | Top / rear button ribbons (soldered to these two pad groups); the number is the pin, the dot is the factory wire colour |
| `BAT+` ✗ | Cut short and insulate; not connected |
| `P1 V` / `P1 G` | Factory programming pads; the XIAO takes 5V and GND from here (step 8) |
| `Q3 B` | Light sensor: base of `Q3`, to `MTCK` on the back of the XIAO through the 470kΩ pull-up, 10kΩ protection resistor and 104 capacitor (step 7) |
| Line colours | Orange = display, purple = temperature / humidity, green = buzzer, blue = button signals, teal = light, red = 5V, pink = 3V3, black = GND; a dot = joined |

Without level shifters, drop `A` / `B` and join each `HV` end directly to the `LV` end with the same number (risks in step 5); `U6 DATA` must not be wired directly, use at least a 10kΩ / 20kΩ divider.

### Wiring table

Signal names and locations follow the wiring diagrams in the [VIPnytt wiki](https://github.com/VIPnytt/Kortlinje/wiki) ("LED panel diagram", "Buttons top / rear diagram", "USB cable diagram"). The firmware pin assignment is in `firmware/ikea_clock/PinSettings.h`.

| Original signal (wiki name) | Location on the clock | XIAO ESP32-C6 | Notes |
|:--|:--|:--|:--|
| `CLK1` / `DA1` | Clock / data of display chip `U1` | **D7** / **D8** | Per step 4: floating → direct connection; **5V pull-up → through the level shifter recommended** (the case on my unit; for the risks of a direct connection see step 5) |
| `CLK2` / `DA2` | Display chip `U2` | **D9** / **D10** | Same as above |
| `CLK3` / `DA3` | Display chip `U4` | **D5** / **D6** | Same as above |
| Buttons top | Top button ribbon **red wire** (pin 2) | **D0** (ADC) | |
| +3.3 V | Top ribbon **black wire**, rear ribbon **blue wire** | **3V3** | The ESP32 powers the button divider lines |
| 0 V | Top ribbon **white wire**, rear ribbon **red wire** | **GND** | |
| Buttons rear | Rear button ribbon (`POWER P1`) **black wire** (pin 2) | **D1** (ADC) | |
| BAT+ | Rear ribbon **white wire** | Not connected | No battery backup; cut short and insulate |
| Buzzer | Buzzer point next to `R31` on the right of the main board (I soldered to empty `U3` pad 19, the same net) | **D2** | Buzzer drive signal |
| Enable | Enable point on the right of the main board (I used one of `U6` pins 9 / 10) | **D3** | Turns on the temperature / humidity chip `U6`; through the level shifter on my unit |
| Data | Data point on the right of the main board (the other of the two pins) | **D4** | Temperature / humidity data; through the level shifter on my unit. If you can't tell Enable from Data, the hardware test firmware detects them |
| Light (optional) | Base of `Q3` (top-left leg on my unit), connected to the phototransistor | **MTCK** pad on the back (GPIO6) | Ambient light; needs an external pull-up, see step 7 |
| Power | Right of `R32` / `R33` | Not connected | Detects USB / battery switching; unused in the ESP32 version. On my unit one end of `R33` reads about 4.05 V and does not change with light: **do not mistake it for the light sensor** |
| VDD +5.0 V | VDD on the right of the main board (where the USB cable's white wire lands, `P2`); or `V` on `P1` (my choice, see step 8) | **5V** | The ESP32 is powered from the clock's USB |
| GND | GND on the right of the main board (where the USB cable's black wire lands); or `G` on `P1` | **GND** | |

> [!CAUTION]
> * The clock's 5V may only go to the XIAO's **5V pin**; connecting it to the **3V3 pin** destroys the ESP32.
> * **The ESP32-C6 pins are not 5V tolerant** (the upstream RP2350 is). Any signal that might carry 5V must be measured before soldering; see step 4. The Data line of `U6` is driven by `U6` itself at close to 5V and must not be wired directly.
> * Plugging in both USB cables needs the right **order** (with the XIAO powered from `P1`, step 8): **first the computer → XIAO USB-C, then the clock's USB**; unplug in reverse, clock's USB first. The XIAO's USB VBUS is tied directly to its 5V pin, so **plugging the computer in while the clock is already powered puts the clock's supply onto the computer's USB port (backfeed)**; my Mac disabled the port and could not see the XIAO. In the right order the computer's voltage is higher and `D46` blocks the clock's side, so nothing flows back. If you power the XIAO from VDD on `P2`, never plug in both.
> * With only the XIAO's USB-C plugged in, power only reaches the `P1` side (`U6`, the level shifters). **The display chips' VDD is on the other side of `D46` and stays unpowered, so the display does not work properly.** Use the clock's USB to test the display.
>   * You may see a **very faint image** on the display. That is not low voltage but "back-powering through the signal lines": the 10kΩ pull-ups on the level shifters' `HV` side go to 5V on `P1` and pull the display lines high; with the display chips unpowered, current flows through their input protection diodes into their VDD and lights the LEDs dimly. It is only a fraction of a mA per line, so a short while (e.g. while flashing) does no harm, but don't leave it like that for long. (My inference, not yet measured: with only the XIAO plugged in, the display VDD after `D44` should be just 1–2V.)
>   * With both plugged in, **unplugging the clock's USB first** gives the same faint image for the same reason; it disappears once the XIAO's USB is unplugged too.
> * **MTMS / MTDI** (GPIO4 / 5) on the back of the XIAO are boot strapping pins; do not use them. D6 / D7 send serial output at boot, so the display may flicker briefly; this is normal.

---

## 4. Step-by-step mod

### Step 1: Open the case

> [!WARNING]
> Opening the case is the first hurdle of this mod: neither upstream guide explains the clip, and pulling the wrong way only makes it tighter. I was stuck for almost 20 minutes. **Read the diagram below before you start, and do not force the left side.**

1. Undo the **2 screws** of the battery cover, lift it and slide it gently to the left to take it off; then undo the **5 screws** around the battery compartment. **Do not lift the back cover yet**; read item 2 first.

   <p><img src="docs/images/photos/s1-battery-cover-screws.webp" width="32%"> <img src="docs/images/photos/s1-cover-hooks.webp" width="32%"> <img src="docs/images/photos/s1-back-screws.webp" width="32%"></p>

   *Image 1: the 2 battery cover screws. Image 2: the two small loops at the right end of the battery cover (red circles). Image 3: the 5 back cover screws (red circles).*

2. Remove the back cover: **first press the left side back into place, then pry outwards from the right**.

   * **How it is held**: the only thing holding the back cover is a **reverse barbed clip on the right** (the VIPnytt wiki lists 2 on the right). A U-shaped loop extends down from the inside of the cover and hooks over a barb on the internal frame. The clip is inside the case near the right side and cannot be seen from outside. The left side has no clip; only the battery spring presses lightly against it, so it opens easily.

   * **Common mistake**: pulling the left side out first. The cover pivots near the clip, the loop is levered against the barb, and the right side only gets tighter until it will not come out at all.

   * **The right way**:
     1. If the left side has already been pulled open, press it **fully back** until the whole cover sits flat.
     2. Insert a flat screwdriver or plastic pry tool into the **right-hand seam** and push the right end of the cover **outwards**. This releases the pressure on the barb correctly and the cover comes free.

   <p><img src="docs/images/case-clip.svg" width="100%"></p>

   *Cross-section diagram, not to scale or exact shape; back cover at the top, front at the bottom.*

   | No. | Description |
   | ---- | ------------------------------------------------------ |
   | 1 | U-shaped loop on the inside of the back cover (blue) |
   | 2 | Reverse barb on the internal frame (red) |
   | 3 | Internal frame |
   | 4 | Left battery spring (presses lightly; no clip) |
   | 5 | Front LED dot matrix |
   | ✗ Left | Pulling the left side first (red arrow): the cover pivots near the red dot, loop 1 is pressed against barb 2 and gets tighter |
   | ✓ Right | **A** press the left side fully back → **B** insert the screwdriver into the right-hand seam and pry the right side outwards; loop 1 slips off barb 2 |

   <p><img src="docs/images/photos/s1-clips-inside.webp" width="70%"></p>

   *The right-hand side once open; the blue boxes are the loop on the cover (top) and the barb on the frame (right).*

   > 📷 **Photo to be added**: the right-hand seam seen from outside and where the screwdriver goes in.

### Step 2: Detach the ribbons and inspect the main board

> [!WARNING]
> **Do not let anything fall into the grid of the case under the main board.** Every time you lift or refit the LED main board, clear away stripped insulation, cut wire ends, bits of tape and solder blobs first. The grid cells are narrow and deep: anything that drops in is very hard, sometimes impossible, to get out, and it can sit in front of an LED and block the light. Cover the grid with paper or tape, and do soldering and wire stripping away from the case.

1. First photograph the colour and position of every wire in the two button ribbons. **Both ribbons must be separated completely from the main board** (keep the ribbons themselves; they are rewired to the XIAO later):

   | Ribbon | Wire colour = signal | Later goes to the XIAO (step 6) |
   |:--|:--|:--|
   | **Top button ribbon** (3 wires) | red = Buttons top (pin 2) / black = +3.3 V / white = 0 V | red → **D0**, black → **3V3**, white → **GND** |
   | **Rear button ribbon** (`POWER P1`, 4 wires) | black = Buttons rear (pin 2) / blue = +3.3 V / red = 0 V / white = BAT+ | black → **D1**, blue → **3V3**, red → **GND**, white cut short and insulated |

   > [!CAUTION]
   > **The colours mean different things in the two ribbons: do not wire by colour!** Red is the signal on the top ribbon but 0 V on the rear one, and black is swapped the same way. A mix-up means the buttons are not read, or can even short 3V3 straight to GND when a button is pressed. Label the wires or take a photo before detaching them, and wire by this table:
   >
   > | Colour | Top (3 wires) | Rear (4 wires) |
   > |:--|:--|:--|
   > | 🔴 Red | **Signal** → D0 | **0 V** → GND |
   > | ⚫ Black | +3.3 V → 3V3 | **Signal** → D1 |
   > | ⚪ White | 0 V → GND | BAT+ → cut short and insulate, **not connected** |
   > | 🔵 Blue | — | +3.3 V → 3V3 |

   Apart from the light sensor, the ribbons and chips on the main board are all **surface-soldered** (onto pads on the board surface; no through-holes and no plug-in connectors), so they can only be desoldered or cut:

   | Method | How | Pros and cons |
   |:--|:--|:--|
   | **A. Desolder** (recommended) | Apply flux to the joint, heat with the iron until the solder is fully molten, then lift the wire gently with tweezers; wipe the leftover solder flat with braid. **Do not pull hard**: surface pads lift off easily under force | Ribbons keep their full length and nothing is left on the main board: the tidiest. They can also be soldered back later |
   | **B. Cut** | Cut close to the main board, leaving the ribbon as long as possible; trim the stubs on the main board flat and insulate them with tape | No heating of the main board, fastest; stubs remain on the main board |

   Both are electrically the same. The key point is that **the whole ribbon (including GND) goes to the ESP32**. The buttons are told apart by voltage level, so taking the divider's supply and ground directly from the ESP32 keeps the readings in step with the ESP32's analog reference and free from interference by other circuits on the main board.

   <p><img src="docs/images/photos/s2-rear-key-desoldered.webp" width="70%"></p>

   *The 4 `POWER P1` pads (shared by the rear buttons and battery power) after desoldering the rear ribbon with option A. `P2` (where the USB cable lands) is on the left; the `B1` – `B5` ribbon on the right stays as it is.*
2. Leave the 5-wire ribbon of the front-right leg (`B1`–`B5`) and the USB cable (white / black / green) **as they are**.
3. Using the wiki's "LED panel diagram", find `U1` / `U2` / `U4` (display chips), `U3` (original controller), `U6` (temperature / humidity), `R31` / `R32` / `R33`, and the Buzzer, Enable, Data, Light, VDD and GND points on the right of the main board.
   <p><img src="docs/images/photos/s2-board-overview.webp" width="70%"></p>

   <p><img src="docs/images/photos/s2-board-left.webp" width="49%"> <img src="docs/images/photos/s2-board-right.webp" width="49%"></p>

   *Red = remove, green = keep, blue = for reference. Top: full view; bottom left: left half; bottom right: right half.*

   | Label | Meaning |
   |:--|:--|
   | `U3 · REMOVE` | Original MCU, removed in step 3 |
   | `TOP-KEY · REMOVE` | Top button ribbon, separated from the board (the ribbon is kept) |
   | `REAR KEY · REMOVE` | Rear button ribbon (`POWER P1`), separated from the board (the ribbon is kept) |
   | `P2 · KEEP` | USB cable (`CC` / `GND` / `VDD`), leave as is |
   | `B1–B5 · KEEP` | 5-wire ribbon of the front-right leg, leave as is |
   | `U1` / `U2` / `U4` | The three `VK1640` display drivers |
   | `U6` | Temperature / humidity chip |
   | `P1 G/DA/CK/V` | Factory programming pads; I take power from `V` / `G` (step 8) |
   | `SDA/SCK` | Programming test pads next to `U6`; **not** Enable / Data, do not solder |
   | `R1/R37` | Display signal resistors of `U1` (step 5) |
   | `R31/Q1` | Buzzer driver area |


### Step 3: Remove the original controller `U3`

`U3` controls the display, the buzzer, the temperature / humidity chip `U6` and the light sensor. For the ESP32 to take over all the hardware, `U3` has to go; if it stays, both would drive the same lines at once, which can damage the chips.

The removed `U3` is not reused, so it does not matter if it breaks; just **protect the pads on the main board**. Through my own lack of experience and skill I tore pads off while removing it (see the photo below), so please don't copy that. Pick one of the following methods depending on your tools; the result is the same:

| Method | Tools needed | Advantages | Watch out |
|:--|:--|:--|:--|
| **A. Low-melt alloy** (no hot air, recommended) | Iron, low-melt desoldering alloy (e.g. Chip Quik), flux | Cleanest result; mixed with the existing solder, the low-melt alloy stays liquid for a long time so a whole row of pins can be kept molten at once | The alloy must be bought separately; clean all of it off afterwards |
| **B. Solder bridge drag** | Iron (chisel/knife tip is best), solder, flux | No extra materials | Flood a whole row of pins with solder so it forms one bead, drag the iron back and forth so the row melts together, then gently lift that side with tweezers; alternate between the two sides |
| **C. Lift pin by pin** (the wiki's method) | Iron, flux, fine needle or tweezers | Fewest tools | Heat one pin at a time and lever it up; slowest, and with many pins it is easy to pull up a pad |
| **D. Hot air** | Hot-air station, flux | Fastest | Heats nearby parts too; protect the surroundings with Kapton tape or aluminium foil |
| **E. Cut the pins** | Hobby knife or very fine flush cutters, iron | Least likely to damage pads | Cut every pin along the chip body, remove the body, then flick the remaining pin stubs off one by one with the iron; keep the blade off the board traces |

Common steps:

1. Apply flux to the pins first, then remove `U3` with the chosen method. **Do not yank it**: pulling before the solder is fully molten tears the pads off with it.

2. Remove leftover solder with braid, and check with the multimeter that neighbouring pads are not shorted.
   <p><img src="docs/images/photos/s3-u3-removed.webp" width="49%"> <img src="docs/images/photos/s3-u3-lifted-pads.webp" width="49%"></p>

   *Left: the `U3` pads after removal and cleaning (crystal `Y1` above, `C51` and `C52` to the upper left, `C49` to the lower right). Right: pads I tore up while removing it.*

   | Label | Meaning |
   |:--|:--|
   | `PIN 1` | Pin 1: leftmost pin of the bottom row, on the notch side of the silkscreen |
   | `PIN 24 · LIFTED`, `PIN 12 · LIFTED` | The pads of pins 24 and 12 were torn up. These are `U3`'s own power pins; since `U3` is no longer used, this does no harm |
   | `C51 · CUT`, `C49 · CUT` | The lifted copper broke the traces to decoupling capacitors `C51` / `C49`; clean away any copper debris and check that neither capacitor is shorted |

> [!NOTE]
> **Can I keep `U3`?** kobebeefg's approach keeps `U3` and only removes 6 resistors to cut the display signals, and cuts the button and buzzer wires. That gives you display, buttons and sound, but **temperature / humidity and the light sensor cannot be used** (`U3` still controls those lines, so the ESP32 cannot be connected to them), and the buzzer is driven directly by the ESP32 instead. This guide wants to keep temperature / humidity and the light sensor, so it removes `U3`.

### Step 4: Power-on measurements (before soldering the ESP32, required)

The ESP32-C6 pins are not 5V tolerant, so check the voltages on the main board before soldering it on. With `U3` removed and the ESP32 not yet connected, power the clock through its original USB cable, clip the black probe to `GND` on `P2`, measure the numbered points in the photo and compare with my values:

<p><img src="docs/images/photos/s4-measure-points.webp" width="70%"></p>

| No. | Measurement point | My value | What it means |
|:-:|:--|:--|:--|
| 1 | `VDD` on `P2` | 5.03 V | Main board supply is fine |
| 2–4 | The two resistors next to each display driver: `R1` / `R37` for `U1`, `R4` / `R12` for `U2`, `R77` / `R78` for `U4` (measure both ends, note the higher value) | All 6 at 4.82 V | The display lines have 5V pull-ups → level shifter recommended (step 5) |
| 5 | `SDA` / `SCK` next to `U6` | 0 V | `U6` not enabled yet, normal; **do not solder** to these |
| 6 | One end of `R32` / `R33` | 4.05 V, unchanged by light | The Power line, not the light sensor; **not connected** |
| — | Light (base of `Q3`, see step 7) | 0–0.55 V, drifting slightly with light | No bias once `U3` is gone, normal; powered from the ESP32 instead (step 7) |

Unplug the USB cable afterwards and continue.

> [!WARNING]
> **If your readings are far from the table, stop and check before soldering the ESP32:**
> * `VDD` clearly below 5V: try another USB cable or power adapter, and make sure the black probe is on `GND`.
> * Any point above `VDD`: the measurement is wrong; recheck the probe position and the meter range.
> * Display lines near 0V: your unit may have no pull-ups and can be wired directly (step 5); but first make sure you measured the two ends of the resistor and the probe did not touch a neighbouring part.
> * The light point changes a lot with light and goes above 3.3V: your light circuit differs from mine; use a divider (10kΩ in series, 20kΩ to ground) before connecting the ESP32.

### Step 5: Solder the 6 display signal wires

1. Pre-tin the 30AWG wire and cut pieces of about 8–10 cm.
2. Choose where to solder. `U3` used to send the signals to the display chips through 6 small resistors (kobebeefg's data: `R1` / `R37` next to `U1`, `R4` / `R12` next to `U2`, `R77` / `R78` next to `U4`). With `U3` gone, pick one of these points:

   | Point | Notes |
   |:--|:--|
   | **A. The end of the resistor towards `U3`** (recommended) | The resistor stays in the line and helps suppress ringing caused by the long thin jumpers |
   | **B. Remove the resistor and solder to the pad towards the display chip** (kobebeefg's method) | The exposed pad is easier to solder; without the resistor, keep the jumpers as short as possible |
   | **C. The empty `U3` pads** | You need the wiki to work out which pins; small pads at fine pitch, the hardest to solder |

   **Before soldering, use the multimeter's continuity beeper to check that each point really connects to the CLK / DIN pin of the right chip**, and compare with the wiki's "LED panel diagram". Measure with the power off: one end of each resistor connects to a display chip (the other goes towards `U3`); if it reaches the chip's **pin 8 (`SCLK`) it is CLK, pin 7 (`DIN`) it is DA** (`VK1640` datasheet; pin 1 is the corner with the dot / notch). If the resistor is so small that both ends beep, use the resistance range: the end reading close to 0 Ω is the chip side.

   > [!NOTE]
   > **Measured on my unit** (for reference only): on all 6 resistors the **left end goes to the display chip and the right end towards `U3`**, so you can solder to the right end; I ended up soldering directly to the empty `U3` pads 3–8 (same nets, but fine pitch: bridges are easy and the pads lift easily). `U3` pin 1 is the leftmost pad of the lower row on the notch side; the lower row runs 1–12 from left to right.
   >
   > | Resistor | Chip pin | Right end to `U3` | Signal | XIAO |
   > |:--|:--|:--|:--|:--|
   > | `R1` | `U1` pin 8 | pin 3 | `CLK1` | D7 |
   > | `R37` | `U1` pin 7 | pin 4 | `DA1` | D8 |
   > | `R4` | `U2` pin 8 | pin 5 | `CLK2` | D9 |
   > | `R12` | `U2` pin 7 | pin 6 | `DA2` | D10 |
   > | `R77` | `U4` pin 8 | pin 7 | `CLK3` | D5 |
   > | `R78` | `U4` pin 7 | pin 8 | `DA3` | D6 |
3. Secure the wires right after soldering so nothing pulls on the joints. With hot glue: first wipe the flux residue off with isopropyl alcohol and warm the board with a hair dryer; the glue must reach the board surface, and add a second anchor 2–3 cm away. The first time, I did not clean off the flux, the glue never bonded to the board, and one tug pulled a wire off together with its joint.
4. If step 4 measured them floating → connect them directly to the XIAO (pins in the wiring table). **If it measured a 5V pull-up → it is recommended to connect them to the `HV` side of the level shifter, and the shifter's `LV` side to the XIAO** (see "Level shifters" below); a direct connection also works, with the risks below.

   > [!WARNING]
   > **Level shifter or not?**
   >
   > [kobebeefg](https://github.com/kobebeefg/ikea-clock-lab/blob/main/tutorial/README.md) (the same XIAO ESP32-C6 as this project) and [FLYGLINJE](https://github.com/Pixel-Propeller/FLYGLINJE/blob/main/docs/wiring.md) (ESP32 DevKit) both work **without level shifters**: they remove `R1` / `R37` / `R4` / `R12` / `R77` / `R78`, solder the wire to the pad on the display-chip side of each resistor (the left-hand pad in kobebeefg's photo) and run it to the ESP32. Upstream VIPnytt uses an RP2350, and its wiki says the display lines and Data need "5 V tolerant" GPIO pins, so it needs no shifter either.
   >
   > | | Through level shifters (this guide) | Direct |
   > |:--|:--|:--|
   > | Parts / effort | 2 extra modules, about 20 more wires | Minimal |
   > | 5V pull-up | The shifter isolates it; the ESP32 pins only see 3.3V | The pull-up current flows through the ESP32 pin's internal protection diode into 3.3V. With a weak pull-up the current is tiny and **usually causes no immediate damage**, but it is outside the ESP32 spec, and long-term wear is not guaranteed |
   > | Is the high level high enough? | The shifter outputs the main board's voltage | `VK1640` needs about 0.7 × its supply voltage to see a high: about 3.5V at 5V, and the ESP32 only outputs 3.3V, **slightly below the threshold**. It usually works, but may glitch occasionally at some temperatures or with some batches |
   > | Tested by me | ✅ Works | Not tried |
   >
   > * If you wire directly, use **pad option B** (remove the resistor, solder on the chip side) and follow FLYGLINJE: after soldering each wire, check with a meter that it is **not** connected to `VDD` or `GND` on `P2`.
   > * The 5V pull-up is not necessarily on the chip side: if it sits on the `U3` side of the resistor, removing the resistor disconnects it too. After soldering and before connecting the ESP32, measure the line against GND again: near 0V means no 5V pull-up to worry about.
   > * This choice applies only to the 6 display lines (the ESP32 only outputs on them). Data from the temperature / humidity chip `U6` is driven by `U6` itself at about 4.7V and **must not be wired directly**: use at least a 10kΩ / 20kΩ divider, or keep one shifter for Enable / Data. FLYGLINJE avoids this by using an external 3.3V sensor module instead.
   > * The display chips are supplied after `D44` (my display lines measured about 4.8V), regardless of where the XIAO takes its power. kobebeefg actually ran into **display flicker** and replaced `D44` with a `1N5408`, which drops more voltage; with the display chips at about 4.3V (threshold about 3.0V) the flicker stopped. FLYGLINJE suggests the same swap if the display flickers. That is exactly what a 3.3V signal sitting on the threshold looks like. When wiring directly, try it first and swap `D44` if it flickers.

   **Level shifters** (I used two 4-channel modules: A for displays 1 and 2, B for display 3 and `U6`):

   | Module pin | Module A | Module B |
   |:--|:--|:--|
   | `HV1` / `LV1` | `CLK1` ↔ D7 | `CLK3` ↔ D5 |
   | `HV2` / `LV2` | `DA1` ↔ D8 | `DA3` ↔ D6 |
   | `HV3` / `LV3` | `CLK2` ↔ D9 | Enable ↔ D3 |
   | `HV4` / `LV4` | `DA2` ↔ D10 | Data ↔ D4 |
   | `HV` | Main board 5V (`V` on `P1`) | Daisy-chained from `HV` on A |
   | `LV` | Daisy-chained from `LV` on B | XIAO **3V3** |
   | `GND` (both sides) | Main board GND | Daisy-chained from `GND` on A |

   Solder from far to near: module A → module B → XIAO. Insert all of a module's wires from the component side, flip once, solder them all, then trim. The power wires (5V, GND) can use thicker wire, daisy-chained main board → A → B → XIAO.
   <p><img src="docs/images/photos/s5-u3-pins.webp" width="70%"></p>

   *Pins 3 – 8 of `U3`'s bottom row are `CLK1`, `DA1`, `CLK2`, `DA2`, `CLK3`, `DA3` in order.*

   <p><img src="docs/images/photos/s5-u3-wires.webp" width="49%"> <img src="docs/images/photos/s5-u3-glued.webp" width="49%"></p>

   *Left: 6 wires soldered to `U3` pins 3 – 8 (yellow = CLK, white = DA). Right: secured with hot glue. Check again afterwards that adjacent pins are not shorted. Note: I left too much bare wire exposed on these joints; make sure yours are properly insulated.*

   <p><img src="docs/images/photos/s5-shifter.webp" width="49%"> <img src="docs/images/photos/s5-shifter-a-hv.webp" width="49%"></p>

   <p><img src="docs/images/photos/s5-shifter-a-done.webp" width="49%"> <img src="docs/images/photos/s5-shifter-b-done.webp" width="49%"></p>

   *Top left: the level shifter; no header pins, wires go straight into the holes. Top right: board A, `HV` side. Bottom left: board A done. Bottom right: board B done (red `HV3` / `HV4` wires go to `U6`). The table above is authoritative for the connections.*

### Step 6: Button ribbons

1. **Top ribbon**: red → **D0**, black → **3V3**, white → **GND**.
2. **Rear ribbon** (`POWER P1`): black → **D1**, blue → **3V3**, red → **GND**; cut the white wire (BAT+) short and insulate it.
3. If the ribbons are too short, extend them with thin wire and cover each splice with heat-shrink. When extending, you can switch to "red = 3V3, black = GND, white = signal" so the colours are harder to misread later (my approach).
4. The 3V3 and GND wires of both ribbons don't all need to fit into the XIAO's holes: twist and solder the 3V3 wires together, do the same for GND, and run one wire from each splice to the XIAO, so every hole takes just one wire.
5. Leave the rear button wires until last: they are short, and the space gets tight once the back cover is in place.

> [!NOTE]
> **Measured on my unit** (hardware test firmware readings, idle about 3297 mV): both groups follow the ratios 0, 1/2, 2/3, 3/4, matching upstream.
>
> | Buttons | mV |
> |:--|:--|
> | Top, left to right | 0, 2190, 2470, 1640 |
> | Rear: top-left, top-right, bottom-left, bottom-right | 0, 1640, 2187, 2470 |
>
> While Wi-Fi transmits, the readings jump by about ±300 mV, so the firmware must sample several times and debounce. Measuring the button boards with the multimeter's resistance range is not accurate; trust the firmware readings.

   <p><img src="docs/images/photos/s6-rear-key-extend.webp" width="49%"> <img src="docs/images/photos/s6-3v3-splice.webp" width="49%"></p>

   <p><img src="docs/images/photos/s6-gnd-twist.webp" width="49%"> <img src="docs/images/photos/s6-gnd-done.webp" width="49%"></p>

   *Top left: rear ribbon extended; the white wire (BAT+) is cut and wrapped in Kapton. Top right: the 3V3 splice under heat shrink, with one red lead to the XIAO; the resistor in the photo is the light sensor pull-up (step 7), so ignore it if you are not fitting the light sensor. Bottom left: the GND splice (black wires from board B, top and rear plus one lead), soldered but not yet shrunk. Bottom right: heat shrink done.*

### Step 7: Buzzer, temperature / humidity, light sensor

1. Buzzer point → **D2**. This point goes to the transistor on the main board that drives the buzzer, and the transistor supplies the buzzer current. This guide keeps that transistor, so the ESP32 only sends the signal and never drives the buzzer directly, which keeps the load on its pin minimal.
2. Enable point → **D3**; Data point → **D4**. I route them through level shifter B (see step 5); without a shifter, use at least a 10kΩ / 20kΩ divider. It doesn't matter if you can't tell which wire is which: the hardware test firmware detects it and prints the result.
3. (Optional) Light point → **MTCK** pad on the back of the XIAO. The back pads are tiny; tin them before soldering the fine wire, then tape the wire down with Kapton so a tug cannot rip the pad off.

   On my unit the light sensor is a **phototransistor** (it conducts in one direction only), connected between the base of `Q3` and GND. `U3` used to bias it; with `U3` removed, the ESP32 has to power it:

   ```
   XIAO 3V3 ──[470kΩ]──┬── Light (base of Q3)
                       └──[10kΩ]──┬── XIAO MTCK
                                  └──[104]── GND
   ```

   * The 470kΩ is the pull-up. In light the phototransistor conducts and pulls the voltage down; in the dark the base of `Q3` clamps it at about 0.6V. The firmware reads it with the lowest ADC range (0 dB).
   * The 10kΩ is protection: it limits the current into the ESP32.
   * The 104 (0.1µF) capacitor sits between `MTCK` and GND: with such a large pull-up, the ADC sampling easily disturbs the voltage, and the capacitor keeps the reading stable. **Not yet verified on my unit.**
   * **The pull-up must not be too small**: I first used 10kΩ, and in light the phototransistor (about 30kΩ) could not pull it down, so the reading stayed at 0.6V. With no pull-up the point floats: about 0V in light, random readings in the dark (even negative when touched).
   * The phototransistor measured on my unit (meter on the 2MΩ range, red probe on the base): about 1.2MΩ dark, about 30kΩ lit; `OL` with the probes swapped.
   * The 470kΩ value is calculated from those readings and **has not yet been verified on my unit**; expect about 0.6V dark and about 0.2V lit.
   <p><img src="docs/images/photos/s7-buzzer-u3-19.webp" width="49%"> <img src="docs/images/photos/s7-u6-wires.webp" width="49%"></p>

   *Left: the yellow Buzzer wire soldered straight to the empty `U3` pad 19 (connected to the left end of `R31`). Right: red wires on `U6` pins 9 and 10 (Enable / Data); afterwards check that 9-10 and 10-11 are not shorted.*

   <p><img src="docs/images/photos/s7-u6-test-pads.webp" width="49%"> <img src="docs/images/photos/s7-light-q3.webp" width="49%"></p>

   *Left: `U6` and the `SDA` / `SCK` / `CLK` / `VPP` programming pads next to it (do not solder). Right: the yellow light sensor wire on the top-left leg (base) of `Q3`.*

   <p><img src="docs/images/photos/s7-light-splice.webp" width="49%"> <img src="docs/images/photos/s7-xiao-mtck.webp" width="49%"></p>

   *Left: the light sensor splice, with the pull-up and protection resistors in line and bare leads insulated with Kapton (the pull-up in the photo is still 10kΩ; it changes to 470kΩ). Right: back of the XIAO, the thin white wire on the `MTCK` pad (between the `3V3` and `GND` pads).*

### Step 8: Power

1. Main board 5V → XIAO **5V**; GND → XIAO **GND**. Pick one supply point:

   | Supply point | Voltage | Notes |
   |:--|:--|:--|
   | **`V` / `G` on `P1`** (my choice) | About 4.3–4.7 V | After `D46`, so with the XIAO's USB plugged in, power cannot flow back into the clock's USB. With the whole display at full brightness plus Wi-Fi scanning, I measured about 4.0V on the XIAO's 5V pin; it kept running without resetting |
   | VDD (`P2`, where the USB cable's white wire lands) | About 5 V | Higher voltage; but with both USB cables plugged in, the XIAO's USB is tied directly to the clock's USB power, **so do not plug in both** |

   Connect the level shifters' `HV` to the same supply point, so their high level matches the display chips.
2. Place the XIAO on the main board (I put it between the top right of `U3` and the top left of `U6`): insulate with Kapton first, then fix it with double-sided foam tape. Point the antenna end outwards and keep the USB-C port reachable.
3. Before powering up, use the multimeter's continuity beeper to check that 5V, 3V3 and GND are not connected to each other and that neighbouring pins have no solder bridges.
   <p><img src="docs/images/photos/s8-p1.webp" width="49%"> <img src="docs/images/photos/s8-board-glued.webp" width="49%"></p>

   *Left: `G` (black) and `V` (brown) on `P1`. Solid-core wire takes solder poorly: tin it first and raise the temperature; my first `V` joint was cold and had to be redone; this photo shows what not to do. Right: every joint on the main board covered in hot glue.*

   <p><img src="docs/images/photos/s8-xiao-left.webp" width="49%"> <img src="docs/images/photos/s8-xiao-right.webp" width="49%"></p>

   *Both rows of the XIAO wired. Left row: `D0` top buttons, `D1` rear buttons, `D2` Buzzer, `D3` / `D4` `U6`, `D5` / `D6` display 3. Right row: `5V`, `GND`, `3V3`, `D7` – `D10` displays 1 and 2. The wiring table is authoritative.*

   <p><img src="docs/images/photos/s8-board-mounted.webp" width="49%"> <img src="docs/images/photos/s8-cover-clearance.webp" width="49%"></p>

   *Left: the main board screwed back into the case; the wire bundle on the left gets tucked in later. Right: the back cover has posts on the inside; before placing the shifters and XIAO, press some modelling clay where they will go to check that nothing gets squeezed.*

   <p><img src="docs/images/photos/s8-battery-bay.webp" width="70%"></p>

   *The opening into the battery compartment is small, so the shifters and XIAO may not fit in there; the XIAO's wires are also soldered in from the top, so there may not be enough height either. For now I've placed the shifters and XIAO on the main board layer, because I don't want to cut the case yet; if I later decide to enlarge the opening, the battery compartment is an option.*

---

## 5. Flashing and first Wi-Fi setup

```mermaid
flowchart TD
    A["Install Arduino IDE"] --> B["Install the ESP32 board package"]
    B --> C["Set up the custom partitions.csv"]
    C --> T["Flash the hwtest firmware, test on the clock's USB power"]
    T --> D["Flash ikea_clock.ino over USB"]
    D --> H["Insulate and close the case"]
    H --> I["Connect the phone to hotspot IKEA-Clock-XXXX"]
    I --> J["Everyday use: settings from a phone / computer browser"]
```

### 1. Arduino IDE setup

1. Install the latest Arduino IDE.
2. Add the ESP32 board URL `https://espressif.github.io/arduino-esp32/package_esp32_index.json` in Preferences, and install **ESP32 by Espressif Systems** from the Boards Manager (I use 4.0.0; 3.x is untested).
3. Select the board: `XIAO_ESP32C6`.
4. No extra libraries are needed; everything used ships with the ESP32 board package.

You can also skip the IDE and use the command-line `arduino-cli` (macOS: `brew install arduino-cli`):

```bash
arduino-cli config add board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index && arduino-cli core install esp32:esp32
arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32C6 firmware/hwtest
arduino-cli upload  --fqbn esp32:esp32:XIAO_ESP32C6 -p /dev/cu.usbmodemXXXX firmware/hwtest
```

### 2. Custom partition table (important)

The project includes fonts, the web UI and the alarm animations, which are larger than the default partition allows, so a custom partition scheme is required. The partition table is already in `firmware/ikea_clock/partitions.csv` (two 1728 KB firmware slots for wireless updates and a 576 KB file area for artworks and tickers), and Arduino uses it automatically; the IDE only needs to know the firmware size limit:

* Run the Python script that comes with the project:

  ```bash
  python3 firmware/setup_ide_partition.py
  ```
* Reopen Arduino IDE and select under **Tools → Partition Scheme**:
  `IKEA Clock (2 x 1728 KB OTA)`.

> [!NOTE]
> When updating from the old partition layout (2 x 1920 KB), the file area is formatted automatically on the first boot. Wi-Fi, alarms and settings are stored in a separate area and are kept.

### 3. Hardware test firmware

After soldering, flash `firmware/hwtest/hwtest.ino` first. It needs no Wi-Fi credentials and shows its results on the clock's display; with the XIAO's USB plugged in it also prints them over serial (115200).

1. Connect the XIAO to the computer with USB-C and flash `hwtest`. With only the XIAO's USB plugged in the display stays dark (see the note below the wiring table), but the serial output shows the buttons, temperature / humidity and Wi-Fi scan results.
2. Then plug in the clock's USB (order as in the note below the wiring table: computer first, clock second), so you can watch the display and read serial together. Boot self-test: left, middle and right sections fully lit for 3 seconds each → whole display lit → two beeps.
3. Three screens then rotate automatically:

   | Screen | Time | Contents |
   |:--|:--|:--|
   | MON | 40 s | Left = top buttons in mV, right = rear buttons in mV; a button press beeps. Three blocks at the bottom: left = last reset was a brownout, middle = temperature / humidity read OK, right = a button is pressed |
   | LOAD | 30 s | Whole display at full brightness + continuous Wi-Fi scanning (maximum load). Measure the XIAO's 5V pin now; it should stay at 3.9V or above |
   | U6 | 10 s | Left = temperature (0.1°C, `0250` = 25.0°C), right = humidity %; `----` if no reading |

   If the voltage drops too far during LOAD and the XIAO resets, the next boot adds a long beep and the bottom-left block on MON lights up.

> [!NOTE]
> **Measured on my unit**: all three display sections work; the buzzer works and stays quiet at boot; temperature / humidity 25.0°C / 67%; during LOAD the XIAO's 5V pin read about 4.0V without resetting, and `D43`, `D46` and `P1` stayed cool; with the case open, Wi-Fi found 7–16 networks. Button readings are in step 6.

> 📷 **Photo to be added**: the self-test with each section lit, the whole display lit, and the MON screen.

### 4. Main firmware

1. Connect the XIAO ESP32-C6 to the computer with a USB-C cable (to have the clock's USB in as well, plug the computer in first and the clock second; see the note below the wiring table).
2. Open `firmware/ikea_clock/ikea_clock.ino` and click Upload (in Arduino IDE pick the partition scheme "IKEA Clock (2 x 1728 KB OTA)"; command line: `arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32C6 --build-property upload.maximum_size=1769472 firmware/ikea_clock`, upload as above). Done so far: clock face and styles, buttons, buzzer, temperature / humidity, Wi-Fi setup hotspot and NTP time sync, alarms (with themed animations, snooze and the missed-alarm hint), interlude animations, the phone settings page, artworks and tickers, the monster mode (press the top `ALARM` button on the clock to enter it; press any rear button or leave it idle for 60 seconds to return to the clock), wireless updates, weather / indoor climate (press the top `SNOOZE` button to switch pages), and silent mode (hold the top `ALARM` button for 2 seconds).
3. Plug in the clock's USB and check the clock face, all 8 buttons and the temperature / humidity.

### 5. First Wi-Fi setup and everyday use

1. Once everything works, tidy the wires inside, make sure every bare wire end and resistor lead is insulated, and screw the case back together.

   > 📷 **Photo to be added**: where the ESP32 sits in the case and how the wires run; a final full view before closing.
2. Connect your phone to the Wi-Fi hotspot `IKEA-Clock-XXXX` created by the clock (`XXXX` matches the 4 characters the clock shows, alternating with a Wi-Fi icon).
3. Most phones open the setup page automatically; if not, open `http://192.168.4.1/`. Pick your home 2.4GHz Wi-Fi from the list, enter the password and tap Connect.
4. Once connected, the clock scrolls its IP address across the screen (for example `192.168.1.23`) and sets its time automatically. Switch your phone back to your home Wi-Fi; from then on, open it from your phone or computer at:
   `http://ikea-pixel-clock.local/` (if some Android phones can't open it, use the IP shown on the clock)
5. The first time you open the settings page from a phone or computer, enter the 6-digit code shown on the clock to pair.
6. **Wireless (OTA) updates**: after the first USB-C flash, updates can go over Wi-Fi:
   1. Export the compiled firmware on your computer: in Arduino IDE choose **Sketch → Export Compiled Binary** and find `ikea_clock.ino.bin` in the sketch folder's `build/`; on the command line, add `--output-dir build` to the compile command.
   2. Open the clock's settings page on your phone or computer → **Update** tab → choose `ikea_clock.ino.bin` → **Start update**.
   3. The upload takes about 20 seconds (progress bar). After verification the clock restarts by itself, and the page shows the new build time. The clock face pauses during the upload; that is normal.
   4. If the file is wrong, the upload is interrupted or writing fails, the clock keeps running the current version and the page shows why. Updates are refused while an alarm is ringing.
   * Pick `ikea_clock.ino.bin` only; files with `merged`, `bootloader` or `partitions` in the name are for USB flashing.

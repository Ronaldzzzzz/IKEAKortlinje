# IKEA KORTLINJE Retro Interactive Clock

[中文](README.md) | **English**

Add a tiny **Seeed XIAO ESP32-C6** to IKEA's KORTLINJE dot-matrix LED alarm clock, solder a few wires to the matching pads, and it becomes a retro smart clock that sets its own time and is configured from your phone.

This project was inspired by kobebeefg's [`ikea-clock-lab`](https://github.com/kobebeefg/ikea-clock-lab) and draws on the hardware research in [`VIPnytt/Kortlinje`](https://github.com/VIPnytt/Kortlinje); in the end I decided to build it again my own way.

> **Status**: latest firmware **[v0.3](https://github.com/Ronaldzzzzz/IKEAKortlinje/releases/latest)** (2026-12-10). Every feature can be tried in the browser first; the clock has been fully modded and the main firmware runs stably for long periods:
>
> | Status | Features |
> |:--|:--|
> | ✅ Works on the clock | Clock styles, brightness, all 8 buttons, buzzer, temperature / humidity, Wi-Fi setup hotspot and automatic time sync, phone settings page and pairing, alarms (themed animations, snooze, twist ending, missed-alarm hint), interlude animations, doodles and custom animations, tickers, pixel monster, weather, wireless updates |
> | 🚧 Being ported | Automatic dimming by ambient light (waiting on hardware) |

Beyond the clock itself, it adds plenty of animations and effects: when the alarm goes off it plays one of 13 pixel animations paying tribute to classic games, and the rest of the time it is home to an original pixel monster you can raise.

> [!NOTE]
> I don't have an electronics background, so some of my soldering and circuit choices may not be textbook. Judge your own skills before you start, but don't be too afraid either: if something goes wrong, stay calm, work out what is affected and look for a workaround.

## How this build differs

* **Reuses the original parts**: the KORTLINJE already has a buzzer, a temperature / humidity sensor and an ambient light sensor. After replacing the original controller with the ESP32-C6, this project wires all of them back in. The buzzer and temperature / humidity already work; the light sensor will be verified once the remaining parts arrive.
* **Leaves the original circuit mostly alone**: the only part removed from the board is the controller `U3`; every resistor and diode stays. Connections use the pads freed up by `U3`, or points the original board leaves unused such as `P2`, wherever possible, and any added resistors (such as the light sensor pull-up) sit inline on the wires, so the board's original circuit logic is unchanged.
* **Protects the ESP32 for long-term use**: the XIAO ESP32-C6 pins only tolerate 3.3V, while the clock's display and temperature / humidity signal lines measure close to 5V. To be safe, this project recommends BSS138 level-shifter modules on those lines; it means more wiring, but less worry about slowly damaging the ESP32. The direct-wiring option and its risks are covered in [step 5 of the guide](ikea_clock_modding_guide.en.md#step-5-solder-the-6-display-signal-wires).

## What it does

See the **[screen gallery](docs/GALLERY.en.md)** for animated previews of what runs on the real clock.

* **Always on time**: syncs with the internet over your home Wi-Fi, so you never set the clock by hand again.
* **5 clock styles**: original font, with seconds, big digits, seven-segment and with date. The date and weekday can also rotate in once a minute.
* **Interludes**: every so often the clock face is replaced by a short full-screen animation (rain, fireworks, Game of Life, electric arcs, self-playing Snake / Pong and more: 21 in total). Pick which ones play, how often, and whether one plays on the hour.
* **Drawings and custom animations**: draw a 42×9 picture in the web page on your phone or computer, or let the page convert a GIF, picture or short video into dots, then upload it straight to the clock without reflashing. Add it to the interludes or make it the main screen.
* **Random blind-box alarm**: every morning a random little pixel show plays: Pac-Man, the dinosaur, Mario, Space Invaders, Pokémon, Tetris, Snake, Flappy Bird, Pong and more, 13 in total. Press any key for a twist ending, then it returns to the clock.
* **As many alarms as you like**: each alarm has its own repeat days, style (random theme / a chosen theme / simple flashing) and snooze time. An alarm nobody stops snoozes by itself; one missed during a power cut or while you were out leaves a small mark in the corner of the clock.
* **Pixel monster**: an original little monster lives in the clock. Feed it, train it, clean up after it and battle; it grows up in about two weeks. 12 species hatch at random and are collected in a monster book. It never dies or runs away, so forgetting it for a while is fine; if it needs care while the clock face is showing, it walks out to tell you.
* **Weather and indoor climate**: in clock mode, press the top SNOOZE button to step through the date, the weekday, the weather (icon, temperature and today's chance of rain) and the indoor temperature / humidity. Weather comes from Open-Meteo; just search for your city on the settings page, no sign-up needed.
* **Silent mode**: hold the top ALARM button for 2 seconds (or switch it on the settings page) and nothing makes a sound except the boot beep and alarms; the side ZZ lamp stays on as a reminder.
* **Phone settings page**: open it in any browser on the same Wi-Fi to manage alarms, check on the monster, and set brightness and time zone. No app to install. The first time, pair by typing the 6-digit code shown on the clock; there is no password.
* **Wireless updates (OTA)**: once the case is closed, later updates go over Wi-Fi: upload them on the **Update** tab of the settings page, so you never open it again. If an update fails, the clock keeps running the current version. Firmware files (`.bin`, with SHA-256 checksums) are on [Releases](https://github.com/Ronaldzzzzz/IKEAKortlinje/releases/latest).

## Try it in the browser (no hardware needed)

1. On this page click **Code → Download ZIP** and unzip it.
2. Open `simulator/index.html` in a browser.

The left side is the 42×9 dot-matrix clock: preview every alarm theme and interlude, raise the monster, and fast-forward time from the test panel. The **📱 Phone size** and **🖥️ Computer** buttons open the clock's settings page in its own window, linked to the simulated clock, so you can try adding alarms, pairing a phone, uploading drawings and the first Wi-Fi setup.

The simulator page is currently in Chinese only.

## Build it yourself

Full steps are in the **[modding guide](ikea_clock_modding_guide.en.md)**, with photos from my own build at every step, plus notes and warnings:

<p><img src="docs/images/photos/s8-board-glued.webp" width="70%"></p>

| Step | What it covers |
| --- | --- |
| [Parts and tools](ikea_clock_modding_guide.en.md#2-parts-and-tools-bom) | Parts, tools and spares to buy |
| [Wiring table](ikea_clock_modding_guide.en.md#3-complete-wiring-table) | Which pad of the original board goes to which ESP32 pin |
| [Opening the case](ikea_clock_modding_guide.en.md#step-1-open-the-case) | Getting the back cover off (with a diagram of the clip) |
| [Soldering and wiring](ikea_clock_modding_guide.en.md#4-step-by-step-mod) | Removing the original controller, measuring voltages, then display, buttons, buzzer, temperature / humidity and power |
| [Flashing and Wi-Fi](ikea_clock_modding_guide.en.md#5-flashing-and-first-wi-fi-setup) | Setting up the tools, the first flash, connecting the clock to your Wi-Fi |

Basic soldering experience is required. Please read the disclaimer at the end before you start.

For a leaner build with fewer wires (keeping the original controller, no level shifters), see [`Pixel-Propeller/FLYGLINJE`](https://github.com/Pixel-Propeller/FLYGLINJE); step 5 of the guide explains how the two approaches differ.

## Contributing

How to change the screens, alarm themes or firmware is described in the [development notes](docs/DEVELOPMENT.md) (Chinese).

## Credits

This project builds on the hardware reverse engineering and clock groundwork of two open-source projects, with thanks:

* [`kobebeefg/ikea-clock-lab`](https://github.com/kobebeefg/ikea-clock-lab) (with the original author's permission, its code may be used in this project and released under the MIT license; copyright remains with the original author)
* [`VIPnytt/Kortlinje`](https://github.com/VIPnytt/Kortlinje) (MIT License, copyright of the original author)

The Chinese date / weekday glyphs come from [Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font) (SIL Open Font License 1.1, copyright TakWolf; full license in `licenses/`).

The wiring follows the VIPnytt/Kortlinje wiki. `firmware/ikea_clock/KortlinjeHardware.h` is a reimplementation of its firmware for the ESP32, with the source and the original author's copyright noted at the top of the file.

## AI-assisted development

This project is developed with the help of AI (Anthropic Claude): the spec discussions, simulator, export tools, firmware and documentation are worked out by the author together with the AI, and reviewed and decided by the author.

## Disclaimer

* **Unofficial project**: this project is not affiliated with, endorsed or sponsored by IKEA. KORTLINJE is the name of an IKEA product.
* **Game tributes**: the alarm themes are original 42×9 dot-matrix tributes to classic games and use no original assets. Game names mentioned here (such as Pac-Man, Super Mario, Pokémon, Space Invaders, Tetris, Flappy Bird and the Chrome offline dinosaur game) and related trademarks belong to their respective owners, who are not connected to this project. The pixel monsters are entirely original.
* **Modify at your own risk**: opening the case and soldering voids the warranty and can damage the device or cause electric shock, short circuits or burns. Work with the power disconnected and judge your own skills and the risks. The author accepts no liability for any loss resulting from following this project.
* The firmware is still in active development; see the [CHANGELOG](CHANGELOG.md) (in Chinese) for what changed in each version.

## License

[MIT License](LICENSE).

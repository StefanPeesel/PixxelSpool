<p align="center">
  <img src="docs/img/hero-dark.webp" width="880" alt="PixxelSpool: every spool has its place">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1f6feb" alt="AGPL-3.0 license"></a>
  <a href="../../releases"><img src="https://img.shields.io/badge/status-1.3_beta-d81b78" alt="Status: 1.3 beta"></a>
  <img src="https://img.shields.io/badge/runs_on-Windows_·_Mac_·_Home_Assistant_·_Raspberry_Pi_·_Docker-1d1d1b" alt="Windows, Mac, Home Assistant, Raspberry Pi, Docker">
  <img src="https://img.shields.io/badge/languages-EN_·_DE_·_ES_·_FR_·_NL-6b6a65" alt="English, German, Spanish, French, Dutch">
</p>

<p align="center">
  <b>Self-hosted filament management for Bambu Lab printers.</b><br>
  Put a spool on the NFC reader or into the AMS, and PixxelSpool shows what it is, where it belongs and how much is
  left. It runs on your own hardware and opens in any browser. No account, no cloud.
</p>

<p align="center">
  <a href="#which-version-is-right-for-you"><b>Choose your version</b></a> ·
  <a href="#installation">Installation</a> ·
  <a href="#features">Features</a> ·
  <a href="#nfc-readers">NFC readers</a> ·
  <a href="#updates-and-backups">Updates</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="docs/img/gal-dark.webp" width="880" alt="Screens: storage, spool card, printer with AMS, colors">
</p>

> [!NOTE]
> **PixxelSpool 1.3 is a beta version** (1.3.0-beta.1). New: tidying up in three steps, a reworked bulk inventory,
> a print archive with 3D preview and "Print again", extended printer control, a USB reader on the Home Assistant
> server, and French and Dutch. It is in daily use, but keep a backup and please
> [report what you find](../../issues/new/choose). Everything that changed is in the [changelog](CHANGELOG.md).

## Features

| Area | What PixxelSpool does |
| --- | --- |
| **Storage** | Reads material, color and serial number from the Bambu Lab tag and suggests a slot. Cabinets, shelves, rods and boxes are set up in pictures, with reserves, materials per storage and locked slots. Guided sorting with the colors in a sensible row, deliveries scanned without a tap, bulk inventory and stock check. |
| **Drying** | Counts how long an open spool takes up moisture, knows dry places, cans, dry boxes and vacuum bags, and tells you when a spool should be dried. |
| **AMS sync** | Shows which spool sits in which AMS slot, with remaining filament and humidity. New Bambu Lab spools are added with one tap, and a spool you take out is guided back to its slot. |
| **Printers** | Progress, remaining time, grams per filament, camera image and printer light for one or several printers. Directly over the local network, without a Bambu account or developer mode, or via Home Assistant. |
| **Print checks** | Is there enough filament in the AMS for this print? With 3MF check, project planner and the closest Bambu Lab colors from a photo. |
| **Colors and shopping** | All Bambu Lab colors with your stock and minimum stock, shopping list, orders with prices and Bambu Lab credits, parcels and "scan delivery". |
| **Statistics** | Stock value, usage and cost per month, and every print with grams and cost. |
| **Notifications** | A bell in the app and push messages to your phone: print finished, errors, spool almost empty, drying, new versions. |
| **Other brands** | Your own lines with NFC stickers, weighing with a kitchen scale, printable slot and spool labels with QR codes. |
| **Your data** | Stays on your device. Optional password and passkeys, nightly backups, encrypted if you like. |

Also included: currency, units and formats of your country, and a light and a dark design.

<p align="center">
  <img src="docs/img/desk-dark.webp" width="760" alt="PixxelSpool on a desktop browser">
</p>

## Which version is right for you?

All versions have the same interface and the same features around your spools. They differ in the hardware they run
on, the NFC readers they support and whether they are always on.

| Version | Best for | Recommended hardware |
| --- | --- | --- |
| **[Windows app](#windows-app)** | Getting started at the lowest cost, on the PC you already have | PC with Windows 10/11 (64-bit), inexpensive USB reader |
| **[Mac app](#mac-app)** | Getting started at the lowest cost, on the Mac you already have | Mac with Apple silicon (M1 or later), macOS 12 or newer, inexpensive USB reader |
| **[Home Assistant](#home-assistant)** | Always on, for everyone who uses Home Assistant: in its sidebar, its backups and its phone app | The computer your Home Assistant OS already runs on (amd64 or arm64), [wireless reader](#wireless-reader) or USB reader on the server |
| **[Raspberry Pi](#raspberry-pi)** | Always on without Home Assistant, as a small device of its own next to the printer | Raspberry Pi 4 or 5 (1 GB is enough), 32 GB microSD card (A1/A2), official power supply, USB or wireless reader |
| **[Docker](#docker)** | Always on, on your own server or NAS, if you know your way around containers | Linux server or NAS (amd64 or arm64), [wireless reader](#wireless-reader) |

### Our recommendation

1. **Start with the Windows or Mac app** and an inexpensive USB reader, such as the PN532 board with USB-C or the
   ACR122U. That needs no extra computer and shows you quickly whether PixxelSpool suits you.
2. **Build a [wireless reader](#wireless-reader)** when you want to scan right at the shelf. It works with every version.
3. **Move to a version that is always on**, ideally Home Assistant. Your data comes along with a
   [backup](#updates-and-backups).

PixxelSpool began on the Raspberry Pi, which remains supported. The main focus of development is now moving towards
Home Assistant.

### Comparison

| | Windows app | Mac app | Home Assistant | Raspberry Pi | Docker |
| --- | :---: | :---: | :---: | :---: | :---: |
| Always on | while the PC is on | while the Mac is awake | ✅ | ✅ | ✅ |
| USB reader | ✅ | ✅ | on the server | ✅ | for tinkerers |
| PN532 on the pins (I2C) | – | – | – | ✅ | – |
| Wireless reader | ✅ | ✅ | ✅ | ✅ | ✅ |
| Install updates | download | download | in Home Assistant | in PixxelSpool | `docker compose` |
| Remote access | Tailscale | Tailscale | through Home Assistant | Tailscale, set up by the installer | Tailscale on the host |

Push messages, recording of prints and the nightly backup need a version that is always on.

### Hardware notes

- **A reader is optional.** The AMS recognizes Bambu Lab spools, and spools can also be added by hand. With a reader it
  is quicker, and spools are recognized before they go into the AMS.
- **Raspberry Pi:** tested with Pi 3 Model B+ (1 GB), Pi 4 Model B (1 GB) and Pi 5 (4 GB). The Pi 3B+ works, for a new
  purchase take a Pi 4 or 5. A heatsink is recommended, on the Pi 4 and 5 an active cooler.
- **Phone and tablet:** any current browser. On an iPhone PixxelSpool can be added to the home screen like an app.

## NFC readers

Bambu Lab spools carry a MIFARE Classic tag (13.56 MHz) on the side, usually under the logo. Hold that spot
against the reader. A reader you can bring to the spool works best. To start, an inexpensive
USB reader is enough; the [wireless reader](#wireless-reader) is something to build later.

| Reader | Connection | Status | Example |
| --- | --- | --- | --- |
| ACS ACR1252U (NFC Reader III) | USB | ✅ tested | [Amazon](https://www.amazon.de/dp/B01KIKBYAG) |
| ACS ACR122U | USB | ✅ tested | [Amazon](https://www.amazon.de/dp/B00GYPIZG6) |
| PN532 board with USB-C ("PN532 V2.0 USB-C") | USB (serial) | ✅ tested | [Amazon](https://www.amazon.de/dp/B0H3GKGDRG) |
| ACS ACR1552U | USB | ⚪ should work | – |
| PN532 module V3 (Elechouse, Hailege …) | GPIO (I2C), Pi only | ✅ tested | – |

The links are examples (Amazon Germany) of what we tested, without affiliate codes. Not suitable: readers that
"type" a number like a keyboard, and 125 kHz readers. Tested another reader? Please tell us in an issue.

<details>
<summary><b>PN532 switches and wiring</b></summary>

**PN532 board with USB-C:** switches to HSU/UART (usually both OFF). PixxelSpool finds the port by itself
(setting `pn532_port` to force one).

**PN532 module V3 on the Pi:** switches to I2C (**1 = ON, 2 = OFF**), four female-to-female jumper wires, then
reboot once after installing.

| PN532 | Raspberry Pi |
| --- | --- |
| VCC | 3.3 V (pin 1) |
| GND | GND (pin 6) |
| SDA | GPIO 2 / SDA (pin 3) |
| SCL | GPIO 3 / SCL (pin 5) |

</details>

### Wireless reader

An ESP32 with a PN532 that reads the tag and sends it to PixxelSpool over Wi-Fi, on every platform. The
[build page](https://pixxelhoff.github.io/PixxelSpool/reader/) offers three ways to build it: **little soldering**
(from 4 solder joints, the wires are plugged), **compact** (a Seeed XIAO ESP32-C3, our recommendation) or **with
battery** as a handheld reader. It shows the parts list, the wiring for your choice, a print sheet and, for the
battery, what to check with a multimeter. A little soldering is always needed: the PN532 comes without soldered pins.

Install the firmware from the browser under **Options › NFC reader › Install reader firmware** (Chrome or Edge on
a computer), then pair it with the 6-digit code from **Pair wireless reader**. Later updates come over Wi-Fi. If the
reader drops out, PixxelSpool shows "Loose contact", and **Wiring test** on the reader's page beeps at every dropout
while you move the wires. Details: [`firmware/esphome-reader`](firmware/esphome-reader/README.md).

## Spools from other brands

Create the line under **Options › Other brands** (colors, net weight, empty spool weight, price, drying) and add
spools under **Options › Add spool manually**. With a cheap NFC sticker (NTAG213/215, 13.56 MHz) on the spool it is
recognized at the reader like a Bambu spool. In the AMS such a spool can be assigned by hand: finished prints are
then counted off its remaining amount.

## Installation

### Home Assistant

PixxelSpool runs as an app in Home Assistant OS, opens in the sidebar and is part of Home Assistant's backups.

[![Add repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fpixxelhoff%2Fpixxelspool-ha)

1. Add the repository with the button, or under **Settings › Apps › App store › ⋮ › Repositories**:
   `https://github.com/pixxelhoff/pixxelspool-ha`
2. Install **PixxelSpool**, start it and open it in the sidebar.

The wireless reader is the way to go there; a reader on a USB cable only works plugged into the Home Assistant server. Already using PixxelSpool? **Options › Backup › Move to
Home Assistant** (from 1.2 on) shows step by step how your data comes along. Details:
[pixxelspool-ha](https://github.com/pixxelhoff/pixxelspool-ha).

### Raspberry Pi

1. Write **Raspberry Pi OS Lite (64-bit)** to the card with the [Raspberry Pi Imager](https://www.raspberrypi.com/software/)
   and set hostname (e.g. `pixxelspool`), user, Wi-Fi and SSH there.
2. Connect the reader, boot the Pi, log in via SSH and run:

   ```bash
   sudo apt-get install -y git
   git clone https://github.com/pixxelhoff/pixxelspool.git ~/pixxelspool
   cd ~/pixxelspool && ./install.sh
   ```

   This installs the newest version.

   An assistant asks for language, reader, remote access and port, installs everything as a service with a daily
   backup and shows the address and a QR code at the end. With a PN532 on I2C, `sudo reboot` once.

<details>
<summary><code>install.sh</code> options</summary>

`--lang en|de|es`, `--port 8080` (default 80, or 8000 if taken), `--no-i2c`, `--no-wifi-fix`, `--remote` /
`--no-remote` (Tailscale), `--no-os-updates`, `--plain` (no assistant), `--yes` (defaults, no questions). The log is
written to `install.log`. Running it again keeps service name, port and data. Shut the Pi down under **Options ›
Raspberry Pi › Shut down** before unplugging it.

</details>

### Windows app

Download `PixxelSpool-Setup-<version>.exe` from the [releases](../../releases) and run it (no admin rights needed).
The app is not signed yet: on "Windows protected your PC" click **More info › Run anyway**. PixxelSpool runs with an
icon next to the clock and opens in its own window; allow private networks in the firewall so phones can connect.
USB readers with PC/SC (e.g. ACR122U) and the PN532 USB-C board work without extra software.

### Mac app

Download `PixxelSpool-<version>-macos.dmg` from the [releases](../../releases) and drag PixxelSpool into
Applications. The app is not signed by a registered Apple developer yet, so allow the first start once:

- **macOS 14 or older:** right-click PixxelSpool › **Open**, then **Open** again.
- **macOS 15 or newer:** start it once, then **System Settings › Privacy & Security › Open Anyway**.
- "Is damaged and can't be opened": run `xattr -dr com.apple.quarantine /Applications/PixxelSpool.app` in Terminal.

This is needed again after each update. PixxelSpool runs with an icon in the menu bar; allow local network access
(printer) and incoming connections (phones). Your data stays in `~/Library/Application Support/PixxelSpool`.

### Docker

Experimental and meant for use **without a USB reader** (the wireless reader works, the AMS recognizes Bambu Lab
spools, and spools can be added by hand). Download [docker-compose.yml](docker-compose.yml) into a folder, run `docker compose up -d` and
open `http://<address>:8000`.

<details>
<summary>Docker details</summary>

- Data lives in `data` next to `docker-compose.yml` (`/data` in the container).
- The compose file uses the host network; on Docker Desktop (Mac/Windows) use the `ports` lines instead of
  `network_mode: host`.
- Update with `docker compose pull && docker compose up -d`. Image tags: the version, `beta` for the newest
  beta, or `alpha` to also get alpha versions.
- A reader on Linux (for tinkerers): see the `devices:` lines in `docker-compose.yml`. Stop a host `pcscd`
  and block `pn533_usb` for the ACR122U.
- Not available in Docker: shutting down the computer, Tailscale setup, installing updates from the interface.

</details>

## First start

Open `http://pixxelspool.local` (your hostname; add `:8000` if port 80 was taken). The Windows and Mac apps open by
themselves and show the address for your phone. The setup assistant walks you through the reader, your storage, the
printer (IP, serial number and access code from the printer's display) and optionally Home Assistant. On an iPhone,
**Share › Add to Home Screen** in Safari makes PixxelSpool start like an app.

## Password and remote access

- **Password** (optional, **Options › System › Password**): each device stays signed in for 30 days, a recovery code
  is shown once, and passkeys can be added on the HTTPS address. Forgot it? Use the recovery code, or reset it on the
  device itself: Pi `cd ~/pixxelspool && .venv/bin/python -m filament_tool.auth reset`, Windows/Mac via the tray or
  menu bar icon › **Reset password**, Home Assistant in the app's configuration.
- **Remote access** via [Tailscale](https://tailscale.com) (private VPN, free for personal use): install it where
  PixxelSpool runs (Pi: `./install.sh --remote`), turn it on under **Options › Remote access**, enable HTTPS
  certificates in your Tailscale admin, and open the shown `https://….ts.net` address on your phone. Never forward a
  port to PixxelSpool. With remote access, set a password.
- **Push notifications:** open PixxelSpool on the phone via the HTTPS address (iPhone: from the home screen), then
  **Options › Push notifications › Turn on for this device**. End-to-end encrypted; you choose what is sent.
  With Home Assistant connected there is a second way without an HTTPS address: switch on your phone under **Through the
  Home Assistant app** on the same page. These messages go through Home Assistant's push service and are not end-to-end
  encrypted.

## Updates and backups

- PixxelSpool shows new versions in the bell. **Pi:** **Options › About › Install update** (with backup
  and rollback) or `cd ~/pixxelspool && git pull && ./install.sh` (this always takes the newest version). **Windows/Mac:** install the new download over the
  old one. **Docker:** `docker compose pull && docker compose up -d`.
  **Home Assistant:** updates come under **Settings › Apps**.
- Downloads are checked by SHA-256. On the Pi, security releases install by themselves (can be switched off) and a
  version that fails to start twice is rolled back. The installer also turns on Raspberry Pi OS security updates
  (`--no-os-updates` to skip, `./install.sh --os-updates` to add later).
- Nightly backup at 3:30 (kept 30 days) plus copies before updates and risky actions. **Options › Backup** downloads
  everything as a ZIP (optionally encrypted) or restores one, also to move to a new device. **Options › Network
  backup** uploads to an SMB share or FTP/FTPS server.

| Platform | Data folder |
| --- | --- |
| Raspberry Pi | `~/pixxelspool/data` |
| Windows app | `%APPDATA%\PixxelSpool` |
| Mac app | `~/Library/Application Support/PixxelSpool` |
| Docker | `data` next to `docker-compose.yml` |
| Home Assistant | in the app, included in Home Assistant's backups |

PixxelSpool only goes online to look for updates on GitHub (can be turned off) and to load printer error texts from
Bambu Lab.

<details>
<summary><b>Troubleshooting</b></summary>

| Problem | Solution |
| --- | --- |
| Page not reachable | Same Wi-Fi? Try the IP address (shown by `install.sh` and the tray/menu bar icon). Windows/Mac: firewall, computer on. |
| `pixxelspool.local` not found | Some Wi-Fi systems rename the Pi to `pixxelspool-2.local`; `sudo systemctl restart avahi-daemon` usually helps. |
| PN532 on the Pi not found | Switches on I2C, rebooted after installing? `i2cdetect -y 1` must show `24`. |
| USB reader not found | Replug it. Windows: ACS driver if needed. Pi: `pcsc_scan`. PN532 USB-C: switches on HSU/UART. |
| Tag not readable | Hold the Bambu Lab logo steadily on the reader. If nothing happens, turn the spool a quarter: the tag is usually, but not always, under the logo. Other brands need an NFC sticker. |
| Printer not connected | Same network, current IP, current access code? Mac: allow local network access. |

Logs: **Options › System › Log** (secrets redacted), on the Pi also `journalctl --user -u pixxelspool -f`.

</details>

## Languages

PixxelSpool speaks English, German, Spanish, French and Dutch. The translations are made with AI and may contain mistakes. If you
find one, please [report it](../../issues/new/choose).

## For developers

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
FILAMENT_MOCK=1 .venv/bin/python run.py      # without reader and printer, http://localhost:8000
```

FastAPI backend in `filament_tool/`, plain HTML/JS/CSS in `filament_tool/static/` (no build step), translations in
`filament_tool/locales/` (key = English text; `python3 tools/i18n.py` lists what is missing). Code, comments and logs
are in English. Versions follow [SemVer](https://semver.org/); see [CONTRIBUTING.md](CONTRIBUTING.md).

## Support

PixxelSpool is free. If it helps you, you can support it on [GitHub Sponsors](https://github.com/sponsors/pixxelhoff)
or [Ko-fi](https://ko-fi.com/pixxelhoff), one-time or monthly in the Filament Club. Donations go into the project: the
Apple developer license (signed Mac app, later iPhone and iPad apps), a Bambu Lab A1 mini for testing, and a printer
from another brand.

### Supporters

Thank you to everyone who keeps PixxelSpool rolling! 🧵

_Be the first!_

Want to be listed under a different name? Leave a note in the
[Supporters thread](https://github.com/pixxelhoff/PixxelSpool/discussions/5).

## License and disclaimer

Copyright (C) 2026 pixxelhoff. Released under the [GNU Affero General Public License v3.0](LICENSE). The names
"PixxelSpool" and "pixxelhoff" and their logos are not covered by the license, see [NOTICE](NOTICE). Bugs and ideas:
[issues](https://github.com/pixxelhoff/pixxelspool/issues/new/choose); security issues privately, see
[SECURITY.md](SECURITY.md).

PixxelSpool is an independent hobby project, not affiliated with or endorsed by Bambu Lab. "Bambu Lab" and the
names of its devices and filaments are trademarks or designations of their owners and only describe compatibility. PixxelSpool only reads spool
tags, it never writes them. Use at your own risk. Key derivation and tag layout based on the
[RFID Tag Guide by the Bambu Research Group](https://github.com/Bambu-Research-Group/RFID-Tag-Guide).

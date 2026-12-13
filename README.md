<p align="center">
  <img src="docs/img/hero-13.webp" width="880" alt="PixxelSpool: every spool has its place">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1f6feb" alt="AGPL-3.0 license"></a>
  <a href="../../releases"><img src="https://img.shields.io/badge/status-1.3_beta-d81b78" alt="Status: 1.3 beta"></a>
  <img src="https://img.shields.io/badge/runs_on-Windows_·_Mac_·_Home_Assistant_·_Raspberry_Pi_·_Docker-1d1d1b" alt="Windows, Mac, Home Assistant, Raspberry Pi, Docker">
  <img src="https://img.shields.io/badge/languages-EN_·_DE_·_ES_·_FR_·_NL-6b6a65" alt="English, German, Spanish, French, Dutch">
</p>

<p align="center">
  <b>English</b> · <a href="README.de.md">Deutsch</a>
</p>

PixxelSpool keeps track of the filament spools for your Bambu Lab printers. Put a spool on the NFC reader or into the
AMS, and PixxelSpool shows what it is, where it belongs and how much is left. It runs on your own hardware, opens in
any browser and needs no account and no cloud.

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#which-version-is-right-for-you">Choose your version</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#first-steps">First steps</a> ·
  <a href="#nfc-readers">NFC readers</a> ·
  <a href="#updates-and-backups">Updates</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="docs/img/gal-13.webp" width="880" alt="Screens: storage, print archive in 3D, printer with AMS, statistics">
</p>

> [!NOTE]
> **PixxelSpool 1.3 is a beta version** (1.3.0-beta.1). New: tidying up in three steps, a reworked bulk inventory,
> a print archive with 3D preview and "Print again", extended printer control, a USB reader on the Home Assistant
> server, and French and Dutch. It is in daily use, but keep a backup and please
> [report what you find](../../issues/new/choose). Everything that changed is in the [changelog](CHANGELOG.md).

## Features

**Storage and tidying up.** PixxelSpool reads material, color and serial number from the Bambu Lab tag and suggests a
slot. Cabinets, shelves, rods and boxes are set up in pictures, with fixed slots, locked slots, materials per storage
and a reserve for spare and rarely used colors. Tidying up takes three steps: choose the order (line by line, by color
or by color only), see how the storage will look, then move the spools right in the storage.

**Bulk inventory.** Scan all your spools first, then choose: new spools go into the gaps, or the whole storage is
reordered the way it is sorted now. Unscanned spools can be highlighted in the storage.

**Stock check.** Go slot by slot and briefly place each spool on the reader. At the end you see what is missing or in
the wrong place, and only what you confirm is saved.

**Deliveries and orders.** Shopping list with minimum stock, orders with prices, shipping and Bambu Lab credits, and
"Scan delivery": with "Store automatically" every scanned spool goes to its slot without a tap.

**Printers and AMS.** Progress, remaining time, grams per filament, camera image and light for one or several printers,
directly over your local network or through Home Assistant. The printer card shows the AMS with remaining filament and
humidity, plus Track Switch, hotend rack and nozzle where the printer has them. A spool you take out is guided back to
its slot. In LAN-only mode with developer mode, **Advanced control** adds temperatures, fans, axes and bed, loading and
unloading filament, drying in the AMS and reading an AMS slot again (at your own risk; the Bambu Handy app and the
cloud don't work in that mode).

**Print archive.** PixxelSpool keeps the file of every print (up to 5 GB). Look at any print as a 3D model, turn and
zoom it and step through it layer by layer. **Print again** starts it once more, with printer, plate, an AMS slot for
each filament, bed leveling and timelapse. That needs LAN-only mode with developer mode; otherwise download the file
and open it in Bambu Studio.

**Statistics.** Overview of materials, colors and how long your stock lasts, usage and cost per month, stock value,
and every print with picture, grams and cost, filterable by printer.

**Home Assistant app.** PixxelSpool in the Home Assistant sidebar and in its backups, with climate sensors for your
storage, notifications through the Home Assistant app on your phone, and a USB reader plugged into the server.

**Wireless and USB readers.** A [wireless reader](#wireless-reader) to build yourself, usable at the shelf with every
version, or an inexpensive [USB reader](#nfc-readers).

**Languages and currencies.** English, German, Spanish, French and Dutch. Prices in €, $, £, CHF or a symbol of your
own, with the date format, units (also oz/lb and °F) and label paper of your country.

Also included: drying reminders for cans, dry boxes and vacuum bags, notifications in the app and as push messages,
your own lines from other brands with NFC stickers, printable labels with QR codes, an optional password with
passkeys, nightly backups and a light and a dark design.

<p align="center">
  <img src="docs/img/desk-13.webp" width="760" alt="PixxelSpool on a desktop browser">
</p>

## Which version is right for you?

All versions have the same interface and the same features. They differ in where they run, which readers they
support and whether they are always on.

| Version | Best for | Hardware |
| --- | --- | --- |
| **[Windows app](#windows-app)** | Trying it out on the PC you already have | Windows 10/11 (64-bit), USB reader |
| **[Mac app](#mac-app)** | Trying it out on the Mac you already have | Apple silicon (M1 or later), macOS 12 or newer, USB reader |
| **[Home Assistant](#home-assistant)** | Always on, in the sidebar and backups of your Home Assistant | Home Assistant OS (amd64 or arm64), wireless reader or USB reader on the server |
| **[Raspberry Pi](#raspberry-pi)** | Always on without Home Assistant, as a small device next to the printer | Raspberry Pi 4 or 5 (1 GB is enough), 32 GB microSD card, USB or wireless reader |
| **[Docker](#docker)** | Always on, on your own server or NAS | Linux server or NAS (amd64 or arm64), wireless reader |

**Our recommendation:** start with the Windows or Mac app and an inexpensive USB reader. Build a wireless reader
when you want to scan right at the shelf. Then move to a version that is always on, ideally Home Assistant; your data
comes along with a [backup](#updates-and-backups). Push messages, recording every print and the nightly backup need
a version that is always on.

| | Windows | Mac | Home Assistant | Raspberry Pi | Docker |
| --- | :---: | :---: | :---: | :---: | :---: |
| Always on | while the PC is on | while the Mac is awake | ✅ | ✅ | ✅ |
| USB reader | ✅ | ✅ | on the server | ✅ | for tinkerers |
| PN532 on the pins (I2C) | – | – | – | ✅ | – |
| Wireless reader | ✅ | ✅ | ✅ | ✅ | ✅ |
| Updates | download | download | in Home Assistant | in PixxelSpool | `docker compose` |
| Remote access | Tailscale | Tailscale | through Home Assistant | Tailscale | Tailscale on the host |

A reader is optional: the AMS recognizes Bambu Lab spools, and spools can also be added by hand. On a phone or tablet
any current browser works; on an iPhone, **Share › Add to Home Screen** in Safari makes PixxelSpool start like an app.

## Installation

### Home Assistant

PixxelSpool runs as an app in Home Assistant OS, opens in the sidebar and is part of Home Assistant's backups.

[![Add repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fpixxelhoff%2Fpixxelspool-ha)

1. Add the repository with the button, or under **Settings › Apps › App store › ⋮ › Repositories**:
   `https://github.com/pixxelhoff/pixxelspool-ha`
2. Install **PixxelSpool**, start it and open it in the sidebar.

The wireless reader talks to `http://<your-home-assistant>:8000`, so leave *Direct access* on and set an app password.
A USB reader works when it is plugged into the Home Assistant server: card readers are found by themselves, for a
PN532 board choose its port under **Options › Printer and devices › NFC reader › USB reader on the server**. Moving
from another version: **Options › Backup › Move to Home Assistant** shows each step. Details:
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

An assistant asks for language, reader, remote access and port, installs PixxelSpool as a service with a daily backup
and shows the address and a QR code at the end. With a PN532 on I2C, `sudo reboot` once.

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
(printer) and incoming connections (phones).

### Docker

Experimental and meant for use without a USB reader (the wireless reader works). Download
[docker-compose.yml](docker-compose.yml) into a folder, run `docker compose up -d` and open `http://<address>:8000`.

<details>
<summary>Docker details</summary>

- Data lives in `data` next to `docker-compose.yml` (`/data` in the container).
- The compose file uses the host network; on Docker Desktop (Mac/Windows) use the `ports` lines instead of
  `network_mode: host`.
- Image tags: the version, `beta` for the newest beta, or `alpha` to also get alpha versions.
- A reader on Linux (for tinkerers): see the `devices:` lines in `docker-compose.yml`. Stop a host `pcscd`
  and block `pn533_usb` for the ACR122U.
- Not available in Docker: shutting down the computer, Tailscale setup, installing updates from the interface.

</details>

## First steps

1. **Open PixxelSpool.** On the Pi `http://pixxelspool.local` (your hostname; add `:8000` if port 80 was taken). The
   Windows and Mac apps open by themselves and show the address for your phone; in Home Assistant use the sidebar.
2. **Follow the setup assistant:** language and country, reader, your storage, the printer (IP address, serial number
   and access code from the printer's display) and, if you like, your phone.
3. **Bring in your spools:** in the storage under **Arrange › Store many spools** scan them all at once, or put new
   ones on the reader one by one. Already keeping a list in another program such as Spoolman? Use
   **Options › Import from another program**.
4. **Later:** a **Stock check** now and then shows whether everything is where PixxelSpool thinks it is.

**Spools from other brands:** create the line under **Options › Other brands** and add spools under **Options › Add
spool manually**. With a cheap NFC sticker (NTAG213/215) on the spool it is recognized at the reader like a Bambu
spool.

**Password, remote access and push messages**

- **Password** (optional, **Options › System › Password**): each device stays signed in for 30 days, a recovery code
  is shown once, and passkeys can be added on the HTTPS address. Forgot it? Pi:
  `cd ~/pixxelspool && .venv/bin/python -m filament_tool.auth reset`, Windows/Mac: tray or menu bar icon ›
  **Reset password**, Home Assistant: in the app's configuration.
- **Remote access** via [Tailscale](https://tailscale.com): install it where PixxelSpool runs (Pi:
  `./install.sh --remote`), turn it on under **Options › Remote access** and open the shown `https://….ts.net` address
  on your phone. Never forward a port to PixxelSpool, and set a password.
- **Push messages:** open PixxelSpool on the phone via the HTTPS address, then **Options › Push notifications › Turn
  on for this device** (end-to-end encrypted). With Home Assistant connected you can also send them through the Home
  Assistant app on your phone.

## NFC readers

Bambu Lab spools carry a MIFARE Classic tag (13.56 MHz) on the side, usually under the logo. Hold that spot against
the reader. To start, an inexpensive USB reader is enough.

| Reader | Connection | Status | Example |
| --- | --- | --- | --- |
| ACS ACR1252U (NFC Reader III) | USB | ✅ tested | [Amazon](https://www.amazon.de/dp/B01KIKBYAG) |
| ACS ACR122U | USB | ✅ tested | [Amazon](https://www.amazon.de/dp/B00GYPIZG6) |
| PN532 board with USB-C ("PN532 V2.0 USB-C") | USB (serial) | ✅ tested | [Amazon](https://www.amazon.de/dp/B0H3GKGDRG) |
| ACS ACR1552U | USB | ⚪ should work | – |
| PN532 module V3 (Elechouse, Hailege …) | GPIO (I2C), Pi only | ✅ tested | – |

The links are examples (Amazon Germany) of what we tested, without affiliate codes. Not suitable: readers that "type"
a number like a keyboard, and 125 kHz readers. Tested another reader? Please tell us in an issue.

<details>
<summary><b>PN532 switches and wiring</b></summary>

**PN532 board with USB-C:** switches to HSU/UART (usually both OFF). PixxelSpool finds the port by itself (setting
`pn532_port` to force one). In the Home Assistant app, choose the port in the options instead.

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

An ESP32 with a PN532 that reads the tag and sends it to PixxelSpool over Wi-Fi, with every version. The
[build page](https://pixxelhoff.github.io/PixxelSpool/reader/) offers three ways to build it: **little soldering**,
**compact** (Seeed XIAO ESP32-C3, our recommendation) or **with battery** as a handheld reader, each with parts list,
wiring and a print sheet. A little soldering is always needed: the PN532 comes without soldered pins.

Install the firmware from the browser under **Options › NFC reader › Install reader firmware** (Chrome or Edge on a
computer), then pair it with the 6-digit code from **Pair wireless reader**. Later updates come over Wi-Fi. If the
reader keeps dropping out, PixxelSpool shows "Loose contact", and **Wiring test** on the reader's page beeps at every
dropout while you move the wires. Details: [`firmware/esphome-reader`](firmware/esphome-reader/README.md).

## Updates and backups

- **Updates:** PixxelSpool shows new versions in the bell. **Pi:** **Options › About › Install update** (with backup
  and rollback) or `cd ~/pixxelspool && git pull && ./install.sh`. **Windows/Mac:** install the new download over the
  old one. **Docker:** `docker compose pull && docker compose up -d`. **Home Assistant:** **Settings › Apps**.
- **Backups:** PixxelSpool backs up before every update and every night at 3:30 (kept 30 days). **Options › Backup**
  downloads everything as a ZIP (optionally encrypted) or restores one, also to move to a new device; **Network
  backup** uploads to an SMB share or FTP/FTPS server. The print archive is not part of these backups.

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
| USB reader not found | Replug it. Windows: ACS driver if needed. Pi: `pcsc_scan`. PN532 USB-C: switches on HSU/UART. Home Assistant: port chosen in the options? |
| Tag not readable | Hold the Bambu Lab logo steadily on the reader. If nothing happens, turn the spool a quarter. Other brands need an NFC sticker. |
| Printer not connected | Same network, current IP, current access code? Mac: allow local network access. |

Logs: **Options › System › Log** (secrets redacted), on the Pi also `journalctl --user -u pixxelspool -f`.

</details>

## For developers

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
FILAMENT_MOCK=1 .venv/bin/python run.py      # without reader and printer, http://localhost:8000
```

FastAPI backend in `filament_tool/`, plain HTML/JS/CSS in `filament_tool/static/` (no build step), translations in
`filament_tool/locales/`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Support and contact

PixxelSpool is free. If it helps you, you can support it on [GitHub Sponsors](https://github.com/sponsors/pixxelhoff)
or [Ko-fi](https://ko-fi.com/pixxelhoff). Supporters are thanked in the
[Supporters thread](https://github.com/pixxelhoff/PixxelSpool/discussions/5).

Bugs and ideas: [issues](https://github.com/pixxelhoff/pixxelspool/issues/new/choose) or **Options › About › Report a
bug**. Translation mistakes, too. Everything else: [contact@pixxelhoff.com](mailto:contact@pixxelhoff.com). Security
issues privately, see [SECURITY.md](SECURITY.md).

## License and disclaimer

Copyright (C) 2026 pixxelhoff. Released under the [GNU Affero General Public License v3.0](LICENSE). The names
"PixxelSpool" and "pixxelhoff" and their logos are not covered by the license, see [NOTICE](NOTICE).

PixxelSpool is an independent hobby project, not affiliated with or endorsed by Bambu Lab. "Bambu Lab" and the names
of its devices and filaments are trademarks or designations of their owners and only describe compatibility.
PixxelSpool only reads spool tags, it never writes them. Use at your own risk. Key derivation and tag layout based on
the [RFID Tag Guide by the Bambu Research Group](https://github.com/Bambu-Research-Group/RFID-Tag-Guide).

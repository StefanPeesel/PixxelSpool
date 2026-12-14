# Changelog – PixxelSpool

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow [SemVer](https://semver.org/)
(MAJOR.MINOR.PATCH: MAJOR = rework with data migration, MINOR = new feature, PATCH = bug fix).
Pre-releases are tagged `-alpha.N`, `-beta.N` and `-rc.N`; they are only offered to installations that already
run a pre-release or turn them on in the options. The Raspberry Pi, the Windows app and the Mac app share one version number. Fixes for the apps only
get the current version plus `-patch.N` (e.g. 1.0.0-patch.1); the Pi does not offer those.

The German changelog is [CHANGELOG.de.md](CHANGELOG.de.md).

## [1.3.1-alpha.1] – 2026-12-13

**This is the alpha of 1.3.1.** The big new thing: **PixxelSpool in Home Assistant**, with an integration of its own.
Besides that, printing straight from PixxelSpool: a print queue, "Check 3MF" with picture, 3D and cost, and a virtual
printer for Bambu Studio. Your spools, storages and settings stay; PixxelSpool makes a backup by itself before the
update. The beta follows after a week, with the fixes needed by then.

### Highlight: Home Assistant
- **PixxelSpool integration for Home Assistant (via HACS):** printer status, spools, AMS slots, storage and costs as entities, events for your automations. Install it in HACS as a custom repository (`pixxelhoff/pixxelspool-hacs`) and pair it with a 6-digit code from Options › Home Assistant; it gets a key of its own. Queue, "Start next print" and printer control only with the advanced control.
- **Options › Home Assistant split up:** "Home Assistant → PixxelSpool" and "PixxelSpool → Home Assistant"; entities can be turned on and off one by one.
- **"Next print" button:** a wireless button from Home Assistant starts the next print of the queue on its printer. Teach it under Options › Printer. Only press it when the build plate is empty.
- **Plug per printer:** assign a plug from Home Assistant to a printer and switch it in the printer card next to the light (thanks @mohoel).

### Added
- **Print queue:** collect print files, choose how many copies and print them one after the other. PixxelSpool tells you which printer a print fits and, when none does, why (model or nozzle); nozzles in the H2C's hotend rack count too. You confirm every start. Printing from the queue needs the advanced control.
- **Check 3MF reworked:** drop a file and see what the print needs: picture or 3D view, usage, cost, print time, what of it is in your storage, printer and nozzle. Straight into the queue with the number of copies. The start view explains what happens with project files (.3mf) and sliced files (.gcode.3mf).
- **Virtual printer (α alpha, not for beginners):** PixxelSpool shows up in Bambu Studio as a printer, one per model of your printers ("PS: Queue"). What you send to it goes into the queue instead of being printed. For this you replace a certificate file in Bambu Studio once; the steps for macOS and Windows are under Options › Printer, and PixxelSpool keeps the original. Easier and without any change: "Check 3MF".
- **New printer models (H3C, P3C):** a one-time note that they have not been tested with PixxelSpool yet, with a button to email us.

### Changed
- **Advanced control and remote access only with an app password.** The setup assistant has a step for it; without a password the bell reminds you (can be dismissed, comes back once after a week).
- **Printing:** tiles at the top, the queue with a note when the advanced control is off; print files up to 150 MB.
- **Nozzle of the print file** in the print dialog, in "Add to queue" and in the queue; older files in the print archive are read once more.
- **Cost estimate** uses the filament price from the slicer when nothing else is known.
- **Guide to the advanced control** in two columns on a computer, with "What it costs" and "back any time".

### Fixed
- **Light and plug:** the text "off" switched on; now only a clear on or off counts.
- **Unknown printer ID** no longer reaches another printer.
- **Uploading print files:** no empty error message any more.

## [1.3.0-beta.1] – 2026-12-13

**This is the beta of 1.3.** A new way of tidying up, a reworked bulk inventory, extended printer control, a new print
archive with 3D preview and "Print again", and two new languages. Your spools, storages and settings stay; PixxelSpool
makes a backup by itself before the update. If you use a password, you sign in once more after the update.

### Added
- **Tidying up in three steps:** choose the order (line by line, by color, or by color only), see how the storage will look, then move the spools right in the storage. Locked slots stay.
- **Bulk inventory reworked:** scan all spools, then put the new ones into the gaps or reorder the whole storage the way it is sorted now. Plus **Highlight unscanned spools** under Arrange.
- **Print archive:** PixxelSpool keeps the file of every print (up to 5 GB), with tiles, preview, colors, weight, duration, cost, filters and search.
- **3D preview:** every print in the archive to turn, zoom and step through layer by layer, also in the print card of the statistics. When infill or inner walls are hidden, it says so, and "Show everything" loads the whole print. The detail level is adjustable in the options.
- **Print again** with printer, plate, an AMS slot for each filament, bed leveling and timelapse. PixxelSpool suggests the spool from last time, otherwise the same material in the closest color, and tells you where it lies when it is not in the AMS.
- **Extended printer control** in LAN-only mode with developer mode, at your own risk: temperatures, fans, axes and bed, load and unload filament, dry the AMS. A new step in the setup assistant explains the pros and cons and shows for each printer model how to turn it on; you can turn it off again at any time.
- **AMS in the printer card** with Track Switch, hotend rack, accessories and nozzle. A scanned spool without a tag is assigned to the next AMS slot without a tag by itself, with Undo.
- **Statistics overview** and pictures of prints; removed prints can be restored for 30 days.
- **USB reader on the Home Assistant server.**
- **French and Dutch.**

### Changed
- **Calmer interface:** uniform cards, smooth transitions, the chosen spool clearly marked.
- **Prices from the Bambu Lab store (EU):** default prices for all lines with a list price, CF filaments with the right price per kg. Spools without a price of their own are updated once.
- **Factory settings delete everything,** including automatic backups, logs, pictures and the print archive.
- **Finished prints** disappear after the set time, also after a restart, and can be hidden with ×.

### Fixed
- **Storage and menus thoroughly checked:** bulk inventory, tidying up, storage settings, printers, print archive, statistics, orders, options and the phone view were tested and the problems found are fixed. Among them: credits, prices and statistics totals are right when orders change, and changes from two devices at once give a clear message.
- **Security:** sign-in lock per device, signing out ends the session, stricter protection against other sites, CSV export without formulas.
- **iPhone Duo and the home screen app:** bars, header and dialogs stay in place after folding and unfolding.

## [1.2.0-beta.1] – 2026-12-11

**This is the beta of 1.2.** 1.2 brings PixxelSpool to Home Assistant, sets up storages graphically (locked slots, several
spools of one color, a reserve for rarely used colors), adds cans, dry boxes and drying, two printers, deliveries scanned
without a tap and a wireless reader to build yourself. The details are in the alpha entry below.

### Added
- **Wireless reader finds a loose wire:** a "Loose contact" status and a wiring test that beeps at every dropout (reader firmware 0.5.4).

### Changed
- **New page for building the wireless reader:** three ways to build it (little soldering, compact, with battery), the full parts list, numbered wires, a print sheet and help when something doesn't work, also in Spanish. Thanks to @mohoel for the idea of a reader with little soldering.
- **Tidying up, colors in a sensible row:** white and pale tones first, then the colors, browns, metals and grey to black.
- **Reader page:** shows the address and pairing code to copy; new readers start without a battery.

### Fixed
- **Set up storage:** leaving it now asks whether to apply the changes.
- **Reader showed "ready" but read nothing:** after a short power dropout it now sets up the NFC module again by itself.

## [1.2.0-alpha.4] – 2026-12-11 · alpha.1 to alpha.4 combined

**The alpha versions of 1.2, summed up here.** Spools, storages, prints, prices and settings stay, and PixxelSpool makes a backup by itself
before the change. Please compare your credits with Bambu Lab once afterwards. Going back to an older version: on the
Raspberry Pi under Options › About, otherwise restore the "before-update" backup afterwards.

### Added
- **PixxelSpool for Home Assistant:** as an app with an entry and a choice of icon in the sidebar, messages through the Home Assistant app without an HTTPS address; moving your data is under Options › Backup (thanks @flotomation).
- **A backup before every update** on all platforms, including the settings, and a welcome after the update.
- **Setting up storage, redesigned:** a tile per storage, guided setup (cabinet, rod, boxes), levels with different numbers of slots, dry boxes, gaps and two rows.
- **Storage in order:** new spools go where they keep the line and color order; "Sort" suggests an order with few moves and guides you through moving the spools step by step.
- **Locking slots, several spools of one color** and a **reserve for rarely used colors** (thanks @mohoel for the ideas).
- **What goes into which storage:** materials per storage and reserve, replacing the dry zone.
- **Drying:** PixxelSpool counts how long opened spools take up moisture, suggests drying and knows cans, dry boxes, vacuum bags and "Dry now".
- **Spools in the AMS give their slot free** and **refilling during a print** with a suggestion from the reserve (thanks @mohoel for the ideas).
- **Scan a delivery without a tap:** "Store automatically" puts every scanned spool on its slot right away, "Sort in later" collects them in the reserve first.
- **Spool number** (#27) in the card, on the label and in the search.
- **Country and units:** currency, date, decimal mark, label paper, °C/°F and oz/lb; shop links lead to your Bambu Lab store.
- **PixxelSpool on your phone** in the setup assistant, on the go with Tailscale.
- **Printers:** help per model when connecting, new models recognised, camera also for A1 and P1, name a running print.
- **Two printers:** statistics can be filtered by printer, AMS list and alerts per printer.
- **More alerts** in the bell and as push messages, also when the network backup fails.
- **Edit and delete orders, credits as Bambu Lab shows them** (available, pending, redeemed) with a compare step.
- **Import from another program** (was "Import from Spoolman", no longer experimental).
- **More explanations:** a reworked tour "How it works" and ⓘ with examples in Set up storage.

### Changed
- Options divided into cards, switches count right away; updates and help under "About", backup in three groups.
- The side menu is off by default; no beta marks on single features any more.
- "Lies in" is clearer; cans and boxes show how many are taken; remaining amounts from the AMS no longer jump around (thanks @mohoel).
- Credentials are only backed up with a password; "Report a bug" goes through GitHub.

### Fixed
- **Safer data:** nothing lost when saving at the same time or during a power cut, damaged backups are refused.
- **A1 and A1 mini:** spools in the AMS lite no longer jump to 100 %. Please weigh started spools that were in the AMS lite once.
- **Print amounts are read far more often,** also on the A1, for prints sent through Bambu Cloud and for prints started on the printer; a spool changed during a print shares the amount between both spools.
- **Orders and deliveries:** spools go to the right order, credits only count once they are credited; a spare spool scanned for the first time no longer counts as delivered (thanks @mohoel).
- **USB reader search** no longer disturbs Zigbee, Thread or Z-Wave sticks.
- Reserves with up to 99 areas and ⓘ explanations in the statistics (thanks @mohoel); pairing code without a space (thanks @flotomation).
- Many small fixes for empty spools, the dryer, sensors in °F, notifications and the layout (Home Assistant app, Safari, narrow windows).

## [1.1.0-beta.4] – 2026-12-05

Import from Spoolman and polish. After this, new features paused until the Home Assistant app was ready.

### Added
- **Import from Spoolman (experimental):** Options › Storage, from a running Spoolman or its export, with a preview and a backup first.

### Fixed
- Small fixes in the options, the setup assistant, statistics and currency.

## [1.1.0-beta.3] – 2026-12-05

Your own currency, deliveries straight into the reserve, less motion and smoother scrolling.

### Added
- **PixxelSpool on the home screen** of your phone, with a QR code and instructions.
- **Scan a delivery straight into the reserve** (idea: @mohoel).
- **Reduce motion,** per device.
- **Currency:** €, $, £, CHF or your own symbol; shop prices only apply in euros.

### Changed
- Search on the phone as a magnifier in the header; shopping list and running orders easier to read.
- Set up storage, the storage help and the tour in the new look; the classic detail view is gone; history more compact.
- Slot codes in English and Spanish, offered once to existing installations.

### Fixed
- Smoother scrolling, especially on 120 Hz displays; switches slide instead of jumping.
- Reserves in the setup assistant, scrolling in the storage preview, your own printer picture.

## [1.1.0-beta.2] – 2026-12-05

Security and bug fixes.

### Security
- Several security improvements, updating is recommended. Without an app password PixxelSpool now only opens under local addresses; for your own domain set a password (in Docker you can also use `PIXXELSPOOL_HOSTS`).

### Changed
- A new address for the printer, Home Assistant or the network backup asks for its credentials again.
- New sounds; tabs, period, filters and the options list as glass switches.

### Fixed
- Menus left open, beeps on opening for old warnings, the look of AMS spools in the storage, clear error messages.

## [1.1.0-beta.1] – 2026-12-05

A new look: Liquid Glass all over the app and a new detail view for spools, colors and prints.

### Added
- **Liquid Glass:** cards, menus and windows of glass, a glass tab bar on phones.
- **New detail view** for spools, colors and prints; the print card has amounts, project and rename in one place.
- A short film about the new design, a new loading screen.

### Changed
- Smooth transitions, questions as a glass alert, the printer card with the camera always shown, options with switches.

### Fixed
- The camera picture no longer stops, the page behind dialogs no longer scrolls, small fixes on phones.

## [1.0.0-beta.18] – 2026-12-04 · beta.2 to beta.18 combined

The betas of 1.0 between 25 Nov and 4 Dec: orders, labels, the wireless reader to build yourself and a catalog like the Bambu Lab store.

### Added
- **"Check 3MF"** with costs per filament and a filament check at print start; usage and costs per print, projects, price history and amounts entered by hand.
- **Orders and shopping list:** prices, shipping, volume discount, credits and parcels; "Scan delivery" ticks off new spools and suggests slots.
- **Labels** for spools and storage slots, for label printers or A4, landscape or portrait, as PDF, per color and with a choice of QR code target (thanks @mohoel).
- **Wireless NFC reader to build yourself** (ESP32 and PN532) with pairing code, battery level, sleep time, update over Wi-Fi and an installer page with parts lists and wiring diagrams.
- **Catalog like the Bambu Lab store:** current names, "refill only", RRP and info per line; colors no longer sold are marked.
- **Storage:** front and back row per level, reserves as their own entries, also without a storage; a hint when ordering if there is not enough room.
- **Printers:** AMS HT, Filament Track Switch and hotends on the H2C; adjustable how long finished prints stay shown.
- "Today" bar with room air from Home Assistant, how long a color lasts, CSV export, statistics with a free time range, **Docker** (amd64 and arm64).
- "Report a bug" through GitHub with the details filled in.

### Changed
- **Phone layout with a tab bar at the bottom;** all views the same width; Options and NFC readers re-sorted.
- Drag to sort only after "Sort" and with "Apply"; "Undo" instead of a question.
- Calmer status: one ready reader is enough for green, sleeping readers are orange.

### Security
- Several security improvements to the web interface, restore and sign-in.

### Fixed
- External holders, printers without AMS, spools without a Bambu chip and the active slot on the H2 are recorded correctly; a restart no longer books the last print twice.
- Labels in Safari and in the home-screen app on the iPhone; large 3MF files faster.
- Wireless reader: stayed silent after a loose contact or showed "online"/"offline" wrongly; a Wi-Fi update installed the old firmware.
- Layout on iPhone, iPhone Duo and iPad and many small display errors.

## [1.0.0-beta.1] – 2026-11-19

### First beta
- First beta of **PixxelSpool by pixxelhoff**: storage management for 3D filament (Bambu Lab) with NFC reader, printer and AMS connection, Home Assistant, backups, password and passkeys, remote access via Tailscale. Raspberry Pi, Windows app and Mac app share this version.
- From now on only bug fixes are collected and released in bundles; no new features before the final 1.0.0.
- Options › System › Updates: "Offer pre-releases" has the steps **Off**, **Beta** and **Alpha**.
- Developed privately before this; the earlier public versions were `1.0.0-alpha.1` to `1.0.0-alpha.97`.

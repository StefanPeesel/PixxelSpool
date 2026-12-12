# Changelog – PixxelSpool

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow [SemVer](https://semver.org/)
(MAJOR.MINOR.PATCH: MAJOR = rework with data migration, MINOR = new feature, PATCH = bug fix).
Pre-releases are tagged `-alpha.N`, `-beta.N` and `-rc.N`; they are only offered to installations that already
run a pre-release. The Raspberry Pi, the Windows app and the Mac app share one version number. Fixes for the apps only
get the current version plus `-patch.N` (e.g. 1.0.0-patch.1); the Pi does not offer those.

The German changelog is [CHANGELOG.de.md](CHANGELOG.de.md).

## [Unreleased]

### Added
- **Statistics overview:** the stock by material as a ring, a ring of all spools in their real colors, how the spools stand (in storage, in the AMS, opened, refills) and how long the filament lasts at the usage of the last 90 days.
- **USB reader in the Home Assistant app:** a reader on a USB cable works there too, plugged into the Home Assistant server. Card readers such as the ACR122U are found by themselves, for a PN532 board choose its port in the options; Zigbee and Thread sticks are not listed there. The wireless reader stays the way to go.
- **Print archive:** PixxelSpool keeps the print file of every print (up to 5 GB, the files printed longest ago go first; Options › Printer). From the print card or under Print › Print archive you print a file again (printer, plate, a slot for each filament as PixxelSpool suggests it, bed leveling, timelapse) or download it for Bambu Studio. Printing again needs the advanced control (LAN mode). Files still on the printers' SD cards are taken over once. In the Home Assistant app the files stay out of the backups unless you switch that on.
- **Print pictures:** recorded prints show the plate picture from the print file, small in the list and large in the print card. Earlier prints get theirs once, while their file is still on the printer.
- **French and Dutch:** PixxelSpool, the wireless reader page and the Home Assistant app now also speak French and Dutch (choose under Options › Language, country and units). Slot codes in these languages: RE for reserves, A for the back row, D (French) or V (Dutch) for the front row.

### Changed
- **Intro:** the 0.5× button is now 2×, for a faster run-through.
- **Tidying up, checked with many storages and settings:** two spools could end up on one slot when a spool was put on a slot by hand in a full storage, a spool could be put into a storage that does not take its material, spools of other brands are in color order also with “By Bambu number”.
- **Tidying up in three steps, as one mode over the storage:** the steps on top, a glass bar at the bottom; the spools are moved right in the storage (the spool to take pulses, its new slot is framed), “Later” leaves a small pill to come back to it; “Arrange” in the storage head holds “Reorder” and “Move by hand”. 1. choose how: line by line, or by color across the lines (each material on its own), looks such as translucent, silk, glitter or metal as blocks of their own, a free slot after each line or block, each starting on a new level; the lines or blocks stand close together from the first slot, the free slots at the end; it starts from the storage's settings. 2. a preview of the storage as it will be: tap a spool, then the slot where it should go, or keep it where it is; switch between now and after. 3. move the spools: a scanned spool now stays in the list and shows big where it goes, instead of jumping back to the storage. Colors on order can get their slot kept free. The color order starts with the neutral tones: white and the pale tones such as beige, then black and anthracite, then grey (greyish blue too), then the colors as in a rainbow from red to pink, then the browns from light to dark and the metals: gold, silver, bronze, copper. Spools in the AMS get their slot in the order too and go there when they come back, instead of staying where they are. In the storage, **Reorder** and **Move** are two buttons now; Move also works by tapping on phones.

### Fixed
- **iPhone Duo: tab bar halfway up the screen:** opened on the outer display, unfolded and folded again, the tab bar no longer stayed at the bottom while scrolling. PixxelSpool now lays the page out anew after every change of screen size.

## [1.2.0-beta.1] – 2026-12-11

**This is the beta of 1.2.** Coming from 1.1.0-beta.4? 1.2 brings PixxelSpool to Home Assistant, sets up storages
graphically (locked slots, several spools of one color, a reserve for rarely used colors, "Storage in order"), adds
cans, dry boxes and drying, two printers, deliveries scanned without a tap and a wireless reader to build yourself.
Your spools, storages and settings stay; PixxelSpool makes a backup by itself before the update. The details are in
the alpha entries below.

### Added
- **Wireless reader finds a loose wire:** PixxelSpool shows "Loose contact" when the NFC module keeps dropping out. "Wiring test" on the reader's page then beeps at every dropout while you move one wire after the other (reader firmware 0.5.4).

### Changed
- **New page for building the wireless reader:** three ways to build it (little soldering, compact, with battery) with a solder joint counter, the full parts list, clearer pictures with numbered wires, a print sheet, checks with the multimeter for the battery, help when something doesn't work, and Spanish. Thanks to @mohoel for the idea of a reader with little soldering.
- **Tidying up, colors in a sensible row:** white and pale tones first, then the colors, the browns, the metals (gold, bronze, copper, silver) and grey to black. Beige, brown and bronze no longer end up between yellow, orange and red.
- **Code at hand:** if you open the reader page with "Install reader firmware", it shows your PixxelSpool address and the pairing code to copy.
- **New wireless readers start without a battery:** for a handheld reader, switch on "Battery fitted" on its page. Readers that are already set up keep their setting.

### Fixed
- **Storage changes not applied by mistake:** leaving "Set up storage" in any way now asks whether to apply the changes, and the Apply button stays in sight at the bottom while there are some.
- **Reader showed "ready" but read nothing:** after a short power dropout, the NFC module stayed silent until the reader was restarted. The reader now notices and sets it up again by itself.

## [1.2.0-alpha.4] – 2026-12-11

### Added
- **Scan a delivery without a tap:** with the new switch "Store automatically" in the delivery bar, every scanned spool goes to its slot right away. The bar shows which one, and with "Other slot" you change it.
- **Scan everything first, then sort it in once:** with "Sort in later", new spools stay in the reserve for now. "Suggest order" now includes spools from the reserve whose color has no place in the storage yet, so old and new spools are moved only once.
- **"All done" when tidying up:** with many spools, take them all out, fill the storage along the list and confirm once instead of spool by spool.

### Changed
- **Colors in the delivery bar are readable:** the color comes first now, the material below it. Before, only the beginning of the material was left when a delivery had several.
- **No reader, clear message:** when no NFC reader is connected, or the wireless reader is asleep, the delivery bar and the bulk inventory say so.
- **Bulk inventory:** "Cancel" asks first when spools have been scanned already, and for ordered colors "Yes, from the order" is the highlighted answer.

### Fixed
- **No scanned spool gets lost any more:** if you scanned the next spool before storing the one before, that one disappeared without a word. Now the delivery bar remembers it and you can store it later.
- **Empty page after tidying up:** once the last spool was moved, the page stayed empty until it was reloaded.

## [1.2.0-alpha.3] – 2026-12-11

### Changed
- **"Lies in" is clearer:** cans, boxes and "Open" are listed together now, "Cancel" is below them, and the place where the spool lies at the moment is highlighted. In other windows too, "Cancel" is no longer between the answers.

### Fixed
- **"Spools in the AMS give their slot free" takes effect right away:** so far the switch only counted for spools that went into the AMS afterwards. Now the slots of spools that are already in the AMS become free too, and PixxelSpool says how many. If the switch was on already, the update catches up on it. When you switch it off, they get their old slot back if it is still free. Thanks to @mohoel for the report.
- **Status menu easier to read:** the background showed sharply through the text. Now it is blurred like in the notifications.

## [1.2.0-alpha.2] – 2026-12-10

### Added
- **Messages through the Home Assistant app:** PixxelSpool can now send its notifications (print finished, printer errors, spool almost empty …) to the Home Assistant app on your phone, without an HTTPS address. Turn it on under Options › Push notifications › Through the Home Assistant app, for each phone. It is off until you do.
- **A clear message when the port is in use:** if another service already uses the same port, PixxelSpool now says so in the log, with what to do about it, and as a Home Assistant app also in Home Assistant's notifications. Thanks to @flotomation for the report.
- **Home Assistant: choose the icon in the sidebar:** in the app's configuration under “Sidebar icon”. There is also the PixxelSpool mark in one color; it needs a small file in Home Assistant, the app's documentation shows how. Thanks to @flotomation for the idea.

### Changed
- **Steadier remaining amounts:** the value from the AMS goes up and down by a few percent while printing. PixxelSpool now only takes over changes of 3 percentage points or more, and no longer the 0 % that an AMS reports briefly when a spool is put in.
- **Cans and boxes:** the suggestions now say what the button does: “Lies inside” notes that a spool is already in there, and “All lie inside” does it for the whole list at once. Next to it you see how many are taken, e.g. 6 of 8. Thanks to @mohoel for the report.
- **Fewer windows after an update:** three old notes (reserves, country and units, codes and currency) no longer pop up. What still matters of them is in the welcome to 1.2.
- **Optimized for the iPhone Duo:** unfolded and held upright, the header is now slim and the menu sits at the bottom within thumb reach. That leaves more room for your storage, and it works the same folded and unfolded.

### Fixed
- **A1 and A1 mini: spools in the AMS lite no longer jump to 100 %, please weigh started ones once:** The AMS lite can't measure how much is left and always reports 100 %. PixxelSpool took that over, even for weighed spools, and an empty spool counted as full again. Now the amount stays and every print is counted off. Amounts that are already wrong are not corrected by the update: please weigh started spools that were in the AMS lite once (or put them into another AMS).
- **No more gaps in the Home Assistant app on the iPhone:** opened from the sidebar, PixxelSpool kept the distance to the camera and the clock a second time. That left an empty strip at the top, and on the iPhone Duo one on the right.
- **“Spools in the AMS give their slot free” can be turned on:** a click on the switch only opened the explanation. Thanks to @mohoel for the report.
- **Reserve is readable again:** the color dots were squeezed into thin lines and the entries had no spacing. Dragging spools out of the reserve while sorting and highlighting a spool found in the search work there again too, and the colors of your own brands look right again. Thanks to @mohoel for the report.
- **Storage tiles no longer overlap:** in Safari the tiles slid over each other after the window had been made small and large again.
- **The menu bar stays in one row:** it no longer jumps to a second row when the window gets narrower, but takes less room step by step. On upright tablets printers and climate now stand next to each other above the storage.
- **Spools in the AMS without a slot show up everywhere again:** with “Spools in the AMS give their slot free” they were missing in the list, under projects and when adding amounts to a print.
- **A spool changed during a print:** AMS lite and spools without a chip: the amount is now shared between the old and the new spool. Before, the new one was charged with all of it. If the print file can only be read later, the spools that were in the AMS during the print count.
- **The app's language reaches notifications, labels and release notes:** if it was already selected at the first start, these stayed in English.
- **“Dry now” ends on time:** the spool stayed “in the dryer” until the next day.
- **Cans and boxes also count unopened spools:** they need a place in there just the same, so far they were missing from the number taken.
- **Small things:** a new spool taken over from the AMS no longer starts at 0 %, a failed change while sorting is no longer reported as done, and amounts of a print can also be corrected when the spool is out of the AMS.
- **Where the chip sits on Bambu Lab spools:** the hints now say it is usually, not always, under the logo. Thanks to @mohoel for the report.

## [1.2.0-alpha.1] – 2026-12-10

**This is an alpha version.** Bugs from 1.1 beta.4 are fixed. With this many new features, new ones may have crept in. If you
notice something, please report it under Options › About › Report a bug.

**If you already use PixxelSpool:** spools, storages, prints, prices and settings stay, there is nothing to set up again.
PixxelSpool makes a backup by itself before the change (Options › Backup). When you open it the first time, a short overview
shows what was taken over and what is different now. Please compare your credits with Bambu Lab once right afterwards. Going
back to an older version: on the Raspberry Pi under Options › About. With Docker, Windows, Mac or Home Assistant, restore the
“before-update” backup after going back.

### Added
- **PixxelSpool for Home Assistant:** PixxelSpool is now also available as an app right in Home Assistant, with an entry in the sidebar. Options › Backup › “Move to Home Assistant” shows step by step how your data moves.
- **Welcome after the update:** Coming from an older version, you see once what was taken over, the big news and what to check. At the end PixxelSpool suggests going through the setup assistant once more: your data is already filled in there, and you can stop at any time. Later under Options › About.
- **A backup before every update, everywhere:** At the first start of a new version PixxelSpool backs up the data first, now also with Docker, Windows, Mac and Home Assistant. All automatic backups now include the settings (storages, orders, credits).
- **Setting up storage, redesigned:** Each storage is a tile with its picture, next to it “Add another storage” and “Add reserve”. The tiles stay where they are, the chosen storage opens below them. A new storage first asks where you store your spools (cabinet or shelf, rod, boxes), then how many levels and spools; the large picture grows along smoothly and counts the slots. Everything else is under “More settings”, and the code comes from the name. A film of its own shows it in a workshop with a cabinet, a rod, boxes and a crate.
- **PixxelSpool on your phone, right in the setup assistant:** a new step asks whether you want to use PixxelSpool only at home or also on the go. At home the QR code is enough. For on the go it leads you through Tailscale: install it, sign in, turn on the safe address, then the phone, and each part opens by itself once the one before is done. If your Tailscale account first has to allow HTTPS, PixxelSpool now shows the right link and goes on by itself afterwards. On Windows a freshly installed Tailscale is found without a restart. Docker gets instructions of its own. (Not in the Home Assistant app, there you use Home Assistant's own app.)
- **Connecting the printer, matching the model:** the ⓘ at the IP address, serial number and access code shows where the display of your printer lists the value. The menus differ between H2, X1 and P2S, the P1 and the A1. H2S, H2D Pro, H3C, P2S, P3C, X2D and A2L are now recognised by name.
- **No made-up readings any more:** the A1, P1P and P1S have no temperature sensor in the chamber, the AMS lite none for humidity and temperature. PixxelSpool showed 5 °C and 0 % there, now nothing is shown.
- **More explanations:** the tour "How it works" is reworked: 11 chapters with a plain progress bar on top (tap to jump), among them the AMS (slot reserved or free), storage with levels of their own and dry boxes, several storages with their material (the same workshop as in the film about setting up storage), colors and restocking with recording an order and the real price per spool, and drying and climate. In Options › Set up storage, the reserve, "What goes in here?", "Dry place", boxes, cans and "Spools in the AMS give their slot free" each have an ⓘ with an example and a small sketch; the "?" in the top right corner explains everything at once and opens by itself in the assistant.
- **What goes into which storage:** each storage and reserve now says which materials go in (Everything, Moisture-sensitive, or PLA · PETG · TPU · ABS/ASA · PA/PC & technical · Support/PVA · Other). A new spool goes first into a storage that names its material, then into one for everything, then into the reserve. This replaces the "Dry zone": a storage with the dry zone now takes the moisture-sensitive materials, the others PLA.
- **Dry place and drying:** the dry zone switch is now the question "Is this place dry?" (closed, desiccant or dehumidifier). PixxelSpool counts how long an opened spool takes up moisture and suggests drying it; on a dry place that takes twice as long. With a humidity sensor below its limit, in a vacuum bag or in a can or box with desiccant drying never becomes due; in a can without desiccant it takes twice as long; in the AMS the counting goes on normally. Each spool shows "Until drying: 23 of 28 days · counts half as fast".
- **Cans, dry boxes and vacuum bags:** Options › Set up storage lists them: kind, how many, spools in each, with or without desiccant. A spool shows what it lies in (its slot stays). PixxelSpool says which opened spools should go in first (most sensitive, rarely used) and when all are full, which ones to swap. If you like, it reminds you to check the desiccant (only as a note, never as push).
- **Dry now:** a spool can go into the filament dryer for a number of hours. PixxelSpool keeps the time, marks the spool as dried when it is over and tells you in the bell (no push). No device is controlled.
- **Boxes as a storage:** besides rods and levels a storage can be divided into boxes (e.g. 6 boxes of 4 spools). Slot codes like B-3-2, one label per box.
- **Spool number:** every spool shows its number (#27) in its card and, if you like, on the spool label. Typing “#27” in the search finds it.
- **Refilled during a print:** the AMS reads a chip only after the print. PixxelSpool now suggests spools from the reserve (oldest first) for the slot, and corrects a wrong choice by itself once the chip has been read. Thanks to @mohoel for the idea.
- **Spools in the AMS give their slot free (switch):** under Options › Set up storage. If you have fewer slots than spools, another spool can use the slot while one is in the AMS; when it comes out, PixxelSpool suggests a free slot (otherwise the reserve). Off by default. Thanks to @mohoel for the idea.
- **Storage set up graphically:** under "Slots" each level (rod, box) is a line of tiles: "+ Level" adds one, − and + (or typing the number) set its slots, so levels can differ (e.g. 12, 12, 8). Tap a slot to make it a dry box, keep it for certain materials (e.g. only TPU) or remove it, also several side by side, for example where a crate stands. Behind it the numbers go on: 1 2 3 [crate] 4 5 6. For a storage you already use, PixxelSpool first asks whether to count on (the spools move along) or to keep the numbers. With two rows of spools, the front and the back slot are set one by one. The storage view leaves a gap there and marks dry boxes with a drop.
- **Several spools of one color (per storage):** a switch per storage. Off: one slot per color, further spools go into the reserve. On: a further spool gets the slot next to it. Thanks to @mohoel for the idea.
- **Locking slots:** "Lock slot" in a spool's menu keeps its slot free, either only for this color or for the whole line, even when the spool is empty. The next matching spool gets it first, other spools go to another slot or into the reserve. "Select" does it for several spools at once, and each storage has the switch "Does every color keep its slot here?". An empty locked slot shows its color faintly; tap it to unlock it or to put the color on the shopping list. If you put something else there by hand, PixxelSpool asks first.
- **Nothing gets lost:** leaving "Set up storage" or the sort mode without applying now asks: apply, discard or keep editing.
- **Reserve for rarely used colors:** a reserve can also take colors not printed for a while ("Also rarely used colors", 3 months unless you set otherwise per reserve). When the storage is full and a new color comes, PixxelSpool suggests: "PLA Marble Red (5 months not used) goes into the reserve, S-2-4 becomes free". Printed again, the color gets a free slot in storage. Thanks to @mohoel for the idea.
- **Storage in order:** a new spool now goes to the free slot that keeps its line and color order best (Silk next to Silk, colors by number), no longer simply the first free one. And "Sort" (now on every device, not only with a mouse) can suggest an order: the lines together, in each line the colors, with as few moves as possible. You see the result on the grid first, then move step by step under "Reorganize": take a spool out and hold it to the reader, PixxelSpool shows where it goes. Each line stands together without gaps; free slots stay between the lines, room for the next spool. When spools have to swap in a ring, one is held in the hand for a moment. Spools you put on a slot yourself move along only if you say so. Spools in the AMS, dry boxes and slots kept for certain materials stay as they are. Under Set up storage: colors within a line by color (white, yellow, orange, red … black, the default) or by Bambu number, and per storage "Each line starts on a new level".
- **Import from another program:** Options › Import from another program (was “Import from Spoolman”, no longer experimental). New installations find a link to it in the hint about the bulk inventory. For a PixxelSpool backup it leads straight to the restore.
- **A notice when the network backup fails:** in the bell and as a push message, with the reason. It comes in the morning instead of at night, and at most once a week while it keeps failing. Can be switched off under Options › Notifications.
- **Credentials are only backed up with a password:** whoever includes the Home Assistant token and the printer access code in the backup file now always sets a password for it. Older backups can still be restored.
- **Country and units:** a new step in the setup assistant ("Where are you at home?") and Options › Language, country and units. The country suggests currency, date and time format, decimal mark, label paper (A4 or US Letter) and °C or °F; each can be changed. Weights can be shown in oz/lb (g/kg stays the default everywhere). Shop links and the QR codes on color labels lead to your Bambu Lab store (all 9 stores). With Home Assistant connected, its country, currency and temperature unit are suggested. Stored values stay in grams and °C. Installations from before see once what is set and can adjust it.
- **Dates everywhere in your format:** lists, history, statistics, prints and labels use the date format from the options (before, many places showed “9 Dec 2026”).
- **Setup assistant, reader step:** the step explains what the NFC reader does (Bambu Lab spools have a chip under the logo), and a wireless reader can be paired right there as the second choice. The tour "How it works" introduces the reader before it is used.
- **Texts for your installation:** the tour, the privacy page and Options › System talk about what PixxelSpool runs on (Raspberry Pi, Mac, Windows PC, server) instead of listing all of them. The choice "PN532 via I2C" and the I2C hint only show on the Raspberry Pi.
- **Camera for A1 and P1** (#190): the camera image now also works with the A1, A1 mini, P1P and P1S (about one picture per second). Until now only the X1 and H2 series were supported.
- **Name a running print** (#192): tap the print's name in the printer card or the print view to give it a name and a project. PixxelSpool remembers both for the print file: the statistics take them over, and the next print of the same file gets them too. Names read better: "Medaille_2_Platz_v6.gcode.3mf" shows as "Medaille 2 Platz v6", on up to two lines instead of being cut off.
- **Two printers:** statistics can be filtered by printer (all / one printer) for usage, cost, prints and projects. The AMS list shows the number of loaded slots and the humidity per printer (an AMS lite has no humidity sensor, so none is shown). The humidity warning and the spool list in "Add amounts" name the printer.
- **More alerts in the bell and as push messages:** a color below its minimum stock, a low battery in the wireless reader, CO₂ or fine dust above the limit, and humidity in the AMS, now also with the automatic limit for the loaded material. Room air and minimum stock only show up in the bell unless you switch on their push message. Each can be switched off under Options › Alerts and Options › Push notifications. Automatic limit in the AMS: PLA 50 % (40 % until now), PETG and ABS 30 %, TPU, PA and PC 20 %.
- **Edit and delete orders:** under Options › Orders and Bambu Lab credits. Day, prices, shipping and credits can be corrected later; the price per spool is worked out again, also for spools that have arrived. Prices entered by hand stay. Deleting an order gives the credits back, and what is still on the way can go back on the shopping list.
- **Credits as Bambu Lab shows them:** available, pending (with the expected day) and redeemed are listed separately. “Compare with Bambu Lab” takes over the numbers from the credits page in the shop and works out which orders are still pending there. You can enter the day an order arrived.

### Changed
- **The side menu is off for now,** on all devices. If you switched it on yourself, it stays; otherwise set it to “Automatic” or “On” under Options › App.
- **Options tidied up:** updates are now under “About”, “Show how long a color lasts” under Shopping › Minimum stock, and the help under “About”.
- **Options, newly arranged:** alerts, push notifications, printers, Home Assistant, and orders and credits are divided into cards. Switches, sensors and limits count right away, without “Save”.
- **Used-up spools by month:** earlier years in one group each, with a search. Until now only the newest 200 were shown.
- **Options › Backup, tidier:** three groups: automatic, download, restore. The network backup is a switch, its fields only show while you set it up or change it.
- **Reporting a bug goes through GitHub:** “Report by e-mail” became a general “Contact” button under Options › About.
- **Options:** an opened section stays in the shared card and unfolds downwards instead of turning into a card of its own.
- **No beta marks on single features any more:** wireless readers, the side menu, spools without a Bambu tag in the AMS and the camera image are now a regular part of PixxelSpool.

### Fixed
- **Saving at the same time:** When two devices changed orders, credits or the shopping list at the same moment, one of the changes could get lost.
- **Settings after a power cut:** A power cut while saving could leave the file with storages and orders empty. It is now written in one step, and a damaged one is replaced by the latest copy.
- **Damaged backups:** A backup PixxelSpool can't read is refused before it replaces anything. Until now the app could fail to start afterwards.
- **Old orders no longer disappear by themselves:** PixxelSpool deleted orders when no spool of their colors ever arrived. Now that is up to you.
- **Empty spools** can no longer be swapped or put into storage, so they don't take up a slot any more.
- **Release notes** no longer break off in the middle of a sentence; long ones unfold point by point.
- **Renamed sensors:** when a sensor no longer exists in Home Assistant under its old name, Options › Home Assistant now says so. Until now it only showed “none”.
- **Credits were added too early:** up to beta.4, credits earned counted as available right when you ordered. PixxelSpool points out such orders, and comparing the numbers once sets them right.
- **Notice about the network backup in the bell:** tapping it now opens the Backup section too.
- **An ordered spool put straight into the AMS:** PixxelSpool now asks whether it came with the open order. If so, it takes over the price and refill and ticks it off there. “Scan delivery” shows spools that already arrived as ticked, with their slot, instead of leaving them out. A delivered spool is no longer mistaken for an unscanned one of the same color in storage, also when scanned at the reader.
- **The same color in several orders:** PixxelSpool remembers for each spool which order it came with. If the newer one arrives first, it is ticked off there and gets that price. If the color is on its way more than once, it asks for the order.
- **Bulk inventory and “Add spool manually” with an open order:** PixxelSpool asks whether the spools came with the order. Older spools no longer tick it off, delivered ones get price and refill.
- **Empty spool in the AMS:** A spool marked as empty stays empty even while it is still in the AMS, and its empty spool is counted only once. For refills the count is right again after “Undo”, too.
- **“Spools in the AMS give their slot free”:** When a spool is empty, PixxelSpool suggests one from the reserve again. Spools assigned by hand now give their slot free as well.
- **Spool put from the dryer into the AMS:** It no longer counts as “in the dryer”.
- Storage setup: a reserve can also be assigned to a storage that was only just added. “Apply” is only active when there is something to apply, and the message afterwards goes away again.
- Drying and rarely used colors: the explanations now say what applies to unopened spools.
- The ⓘ explanations have a title and an X. They also close when you tap beside them or scroll. On the iPhone, the bell, the status and the “⋯” menus now close as well when you tap an empty area.
- The glass switches glide cleanly to the new choice. Before, the knob jumped after saving, and the text showed twice under the glass.
- Pairing a wireless reader: the pairing code copied from PixxelSpool no longer has a space, so it can be pasted straight into the reader's page (thanks @flotomation).
- **A spare spool scanned for the first time counted as delivered** for an open order of that color. PixxelSpool now asks whether it came with the order (#180, thanks @mohoel).
- Reserves can have up to 99 reserve areas instead of 9 (thanks @mohoel).
- Statistics: stock value, spending and the cost of the filament used each have an ⓘ that explains what is counted, for example why the stock value differs from what you paid (thanks @mohoel).
- Home Assistant sensors in °F (or K) are converted to °C instead of being shown as °C.
- Detailed log: the Home Assistant connection writes a line only when its sensors change, not every 30 seconds.
- "Drying recommended": a tap on the notification (bell or push) opens the spool, with several spools the list "Drying recommended". Push notifications for a slot open that slot again.
- New installations no longer show the notes meant for people coming from an older version ("Reserves on their own", "Codes and currency") after the setup assistant.
- Print card: while you add amounts, the big "Add amounts" button and the "…" menu step aside, so the editor's own Cancel and Save are easy to find.
- Print view: while a print runs whose amounts could not be read, the card no longer says "No print job": it shows the running print, and with several printers all of them, also next to another printer's filament check.
- Print amounts are read far more often:
  - A1: it only reports at the start of a print which filament comes from which slot. When PixxelSpool started later, the amounts stayed empty. PixxelSpool now recognises the slot by material and colour and by the slot that is printing.
  - If the print file could not be read during the print, PixxelSpool tries again after the print and fills in the amounts. The notice “Print file could not be read” only comes when that fails too.
  - A1 and other printers without the H2's Filament Track Switch: the print file was looked for in the wrong folder, and their slot mapping was ignored, so the amounts were always missing.
  - Prints sent through Bambu Cloud: PixxelSpool asked for the print file before the printer had downloaded it and then gave up. It now asks again for a few minutes.
  - Prints started on the printer itself: they all had the same job number, so a second one on the same day was not recorded. If the file still can't be read, the amounts of an earlier print of the same file on the same printer are used, and the print card says so.
  - The file is always read from the printer's SD card or USB stick, nothing goes through the cloud.
  - Same file name, different print: PixxelSpool now compares the print time. An old file of the same name on the printer is no longer taken for the new print, and the amounts of an earlier print are only used when the time matches. After the print PixxelSpool then reads the file once more.
- Correcting the amounts of a print: saving failed when a spool assigned to the AMS by hand was involved.
- USB reader search: Zigbee, Thread and Z-Wave sticks (e.g. Sonoff Zigbee/Thread dongles, Home Assistant SkyConnect/ZBT-1, ConBee, SMLIGHT) are no longer probed for a PN532 board. They use the same USB-serial chips, and probing them could reset the stick and take Zigbee or Thread down in Home Assistant or Zigbee2MQTT on the same computer. A port set by hand is still used.
- Docker and Home Assistant app log: the container healthcheck (one request a minute) no longer adds a line to the access log.

## [1.1.0-beta.4] – 2026-12-05

Import from Spoolman (experimental) and polish.

**Note: new features are on hold.** Until PixxelSpool runs in Home Assistant, only bug fixes will be added, no new features. Next up is a Home Assistant app: PixxelSpool runs directly on your HA server and opens in the sidebar. After that comes an integration via HACS, with entities for stock, colors running low and deliveries. For the HA app, the wireless reader will be the recommended reader. Please keep reporting bugs as usual, they will be fixed.

### Added
- **Import from Spoolman (experimental):** Options › Storage › Import from Spoolman. Reads your spools from a running Spoolman (address) or from its JSON/CSV export – nothing is changed in Spoolman. A preview shows the matching catalog color for each Bambu Lab spool and an own color for other brands; only what you confirm is taken over, after a backup. Imported spools are recognized on a second import. So far only tested with sample data – feedback welcome.

### Fixed
- Options and the left column: while scrolling they stay below the header instead of sliding under it (on screens where the header has two rows).
- Setup assistant: tapping Next twice quickly no longer stacks several confirmation questions.
- Statistics: “Stock by material” shows a short note instead of an empty card when nothing is in stock yet.
- Currency: the symbol is cleaned up more strictly when saved; “EUR” becomes €.

## [1.1.0-beta.3] – 2026-12-05

Your own currency, deliveries straight into the reserve, an option for less motion, PixxelSpool on the iPhone home screen, smoother scrolling and a lot of polish.

### Added
- **PixxelSpool on the iPhone:** after the setup a QR code and three steps show how to put PixxelSpool on the home screen of an iPhone (with a hint for Android). Without remote access it says that the address only works in your home network. You find it again under Options › Help.
- **Delivery scan into the reserve:** a newly scanned spool can go straight to the reserve (**To reserve** next to **Store here**, also in the delivery bar). Turn on **All into the reserve** in the delivery bar and every spool you scan for that delivery goes there. Idea: @mohoel.
- **Reduce motion** (Options › Appearance, per device): no animations, transitions, moving glass or hopping logo. It is always on when your system asks for reduced motion.
- **Currency:** choose €, $, £, CHF or any symbol, on the last page of the setup wizard and under Options › Language and format. The prices of the Bambu Lab shop are euros: with another currency they are not shown or used, only your own prices count.

### Changed
- Phone: the search no longer takes a row of its own. It rests as a round magnifier next to the bell and opens over the header when you tap it (the × closes it again), so the header is one row shorter.
- Shopping list: colors that are out of stock move to the end of the list, and a row glides smoothly to its new place when its state changes. Once nothing is left on it (for example after recording an order), its window closes by itself.
- Running orders are easier to read: a state label (ordered, shipped, arrived) next to the title, the spools grouped by line as small tiles with the price once per line, the parcel with carrier and tracking number in one line, and one scan button when a single parcel holds everything. Shop, refill, state and quantity still come with “Edit”.
- After the setup: the tour of the screen comes first, the questions about spools the AMS found come after it.
- Setup wizard: the light/dark switch is only shown on the welcome page.
- The classic detail view is gone: spools, colors and prints always open in the new design (the switch in Options › Appearance is removed).
- The animated tour in the setup wizard has the new look: a glass stage with the colour glow of the design film, lit spools and tiles, glass controls. Its texts follow the app: spools coming back from the AMS need no scan, the catalog is called Colors, Color from picture has its own chapter under Print, and reserves can be a compartment in the cabinet. Spools are sorted in the way PixxelSpool really does it: by line and in color order instead of all over the place.
- Storage setup in the new look: a small sketch of each storage (one tile per slot, occupied ones in the colour of their spool), +/− steppers, buttons instead of drop-downs where there are only two choices, the switches as a list with a short explanation and the slot codes as chips.
- Mac: the disk image opens a small, tidy window with a background picture; drag PixxelSpool onto Applications to install it.
- NFC reader: the status line names the reader only, without the port it is plugged into.
- Storage help (the “?” at Set up storage) has the new look: glass cards with the examples, and the spools stand side by side as they do on a rod or in a compartment.
- History is more compact: one card per day, one line per entry, and several columns on a wide screen.
- Storage and Colors: the tiles move a little while you scroll, they grow in as they come into view.
- Slot codes in English and Spanish: new installations use **RE** for reserves (RE-S1) and **B**/**F** (English) or **T**/**D** (Spanish) for the back and front row, instead of the German Ü, H and V. Existing installations keep their codes; in English or Spanish they are offered the switch once (together with the currency), and each letter can be picked on its own any time under Options › Set up storage (e.g. R instead of Ü for the reserve). Spools and history move along, printed labels then need reprinting.

### Fixed
- Smoother scrolling, especially on 120 Hz displays (ProMotion): the colour wash behind the page no longer has to be repainted on every scroll step, cards that scroll along no longer blur their background in every frame, and the switches are no longer measured again in every frame.
- Printer list (setup wizard and Options › Printer): your own printer picture stays inside its frame instead of sticking out at the bottom, and the printer step shows a printer icon.
- Switches that are drawn anew right after a tap (delivery bar, storage editor, remote access and others) slide over instead of jumping. The delivery scan bar slides in when it opens and out when it closes.
- Setup wizard, storage step: you can add reserves there now, and no reserve is created that you did not add.
- Storage preview: a large storage scrolls with the mouse wheel or trackpad again, also over the slots.

## [1.1.0-beta.1] – 2026-12-05

A new look: Liquid Glass all over the app, a new detail view for spools, colors and prints.

### Added
- New design in Liquid Glass: cards, menus and windows of glass, a glass tab bar on phones that gets smaller while you scroll.
- New detail view for spools, colors and prints: a head with the most important facts, tiles for stock, remaining filament, usage and cost, and the rest as a list. The classic view stays available in Options › App › Detail view.
- Spool card: tap a date to switch all dates between the date and "… days ago".
- Print card: the printer's picture in the head; amounts, project, rename and remove in one place. Recent prints in the statistics open it.
- Colors view: shopping list and running orders as two buttons, each opens a window.
- Print page: Plan a project, Check 3MF and Color from picture as buttons, each opens a window; without a print job a small status tile.
- A short film about the new design: offered once after this update, any time in Options › App.
- New loading screen.
- Options › App: "Show how long a color lasts" can be turned off.

### Changed
- Folds open and close smoothly: the content fades in and out; the ••• menus and the status and bell menus spring out of their button.
- Printer card: opened in the new design with the camera always shown, folded as tiles.
- Storage: "Today" as glass chips with icons (on phones one list); larger heads for storage, reserve and history; reserve shelves and the history (per day) as grouped lists.
- Questions as a glass alert.
- The spool card glides in and out (on phones up from the bottom and back down).
- Statistics: the time range as a segmented control in one row.
- Options: switches instead of On/Off pairs, hints under the names; Options › App in three cards; a long label no longer pushes its value to the next line; "Add spool manually" in rows.
- Color card: "+N to the shopping list" counts spools already ordered.

### Fixed
- Camera: uneven frame times from the printer no longer stop the picture every few seconds.
- Dialogs and popups: the page behind no longer scrolls (mouse wheel, color zoom, setup wizard, phone menu).
- Windows close with Escape after a redraw; a switch shows the stored value again after a failed save.
- Phones: "Add spool manually" labels sit next to their fields again; no side scrollbar.
- Options: the first section no longer jumps down when it opens.
- Status: no extra line below the storage bar.
- Phones: the list view has "View" again, to switch back to the grid.

## [1.1.0-beta.2] – 2026-12-05

Security and bug fixes. Installations with automatic security updates get it by themselves.

### Security
- Several security improvements. Updating is recommended.
- Without an app password PixxelSpool now only opens under local addresses (its IP address, `pixxelspool.local`, Tailscale and the like). If you open it under your own domain, set an app password (Options › System); in Docker you can also add the name to `PIXXELSPOOL_HOSTS`.
- Tip: set a password (Options › System) when other people use your network or you use remote access.

### Changed
- A new address for the printer, Home Assistant or the network backup asks for its access code, token or password again.
- New, more modern sounds for a read spool, errors and notes; a note now sounds clearly different from a scan.
- The statistics tabs, the period, the catalog filter and the options list are glass switches now: the selection glides over like a drop of glass, as in the tab bar.

### Fixed
- ••• and View menus: a script error stopped their animation and could leave a menu open; they spring open and close again.
- Opening the app no longer beeps for warnings that were already there (filament running low, humidity too high); the note still shows.
- Storage: slots with a spool in the AMS took over the look of the AMS card (large padding, glass), and on phones the number wrapped.
- Phones: the AMS badge in a slot covered the color name; it is now a small dot.
- Requests with missing or wrong fields get a clear error instead of "Internal Server Error".

## [1.0.0-beta.18] – 2026-12-04

Reserves as entries of their own, a room note when ordering and a calmer status.

### Added
- Reserves are entries of their own: a reserve belongs to a storage (e.g. an extra compartment in the cabinet) or has its own place (e.g. a box in the basement). On update, the reserve areas of a storage become reserves of their own; slot codes and spools stay, a backup is made first. A one-time dialog asks where each reserve belongs.
- Ordering: when the free slots in the storage are not enough for the new colors, a note says so. Turn it off with "Don't show again" or in Options › Shopping.
- Status: ordered colors that still need a slot show hatched in the storage bar.
- Today: pending firmware updates of wireless readers.

### Changed
- Options › Set up storage: the storage card is laid out anew (a "Structure" section, switches for dry zone and "Show the lower part on the right"), and each reserve has a card of its own.
- Status dot: one ready reader is enough for green; a reader in standby turns it amber instead of red.
- AMS: a thick line below the Track Switch, as between AMS units.
- One-time notes all have the same "Don't show again" checkbox.
- Wording made consistent (German): USB reader and NFC wireless reader, the states "ready", "standby" and "disconnected", "slot", "Bambu tag", "notifications", "delete" only for good.

### Fixed
- Phones: a swipe in the open menu moved the page behind it.
- A wireless reader without a battery but with a sleep time (e.g. on a power supply with a wake button) showed as "offline" instead of standby.

## [1.0.0-beta.17] – 2026-12-04

Small update for the wireless reader page.

### Changed
- Options › NFC reader: "Open reader page", "Rename" and "Remove" are in a ••• menu per reader; the sleep field is only as wide as its text.
- "Update over Wi-Fi" shows what is happening: ordered, installing (with its start time), then "Firmware updated to v…" or "The update did not arrive" with a "Try again" button.

### Fixed
- "Update over Wi-Fi" right after a new version: the new reader firmware is published a few minutes later, and a reader ordered before that only installed its old firmware again. PixxelSpool now waits until the new firmware is published and says so.

## [1.0.0-beta.16] – 2026-12-04

Fifteenth bundled release: two rows per storage level, reserves without a storage, volume discount, room air, a phone layout in iOS style and wireless reader firmware 0.5.3.

### Added
- **Front and back row per level** (#177): set "Rows per level" to 2 in the storage editor. Back slots get an H (e.g. S-1-3H). New spools go to the front first, to the back only when the front is full. Above the storage you switch between Front, Back and Both. The spool card says which spool stands in front, and back slots get their own labels.
- **Reserves without a storage:** Options › Set up storage › "+ Reserve without storage", e.g. a box in the basement, with its own code and dry zone. Spare spools go to the reserve of their storage first, then to one of these. A storage can now have no reserve at all.
- **Volume discount:** Options › Shopping › Volume discount, with your own steps. All discounted spools count together, lines may be mixed; the lines with volume discount in the Bambu Lab store are ticked. The order dialog suggests the discounted prices, the shopping list shows how many spools are missing for the next step.
- **Refill RRP:** every line has the RRP with spool and the refill RRP (Bambu Lab store, 12/2026); the line info shows both.
- **Orders without filament** (nozzles, build plates …) in Options › Shopping, for the credits balance and the spending.
- **Filament check at print start:** a note shows up once when a Bambu filament does not suit the nozzle (0.2 mm, hardened steel), the enclosure or the AMS (AMS, AMS HT, AMS lite). AMS slots show a warning sign, and the 3MF check and the projects check the lines against the printer too. Can be switched off in Options › Printer.
- **Room air** (#175): CO₂, fine dust, air quality, temperature and humidity of the printer room from Home Assistant, not tied to a storage. Above the limit, a hint under "Today" says to air the room. Air quality in green, yellow or red.
- **Own printer picture** (#169): tap the printer picture in Options › Printer to use your own photo.
- **Today bar:** filament used and prints made today, humidity too high, and more hints (volume discount, unused spools, room air …). Each one can be switched on or off in Options › App.
- Storage: on wide screens the part below the divider can stand beside the upper part (per storage).
- Set up storage: a preview button shows the grid as the overview will show it.
- Wireless reader (firmware 0.5.3): a sound when it is switched on and one when it is connected to PixxelSpool and ready to scan (also after waking up or when the Wi-Fi comes back).

### Changed
- **Phone layout in iOS style:** a tab bar at the bottom (Storage, Printer, Print, Colors, More) instead of the menu button; the status under "More" is always open. Front/Back/Both and Grid/List in one "View" menu, catalog filters as switches, options as one grouped list with one search field, the spool card with its main actions and a ••• menu.
- **Scan delivery:** a scanned spool of the parcel is marked at once. The bar shows its color and the proposed slot with "Store here" and "Other slot". Each tile shows where the spool went (› L-2-01); a tap shows the slot in the storage.
- Running orders keep the arrived spools, ticked and with their slot, until the whole order is in.
- Earned Bambu Lab credits are added 14 days after the order arrived (pending until then), as Bambu Lab does it. When an order uses credits, a note explains once how they lower the price of each spool.
- German texts: the same terms everywhere and about 70 long hints shortened.
- Bambu lines only sold as 0.5 kg spools start with 500 g.

### Fixed
- **Wireless reader firmware 0.5.3:** after a loose contact at the NFC module (PN532) the reader stayed silent but still showed "ready". It now finds the module again without a restart, and PixxelSpool shows "NFC module not found" while it is missing. Update in Options › NFC reader › "Update over Wi-Fi".
- iPhone: tapping a field or turning the phone no longer leaves the page zoomed in, so the tab bar and the header stay in place. For this, pinch zoom is off on the iPhone.
- Phone: nothing makes the page wider than the screen any more; dialogs taller than the screen (e.g. editing a parcel) scroll; a swipe on a spool card or a dialog no longer moves the page behind it.
- Touch screens with two columns (iPhone Duo unfolded, iPad): the left column (printer, AMS, climate) no longer scrolls on its own; it moves with the page and stops once its end is in view, and its top no longer hides behind the header.

### Removed
- The unused endpoints `/api/lines` and `/api/lines/all`.

## [1.0.0-beta.15] – 2026-12-03

Fourteenth bundled release: the color catalog now matches the current Bambu Lab store, plus fixes.

### Added
- **Color catalog checked against the Bambu Lab store (12/2026):** every color and every line was compared by hand with the German Bambu Lab store, with the current color names, which colors are sold only as a refill or only with a spool, the RRP and the notes of every line. Thanks to the many hours of work that went into this list, the catalog now shows what you can really buy.
  - Colors sold only as a refill or only with a spool have a small spool icon; the color card says so, with the date of the check.
  - New **i** button per line: RRP, features and notes (diameter, AMS, nozzle, enclosure, drying) in the same order and wording for every line; important notes in red.
  - Colors and lines no longer in the store are marked as no longer available.
- Shopping list: colors sold only as a refill are always bought as refills, colors sold only with a spool have no refill button.

### Changed
- Color catalog sorted by material: PLA, PETG, ABS/ASA, TPU, engineering filaments, supports.
- Storage: the "Sort" button moved to the end of the Today bar; in sort mode, reserve spools can be dragged too.
- Labels page: shorter texts, "black only" before "color strip".

### Fixed
- Statistics › Costs: the price chart was drawn far too large on wide screens.
- Color from picture: on tall pictures the point landed beside the tap.
- Printer view: the divider above "External spools" was curved at the sides.

## [1.0.0-beta.14] – 2026-12-02

Thirteenth bundled release: one labels page for slots, spools and colors with a quick preview, a tidier layout, and fixes.

### Added
- **Storage slot labels with all options:** label printer or A4 sheet, landscape or portrait, black only and PDF, like spool and color labels; single slots can be picked from a list.
- Options › Printer › "Finished prints": how long a finished print stays in the printer card.
- Printer card (H2C): which hotend sits on each nozzle and which rack slot it came from.
- Storage › Today: number of prints made today.

### Changed
- **Labels page:** a preview of one label, "Generate labels" makes all of them; much smaller QR codes, so the page stays quick on a Raspberry Pi.
- **Layout:** all views have the same width; the color catalog is tidied up.
- Remaining amounts in grams instead of percent (spool card, project planner); statistics show the usage of the last 30 days.

### Fixed
- Printer card (H2C): standard hotends were shown as "High Flow".
- Statistics › Costs: shipping of an order still counted after its spools were removed from it.
- Several small display fixes (move mode, reserve, external spools, climate chart, spool card, date format).

## [1.0.0-beta.13] – 2026-12-01

Twelfth bundled release: labels as a PDF for label printer apps and upright labels, the Filament Track Switch and AMS power supplies in the AMS window.

### Added
- **Labels as a PDF** for label printers that only print from their own app (e.g. Niimbot): "Open as PDF" or "Download PDF" on the labels page for spools and colors. One page per label in exactly the label size; on the iPhone share it from Safari to the printer's app. Suggested by mohoel, the PDF part follows his pull request.
- **Upright labels:** spool and color labels can be printed in portrait, with the QR code on top and the text below.
- **Filament Track Switch** (H2 series): the AMS window shows which slot is in each input of the switch and which nozzle it feeds.
- AMS window: a ⚡ shows an AMS that runs on its own power supply.
- "Move" from the reserve onto a storage slot while that color already has a place there: the same dialog as in sort mode ("Put it here", "Swap", "Cancel") instead of an error.

### Fixed
- H2 series: the AMS window marked the wrong slot as active, and spools used in a print could be booked on the wrong slot, when the printer reports slots with their unit number (with a Filament Track Switch). The AMS units are also listed in order again (AMS 1 before AMS 2).
- Spool labels: a line that is too long is no longer squeezed and cut off; the text gets smaller until everything fits.

## [1.0.0-beta.12] – 2026-12-01

Eleventh bundled release: wireless reader firmware 0.5.1 with updates over Wi-Fi, a clearer status, labels per color and better spool labels.

### Added
- **Wireless reader: update over Wi-Fi.** Options › NFC reader › "Update over Wi-Fi": the reader fetches the new firmware itself and restarts. Needs firmware 0.5.1, which has to be installed once more over the USB cable ("Install reader firmware").
- **Labels per color.** Labels › "Colors": one label per color instead of per spool, for samples or a box. Every color of the catalog can be picked, also ones without a spool.
- Labels: choose where the QR code leads: the spool, the color in PixxelSpool (stock, spools, shopping list) or the shop page.
- Moving a spool from the reserve into the storage while that color already has a place there: a dialog offers "Put it here" (the other spool goes to the reserve), "Swap" or "Cancel", instead of an error after "Apply".

### Changed
- Status menu: the reader on a cable and the wireless readers each have their own line. A wireless reader that sleeps shows "asleep" with an orange dot instead of "Reader disconnected" in red; with only wireless readers there is no red "No reader" line.
- Wireless reader firmware 0.5.1: the reader reports right before it goes to sleep (PixxelSpool shows "asleep" at once) and when the charger is plugged in or pulled (the ⚡ goes away within seconds).
- Spool labels: the colour name is the biggest line, the other lines follow its size; the colour dot is a bit smaller. The AMS position is no longer printed, only the storage slot.
- Installer page: shorter text for the USB power supply.

## [1.0.0-beta.11] – 2026-12-01

Tenth bundled release: fixes and polish after the beta.10 tests.

### Added
- Spool labels: an optional coloured strip, like on the slot labels.

### Changed
- Spool labels: "Filament left" and "Drying" removed (a label stays on for a long time, those values change). The colour name has the same size on every label; a long name may take two lines. "Black only" keeps the logo in the QR code, in black. A switch that does not apply in black only (colour dot) shows as off.
- The external holders in the printer card fold away. They are open by default only when a spool is assigned.
- Options › Printer: "Printer messages" and "Camera" each have their own section; clearer text for notes without a description.
- Running orders: every order is a box of its own, more space under the buttons, no shop link any more. Spools in a parcel show "Shipped" as their status.
- Wireless reader without a battery: "on a power supply" instead of "on a USB cable" (app and installer page; the installer lists a USB power supply).

### Fixed
- A wireless reader that was unplugged or went to sleep still showed "online" (and "charging") until something else changed. After about 75 seconds it now shows "asleep" (with a battery) or "offline" (without).
- Label preview in a narrow window: texts were shortened more than needed.

## [1.0.0-beta.10] – 2026-12-01

Ninth bundled release: labels for spools, clearer printer messages and a configurator for the wireless reader.

### Added
- **Spool labels:** labels to stick on your spools, for a label printer or an A4 sheet. Print one from the spool's view (**Print label**) or pick several under Options › Set up storage › Print labels › Spools (with "Select all"). Choose the content: material, brand, colour name and dot, article number, hex code, storage and slot, filament left, received date, price, drying, QR code. The QR code opens the spool in PixxelSpool. Sizes 62×40, 62×29, 50×30, 40×30 mm or your own; "Black only" for thermal printers. Idea: @mohoel (#3).
- **Wireless reader:** the battery shows in the reader display at the top and in Options › NFC reader. While the reader sleeps, the last known value is shown greyed out.
- **Wireless reader:** "Open reader page" in Options › NFC reader links to the reader's own page.
- **Wireless reader:** the sleep time can also be set on the reader's own page ("Sleep after"); the newer change counts. Needs reader firmware 0.5.0.
- **Wireless reader:** a XIAO without a battery (on a USB cable) is supported: switch "Battery fitted" off on the reader's page.
- **Installer page:** a few questions (Bluetooth proxy, battery, on/off switch, board, buzzer) show only the parts, wiring and firmware you need. Texts rewritten in German and English; it now says where name, sleep time and removal are set.
- Parcel dialog: "Select all" / "Select none" for the spools in a parcel.
- Option to show printer codes without a description (off by default).

### Changed
- Running orders are easier to read with several orders: newest first, only the newest is open, slim rows (count, colour, price). Shop, refill, status and quantity appear after **Edit**. The heading shows how much has shipped and how many parcels.
- Printer messages: codes Bambu Lab has no description for and that are only notes (often about the network) are no longer shown as a message, like on the printer itself. The "message" badge takes the colour of the worst message. Codes without a description name the part of the printer they belong to.
- External spools: "no spool assigned" instead of "not in use", plus the material set on the printer. "Assign spool" works on every external holder, also without a material set. The holder is only highlighted while a print runs.
- Labels in the Home Screen app on the iPhone: only "Copy link" (open it in Safari to print); "Open in Safari" did not work there.
- Reader firmware 0.5.0: install it again with "Install reader firmware".

### Fixed
- The installer page told Safari and Firefox users in English to use Firefox, which cannot install the reader either. It now says clearly (in red) to use Chrome or Edge on a computer.

## [1.0.0-beta.9] – 2026-11-30

Eighth bundled release: the wireless reader, tidied up and easier to set up.

### Added
- **Wireless reader:** choose per reader when it goes to sleep (after 5, 10, 30 or 60 minutes, or never). Boards without a battery (ESP32 DevKitC) never sleep and show no battery values.
- **Wireless reader:** "Today" warns when a reader's battery is low (20 % or less).
- **Wireless reader:** PixxelSpool says when a newer reader firmware is available.
- **Wireless reader with Bluetooth proxy (β):** a firmware variant for the ESP32 DevKitC that also forwards Bluetooth devices to Home Assistant (ESPHome Bluetooth proxy). Its own button on the installer page.
- Installer page in the PixxelSpool look, in German and English, with parts lists and wiring diagrams for both boards. "Parts and wiring" in Options › NFC reader opens it.
- The reader's own page shows whether it is paired with PixxelSpool.

### Changed
- Options › NFC reader is sorted anew: the reader on a cable at the top with the reader type always visible, the wireless readers in their own part at the bottom. Pairing shows the code, the steps and the addresses clearly.
- The reader display at the top also shows a wireless reader when a reader on a cable is ready.
- Reader firmware 0.4.0: install it again with "Install reader firmware" to get the new sleep setting and the status on the reader's page.

### Fixed
- A PN532 on I2C showed "untested" in Options › NFC reader.
- Options › NFC reader showed the reader name twice and the addresses without a separator.

## [1.0.0-beta.8] – 2026-11-30

Seventh bundled release. New: the wireless NFC reader as an experimental feature (β).

### Added
- **Wireless NFC reader (β, experimental):** a reader you build yourself from an ESP32 and a PN532 module that reads spools and sends them over Wi-Fi, next to a reader on a cable. Tested with a Seeed XIAO ESP32-C3 on a battery and an ESP32 DevKitC on a USB cable. Options › NFC reader › Wireless readers: pair with a 6-digit code, see online state, battery and charging, rename, remove.
- Firmware for the reader (ESPHome) in `firmware/esphome-reader`. "Install reader firmware" opens a web installer (Chrome or Edge) that flashes the reader and sets up its Wi-Fi over the USB cable.

### Changed
- Options › NFC reader: the Waveshare PN532 HAT is no longer listed (it did not pass our test), the PN532 module V3 is marked as tested.

### Fixed
- Labels in the iPhone Home Screen app: "Print" did nothing, because iOS does not allow printing there. The page now says so and offers "Open in Safari" (with your label settings) and "Copy link".

## [1.0.0-beta.7] – 2026-11-28

Sixth bundled release. Mostly new: orders, from the shopping list to the running order to scanning the delivery. Statistics and options are also easier to find your way around.

### Added
- **Orders:** record an order with prices, shipping and Bambu Lab credits. Running orders have their own card, with parcels and tracking numbers. "Scan delivery" ticks off the new spools and takes over price and refill. "Order again" puts an old order back on the list.
- **Shopping list:** every entry has a status (noted, in cart, ordered, out of stock) and a refill switch. A spool balance shows whether your empty spools are enough for the refills. "+N" puts what is missing for the minimum stock on the list. The list can be shared as text.
- **Colors** (formerly "Catalog"): tiles are coloured by status and show the minimum stock; filters for status, material and search; a new color card.
- **Statistics:** tabs Overview, Usage, Costs and Prints with a freely selectable time range; new "Spending" card and running orders in the overview.
- **Report a problem** by e-mail, also for wrong catalog data.

### Changed
- Options are sorted anew: Storage, Shopping, Alerts, Devices, App, System and About.
- "Today" also shows spools on the way and spools the AMS reports as empty.
- 9 PETG Matte colors that are not sold in the shop are hidden.
- "Color from image" moved to the Print tab.

### Fixed
- Print check: "then slot …" with AMS filament backup never applied.
- Sorting the storage: moving a spool there and back counted as a change.
- Shopping list: clicking "Shop" sometimes did nothing.
- A spool the AMS reports as empty was suggested to be put back instead of checked out.

## [1.0.0-beta.6] – 2026-11-26

Fifth bundled release with bug fixes.

### Fixed
- AMS HT: the unit was shown as "AMS 129 · Slot 1" and always as empty, even with a spool loaded. It is now called "AMS HT 1", its spool is recognised, and prints from it are matched to the right slot.
- Check 3MF: the "Shop" link often did nothing because live updates from the printer redrew the result; opened sections no longer close by themselves either. "Shop" is now a small button.
- Labels (Safari): an open print dialog could freeze the PixxelSpool tab in the background. Labels now open in the same tab with a "‹ PixxelSpool" link back.

## [1.0.0-beta.5] – 2026-11-26

Fourth bundled release with security fixes. Installations with automatic security updates get it by themselves.

### Security
- Several security improvements to the web interface, backup restore and sign-in. Updating is recommended.
- Tip: set a password (Options › System) when other people use your network or you use remote access.

### Fixed
- Labels: Safari printed everything slightly too large, so the last row spilled onto an extra page.
- Labels: choosing the `.local` address for the QR code did nothing in some browsers; behind Tailscale the address was wrong.
- Labels: "1 page" and "1 label" instead of "1 pages" and "1 labels".
- Print check: with AMS filament backup, a slot running low no longer shows "tight" and a spare from storage when the same spool sits in another AMS slot; it shows "then Slot 4" instead.
- Check 3MF: cancelling a new file keeps the previous result.
- Power-loss notice: the time is shown in the local format (e.g. 26.11. 10:44).
- Mac app: opens in your default browser; only with Chrome or Edge as default it gets its own window.
- Plan a project: the search field has its magnifier icon like the other search fields.
- "Dried" on a spool that no longer exists gives a clear message instead of a server error.

### Changed
- Loading screen: "xx" and thread in PixxelSpool pink, the round logo in the middle of the spool.

## [1.0.0-beta.4] – 2026-11-25

Third bundled release, plus a Docker version.

### Fixed
- Labels: Safari no longer cuts off rows at the page break. A hint explains how to turn off Safari's page header and footer.
- Labels without a QR code: the text now fills the label instead of shrinking to a tiny size.
- Labels: the info line above the sheet is translated.
- Check 3MF: large models (e.g. 50 MB) are read much faster and with a fraction of the memory. If a device still has too little memory, a clear message says so instead of crashing.
- Raspberry Pi without a clock chip: pulling the power plug is now detected reliably and shows the power-loss notice on the next start.

### Changed
- Check 3MF: the result is redesigned. A summary on top (weight, cost, colours in storage), one clear row per filament, and the explanation of the estimate folded away.

### Added
- Docker: PixxelSpool runs as a container (amd64 and arm64). See the README section "Docker".
- Labels: choose which address the QR code opens, including the `.local` name that keeps working when the router hands out a new IP address.
- Check 3MF: progress bar for upload and analysis, with a Cancel button.
- README: Waveshare PN532 HAT and PN532 V3 tested, with switch and jumper settings; Raspberry Pi 4 and 5 tested.

## [1.0.0-beta.3] – 2026-11-25

Second bundled release: everything reported on beta.2.

### Fixed
- A restart (e.g. after an update) no longer books the printer's last finished print a second time.
- If the print file can't be read from the printer, a notice says so and the print is marked, also after a restart.
- A spool on the external holder shows "External spool" (translated) instead of "in AMS: External spool".
- Catalog: the note on colours Bambu Lab no longer sells now reads "no longer available" and no longer runs into the next tile. The switch to show them moved from Options › Appearance into the catalog filters ("Show colors no longer available").
- No visible scrollbars; scrolling works as before.
- Check 3MF: the note now says to export the sliced plate (.gcode.3mf) from Bambu Studio for exact values.

### Changed
- Sorting storage by dragging was too easy to trigger by accident: it now only works after "Sort", and changes are only planned until "Apply".
- New loading screen: a spool winding up in Bambu colours instead of grey placeholder tiles.

### Added
- Recent prints: amounts of a print whose file couldn't be read can be added by hand or taken from the exported .gcode.3mf.
- Shopping list: choose how many spools of a color you want (− / +). The entry stays until that many new spools were added.
- Prices per delivery: mark a delivery as refills. The price history shows spools and refills as two lines; free spools (0) are left out.

## [1.0.0-beta.2] – 2026-11-25

First bundled release of the beta: all fixes reported since beta.1, plus a few small additions that make reporting
bugs and checking prints easier.

### Fixed
- External spool holder: "Assign spool" (β) now also works there; usage and cost of prints from the external holder are booked to the spool.
- Printers without AMS: the external spool is shown, print checks and statistics work.
- AMS spool without a Bambu chip and without a material set on the printer no longer counts as empty and can be assigned.
- External holders are named by their ID (254/255); grams from the print file go to the right holder.
- Audit: spools that were taken out (e.g. on the external holder) no longer count as "not found".
- Scanning a Bambu spool no longer attaches its tag to a same-coloured spool assigned to the AMS by hand.
- Storage tile: a spool on the external holder shows "Ext." instead of "AMS".
- Prices are always shown with two decimals (9 → 9.00 €), also right after typing them.
- Catalog: colours Bambu Lab no longer sells (PETG Basic 30404, 30504, 30701, 30702) no longer count as missing. They are hidden; Options › Appearance can show them with the note "no longer sold" and without a shop link.
- Catalog: PLA Basic Gradient and PLA Silk Multi-Color are their own lines instead of being listed under PLA Basic / PLA Silk. Prices and weights are taken over.
- List view on a PC: the left column (AMS, climate) scrolls on its own, so it no longer ends up below a long storage list.
- An opened spool no longer shows the Refill switch. When a refill shows up in the AMS, PixxelSpool now always asks whether an empty spool was used.
- Prints with free spools (0 €) show 0.00 € instead of "–"; prints recorded before a price was entered get their cost once the price exists.
- Check 3MF: sliced files no longer show "0 objects".
- Check 3MF: a colour that only exists as a hex code (e.g. #9C7149) shows the closest Bambu colour, with a note that it is only close.
- Check 3MF: painted, unsliced files show all painted filaments with their share, not only the base colour.
- Updates: releases marked "Security" are offered even when "Offer pre-releases" is Off.

### Added
- Check 3MF: cost of the print per filament and in total, from your stock price, the line price or, if neither exists, the price in the file (marked as an estimate). Clearer overview with Bambu colour names and amounts.
- Recent prints: a click shows usage and cost per filament. Prints can get a project name; Statistics shows a "Projects" card.
- Statistics: price history per line.
- Raspberry Pi: a notice after the power was cut without shutting down.
- Search: an X clears and closes the search. "/" opens it, arrow keys and Enter pick a result.
- "Empty" no longer asks first; an "Undo" button appears instead.
- "Today" bar on the start page; placeholders while the page loads.
- Spool details and the shopping list show roughly how long a colour lasts at your usage.
- Options › Backup: export spools and prints as CSV.
- Drag and drop in the AMS view: drop a spool on a free slot to move it, on an occupied slot to swap.
- Options › About and Log: "Report a bug" opens a GitHub issue with version, platform and device filled in. The log export starts with these facts (without tokens, passwords or access codes).

## [1.0.0-beta.1] – 2026-11-19

### First beta
- First beta of **PixxelSpool by pixxelhoff**: storage management for 3D filament (Bambu Lab) with NFC reader, printer and AMS connection, Home Assistant, backups, password and passkeys, remote access via Tailscale. Raspberry Pi, Windows app and Mac app share this version.
- From now on only bug fixes are collected and released in bundles; no new features before the final 1.0.0.
- Options › System › Updates: "Offer pre-releases" has the steps **Off**, **Beta** and **Alpha**.
- Developed privately before this; the earlier public versions were `1.0.0-alpha.1` to `1.0.0-alpha.97`.

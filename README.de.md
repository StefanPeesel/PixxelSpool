<p align="center">
  <img src="docs/img/hero-13.webp" width="880" alt="PixxelSpool: Jede Rolle hat ihren Platz">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1f6feb" alt="Lizenz AGPL-3.0"></a>
  <a href="../../releases"><img src="https://img.shields.io/badge/status-1.3_beta-d81b78" alt="Status: 1.3 Beta"></a>
  <img src="https://img.shields.io/badge/runs_on-Windows_·_Mac_·_Home_Assistant_·_Raspberry_Pi_·_Docker-1d1d1b" alt="Windows, Mac, Home Assistant, Raspberry Pi, Docker">
  <img src="https://img.shields.io/badge/languages-EN_·_DE_·_ES_·_FR_·_NL-6b6a65" alt="Englisch, Deutsch, Spanisch, Französisch, Niederländisch">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Deutsch</b>
</p>

PixxelSpool behält die Filamentrollen für deine Bambu-Lab-Drucker im Blick. Leg eine Rolle auf den NFC-Leser oder ins
AMS, und PixxelSpool zeigt dir, was es ist, wo sie hingehört und wie viel noch drauf ist. Es läuft auf deiner eigenen
Hardware, öffnet sich in jedem Browser und braucht kein Konto und keine Cloud.

<p align="center">
  <a href="#funktionen">Funktionen</a> ·
  <a href="#welche-variante-passt-zu-dir">Variante wählen</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#erste-schritte">Erste Schritte</a> ·
  <a href="#nfc-leser">NFC-Leser</a> ·
  <a href="#updates-und-sicherungen">Updates</a> ·
  <a href="CHANGELOG.de.md">Changelog</a>
</p>

<p align="center">
  <img src="docs/img/gal-13.webp" width="880" alt="Ansichten: Lager, Druckarchiv in 3D, Drucker mit AMS, Statistik">
</p>

> [!NOTE]
> **PixxelSpool 1.3 ist eine Beta-Version** (1.3.0-beta.1). Neu: Aufräumen in drei Schritten, eine überarbeitete
> Masseninventur, ein Druckarchiv mit 3D-Vorschau und „Erneut drucken“, erweiterte Druckersteuerung, ein USB-Leser am
> Home-Assistant-Server sowie Französisch und Niederländisch. PixxelSpool ist im täglichen Einsatz, trotzdem: Mach
> eine Sicherung und [melde, was dir auffällt](../../issues/new/choose). Alle Änderungen stehen im
> [Changelog](CHANGELOG.de.md).

## Funktionen

**Lager und Aufräumen.** PixxelSpool liest Material, Farbe und Seriennummer vom Bambu-Lab-Tag und schlägt einen Platz
vor. Schränke, Regale, Stangen und Boxen richtest du in Bildern ein, mit festen Plätzen, gesperrten Plätzen, Material
pro Lager und einer Reserve für Ersatzrollen und selten genutzte Farben. Aufräumen geht in drei Schritten: Ordnung
wählen (Linie für Linie, nach Farbe oder nur nach Farbe), vorher sehen, wie das Lager danach aussieht, dann direkt im
Lager umräumen.

**Masseninventur.** Scann erst alle Rollen, dann entscheidest du: Neue Rollen kommen in die Lücken, oder das ganze
Lager wird neu geordnet, so wie es gerade sortiert ist. Ungescannte Rollen lassen sich im Lager hervorheben.

**Inventur-Abgleich.** Geh Platz für Platz durch und leg jede Rolle kurz auf den Leser. Am Ende siehst du, was fehlt
oder falsch liegt, und gespeichert wird nur, was du bestätigst.

**Lieferungen und Bestellungen.** Einkaufsliste mit Mindestbestand, Bestellungen mit Preisen, Versand und
Bambu-Lab-Credits und „Lieferung scannen“: Mit „Automatisch einlagern“ kommt jede gescannte Rolle ohne Tippen auf
ihren Platz.

**Drucker und AMS.** Fortschritt, Restzeit, Gramm pro Filament, Kamerabild und Licht für einen oder mehrere Drucker,
direkt über dein Heimnetz oder über Home Assistant. Die Druckerkarte zeigt das AMS mit Restmenge und Luftfeuchte,
dazu Track Switch, Hotend-Rack und Düse, wo der Drucker sie hat. Eine Rolle, die du herausnimmst, findet mit
PixxelSpool zurück auf ihren Platz. Im LAN-Modus mit Entwicklermodus kommt die **Erweiterte Steuerung** dazu:
Temperaturen, Lüfter, Achsen und Bett, Filament laden und entladen, im AMS trocknen und einen AMS-Platz neu einlesen
(auf eigene Gefahr; die Bambu-Handy-App und die Cloud funktionieren in diesem Modus nicht).

**Druckarchiv.** PixxelSpool bewahrt die Datei jedes Drucks auf (bis 5 GB). Jeden Druck kannst du dir als 3D-Modell
ansehen, drehen, zoomen und Schicht für Schicht durchgehen. **Erneut drucken** startet ihn noch einmal, mit Drucker,
Platte, AMS-Platz für jedes Filament, Nivellieren und Zeitraffer. Das braucht den LAN-Modus mit Entwicklermodus;
sonst lädst du die Datei herunter und öffnest sie in Bambu Studio.

**Statistik.** Überblick über Materialien, Farben und wie lange dein Bestand reicht, Verbrauch und Kosten pro Monat,
Lagerwert und jeder Druck mit Bild, Gramm und Kosten, auch nach Drucker gefiltert.

**Home-Assistant-App.** PixxelSpool in der Seitenleiste und in den Sicherungen von Home Assistant, mit Klimasensoren
für dein Lager, Benachrichtigungen über die Home-Assistant-App auf deinem Handy und einem USB-Leser am Server.

**Funkleser und USB-Leser.** Ein [Funkleser](#funkleser) zum Selberbauen, den du mit jeder Variante direkt am Regal
nutzt, oder ein günstiger [USB-Leser](#nfc-leser).

**Sprachen und Währungen.** Englisch, Deutsch, Spanisch, Französisch und Niederländisch. Preise in €, $, £, CHF oder
mit eigenem Symbol, dazu Datumsformat, Einheiten (auch oz/lb und °F) und Etikettenpapier deines Landes.

Außerdem dabei: Trocknungs-Erinnerungen für Dosen, Trockenboxen und Vakuumbeutel, Benachrichtigungen in der App und
als Push-Nachricht, eigene Linien anderer Marken mit NFC-Aufklebern, druckbare Etiketten mit QR-Codes, ein optionales
Kennwort mit Passkeys, nächtliche Sicherungen und ein helles und ein dunkles Design.

<p align="center">
  <img src="docs/img/desk-13.webp" width="760" alt="PixxelSpool im Browser am Computer">
</p>

## Welche Variante passt zu dir?

Alle Varianten haben dieselbe Oberfläche und dieselben Funktionen. Sie unterscheiden sich darin, worauf sie laufen,
welche Leser sie unterstützen und ob sie immer an sind.

| Variante | Am besten für | Hardware |
| --- | --- | --- |
| **[Windows-App](#windows-app)** | Ausprobieren auf dem PC, den du schon hast | Windows 10/11 (64 Bit), USB-Leser |
| **[Mac-App](#mac-app)** | Ausprobieren auf dem Mac, den du schon hast | Apple Silicon (M1 oder neuer), macOS 12 oder neuer, USB-Leser |
| **[Home Assistant](#home-assistant)** | Immer an, in der Seitenleiste und den Sicherungen deines Home Assistant | Home Assistant OS (amd64 oder arm64), Funkleser oder USB-Leser am Server |
| **[Raspberry Pi](#raspberry-pi)** | Immer an ohne Home Assistant, als kleines Gerät neben dem Drucker | Raspberry Pi 4 oder 5 (1 GB reicht), 32-GB-microSD-Karte, USB- oder Funkleser |
| **[Docker](#docker)** | Immer an, auf deinem eigenen Server oder NAS | Linux-Server oder NAS (amd64 oder arm64), Funkleser |

**Unsere Empfehlung:** Fang mit der Windows- oder Mac-App und einem günstigen USB-Leser an. Bau dir einen Funkleser,
wenn du direkt am Regal scannen willst. Zieh dann auf eine Variante um, die immer läuft, am besten Home Assistant;
deine Daten nimmst du mit einer [Sicherung](#updates-und-sicherungen) mit. Push-Nachrichten, das Erfassen jedes Drucks
und die nächtliche Sicherung brauchen eine Variante, die immer an ist.

| | Windows | Mac | Home Assistant | Raspberry Pi | Docker |
| --- | :---: | :---: | :---: | :---: | :---: |
| Immer an | solange der PC läuft | solange der Mac wach ist | ✅ | ✅ | ✅ |
| USB-Leser | ✅ | ✅ | am Server | ✅ | für Bastler |
| PN532 an den Pins (I2C) | – | – | – | ✅ | – |
| Funkleser | ✅ | ✅ | ✅ | ✅ | ✅ |
| Updates | Download | Download | in Home Assistant | in PixxelSpool | `docker compose` |
| Fernzugriff | Tailscale | Tailscale | über Home Assistant | Tailscale | Tailscale auf dem Host |

Ein Leser ist kein Muss: Das AMS erkennt Bambu-Lab-Rollen, und Rollen lassen sich auch von Hand anlegen. Auf Handy
und Tablet reicht ein aktueller Browser; auf dem iPhone startet PixxelSpool wie eine App, wenn du es in Safari über
**Teilen › Zum Home-Bildschirm** hinzufügst.

## Installation

### Home Assistant

PixxelSpool läuft als App in Home Assistant OS, öffnet sich in der Seitenleiste und ist Teil der Sicherungen von
Home Assistant.

[![Repository zu Home Assistant hinzufügen](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fpixxelhoff%2Fpixxelspool-ha)

1. Füg das Repository über den Knopf hinzu oder unter **Einstellungen › Apps › App Store › ⋮ › Repositories**:
   `https://github.com/pixxelhoff/pixxelspool-ha`
2. Installier **PixxelSpool**, starte es und öffne es in der Seitenleiste.

Der Funkleser spricht mit `http://<dein-home-assistant>:8000`, lass also *Direkter Zugriff im Heimnetz* an und
setz ein App-Kennwort. Ein USB-Leser funktioniert, wenn er am Home-Assistant-Server steckt: Kartenleser werden von selbst
gefunden, für eine PN532-Platine wählst du den Anschluss unter **Optionen › Drucker und Geräte › NFC-Leser ›
USB-Leser am Server**. Du ziehst von einer anderen Variante um? **Optionen › Sicherung › Zu Home Assistant umziehen**
zeigt dir jeden Schritt. Details: [pixxelspool-ha](https://github.com/pixxelhoff/pixxelspool-ha).

### Raspberry Pi

1. Schreib **Raspberry Pi OS Lite (64-bit)** mit dem [Raspberry Pi Imager](https://www.raspberrypi.com/software/) auf
   die Karte und stell dort Hostname (z. B. `pixxelspool`), Benutzer, WLAN und SSH ein.
2. Schließ den Leser an, starte den Pi, melde dich per SSH an und führ aus:

   ```bash
   sudo apt-get install -y git
   git clone https://github.com/pixxelhoff/pixxelspool.git ~/pixxelspool
   cd ~/pixxelspool && ./install.sh
   ```

Ein Assistent fragt nach Sprache, Leser, Fernzugriff und Port, richtet PixxelSpool als Dienst mit täglicher Sicherung
ein und zeigt am Ende die Adresse und einen QR-Code. Mit einem PN532 an I2C einmal `sudo reboot`.

<details>
<summary>Optionen von <code>install.sh</code></summary>

`--lang en|de|es`, `--port 8080` (Standard 80, oder 8000, wenn belegt), `--no-i2c`, `--no-wifi-fix`, `--remote` /
`--no-remote` (Tailscale), `--no-os-updates`, `--plain` (ohne Assistent), `--yes` (Standardwerte, keine Fragen). Das
Protokoll landet in `install.log`. Ein erneuter Aufruf behält Dienstname, Port und Daten. Fahr den Pi unter
**Optionen › Raspberry Pi › Ausschalten** herunter, bevor du den Stecker ziehst.

</details>

### Windows-App

Lade `PixxelSpool-Setup-<version>.exe` aus den [Releases](../../releases) und starte sie (keine Adminrechte nötig).
Die App ist noch nicht signiert: Bei „Der Computer wurde durch Windows geschützt“ klickst du auf **Weitere
Informationen › Trotzdem ausführen**. PixxelSpool läuft mit einem Symbol neben der Uhr und öffnet sich in einem
eigenen Fenster; erlaube private Netzwerke in der Firewall, damit sich Handys verbinden können. USB-Leser mit PC/SC
(z. B. ACR122U) und die PN532-Platine mit USB-C funktionieren ohne zusätzliche Software.

### Mac-App

Lade `PixxelSpool-<version>-macos.dmg` aus den [Releases](../../releases) und zieh PixxelSpool in den Ordner
Programme. Die App ist noch nicht von einem registrierten Apple-Entwickler signiert, deshalb erlaubst du den ersten
Start einmal:

- **macOS 14 oder älter:** Rechtsklick auf PixxelSpool › **Öffnen**, dann noch einmal **Öffnen**.
- **macOS 15 oder neuer:** einmal starten, dann **Systemeinstellungen › Datenschutz & Sicherheit › Dennoch öffnen**.
- „Ist beschädigt und kann nicht geöffnet werden“: im Terminal
  `xattr -dr com.apple.quarantine /Applications/PixxelSpool.app` ausführen.

Das ist nach jedem Update wieder nötig. PixxelSpool läuft mit einem Symbol in der Menüleiste; erlaube den Zugriff aufs
lokale Netzwerk (Drucker) und eingehende Verbindungen (Handys).

### Docker

Experimentell und für den Betrieb ohne USB-Leser gedacht (der Funkleser funktioniert). Lade
[docker-compose.yml](docker-compose.yml) in einen Ordner, führ `docker compose up -d` aus und öffne
`http://<adresse>:8000`.

<details>
<summary>Details zu Docker</summary>

- Die Daten liegen in `data` neben `docker-compose.yml` (`/data` im Container).
- Die Compose-Datei nutzt das Host-Netzwerk; mit Docker Desktop (Mac/Windows) nimm stattdessen die `ports`-Zeilen
  statt `network_mode: host`.
- Image-Tags: die Version, `beta` für die neueste Beta oder `alpha`, um auch Alpha-Versionen zu bekommen.
- Ein Leser unter Linux (für Bastler): siehe die `devices:`-Zeilen in `docker-compose.yml`. Stopp ein `pcscd` auf dem
  Host und sperr `pn533_usb` für den ACR122U.
- In Docker nicht verfügbar: Computer herunterfahren, Tailscale einrichten, Updates aus der Oberfläche installieren.

</details>

## Erste Schritte

1. **PixxelSpool öffnen.** Auf dem Pi `http://pixxelspool.local` (dein Hostname; mit `:8000`, falls Port 80 belegt
   war). Die Windows- und die Mac-App öffnen sich von selbst und zeigen die Adresse für dein Handy; in Home Assistant
   nimmst du die Seitenleiste.
2. **Dem Einrichtungsassistenten folgen:** Sprache und Land, Leser, dein Lager, der Drucker (IP-Adresse,
   Seriennummer und Zugangscode vom Display des Druckers) und, wenn du magst, dein Handy.
3. **Rollen aufnehmen:** Im Lager unter **Ordnen › Viele Rollen aufnehmen** scannst du alle auf einmal, oder du legst
   neue Rollen einzeln auf den Leser. Du führst deine Rollen schon in einem anderen Programm wie Spoolman? Dann nimm
   **Optionen › Aus anderem Programm importieren**.
4. **Später:** Ein **Inventur-Abgleich** ab und zu zeigt, ob alles dort liegt, wo PixxelSpool es vermutet.

**Rollen anderer Marken:** Leg die Linie unter **Optionen › Eigene Marken** an und füg Rollen unter **Optionen ›
Rolle manuell hinzufügen** hinzu. Mit einem günstigen NFC-Aufkleber (NTAG213/215) auf der Rolle erkennt der Leser
sie wie eine Bambu-Rolle.

**Kennwort, Fernzugriff und Push-Nachrichten**

- **Kennwort** (optional, **Optionen › System › Kennwort**): Jedes Gerät bleibt 30 Tage angemeldet, ein
  Wiederherstellungscode wird einmal angezeigt, und über die HTTPS-Adresse kannst du Passkeys hinzufügen. Vergessen?
  Pi: `cd ~/pixxelspool && .venv/bin/python -m filament_tool.auth reset`, Windows/Mac: Symbol neben der Uhr bzw. in
  der Menüleiste › **Kennwort zurücksetzen**, Home Assistant: in der Konfiguration der App.
- **Fernzugriff** über [Tailscale](https://tailscale.com): Installier es dort, wo PixxelSpool läuft (Pi:
  `./install.sh --remote`), schalt es unter **Optionen › Fernzugriff** ein und öffne die angezeigte
  `https://….ts.net`-Adresse auf dem Handy. Leite nie einen Port zu PixxelSpool weiter, und setz ein Kennwort.
- **Push-Nachrichten:** Öffne PixxelSpool auf dem Handy über die HTTPS-Adresse, dann **Optionen ›
  Push-Nachrichten › Einschalten** (Ende-zu-Ende-verschlüsselt). Mit verbundenem Home
  Assistant gehen sie auch über die Home-Assistant-App auf deinem Handy.

## NFC-Leser

Bambu-Lab-Rollen tragen seitlich einen MIFARE-Classic-Tag (13,56 MHz), meistens unter dem Logo. Halt diese Stelle an
den Leser. Für den Anfang reicht ein günstiger USB-Leser.

| Leser | Anschluss | Status | Beispiel |
| --- | --- | --- | --- |
| ACS ACR1252U (NFC Reader III) | USB | ✅ getestet | [Amazon](https://www.amazon.de/dp/B01KIKBYAG) |
| ACS ACR122U | USB | ✅ getestet | [Amazon](https://www.amazon.de/dp/B00GYPIZG6) |
| PN532-Platine mit USB-C („PN532 V2.0 USB-C“) | USB (seriell) | ✅ getestet | [Amazon](https://www.amazon.de/dp/B0H3GKGDRG) |
| ACS ACR1552U | USB | ⚪ sollte gehen | – |
| PN532-Modul V3 (Elechouse, Hailege …) | GPIO (I2C), nur Pi | ✅ getestet | – |

Die Links sind Beispiele (Amazon Deutschland) für das, was wir getestet haben, ohne Affiliate-Codes. Nicht geeignet:
Leser, die eine Nummer wie eine Tastatur „tippen“, und 125-kHz-Leser. Du hast einen anderen Leser getestet? Sag uns
in einem Issue Bescheid.

<details>
<summary><b>PN532: Schalter und Verkabelung</b></summary>

**PN532-Platine mit USB-C:** Schalter auf HSU/UART (meist beide OFF). PixxelSpool findet den Anschluss von selbst
(mit der Einstellung `pn532_port` legst du einen fest). In der Home-Assistant-App wählst du den Anschluss stattdessen
in den Optionen.

**PN532-Modul V3 am Pi:** Schalter auf I2C (**1 = ON, 2 = OFF**), vier Jumperkabel Buchse–Buchse, nach der
Installation einmal neu starten.

| PN532 | Raspberry Pi |
| --- | --- |
| VCC | 3,3 V (Pin 1) |
| GND | GND (Pin 6) |
| SDA | GPIO 2 / SDA (Pin 3) |
| SCL | GPIO 3 / SCL (Pin 5) |

</details>

### Funkleser

Ein ESP32 mit PN532, der den Tag liest und per WLAN an PixxelSpool schickt, mit jeder Variante. Die
[Bauseite](https://pixxelhoff.github.io/PixxelSpool/reader/) bietet drei Bauweisen: **wenig löten**, **kompakt**
(Seeed XIAO ESP32-C3, unsere Empfehlung) oder **mit Akku** als Handleser, jeweils mit Teileliste, Verkabelung und
Druckblatt. Ein bisschen löten musst du immer: Der PN532 kommt ohne angelötete Pins.

Die Firmware installierst du im Browser unter **Optionen › NFC-Leser › Leser-Firmware installieren** (Chrome oder Edge
am Computer), dann koppelst du den Leser mit dem 6-stelligen Code aus **Funkleser koppeln**. Spätere Updates kommen
per WLAN. Fällt der Leser immer wieder aus, zeigt PixxelSpool „Wackelkontakt“, und der **Wiring test** auf der Seite
des Lesers (nur auf Englisch) piept bei jedem Aussetzer, während du die Kabel bewegst. Details:
[`firmware/esphome-reader`](firmware/esphome-reader/README.md).

## Updates und Sicherungen

- **Updates:** PixxelSpool zeigt neue Versionen in der Glocke. **Pi:** **Optionen › Über › Update installieren** (mit
  Sicherung und Rückweg) oder `cd ~/pixxelspool && git pull && ./install.sh`. **Windows/Mac:** den neuen Download über
  den alten installieren. **Docker:** `docker compose pull && docker compose up -d`. **Home Assistant:**
  **Einstellungen › Apps**.
- **Sicherungen:** PixxelSpool sichert vor jedem Update und jede Nacht um 3:30 Uhr (30 Tage aufbewahrt).
  **Optionen › Sicherung** lädt alles als ZIP herunter (auf Wunsch verschlüsselt) oder spielt eine Sicherung zurück,
  auch für den Umzug auf ein neues Gerät; die **Sicherung im Netzwerk** lädt auf eine SMB-Freigabe oder einen
  FTP/FTPS-Server hoch. Das Druckarchiv ist in diesen Sicherungen nicht enthalten.

| Plattform | Datenordner |
| --- | --- |
| Raspberry Pi | `~/pixxelspool/data` |
| Windows-App | `%APPDATA%\PixxelSpool` |
| Mac-App | `~/Library/Application Support/PixxelSpool` |
| Docker | `data` neben `docker-compose.yml` |
| Home Assistant | in der App, in den Sicherungen von Home Assistant enthalten |

PixxelSpool geht nur online, um auf GitHub nach Updates zu sehen (abschaltbar) und um Fehlertexte der Drucker von
Bambu Lab zu laden.

<details>
<summary><b>Wenn etwas nicht klappt</b></summary>

| Problem | Lösung |
| --- | --- |
| Seite nicht erreichbar | Gleiches WLAN? Probier die IP-Adresse (zeigt `install.sh` und das Symbol neben der Uhr bzw. in der Menüleiste). Windows/Mac: Firewall, Computer an. |
| `pixxelspool.local` nicht gefunden | Manche WLAN-Systeme benennen den Pi in `pixxelspool-2.local` um; `sudo systemctl restart avahi-daemon` hilft meistens. |
| PN532 am Pi nicht gefunden | Schalter auf I2C, nach der Installation neu gestartet? `i2cdetect -y 1` muss `24` zeigen. |
| USB-Leser nicht gefunden | Neu einstecken. Windows: bei Bedarf ACS-Treiber. Pi: `pcsc_scan`. PN532 USB-C: Schalter auf HSU/UART. Home Assistant: Anschluss in den Optionen gewählt? |
| Tag nicht lesbar | Das Bambu-Lab-Logo ruhig auf den Leser halten. Passiert nichts, dreh die Rolle um eine Vierteldrehung. Andere Marken brauchen einen NFC-Aufkleber. |
| Drucker nicht verbunden | Gleiches Netz, aktuelle IP, aktueller Zugangscode? Mac: Zugriff aufs lokale Netzwerk erlauben. |

Protokoll: **Optionen › System › Protokoll** (Geheimnisse geschwärzt), auf dem Pi auch
`journalctl --user -u pixxelspool -f`.

</details>

## Für Entwickler

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
FILAMENT_MOCK=1 .venv/bin/python run.py      # ohne Leser und Drucker, http://localhost:8000
```

FastAPI-Backend in `filament_tool/`, schlichtes HTML/JS/CSS in `filament_tool/static/` (kein Build-Schritt),
Übersetzungen in `filament_tool/locales/`. Siehe [CONTRIBUTING.md](CONTRIBUTING.md).

## Unterstützung und Kontakt

PixxelSpool ist kostenlos. Wenn es dir hilft, kannst du es über [GitHub Sponsors](https://github.com/sponsors/pixxelhoff)
oder [Ko-fi](https://ko-fi.com/pixxelhoff) unterstützen. Unterstützer werden im
[Supporters-Thread](https://github.com/pixxelhoff/PixxelSpool/discussions/5) bedankt.

Fehler und Ideen: [Issues](https://github.com/pixxelhoff/pixxelspool/issues/new/choose) oder **Optionen › Über ›
Fehler melden**, auch Fehler in Übersetzungen. Alles andere: [contact@pixxelhoff.com](mailto:contact@pixxelhoff.com).
Sicherheitslücken bitte vertraulich, siehe [SECURITY.md](SECURITY.md).

## Lizenz und Haftungsausschluss

Copyright (C) 2026 pixxelhoff. Veröffentlicht unter der [GNU Affero General Public License v3.0](LICENSE). Die Namen
„PixxelSpool“ und „pixxelhoff“ und ihre Logos sind nicht von der Lizenz abgedeckt, siehe [NOTICE](NOTICE).

PixxelSpool ist ein unabhängiges Hobbyprojekt, nicht mit Bambu Lab verbunden und nicht von Bambu Lab unterstützt.
„Bambu Lab“ und die Namen seiner Geräte und Filamente sind Marken oder Bezeichnungen ihrer Inhaber und beschreiben nur
die Kompatibilität. PixxelSpool liest Tags von Rollen nur, es beschreibt sie nie. Nutzung auf eigene Gefahr.
Schlüsselableitung und Tag-Aufbau basieren auf dem
[RFID Tag Guide der Bambu Research Group](https://github.com/Bambu-Research-Group/RFID-Tag-Guide).

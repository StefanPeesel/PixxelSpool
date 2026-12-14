# Changelog – PixxelSpool

Format: [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/)
(MAJOR.MINOR.PATCH: MAJOR = Umbau mit Datenmigration, MINOR = neue Funktion, PATCH = Fehlerbehebung).
Vorabversionen heißen `-alpha.N`, `-beta.N` und `-rc.N`; sie werden nur Installationen angeboten, die schon eine
Vorabversion nutzen oder es in den Optionen einschalten. Pi, Windows-App und Mac-App haben dieselbe Versionsnummer. Korrekturen
nur für die Apps bekommen die Nummer der aktuellen Version mit dem Zusatz `-patch.N`; der Pi bietet diese nicht an.

Der englische Changelog ist [CHANGELOG.md](CHANGELOG.md).

## [1.3.1-alpha.1] – 2026-12-13

**Das ist die Alpha von 1.3.1.** Die große Neuerung: **PixxelSpool in Home Assistant**, mit eigener Integration.
Dazu Drucken direkt aus PixxelSpool: eine Druckwarteschlange, „3MF prüfen“ mit Bild, 3D und Kosten und ein virtueller
Drucker für Bambu Studio. Rollen, Lager und Einstellungen bleiben, vor dem Update macht PixxelSpool selbst eine
Sicherung. Nach einer Woche folgt die Beta mit den Korrekturen, die bis dahin anfallen.

### Im Mittelpunkt: Home Assistant
- **PixxelSpool-Integration für Home Assistant (über HACS):** Druckerstatus, Rollen, AMS-Plätze, Lager und Kosten als Entitäten, Ereignisse für deine Automationen. In HACS als benutzerdefiniertes Repository installieren (`pixxelhoff/pixxelspool-hacs`) und mit einem 6-stelligen Code aus Optionen › Home Assistant koppeln; sie bekommt einen eigenen Schlüssel. Warteschlange, „Nächsten Druck starten“ und Druckersteuerung nur mit erweiterter Steuerung.
- **Optionen › Home Assistant neu aufgeteilt:** „Home Assistant → PixxelSpool“ und „PixxelSpool → Home Assistant“; Entitäten lassen sich einzeln ein- und ausschalten.
- **„Nächster Druck“-Knopf:** ein Funkknopf aus Home Assistant startet beim jeweiligen Drucker den nächsten Druck der Warteschlange. Anlernen in Optionen › Drucker. Nur drücken, wenn die Druckplatte leer ist.
- **Steckdose je Drucker:** eine Steckdose aus Home Assistant dem Drucker zuordnen und in der Druckerkarte neben dem Licht schalten (danke an @mohoel).

### Neu
- **Druckwarteschlange:** Druckdateien sammeln, die Anzahl wählen und nacheinander drucken. PixxelSpool sagt, auf welchem Drucker ein Druck passt, und wenn keiner passt, warum (Modell oder Düse); Düsen im Hotend-Magazin des H2C zählen mit. Du bestätigst jeden Start. Drucken aus der Warteschlange braucht die erweiterte Steuerung.
- **3MF prüfen neu:** Datei hineinziehen und sehen, was der Druck braucht: Bild oder 3D-Ansicht, Verbrauch, Kosten, Druckzeit, was davon im Lager ist, Drucker und Düse. Mit Stückzahl direkt in die Warteschlange. Die Startansicht erklärt, was mit Projektdateien (.3mf) und geslicten Dateien (.gcode.3mf) passiert.
- **Virtueller Drucker (α Alpha, nichts für Einsteiger):** PixxelSpool erscheint in Bambu Studio als Drucker, je Modell deiner Drucker einer („PS: Warteschlange“). Was du daran sendest, landet in der Warteschlange statt gedruckt zu werden. Dafür ersetzt du einmal eine Zertifikatsdatei in Bambu Studio; die Anleitung für macOS und Windows steht in Optionen › Drucker, das Original bewahrt PixxelSpool auf. Einfacher geht es ohne Eingriff über „3MF prüfen“.
- **Neue Druckermodelle (H3C, P3C):** ein einmaliger Hinweis, dass sie mit PixxelSpool noch nicht getestet sind, mit Knopf für eine Mail an uns.

### Geändert
- **Erweiterte Steuerung und Fernzugriff nur mit App-Kennwort.** Der Einrichtungsassistent hat dafür einen Schritt; ohne Kennwort erinnert die Glocke daran (wegklickbar, kommt nach einer Woche einmal wieder).
- **Drucken:** Kacheln oben, die Warteschlange mit Hinweis, wenn die erweiterte Steuerung aus ist; Druckdateien bis 150 MB.
- **Düse der Druckdatei** im Druckfenster, in „Zur Warteschlange“ und in der Warteschlange; ältere Dateien im Druckarchiv werden einmal nachgelesen.
- **Kostenschätzung** nimmt, wenn nichts anderes bekannt ist, den Filamentpreis aus dem Slicer.
- **Anleitung zur erweiterten Steuerung** am PC in zwei Spalten, mit „Was es kostet“ und „jederzeit zurück“.

### Behoben
- **Licht und Steckdose:** der Text „off“ schaltete ein; jetzt zählt nur ein klares An oder Aus.
- **Unbekannte Drucker-ID** erreicht keinen anderen Drucker mehr.
- **Hochladen von Druckdateien:** keine leere Fehlermeldung mehr.

## [1.3.0-beta.1] – 2026-12-13

**Das ist die Beta von 1.3.** Neues Aufräumen, eine überarbeitete Masseninventur, erweiterte Druckersteuerung, ein neues
Druckarchiv mit 3D-Vorschau und „Erneut drucken“ sowie zwei neue Sprachen. Rollen, Lager und Einstellungen bleiben, vor
dem Update macht PixxelSpool selbst eine Sicherung. Nutzt du ein Kennwort, meldest du dich nach dem Update einmal neu an.

### Neu
- **Aufräumen in drei Schritten:** Ordnung wählen (Linie für Linie, nach Farbe oder nur nach Farbe), vorher sehen, wie das Lager danach aussieht, dann direkt im Lager umräumen. Gesperrte Plätze bleiben.
- **Masseninventur neu:** alle Rollen scannen, dann neue Rollen in die Lücken oder das ganze Lager so neu ordnen, wie es gerade sortiert ist. Dazu **Ungescannte hervorheben** unter Ordnen.
- **Druckarchiv:** PixxelSpool bewahrt die Datei jedes Drucks auf (bis 5 GB), mit Kacheln, Vorschau, Farben, Gewicht, Dauer, Kosten, Filter und Suche.
- **3D-Vorschau:** jeder Druck aus dem Archiv zum Drehen, Zoomen und Schicht für Schicht, auch in der Druckkarte der Statistik. Sind Füllung oder Innenwände ausgeblendet, steht das dabei, und „Alles zeigen“ lädt den ganzen Druck. Die Detailstufe lässt sich in den Optionen einstellen.
- **Erneut drucken** mit Drucker, Platte, AMS-Platz für jedes Filament, Nivellieren und Zeitraffer. PixxelSpool schlägt die Rolle vom letzten Mal vor, sonst das gleiche Material in der nächsten Farbe, und sagt, wo sie liegt, wenn sie nicht im AMS ist.
- **Erweiterte Druckersteuerung** im LAN-Modus mit Entwicklermodus, auf eigene Gefahr: Temperaturen, Lüfter, Achsen und Bett, Filament laden und entladen, AMS trocknen. Ein neuer Schritt im Einrichtungsassistenten erklärt Vor- und Nachteile und zeigt für jedes Druckermodell, wie du sie einschaltest; jederzeit wieder ausschaltbar.
- **AMS in der Druckerkarte** mit Track Switch, Hotend-Rack, Zubehör und Düse. Eine gescannte Rolle ohne Tag ordnet PixxelSpool dem nächsten AMS-Platz ohne Tag selbst zu, mit Rückgängig.
- **Statistik-Überblick** und Bilder der Drucke; gelöschte Drucke 30 Tage wiederherstellbar.
- **USB-Leser am Home-Assistant-Server.**
- **Französisch und Niederländisch.**

### Geändert
- **Ruhigere Oberfläche:** einheitliche Karten, weiche Übergänge, die gewählte Rolle deutlich markiert.
- **Preise aus dem Bambu-Lab-Store (EU):** Standardpreise für alle Linien mit Listenpreis, CF-Filamente mit richtigem Preis pro kg. Rollen ohne eigenen Preis werden einmal nachgezogen.
- **Werkseinstellungen löschen alles,** auch automatische Sicherungen, Protokolle, Bilder und das Druckarchiv.
- **Fertige Drucke** verschwinden nach der eingestellten Zeit, auch nach einem Neustart, und lassen sich mit × ausblenden.

### Behoben
- **Lager und Menüs gründlich geprüft:** Masseninventur, Aufräumen, Lager-Einstellungen, Drucker, Druckarchiv, Statistik, Bestellungen, Optionen und Handy-Ansicht wurden durchgetestet und die gefundenen Fehler behoben. Unter anderem stimmen Credits, Preise und Statistik-Summen beim Ändern von Bestellungen, und gleichzeitige Änderungen von zwei Geräten geben eine klare Meldung.
- **Sicherheit:** Login-Sperre pro Gerät, Abmelden beendet die Sitzung, strengerer Schutz gegen fremde Seiten, CSV-Export ohne Formeln.
- **iPhone Duo und App auf dem Home-Bildschirm:** Leisten, Kopf und Dialoge bleiben nach dem Auf- und Zuklappen an ihrem Platz.

## [1.2.0-beta.1] – 2026-12-11

**Das ist die Beta von 1.2.** 1.2 bringt PixxelSpool in Home Assistant, richtet Lager grafisch ein (feste Plätze, mehrere
Rollen einer Farbe, eine Reserve für selten genutzte Farben), dazu Dosen, Trockenboxen und Trocknen, zwei Drucker,
Lieferungen ohne Tippen scannen und einen Funkleser zum Selberbauen. Die Einzelheiten stehen im Alpha-Eintrag darunter.

### Neu
- **Funkleser findet Wackelkontakte:** „Wackelkontakt“-Anzeige und ein Kabeltest, der bei jedem Aussetzer piept (Leser-Firmware 0.5.4).

### Geändert
- **Neue Bauseite für den Funkleser:** drei Bauweisen (wenig löten, kompakt, mit Akku), vollständige Teileliste, nummerierte Kabel, Druckblatt und Hilfe bei Problemen, auch auf Spanisch. Danke an @mohoel für die Idee mit wenig Löten.
- **Aufräumen in sinnvoller Farbreihe:** Weiß und blasse Töne, dann Farben, Brauntöne, Metalltöne und Grau bis Schwarz.
- **Leser-Seite:** zeigt Adresse und Kopplungscode zum Kopieren; neue Leser starten ohne Akku.

### Behoben
- **Lager einrichten:** Beim Verlassen fragt PixxelSpool, ob die Änderungen übernommen werden.
- **Leser zeigte „bereit“, las aber nichts:** Nach einem Stromaussetzer richtet er den NFC-Baustein jetzt selbst neu ein.

## [1.2.0-alpha.4] – 2026-12-11 · alpha.1 bis alpha.4 zusammengefasst

**Alpha-Versionen von 1.2, hier zusammengefasst.** Rollen, Lager, Drucke, Preise und Einstellungen bleiben, vor dem Umstieg legt
PixxelSpool selbst eine Sicherung an. Bitte danach deine Credits einmal mit Bambu Lab abgleichen. Zurück auf eine ältere
Version: auf dem Raspberry Pi unter Optionen › Über, sonst danach die Sicherung „before-update“ wiederherstellen.

### Neu
- **PixxelSpool für Home Assistant:** als App mit Eintrag und wählbarem Symbol in der Seitenleiste, Nachrichten über die Home-Assistant-App ohne HTTPS-Adresse; der Umzug steht unter Optionen › Sicherung (danke an @flotomation).
- **Sicherung vor jedem Update** auf allen Plattformen, mit den Einstellungen, und eine Begrüßung nach dem Update.
- **Lager einrichten neu:** Kacheln je Lager, geführtes Anlegen (Schrank, Stange, Boxen), Ebenen mit unterschiedlich vielen Plätzen, Trockenboxen, Lücken und zwei Reihen.
- **Ordnung im Lager:** Neue Rollen kommen passend zu Linie und Farbreihenfolge; „Sortieren“ schlägt eine Ordnung mit wenigen Umzügen vor und führt Schritt für Schritt durchs Umräumen.
- **Plätze sperren, mehrere Rollen einer Farbe** und eine **Reserve für selten genutzte Farben** (danke an @mohoel für die Ideen).
- **Was kommt in welches Lager:** Materialien je Lager und Reserve, ersetzt die Trockenzone.
- **Trocknen:** PixxelSpool zählt, wie lange offene Rollen Feuchte aufnehmen, schlägt Trocknen vor und kennt Dosen, Trockenboxen, Vakuumbeutel und „Jetzt trocknen“.
- **Rollen im AMS geben ihren Platz frei** und **Nachfüllen während des Drucks** mit Vorschlag aus der Reserve (danke an @mohoel für die Ideen).
- **Lieferung ohne Tippen einscannen:** „Automatisch einlagern“ legt jede gescannte Rolle sofort auf ihren Platz, „Später einsortieren“ sammelt sie erst in der Reserve.
- **Rollennummer** (#27) in Karte, Etikett und Suche.
- **Land und Einheiten:** Währung, Datum, Dezimalzeichen, Etikettenpapier, °C/°F und oz/lb; Shop-Links führen in deinen Bambu-Lab-Store.
- **PixxelSpool aufs Handy** im Einrichtungsassistenten, für unterwegs mit Tailscale.
- **Drucker:** Hilfe je Modell beim Verbinden, neue Modelle erkannt, Kamera auch für A1 und P1, laufende Drucke benennen.
- **Zwei Drucker:** Statistik nach Drucker filterbar, AMS-Liste und Warnungen je Drucker.
- **Mehr Warnungen** in der Glocke und als Push, auch wenn die Netzwerk-Sicherung fehlschlägt.
- **Bestellungen bearbeiten und löschen, Credits wie bei Bambu Lab** (verfügbar, ausstehend, eingelöst) mit Abgleich.
- **Aus anderem Programm importieren** (vorher „Aus Spoolman übernehmen“, nicht mehr experimentell).
- **Mehr Erklärungen:** überarbeiteter Film „So funktioniert's“ und ⓘ mit Beispielen beim Lager einrichten.

### Geändert
- Optionen in Karten gegliedert, Schalter gelten sofort; Updates und Hilfe unter „Über“, Sicherung in drei Gruppen.
- Menü am Rand standardmäßig aus; keine Beta-Markierung mehr an einzelnen Funktionen.
- „Liegt in“ übersichtlicher; Dosen und Boxen zeigen ihre Belegung; Restmengen aus dem AMS schwanken nicht mehr (danke an @mohoel).
- Zugangsdaten werden nur noch mit Kennwort gesichert; „Fehler melden“ läuft über GitHub.

### Behoben
- **Daten sicherer:** kein Verlust bei gleichzeitigem Speichern oder Stromausfall, beschädigte Sicherungen werden abgelehnt.
- **A1 und A1 mini:** Rollen im AMS lite springen nicht mehr auf 100 %. Bitte angebrochene Rollen, die im AMS lite waren, einmal wiegen.
- **Druckmengen werden viel öfter gelesen,** auch beim A1, bei Drucken über die Bambu Cloud und bei am Drucker gestarteten Drucken; ein Rollenwechsel mitten im Druck verteilt die Menge auf beide Rollen.
- **Bestellungen und Lieferungen:** Rollen landen bei der richtigen Bestellung, Credits zählen erst, wenn sie gutgeschrieben sind; eine zum ersten Mal gescannte Reserve-Rolle zählt nicht mehr als geliefert (danke an @mohoel).
- **USB-Leser-Suche** stört keine Zigbee-, Thread- oder Z-Wave-Sticks mehr.
- Reserven bis 99 Bereiche und ⓘ-Erklärungen in der Statistik (danke an @mohoel); Kopplungscode ohne Leerzeichen (danke an @flotomation).
- Viele kleine Fehler bei leeren Rollen, Trockner, Sensoren in °F, Benachrichtigungen und in der Darstellung (Home-Assistant-App, Safari, schmale Fenster).

## [1.1.0-beta.4] – 2026-12-05

Import aus Spoolman und Feinschliff. Danach Pause bei neuen Funktionen, bis die Home-Assistant-App fertig ist.

### Neu
- **Aus Spoolman übernehmen (experimentell):** Optionen › Lager, aus einem laufenden Spoolman oder dessen Export, mit Vorschau und Sicherung vorher.

### Behoben
- Kleine Fehler in Optionen, Einrichtungsassistent, Statistik und Währung.

## [1.1.0-beta.3] – 2026-12-05

Eigene Währung, Lieferungen direkt in die Reserve, weniger Bewegung und flüssigeres Scrollen.

### Neu
- **PixxelSpool auf dem Home-Bildschirm** des Handys, mit QR-Code und Anleitung.
- **Lieferung direkt in die Reserve scannen** (Idee: @mohoel).
- **Bewegungen reduzieren,** für jedes Gerät einzeln.
- **Währung:** €, $, £, CHF oder ein eigenes Symbol; die Shop-Preise gelten nur in Euro.

### Geändert
- Suche auf dem Handy als Lupe in der Kopfzeile; Einkaufsliste und laufende Bestellungen übersichtlicher.
- Lager einrichten, Lager-Hilfe und Film im neuen Look; klassische Detailansicht entfernt; Verlauf kompakter.
- Platz-Codes auf Englisch und Spanisch, bestehenden Installationen einmal angeboten.

### Behoben
- Flüssigeres Scrollen, vor allem auf 120-Hz-Displays; Schalter gleiten statt zu springen.
- Reserven im Einrichtungsassistenten, Scrollen in der Lager-Vorschau, eigenes Druckerbild.

## [1.1.0-beta.2] – 2026-12-05

Sicherheits- und Fehlerkorrekturen.

### Sicherheit
- Mehrere Sicherheitsverbesserungen, Update empfohlen. Ohne App-Kennwort öffnet sich PixxelSpool nur noch unter lokalen Adressen; für eine eigene Domain ein Kennwort setzen (in Docker alternativ `PIXXELSPOOL_HOSTS`).

### Geändert
- Eine neue Adresse für Drucker, Home Assistant oder Netzwerk-Sicherung fragt die Zugangsdaten neu ab.
- Neue Töne; Reiter, Zeitraum, Filter und Optionen-Liste als Glas-Schalter.

### Behoben
- Menüs blieben offen, Piepen beim Öffnen für alte Warnungen, Darstellung von AMS-Rollen im Lager, klare Fehlermeldungen.

## [1.1.0-beta.1] – 2026-12-05

Ein neuer Look: Liquid Glass in der ganzen App und eine neue Detailansicht für Rollen, Farben und Drucke.

### Neu
- **Liquid Glass:** Karten, Menüs und Fenster aus Glas, auf dem Handy eine Tab-Leiste aus Glas.
- **Neue Detailansicht** für Rollen, Farben und Drucke; Druckkarte mit Mengen, Projekt und Umbenennen an einer Stelle.
- Kurzer Film über das neue Design, neuer Ladebildschirm.

### Geändert
- Weiche Übergänge, Fragen als Glas-Dialog, Druckerkarte mit immer sichtbarer Kamera, Optionen mit Schaltern.

### Behoben
- Kamerabild hält nicht mehr an, die Seite hinter Dialogen scrollt nicht mehr mit, kleine Fehler auf dem Handy.

## [1.0.0-beta.18] – 2026-12-04 · beta.2 bis beta.18 zusammengefasst

Die Betas von 1.0 zwischen dem 25.11. und dem 4.12.: Bestellungen, Etiketten, der Funkleser zum Selberbauen und ein Katalog wie im Bambu-Lab-Shop.

### Neu
- **„3MF prüfen“** mit Kosten je Filament und Filament-Prüfung beim Druckstart; Verbrauch und Kosten je Druck, Projekte, Preisverlauf und Mengen von Hand nachtragen.
- **Bestellungen und Einkaufsliste:** Preise, Versand, Mengenrabatt, Credits und Pakete; „Lieferung einscannen“ hakt neue Rollen ab und schlägt Plätze vor.
- **Etiketten** für Rollen und Lagerplätze, für Etikettendrucker oder A4, quer oder hochkant, als PDF, je Farbe und mit wählbarem QR-Code (danke an @mohoel).
- **Kabelloser NFC-Leser zum Selberbauen** (ESP32 und PN532) mit Kopplungscode, Akkuanzeige, Schlafzeit, Update über WLAN und Installer-Seite mit Teilelisten und Schaltbildern.
- **Katalog wie im Bambu-Lab-Shop:** aktuelle Namen, „nur Refill“, UVP und Infos je Linie; nicht mehr erhältliche Farben markiert.
- **Lager:** vordere und hintere Reihe pro Ebene, Reserven als eigene Einträge, auch ohne Lager; Hinweis beim Bestellen, wenn der Platz nicht reicht.
- **Drucker:** AMS HT, Filament Track Switch und Hotends beim H2C; einstellbar, wie lange fertige Drucke stehen bleiben.
- Leiste „Heute“ mit Raumluft aus Home Assistant, Reichweite einer Farbe, CSV-Export, Statistik mit frei wählbarem Zeitraum, **Docker** (amd64 und arm64).
- „Fehler melden“ über GitHub mit vorausgefüllten Angaben.

### Geändert
- **Handy-Layout mit Tab-Leiste unten;** alle Ansichten gleich breit; Optionen und NFC-Leser neu sortiert.
- Sortieren per Ziehen nur noch nach „Sortieren“ und mit „Übernehmen“; „Rückgängig“ statt Rückfrage.
- Ruhigerer Status: ein bereiter Leser reicht für Grün, schlafende Leser sind orange.

### Sicherheit
- Mehrere Sicherheitsverbesserungen an Weboberfläche, Wiederherstellen und Anmeldung.

### Behoben
- Externe Halter, Drucker ohne AMS, Rollen ohne Bambu-Chip und H2 mit dem richtigen aktiven Platz werden richtig erfasst; ein Neustart bucht den letzten Druck nicht mehr doppelt.
- Etiketten in Safari und in der App auf dem Home-Bildschirm des iPhones; große 3MF-Dateien schneller.
- Funkleser: blieb nach Wackelkontakt stumm oder stand fälschlich als „online“/„offline“; ein WLAN-Update spielte die alte Firmware ein.
- Darstellung auf iPhone, iPhone Duo und iPad und viele kleine Anzeigefehler.

## [1.0.0-beta.1] – 2026-11-19

### Erste Beta
- Erste Beta von **PixxelSpool by pixxelhoff**: Lagerverwaltung für 3D-Filament (Bambu Lab) mit NFC-Leser, Drucker- und AMS-Anbindung, Home Assistant, Sicherungen, Kennwort und Passkeys, Fernzugriff über Tailscale. Raspberry Pi, Windows-App und Mac-App haben dieselbe Version.
- Ab jetzt werden nur noch Fehlerbehebungen gesammelt und gebündelt veröffentlicht, keine neuen Funktionen mehr bis zur fertigen 1.0.0.
- Optionen › System › Updates: „Vorabversionen anbieten“ hat die Stufen **Aus**, **Beta** und **Alpha**.
- Vorher privat entwickelt; die früheren öffentlichen Versionen waren `1.0.0-alpha.1` bis `1.0.0-alpha.97`.

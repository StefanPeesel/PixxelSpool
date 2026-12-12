# Changelog – PixxelSpool

Format: [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/)
(MAJOR.MINOR.PATCH: MAJOR = Umbau mit Datenmigration, MINOR = neue Funktion, PATCH = Fehlerbehebung).
Vorabversionen heißen `-alpha.N`, `-beta.N` und `-rc.N`; sie werden nur Installationen angeboten, die schon eine
Vorabversion nutzen oder es in den Optionen einschalten. Pi, Windows-App und Mac-App haben dieselbe Versionsnummer. Korrekturen
nur für die Apps bekommen die Nummer der aktuellen Version mit dem Zusatz `-patch.N`; der Pi bietet diese nicht an.

Der englische Changelog ist [CHANGELOG.md](CHANGELOG.md).

## [Unreleased]

### Neu
- **Statistik-Überblick:** Bestand nach Material als Ring, ein Farbkreis aller Rollen in ihren echten Farben, der Stand der Rollen (im Lager, im AMS, geöffnet, Refills) und wie lange das Filament beim Verbrauch der letzten 90 Tage reicht.
- **USB-Leser in der Home-Assistant-App:** Ein Leser am USB-Kabel funktioniert dort jetzt auch, wenn er am Home-Assistant-Server steckt. Kartenleser wie der ACR122U werden von selbst gefunden, für ein PN532-Board wählst du in den Optionen den Anschluss; Zigbee- und Thread-Sticks stehen dort nicht zur Auswahl. Der Funkleser bleibt der empfohlene Weg.
- **Druckarchiv:** PixxelSpool bewahrt die Druckdatei jedes Drucks auf (bis 5 GB, die am längsten nicht gedruckten gehen zuerst; Optionen › Drucker). Aus der Druckkarte oder unter Drucken › Druckarchiv druckst du eine Datei erneut (Drucker, Platte, für jedes Filament ein Platz nach PixxelSpools Vorschlag, Druckbett nivellieren, Zeitraffer) oder lädst sie für Bambu Studio herunter. Erneut drucken braucht die erweiterte Steuerung (LAN-Modus). Dateien, die noch auf den SD-Karten der Drucker liegen, werden einmalig übernommen. In der Home-Assistant-App bleiben die Dateien aus den Sicherungen, außer du schaltest das ein.
- **Bilder der Drucke:** Erfasste Drucke zeigen das Plattenbild aus der Druckdatei, klein in der Liste und groß in der Druckkarte. Frühere Drucke bekommen ihres einmalig nachgeladen, solange die Datei noch auf dem Drucker liegt.
- **Französisch und Niederländisch:** PixxelSpool, die Seite des Funklesers und die Home-Assistant-App gibt es jetzt auch auf Französisch und Niederländisch (Optionen › Sprache, Land und Einheiten). Platz-Codes in diesen Sprachen: RE für Reserven, A für die hintere Reihe, D (Französisch) bzw. V (Niederländisch) für die vordere.

### Geändert
- **Intro:** Statt 0,5× gibt es jetzt einen 2×-Knopf zum schnelleren Durchsehen.
- **Aufräumen, geprüft mit vielen Lagern und Einstellungen:** In einem vollen Lager konnten zwei Rollen auf einem Platz landen, wenn man eine Rolle von Hand gesetzt hat. Eine Rolle ließ sich in ein Lager setzen, das ihr Material nicht nimmt. Rollen anderer Marken stehen jetzt auch bei „Nach Bambu-Nummer“ in Farbreihenfolge.
- **Aufräumen in drei Schritten, als ein Modus über dem Lager:** oben die Schritte, unten eine Glasleiste; umgeräumt wird direkt im Lager (die Rolle, die raus muss, pulsiert, ihr neuer Platz ist umrandet), „Später“ lässt eine kleine Pille zum Zurückkehren; „Ordnen“ im Lagerkopf enthält „Umsortieren“ und „Von Hand verschieben“. 1. wählen, wie: Linie für Linie oder nach Farbe über alle Linien (jedes Material für sich), Optiken wie Translucent, Silk, Glitzer oder Metall als eigener Block, ein freier Platz nach jeder Linie oder jedem Block, jeweils auf einer neuen Ebene; die Linien oder Blöcke stehen dicht ab dem ersten Platz, die freien Plätze am Ende; voreingestellt ist, was im Lager eingestellt ist. 2. eine Vorschau des Lagers, wie es danach aussieht: Rolle antippen, dann den Platz, wo sie hin soll, oder sie festhalten; zwischen Jetzt und Danach wechseln. 3. umräumen: Eine gescannte Rolle bleibt jetzt in der Liste und zeigt groß, wohin sie kommt, statt zurück aufs Lager zu springen. Bestellte Farben können ihren Platz schon frei gehalten bekommen. Die Farbreihe beginnt mit den neutralen Tönen: Weiß und blasse Töne wie Beige, dann Schwarz und Anthrazit, dann Grau (auch Blaugrau), dann die Farben wie im Regenbogen von Rot bis Pink, dann Braun von hell nach dunkel und die Metalle: Gold, Silber, Bronze, Kupfer. Rollen im AMS bekommen ihren Platz in der Reihe mit und kommen dorthin, wenn sie zurückkommen, statt stehen zu bleiben. Im Lager sind **Umsortieren** und **Verschieben** jetzt zwei Knöpfe; Verschieben geht auf dem Handy auch per Antippen.

### Behoben
- **iPhone Duo: Navigationsleiste mitten im Bild:** Auf dem Außendisplay geöffnet, aufgeklappt und wieder zugeklappt, blieb die Leiste beim Scrollen nicht mehr unten. PixxelSpool baut die Seite jetzt nach jeder Änderung der Bildschirmgröße neu auf.

## [1.2.0-beta.1] – 2026-12-11

**Das ist die Beta von 1.2.** Du kommst von 1.1.0-beta.4? 1.2 bringt PixxelSpool in Home Assistant, richtet Lager
grafisch ein (feste Plätze, mehrere Rollen einer Farbe, eine Reserve für selten genutzte Farben, „Lager in Ordnung“),
dazu Dosen, Trockenboxen und Trocknen, zwei Drucker, Lieferungen ohne Tippen scannen und einen Funkleser zum
Selberbauen. Rollen, Lager und Einstellungen bleiben, vor dem Update macht PixxelSpool selbst eine Sicherung. Die
Einzelheiten stehen in den Alpha-Einträgen darunter.

### Neu
- **Funkleser findet den Wackelkontakt:** PixxelSpool zeigt „Wackelkontakt“, wenn der NFC-Baustein immer wieder aussetzt. Mit „Wiring test“ auf der Seite des Lesers piept es dann bei jedem Aussetzer, während du ein Kabel nach dem anderen bewegst (Leser-Firmware 0.5.4).

### Geändert
- **Neue Seite für den Bau des Funklesers:** drei Bauweisen (wenig löten, kompakt, mit Akku) mit Lötpunktzähler, vollständiger Teileliste, klareren Bildern mit nummerierten Kabeln, Druckblatt, Messpunkten fürs Multimeter beim Akku, Hilfe bei Problemen und jetzt auch Spanisch. Danke an @mohoel für die Idee eines Lesers mit wenig Löten.
- **Aufräumen, Farben in sinnvoller Reihe:** zuerst Weiß und blasse Töne, dann die Farben, die Brauntöne, die Metalltöne (Gold, Bronze, Kupfer, Silber) und Grau bis Schwarz. Beige, Braun und Bronze landen nicht mehr zwischen Gelb, Orange und Rot.
- **Code griffbereit:** Öffnest du die Leser-Seite über „Leser-Firmware installieren“, stehen dort deine PixxelSpool-Adresse und der Kopplungscode zum Kopieren.
- **Neue Funkleser starten ohne Akku:** Bei einem Handleser schaltest du auf seiner Seite „Battery fitted“ ein. Bereits eingerichtete Leser behalten ihre Einstellung.

### Behoben
- **Lager-Änderungen versehentlich nicht übernommen:** Wer „Lager einrichten“ auf irgendeinem Weg verlässt, wird jetzt gefragt, ob die Änderungen übernommen werden sollen. Solange es welche gibt, bleibt der Knopf „Übernehmen“ unten im Bild.
- **Leser zeigte „bereit“, las aber nichts:** Nach einem kurzen Stromaussetzer blieb der NFC-Baustein stumm, bis der Leser neu gestartet wurde. Der Leser merkt das jetzt und richtet ihn selbst neu ein.

## [1.2.0-alpha.4] – 2026-12-11

### Neu
- **Lieferung ohne Tippen einscannen:** Mit dem neuen Schalter „Automatisch einlagern“ in der Lieferleiste kommt jede gescannte Rolle sofort auf ihren Platz. Die Leiste zeigt, welcher es ist, und mit „Anderen Platz“ änderst du ihn.
- **Erst alles scannen, dann in einem Rutsch einsortieren:** Mit „Später einsortieren“ bleiben neue Rollen erst mal in der Reserve. „Ordnung vorschlagen“ nimmt Rollen aus der Reserve jetzt mit, wenn ihre Farbe noch keinen Platz im Lager hat. So räumst du alte und neue Rollen nur einmal um.
- **„Alles erledigt“ beim Aufräumen:** Bei vielen Rollen nimmst du alle heraus, füllst das Lager nach der Liste und bestätigst einmal statt Rolle für Rolle.

### Geändert
- **Farben in der Lieferleiste lesbar:** Die Farbe steht jetzt zuerst, das Material darunter. Vorher war bei mehreren Materialien nur dessen Anfang zu sehen.
- **Kein Leser, klare Meldung:** Ist kein NFC-Leser verbunden oder der Funkleser im Standby, sagen das die Lieferleiste und die Masseninventur.
- **Masseninventur:** „Abbrechen“ fragt nach, wenn schon Rollen gescannt sind, und bei bestellten Farben ist „Ja, aus der Bestellung“ die hervorgehobene Antwort.

### Behoben
- **Keine gescannte Rolle geht mehr verloren:** Wer die nächste Rolle scannte, bevor die vorige eingelagert war, verlor diese ohne Hinweis. Jetzt merkt sich die Lieferleiste die Rolle, und du kannst sie nachträglich einlagern.
- **Leere Seite nach dem Aufräumen:** War die letzte Rolle umgeräumt, blieb die Seite leer, bis man sie neu lud.

## [1.2.0-alpha.3] – 2026-12-11

### Geändert
- **„Liegt in“ übersichtlicher:** Dosen, Boxen und „Offen“ stehen jetzt zusammen, „Abbrechen“ darunter, und hervorgehoben ist, wo die Rolle gerade liegt. Auch in anderen Fenstern steht „Abbrechen“ nicht mehr zwischen den Antworten.

### Behoben
- **„Rollen im AMS geben ihren Platz frei“ wirkt sofort:** Der Schalter galt bisher nur für Rollen, die danach ins AMS kamen. Jetzt werden auch die Plätze der Rollen frei, die schon im AMS sind, und PixxelSpool sagt, wie viele es sind. War der Schalter schon an, holt das Update es nach. Beim Ausschalten bekommen sie ihren alten Platz zurück, wenn er noch frei ist. Danke an @mohoel für den Hinweis.
- **Statusmenü besser lesbar:** Der Hintergrund schien scharf durch den Text. Jetzt ist er weichgezeichnet wie bei den Mitteilungen.

## [1.2.0-alpha.2] – 2026-12-10

### Neu
- **Nachrichten über die Home-Assistant-App:** PixxelSpool kann seine Meldungen (Druck fertig, Druckerfehler, Rolle fast leer …) jetzt an die Home-Assistant-App auf deinem Handy schicken, ganz ohne HTTPS-Adresse. Einschalten unter Optionen › Push-Nachrichten › Über die Home-Assistant-App, für jedes Handy einzeln. Vorher wird nichts gesendet.
- **Klare Meldung, wenn der Port belegt ist:** Läuft schon ein anderer Dienst auf dem gleichen Port, sagt PixxelSpool das jetzt im Protokoll und was zu tun ist, als Home-Assistant-App auch in den Benachrichtigungen von Home Assistant. Danke an @flotomation für den Hinweis.
- **Home Assistant: Symbol in der Seitenleiste wählen:** in der Konfiguration der App unter „Symbol in der Seitenleiste“. Dazu gibt es das PixxelSpool-Logo in einer Farbe; es braucht eine kleine Datei in Home Assistant, die Dokumentation der App zeigt wie. Danke an @flotomation für die Idee.

### Geändert
- **Ruhigere Restmengen:** Der Wert aus dem AMS schwankt beim Drucken um ein paar Prozent. PixxelSpool übernimmt jetzt nur noch Änderungen ab 3 Prozentpunkten und auch nicht mehr die 0 %, die ein AMS beim Einlegen kurz meldet.
- **Dosen und Boxen:** Die Vorschläge sagen jetzt, was der Knopf tut: „Liegt drin“ merkt sich, dass eine Rolle schon in einer Dose ist, und „Alle liegen drin“ erledigt das für die ganze Liste auf einmal. Daneben steht, wie viele belegt sind, z. B. 6 von 8. Danke an @mohoel für den Hinweis.
- **Weniger Fenster nach einem Update:** Drei alte Hinweise (Reserven, Land und Einheiten, Codes und Währung) erscheinen nicht mehr. Was davon noch wichtig ist, steht im Willkommen zu 1.2.
- **Optimiert für das iPhone Duo:** Aufgeklappt und hochkant ist der Kopf jetzt schmal, und das Menü liegt unten in Daumennähe. So bleibt mehr Platz für dein Lager, und die Bedienung ist zugeklappt wie aufgeklappt gleich.

### Behoben
- **A1 und A1 mini: Rollen im AMS lite springen nicht mehr auf 100 %, bitte angebrochene einmal wiegen:** Das AMS lite kann den Rest nicht messen und meldet immer 100 %. PixxelSpool hat das übernommen, sogar bei gewogenen Rollen, und eine leere Rolle galt wieder als voll. Jetzt bleibt der Rest stehen, und jeder Druck wird abgezogen. Schon falsche Werte korrigiert das Update nicht: Bitte angebrochene Rollen, die im AMS lite waren, einmal wiegen (oder in ein anderes AMS legen).
- **Keine Lücken mehr in der Home-Assistant-App auf dem iPhone:** Über die Seitenleiste geöffnet, hielt PixxelSpool den Abstand zu Kamera und Uhr ein zweites Mal ein. Dadurch blieb oben ein leerer Streifen, beim iPhone Duo einer rechts.
- **„Rollen im AMS geben ihren Platz frei“ lässt sich einschalten:** Ein Klick auf den Schalter öffnete nur die Erklärung. Danke an @mohoel für den Hinweis.
- **Reserve ist wieder lesbar:** Die Farbpunkte waren zu schmalen Strichen gequetscht, und die Einträge hatten keinen Abstand. Auch das Ziehen von Rollen aus der Reserve beim Sortieren und das Hervorheben einer gesuchten Rolle funktionieren dort wieder, ebenso die Farben eigener Marken. Danke an @mohoel für den Hinweis.
- **Kacheln im Lager überlappen nicht mehr:** In Safari schoben sie sich übereinander, wenn das Fenster erst klein und dann wieder groß gezogen wurde.
- **Menüleiste bleibt in einer Zeile:** Sie springt nicht mehr in eine zweite Zeile, wenn das Fenster schmaler wird, sondern braucht Schritt für Schritt weniger Platz. Auf hochkant gehaltenen Tablets stehen Drucker und Klima jetzt nebeneinander über dem Lager.
- **Rollen im AMS ohne eigenen Platz sind wieder überall zu sehen:** Mit „Rollen im AMS geben ihren Platz frei“ fehlten sie in der Liste, bei Projekten und beim Nachtragen von Mengen.
- **Rollenwechsel mitten im Druck:** Beim AMS lite und bei Rollen ohne Chip wird die Menge jetzt auf die alte und die neue Rolle verteilt. Vorher wurde alles der neuen abgezogen. Lässt sich die Druckdatei erst später lesen, zählen die Rollen, die beim Druck im AMS waren.
- **Die Sprache der App gilt auch für Benachrichtigungen, Etiketten und Neuigkeiten:** War sie beim ersten Start schon ausgewählt, blieben diese auf Englisch.
- **„Jetzt trocknen“ endet pünktlich:** Die Rolle blieb bis zum nächsten Tag „im Trockner“.
- **Dosen und Boxen zählen auch ungeöffnete Rollen:** Sie brauchen dort genauso einen Platz, bisher fehlten sie bei den belegten.
- **Kleinigkeiten:** Eine neu aus dem AMS übernommene Rolle startet nicht mehr mit 0 %, eine fehlgeschlagene Änderung beim Sortieren wird nicht mehr als erledigt gemeldet, und die Mengen eines Drucks lassen sich auch korrigieren, wenn die Rolle nicht mehr im AMS ist.
- **Wo der Chip bei Bambu-Lab-Rollen sitzt:** In den Hinweisen steht jetzt, dass er meistens unter dem Logo sitzt, nicht immer. Danke an @mohoel für den Hinweis.

## [1.2.0-alpha.1] – 2026-12-10

**Das ist eine Alpha-Version.** Fehler aus 1.1 beta.4 wurden behoben. Durch die vielen neuen Funktionen können sich aber neue
eingeschlichen haben. Wenn dir etwas auffällt, melde es bitte über Optionen › Über › Fehler melden.

**Für alle, die schon PixxelSpool nutzen:** Rollen, Lager, Drucke, Preise und Einstellungen bleiben, du musst nichts neu
einrichten. Vor dem Umstieg legt PixxelSpool von selbst eine Sicherung an (Optionen › Sicherung). Beim ersten Öffnen zeigt
eine kurze Übersicht, was übernommen wurde und was jetzt anders ist. Bitte gleich danach deine Credits einmal mit Bambu Lab
abgleichen. Zurück auf eine ältere Version: Auf dem Raspberry Pi geht das unter Optionen › Über. Mit Docker, Windows, Mac oder
Home Assistant stellst du nach dem Zurückgehen die Sicherung „before-update“ wieder her.

### Neu
- **PixxelSpool für Home Assistant:** PixxelSpool gibt es jetzt auch als App direkt in Home Assistant, mit Eintrag in der Seitenleiste. Wie deine Daten umziehen, zeigt Optionen › Sicherung › „Zu Home Assistant umziehen“ Schritt für Schritt.
- **Begrüßung nach dem Update:** Wer von einer älteren Version kommt, sieht einmal, was übernommen wurde, die großen Neuerungen und was zu prüfen ist. Zum Schluss empfiehlt PixxelSpool, den Einrichtungsassistenten noch einmal durchzugehen: Deine Daten sind dort schon eingetragen, und du kannst jederzeit abbrechen. Später unter Optionen › Über.
- **Sicherung vor jedem Update, überall:** Beim ersten Start einer neuen Version sichert PixxelSpool zuerst die Daten, jetzt auch mit Docker, Windows, Mac und Home Assistant. Alle automatischen Sicherungen enthalten nun auch die Einstellungen (Lager, Bestellungen, Credits).
- **Lager einrichten, neu gestaltet:** Jedes Lager ist eine Kachel mit seinem Bild, daneben „Weiteres Lager“ und „Reserve hinzufügen“. Die Kacheln bleiben stehen, das gewählte Lager öffnet sich darunter. Ein neues Lager fragt zuerst, wo du deine Rollen lagerst (Schrank oder Regal, Stange, Boxen), dann wie viele Ebenen und Rollen; das große Bild wächst sanft mit und zählt die Plätze. Alles Weitere steht unter „Weitere Einstellungen“, das Kürzel kommt aus dem Namen. Ein eigener Film zeigt es an einer Werkstatt mit Schrank, Stange, Boxen und Kiste.
- **PixxelSpool aufs Handy, gleich im Einrichtungsassistenten:** Ein neuer Schritt fragt, ob du PixxelSpool nur zu Hause oder auch unterwegs nutzen möchtest. Zu Hause genügt der QR-Code. Für unterwegs führt er durch Tailscale: installieren, anmelden, sichere Adresse einschalten, dann aufs Handy, und jeder Punkt öffnet sich von selbst, sobald der davor erledigt ist. Muss dein Tailscale-Konto HTTPS erst erlauben, zeigt PixxelSpool jetzt den passenden Link und macht danach allein weiter. Auf Windows wird ein frisch installiertes Tailscale ohne Neustart erkannt. Für Docker gibt es eine eigene Anleitung. (Nicht in der Home-Assistant-App, dort nimmst du die App von Home Assistant.)
- **Drucker verbinden, passend zum Modell:** Das ⓘ an IP-Adresse, Seriennummer und Zugangscode zeigt für deinen Drucker, wo sein Display den Wert anzeigt. Die Menüs sind bei H2, X1 und P2S, beim P1 und beim A1 verschieden. Neu am Namen erkannt werden H2S, H2D Pro, H3C, P2S, P3C, X2D und A2L.
- **Keine erfundenen Messwerte mehr:** A1, P1P und P1S haben keinen Temperatursensor in der Kammer, das AMS lite keinen für Feuchte und Temperatur. PixxelSpool zeigte dort 5 °C und 0 %, jetzt steht dort nichts mehr.
- **Mehr Erklärungen:** Der Film „So funktioniert's“ ist überarbeitet: 11 Kapitel mit einem schlichten Fortschrittsbalken oben (antippen zum Springen), darunter AMS (Platz reserviert oder frei), Lager mit eigenen Ebenen und Trockenbox, mehrere Lager mit ihrem Material (dieselbe Werkstatt wie im Film zum Lager-Einrichten), Farben und Nachkauf mit Bestellerfassung und echtem Preis je Rolle sowie Trocknen und Klima. In Optionen › Lager einrichten haben Reserve, „Was kommt hier rein?“, „Trockener Ort“, Boxen, Dosen und „Rollen im AMS geben ihren Platz frei“ je ein ⓘ mit Beispiel und kleiner Skizze; das „?“ oben rechts erklärt alles auf einmal und öffnet sich im Assistenten von selbst.
- **Was kommt in welches Lager:** Jedes Lager und jede Reserve sagt jetzt, welche Materialien hineinkommen (Alles, Feuchtempfindlich oder PLA · PETG · TPU · ABS/ASA · PA/PC & Technische · Stütz/PVA · Sonstige). Eine neue Rolle kommt zuerst in ein Lager, das ihr Material nennt, dann in eins für alles, dann in die Reserve. Das ersetzt die „Trockenzone“: Ein Lager mit Trockenzone nimmt jetzt die feuchtempfindlichen Materialien, die anderen PLA.
- **Trockener Ort und Trocknen:** Der Schalter Trockenzone ist jetzt die Frage „Ist dieser Ort trocken?“ (geschlossen, Trockenmittel oder Entfeuchter). PixxelSpool zählt, wie lange eine offene Rolle Feuchte aufnimmt, und schlägt dann Trocknen vor; an einem trockenen Ort dauert das doppelt so lange. Mit Feuchtesensor unter dem Grenzwert, im Vakuumbeutel oder in einer Dose/Box mit Trockenmittel wird Trocknen nicht fällig; in einer Dose ohne Trockenmittel dauert es doppelt so lange; im AMS zählt es normal weiter. Jede Rolle zeigt „Bis zum Trocknen: 23 von 28 Tagen · zählt halb so schnell“.
- **Dosen, Trockenboxen und Vakuumbeutel:** Optionen › Lager einrichten führt sie: Art, Anzahl, Rollen je Stück, mit oder ohne Trockenmittel. Eine Rolle zeigt, worin sie liegt (ihr Platz bleibt). PixxelSpool sagt, welche offenen Rollen zuerst hinein sollten (am empfindlichsten, selten genutzt) und, wenn alles voll ist, welche getauscht werden sollten. Auf Wunsch erinnert es ans Trockenmittel (nur als Hinweis, nie als Push).
- **Jetzt trocknen:** Eine Rolle kann für einige Stunden in den Filamenttrockner. PixxelSpool merkt sich die Zeit, trägt die Rolle danach als getrocknet ein und sagt in der Glocke Bescheid (kein Push). Es wird kein Gerät gesteuert.
- **Boxen als Lager:** Neben Stangen und Ebenen kann ein Lager in Boxen aufgeteilt sein (z. B. 6 Boxen für je 4 Rollen). Platz-Codes wie B-3-2, ein Etikett je Box.
- **Rollennummer:** Jede Rolle zeigt ihre Nummer (#27) in ihrer Karte und auf Wunsch auf dem Rollen-Etikett. „#27“ in der Suche findet sie.
- **Nachfüllen während des Drucks:** Das AMS liest einen Chip erst nach dem Druck. PixxelSpool schlägt für das Fach jetzt Rollen aus der Reserve vor (älteste zuerst) und korrigiert eine falsche Wahl von selbst, sobald der Chip gelesen ist. Danke an @mohoel für die Idee.
- **Rollen im AMS geben ihren Platz frei (Schalter):** unter Optionen › Lager einrichten. Wer weniger Plätze als Rollen hat: Solange eine Rolle im AMS ist, kann eine andere ihren Platz nutzen; kommt sie heraus, schlägt PixxelSpool einen freien Platz vor (sonst die Reserve). Standard: aus. Danke an @mohoel für die Idee.
- **Lager grafisch einrichten:** Unter „Plätze“ ist jede Ebene (Stange, Box) eine Zeile Kästchen: „+ Ebene“ fügt eine hinzu, − und + (oder die Zahl eintippen) stellen ihre Plätze ein, Ebenen dürfen also unterschiedlich viele haben (z. B. 12, 12, 8). Ein Tipp auf einen Platz macht ihn zur Trockenbox, hält ihn für bestimmte Materialien frei (z. B. nur TPU) oder entfernt ihn, auch mehrere nebeneinander, wo zum Beispiel eine Kiste steht. Dahinter wird weitergezählt: 1 2 3 [Kiste] 4 5 6. Bei einem Lager, das du schon nutzt, fragt PixxelSpool vorher, ob neu durchgezählt wird (die Rollen ziehen mit) oder die Nummern bleiben. Stehen Rollen in zwei Reihen, stellst du den vorderen und den hinteren Platz einzeln ein. Die Lageransicht lässt dort eine Lücke und zeigt Trockenboxen mit einem Tropfen.
- **Mehrere Rollen einer Farbe (je Lager):** ein Schalter je Lager. Aus: ein Platz je Farbe, weitere Rollen kommen in die Reserve. An: eine weitere Rolle bekommt den Platz daneben. Danke an @mohoel für die Idee.
- **Plätze sperren:** Im Menü einer Rolle hält „Platz sperren“ ihren Platz frei, entweder nur für diese Farbe oder für die ganze Sorte, auch wenn die Rolle leer ist. Die nächste passende Rolle bekommt ihn zuerst, andere Rollen kommen auf einen anderen Platz oder in die Reserve. Mit „Auswählen“ geht das für mehrere Rollen auf einmal, und je Lager gibt es den Schalter „Behält hier jede Farbe ihren Platz?“. Ein leerer gesperrter Platz zeigt blass seine Farbe; antippen hebt die Sperre auf oder setzt die Farbe auf die Einkaufsliste. Legst du von Hand etwas anderes dorthin, fragt PixxelSpool nach.
- **Nichts geht verloren:** Wer „Lager einrichten“ oder das Sortieren verlässt, ohne zu übernehmen, wird gefragt: übernehmen, verwerfen oder hier bleiben.
- **Reserve für selten genutzte Farben:** Eine Reserve kann auch Farben aufnehmen, die eine Weile nicht gedruckt wurden („Auch selten genutzte Farben“, 3 Monate, je Reserve einstellbar). Ist das Lager voll und kommt eine neue Farbe, schlägt PixxelSpool vor: „PLA Marble Rot (5 Monate nicht benutzt) kommt in die Reserve, S-2-4 wird frei“. Druckst du sie wieder, bekommt sie einen freien Platz im Lager. Danke an @mohoel für die Idee.
- **Ordnung im Lager:** Eine neue Rolle kommt jetzt auf den freien Platz, der ihre Linie und Farbreihenfolge am besten hält (Silk neben Silk, Farben nach Nummer), nicht mehr einfach auf den ersten freien. Und „Sortieren“ (jetzt auf jedem Gerät, nicht nur mit Maus) schlägt eine Ordnung vor: die Linien zusammen, in jeder Linie die Farben, mit möglichst wenigen Umzügen. Du siehst das Ergebnis erst im Raster und räumst dann Schritt für Schritt unter „Umräumen“ um: Rolle raus, an den Leser halten, PixxelSpool zeigt, wohin sie kommt. Jede Linie steht am Stück; freie Plätze bleiben zwischen den Linien, als Platz für Nachschub. Müssen Rollen im Kreis tauschen, kommt eine kurz in die Hand. Selbst gelegte Rollen ziehen nur mit um, wenn du es sagst. Rollen im AMS, Trockenboxen und Plätze für bestimmte Materialien bleiben, wie sie sind. Unter Lager einrichten: Farben innerhalb einer Linie nach Farbe (Weiß, Gelb, Orange, Rot … Schwarz, Standard) oder nach Bambu-Nummer, und je Lager „Jede Linie beginnt auf einer neuen Ebene“.
- **Aus anderem Programm importieren:** Optionen › Aus anderem Programm importieren (vorher „Aus Spoolman übernehmen“, nicht mehr experimentell). Neue Installationen finden im Hinweis zur Masseninventur einen Link dorthin. Wer eine Sicherung von PixxelSpool zurückholen will, kommt von dort direkt zur Wiederherstellung.
- **Mitteilung, wenn die Netzwerk-Sicherung fehlschlägt:** in der Glocke und als Push, mit dem Grund. Sie kommt am Morgen statt nachts und höchstens einmal pro Woche, solange es nicht klappt. Abschaltbar unter Optionen › Hinweise.
- **Zugangsdaten nur noch mit Kennwort sichern:** Wer Home-Assistant-Token und Drucker-Zugangscode in die Sicherungsdatei aufnimmt, vergibt jetzt immer ein Kennwort dafür. Ältere Sicherungen lassen sich weiter wiederherstellen.
- **Land und Einheiten:** neuer Schritt im Einrichtungs-Assistenten („Wo bist du zu Hause?“) und Optionen › Sprache, Land und Einheiten. Das Land schlägt Währung, Datums- und Uhrzeitformat, Dezimalzeichen, Etikettenpapier (A4 oder US Letter) und °C oder °F vor; alles einzeln änderbar. Gewichte lassen sich in oz/lb zeigen (Standard bleibt überall g/kg). Shop-Links und die QR-Codes auf Farb-Etiketten führen in deinen Bambu-Lab-Store (alle 9 Stores). Mit verbundenem Home Assistant werden dessen Land, Währung und Temperatureinheit vorgeschlagen. Gespeichert bleibt alles in Gramm und °C. Bestehende Installationen sehen einmal, was eingestellt ist, und können es anpassen.
- **Datum überall in deinem Format:** Listen, Verlauf, Statistik, Drucke und Etiketten nutzen das Datumsformat aus den Optionen (vorher stand an vielen Stellen „9. Dez. 2026“).
- **Einrichtungs-Assistent, Leser-Schritt:** Der Schritt erklärt, was der NFC-Leser tut (Bambu-Lab-Rollen haben einen Chip unter dem Logo), und ein kabelloser Leser lässt sich dort als zweite Wahl gleich koppeln. Der Film „So funktioniert's“ stellt den Leser vor, bevor er benutzt wird.
- **Texte für deine Installation:** Film, Datenschutz-Seite und Optionen › System sprechen von dem, worauf PixxelSpool läuft (Raspberry Pi, Mac, Windows-PC, Server), statt alles aufzuzählen. Die Wahl „PN532 über I2C“ und der I2C-Hinweis erscheinen nur auf dem Raspberry Pi.
- **Kamera für A1 und P1** (#190): Das Kamerabild geht jetzt auch mit A1, A1 mini, P1P und P1S (etwa ein Bild pro Sekunde). Bisher nur X1- und H2-Serie.
- **Laufenden Druck benennen** (#192): Tippe in der Druckerkarte oder unter „Drucken“ auf den Namen des Drucks, um ihm einen Namen und ein Projekt zu geben. PixxelSpool merkt sich beides für die Druckdatei: Die Statistik übernimmt es, und der nächste Druck derselben Datei bekommt es auch. Namen lesen sich besser: „Medaille_2_Platz_v6.gcode.3mf“ steht als „Medaille 2 Platz v6“ da, auf bis zu zwei Zeilen statt abgeschnitten.
- **Zwei Drucker:** Die Statistik lässt sich nach Drucker filtern (alle / ein Drucker) für Verbrauch, Kosten, Drucke und Projekte. Die AMS-Liste zeigt belegte Fächer und Luftfeuchte je Drucker (ein AMS lite hat keinen Feuchtesensor, dort steht keine). Die Feuchte-Warnung und die Rollenliste bei „Mengen nachtragen“ nennen den Drucker.
- **Mehr Warnungen in der Glocke und als Push:** Farbe unter dem Mindestbestand, schwacher Akku am Funkleser, CO₂ oder Feinstaub über der Grenze und Luftfeuchte im AMS, jetzt auch mit automatischer Grenze nach dem geladenen Material. Raumluft und Mindestbestand melden sich nur in der Glocke, solange du ihren Push nicht einschaltest. Alles einzeln abschaltbar unter Optionen › Warnungen und Optionen › Push-Nachrichten. Automatische Grenze im AMS: PLA 50 % (bisher 40 %), PETG und ABS 30 %, TPU, PA und PC 20 %.
- **Bestellungen bearbeiten und löschen:** unter Optionen › Bestellungen und Bambu-Lab-Credits. Datum, Preise, Versand und Credits lassen sich nachträglich korrigieren; der Preis je Rolle wird neu berechnet, auch für schon angekommene Rollen. Von Hand eingetragene Preise bleiben. Beim Löschen werden die Credits zurückgerechnet, und was noch unterwegs ist, kommt auf Wunsch zurück auf die Einkaufsliste.
- **Credits wie bei Bambu Lab:** verfügbar, ausstehend (mit dem voraussichtlichen Tag) und eingelöst stehen getrennt da. „Mit Bambu Lab abgleichen“ übernimmt die Zahlen von der Credits-Seite im Shop und findet heraus, welche Bestellungen dort noch ausstehen. Der Liefertag einer Bestellung lässt sich eintragen.

### Geändert
- **Menü am Rand ist erst einmal aus,** auf allen Geräten. Wer es selbst eingeschaltet hat, behält es; sonst unter Optionen › App auf „Automatisch“ oder „An“ stellen.
- **Optionen aufgeräumt:** Updates stehen jetzt unter „Über“, „Anzeigen, wie lange eine Farbe reicht“ unter Einkauf › Mindestbestand, die Hilfe unter „Über“.
- **Optionen im neuen Aufbau:** Warnungen, Push-Nachrichten, Drucker, Home Assistant sowie Bestellungen und Credits sind in Karten gegliedert. Schalter, Sensoren und Grenzwerte gelten sofort, ohne „Speichern“.
- **Aufgebrauchte Rollen nach Monaten:** frühere Jahre zusammengefasst, mit Suche. Bisher wurden nur die neuesten 200 gezeigt.
- **Optionen › Sicherung, übersichtlicher:** drei Gruppen: automatisch, herunterladen, wiederherstellen. Die Sicherung im Netzwerk ist ein Schalter, ihre Felder erscheinen erst, wenn du sie einrichtest oder änderst.
- **Fehler melden läuft über GitHub:** aus „Per E-Mail melden“ wurde ein allgemeiner Knopf „Kontakt“ unter Optionen › Über.
- **Optionen:** Ein aufgeklappter Abschnitt bleibt in der gemeinsamen Karte und öffnet sich nach unten, statt sich als eigene Karte abzulösen.
- **Keine Beta-Markierung an einzelnen Funktionen mehr:** Kabellose Leser, Menü am Rand, Rollen ohne Bambu-Chip im AMS und das Kamerabild gehören jetzt fest dazu.

### Behoben
- **Gleichzeitiges Speichern:** Änderten zwei Geräte im selben Moment Bestellungen, Credits oder die Einkaufsliste, konnte eine der Änderungen verloren gehen.
- **Einstellungen nach einem Stromausfall:** Fiel beim Speichern der Strom aus, konnte die Datei mit Lagern und Bestellungen leer sein. Sie wird jetzt in einem Schritt geschrieben, eine beschädigte ersetzt PixxelSpool durch die letzte Kopie.
- **Beschädigte Sicherungen:** Eine Sicherung, die PixxelSpool nicht lesen kann, wird abgelehnt, bevor sie etwas ersetzt. Bisher konnte die App danach nicht mehr starten.
- **Alte Bestellungen verschwinden nicht mehr von selbst:** PixxelSpool löschte Bestellungen, von deren Farben nie eine Rolle ankam. Das entscheidest jetzt du.
- **Leere Rollen** lassen sich nicht mehr tauschen oder einsortieren und belegen so keinen Platz mehr.
- **Versionshinweise** brechen nicht mehr mitten im Satz ab; lange lassen sich Punkt für Punkt aufklappen.
- **Umbenannte Sensoren:** Gibt es einen Sensor in Home Assistant nicht mehr unter seinem alten Namen, sagt Optionen › Home Assistant das jetzt. Bisher stand dort nur „keiner“.
- **Credits kamen zu früh dazu:** Bis beta.4 zählten verdiente Credits schon beim Bestellen als verfügbar. PixxelSpool weist auf solche Bestellungen hin, ein Abgleich stellt es richtig.
- **Hinweis zur Netzwerk-Sicherung in der Glocke:** Ein Tipp darauf öffnet jetzt auch den Abschnitt Sicherung.
- **Bestellte Rolle gleich ins AMS gelegt:** PixxelSpool fragt jetzt, ob sie aus der offenen Bestellung ist. Wenn ja, übernimmt es Preis und Nachfüllpack und hakt sie dort ab. „Lieferung scannen“ zeigt schon angekommene Rollen abgehakt mit ihrem Platz, statt sie wegzulassen. Liegt noch eine ungescannte Rolle derselben Farbe im Lager, wird eine gelieferte nicht mehr damit verwechselt, auch nicht beim Scannen am Leser.
- **Gleiche Farbe in mehreren Bestellungen:** PixxelSpool merkt sich an jeder Rolle, aus welcher Bestellung sie kam. Kommt die neuere zuerst an, wird sie dort abgehakt und bekommt deren Preis. Ist die Farbe mehrfach unterwegs, fragt es nach der Bestellung.
- **Masseninventur und „Rolle von Hand hinzufügen“ bei offener Bestellung:** PixxelSpool fragt, ob die Rollen aus der Bestellung sind. Alte Rollen haken sie nicht mehr ab, gelieferte bekommen Preis und Nachfüllpack.
- **Leere Rolle im AMS:** Eine als leer markierte Rolle bleibt leer, auch wenn sie noch im AMS steckt, und ihre Leerspule zählt nur einmal. Auch beim Nachfüllpack stimmt die Zahl nach „Rückgängig“ wieder.
- **„Rollen im AMS geben ihren Platz frei“:** Ist eine Rolle leer, schlägt PixxelSpool wieder eine aus der Reserve vor. Von Hand zugewiesene Rollen geben ihren Platz jetzt auch frei.
- **Rolle aus dem Trockner ins AMS gelegt:** Sie gilt nicht mehr als „im Trockner“.
- Lager einrichten: Eine Reserve lässt sich auch einem Lager zuordnen, das gerade erst angelegt wurde. „Übernehmen“ ist nur aktiv, wenn es etwas zu übernehmen gibt, und die Meldung danach verschwindet wieder.
- Trocknen und selten genutzte Farben: Die Erklärungen sagen jetzt, was für ungeöffnete Rollen gilt.
- Die ⓘ-Erklärungen haben einen Titel und ein X. Sie schließen auch beim Tippen daneben und beim Scrollen. Glocke, Status und „⋯“-Menüs schließen auf dem iPhone jetzt ebenfalls beim Tippen auf eine leere Fläche.
- Die Glas-Schalter gleiten sauber zur neuen Wahl. Vorher sprang der Knopf nach dem Speichern, und unter dem Glas war die Schrift doppelt zu sehen.
- Funkleser koppeln: Der aus PixxelSpool kopierte Kopplungscode hat kein Leerzeichen mehr und lässt sich direkt auf der Seite des Lesers einfügen (danke @flotomation).
- **Eine Reserve-Rolle, zum ersten Mal gescannt, zählte als geliefert** für eine offene Bestellung derselben Farbe. PixxelSpool fragt jetzt, ob sie mit der Bestellung kam (#180, danke @mohoel).
- Reserven können bis zu 99 Reservebereiche haben statt 9 (danke an @mohoel).
- Statistik: Lagerwert, Ausgaben und Kosten des verbrauchten Filaments haben je ein ⓘ, das erklärt, was gezählt wird, z. B. warum der Lagerwert vom Bezahlten abweicht (danke an @mohoel).
- Sensoren aus Home Assistant in °F (oder K) werden in °C umgerechnet statt als °C angezeigt.
- Ausführliches Protokoll: Die Home-Assistant-Verbindung schreibt nur noch eine Zeile, wenn sich ihre Sensoren ändern, nicht alle 30 Sekunden.
- „Trocknen empfohlen“: Ein Tipp auf die Mitteilung (Glocke oder Push) öffnet die Rolle, bei mehreren Rollen die Liste „Trocknen empfohlen“. Push-Mitteilungen zu einem Platz öffnen diesen Platz wieder.
- Neue Installationen zeigen nach dem Einrichtungsassistenten nicht mehr die Hinweise für Umsteiger von älteren Versionen („Reserven jetzt einzeln“, „Codes und Währung“).
- Druck-Karte: Beim Nachtragen der Mengen treten der große Knopf „Mengen nachtragen“ und das Menü „…“ zur Seite, damit Abbrechen und Speichern im Editor gut zu finden sind.
- Drucken: Läuft ein Druck, dessen Mengen nicht gelesen werden konnten, steht auf der Karte nicht mehr „Kein Druckauftrag“, sondern der laufende Druck, bei mehreren Druckern alle, auch neben dem Filament-Check eines anderen Druckers.
- Druckmengen werden viel öfter gelesen:
  - A1: Er meldet nur beim Druckstart, welches Filament aus welchem Fach kommt. Startete PixxelSpool später, blieben die Mengen leer. Jetzt erkennt PixxelSpool das Fach an Material und Farbe und daran, welches Fach gerade druckt.
  - Ließ sich die Druckdatei während des Drucks nicht lesen, versucht PixxelSpool es nach dem Druck noch einmal und trägt die Mengen nach. Der Hinweis „Druckdatei konnte nicht gelesen werden“ kommt erst, wenn auch das nicht klappt.
  - A1 und andere Drucker ohne den Filament Track Switch des H2: Die Druckdatei wurde im falschen Ordner gesucht und ihre Fächerzuordnung nicht beachtet, die Mengen fehlten deshalb immer.
  - Drucke über die Bambu Cloud: PixxelSpool fragte nach der Druckdatei, bevor der Drucker sie heruntergeladen hatte, und gab dann auf. Jetzt fragt es einige Minuten lang erneut.
  - Am Drucker selbst gestartete Drucke: Sie hatten alle dieselbe Auftragsnummer, ein zweiter am selben Tag wurde nicht erfasst. Ist die Datei trotzdem nicht lesbar, übernimmt PixxelSpool die Mengen eines früheren Drucks derselben Datei auf demselben Drucker und sagt das in der Druck-Karte.
  - Gelesen wird die Datei immer von der SD-Karte oder dem USB-Stick des Druckers, nichts geht über die Cloud.
  - Gleicher Dateiname, anderer Druck: PixxelSpool vergleicht jetzt die Druckdauer. Eine alte Datei gleichen Namens auf dem Drucker wird nicht mehr für den neuen Druck gehalten, und Mengen eines früheren Drucks werden nur übernommen, wenn die Dauer passt. Nach dem Druck liest PixxelSpool die Datei dann noch einmal.
- Mengen eines Drucks korrigieren: Das Speichern schlug fehl, wenn eine von Hand dem AMS zugeordnete Rolle dabei war.
- Suche nach dem USB-Leser: Zigbee-, Thread- und Z-Wave-Sticks (z. B. Sonoff-Zigbee-/Thread-Sticks, Home Assistant SkyConnect/ZBT-1, ConBee, SMLIGHT) werden nicht mehr nach einer PN532-Platine abgefragt. Sie nutzen dieselben USB-Seriell-Chips, und die Abfrage konnte den Stick zurücksetzen und Zigbee oder Thread in Home Assistant oder Zigbee2MQTT auf demselben Rechner lahmlegen. Ein von Hand eingestellter Port wird weiter genutzt.
- Protokoll unter Docker und in der Home-Assistant-App: Der Healthcheck des Containers (ein Abruf pro Minute) schreibt keine Zeile mehr ins Zugriffsprotokoll.

## [1.1.0-beta.4] – 2026-12-05

Import aus Spoolman (experimentell) und Feinschliff.

**Hinweis: Pause bei neuen Funktionen.** Bis PixxelSpool in Home Assistant läuft, kommen keine neuen Funktionen dazu, nur Fehlerbehebungen. Als Nächstes entsteht eine Home-Assistant-App: PixxelSpool läuft dann direkt auf dem HA-Server und öffnet sich in der Seitenleiste. Danach folgt eine Integration über HACS mit Entitäten für Bestand, fast leere Farben und Lieferungen. Für die HA-App wird der Funkleser der empfohlene Leser. Fehler meldet ihr bitte weiter wie gewohnt, die werden behoben.

### Hinzugefügt
- **Aus Spoolman übernehmen (experimentell):** Optionen › Lager › Aus Spoolman übernehmen. Liest deine Rollen aus einem laufenden Spoolman (Adresse) oder aus dessen JSON-/CSV-Export – in Spoolman wird nichts geändert. Eine Vorschau zeigt für jede Bambu-Lab-Rolle die passende Katalogfarbe und für andere Marken eine eigene Farbe; übernommen wird nur, was du bestätigst, vorher wird gesichert. Schon übernommene Rollen erkennt ein zweiter Import. Bisher nur mit Beispieldaten getestet – Rückmeldungen willkommen.

### Behoben
- Optionen-Liste und linke Spalte: Beim Scrollen bleiben sie unter der Titelleiste, statt darunter zu rutschen (auf Bildschirmen, auf denen die Titelleiste zweizeilig ist).
- Einrichtungsassistent: Zweimal schnell auf Weiter tippen stapelt keine Rückfragen mehr.
- Statistik: „Bestand nach Material“ zeigt einen kurzen Hinweis statt einer leeren Karte, solange nichts im Lager ist.
- Währung: Das Symbol wird beim Speichern strenger bereinigt; „EUR“ wird zu €.

## [1.1.0-beta.3] – 2026-12-05

Eigene Währung, Lieferungen direkt in die Reserve, eine Option für weniger Bewegung, PixxelSpool auf dem Home-Bildschirm des iPhones, flüssigeres Scrollen und viel Feinschliff.

### Hinzugefügt
- **PixxelSpool auf dem iPhone:** Nach der Einrichtung zeigen ein QR-Code und drei Schritte, wie du PixxelSpool auf den Home-Bildschirm des iPhones legst (mit einem Hinweis für Android). Ohne Fernzugriff steht dabei, dass die Adresse nur in deinem Heimnetz funktioniert. Wieder zu finden unter Optionen › Hilfe.
- **Lieferung in die Reserve scannen:** Eine neu gescannte Rolle kann direkt in die Reserve (**In Reserve** neben **Hier einlagern**, auch in der Lieferleiste). Mit **Alle in die Reserve** in der Lieferleiste landet jede Rolle dieser Lieferung dort. Idee: @mohoel.
- **Bewegungen reduzieren** (Optionen › Darstellung, pro Gerät): keine Animationen, Übergänge, kein bewegtes Glas und kein hüpfendes Logo. Immer an, wenn dein System reduzierte Bewegung verlangt.
- **Währung:** €, $, £, CHF oder ein eigenes Symbol, auf der letzten Seite des Einrichtungsassistenten und unter Optionen › Sprache und Format. Die Preise des Bambu-Lab-Shops sind Euro: Bei einer anderen Währung werden sie weder angezeigt noch verwendet, es zählen nur deine eigenen Preise.

### Geändert
- Handy: Die Suche hat keine eigene Zeile mehr. Sie sitzt als runde Lupe neben der Glocke und klappt beim Antippen über die Kopfzeile auf (das × schließt sie wieder); die Kopfzeile ist dadurch eine Zeile kürzer.
- Einkaufsliste: Nicht lieferbare Farben stehen am Ende der Liste, und ändert sich der Status, gleitet die Zeile sanft an ihren neuen Platz. Steht nichts mehr darauf (zum Beispiel nach dem Erfassen einer Bestellung), schließt sich ihr Fenster von selbst.
- Laufende Bestellungen sind übersichtlicher: ein Status-Etikett (bestellt, versendet, angekommen) neben dem Titel, die Rollen nach Linie gruppiert als kleine Kacheln mit dem Preis einmal pro Linie, das Paket mit Versender und Sendungsnummer in einer Zeile und nur ein Scan-Knopf, wenn ein Paket alles enthält. Shop, Nachfüller, Status und Anzahl kommen weiterhin mit „Bearbeiten“.
- Nach der Einrichtung: Erst kommt die Tour über die Oberfläche, danach die Fragen zu Rollen, die das AMS gefunden hat.
- Einrichtungsassistent: Der Hell/Dunkel-Schalter steht nur noch auf der Begrüßungsseite.
- Die klassische Detailansicht ist entfernt: Rollen, Farben und Drucke öffnen sich immer im neuen Design (der Schalter in Optionen › Darstellung entfällt).
- Die animierte Erklärung im Einrichtungsassistenten hat den neuen Look: eine Glasbühne mit dem Farbschimmer des Design-Films, plastische Rollen und Kacheln, Glas-Bedienknöpfe. Die Texte passen zur App: Rollen aus dem AMS müssen nicht gescannt werden, der Katalog heißt Farben, Farbe aus Bild hat ein eigenes Kapitel unter Drucken, und Reserven können ein Fach im Schrank sein. Rollen werden so einsortiert, wie PixxelSpool es wirklich tut: nach Linie und in Farbreihenfolge statt kreuz und quer.
- „Lager einrichten“ im neuen Look: eine kleine Skizze jedes Lagers (eine Kachel pro Platz, belegte in der Farbe ihrer Rolle), +/−-Knöpfe, Umschalter statt Auswahllisten bei nur zwei Möglichkeiten, die Schalter als Liste mit kurzer Erklärung und die Platz-Codes als Chips.
- Mac: Das Disk-Image öffnet ein kleines, aufgeräumtes Fenster mit Hintergrundbild; zum Installieren PixxelSpool auf „Programme“ ziehen.
- NFC-Leser: Die Statuszeile nennt nur noch den Leser, ohne den Anschluss, an dem er steckt.
- Die Lager-Hilfe (das „?“ bei „Lager einrichten“) hat den neuen Look: Glaskarten mit den Beispielen, und die Rollen stehen seitlich nebeneinander, wie auf einer Stange oder im Fach.
- Der Verlauf ist kompakter: eine Karte pro Tag, eine Zeile pro Eintrag und auf breiten Bildschirmen mehrere Spalten.
- Lager und Farben: Die Kacheln bewegen sich beim Scrollen leicht mit und wachsen beim Hereinkommen sanft ein.
- Platz-Codes auf Englisch und Spanisch: Neue Installationen nutzen **RE** für Reserven (RE-S1) und **B**/**F** (Englisch) bzw. **T**/**D** (Spanisch) für hintere und vordere Reihe statt der deutschen Ü, H und V. Bestehende Installationen behalten ihre Codes; auf Englisch oder Spanisch wird der Wechsel einmal angeboten (zusammen mit der Währung), und unter Optionen › Lager einrichten lässt sich jeder Buchstabe jederzeit einzeln wählen (z. B. R statt Ü für die Reserve). Rollen und Verlauf ziehen mit, gedruckte Etiketten müssen dann neu gedruckt werden.

### Behoben
- Flüssigeres Scrollen, vor allem auf 120-Hz-Displays (ProMotion): Der Farbschimmer hinter der Seite muss nicht mehr bei jedem Scroll-Schritt neu gemalt werden, mitscrollende Karten zeichnen ihren Hintergrund nicht mehr in jedem Bild weich, und die Schalter werden nicht mehr in jedem Bild neu vermessen.
- Druckerliste (Einrichtungsassistent und Optionen › Drucker): Ein eigenes Druckerbild bleibt in seinem Rahmen, statt unten herauszuragen, und der Drucker-Schritt zeigt ein Drucker-Symbol.
- Schalter, die direkt nach dem Antippen neu gezeichnet werden (Lieferleiste, Lager-Editor, Fernzugriff und andere), gleiten jetzt statt zu springen. Die Leiste zum Lieferung-Einscannen gleitet beim Öffnen herein und beim Schließen hinaus.
- Einrichtungsassistent, Schritt Lager: Reserven lassen sich jetzt dort anlegen, und es entsteht keine Reserve mehr, die du nicht angelegt hast.
- Lager-Vorschau: Große Lager lassen sich wieder mit Mausrad oder Trackpad scrollen, auch über den Plätzen.

## [1.1.0-beta.1] – 2026-12-05

Ein neuer Look: Liquid Glass in der ganzen App, eine neue Detailansicht für Rollen, Farben und Drucke.

### Neu
- Neues Design in Liquid Glass: Karten, Menüs und Fenster aus Glas, auf dem Handy eine Tab-Leiste aus Glas, die beim Scrollen kleiner wird.
- Neue Detailansicht für Rollen, Farben und Drucke: oben das Wichtigste, Kacheln für Bestand, Rest, Verbrauch und Kosten, der Rest als Liste. Die klassische Ansicht gibt es weiter unter Optionen › App › Detailansicht.
- Rollen-Karte: Tippen auf ein Datum wechselt alle Daten zwischen Datum und „vor … Tagen“.
- Druck-Karte: das Bild des Druckers oben; Mengen, Projekt, Umbenennen und Entfernen an einer Stelle. „Letzte Drucke“ in der Statistik öffnet sie.
- Farben: Einkaufsliste und laufende Bestellungen als zwei Knöpfe, jeder öffnet ein Fenster.
- Drucken: „Projekt planen“, „3MF prüfen“ und „Farbe aus Bild“ als Knöpfe, jeder öffnet ein Fenster; ohne Druckauftrag eine kleine Status-Kachel.
- Ein kurzer Film über das neue Design: einmal nach diesem Update angeboten, jederzeit unter Optionen › App.
- Neuer Ladebildschirm.
- Optionen › App: „Anzeigen, wie lange eine Farbe reicht“ lässt sich abschalten.

### Geändert
- Aufklappen und Zuklappen ist weich: der Inhalt blendet ein und aus; die •••-Menüs sowie Status- und Glocken-Menü springen aus ihrem Knopf.
- Drucker-Karte: aufgeklappt im neuen Design mit immer sichtbarer Kamera, zugeklappt als Kacheln.
- Lager: „Heute“ als Glas-Chips mit Icons (auf dem Handy als eine Liste); größere Überschriften für Lager, Reserve und Verlauf; Reserve-Regale und Verlauf (pro Tag) als gruppierte Listen.
- Fragen als Glas-Dialog.
- Die Rollen-Karte gleitet herein und wieder hinaus (auf dem Handy von unten hoch und wieder runter).
- Statistik: der Zeitraum als Segment-Schalter in einer Zeile.
- Optionen: Schalter statt An/Aus-Paaren, Hinweise unter den Namen; Optionen › App in drei Karten; eine lange Beschriftung schiebt ihren Wert nicht mehr in die nächste Zeile; „Rolle manuell hinzufügen“ in Zeilen.
- Farb-Karte: „+N auf die Einkaufsliste“ zieht schon bestellte Rollen ab.

### Behoben
- Kamera: ungleichmäßige Bildzeiten vom Drucker halten das Bild nicht mehr alle paar Sekunden an.
- Dialoge und Popups: Die Seite dahinter scrollt nicht mehr mit (Mausrad, Farb-Zoom, Einrichtungs-Assistent, Handy-Menü).
- Fenster schließen nach einem Neuzeichnen wieder mit Escape; ein Schalter zeigt nach einem fehlgeschlagenen Speichern wieder den gespeicherten Wert.
- Handy: Die Beschriftungen bei „Rolle manuell hinzufügen“ stehen wieder neben ihren Feldern; kein seitlicher Scrollbalken.
- Optionen: Der erste Abschnitt springt beim Aufklappen nicht mehr nach unten.
- Status: keine zusätzliche Zeile unter der Lager-Leiste.
- Handy: In der Listen-Ansicht gibt es wieder „Ansicht“, um zurück zum Raster zu wechseln.

## [1.1.0-beta.2] – 2026-12-05

Sicherheits- und Fehlerkorrekturen. Installationen mit automatischen Sicherheitsupdates bekommen sie von selbst.

### Sicherheit
- Mehrere Sicherheitsverbesserungen. Update wird empfohlen.
- Ohne App-Kennwort öffnet sich PixxelSpool nur noch unter lokalen Adressen (seiner IP-Adresse, `pixxelspool.local`, Tailscale und ähnlichen). Wenn du es unter einer eigenen Domain öffnest, setze ein App-Kennwort (Optionen › System); in Docker kannst du den Namen auch in `PIXXELSPOOL_HOSTS` eintragen.
- Tipp: Ein Kennwort setzen (Optionen › System), wenn andere dein Netzwerk nutzen oder du Fernzugriff verwendest.

### Geändert
- Eine neue Adresse für Drucker, Home Assistant oder Netzwerk-Sicherung fragt den Zugangscode, Token oder das Kennwort erneut ab.
- Neue, modernere Töne für eine gelesene Rolle, Fehler und Hinweise; ein Hinweis klingt jetzt deutlich anders als ein Scan.
- Die Statistik-Reiter, der Zeitraum, der Katalog-Filter und die Optionen-Liste sind jetzt Glas-Schalter: Die Auswahl gleitet wie ein Glastropfen hinüber, wie in der Tab-Leiste.

### Behoben
- •••- und Ansicht-Menüs: Ein Skriptfehler stoppte ihre Animation und konnte ein Menü offen lassen; sie springen wieder auf und zu.
- Beim Öffnen der App piept es nicht mehr für Warnungen, die schon da waren (Filament wird knapp, Feuchte zu hoch); der Hinweis erscheint weiterhin.
- Lager: Fächer mit einer Rolle im AMS übernahmen das Aussehen der AMS-Karte (großes Polster, Glas), am Handy brach die Nummer um.
- Handys: Das AMS-Abzeichen im Fach verdeckte den Farbnamen; jetzt ist es ein kleiner Punkt.
- Anfragen mit fehlenden oder falschen Feldern bekommen eine klare Fehlermeldung statt „Internal Server Error“.

## [1.0.0-beta.18] – 2026-12-04

Reserven als eigene Einträge, ein Platz-Hinweis beim Bestellen und ein ruhigerer Status.

### Neu
- Reserven sind eigene Einträge: Eine Reserve gehört zu einem Lager (z. B. ein Extra-Fach im Schrank) oder hat einen eigenen Ort (z. B. eine Kiste im Keller). Beim Update werden die bisherigen Reservebereiche der Lager zu eigenen Reserven; Platz-Codes und Rollen bleiben, vorher wird automatisch gesichert. Ein einmaliger Dialog fragt, wohin jede Reserve gehört.
- Bestellen: Reicht der freie Platz im Lager nicht für die neuen Farben, kommt ein Hinweis. Abschalten mit „Nicht mehr anzeigen“ oder unter Optionen › Einkauf.
- Status: Bestellte Farben, die noch einen Platz brauchen, sind in der Lager-Leiste schraffiert.
- Heute: anstehende Firmware-Updates der Funkleser.

### Geändert
- Optionen › Lager einrichten: Lager-Karte neu aufgeteilt (Abschnitt „Aufbau“, Schalter für Trockenzone und „Unteren Teil rechts daneben zeigen“), jede Reserve hat eine eigene Karte.
- Status-Punkt: Ein bereiter Leser reicht für Grün; ist der Leser im Standby, wird der Punkt orange statt rot.
- AMS: unter dem Track Switch eine dicke Trennlinie wie zwischen den AMS-Einheiten.
- Einmalige Hinweise haben überall dasselbe Häkchen „Nicht mehr anzeigen“.
- Texte vereinheitlicht: USB-Leser und NFC-Funkleser, Zustände „bereit“, „Standby“ und „getrennt“, „Platz“ statt „Lagerplatz“, „Bambu-Tag“, „Mitteilungen“, „Löschen“ nur für endgültig.

### Behoben
- Handy: Wischen im offenen Menü schob die Seite dahinter mit.
- Ein Funkleser ohne Akku, aber mit Schlafzeit (z. B. am Netzteil mit Weck-Knopf) stand als „offline“ statt im Standby.

## [1.0.0-beta.17] – 2026-12-04

Kleines Update für die Funkleser-Seite.

### Geändert
- Optionen › NFC-Leser: „Leser-Seite öffnen“, „Umbenennen“ und „Entfernen“ stehen in einem •••-Menü je Leser; das Schlafen-Feld ist nur so breit wie sein Text.
- „Über WLAN aktualisieren“ zeigt, was passiert: bestellt, wird installiert (mit Startzeit), danach „Firmware auf v… aktualisiert“ oder „Das Update ist nicht angekommen“ mit einem Knopf „Noch mal versuchen“.

### Behoben
- „Über WLAN aktualisieren“ direkt nach einer neuen Version: Die neue Leser-Firmware wird erst ein paar Minuten später veröffentlicht, und ein Leser, der vorher bestellt wurde, hat nur seine alte Firmware noch einmal installiert. PixxelSpool wartet jetzt, bis die neue Firmware veröffentlicht ist, und sagt das auch.

## [1.0.0-beta.16] – 2026-12-04

Fünfzehnte Sammelversion: zwei Reihen pro Lager-Ebene, Reserven ohne Lager, Mengenrabatt, Raumluft, ein Handy-Layout im iOS-Stil und Funkleser-Firmware 0.5.3.

### Neu
- **Vordere und hintere Reihe pro Ebene** (#177): im Lager-Editor „Reihen pro Ebene“ auf 2 stellen. Hintere Plätze bekommen ein H (z. B. S-1-3H). Neue Rollen kommen erst nach vorne, nach hinten erst, wenn vorne voll ist. Über dem Lager schaltest du zwischen Vorne, Hinten und Beide um. Die Rollenkarte sagt, welche Rolle davor steht, und hintere Plätze bekommen eigene Etiketten.
- **Reserven ohne Lager:** Optionen › Lager einrichten › „+ Reserve ohne Lager“, z. B. eine Kiste im Keller, mit eigenem Code und Trockenzone. Ersatzrollen kommen zuerst in die Reserve ihres Lagers, dann in eine davon. Ein Lager kann jetzt auch ganz ohne Reserve sein.
- **Mengenrabatt:** Optionen › Einkauf › Mengenrabatt, mit eigenen Stufen. Alle rabattierten Rollen zählen zusammen, Linien dürfen gemischt sein; die Linien mit Mengenrabatt im Bambu-Lab-Shop sind angehakt. Der Bestell-Dialog schlägt die rabattierten Preise vor, die Einkaufsliste zeigt, wie viele Rollen bis zur nächsten Stufe fehlen.
- **Refill-UVP:** Jede Linie hat die UVP mit Spule und die Refill-UVP (Bambu-Lab-Shop, 12.2026); die Linien-Info zeigt beide.
- **Bestellungen ohne Filament** (Düsen, Druckplatten …) unter Optionen › Einkauf, für das Credit-Guthaben und die Ausgaben.
- **Filament-Prüfung beim Druckstart:** Einmal kommt ein Hinweis, wenn ein Bambu-Filament nicht zur Düse (0,2 mm, gehärteter Stahl), zum Gehäuse oder zum AMS (AMS, AMS HT, AMS lite) passt. AMS-Plätze zeigen ein Warnzeichen, und die 3MF-Prüfung und die Projekte prüfen die Linien auch gegen den Drucker. Abschaltbar unter Optionen › Drucker.
- **Raumluft** (#175): CO₂, Feinstaub, Luftqualität, Temperatur und Luftfeuchte im Druckerraum aus Home Assistant, unabhängig vom Lager. Über dem Grenzwert erinnert ein Hinweis unter „Heute“ ans Lüften. Luftqualität in Grün, Gelb oder Rot.
- **Eigenes Druckerbild** (#169): unter Optionen › Drucker auf das Druckerbild tippen und ein eigenes Foto verwenden.
- **Heute-Leiste:** heute verbrauchtes Filament und heutige Drucke, zu hohe Luftfeuchte und weitere Hinweise (Mengenrabatt, ungenutzte Rollen, Raumluft …). Jeder lässt sich unter Optionen › App ein- oder ausschalten.
- Lager: Auf breiten Bildschirmen kann der Teil unter der Trennlinie rechts neben dem oberen Teil stehen (je Lager).
- Lager einrichten: Ein Vorschau-Knopf zeigt das Raster so, wie es die Übersicht zeigt.
- Funkleser (Firmware 0.5.3): ein Ton beim Einschalten und einer, sobald er mit PixxelSpool verbunden und bereit zum Scannen ist (auch nach dem Aufwachen oder wenn das WLAN wieder da ist).

### Geändert
- **Handy-Layout im iOS-Stil:** eine Tab-Leiste unten (Lager, Drucker, Drucken, Farben, Mehr) statt des Menü-Knopfs; der Status unter „Mehr“ ist immer offen. Vorne/Hinten/Beide und Raster/Liste in einem Menü „Ansicht“, Katalog-Filter als Schalter, Optionen als eine gruppierte Liste mit nur einem Suchfeld, die Rollenkarte mit Hauptaktionen und einem •••-Menü.
- **Lieferung scannen:** Eine gescannte Rolle aus dem Paket wird sofort markiert. Die Leiste zeigt ihre Farbe und den vorgeschlagenen Platz mit „Hier einlagern“ und „Anderen Platz“. Jede Kachel zeigt, wohin die Rolle kam (› L-2-01); ein Tipp zeigt den Platz im Lager.
- Laufende Bestellungen behalten angekommene Rollen abgehakt und mit ihrem Platz, bis die ganze Bestellung da ist.
- Verdiente Bambu-Lab-Credits werden 14 Tage nach Ankunft der Bestellung gutgeschrieben (bis dahin ausstehend), wie bei Bambu Lab. Werden bei einer Bestellung Credits eingesetzt, erklärt ein Hinweis einmal, wie sie den Preis jeder Rolle senken.
- Deutsche Texte: überall die gleichen Begriffe, rund 70 lange Hinweise gekürzt.
- Bambu-Linien, die es nur als 0,5-kg-Rolle gibt, starten mit 500 g.

### Behoben
- **Funkleser-Firmware 0.5.3:** Nach einem Wackelkontakt am NFC-Baustein (PN532) blieb der Leser stumm, zeigte aber weiter „bereit“. Jetzt findet er den Baustein ohne Neustart wieder, und PixxelSpool zeigt „NFC-Baustein nicht gefunden“, solange er fehlt. Update unter Optionen › NFC-Leser › „Über WLAN aktualisieren“.
- iPhone: Nach dem Tippen in ein Feld oder dem Drehen bleibt die Seite nicht mehr vergrößert, Tab-Leiste und Kopfzeile bleiben an ihrem Platz. Dafür ist das Zoomen mit zwei Fingern auf dem iPhone aus.
- Handy: Nichts macht die Seite mehr breiter als den Bildschirm; Fenster, die höher als der Bildschirm sind (z. B. Paket bearbeiten), lassen sich scrollen; Wischen auf einer Rollenkarte oder in einem Fenster bewegt nicht mehr die Seite dahinter.
- Touch-Bildschirme mit zwei Spalten (iPhone Duo aufgeklappt, iPad): Die linke Spalte (Drucker, AMS, Klima) scrollt nicht mehr extra, sondern mit der Seite und bleibt stehen, sobald ihr Ende sichtbar ist; ihr oberer Teil verschwindet nicht mehr hinter der Kopfzeile.

### Entfernt
- Die ungenutzten Schnittstellen `/api/lines` und `/api/lines/all`.

## [1.0.0-beta.15] – 2026-12-03

Vierzehnte Sammelversion: Der Farben-Katalog entspricht jetzt dem aktuellen Bambu-Lab-Shop, dazu Fehlerbehebungen.

### Neu
- **Farben-Katalog mit dem Bambu-Lab-Shop abgeglichen (Stand 12.2026):** Jede Farbe und jede Linie wurde von Hand mit dem deutschen Bambu-Lab-Shop verglichen – mit den aktuellen Farbnamen, welche Farben es nur als Refill oder nur mit Spule gibt, der UVP und den Hinweisen jeder Linie. Dank der vielen Stunden Arbeit, die in dieser Liste stecken, zeigt der Katalog jetzt, was man wirklich kaufen kann.
  - Farben, die es nur als Refill oder nur mit Spule gibt, haben ein kleines Spulen-Symbol; der Farb-Steckbrief sagt es mit Datum des Abgleichs.
  - Neuer **i**-Knopf je Linie: UVP, Eigenschaften und Hinweise (Durchmesser, AMS, Düse, Gehäuse, Trocknen) bei jeder Linie in gleicher Reihenfolge und gleichem Wortlaut; wichtige Hinweise in Rot.
  - Farben und Linien, die es im Shop nicht mehr gibt, sind als nicht mehr erhältlich markiert.
- Einkaufsliste: Farben, die es nur als Refill gibt, werden immer als Refill gekauft; Farben, die es nur mit Spule gibt, haben keinen Refill-Knopf.

### Geändert
- Farben-Katalog nach Material sortiert: PLA, PETG, ABS/ASA, TPU, technische Filamente, Supports.
- Lager: Der Knopf „Sortieren“ steht jetzt am Ende der Heute-Leiste; im Sortieren-Modus lassen sich auch Reserve-Rollen ziehen.
- Etiketten-Seite: kürzere Texte, „nur Schwarz“ vor „Farbstreifen“.

### Behoben
- Statistik › Kosten: Das Preisdiagramm war auf breiten Bildschirmen viel zu groß.
- Farbe aus Bild: Bei Hochkant-Bildern landete der Punkt neben der Tippstelle.
- Drucker: Der Trenner über „Externe Spulen“ war an den Seiten gekrümmt.

## [1.0.0-beta.14] – 2026-12-02

Dreizehnte Sammelversion: eine Etiketten-Seite für Plätze, Rollen und Farben mit schneller Vorschau, aufgeräumtes Layout und Fehlerbehebungen.

### Neu
- **Lagerplatz-Etiketten mit allen Optionen:** Etikettendrucker oder A4-Bogen, quer oder hochkant, nur Schwarz und PDF, wie bei Rollen- und Farb-Etiketten; einzelne Plätze lassen sich in einer Liste auswählen.
- Optionen › Drucker › „Fertige Drucke“: wie lange ein fertiger Druck in der Druckerkarte stehen bleibt.
- Druckerkarte (H2C): welches Hotend auf welcher Düse sitzt und aus welchem Rack-Platz es kam.
- Lager › Heute: Anzahl der heutigen Drucke.

### Geändert
- **Etiketten-Seite:** Vorschau eines Etiketts, „Etiketten erzeugen“ erzeugt alle; deutlich kleinere QR-Codes, damit die Seite auch auf einem Raspberry Pi schnell bleibt.
- **Layout:** Alle Ansichten haben dieselbe Breite; der Farben-Katalog ist aufgeräumt.
- Reste in Gramm statt Prozent (Steckbrief, Projekt planen); die Statistik zeigt den Verbrauch der letzten 30 Tage.

### Behoben
- Druckerkarte (H2C): Standard-Hotends wurden als „High Flow“ angezeigt.
- Statistik › Kosten: Versand einer Bestellung zählte weiter, nachdem ihre Rollen daraus entfernt wurden.
- Mehrere kleine Anzeigefehler (Verschieben, Reserve, externe Spulen, Klima-Diagramm, Steckbrief, Datumsformat).

## [1.0.0-beta.13] – 2026-12-01

Zwölfte Sammelversion: Etiketten als PDF für Drucker-Apps und hochkant, Filament Track Switch und AMS-Netzteile im AMS-Fenster.

### Neu
- **Etiketten als PDF** für Etikettendrucker, die nur über ihre eigene App drucken (z. B. Niimbot): „Als PDF öffnen“ oder „PDF herunterladen“ auf der Etiketten-Seite für Rollen und Farben. Eine Seite pro Etikett in genau Etikettengröße; auf dem iPhone in Safari über „Teilen“ an die App des Druckers schicken. Vorschlag von mohoel, der PDF-Teil folgt seinem Pull Request.
- **Etiketten hochkant:** Rollen- und Farb-Etiketten lassen sich hochkant drucken, oben der QR-Code, darunter der Text.
- **Filament Track Switch** (H2-Serie): Das AMS-Fenster zeigt, welcher Slot in welchem Eingang des Switches steckt und welche Düse er versorgt.
- AMS-Fenster: Ein ⚡ zeigt ein AMS mit eigenem Netzteil.
- „Verschieben“ aus der Reserve auf einen Lagerplatz, obwohl die Farbe dort schon einen Platz hat: derselbe Dialog wie im Sortier-Modus („Hierher legen“, „Tauschen“, „Abbrechen“) statt einer Fehlermeldung.

### Behoben
- H2-Serie: Das AMS-Fenster hat den falschen Slot als aktiv markiert, und der Verbrauch beim Druck konnte auf den falschen Slot gebucht werden, wenn der Drucker Slots mit AMS-Nummer meldet (mit Filament Track Switch). Die AMS stehen außerdem wieder in der richtigen Reihenfolge (AMS 1 vor AMS 2).
- Rollen-Etiketten: Eine zu lange Zeile wird nicht mehr gestaucht und abgeschnitten; der Text wird kleiner, bis alles passt.

## [1.0.0-beta.12] – 2026-12-01

Elfte Sammelversion: Funkleser-Firmware 0.5.1 mit Updates über WLAN, ein klarerer Status, Etiketten je Farbe und bessere Rollen-Etiketten.

### Neu
- **Funkleser: Update über WLAN.** Optionen › NFC-Leser › „Über WLAN aktualisieren“: Der Leser holt sich die neue Firmware selbst und startet neu. Braucht Firmware 0.5.1, die einmal noch über das USB-Kabel aufgespielt werden muss („Leser-Firmware installieren“).
- **Etiketten je Farbe.** Etiketten › „Farben“: ein Etikett pro Farbe statt pro Rolle, für Muster oder eine Kiste. Jede Farbe aus dem Katalog lässt sich wählen, auch ohne Rolle.
- Etiketten: wählbar, wohin der QR-Code führt: zur Rolle, zur Farbe in PixxelSpool (Bestand, Rollen, Einkaufsliste) oder zur Shop-Seite.
- Rolle aus der Reserve ins Lager ziehen, obwohl die Farbe dort schon einen Platz hat: Ein Dialog bietet „Hierher legen“ (die andere Rolle kommt in die Reserve), „Tauschen“ oder „Abbrechen“, statt nach „Übernehmen“ einen Fehler zu zeigen.

### Geändert
- Status-Menü: Leser am Kabel und Funkleser haben je eine eigene Zeile. Ein schlafender Funkleser zeigt „schläft“ mit orangem Punkt statt „Leser getrennt“ in Rot; wer nur Funkleser hat, sieht keine rote Zeile „Kein Leser“.
- Funkleser-Firmware 0.5.1: Der Leser meldet sich direkt vor dem Einschlafen ab (PixxelSpool zeigt sofort „schläft“) und meldet sofort, wenn das Ladekabel angesteckt oder abgezogen wird (der ⚡ verschwindet in Sekunden).
- Rollen-Etiketten: Der Farbname ist die größte Zeile, die anderen Zeilen richten sich nach ihm; der Farbpunkt ist etwas kleiner. Der AMS-Platz wird nicht mehr gedruckt, nur der Lagerplatz.
- Installer-Seite: kürzerer Text zum USB-Netzteil.

## [1.0.0-beta.11] – 2026-12-01

Zehnte Sammelversion: Korrekturen und Feinschliff nach den beta.10-Tests.

### Neu
- Rollen-Etiketten: Farbstreifen wie bei den Lagerplatz-Etiketten (abschaltbar).

### Geändert
- Rollen-Etiketten: „Restmenge“ und „Trocknung“ entfernt (ein Etikett klebt lange, die Werte ändern sich). Der Farbname ist auf allen Etiketten gleich groß; ein langer Name darf zwei Zeilen nehmen. „Nur Schwarz“ behält das Logo im QR-Code, in Schwarz. Ein Schalter, der bei „Nur Schwarz“ nicht gilt (Farbpunkt), steht auf aus.
- Die externen Halter in der Druckerkarte lassen sich zuklappen. Offen sind sie von selbst nur, wenn eine Rolle zugeordnet ist.
- Optionen › Drucker: „Drucker-Meldungen“ und „Kamera“ haben je einen eigenen Abschnitt; klarerer Text zu Hinweisen ohne Beschreibung.
- Laufende Bestellungen: jede Bestellung ein eigener Kasten, mehr Abstand unter den Knöpfen, kein Shop-Knopf mehr. Rollen in einem Paket haben den Status „Versendet“.
- Funkleser ohne Akku: „am Netzteil“ statt „am USB-Kabel“ (App und Installer-Seite; der Installer nennt ein USB-Netzteil).

### Behoben
- Ein abgezogener oder eingeschlafener Funkleser stand weiter als „online“ (und „lädt“), bis sich etwas anderes änderte. Jetzt steht nach etwa 75 Sekunden „schläft“ (mit Akku) bzw. „offline“ (ohne Akku).
- Etiketten-Vorschau in einem schmalen Fenster: Texte wurden stärker gekürzt als nötig.

## [1.0.0-beta.10] – 2026-12-01

Neunte Sammelversion: Etiketten für Rollen, verständlichere Drucker-Meldungen und ein Konfigurator für den Funkleser.

### Neu
- **Rollen-Etiketten:** Etiketten zum Aufkleben auf die Rollen, für Etikettendrucker oder A4-Bogen. Eine Rolle direkt aus ihrer Ansicht drucken (**Etikett drucken**) oder mehrere unter Optionen › Lager einrichten › Etiketten drucken › Rollen auswählen (mit „Alle auswählen“). Inhalt frei wählbar: Material, Marke, Farbname und Farbpunkt, Artikelnummer, Hexcode, Lager und Platz, Restmenge, Eingangsdatum, Preis, Trocknung, QR-Code. Der QR-Code öffnet die Rolle in PixxelSpool. Größen 62×40, 62×29, 50×30, 40×30 mm oder eigene; „Nur Schwarz“ für Thermodrucker. Idee: @mohoel (#3).
- **Funkleser:** Der Akkustand steht oben in der Leser-Anzeige und unter Optionen › NFC-Leser. Schläft der Leser, steht dort grau der zuletzt bekannte Wert.
- **Funkleser:** „Leser-Seite öffnen“ unter Optionen › NFC-Leser führt zur Seite des Lesers.
- **Funkleser:** Die Schlafzeit lässt sich auch auf der Seite des Lesers einstellen („Sleep after“); es gilt die neuere Änderung. Braucht Leser-Firmware 0.5.0.
- **Funkleser:** Ein XIAO ohne Akku (am USB-Kabel) geht jetzt: auf der Seite des Lesers „Battery fitted“ ausschalten.
- **Installer-Seite:** Ein paar Fragen (Bluetooth-Proxy, Akku, Ein/Aus-Schalter, Board, Summer) zeigen nur die Teile, Verkabelung und Firmware, die du brauchst. Texte auf Deutsch und Englisch neu geschrieben; dort steht jetzt auch, wo Name, Schlafzeit und Entfernen eingestellt werden.
- Paket erfassen: „Alle auswählen“ / „Alle abwählen“ für die Rollen eines Pakets.
- Option, Drucker-Codes ohne Beschreibung anzuzeigen (standardmäßig aus).

### Geändert
- Laufende Bestellungen sind bei mehreren Bestellungen übersichtlicher: neueste oben, nur die neueste aufgeklappt, schlanke Zeilen (Anzahl, Farbe, Preis). Shop, Refill, Status und Anzahl erscheinen nach **Bearbeiten**. Die Überschrift zeigt, wie viel versendet ist und wie viele Pakete.
- Drucker-Meldungen: Codes, zu denen Bambu Lab keine Beschreibung hat und die nur Hinweise sind (oft zum Netzwerk), erscheinen nicht mehr als Meldung, wie am Drucker selbst. Der Hinweis „Meldung“ hat die Farbe der schwersten Meldung. Codes ohne Beschreibung nennen den Bereich des Druckers.
- Externe Spulen: „keine Rolle zugeordnet“ statt „nicht belegt“, dazu das am Drucker eingestellte Material. „Rolle zuordnen“ geht bei jedem externen Halter, auch ohne eingestelltes Material. Der Halter wird nur während eines Drucks hervorgehoben.
- Etiketten in der Homescreen-App am iPhone: nur noch „Link kopieren“ (in Safari öffnen und dort drucken); „In Safari öffnen“ ging dort nicht.
- Leser-Firmware 0.5.0: mit „Leser-Firmware installieren“ neu aufspielen.

### Behoben
- Die Installer-Seite schickte Safari- und Firefox-Nutzer auf Englisch zu Firefox, das den Leser auch nicht installieren kann. Jetzt steht dort deutlich (rot): Chrome oder Edge an einem Computer nehmen.

## [1.0.0-beta.9] – 2026-11-30

Achtes Sammelrelease: der Funkleser, aufgeräumt und leichter einzurichten.

### Neu
- **Funkleser:** Je Leser einstellbar, wann er schlafen geht (nach 5, 10, 30 oder 60 Minuten oder nie). Boards ohne Akku (ESP32 DevKitC) schlafen nie und zeigen keine Akkuwerte.
- **Funkleser:** „Heute“ warnt, wenn der Akku eines Lesers schwach ist (20 % oder weniger).
- **Funkleser:** PixxelSpool sagt, wenn es eine neuere Leser-Firmware gibt.
- **Funkleser mit Bluetooth-Proxy (β):** eine Firmware-Variante für den ESP32 DevKitC, die zusätzlich Bluetooth-Geräte an Home Assistant weiterleitet (ESPHome-Bluetooth-Proxy). Eigener Knopf auf der Installer-Seite.
- Installer-Seite im PixxelSpool-Look, auf Deutsch und Englisch, mit Teilelisten und Schaltbildern für beide Boards. „Teile und Verkabelung“ unter Optionen › NFC-Leser öffnet sie.
- Die Seite des Lesers zeigt, ob er mit PixxelSpool gekoppelt ist.

### Geändert
- Optionen › NFC-Leser ist neu sortiert: oben der Leser am Kabel mit immer sichtbarem Lesertyp, unten die kabellosen Leser als eigener Teil. Beim Koppeln stehen Code, Schritte und Adressen übersichtlich da.
- Die Leser-Anzeige oben zeigt einen Funkleser auch dann, wenn ein Leser am Kabel bereit ist.
- Leser-Firmware 0.4.0: mit „Leser-Firmware installieren“ neu aufspielen, damit Schlafeinstellung und Status auf der Leser-Seite gehen.

### Behoben
- Ein PN532 per I2C stand unter Optionen › NFC-Leser auf „ungetestet“.
- Optionen › NFC-Leser zeigte den Lesernamen doppelt und die Adressen ohne Trenner.

## [1.0.0-beta.8] – 2026-11-30

Siebtes Sammelrelease. Neu: der kabellose NFC-Leser als experimentelle Funktion (β).

### Neu
- **Kabelloser NFC-Leser (β, experimentell):** ein selbst gebauter Leser aus einem ESP32 und einem PN532-Modul, der Rollen liest und per WLAN schickt, neben einem Leser am Kabel. Getestet mit einem Seeed XIAO ESP32-C3 mit Akku und einem ESP32 DevKitC am USB-Kabel. Optionen › NFC-Leser › Kabellose Leser: mit 6-stelligem Code koppeln, Online-Status, Akku und Laden sehen, umbenennen, entfernen.
- Firmware für den Leser (ESPHome) in `firmware/esphome-reader`. „Leser-Firmware installieren“ öffnet einen Web-Installer (Chrome oder Edge), der den Leser bespielt und sein WLAN über das USB-Kabel einrichtet.

### Geändert
- Optionen › NFC-Leser: Der Waveshare PN532 HAT steht nicht mehr in der Liste (er hat unseren Test nicht bestanden), das PN532-Modul V3 ist als getestet markiert.

### Behoben
- Etiketten in der iPhone-Homescreen-App: „Drucken“ tat nichts, weil iOS dort kein Drucken erlaubt. Die Seite sagt das jetzt und bietet „In Safari öffnen“ (mit deinen Etiketten-Einstellungen) und „Link kopieren“.

## [1.0.0-beta.7] – 2026-11-28

Sechstes Sammelrelease. Neu sind vor allem Bestellungen: von der Einkaufsliste über die laufende Bestellung bis zum Einscannen der Lieferung. Dazu sind Statistik und Optionen übersichtlicher.

### Neu
- **Bestellungen:** Bestellung mit Preisen, Versand und Bambu-Lab-Credits erfassen. Laufende Bestellungen haben eine eigene Karte, mit Paketen und Sendungsnummer. „Lieferung einscannen“ hakt die neuen Rollen ab und übernimmt Preis und Refill. „Nochmal bestellen“ holt eine alte Bestellung zurück auf die Liste.
- **Einkaufsliste:** Jeder Eintrag hat einen Status (Vorgemerkt, Im Warenkorb, Bestellt, Nicht lieferbar) und einen Refill-Schalter. Eine Spulen-Bilanz zeigt, ob die leeren Spulen für die Refills reichen. „+N“ setzt die fehlende Anzahl zum Mindestbestand auf die Liste. Die Liste lässt sich als Text teilen.
- **Farben** (bisher „Katalog“): Kacheln nach Status gefärbt und mit Mindestbestand; Filter nach Status, Material und Suche; neue Farbkarte.
- **Statistik:** Reiter Überblick, Verbrauch, Kosten und Drucke mit frei wählbarem Zeitraum; neue Karte „Ausgaben“ und laufende Bestellungen im Überblick.
- **Fehler melden** per E-Mail, auch für falsche Katalogdaten.

### Geändert
- Optionen neu sortiert: Lager, Einkauf, Hinweise, Geräte, App, System, Über.
- „Heute“ zeigt auch Rollen, die unterwegs sind, und Rollen, die laut AMS leer sind.
- 9 PETG-Matte-Farben, die es im Shop nicht gibt, sind ausgeblendet.
- „Farbe aus Bild“ ist in den Reiter Drucken umgezogen.

### Behoben
- Druckprüfung: „danach Slot …“ beim AMS-Filament-Backup griff nie.
- Lager sortieren: Hin- und Zurückschieben zählte als Änderung.
- Einkaufsliste: Der Klick auf „Shop“ ging manchmal verloren.
- Eine Rolle, die laut AMS leer ist, wurde zum Zurücklegen statt zum Austragen vorgeschlagen.

## [1.0.0-beta.6] – 2026-11-26

Fünftes Sammelrelease mit Fehlerkorrekturen.

### Behoben
- AMS HT: Die Einheit hieß „AMS 129 · Slot 1“ und galt immer als leer, auch mit eingelegter Rolle. Sie heißt jetzt „AMS HT 1“, die Rolle wird erkannt, und Drucke daraus werden dem richtigen Platz zugeordnet.
- 3MF prüfen: Der Link „Shop“ öffnete oft nichts, weil Live-Meldungen vom Drucker das Ergebnis neu zeichneten; aufgeklappte Abschnitte klappen auch nicht mehr von selbst zu. „Shop“ ist jetzt ein kleiner Knopf.
- Etiketten (Safari): Ein offener Druckdialog konnte den PixxelSpool-Tab im Hintergrund einfrieren. Die Etiketten öffnen jetzt im selben Tab mit einem Link „‹ PixxelSpool“ zurück.

## [1.0.0-beta.5] – 2026-11-26

Viertes Sammelrelease mit Sicherheitskorrekturen. Installationen mit automatischen Sicherheitsupdates bekommen es von selbst.

### Sicherheit
- Mehrere Sicherheitsverbesserungen an der Weboberfläche, beim Wiederherstellen von Sicherungen und bei der Anmeldung. Update wird empfohlen.
- Tipp: Ein Kennwort setzen (Optionen › System), wenn andere dein Netzwerk nutzen oder du Fernzugriff verwendest.

### Behoben
- Etiketten: Safari druckte alles etwas zu groß, dadurch rutschte die letzte Reihe auf eine eigene Seite.
- Etiketten: Die Wahl der `.local`-Adresse für den QR-Code tat in manchen Browsern nichts; über Tailscale war die Adresse falsch.
- Etiketten: „1 Seite“ und „1 Etikett“ statt „1 Seiten“ und „1 Etiketten“.
- Druckprüfung: Mit AMS-Filament-Backup zeigt ein knapper Slot nicht mehr „knapp“ und Ersatz aus dem Lager, wenn dieselbe Rolle in einem anderen AMS-Slot steckt; stattdessen „danach Slot 4“.
- 3MF prüfen: Abbrechen einer neuen Datei lässt das vorige Ergebnis stehen.
- Stromausfall-Hinweis: Die Zeit steht im üblichen Format (z. B. 26.11. 10:44).
- Mac-App: Öffnet im Standardbrowser; nur mit Chrome oder Edge als Standard gibt es ein eigenes Fenster.
- Projekt planen: Das Suchfeld hat wie die anderen Suchfelder eine Lupe.
- „Getrocknet“ bei einer nicht mehr vorhandenen Rolle gibt eine klare Meldung statt eines Serverfehlers.

### Geändert
- Ladebildschirm: „xx“ und Faden in PixxelSpool-Pink, das runde Logo in der Spulenmitte.

## [1.0.0-beta.4] – 2026-11-25

Drittes Sammelrelease, dazu eine Docker-Version.

### Behoben
- Etiketten: Safari schneidet am Seitenumbruch keine Reihen mehr ab. Ein Hinweis erklärt, wie man Kopf- und Fußzeile in Safari ausschaltet.
- Etiketten ohne QR-Code: der Text füllt das Etikett, statt winzig zu werden.
- Etiketten: die Infozeile über dem Bogen ist übersetzt.
- 3MF prüfen: große Modelle (z. B. 50 MB) werden viel schneller und mit einem Bruchteil des Speichers gelesen. Reicht der Speicher trotzdem nicht, kommt eine klare Meldung statt eines Absturzes.
- Raspberry Pi ohne Uhren-Chip: ein gezogener Stecker wird jetzt sicher erkannt, der Stromausfall-Hinweis erscheint beim nächsten Start.

### Geändert
- 3MF prüfen: neues Ergebnis. Oben eine Zusammenfassung (Gewicht, Kosten, Farben im Lager), darunter pro Filament eine klare Zeile, die Erklärung zur Schätzung ist eingeklappt.

### Neu
- Docker: PixxelSpool läuft als Container (amd64 und arm64). Siehe README-Abschnitt „Docker“.
- Etiketten: wählbar, welche Adresse der QR-Code öffnet, auch der `.local`-Name, der bei einer neuen IP-Adresse vom Router weiter funktioniert.
- 3MF prüfen: Fortschrittsbalken für Hochladen und Auswerten, mit Abbrechen-Knopf.
- README: Waveshare PN532 HAT und PN532 V3 getestet, mit Schalter- und Jumper-Einstellungen; Raspberry Pi 4 und 5 getestet.

## [1.0.0-beta.3] – 2026-11-25

Zweite Sammelversion: alles, was zu beta.2 gemeldet wurde.

### Behoben
- Ein Neustart (z. B. nach einem Update) bucht den letzten fertigen Druck des Druckers nicht mehr ein zweites Mal.
- Kann die Druckdatei nicht vom Drucker gelesen werden, erscheint ein Hinweis und der Druck wird markiert, auch nach einem Neustart.
- Eine Rolle am externen Halter zeigt "Externe Spule" statt "im AMS: External spool".
- Katalog: Der Hinweis bei Farben, die Bambu Lab nicht mehr verkauft, heißt jetzt "nicht mehr erhältlich" und ragt nicht mehr in die Nachbarkachel. Der Schalter zum Einblenden ist von Optionen › Darstellung in die Katalog-Filter gewandert ("Nicht mehr erhältliche zeigen").
- Keine sichtbaren Scrollbalken mehr; Scrollen geht wie bisher.
- 3MF prüfen: Der Hinweis sagt jetzt, dass man für exakte Werte die geslicte Druckplatte (.gcode.3mf) aus Bambu Studio exportiert.

### Geändert
- Sortieren durch Ziehen ging zu leicht aus Versehen: Es geht jetzt nur nach "Sortieren", und die Änderungen sind nur vorgemerkt, bis du "übernehmen" klickst.
- Neuer Ladebildschirm: eine Spule, die sich in Bambu-Farben aufwickelt, statt grauer Platzhalter.

### Neu
- Letzte Drucke: Bei einem Druck, dessen Datei nicht gelesen werden konnte, lassen sich die Mengen von Hand nachtragen oder aus der exportierten .gcode.3mf übernehmen.
- Einkaufsliste: Anzahl je Farbe wählbar (− / +). Der Eintrag bleibt, bis so viele neue Rollen eingelagert sind.
- Preise je Lieferung: Lieferung als Refills markieren. Der Preisverlauf zeigt Spulen und Refills als zwei Linien; Gratis-Rollen (0 €) zählen nicht mit.

## [1.0.0-beta.2] – 2026-11-25

Erste Sammelversion der Beta: alle seit beta.1 gemeldeten Fehler, dazu einige kleine Ergänzungen, die das Melden von
Fehlern und das Prüfen von Drucken leichter machen.

### Behoben
- Externer Halter: "Rolle zuordnen" (β) geht jetzt auch dort; Verbrauch und Kosten von Drucken am externen Halter werden der Rolle gebucht.
- Drucker ohne AMS: Die externe Spule wird angezeigt, Druckkontrolle und Statistik laufen.
- AMS-Rolle ohne Bambu-Chip und ohne eingestelltes Material am Drucker gilt nicht mehr als leer und lässt sich zuordnen.
- Externe Halter werden nach ihrer ID (254/255) benannt; Gramm aus der Druckdatei landen beim richtigen Halter.
- Inventur: Entnommene Rollen (z. B. am externen Halter) zählen nicht mehr als "nicht gefunden".
- Scannen einer Bambu-Rolle hängt den Tag nicht mehr an eine gleichfarbige, von Hand ins AMS zugeordnete Rolle.
- Lager-Kachel: Eine Rolle am externen Halter zeigt "Ext." statt "AMS".
- Preise stehen immer mit zwei Nachkommastellen da (9 → 9,00 €), auch direkt nach der Eingabe.
- Katalog: Farben, die Bambu Lab nicht mehr verkauft (PETG Basic 30404, 30504, 30701, 30702), zählen nicht mehr als fehlend. Sie sind ausgeblendet; unter Optionen › Darstellung lassen sie sich einblenden, mit dem Hinweis "nicht mehr im Sortiment" und ohne Shop-Link.
- Katalog: PLA Basic Gradient und PLA Silk Multi-Color sind eigene Linien statt unter PLA Basic / PLA Silk. Preise und Gewichte werden übernommen.
- Listenansicht am PC: Die linke Spalte (AMS, Klima) scrollt für sich und landet nicht mehr unter einer langen Lagerliste.
- Eine geöffnete Rolle zeigt keinen Refill-Schalter mehr. Wird ein Refill im AMS erkannt, fragt PixxelSpool jetzt immer, ob dafür eine leere Spule genommen wurde.
- Drucke mit Gratis-Rollen (0 €) zeigen 0,00 € statt "–"; Drucke, die vor der Preiseingabe gebucht wurden, bekommen ihre Kosten nachträglich.
- 3MF prüfen: Geslicte Dateien zeigen nicht mehr "0 Objekte".
- 3MF prüfen: Eine Farbe, die nur als Hex-Code vorliegt (z. B. #9C7149), zeigt die nächste Bambu-Farbe, mit dem Hinweis, dass sie nur ähnlich ist.
- 3MF prüfen: Bemalte, ungeslicte Dateien zeigen alle bemalten Filamente mit ihrem Anteil, nicht nur die Grundfarbe.
- Updates: Als "Security" markierte Versionen werden auch angeboten, wenn "Vorabversionen anbieten" auf Aus steht.

### Neu
- 3MF prüfen: Kosten des Drucks je Filament und gesamt, aus dem Lagerpreis, dem Linienpreis oder, wenn beides fehlt, dem Preis in der Datei (als Schätzung beschriftet). Übersichtlichere Darstellung mit Bambu-Farbnamen und Mengen.
- Letzte Drucke: Ein Klick zeigt Verbrauch und Kosten je Filament. Drucke können einen Projektnamen bekommen; die Statistik zeigt eine Karte "Projekte".
- Statistik: Preisverlauf je Linie.
- Raspberry Pi: Meldung, wenn der Strom ohne Herunterfahren getrennt wurde.
- Suche: Ein X leert und schließt die Suche. "/" öffnet sie, Pfeiltasten und Enter wählen einen Treffer.
- "Leer" fragt nicht mehr nach; stattdessen erscheint "Rückgängig".
- Leiste "Heute" auf der Startseite; Platzhalter, während die Seite lädt.
- Rollen-Details und Einkaufsliste zeigen, wie lange eine Farbe bei deinem Verbrauch ungefähr reicht.
- Optionen › Sicherung: Rollen und Drucke als CSV exportieren.
- Ziehen und Ablegen in der AMS-Ansicht: Rolle auf freien Platz = verschieben, auf belegten Platz = tauschen.
- Optionen › Über und Protokoll: "Fehler melden" öffnet ein GitHub-Issue mit Version, Plattform und Gerät vorausgefüllt. Der Protokoll-Export beginnt mit diesen Angaben (ohne Tokens, Kennwörter oder Zugangscodes).

## [1.0.0-beta.1] – 2026-11-19

### Erste Beta
- Erste Beta von **PixxelSpool by pixxelhoff**: Lagerverwaltung für 3D-Filament (Bambu Lab) mit NFC-Leser, Drucker- und AMS-Anbindung, Home Assistant, Sicherungen, Kennwort und Passkeys, Fernzugriff über Tailscale. Raspberry Pi, Windows-App und Mac-App haben dieselbe Version.
- Ab jetzt werden nur noch Fehlerbehebungen gesammelt und gebündelt veröffentlicht, keine neuen Funktionen mehr bis zur fertigen 1.0.0.
- Optionen › System › Updates: „Vorabversionen anbieten“ hat die Stufen **Aus**, **Beta** und **Alpha**.
- Vorher privat entwickelt; die früheren öffentlichen Versionen waren `1.0.0-alpha.1` bis `1.0.0-alpha.97`.

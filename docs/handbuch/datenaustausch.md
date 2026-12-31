---
group: Verwaltung
order: 600
pages:
  /m/:id/datev: buchungen-uebergeben
  /m/:id/umzug: mandant-aus-einem-anderen-programm-uebernehmen
  /m/:id/betriebspruefung: daten-fuer-die-betriebspruefung-ausgeben
  /m/:id/verfahrensdoku: verfahrensdokumentation-erstellen
  /ich/pruefung: was-die-pruefung-sieht
---

# Datenaustausch und Betriebsprüfung

Hier geben Sie Buchungen und Belege eines Mandanten an andere Programme weiter und lesen fremde Daten ein. Die Dateien haben das DATEV-Format, das auch viele andere Programme lesen. Dazu kommen Datenpaket und Zugang für das Finanzamt und die Verfahrensdokumentation.

Alles entsteht als Datei auf Ihrem Computer. Das Programm schickt nichts an andere Kanzleien, Programme oder das Finanzamt. Nur Programme, die Sie selbst anbinden, tauschen Daten von selbst aus.

## Nummern für die Übergabe eintragen

Jede Übergabe braucht eine Beraternummer mit vier bis sieben und eine Mandantennummer mit höchstens fünf Stellen. Nach ihnen ordnet das andere Programm die Daten einem Mandanten zu. Vor der ersten Übergabe fragt das Programm danach. Es setzt keine Nummer selbst ein, und ohne beide entsteht keine Datei.

1. Fragen Sie den Empfänger nach beiden Nummern.
2. Öffnen Sie [Import und Export](/m/:id/datev) und tragen Sie die „Beraternummer“ ein. Steht sie in den [Kanzleidaten](/verwaltung/kanzlei), gilt sie für alle Mandanten.
3. Tragen Sie die „Mandantennummer“ ein und klicken Sie auf „Speichern“. Ändern lassen sich beide später im Reiter „Nummern“.
4. Wählen Sie im Reiter „Nummern“ bei „Festschreibung“, ob festgeschriebene Buchungen auch beim Empfänger fest sind („Mitgeben“) oder offen ankommen.
5. Bei Ist-Versteuerung: Schalten Sie „Umbuchungen bei Zahlung mitgeben“ nur ein, wenn der Empfänger die Steuer bei Zahlung nicht selbst umbucht.

## Buchungen übergeben

1. Öffnen Sie [Import und Export](/m/:id/datev), Reiter „Übergeben“. Prüfen Sie „Von“ und „Bis“. Eine Übergabe bleibt in einem Wirtschaftsjahr.
2. Haken Sie an, was mitgehen soll: Buchungen, Debitoren und Kreditoren, Kontenbeschriftungen, Zahlungsbedingungen, wiederkehrende Buchungen und Buchungstexte.
3. Lassen Sie „Nur Neues und Geändertes“ eingeschaltet, wenn der Empfänger frühere Übergaben schon hat.
4. Lesen Sie die Hinweise in der „Vorschau“ und klicken Sie auf „Übergabe erstellen“.
5. Geben Sie das ZIP selbst weiter. Darin liegt die Datei „Lies mich.txt“ mit allen Dateien, Summen und Hinweisen.

Frühere Pakete stehen unter „Bisherige Übergaben“ und lassen sich erneut herunterladen.

### Was das Programm dabei tut
- Es merkt sich jede übergebene Buchung. Haben Sie eine davon geändert, gehen eine Generalumkehr und die neue Fassung mit.
- Die Summen- und Saldenliste liegt zum Vergleich bei.

### Häufige Fehler
- **Die Datei ist nie angekommen.** Wählen Sie bei der Übergabe „Verwerfen“. Dann gehen die Buchungen beim nächsten Mal wieder mit.
- **„Nichts zu übergeben“.** Alles aus dem Zeitraum ist schon übergeben. Schalten Sie „Nur Neues und Geändertes“ aus, um alles noch einmal auszugeben.

## Belege übergeben

Belege gehen getrennt von den Buchungen. Buchung und Beleg tragen dieselbe Kennung und finden so wieder zusammen.

1. Klicken Sie im Reiter „Übergeben“ auf der Karte „Belege“ auf „Belege packen“.
2. Laden Sie bei großen Mengen alle Teile einzeln aus der Liste herunter.

Das Paket enthält PDF, E-Rechnungen und Bilder bis 20 MB je Datei. Gutschriften gehen ohne Buchungsvorschlag mit.

## Dateien einlesen

Sie lesen Stapel im DATEV-Format, Belegpakete als ZIP und Tabellen als Excel oder CSV ein. Auch der Datensatz für die Betriebsprüfung mit der Datei index.xml geht, den fast jede Buchführung ausgibt. Eine Datei darf 60 MB groß sein. Hat eine Excel-Datei mehrere Blätter, steht jedes Blatt mit einer Tabelle einzeln in der Liste. Lesen Sie nur die ein, die Sie brauchen. Einzelne Rechnungen gehören zu den [Belegen](/m/:id/belege).

1. Öffnen Sie [Import und Export](/m/:id/datev), Reiter „Einlesen“. Legen Sie alle Dateien auf einmal ab.
2. Klicken Sie auf „Alle einlesen“. Das Programm sortiert selbst: erst Stammdaten, dann Buchungen, zuletzt Belege.
3. Hält es bei einer Datei an, beantworten Sie dort „Noch zu klären“. Unbekannte Konten legen Sie neu an oder ordnen ein anderes Konto zu.
4. Wählen Sie bei einer Tabelle unter „Die Tabelle enthält“, worum es geht, etwa Buchungen oder Debitoren und Kreditoren. Ordnen Sie die Spalten zu und klicken Sie auf „Zuordnung übernehmen“. Das Programm merkt sich die Zuordnung.
5. Prüfen Sie die „Vorschau“ und lesen Sie die Datei ein.

Steht in einer Tabelle jede Buchung über mehrere Zeilen, wählen Sie bei „Aufbau“ die Einstellung „Eine Zeile je Konto“.

Wollen Sie fremde Buchungen nur untersuchen, klicken Sie statt auf Einlesen auf „Nur auswerten“. Dann wird nichts gebucht. Die Schaltfläche sehen Sie mit dem Recht für die Beratung.

Bei Summen und Salden wählen Sie die „Verwendung“:

| Auswahl | Was passiert |
|---|---|
| „Zum Vergleich“ | Nichts wird gebucht. Sie sehen nur Abweichungen. |
| „Eröffnungswerte buchen“ | Die Salden werden zu Eröffnungsbuchungen. |
| „Umsätze in Summen buchen“ | Je Konto wird eine Summe gebucht, zum Beispiel für Vorjahreswerte. |

### Was das Programm dabei tut
- Fehlende Wirtschaftsjahre und Personenkonten legt es an.
- Was schon gebucht ist, lässt es aus, solange „Auslassen, was schon gebucht ist“ eingeschaltet bleibt.
- Eine Datei wird ganz eingelesen oder gar nicht.
- „Zurücknehmen“ entfernt alles wieder. Das geht nur, bis etwas davon festgeschrieben ist.

### Häufige Fehler
- **Das Programm lehnt die Datei ab.** Sie passt nicht zum Kontenrahmen des Mandanten oder das Jahr ist abgeschlossen. Prüfen Sie beides in den [Stammdaten](/m/:id/stammdaten).
- **„Gleich festschreiben“ war eingeschaltet.** Dann ist das Einlesen endgültig. Falsches korrigieren Sie mit Stornobuchungen.

## Shop, Kasse oder anderes Programm anbinden

Ein Onlineshop, eine Kasse oder eine Warenwirtschaft kann Daten von selbst übergeben. Das andere Programm muss dafür die Schnittstelle von OpenKanzlei unterstützen. Anbinden darf, wer in der Kanzlei die Stammdaten des Mandanten bearbeiten darf.

1. Öffnen Sie [Import und Export](/m/:id/datev), Reiter „Schnittstelle“, und klicken Sie auf „Programm anbinden“.
2. Geben Sie dem Programm einen Namen und wählen Sie unter „Was darf es?“ nur, was es braucht.
3. Geben Sie Ihr eigenes Passwort ein und klicken Sie auf „Schlüssel anlegen“.
4. Kopieren Sie den Schlüssel und tragen Sie ihn im anderen Programm ein, zusammen mit der angezeigten Adresse. Er erscheint nur dieses eine Mal.

Schlägt das Programm Buchungen vor, stehen sie oben im selben Reiter. Klicken Sie auf eine Zeile, um sie zu ändern. Übernehmen Sie die Vorschläge mit „Alle buchen“. Falsche haken Sie an und klicken auf „Ablehnen“. Den Grund sieht auch das andere Programm.

### Was das Programm dabei tut
- Der Schlüssel gilt nur für diesen Mandanten und erlaubt nie mehr, als Sie selbst dürfen.
- Belege und Rechnungen landen im Belegeingang. Gebucht wird ein Vorschlag erst mit Ihrer Zustimmung.
- „Trennen“ beendet den Zugriff sofort. Was schon übergeben ist, bleibt.

### Häufige Fehler
- **Der Stand zeigt „ruht“.** Die Person, die das Programm angebunden hat, hat keinen Zugang mehr. Binden Sie das Programm neu an.
- **Der Schlüssel ist verloren.** Er lässt sich nicht noch einmal anzeigen. Trennen Sie die alte Verbindung und legen Sie eine neue an.
- **Das andere Programm kennt OpenKanzlei nicht.** Die Karte „Für Programmierer“ enthält die Beschreibung für die Person, die es anbindet.

## Mandant aus einem anderen Programm übernehmen

Der Umzug führt Sie durch alle Dateien, die Sie von der alten Kanzlei brauchen, und vergleicht am Ende die Salden. Legen Sie den Mandanten zuerst mit demselben Kontenrahmen an. Arbeitet die alte Kanzlei auch mit OpenKanzlei, brauchen Sie den Umzug nicht. Dann [lesen Sie den Mandanten ganz ein](verwaltung.md#mandant-aus-einer-anderen-installation-einlesen).

1. Öffnen Sie [Import und Export](/m/:id/datev) und klicken Sie auf „Umzug“.
2. Wählen Sie die Herkunft: „Mit Dateien im DATEV-Format“, „Mit Prüferdaten (GoBD)“ oder „Mit Tabellen (CSV)“. Wählen Sie danach bei „Buchungen ab“ das erste Jahr.
3. Klicken Sie auf „Anforderung an die alte Kanzlei“. Es entsteht ein Brief mit allen fehlenden Dateien. Schicken Sie ihn selbst und legen Sie die Vollmacht bei.
4. Legen Sie die erhaltenen Dateien ab und lesen Sie sie ein. Die Liste „Was gebraucht wird“ zeigt, was noch fehlt.
5. Klicken Sie auf „Gibt es nicht“, wenn eine Datei nie kommen wird.
6. Lesen Sie zur Kontrolle je Jahr die Summen- und Saldenliste ein. Öffnen Sie bei Abweichungen den „Vergleich“.
7. Klicken Sie auf „Umzug abschließen“. Das geht erst, wenn nichts mehr offen ist und nichts abweicht.

### Häufige Fehler
- **Ein Saldo weicht ab.** Meist fehlt ein Buchungsstapel, ein Konto wurde umgeschlüsselt oder die Liste hat einen anderen Stichtag.

## Daten für die Betriebsprüfung ausgeben

Das Finanzamt darf die Daten auf einem Datenträger verlangen (Z3, § 147 Abs. 6 AO).

1. Wählen Sie oben das Jahr. Je Wirtschaftsjahr entsteht ein eigenes Paket.
2. Öffnen Sie die [Betriebsprüfung](/m/:id/betriebspruefung) und haken Sie die verlangten Bereiche an. Lohn ist zuerst nicht angehakt.
3. Schalten Sie „Belege als Dateien beilegen“ nur ein, wenn die Prüfung die Belege will.
4. Klicken Sie auf „Paket erstellen“ und übergeben Sie das ZIP. Prüfprogramme wie IDEA lesen es direkt.

Für die Lohnsteuer-Außenprüfung gibt es die Karte „Lohnsteuer-Außenprüfung (DLS)“. Sie sehen sie mit Lohnrecht, sobald Lohn abgerechnet ist. Wählen Sie die Kalenderjahre und klicken Sie auf „Lohndaten erstellen“.

### Häufige Fehler
- **„Paket erstellen“ ist gesperrt.** Soll und Haben sind ungleich oder eine festgeschriebene Buchung wurde verändert. Der Hinweis daneben nennt den Grund.
- **Hinweis auf nicht festgeschriebene Buchungen.** Schreiben Sie den Zeitraum zuerst fest. Sonst können sich die Daten nach der Übergabe noch ändern.

## Zugang für die Prüfung einrichten

Statt eines Pakets kann die Prüferin selbst im Programm lesen (Z1). Dafür brauchen Sie im Rechnungswesen das höchste Recht.

1. Klicken Sie in der [Betriebsprüfung](/m/:id/betriebspruefung) bei „Zugang für die Prüfung (Z1)“ auf „Zugang anlegen“.
2. Tragen Sie Name, Finanzamt, E-Mail und den Prüfungszeitraum ein. Prüfen Sie „Zugang endet am“. Vorgeschlagen sind 60 Tage.
3. Kopieren Sie den Einladungslink und schicken Sie ihn selbst. Er gilt 14 Tage und nur einmal.

In der Liste sehen Sie, an wie vielen Tagen der Zugang genutzt und wie viele Belege geöffnet wurden. „Zugang beenden“ meldet die Person sofort ab.

### Häufige Fehler
- **„Diese E-Mail hat schon einen Zugang zum Programm. Bitte eine andere nehmen.“** Die Adresse gehört schon einer Person der Kanzlei oder eines Mandanten.
- **Es erscheint kein Link.** Die Person hat schon ein Passwort oder prüft auch andere Mandanten. Sie meldet sich wie gewohnt an.

## Was die Prüfung sieht

Diese Seite sehen nur Prüferinnen und Prüfer. Sie heißt [Außenprüfung](/ich/pruefung) und zeigt „Journal“, „Konten und Salden“, „Debitoren und Kreditoren“ und auf Wunsch „Belege“.

- Sichtbar ist nur der Prüfungszeitraum. Suchen, Filtern und Ausgeben als CSV sind möglich, Ändern nicht.
- Verborgen bleiben kalkulatorische Buchungen, Verträge, Steuerakten und Lohn.
- Das Programm hält Besuche und geöffnete Belege fest.

## Verfahrensdokumentation erstellen

Die GoBD verlangen eine Beschreibung, wie Belege und Buchungen entstehen. Den größten Teil schreibt das Programm aus den Einstellungen des Mandanten.

1. Öffnen Sie die [Verfahrensdokumentation](/m/:id/verfahrensdoku), Reiter „Angaben“. Beantworten Sie die Fragen und klicken Sie auf „Angaben speichern“.
2. Lesen Sie den Reiter „Text“. Offene Stellen sind mit „[fehlt noch]“ markiert.
3. Geben Sie mit „Entwurf als PDF“ eine Fassung zum Abstimmen aus.
4. Klicken Sie auf „Fassung festschreiben“ und prüfen Sie „Gültig ab“.

Die feste Fassung lässt sich nicht mehr ändern und liegt zehn Jahre bei den Belegen. Ändert sich später etwas, zeigt die Seite den Unterschied. Schreiben Sie dann eine neue Fassung fest.

---
group: Verwaltung
order: 620
pages:
  /verwaltung/sicherung: sicherung-einrichten
---

# Sicherung und Update

Dieses Kapitel ist für die Person, die den Server betreut. Es erklärt, wo die Daten liegen, wie Sie sichern, wie Sie nach einem Ausfall alles zurückholen und wie ein Update abläuft. Die Seite [Sicherung](/verwaltung/sicherung) sehen nur Personen mit der Rolle Administration.

## Wo die Daten liegen

Alles liegt in einem einzigen Ordner. Der Ort steht in der Einstellung `DATA_DIR`. Ohne Angabe ist es der Ordner `data` im Programmordner. Mit Docker ist es das Volume `openkanzlei`, im Container unter `/data`.

| Name | Inhalt |
|---|---|
| `openkanzlei.sqlite` | Alle Daten aller Mandanten in einer Datenbank |
| `files` | Alle Belege und Dokumente im Original |
| `secret.key` | Schlüssel für gespeicherte Zugangsdaten, etwa von Bank und E-Mail |

Neben der Datenbank können zwei Dateien mit der Endung `-wal` und `-shm` liegen. Sie gehören dazu. Kopieren Sie die Datenbank nie von Hand, während das Programm läuft. Die Kopie kann unvollständig sein. Nutzen Sie die eingebaute Sicherung.

## Sicherung einrichten

Von selbst sichert das Programm nichts, solange Ordner und Passwort fehlen.

1. Stellen Sie auf dem Server einen Ordner auf einer anderen Festplatte oder einem Netzlaufwerk bereit.
2. Öffnen Sie die [Sicherung](/verwaltung/sicherung). Tragen Sie unter „Ordner auf dem Server“ den vollständigen Pfad ein.
3. Wählen Sie bei „Passwort der Sicherung“ mindestens 12 Zeichen. Bewahren Sie es außerhalb dieses Servers auf.
4. Lassen Sie „Jede Nacht sichern“ eingeschaltet. Prüfen Sie Uhrzeit, „Tage behalten“ und „Monate behalten“.
5. Klicken Sie auf „Speichern“ und dann auf „Jetzt sichern“.
6. Öffnen Sie die neue Sicherung in der Liste und klicken Sie auf „Zurückspielen testen“.

### Was das Programm dabei tut
- Es legt je Nacht eine verschlüsselte Datei an. Der Name beginnt mit `openkanzlei-` und dem Datum. Daneben liegt eine kleine Datei mit der Endung `.mac` als Prüfsumme.
- Darin stecken Datenbank, alle Belege, der Schlüssel und eine Anleitung.
- Es behält die letzten Tage und je Monat eine Sicherung. Ältere löscht es.
- Einmal in der Woche testet es das Zurückspielen selbst.
- Ist die letzte Sicherung älter als 36 Stunden, warnt die Seite. Eine E-Mail kommt nicht.

### Häufige Fehler
- **„In diesen Ordner darf OpenKanzlei nicht schreiben.“** Der Ordner fehlt oder gehört einem anderen Benutzer. Mit Docker ist er meist noch nicht eingetragen, siehe unten.
- **„Die Sicherung braucht einen eigenen Ordner außerhalb der Daten.“** Wählen Sie einen Ordner, der nicht im Datenordner liegt.
- **Die Seite warnt vor derselben Festplatte.** Fällt sie aus, sind Daten und Sicherung weg. Nehmen Sie einen anderen Ort oder kopieren Sie die Dateien täglich weiter.
- **Das Passwort ist verloren.** Solange das Programm noch läuft, zeigt „Passwort anzeigen“ es an. Ohne Passwort sind die Dateien wertlos.
- **Das Passwort wurde geändert.** Ältere Sicherungen behalten ihr altes. Heben Sie es auf, bis sie gelöscht sind.

## Sicherungsordner mit Docker bereitstellen

Der Container sieht nur Ordner, die Sie ihm geben. In der mitgelieferten `compose.yaml` ist keiner für die Sicherung eingetragen.

1. Legen Sie auf dem Server einen Ordner an, zum Beispiel `/mnt/sicherung`.
2. Geben Sie dem Programm das Recht, dort zu schreiben: `chown 1000 /mnt/sicherung`. Im Container läuft es als Benutzer mit der Nummer 1000.
3. Ergänzen Sie in `compose.yaml` beim Dienst `openkanzlei` unter `volumes` die Zeile `- /mnt/sicherung:/sicherung`.
4. Starten Sie mit `docker compose up -d` neu.
5. Tragen Sie im Programm bei „Ordner auf dem Server“ den Pfad `/sicherung` ein.

## Sicherung prüfen

Eine Sicherung zählt erst, wenn sie sich zurückspielen lässt.

1. Öffnen Sie eine Zeile der Liste und klicken Sie auf „Zurückspielen testen“.
2. Warten Sie auf das Ergebnis. Das Programm packt alles in einen leeren Ordner, prüft Datenbank, Belege und Buchungen und löscht den Ordner wieder.
3. Achten Sie auf den „Stand“ in der Liste.

| Stand | Bedeutung |
|---|---|
| „gesichert“ | Die Datei ist fertig, aber noch nicht getestet. |
| „Rücksicherung geprüft“ | Der Test ist gelungen. |
| „nicht lesbar“ | Der Test ist gescheitert. Sichern Sie sofort neu und prüfen Sie den Datenträger. |
| „unvollständig“ | Die Sicherung läuft noch oder wurde unterbrochen. |
| „fehlgeschlagen“ | Die Sicherung brach ab. Öffnen Sie die Zeile, dort steht der Grund. |

Der laufende Betrieb bleibt davon unberührt. Der Test braucht so viel freien Platz wie die Daten selbst.

## Daten zurückspielen

Das Zurückspielen ersetzt die ganze Installation. Einen einzelnen Mandanten oder Beleg holt es nicht zurück. Dafür gibt es unten einen eigenen Weg. Im Programm gibt es für das Zurückspielen keine Schaltfläche. Alles, was nach der Sicherung eingegeben wurde, fehlt danach.

1. Halten Sie Sicherungsdatei, die passende Datei mit `.mac` und das Passwort der Sicherung bereit.
2. Installieren Sie dieselbe oder eine neuere Version des Programms. Starten Sie sie noch nicht.
3. Rufen Sie `bun src/server/modules/system/restore.ts <Datei> <leerer Ordner>` auf. Der Befehl fragt nach dem Passwort und prüft jede Datei.
4. Warten Sie auf die Meldung, dass alles geprüft ist.
5. Starten Sie mit `DATA_DIR=<Ordner> bun run start`. Melden Sie sich an wie gewohnt.
6. Klicken Sie im [Systemstatus](/verwaltung/status) auf „Alles prüfen“.

### Häufige Fehler
- **„Das Passwort stimmt nicht, oder die Datei ist beschädigt.“** Nach einem Wechsel gilt für ältere Dateien das alte Passwort. Sonst nehmen Sie eine andere Sicherung.
- **„Der Zielordner ist nicht leer.“** Der Befehl überschreibt nie vorhandene Daten. Nehmen Sie einen neuen Ordner.
- **Nach dem Zurückspielen fehlen die Zugangsdaten zu Bank und E-Mail.** Der Schlüssel kam aus `OPENKANZLEI_KEY`. Er liegt dann nicht in der Sicherung. Bewahren Sie ihn getrennt auf und geben Sie ihn beim Start wieder mit.
- **Die Anmeldung mit Passkey geht nicht mehr.** Passkeys gelten nur unter der alten Adresse. Starten Sie das Programm unter demselben Namen. Sonst melden sich alle mit Passwort an und legen neue Passkeys an.
- **Die E-Bilanz kennt die Taxonomie nicht mehr.** Nachgeladene Taxonomien sind nicht in der Sicherung. Laden Sie sie unter [E-Bilanz](/m/:id/e-bilanz) neu. Auch die Bibliothek für [ELSTER](/elster) installieren Sie neu.

## Einen einzelnen Mandanten zurückholen

Das hilft, wenn ein Mandant versehentlich gelöscht wurde und die übrigen Daten bleiben sollen.

1. Spielen Sie die Sicherung wie oben in einen neuen Ordner zurück. Starten Sie daraus eine zweite Installation in derselben Version, auf einem anderen Rechner oder Port.
2. Laden Sie dort unter [Datenschutz](/verwaltung/datenschutz) den „Datenauszug“ des Mandanten herunter.
3. Lesen Sie ihn in der eigentlichen Installation ein, siehe [Mandant aus einer anderen Installation einlesen](verwaltung.md#mandant-aus-einer-anderen-installation-einlesen).
4. Beenden Sie die zweite Installation und löschen Sie ihren Ordner.

Der Mandant kommt als neuer Mandant an. Zugänge, Rechte und Bankverbindungen richten Sie neu ein. Lassen Sie die zweite Installation nicht länger laufen als nötig. Sie holt sonst selbst Umsätze und E-Mails ab.

## Meldung „Nicht lesbar“

Ein Eintrag in der Datenbank ist beschädigt. Meist liegt das am Datenträger, oder jemand hat die Datenbank mit einem anderen Programm geändert. Die Meldung nennt den Eintrag mit Art, Datum und Nummer.

- **Auf einer Seite** fehlt nur dieser Eintrag, auch in ihren Summen. Alles andere wird gezeigt.
- **Beim Speichern, Übermitteln und Ausgeben** hält das Programm an. So geht keine Zahl hinaus, in der etwas fehlt.
- **Aufgaben im Hintergrund** laufen für die übrigen Mandanten weiter. Die Administration bekommt einen Hinweis, bei welchen Mandanten etwas fehlt.

1. Schreiben Sie die Meldung ab. Notieren Sie, seit wann sie erscheint.
2. Klicken Sie im [Systemstatus](/verwaltung/status) auf „Alles prüfen“. Findet das Programm mehr Fehler, prüfen Sie zuerst den Datenträger.
3. Spielen Sie eine ältere Sicherung in einen neuen Ordner zurück, siehe [Daten zurückspielen](sicherung.md#daten-zurueckspielen). Sehen Sie dort nach, ob der Eintrag lesbar ist.
4. Einen einfachen Eintrag geben Sie danach neu ein. Fehlt mehr, holen Sie den [einzelnen Mandanten zurück](sicherung.md#einen-einzelnen-mandanten-zurueckholen). Was seit der Sicherung dazukam, erfassen Sie noch einmal.

Ändern Sie nichts von Hand in der Datenbank. Festgeschriebene Buchungen passen sonst nicht mehr zu ihrer Prüfsumme.

## Daten mit Docker zurückspielen

1. Beenden Sie das Programm mit `docker compose down`. Das Volume mit den alten Daten bleibt erhalten.
2. Ändern Sie in `compose.yaml` den Namen des Volumes vor `:/data` und ganz unten, zum Beispiel in `openkanzlei-neu`.
3. Rufen Sie `docker compose run --rm openkanzlei bun src/server/modules/system/restore.ts /sicherung/<Datei> /data` auf.
4. Warten Sie auf die Meldung, dass alles geprüft ist. Starten Sie mit `docker compose up -d`.

Löschen Sie das alte Volume erst, wenn Sie die Daten im Programm geprüft haben.

## Sicherung ohne das Programm öffnen

Die Datei lässt sich auch mit üblichen Werkzeugen entpacken: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in <Datei> | tar xz`. Danach liegen Datenbank und Belege im Ordner. Jedes Programm für SQLite kann die Datenbank lesen. Dieselbe Anleitung steht in jeder Sicherung als `LIESMICH.txt`.

## Programm aktualisieren

Beim ersten Start einer neuen Version passt das Programm die Datenbank selbst an. Vorher sichert es nicht von selbst. Zurück zur alten Version kommen Sie nur mit einer Sicherung.

1. Klicken Sie in der [Sicherung](/verwaltung/sicherung) auf „Jetzt sichern“ und dann auf „Zurückspielen testen“.
2. Notieren Sie die Version aus dem [Systemstatus](/verwaltung/status).
3. Sagen Sie den Kolleginnen und Kollegen Bescheid. Während des Neustarts ist das Programm nicht erreichbar.
4. Holen Sie die neue Version, zum Beispiel mit `git pull`. Vergleichen Sie `compose.yaml` mit Ihren eigenen Änderungen.
5. Bauen und starten Sie mit `docker compose up -d --build`. Ohne Docker: `bun install`, `bun run build` und `bun run start`.
6. Melden Sie sich an. Prüfen Sie im Systemstatus die Version und klicken Sie auf „Alles prüfen“.

### Häufige Fehler
- **Das Programm startet nach dem Update nicht.** Sehen Sie mit `docker compose logs openkanzlei` nach dem Grund. Hilft das nicht, spielen Sie mit der alten Version die Sicherung zurück.
- **Eigene Zeilen in `compose.yaml` stören beim Holen der neuen Version.** Schreiben Sie sie in eine Datei `compose.override.yaml`. Docker liest beide.

## Server sicher betreiben

- Stellen Sie vor das Programm einen Server mit HTTPS, sobald es von anderen Geräten erreichbar ist. Setzen Sie dann `HTTPS` und `TRUST_PROXY` auf `1`.
- Tragen Sie die Adresse in den [Kanzleidaten](/verwaltung/kanzlei) unter „Adresse dieser Anwendung“ ein.
- Halten Sie Betriebssystem und Docker aktuell.
- Lassen Sie nur eine Instanz auf denselben Datenordner zugreifen.
- Lagern Sie eine Kopie der Sicherungen außer Haus.

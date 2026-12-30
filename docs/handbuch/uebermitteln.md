---
group: Steuern und Abschluss
order: 240
pages:
  /m/:id/uebermittlungen: meldung-pruefen-und-senden
  /uebermittlungen: meldung-pruefen-und-senden
  /elster: elster-einrichten
---

# Übermitteln mit ELSTER

Vorbereitete Meldungen liegen unter Übermittlungen. Von dort senden Sie sie direkt oder vermerken, dass Sie sie im Portal abgegeben haben. Das Programm sendet nie von selbst.

Direkt senden geht nur, wenn die Administration ELSTER eingerichtet hat. Ohne Einrichtung rechnet und prüft das Programm, und Sie geben in Mein ELSTER oder im BZSt-Portal ab.

## Was direkt gesendet werden kann

| Meldung | Direkt aus dem Programm | Sonst |
|---|---|---|
| Voranmeldung, Dauerfristverlängerung, Sondervorauszahlung | Ja, mit ELSTER | Mein ELSTER |
| Umsatzsteuererklärung | Ja, mit ELSTER | Mein ELSTER |
| Zusammenfassende Meldung | Ja, mit ELSTER | BZSt-Portal, auch als CSV-Datei |
| Lohnsteuer-Anmeldung | Ja, mit ELSTER | Mein ELSTER |
| E-Bilanz | Ja, mit ELSTER | Andere Software mit der XBRL-Datei |
| Einkommen-, Körperschaft- und Gewerbesteuer, Feststellung | Nein | Mein ELSTER mit der Eingabehilfe |
| Anlage EÜR | Nein | Mein ELSTER |
| Kapitalertragsteuer, Lohnsteuerbescheinigungen | Nein | Mein ELSTER |
| One-Stop-Shop | Nein | BZSt-Portal |
| Sozialversicherung | Nein | SV-Meldeportal |
| Offenlegung | Nein | Publikations-Plattform |

Das direkte Senden ist bisher nur mit einem Ersatz für ERiC geprüft, nicht mit einem echten Finanzamt. Senden Sie deshalb zuerst Testfälle. Kontrollieren Sie Ihre ersten echten Meldungen in Mein ELSTER unter „Übermittelte Formulare“.

## Was die Stände bedeuten

| Stand | Bedeutung | Abgegeben |
|---|---|---|
| „Entwurf“ | Vorbereitet, noch nicht geprüft oder mit Fehlern | Nein |
| „Geprüft“ | Keine Fehler gefunden | Nein |
| „Freigegeben“ | Der Mandant hat zugestimmt | Nein |
| „Ungeklärt“ | Gesendet, aber ohne eindeutige Antwort | Unklar |
| „Abgelehnt“ | Die Finanzverwaltung hat die Meldung nicht angenommen | Nein |
| „Angenommen“ | Gesendet und angenommen, das Ticket liegt vor | Ja |
| „Abgegeben“ | Jemand aus der Kanzlei hat die Abgabe von Hand vermerkt | Ja, laut Vermerk |

Beim Stand „Abgegeben“ hat das Programm nichts gesendet. Es verlässt sich auf Ihren Eintrag. Der Filter „Abgegeben“ zeigt beide erledigten Stände.

## Meldung prüfen und senden

Die Meldung bereiten Sie auf ihrer eigenen Seite vor, zum Beispiel unter [Umsatzsteuer](umsatzsteuer.md) oder [E-Bilanz](e-bilanz.md).

1. Öffnen Sie [Übermittlungen](/m/:id/uebermittlungen) beim Mandanten oder die [Liste der Kanzlei](/uebermittlungen). Die Liste der Kanzlei zeigt zuerst, was noch zu erledigen ist.
2. Klicken Sie auf die Meldung. Vergleichen Sie Zeitraum, Zahlen und Steuernummer.
3. Klicken Sie auf „Prüfen“. Rote Fehler müssen Sie beheben, blaue Hinweise nicht.
4. Klicken Sie auf „Senden“. Der Knopf erscheint nur, wenn alles eingerichtet und die nötige Freigabe da ist.
5. Geben Sie die PIN des Zertifikats ein, wenn sie nicht hinterlegt ist.
6. Klicken Sie auf „Jetzt senden“. „Nur testen“ schickt einen Testfall, der nicht als Abgabe gilt.
7. Prüfen Sie danach den Stand. Erst „Angenommen“ mit Transferticket heißt: Die Meldung ist abgegeben.

Zum Senden und Vermerken brauchen Sie das Recht „abschließen“ für das Gebiet. Viele Voranmeldungen auf einmal senden Sie über [Umsatzsteuer aller Mandanten](/meldungen).

### Was das Programm dabei tut

- Es prüft Steuernummer, Finanzamt und Anschrift. Ist ERiC eingerichtet, prüft zusätzlich das amtliche Programm. Der „Verlauf“ nennt jede Prüfung und ob sie mit ERiC lief.
- Nach der Annahme speichert es Ticket und Übertragungsprotokoll. Das Protokoll liegt als PDF in den Dokumenten und hinter dem Knopf „Übertragungsprotokoll“.
- Es erledigt die Frist. Bei der Umsatzsteuer folgen Buchung und Überweisung, siehe [Umsatzsteuer](umsatzsteuer.md).
- Abgegebene Meldungen lassen sich nicht löschen und nicht ändern. Sie berichtigen sie auf der Seite, von der sie kommen.

### Häufige Fehler

- **Die Zahlen im Entwurf sind veraltet.** Ein Entwurf folgt späteren Buchungen nicht. Bereiten Sie die Meldung neu vor. Bei neuen Zahlen beginnen Prüfung und Freigabe von vorn.
- **„Die Anschrift der Kanzlei fehlt.“** Ergänzen Sie sie in den [Kanzleidaten](/verwaltung/kanzlei).
- **Statt „Senden“ steht „Von Hand übermittelt“.** ELSTER ist nicht fertig eingerichtet oder diese Meldung geht nur über das Portal. Der Kasten „So geben Sie ab“ nennt den Grund.
- **Statt „Senden“ steht „Testfall senden“.** Der Testbetrieb ist eingeschaltet. Nichts davon gilt als abgegeben.

## Im Portal abgeben und vermerken

So geben Sie ohne eingerichtetes ELSTER ab.

1. Öffnen Sie die Meldung und klicken Sie auf „Prüfen“.
2. Öffnen Sie Mein ELSTER oder das BZSt-Portal über den Link im Kasten „So geben Sie ab“.
3. Tragen Sie die Zahlen aus der Liste ein und senden Sie im Portal ab. „Zahlen als PDF“ im Menü druckt die Liste.
4. Speichern Sie dort das Übertragungsprotokoll.
5. Klicken Sie im Programm auf „Von Hand übermittelt“. Tragen Sie Tag und Transferticket ein und legen Sie das Protokoll ab.
6. Klicken Sie auf „Als abgegeben vermerken“.

Der Vermerk sendet nichts. Er legt die Zahlen fest und löst dieselben Folgen aus wie eine angenommene Meldung. Ticket und Protokoll sind keine Pflicht. Ohne sie fehlt aber der Nachweis.

### Häufige Fehler

- **Die Abgabe ist vermerkt, im Portal aber vergessen.** Das Programm kann das nicht bemerken. Vermerken Sie erst, wenn das Ticket vorliegt. Zurücknehmen lässt sich der Vermerk nicht.
- **„Das Datum liegt in der Zukunft.“** Tragen Sie den Tag der tatsächlichen Übermittlung ein.
- **Die E-Bilanz verweist auf Mein ELSTER.** Dort gibt es kein Formular für sie. Senden Sie die XBRL-Datei mit anderer Software: [E-Bilanz](e-bilanz.md).

## Freigabe des Mandanten einholen

Soll ein Mandant jede Meldung vorher freigeben, schalten Sie auf seiner Seite [Übermittlungen](/m/:id/uebermittlungen) „Freigabe des Mandanten nötig“ ein. Ohne Freigabe verweigert das Programm dann das Senden und das Vermerken.

1. Prüfen Sie die Meldung und klicken Sie auf „Freigabe einholen“.
2. Tragen Sie „Antwort bis“ ein und klicken Sie auf „Im Portal anfragen“. Der Entwurf hängt als PDF an.
3. Hat der Mandant schon am Telefon zugestimmt, schreiben Sie wer, wann und wie. Klicken Sie auf „Freigabe vermerken“.

Lehnt der Mandant ab, wird die Meldung wieder zum Entwurf und nennt seinen Grund.

## Ungeklärte Übermittlung klären

Manchmal reißt die Verbindung ab, nachdem die Meldung unterwegs ist. Dann weiß das Programm nicht, ob sie angekommen ist. Es sendet nichts ein zweites Mal und sperrt neue Entwürfe für diesen Zeitraum.

1. Öffnen Sie Mein ELSTER und sehen Sie unter „Übermittelte Formulare“ nach.
2. Öffnen Sie die Meldung im Programm und klicken Sie auf „Klären“.
3. Ist sie da, tragen Sie das Ticket ein und klicken auf „Ist angekommen“.
4. Ist sie nicht da, klicken Sie auf „Nicht angekommen“. Danach können Sie erneut senden.

Klären Sie es am selben Tag. Bis dahin ist offen, ob die Frist gewahrt ist.

## Abgelehnte Meldung korrigieren

„Abgelehnt“ heißt: Es liegt nichts beim Finanzamt. Die Meldung nennt den Grund.

1. Öffnen Sie die Meldung und lesen Sie den roten Kasten.
2. Beheben Sie die Ursache, zum Beispiel in den [Stammdaten](/m/:id/stammdaten).
3. Klicken Sie auf „Prüfen“ und senden Sie erneut. Haben sich Zahlen geändert, bereiten Sie die Meldung neu vor.

### Häufige Fehler

- **„Die PIN des Zertifikats stimmt nicht.“** Es wurde nichts gesendet. Prüfen Sie die PIN, bevor Sie es erneut versuchen. Nach zu vielen falschen Eingaben ist das Zertifikat gesperrt.
- **„Die Finanzverwaltung nimmt diese ERiC-Version nicht mehr an. Bitte ERiC aktualisieren.“** Die Administration muss eine neue Version auf den Server legen. Geben Sie bis dahin im Portal ab.
- **„Der Server der Finanzverwaltung ist nicht erreichbar. Es wurde nichts gesendet.“** Versuchen Sie es später noch einmal.
- **„Die Steuernummer stimmt nicht.“** Vergleichen Sie sie in den Stammdaten mit einem Bescheid.

## Bescheid zu einer Meldung festhalten

Weicht das Finanzamt von einer Voranmeldung, Lohnsteuer-Anmeldung oder Umsatzsteuererklärung ab, kommt ein Bescheid. Sie halten ihn bei der abgegebenen Meldung fest.

1. Öffnen Sie die abgegebene Meldung und ziehen Sie den Bescheid in den Abschnitt „Bescheid“. „Ohne Datei eintragen“ geht auch.
2. Vergleichen Sie Datum und Betrag. Das Programm liest auch die einzelnen Beträge und legt sie unter „Einzelne Beträge vergleichen“ neben die Meldung. Abweichungen sind rot. War der festgesetzte Betrag nicht sicher zu lesen, bleibt das Feld leer. Tragen Sie ihn dann ein.
3. Sehen Sie nach, was unter „Nicht zugeordnet“ steht. Diese Zeilen des Bescheids passen zu keinem Feld der Meldung.
4. Klicken Sie auf „Speichern“. Das Programm trägt die Einspruchsfrist ein.
5. Klicken Sie auf „In Ordnung“. Oder klicken Sie auf „Einspruch schreiben“, dann entsteht ein Entwurf in der [Post](/post).

Der Entwurf ist noch kein Einspruch. Fertigen und verschicken Sie den Brief selbst. Bescheide zu Einkommen-, Körperschaft- und Gewerbesteuer prüfen Sie unter [Bescheide](steuern.md). Abholen kann das Programm keinen Bescheid.

## ELSTER einrichten

Einrichten kann nur die Administration. Ein grüner Haken zeigt, was fertig ist. Fehlt etwas, nennt der Kasten oben die Punkte.

1. Öffnen Sie [ELSTER](/elster). Melden Sie die Kanzlei bei ELSTER als Entwickler an. ERiC darf nicht mit dem Programm verteilt werden.
2. Laden Sie das ERiC-Paket für Ihren Server und entpacken Sie es dort. Tragen Sie „Ordner auf dem Server“ ein und klicken Sie auf „Speichern und laden“.
3. Tragen Sie die „HerstellerID“ ein. Diese fünf Ziffern bekommt jede Kanzlei selbst, eine gemeinsame gibt es nicht.
4. Klicken Sie auf „Zertifikat hinterlegen“ und wählen Sie die Datei mit der Endung .pfx aus Mein ELSTER. Am besten eignet sich das Organisationszertifikat der Kanzlei.
5. Lesen Sie die Datenschutzhinweise der Finanzverwaltung und klicken Sie auf „Zur Kenntnis genommen“.
6. Schalten Sie „Testbetrieb“ ein und klicken Sie auf „Testfall senden“. Gesendet wird eine erfundene Voranmeldung.
7. Schalten Sie „Testbetrieb“ wieder aus. Vorher gilt keine Meldung als abgegeben.

### Was das Programm dabei tut

- Die Kanzlei unterschreibt mit ihrem Zertifikat für alle Mandanten. Die Datei liegt verschlüsselt auf Ihrem Server.
- Die PIN fragt es bei jedem Senden ab. Speichern Sie sie nur, wenn Sie mehrere Meldungen in einem Zug senden wollen.

### Häufige Fehler

- **ERiC lässt sich nicht laden.** Für Linux auf ARM-Prozessoren gibt es keine Bibliothek. Nötig ist ein Server mit x86-Prozessor.
- **„ERiC findet seine Plugins nicht.“** Kopieren Sie das ganze Paket samt dem Verzeichnis für die Plugins.
- **Der Ordner lässt sich nicht ändern.** Er ist auf dem Server fest eingestellt. Ändern kann ihn, wer den Server betreut.

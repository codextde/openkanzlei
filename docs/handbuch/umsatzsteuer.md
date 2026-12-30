---
group: Steuern und Abschluss
order: 200
pages:
  /m/:id/umsatzsteuer: voranmeldung-abgeben
  /m/:id/zm: zusammenfassende-meldung-abgeben
  /m/:id/oss: one-stop-shop-melden
  /m/:id/vorsteuer: vorsteuer-aufteilen-und-berichtigen
  /m/:id/ust-erklaerung: umsatzsteuererklaerung-und-abgleich
  /meldungen: meldungen-aller-mandanten-im-monat
---

# Umsatzsteuer

Voranmeldung, Zusammenfassende Meldung und Jahreserklärung entstehen aus den Buchungen. Sie prüfen die Zahlen, geben sie ab und halten die Abgabe fest. Rhythmus, Versteuerung und USt-IdNr. des Mandanten stehen in den [Stammdaten](/m/:id/stammdaten).

Nichts geht von selbst an das Finanzamt. Ob Sie aus dem Programm senden können, hängt von der Einrichtung ab: siehe [Übermitteln mit ELSTER](uebermitteln.md).

## Voranmeldung abgeben

Sobald ein Monat oder Quartal gebucht ist, geben Sie die Voranmeldung ab. Die Leiste oben zeigt jeden Zeitraum mit Betrag und Stand.

1. Öffnen Sie [Umsatzsteuer](/m/:id/umsatzsteuer). Das Programm wählt den Zeitraum, in dem etwas zu tun ist. Einen anderen wählen Sie in der Leiste.
2. Prüfen Sie die Kennzahlen. Ein Klick auf eine gefüllte Zeile zeigt die Buchungen dahinter. „Alle Zeilen“ zeigt auch die leeren.
3. Klicken Sie auf „Vorbereiten“. Das Programm friert die Zahlen als Entwurf ein, prüft sie und öffnet ihn.
4. Beheben Sie rot gemeldete Fehler und klicken Sie auf „Prüfen“. Blaue Hinweise halten die Abgabe nicht auf.
5. Klicken Sie auf „Senden“, wenn ELSTER eingerichtet ist. Sonst tragen Sie die Zahlen in Mein ELSTER ein.
6. Haben Sie in Mein ELSTER abgegeben, klicken Sie auf „Von Hand übermittelt“. Tragen Sie Tag und Transferticket ein.

„Weitere Angaben“ neben „Vorbereiten“ öffnet die seltenen Felder. Dort verrechnen Sie eine Erstattung (Kz 29), setzen den Lastschrifteinzug für dieses Mal aus (Kz 26) oder kündigen Belege an (Kz 22). Ergänzende Angaben (Kz 500) brauchen eine Begründung.

### Was das Programm dabei tut

- „Vorbereiten“ sendet nichts und bucht nichts. Der Entwurf bleibt stehen, auch wenn Sie weiterbuchen. Mit „Verwerfen“ und erneutem „Vorbereiten“ holen Sie die neuen Zahlen.
- Mit der Abgabe liegen die Zahlen fest. Das gilt für angenommene und für von Hand vermerkte Meldungen.
- Das Programm bucht die Zahllast als Schuld beim Finanzamt. Bei Einnahmenüberschussrechnung bucht es nichts, dort zählt erst die Zahlung.
- Ist „Wir überweisen“ eingestellt, legt es eine Überweisung in [Zahlungen](/m/:id/zahlungen) an. Sie geht erst zur Bank, wenn Sie sie dort ausführen.
- Die Frist in [Fristen](/fristen) ist erledigt.
- Nicht festgeschriebene Buchungen zählen mit. Die Karte zeigt ihre Zahl nur als Hinweis.

### Häufige Fehler

- **Es liegt keine Überweisung in den Zahlungen.** Dann fehlt die IBAN des Finanzamts. Tragen Sie sie im Menü mit den drei Punkten unter „Einstellungen“ ein. Sie gilt für alle Mandanten dieses Finanzamts. Die laufende Zahlung überweisen Sie von Hand.
- **Das Finanzamt bucht ab, trotzdem entsteht eine Überweisung.** Stellen Sie dort auf „Finanzamt bucht ab“ um.
- **Die Steuerkonten weichen um Cent ab.** Der Vordruck rechnet mit vollen Euro. Der Unterschied ist Rundung.
- **Der Zeitraum steht auf „ungeklärt“.** Beim Senden kam keine Antwort. Klären Sie zuerst, ob die Meldung angekommen ist: [Ungeklärte Übermittlung](uebermitteln.md#ungeklaerte-uebermittlung-klaeren).

## Voranmeldung berichtigen

Wer nach der Abgabe noch in den Zeitraum bucht, ändert die Meldung. Der Zeitraum steht dann auf „geändert“.

1. Wählen Sie den Zeitraum in der Leiste. Eine Karte zeigt je Kennzahl „Abgegeben“, „Jetzt“ und „Unterschied“.
2. Prüfen Sie über die Kennzahl, welche Buchungen dazugekommen sind.
3. Klicken Sie auf „Berichtigen“ und geben Sie den Entwurf ab wie eine Voranmeldung.

Die berichtigte Meldung enthält alle Zahlen und ersetzt die erste ganz. Gebucht wird nur der Unterschied. „Alle Fassungen“ zeigt, was wann abgegeben wurde. Haben sich die Zahlen nicht geändert, lehnt das Programm die Berichtigung ab.

## Dauerfristverlängerung und Sondervorauszahlung

Mit Dauerfristverlängerung ist jede Voranmeldung einen Monat später fällig (§ 46 UStDV). Monatszahler beantragen sie mit der Sondervorauszahlung, Quartalszahler mit einem Antrag ohne Zahlung.

1. Bei monatlicher Abgabe schalten Sie in den [Stammdaten](/m/:id/stammdaten) „Dauerfristverlängerung“ ein. Danach zeigt [Umsatzsteuer](/m/:id/umsatzsteuer) die Karte zur Sondervorauszahlung.
2. Klicken Sie dort auf „Vorbereiten“ und geben Sie sie ab wie eine Voranmeldung. Fällig ist sie am 10. Februar.
3. Bei vierteljährlicher Abgabe öffnen Sie das Menü mit den drei Punkten und beantragen dort die Verlängerung für das Jahr.
4. Geben Sie den Entwurf ab. Später finden Sie ihn unter [Übermittlungen](/m/:id/uebermittlungen).
5. Schalten Sie danach in den Stammdaten „Dauerfristverlängerung“ ein. Das geschieht nicht von selbst, und ohne den Schalter bleiben die alten Fristen.

Die Sondervorauszahlung ist ein Elftel der Vorauszahlungen des Vorjahres (§ 47 UStDV). Solange das Vorjahr läuft, steht der Hinweis „Vorläufig, bis das Jahr vorbei ist.“ an der Karte. In der Voranmeldung Dezember zieht das Programm die abgegebene Sondervorauszahlung wieder ab (Kz 39).

### Häufige Fehler

- **„Wer monatlich anmeldet, beantragt die Dauerfristverlängerung mit der Sondervorauszahlung.“** Nutzen Sie die Karte auf der Seite Umsatzsteuer statt des Antrags.
- **Kz 39 ist im Dezember leer.** Die Sondervorauszahlung wurde nicht abgegeben oder nicht vermerkt. Holen Sie das nach.

## Rhythmus umstellen und Grenzen für Kleinunternehmer

Ab November prüft das Programm, ob der Mandant im nächsten Jahr anders melden muss (§ 18 Abs. 2 UStG). Dann steht oben ein Hinweis mit dem Knopf „Umstellen“. Frühere Jahre behalten ihren Rhythmus.

Bei Kleinunternehmern zeigt die Seite „Grenzen für Kleinunternehmer“ mit dem Umsatz des letzten und des laufenden Jahres. Muss ein Mandant ohne laufende Voranmeldung einmal melden, wählen Sie oben den Monat. Das kommt zum Beispiel bei Leistungen aus dem Ausland vor (§ 13b UStG).

## Zusammenfassende Meldung abgeben

Hier stehen Lieferungen und Leistungen an Unternehmen in anderen EU-Staaten. Die Zeilen kommen aus Buchungen mit den passenden Steuerschlüsseln und der USt-IdNr. des Kunden.

1. Öffnen Sie [Zusammenfassende Meldung](/m/:id/zm) und wählen Sie den Zeitraum.
2. Klären Sie Buchungen ohne gültige USt-IdNr. Die Nummer tragen Sie beim Kunden in den [Adressen](/m/:id/adressen) ein.
3. Klicken Sie auf „Nummern beim BZSt prüfen“, wenn unter „Bestätigt“ noch Nummern offen sind.
4. Vergleichen Sie rechts mit der Voranmeldung. Bis zu einem Euro je Kunde ist Rundung.
5. Klicken Sie auf „Vorbereiten“ und geben Sie die Meldung ab.
6. Ohne eingerichtetes ELSTER laden Sie „CSV für das BZSt“ und reichen die Datei im BZSt-Portal ein. Vermerken Sie die Abgabe danach mit „Von Hand übermittelt“.

Fällig ist die Meldung am 25. nach Ende des Zeitraums. Die Dauerfristverlängerung gilt hier nicht. Monat oder Vierteljahr stellen Sie im Menü unter „Einstellungen“ ein. Eine Berichtigung enthält nur die geänderten Zeilen. Eine Nullmeldung ist nicht nötig.

### Häufige Fehler

- **„Vorbereiten“ fehlt.** Es gibt noch Buchungen ohne gültige USt-IdNr. Die Karte darüber nennt den Grund je Buchung.
- **Die CSV-Datei gilt als abgegeben.** Das Laden der Datei ändert nichts am Stand. Erst der Vermerk erledigt die Frist.

## USt-IdNrn. der Kunden bestätigen

Ohne gültige Nummer des Kunden ist eine Lieferung in die EU nicht steuerfrei (§ 6a UStG). Das Programm fragt das BZSt und speichert jede Antwort als Nachweis.

1. Öffnen Sie bei der [Zusammenfassenden Meldung](/m/:id/zm?tab=nummern) den Reiter „USt-IdNrn. der Kunden“.
2. Klicken Sie auf „Offene Nummern prüfen“. Die Abfragen laufen im Hintergrund weiter, auch wenn Sie die Seite schließen.
3. Wählen Sie „Auffällig“. Klären Sie ungültige Nummern mit dem Kunden und berichtigen Sie sie in den Adressen.
4. Stellen Sie unter „Bestätigung erneuern“ ein, wie oft das Programm neu fragt.

Einen einzelnen Kunden prüfen Sie mit einem Klick auf seine Zeile. Die Nachweise eines Jahres laden Sie im Menü als PDF.

### Was das Programm dabei tut

- Es sendet dem BZSt die eigene USt-IdNr. sowie Nummer, Name und Anschrift des Kunden.
- Es stellt höchstens zehn Abfragen je Minute und nur zwischen 5 und 23 Uhr. Bleibt eine Antwort aus, versucht es das Programm nach drei Stunden wieder.
- Wird eine Nummer bei einer regelmäßigen Prüfung ungültig, bekommt die Kanzlei eine Mitteilung.

### Häufige Fehler

- **„Die eigene USt-IdNr. fehlt“.** Das BZSt antwortet nur Unternehmen mit eigener deutscher Nummer. Tragen Sie sie in den Stammdaten ein.
- **Eine deutsche Nummer fehlt in der Liste.** Das BZSt bestätigt nur Nummern anderer EU-Staaten (§ 18e UStG).

## One-Stop-Shop melden

Verkauft der Mandant an Privatkunden in anderen EU-Staaten, meldet er die fremde Steuer je Quartal beim BZSt. Das Programm rechnet die Meldung aus, senden kann es sie nicht.

1. Buchen Sie die Verkäufe auf 8320 (Waren) oder 8331 (elektronische Leistungen), im SKR04 auf 4320 oder 4331. Geben Sie Land und Steuersatz an.
2. Öffnen Sie [One-Stop-Shop](/m/:id/oss) und wählen Sie das Quartal.
3. Ergänzen Sie Buchungen ohne Land oder Steuersatz. „Zum Journal“ führt dorthin.
4. Laden Sie „CSV für das BZSt“ und reichen Sie die Datei im BZSt-Portal ein.
5. Klicken Sie auf „Als abgegeben vermerken“ und tragen Sie Tag und Referenznummer ein. Zurücknehmen lässt sich der Vermerk nicht.

Fällig ist die Meldung am letzten Tag des Folgemonats, auch an einem Wochenende. Mit dem Vermerk bucht das Programm die fremde Steuer vom Erlös auf das Steuerkonto. Die Überweisung an die Bundeskasse legt es nicht an. Spätere Änderungen stehen als Berichtigung in der nächsten offenen Meldung. Einfuhren über den One-Stop-Shop fehlen im Programm.

## Vorsteuer aufteilen und berichtigen

Hat ein Mandant steuerpflichtige und steuerfreie Umsätze, zieht er die Vorsteuer nur zum Teil ab.

1. Buchen Sie gemischte Eingangsrechnungen mit der Vorsteuer auf 1560 bis 1569, im SKR04 auf 1410 bis 1419.
2. Öffnen Sie [Vorsteuer aufteilen](/m/:id/vorsteuer) und wählen Sie „Bis einschließlich“.
3. Tragen Sie „Abziehbar in Prozent“ ein. Der Umsatzschlüssel steht als Vorschlag dabei. Er ist nur erlaubt, wenn es keinen genaueren Maßstab gibt (§ 15 Abs. 4 UStG).
4. Klicken Sie auf „Aufteilung buchen“.

Der Satz gilt für das ganze Jahr. Ändern Sie ihn später, berichtigt die nächste Buchung auch die Monate davor. Buchen Sie die Aufteilung, bevor Sie die Voranmeldung vorbereiten.

Der Reiter „Berichtigung § 15a“ überwacht Gebäude und Maschinen. Nehmen Sie das Wirtschaftsgut auf und tragen Sie jedes Jahr „Nutzung mit Vorsteuerabzug“ ein. „Buchen“ erfasst die Berichtigung, „Zurücknehmen“ löst sie wieder. Bis 1.000 € Vorsteuer oder bei kleinen Änderungen entfällt die Berichtigung (§ 44 UStDV).

## Umsatzsteuererklärung und Abgleich

Nach dem Jahresende fasst die Erklärung alle Voranmeldungen zusammen. Das Jahr wählen Sie auf der Seite selbst, nicht oben in der Leiste.

1. Öffnen Sie [Umsatzsteuererklärung](/m/:id/ust-erklaerung) und wählen Sie das Jahr.
2. Prüfen Sie „Abgleich mit Voranmeldungen“. Größere Differenzen sind hervorgehoben. Meist wurde nach der Abgabe noch gebucht.
3. Prüfen Sie „Erlöskonten“. Eine Differenz zeigt Erlöse, die ohne oder mit falschem Steuerschlüssel gebucht sind.
4. Ergänzen Sie im Reiter „Erklärung“, was nicht in den Büchern steht. Ein Klick auf eine Zeile ändert den Betrag, „Betrag ergänzen“ füllt eine leere.
5. Klicken Sie auf „Vorbereiten“ und geben Sie die Erklärung ab wie eine Voranmeldung.

Geänderte Beträge tragen das Zeichen „von Hand“. Sie bleiben erst erhalten, wenn Sie „Vorbereiten“ anklicken. „Verprobung“ druckt den Abgleich als PDF für die Akte.

### Häufige Fehler

- **„Vorbereiten“ fehlt.** Das Jahr läuft noch. Die Erklärung geht erst danach.
- **Für das Jahr gibt es keinen Vordruck.** Das Programm kennt die Vordrucke ab 2025. Ältere Jahre geben Sie in Mein ELSTER ab.
- **Die Abschlusszahlung ist nicht gebucht.** Nach der Jahreserklärung legt das Programm nur die Überweisung an. Die Buchung erfassen Sie selbst.

## Meldungen aller Mandanten im Monat

Diese Seite zeigt Voranmeldungen, Sondervorauszahlungen, Zusammenfassende Meldungen und One-Stop-Shop aller Mandanten für einen Monat.

1. Öffnen Sie [Umsatzsteuer aller Mandanten](/meldungen). Voreingestellt ist der letzte Monat.
2. Markieren Sie die Mandanten, die auf „bereit“ stehen, und klicken Sie oben auf den Knopf zum Vorbereiten.
3. Warten Sie, bis die Liste durchgelaufen ist. Sie nennt je Mandant den ersten Fehler.
4. Öffnen Sie auffällige Zeilen mit einem Klick und beheben Sie die Fehler beim Mandanten.
5. Markieren Sie die geprüften Meldungen und klicken Sie auf den Knopf zum Senden. Dafür muss ELSTER eingerichtet sein.

Ohne ELSTER geben Sie jede Meldung im Portal ab und vermerken sie in ihrer Zeile. Zusammenfassende Meldungen mehrerer Mandanten laden Sie im Menü als „ZM als Sammeldatei für das BZSt“. Auch danach vermerken Sie die Abgabe je Mandant.

Der Reiter „USt-IdNrn. der Kunden“ zeigt ungültige Nummern über alle Mandanten. Dort prüfen Sie offene Nummern in einem Zug. Den Rhythmus für alle legt die Administration fest.

### Häufige Fehler

- **Ein Mandant fehlt.** In seinen Stammdaten steht weder Monat noch Quartal für die Voranmeldung.
- **Eine Zeile lässt sich nicht markieren.** Der Zeitraum läuft noch, die Meldung ist abgegeben, oder es fehlen USt-IdNrn. One-Stop-Shop geht nur beim Mandanten.
- **„Senden geht noch nicht“.** Der Hinweis nennt, was bei ELSTER fehlt.

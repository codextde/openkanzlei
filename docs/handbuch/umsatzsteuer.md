---
group: Steuern und Abschluss
order: 200
pages:
  /m/:id/umsatzsteuer: voranmeldung-abgeben
  /m/:id/zm: zusammenfassende-meldung-abgeben
  /m/:id/oss: one-stop-shop-melden
  /m/:id/vorsteuer: vorsteuer-aufteilen-und-berichtigen
  /m/:id/ust-erklaerung: umsatzsteuererklaerung-und-abgleich
  /m/:id/differenzbesteuerung: gebrauchte-waren-mit-differenzbesteuerung-verkaufen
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

Bei Kleinunternehmern zeigt die Seite „Grenzen für Kleinunternehmer“ mit dem Umsatz des letzten und des laufenden Jahres. Was dazu gehört, regelt § 19 Abs. 2 UStG:

- **Zählt mit:** steuerpflichtige Umsätze, Ausfuhren und Lieferungen in die EU, Umsätze nach § 13b UStG und Verkäufe mit Differenzbesteuerung.
- **Zählt nicht:** Verkäufe von Anlagen, die meisten steuerfreien Umsätze wie Miete oder Heilbehandlung, Umsätze im Ausland, Entnahmen ohne Vorsteuerabzug und Bestandsänderungen.
- **Kommt darauf an:** Kredite, Wertpapiere, Versicherungen und Grundstücksverkäufe zählen nur als Hauptgeschäft. Buchen Sie sie dann auf das Konto 8160, im SKR04 auf 4160.

Bei Versteuerung nach Zahlungseingang zählen Umsätze mit Steuer, sobald sie bezahlt sind. Alle anderen zählen, sobald sie gebucht sind.

Muss ein Mandant ohne laufende Voranmeldung einmal melden, wählen Sie oben den Monat. Das kommt zum Beispiel bei Leistungen aus dem Ausland vor (§ 13b UStG).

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

1. Buchen Sie die Verkäufe auf 8320 (Waren) oder 8331 (elektronische Leistungen), im SKR04 auf 4320 oder 4331. Geben Sie Land und Steuersatz an. Ist der Tag der Lieferung ein anderer als der der Buchung, tragen Sie ihn als Leistungsdatum ein.
2. Öffnen Sie [One-Stop-Shop](/m/:id/oss) und wählen Sie das Quartal.
3. Ergänzen Sie Buchungen ohne Land oder Steuersatz. „Zum Journal“ führt dorthin.
4. Laden Sie „CSV für das BZSt“ und reichen Sie die Datei im BZSt-Portal ein.
5. Klicken Sie auf „Als abgegeben vermerken“ und tragen Sie Tag und Referenznummer ein. Zurücknehmen lässt sich der Vermerk nicht.

Fällig ist die Meldung am letzten Tag des Folgemonats, auch an einem Wochenende. Mit dem Vermerk bucht das Programm die fremde Steuer vom Erlös auf das Steuerkonto. Die Überweisung an die Bundeskasse legt es nicht an. Spätere Änderungen stehen als Berichtigung in der nächsten offenen Meldung.

Ein Verkauf zählt in dem Quartal, in dem geliefert wurde, nicht nach dem Datum der Rechnung. Bei Istversteuerung zählt für Lieferungen bis zum 31. Dezember 2026 der Zahlungseingang. Ab dem 1. Januar 2027 zählt auch dann die Lieferung (§ 13 Abs. 1 Nr. 1 Buchst. f und g UStG). Zieht ein Kunde Skonto ab, übernimmt das Programm Land, Steuersatz und Quartal aus der Rechnung.

Abschlagsrechnungen gibt es für Verkäufe im One-Stop-Shop nicht. Schreiben Sie eine Rechnung über den ganzen Preis mit dem Tag der Lieferung und ordnen Sie ihr die Zahlungen zu. Steht eine Anzahlung aus einer früheren Abschlagsrechnung in der falschen Meldung, nennt die Seite sie und sagt, was zu tun ist.

Steht oben „Rückgaben ohne Tag des Verkaufs“, tragen Sie in diesen Buchungen den Tag des Verkaufs als Leistungsdatum ein. Sonst mindert die Rückgabe das laufende Quartal statt des richtigen.

### Schwelle von 10.000 €

Bis 10.000 € netto im Vorjahr und im laufenden Jahr darf der Mandant Verkäufe an Privatkunden in anderen EU-Staaten mit deutscher Umsatzsteuer berechnen. Die Seite zeigt unter „Schwelle von 10.000 €“, wie weit das Jahr ist.

Ab dem 1. Januar 2027 steht die Regel in § 3f UStG und ist enger:

- **Wer zum One-Stop-Shop angemeldet ist, hat auf die Schwelle verzichtet.** Es gilt vom ersten Verkauf an die Steuer des Ziellandes, auch wenn wenig verkauft wird. Bis Ende 2026 war das nicht so.
- Es zählen nur elektronische Leistungen und Waren, die aus dem Land des eigenen Sitzes verschickt werden. Für Waren aus einem Lager in einem anderen EU-Staat gilt die Schwelle nicht.
- Auch wer in einem zweiten EU-Staat eine Betriebsstätte hat, kann sie nicht nutzen.

Klicken Sie unter „Registrierung“ auf „Registrierung eintragen“ und tragen Sie den Beginn der Anmeldung ein. Ist schon eine Meldung als abgegeben vermerkt, nimmt das Programm ihr Quartal als Beginn und lehnt einen späteren ab. Danach macht das Programm dies:

- Bei Rechnungen mit deutscher Steuer warnt es. Eine wiederkehrende Rechnung bleibt dann ein Entwurf.
- Abrechnungen von Marktplätzen schlägt es mit der Steuer des Ziellandes vor.
- Es erinnert auch an Quartale ohne Umsatz.

Eine Rückgabe folgt ihrem Verkauf: Ging er 2026 mit deutscher Steuer hinaus, geht sie so zurück. Kennt das Programm den Verkauf nicht, steht an der Zeile „Prüfen“.

**Kleinunternehmer.** § 19 UStG befreit nur Umsätze in Deutschland. Ist ein Kleinunternehmer zum One-Stop-Shop angemeldet, werden seine Verkäufe an Privatkunden in anderen EU-Staaten dort versteuert. Steuerfrei bleiben sie, wenn er auch in diesem Land als Kleinunternehmer befreit ist (§ 19a UStG). Das Programm warnt bei der Rechnung und fragt bei der Abrechnung eines Marktplatzes.

**Wer sich abmeldet,** trägt den letzten Tag unter „Gültig bis“ ein. Der Verzicht auf die Schwelle bindet für mindestens zwei Kalenderjahre (§ 3f Satz 3 UStG). Ob das auch nach einer Abmeldung gilt, lässt das Gesetz offen. Klären Sie es mit dem Finanzamt.

### Zu niedrige Meldungen bis Version 0.4.0

Bis Version 0.4.0 hat das Programm bei Rechnungen den Nettobetrag für den Preis mit Steuer gehalten. Es hat deshalb zu wenig ausländische Steuer gemeldet, bei 20 % ein Sechstel. Die Rechnungen an die Kunden waren richtig. Verkäufe, die Sie von Hand gebucht haben, betrifft das nicht.

1. Öffnen Sie [One-Stop-Shop](/m/:id/oss). Oben steht, wie viel fehlt, und unter „Falsch gemeldete Verkäufe“ jede Rechnung mit dem gemeldeten und dem richtigen Betrag.
2. Geben Sie die nächste Meldung ab wie immer. Der Unterschied steht darin unter „Berichtigungen früherer Quartale“ und in der CSV-Datei.
3. Zahlen Sie den Betrag mit dieser Meldung. Die alten Meldungen ändern Sie nicht (§ 18j Abs. 4 UStG).

In der Liste [aller Mandanten](/meldungen) steht der Hinweis bei der Meldung, die berichtigt. Auch in Kennzahl 45 der Voranmeldungen stand für solche Rechnungen zu wenig. Abgegebene Voranmeldungen bleiben, die Steuer ändert das nicht. Die Jahreserklärung enthält den richtigen Betrag, und der „Abgleich mit Voranmeldungen“ zeigt den Unterschied.

### Waren direkt aus einem Drittland (IOSS)

Der Reiter „Import (IOSS)“ ist für Waren, die von außerhalb der EU direkt an Privatkunden in der EU gehen (§ 18k UStG). Eine Sendung darf ohne Steuer höchstens 150 € wert sein. Verbrauchsteuerpflichtige Waren sind ausgeschlossen. Kleinunternehmer dürfen seit dem 1. Januar 2027 nicht mehr teilnehmen (§ 18k Abs. 1 Satz 4 UStG). Tragen Sie bei ihnen das Ende der Registrierung ein.

1. Klicken Sie auf „Registrierung eintragen“. Tragen Sie die IOSS-Nummer, den Beginn und, falls vorhanden, den Vertreter ein.
2. Buchen Sie die Verkäufe mit dem Schlüssel **51** auf 8320, im SKR04 auf 4320. Es zählt der Tag, an dem der Kunde die Zahlung zugesagt oder bezahlt hat, je nachdem, was früher war. In Ausgangsrechnungen wählen Sie unter „Umsatzsteuer“ den Import an Privatkunden in der EU und geben der Rechnung diesen Tag als Datum.
3. Geben Sie bei einer Rückgabe als Leistungsdatum den Tag des Verkaufs an. Dann berichtigt das Programm den Monat, in dem er gemeldet ist. Eine Rechnungskorrektur und ein Storno machen das von selbst.
4. Laden Sie nach dem Monat die CSV-Datei, reichen Sie sie im BZSt-Portal ein und vermerken Sie die Abgabe.

- Gemeldet wird jeden Monat bis zum letzten Tag des Folgemonats, auch ohne Umsatz. Für die Nullmeldung gibt es keine Datei, Sie geben sie im Portal ab.
- Lieferungen nach Deutschland gehören auch in diese Meldung und nicht in die Voranmeldung.
- Berichtigen lässt sich ein Monat drei Jahre lang, gerechnet ab dem Tag, an dem seine Meldung fällig war.
- Verkäufe in fremder Währung rechnet das Programm mit dem Kurs der Buchung um. Für den One-Stop-Shop gilt der Kurs der EZB vom letzten Tag des Zeitraums (§ 16 Abs. 6 UStG). Tragen Sie ihn in der Buchung ein.

### Unternehmen außerhalb der EU

Der Reiter „Nicht-EU-Regelung“ ist für Dienstleistungen von Unternehmen ohne Sitz und Betriebsstätte in der EU an Privatkunden (§ 18i UStG). Buchen Sie sie mit dem Schlüssel **52**. Gemeldet wird je Quartal, mit denselben Schritten wie oben.

## Vorsteuer aufteilen und berichtigen

Hat ein Mandant steuerpflichtige und steuerfreie Umsätze, zieht er die Vorsteuer nur zum Teil ab.

1. Buchen Sie gemischte Eingangsrechnungen mit der Vorsteuer auf 1560 bis 1569, im SKR04 auf 1410 bis 1419.
2. Öffnen Sie [Vorsteuer aufteilen](/m/:id/vorsteuer) und wählen Sie „Bis einschließlich“.
3. Tragen Sie „Abziehbar in Prozent“ ein. Der Umsatzschlüssel steht als Vorschlag dabei. Er ist nur erlaubt, wenn es keinen genaueren Maßstab gibt (§ 15 Abs. 4 UStG).
4. Klicken Sie auf „Aufteilung buchen“.

Der Satz gilt für das ganze Jahr. Ändern Sie ihn später, berichtigt die nächste Buchung auch die Monate davor. Buchen Sie die Aufteilung, bevor Sie die Voranmeldung vorbereiten.

Der Reiter „Berichtigung § 15a“ überwacht Gebäude und Maschinen. Nehmen Sie das Wirtschaftsgut auf und tragen Sie jedes Jahr „Nutzung mit Vorsteuerabzug“ ein. „Buchen“ erfasst die Berichtigung, „Zurücknehmen“ löst sie wieder. Bis 1.000 € Vorsteuer oder bei kleinen Änderungen entfällt die Berichtigung (§ 44 UStDV).

## Gebrauchte Waren mit Differenzbesteuerung verkaufen

Wer Gebrauchtwagen, Möbel, Kunst oder Antiquitäten ohne Umsatzsteuer einkauft, versteuert beim Verkauf nur die Differenz zum Einkaufspreis (§ 25a UStG). Das Programm führt dafür jedes Stück einzeln.

1. Öffnen Sie [Differenzbesteuerung](/m/:id/differenzbesteuerung). Sie finden die Seite auch bei der Umsatzsteuer im Menü mit den drei Punkten.
2. Klicken Sie auf „Ankauf eintragen“. Tragen Sie Gegenstand, Einkaufspreis und Verkäufer ein. Unter „Bezahlt“ wählen Sie Kasse, Bank oder einen Lieferanten. Haben Sie den Ankauf schon gebucht, wählen Sie „Ist schon gebucht“.
3. Liegt das Stück im Lager, wählen Sie bei „Im Lager als“ den Artikel. Der Bestand geht dann von selbst mit.
4. Beim Verkauf wählen Sie im Menü der Zeile „Rechnung schreiben“. In der Rechnung ist „Differenzbesteuerung (§ 25a UStG)“ schon gewählt. Ohne Rechnung aus dem Programm nehmen Sie „Verkauf ohne Rechnung eintragen“.
5. Unter „Ausgeben“ laden Sie die Aufzeichnungen nach § 25a Abs. 6 UStG als PDF oder CSV.

### Was das Programm dabei tut

- Es bucht den Einkauf ohne Vorsteuer. Den Verkauf bucht es auf 8193, die Differenz mit 19 % auf 8191, im SKR04 auf 4138 und 4136. In der Voranmeldung steht nur die Differenz (Kz 81).
- Auf der Rechnung steht keine Umsatzsteuer, sondern der Hinweis nach § 14a Abs. 6 UStG. Die E-Rechnung bekommt den passenden Code.
- Ein Verlust zählt mit 0. Er mindert die Steuer auf andere Stücke nicht.
- Eine Anzahlung versteuert es mit dem Zahlungseingang, mit ihrem Anteil an der Differenz. Dafür braucht es eine Rechnung über den ganzen Preis mit dem Tag der Lieferung. Eine Zahlung ohne Rechnung kann es nicht zuordnen.
- Ändern Sie zu einem Einkauf etwas, obwohl die Voranmeldung schon abgegeben ist, zählt der Unterschied heute. Ein nachgetragener Verkauf gehört in seinen Monat, dort ist die Voranmeldung zu berichtigen.
- Bei Istversteuerung entsteht die Steuer mit dem Zahlungseingang.
- Stornieren Sie die Rechnung, geht die Steuer zurück und das Stück ist wieder da.

### Sonderfälle

- **Gesamtdifferenz.** Für Stücke mit einem Einkaufspreis bis 750 € (bis 2024: 500 €) schalten Sie unter „Einstellungen“ die Gesamtdifferenz ein. Versteuert wird dann je Zeitraum die Summe der Verkäufe abzüglich der Einkäufe. Wechseln dürfen Sie nur zum Jahresbeginn. Kommt ein Stück erst im nächsten Jahr zurück, geht dann die Steuer des alten Jahres zurück (§ 17 UStG). Eine Ausfuhr bleibt steuerfrei, das Stück zählt dann nicht mit.
- **Verkauf mit normaler Umsatzsteuer.** Wählen Sie in der Rechnung „Inland“ und im Menü der Position „Stück aus der Differenzbesteuerung“. So verzichten Sie für dieses Stück (§ 25a Abs. 8 UStG). Eine steuerfreie Lieferung an ein Unternehmen in der EU geht nur auf diesem Weg, mit dem Fall „Lieferung an ein Unternehmen in der EU“. Mit der Gesamtdifferenz geht der Verzicht nicht.
- **Kunst mit kleinem oder unbekanntem Einkaufspreis.** Bis 750 € ohne Umsatzsteuer sind immer 30 % des Verkaufspreises zu versteuern (§ 25a Abs. 3 Satz 2 UStG). Das Programm rechnet von selbst so. Ist der Preis nicht zu ermitteln, schalten Sie beim Ankauf „Einkaufspreis lässt sich nicht ermitteln“ ein. Das müssen Sie belegen können. Für Sammlungsstücke und Antiquitäten gilt die Regel nicht.
- **Selbst eingeführte oder mit Umsatzsteuer gekaufte Kunst.** Dafür brauchen Sie die Erklärung an das Finanzamt. Halten Sie sie unter „Einstellungen“ fest.

Weichen Buchführung und Aufzeichnungen voneinander ab, steht oben ein Hinweis mit dem Unterschied. Meist wurde auf 8191 von Hand gebucht.

## Reisen mit der Marge versteuern

Reiseveranstalter und Vereine, die Hotel, Flug oder Bus bei anderen einkaufen, versteuern nur ihre Marge (§ 25 UStG). Jede Reise zählt für sich und in ihr jeder Kunde.

1. Öffnen Sie [Differenzbesteuerung](/m/:id/differenzbesteuerung?ansicht=reisen) und dort „Reisen (§ 25 UStG)“.
2. Klicken Sie auf „Neue Reise“. Tragen Sie Beginn, Ende und den geplanten Preis für alle Reisenden zusammen ein.
3. Öffnen Sie die Reise und erfassen Sie mit „Vorleistung“ jede eingekaufte Leistung mit dem geplanten Betrag. Liegt sie außerhalb der EU, geben Sie den Anteil an. Dieser Teil der Marge ist steuerfrei (§ 25 Abs. 2 UStG).
4. Klicken Sie auf „Rechnung schreiben“. Nehmen Sie eine Rechnung über den ganzen Reisepreis, keine Abschlagsrechnung. Bei jeder Position wählen Sie die Reise. Eine Versicherung gehört auf eine eigene Rechnung, sie fällt nicht unter die Margenbesteuerung.
5. Kommt die Rechnung des Leistungsträgers, öffnen Sie die Vorleistung und tragen Betrag, Datum und Zahlungsweg nach.

### Was das Programm dabei tut

- Eine Anzahlung versteuert es beim Zahlungseingang mit dem Anteil der geplanten Marge (§ 13 Abs. 1 Nr. 1 Buchst. a UStG).
- Nach dem Ende der Reise bucht es die Marge mit den bekannten Kosten. Kommt eine Rechnung später und der Monat ist schon gemeldet, zählt der Unterschied heute.
- Die Vorleistungen verteilt es nach Köpfen auf die Kunden. Was Sie nur für einen Kunden einkaufen, zum Beispiel ein Einzelzimmer oder einen eigenen Flug, zählt nur bei ihm. Zahlt einer weniger als seinen Anteil, ist seine Marge 0 und mindert die der anderen nicht (Abschnitt 25.3 Abs. 1 UStAE).
- Vorsteuer aus Vorleistungen bucht es nicht, sie ist nicht abziehbar (§ 25 Abs. 4 UStG).
- Wird eine bezahlte Buchung storniert, geht die Steuer erst mit der Rückzahlung zurück.
- Eigene Leistungen, etwa ein eigener Bus, versteuert es mit dem normalen Satz. Die Aufteilung stellen Sie bei der Reise ein. Auf der Rechnung steht diese Steuer nicht. Will ein Unternehmen sie als Vorsteuer abziehen, braucht es dafür eine eigene Rechnung.

Die Zahl der Personen ändern Sie in der Reise im Menü der Zeile unter „Reisende“. Ein Zuschlag wie das Einzelzimmer hat 0 Personen.

Gehört eine Vorleistung nur zu einem Kunden, wählen Sie ihn in der Vorleistung unter „Für wen“. Für jeden weiteren Kunden tragen Sie eine eigene Vorleistung ein. Die Marge jedes Kunden steht in der Reise, in den Aufzeichnungen als PDF und in der Datei „CSV je Kunde“.

Eine Gesamtmarge für alle Reisen ist seit 2022 nicht mehr erlaubt. Ein Verlust mindert keine andere Reise.

Buchen Sie Margen aus Reisen nicht von Hand auf 8191 oder 4136. Das Programm hält sie dann für Waren und trägt sie in der Jahreserklärung 2026 unter Kennzahl 310 ein statt unter 308. Die Steuer ist dieselbe.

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

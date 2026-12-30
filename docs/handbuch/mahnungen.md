---
group: Buchführung
order: 140
pages:
  /m/:id/op: wissen-wer-was-schuldet
  /m/:id/op/:account: zahlungen-und-rechnungen-ausgleichen
  /m/:id/mahnungen: mahnungen-erstellen
  /m/:id/wertberichtigung: forderungen-wertberichtigen
---

# Offene Posten und Mahnungen

Hier sehen Sie, wer noch zahlen muss und wem der Mandant Geld schuldet. Sie gleichen Zahlungen aus, mahnen Kunden und bewerten Forderungen zum Jahresende. Voraussetzung ist nur, dass Rechnungen und Zahlungen auf Debitoren und Kreditoren gebucht sind.

## Wissen, wer was schuldet

Jede Buchung auf einen Debitor oder Kreditor ist sofort ein offener Posten. Sie legen dafür nichts an.

1. Öffnen Sie [Offene Posten](/m/:id/op) und wählen Sie „Debitoren“ oder „Kreditoren“.
2. Prüfen Sie oben den „Stichtag“. Er steht auf dem Ende des gewählten Monats oder Jahres, aber nie in der Zukunft.
3. Lesen Sie die Spalten: Sie zeigen, seit wie vielen Tagen die Beträge fällig sind.
4. Klicken Sie auf eine Zeile. Sie sehen alle Posten des Kontos, die Mahnungen und wie lange der Kunde im Schnitt zu spät zahlt.
5. Klicken Sie dort auf einen Posten. Sie sehen Fälligkeit, Zahlungen, Mahnstufe und den Beleg.

Das Menü „Ausgeben“ enthält OPOS-Liste und Saldenliste als PDF und für Excel.

### Was das Programm dabei tut
- Eine Zahlung mit Rechnungsnummer gleicht genau diese Rechnung aus. Die Nummer darf im Belegfeld oder im Text stehen.
- Eine Zahlung ohne Nummer wird nur zugeordnet, wenn genau ein offener Posten genau diesen Betrag hat. Sonst bleibt sie als Guthaben stehen.
- Bei einer Teilzahlung bleibt der Rest offen. Eine Stornobuchung öffnet den Posten wieder.
- Die Fälligkeit kommt aus der Buchung, sonst aus den Adressdaten, sonst aus den Einstellungen der Mahnungen.
- Unter der Tabelle steht, ob die Posten mit den Konten der Buchführung übereinstimmen.

### Häufige Fehler
- **Das Programm meldet „Posten und Buchführung stimmen nicht überein“.** Klicken Sie auf „Posten neu abgleichen“. Es ergänzt fehlende Posten und sucht Ausgleiche.
- **Eine bezahlte Rechnung steht noch offen.** Dann fehlte die Nummer oder der Betrag weicht ab. Gleichen Sie den Posten von Hand aus.
- **Alte Rechnungen aus der Zeit vor der Übernahme fehlen.** Erfassen Sie sie als Anfangsbestand, siehe unten.

## Zahlungen und Rechnungen ausgleichen

Nötig, wenn eine Zahlung als Guthaben stehen bleibt oder der Betrag nicht genau passt.

1. Öffnen Sie das Konto über [Offene Posten](/m/:id/op) und klicken Sie auf „Ausgleichen“.
2. Prüfen Sie den Vorschlag. Das Programm wählt eine Zahlung und die Rechnung, die am besten passt. Ändern Sie die Häkchen, wenn nötig.
3. Lesen Sie unten die „Differenz“.
4. Bleibt etwas offen, wählen Sie, was damit geschieht. Die Möglichkeiten stehen in der Tabelle.
5. Prüfen Sie Buchungstag und Buchungsvorschau. Ein anderes Konto wählen Sie unter „Anderes Konto oder anderer Text“.
6. Klicken Sie auf „Ausgleichen“ oder, wenn eine Buchung dazugehört, auf „Ausgleichen und buchen“.

| Differenz | Auswahl | Was passiert |
|---|---|---|
| Zu wenig bezahlt | „Offen lassen“ | Der Rest bleibt offen, nichts wird gebucht. |
| Zu wenig bezahlt | „Skonto“ | Der Rest wird als Skonto gebucht, die Steuer wird berichtigt. |
| Kunde zahlt den Rest nicht mehr | „Ausbuchen“ | Der Rest wird als Forderungsverlust gebucht, die Steuer wird berichtigt. |
| Lieferant verlangt den Rest nicht mehr | „Nicht mehr geschuldet“ | Der Rest wird als Ertrag gebucht, die Vorsteuer wird berichtigt. |
| Zu viel bezahlt | „Guthaben stehen lassen“ | Das Guthaben bleibt auf dem Konto. |
| Kunde zahlt Zinsen oder Mahngebühr mit | „Zinsen und Gebühren“ | Der Mehrbetrag wird als Zinsertrag ohne Umsatzsteuer gebucht. |
| Kunde zahlt sonst zu viel | „Ertrag“ | Der Mehrbetrag wird mit dem Steuersatz der Rechnung gebucht. |
| Kunde zahlt eine ausgebuchte Rechnung doch noch | „Ertrag“ | Der Eingang wird mit dem Steuersatz der Rechnung als Ertrag aus abgeschriebenen Forderungen gebucht. |
| Zu viel an den Lieferanten bezahlt | „Aufwand“ | Der Mehrbetrag wird ohne Vorsteuer gebucht. |

Kommt gar kein Geld mehr, haken Sie nur die Rechnung an und wählen „Ausbuchen“.

Um einen Ausgleich aufzuheben, öffnen Sie den Posten und klicken bei der Zahlung auf „Ausgleich lösen“. Eine dazugehörige Differenzbuchung wird gelöscht. Ist sie festgeschrieben, wird sie storniert.

### Was das Programm dabei tut
- Versteuert der Mandant nach vereinnahmten Entgelten, wird mit dem Ausgleich die Umsatzsteuer fällig. Das Programm bucht sie zum Tag der Zahlung um. Lösen Sie den Ausgleich, geht sie zurück.
- Einen automatischen Ausgleich, den Sie gelöst haben, stellt das Programm nicht von selbst wieder her.

### Häufige Fehler
- **Der Knopf „Ausgleichen“ bleibt grau.** Sie haben nur eine Seite angehakt. Wählen Sie eine Rechnung und eine Zahlung oder Gutschrift.
- **Das Journal lehnt das Löschen einer Umsatzsteuerbuchung ab.** Sie gehört zu einem Ausgleich. Lösen Sie den Ausgleich beim Posten, dann verschwindet sie.

## Stundung, Mahnsperre und Kreditlimit eintragen

1. Öffnen Sie das Konto und klicken Sie auf den Posten.
2. Tragen Sie unter „Absprachen“ ein, was gilt. „Gestundet bis“ ersetzt die Fälligkeit. „Nicht mahnen“ nimmt nur diesen Posten aus.
3. Klicken Sie auf „Absprachen speichern“.

Für den ganzen Kunden wählen Sie im Menü des Kontos „Mahnsperre setzen“. Mit „Mahnsperre aufheben“ nehmen Sie sie zurück.

Unter „Limit und Zinssatz“ tragen Sie ein Kreditlimit ein. Darüber warnen die Liste, die Mahnungen und jede neue Rechnung. Gesperrt wird nichts. Dort legen Sie auch fest, ob der Kunde Unternehmen oder Verbraucher ist. Davon hängt der Verzugszins ab. Ohne Eintrag ordnet das Programm nach Name und USt-IdNr. ein.

## Mahnungen erstellen

Ein Mahnlauf schlägt alle Kunden vor, deren Rechnungen lange genug überfällig sind. Je Kunde entsteht ein Brief im Namen des Mandanten.

1. Buchen Sie zuerst die [Bank](/m/:id/bank) bis zum heutigen Tag. Sonst mahnen Sie Kunden, die schon bezahlt haben.
2. Öffnen Sie [Mahnungen](/m/:id/mahnungen) und prüfen Sie das „Briefdatum“.
3. Klicken Sie auf einen Kunden. Sie sehen die Rechnungen, Zinsen und Gebühren. „Brief ansehen“ zeigt das PDF.
4. Nehmen Sie das Häkchen bei Rechnungen weg, die nicht gemahnt werden sollen. Das gilt nur für diesen Lauf.
5. Nehmen Sie in der Liste das Häkchen bei Kunden weg, die keinen Brief bekommen sollen.
6. Klicken Sie oben rechts auf den Knopf zum Erstellen und bestätigen Sie mit „Erstellen“.
7. Sie landen im „Verlauf“. Öffnen Sie „Alle Briefe als eine PDF“ zum Drucken oder senden Sie die E-Mails.

### Was das Programm dabei tut
- Es legt die Briefe in den Dokumenten im Ordner Mahnungen ab und erhöht die Mahnstufen.
- Es verschickt beim Erstellen nichts. E-Mails gehen erst im „Verlauf“ hinaus, wenn Sie dort auf den Knopf zum Senden klicken. Das braucht einen Postausgang unter [E-Mail](/verwaltung/email) und eine Adresse beim Kunden.
- Es zieht Guthaben des Kunden im Brief ab. Der Brief hat die höchste Stufe aller Rechnungen darin.
- Es bucht Zinsen und Gebühren aus Mahnungen nicht. Zahlt der Kunde sie, wählen Sie beim Ausgleichen „Zinsen und Gebühren“.

### Häufige Fehler
- **Ein Kunde fehlt im Vorschlag.** Unter „Überfällig, aber nicht dabei“ steht der Grund, zum Beispiel eine Mahnsperre oder ein Betrag unter dem Mindestbetrag.
- **Der Lauf war falsch.** Klicken Sie im „Verlauf“ auf „Zurücknehmen“. Die Mahnstufen gehen zurück. Die Briefe bleiben abgelegt, verschickte E-Mails bleiben verschickt.
- **Das Zurücknehmen wird abgelehnt.** Dann baut ein späterer Lauf darauf auf. Nehmen Sie zuerst diesen zurück.

## Mahnstufen, Fristen und Gebühren einstellen

1. Öffnen Sie [Mahnungen](/m/:id/mahnungen) und dort „Einstellungen“.
2. Tragen Sie „Zahlungsziel in Tagen“ ein. Es gilt für Rechnungen ohne eigene Fälligkeit.
3. Legen Sie mit „Mahnen ab“ den Mindestbetrag fest.
4. Prüfen Sie je Stufe Betreff, Tage, Frist, Gebühr und Text. {summe} und {frist} füllt das Programm aus.
5. Schalten Sie „Verzugszinsen berechnen“ für die Stufen ein, die Zinsen nennen sollen.
6. Klicken Sie auf „Einstellungen speichern“.

- **Gebühr:** Sie gilt für alle Mahnungen zusammen, nicht je Brief. Verlangt der Mandant die Pauschale von 40 €, entfällt die Mahngebühr.
- **Zinsbeginn:** Üblich ist die erste Mahnung, bei Unternehmen spätestens 30 Tage nach Fälligkeit. Den Tag nach der Fälligkeit wählen Sie nur, wenn das im Vertrag steht.
- **Pauschale:** Sie gilt nur gegenüber Unternehmen, nicht gegenüber Verbrauchern.

## Zinsen abrechnen

Die Zinsabrechnung fordert Verzugszinsen in einem eigenen Schreiben, auch für Rechnungen, die verspätet bezahlt sind. Anders als die Zinsen in Mahnungen wird sie gebucht.

1. Öffnen Sie [Mahnungen](/m/:id/mahnungen) und dort „Zinsabrechnung“.
2. Prüfen Sie die Tage bei „Zinsen bis“ und „Zahlbar bis“. Setzen Sie bei Bedarf das Häkchen für die Pauschale.
3. Klicken Sie auf einen Kunden. Sie sehen je Rechnung Zeitraum, Tage und Zinssatz.
4. Wählen Sie die Kunden aus und klicken Sie auf den Knopf zum Erstellen.
5. Bestätigen Sie mit „Erstellen und buchen“.

### Was das Programm dabei tut
- Es legt je Kunde ein Schreiben mit eigener Nummer im Ordner Mahnungen ab. Verschickt wird nichts.
- Es bucht Zinsen und Pauschale ohne Umsatzsteuer an den Kunden. Der Betrag ist danach ein offener Posten.
- Abgerechnete Zeiträume schlägt es nicht noch einmal vor.

### Häufige Fehler
- **Ein Verbraucher fehlt.** Verbraucher kommen hier erst mit der ersten Mahnung in Verzug.
- **Das Stornieren wird abgelehnt.** Auf die Abrechnung ist schon Geld verbucht. Lösen Sie zuerst den Ausgleich in den offenen Posten.
- **Das Programm warnt wegen des Basiszinssatzes.** Er ist nur bis zu dem genannten Tag bekannt. Rechnen Sie höchstens bis dahin ab.

## An Inkasso oder Anwalt übergeben

1. Öffnen Sie [Mahnungen](/m/:id/mahnungen) und dort „Inkasso und Anwalt“.
2. Wählen Sie die Rechnungen. Vorausgewählt sind die mit der dritten Mahnung.
3. Laden Sie die Liste über „Ausgeben“ als PDF oder CSV herunter und schicken Sie sie selbst weiter.
4. Klicken Sie auf „Als übergeben vermerken“.

Das Programm schickt nichts an ein Inkassobüro. Vermerkte Rechnungen werden nicht mehr gemahnt, bleiben aber offen. „Vermerk entfernen“ hebt das auf.

## Saldenbestätigungen einholen

Zum Jahresabschluss fragen Sie Kunden und Lieferanten, ob der Saldo stimmt.

1. Öffnen Sie [Offene Posten](/m/:id/op). Wählen Sie Konten aus oder lassen Sie die Auswahl leer. Dann gilt es für alle Konten mit offenen Posten.
2. Wählen Sie im Menü neben „Ausgeben“ den Eintrag „Saldenbestätigungen schreiben“.
3. Prüfen Sie „Saldo zum“ und „Antwort bis“. Klicken Sie auf „Briefe erstellen“.
4. Wählen Sie in der Liste „Saldenbestätigungen“ die Zeilen aus und öffnen Sie die Briefe zum Drucken.
5. Kommt eine Antwort, klicken Sie auf die Zeile. Wählen Sie „Saldo stimmt“ oder „Saldo weicht ab“ und speichern Sie.
6. Legen Sie die unterschriebene Antwort als Datei dazu.

Nach Ablauf der Frist erinnern Sie mit dem Knopf oben rechts. Den Stand für die Arbeitspapiere holen Sie über „Ausgeben“.

### Was das Programm dabei tut
- Es legt die Briefe im Ordner Saldenbestätigungen ab. Den Versand übernehmen Sie.
- Bei einer Differenz sucht es Posten mit genau diesem Betrag.
- Für denselben Tag schreibt es einem Konto keinen zweiten Brief. Brauchen Sie einen neuen, öffnen Sie die Zeile und klicken Sie auf „Aus der Liste nehmen“.

### Häufige Fehler
- **„Bitte notieren, woher die Differenz kommt.“** Eine Differenz gilt erst als geklärt, wenn eine Bemerkung dabeisteht.
- **Eine Antwort ist beim falschen Konto eingetragen.** Öffnen Sie die Zeile und klicken Sie auf „Antwort zurücknehmen“.

## Kunde und Lieferant verrechnen

1. Wählen Sie unter [Offene Posten](/m/:id/op) im Menü neben „Ausgeben“ den Eintrag „Kunden mit Lieferanten verrechnen“.
2. Wählen Sie das Paar. Das Programm findet Partner mit gleicher USt-IdNr., Steuernummer, IBAN oder gleichem Namen.
3. Prüfen Sie Tag und Betrag. Möglich ist höchstens, was auf beiden Seiten offen ist.
4. Klicken Sie auf „Verrechnen“.

Die ältesten Posten werden zuerst ausgeglichen. Das Schreiben an den Partner öffnen Sie mit „Schreiben als PDF“. Verschicken müssen Sie es selbst.

## Offene Posten aus dem Altprogramm erfassen

1. Wählen Sie unter [Offene Posten](/m/:id/op) im Menü neben „Ausgeben“ den Eintrag „Anfangsbestand erfassen“.
2. Geben Sie Konto, Rechnungsnummer, Betrag, Rechnungsdatum und Fälligkeit ein. Eine neue Nummer legt das Konto an.
3. Klicken Sie auf „Posten buchen“.

Gebucht wird auf den ersten Tag des ersten Wirtschaftsjahres gegen die Saldenvorträge für Debitoren oder Kreditoren. Die Rechnung darf nicht jünger sein als dieser Tag. Versteuert der Mandant nach vereinnahmten Entgelten, geben Sie auch die enthaltene Umsatzsteuer an.

## Forderungen wertberichtigen

Zum Jahresende bewerten Sie Forderungen, die vielleicht nicht mehr bezahlt werden. Das geht nur bei Mandanten, die bilanzieren, und nur in einem offenen Jahr.

1. Wählen Sie oben das Jahr und öffnen Sie [Wertberichtigungen](/m/:id/wertberichtigung).
2. Prüfen Sie je Rechnung den „Vorschlag“. Er richtet sich nach Tagen, Mahnstufe und Übergabe an Inkasso.
3. Tragen Sie „Ausfall in %“ und eine Begründung ein oder klicken Sie auf „Vorschläge übernehmen“.
4. Prüfen Sie den Satz der Pauschalwertberichtigung. Er gilt für Forderungen ohne Einzelwertberichtigung.
5. Wählen Sie bei „Was gebucht wird“, ob die Buchung für Handels- und Steuerbilanz gilt oder nur für die Handelsbilanz.
6. Klicken Sie auf „Wertberichtigungen buchen“.

### Was das Programm dabei tut
- Es rechnet mit Nettobeträgen und speichert jede Eingabe beim Verlassen des Feldes.
- Es bucht am letzten Tag des Jahres nur den Unterschied zum schon gebuchten Stand. Sinkt der Bedarf, bucht es eine Auflösung.
- Es berichtigt die Umsatzsteuer nicht. Das geschieht erst, wenn Sie die Forderung ausbuchen.

### Häufige Fehler
- **Die Seite zeigt „Nur bei Bilanzierung“.** Der Mandant ermittelt den Gewinn mit der Einnahmenüberschussrechnung. Buchen Sie verlorene Forderungen unter Offene Posten aus.
- **Der Knopf zeigt „Ist gebucht“.** Der Stand stimmt schon. Buchen müssen Sie erst wieder, wenn sich Prozentsätze oder Forderungen ändern.

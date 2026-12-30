---
group: Buchführung
order: 120
pages:
  /m/:id/bank: umsaetze-buchen
  /m/:id/zahlungen: rechnungen-bezahlen
  /m/:id/bankkonten: bankkonto-anlegen
---

# Bank

Hier lesen Sie Kontoauszüge ein, buchen die Umsätze und gleichen offene Rechnungen aus. Unter [Zahlungen](/m/:id/zahlungen) entstehen Überweisungen und Lastschriften als Datei für die Bank. Sie brauchen dafür nur eine Auszugsdatei aus dem Onlinebanking.

## Kontoauszüge einlesen

1. Laden Sie im Onlinebanking die Umsätze herunter, am besten als CAMT. Auch MT940 und CSV gehen.
2. Öffnen Sie [Bank](/m/:id/bank) und klicken Sie auf „Auszüge einlesen“.
3. Ziehen Sie die Dateien in das Feld, auch mehrere oder als ZIP.
4. Ist das Konto neu, prüfen Sie Bezeichnung, Art und Sachkonto. Klicken Sie dann auf „Anlegen und einlesen“.
5. Lesen Sie die Meldung. Sie nennt neue, schon vorhandene und ausgelassene Umsätze.

Umsätze aus PayPal, Stripe und von Kreditkarten lesen Sie als CSV ein. Kennt das Programm die Spalten einer CSV-Datei nicht, ordnen Sie sie einmal zu. Es merkt sich die Zuordnung für alle Mandanten.

### Was das Programm dabei tut

- Es erkennt das Konto an der IBAN und legt keinen Umsatz doppelt an. Sie dürfen Zeiträume also überlappen lassen.
- Vorgemerkte Umsätze lässt es aus. Sie kommen mit dem nächsten Auszug.
- Die Datei legt es unter [Dokumente](/m/:id/dokumente) im Ordner Kontoauszüge ab. Gebucht wird beim Einlesen nichts.

### Häufige Fehler

- **Eine CSV-Datei landet beim falschen Konto.** Viele CSV-Dateien nennen keine IBAN. Das Programm nimmt dann das Konto, das auf der Seite gewählt ist. Wählen Sie es vor dem Einlesen. Einen falschen Auszug löschen Sie unter [Bankkonten](/m/:id/bankkonten).
- **Für eine CSV-Datei gibt es noch kein Konto.** Legen Sie das Bankkonto zuerst an.
- **Die Datei ist zu groß.** Laden Sie bei der Bank kürzere Zeiträume herunter.

## Alte Auszüge als Archiv einlesen

Auszüge mehrerer Konten und Jahre lesen Sie auf einmal ein, am einfachsten als ZIP mit CAMT, MT940 und PDF.

1. Öffnen Sie unter [Bankkonten](/m/:id/bankkonten) „Kontoauszüge“ und klicken Sie auf „Archiv einlesen“.
2. Wählen Sie die Datei. Das Programm zeigt, welche Konten darin stecken. Gespeichert ist noch nichts.
3. Prüfen Sie bei neuen Konten Bezeichnung, Art und Sachkonto. Konten, die Sie nicht brauchen, wählen Sie ab.
4. Tragen Sie ein, ab wann Umsätze zum Buchen angeboten werden, und klicken Sie auf „Einlesen“.

Ältere Umsätze liegen danach im Archiv. Sie finden sie unter [Bank](/m/:id/bank) bei „Archiv“, sie zählen aber nicht als offen. Das Kästchen-Symbol beim Auszug legt ihn ins Archiv oder bietet ihn wieder zum Buchen an. PDFs werden nur abgelegt, ihre Umsätze liest das Programm nicht.

## Umsätze buchen

Zu jedem Umsatz sucht das Programm einen Vorschlag. Daneben stehen der Grund und wie sicher er ist.

1. Öffnen Sie [Bank](/m/:id/bank) und wählen Sie Zeitraum und Konto.
2. Lesen Sie beim markierten Umsatz Gegenkonto und Grund.
3. Drücken Sie **Enter**, wenn der Vorschlag stimmt. Der nächste Umsatz ist dann markiert.
4. Drücken Sie sonst **Tab** und ändern Sie Gegenkonto, Steuer, Beleg, Text oder Skonto. **Enter** bucht.
5. Buchen Sie sichere Vorschläge zusammen über „Alle sicheren buchen“.

**Pfeil auf** und **Pfeil ab** wechseln den Umsatz, **Esc** verlässt die Felder. Der Knopf „Beleg“ hängt eine Rechnung oder Quittung an den Umsatz. Im Feld Beleg steht dagegen die Rechnungsnummer.

| Anzeige | Bedeutung |
|---|---|
| **sicher** | Rechnungsnummer oder Name und Betrag passen, oder eine Regel gilt. |
| **wahrscheinlich** | Es gibt einen guten Grund, aber etwas weicht ab. |
| **prüfen** | Nur ein Teil passt, zum Beispiel nur der Betrag. |

### Was das Programm dabei tut

- Es bucht in den Stapel „Bank“ des Monats. Festgeschrieben wird dabei nichts.
- Es sucht zuerst vorhandene Buchungen, dann die eigene Zahlungsliste, eigene Konten, offene Rechnungen und zuletzt Regeln.
- Umbuchungen zwischen eigenen Konten laufen über Geldtransit. Das gelingt, wenn beide Konten unter [Bankkonten](/m/:id/bankkonten) stehen.
- Es merkt sich das Gegenkonto je Geschäftspartner. Ab der zweiten gleichen Buchung gilt der Vorschlag als sicher. Ändern Sie das Konto, lernt es das neue.

### Häufige Fehler

- **Der Umsatz ist schon von Hand gebucht.** Buchen Sie ihn nicht noch einmal. Klicken Sie auf „Verknüpfen“, wenn das Programm die Buchung vorschlägt. Sonst wählen Sie im Menü „Mit vorhandener Buchung verknüpfen“.
- **Ein Umsatz gehört nicht in die Bücher.** Wählen Sie „Ohne Buchung ausblenden“. Die Bank weicht dann von der Buchhaltung ab, bis sich der Umsatz aufhebt.
- **Es fehlen Umsätze in der Liste.** Unten steht, wie viele vor dem gewählten Zeitraum offen sind. Wählen Sie oben das ganze Jahr.

## Offene Rechnungen ausgleichen

Zahlungen auf Rechnungen buchen Sie auf das Konto des Kunden oder Lieferanten, nicht auf Erlös oder Aufwand.

1. Prüfen Sie, ob der Vorschlag die richtige Rechnungsnummer nennt.
2. Fehlt der Vorschlag, wählen Sie den Debitor oder Kreditor als Gegenkonto. Tragen Sie im Feld Beleg die Rechnungsnummer ein.
3. Tragen Sie bei einem Abzug den Betrag im Feld Skonto ein.
4. Buchen Sie. Die Rechnung verschwindet aus den [offenen Posten](/m/:id/op).

- Eine Zahlung für mehrere Rechnungen teilt das Programm selbst auf, wenn die Summe passt.
- Eine Teilzahlung lässt den Rest der Rechnung offen.
- Eine Rücklastschrift öffnet die Rechnung wieder. Die Gebühr der Bank bucht es getrennt.
- Behält PayPal oder ein Kartenanbieter eine Gebühr ein, bucht es Rechnung und Gebühr zusammen.

## Fremde Währung

Eine Rechnung in Dollar steht mit dem Kurs ihres Tages in den Büchern. Beim Bezahlen ist der Kurs ein anderer. Das Programm schließt die Rechnung ganz und bucht den Rest als Kursgewinn oder Kursverlust.

1. Prüfen Sie beim Umsatz „Schließt die Rechnung mit“. Dort steht der Wert aus den Büchern, daneben die Kursdifferenz.
2. Fehlt der Vorschlag, wählen Sie Debitor oder Kreditor und im Menü „Rechnung in fremder Währung: Kursdifferenz“.

Ein Konto in fremder Währung legen Sie unter [Bankkonten](/m/:id/bankkonten) mit seiner Währung an. Seine Umsätze stehen in dieser Währung da und werden zum Kurs der EZB in Euro gebucht. Hat die Bank einen anderen Kurs genommen, ändern Sie „Betrag in Euro“. Unter „Währungen“ sehen Sie die Kurse und was in fremder Währung offen ist. Zum Jahresende rechnen die [Abschlussbuchungen](/m/:id/abschluss/buchungen) die Bestände um.

Rechnungen in fremder Währung bezahlen Sie im Onlinebanking als Auslandszahlung. SEPA-Dateien gehen nur in Euro. Kommt der Umsatz mit dem Auszug, findet er die Rechnung.

### Häufige Fehler

- **Das Programm bittet, den Betrag in Euro zu prüfen.** Er weicht mehr als 10 % vom Kurs der EZB ab. Meist ist ein Komma verrutscht.
- **Der Betrag in Euro ist leer.** Für den Tag fehlt der Kurs. Öffnen Sie unter [Bankkonten](/m/:id/bankkonten) „Währungen“ und klicken Sie auf „Kurse laden“. Führt die EZB die Währung nicht, tragen Sie den Betrag vom Kontoauszug ein.
- **Die Währung eines Kontos lässt sich nicht ändern.** Es hat schon Umsätze. Legen Sie ein zweites Konto mit der richtigen Währung an.

## Einen Umsatz aufteilen

1. Klicken Sie beim Umsatz auf das Plus am Ende der Zeile.
2. Tragen Sie Gegenkonto und Betrag für jeden Teil ein. Der letzte Teil nimmt den Rest auf.
3. Fügen Sie mit „Zeile hinzufügen“ weitere Teile an und buchen Sie.

Bleibt ein Betrag übrig, bucht das Programm nicht und zeigt den Rest rot an.

## Eine Bankbuchung zurücknehmen

1. Klicken Sie direkt nach dem Buchen in der Meldung auf „Rückgängig“.
2. Später wählen Sie „Gebucht“ und klicken beim Umsatz auf den Pfeil am Zeilenende.

Der Umsatz ist danach wieder offen. Eine offene Buchung löscht das Programm. Ist sie festgeschrieben, fragt es nach und bucht einen Storno.

## Prüfen, ob die Bank stimmt

Über der Liste stehen der Saldo der Bank und der Saldo der Buchhaltung. Bei „Stimmt überein“ ist nichts zu tun.

1. Klicken Sie auf „Erklären“, wenn ein Unterschied steht.
2. Buchen Sie zuerst alles unter „Umsätze ohne Buchung“.
3. Prüfen Sie „Buchungen ohne Umsatz“. Das sind doppelte Buchungen oder fehlende Auszüge.
4. Prüfen Sie bei „Anderer Anfangsbestand“ die Eröffnungsbuchung des Bankkontos.
5. Steht dort „Umsätze im Archiv“, sind ältere Umsätze nicht gebucht. Bieten Sie den Auszug unter [Bankkonten](/m/:id/bankkonten) wieder zum Buchen an, wenn sie in die Bücher gehören.

### Häufige Fehler

- **„Anfangsbestand fehlt“ steht statt des Saldos.** Die Datei nennt keinen Saldo. Tragen Sie beim [Bankkonto](/m/:id/bankkonten) unter „Bestand am Vorabend“ den Stand vor dem ersten Umsatz ein.
- **Ein Auszug fehlt.** Unter [Bankkonten](/m/:id/bankkonten) zeigt „Kontoauszüge“ jede Lücke. Lesen Sie den fehlenden Zeitraum ein.
- **Einem Auszug fehlen Umsätze.** Das Programm meldet es, wenn der Anfangsbestand und die gespeicherten Umsätze nicht den Endbestand ergeben. Löschen Sie den Auszug unter [Bankkonten](/m/:id/bankkonten) und lesen Sie seine Datei noch einmal ein.

## Bankkonto anlegen

1. Öffnen Sie [Bankkonten](/m/:id/bankkonten) und klicken Sie auf „Bankkonto“.
2. Tragen Sie Bezeichnung, Art, IBAN und Sachkonto ein. Jedes Bankkonto braucht ein eigenes Sachkonto.
3. Speichern Sie.

Fehlt ein Sachkonto, legen Sie es unter [Konten](/m/:id/konten) an und setzen dort „Bankkonto“. Ein Konto mit Umsätzen lässt sich nicht löschen. Schalten Sie bei ihm „Wird genutzt“ aus.

Mit „Anderkonto“ kennzeichnen Sie ein Konto mit fremdem Geld, zum Beispiel bei Anwälten. Seine Umsätze gleicht das Programm nicht mit Rechnungen ab. Es schlägt das Konto für Fremdgeld vor, und Sie prüfen jeden Umsatz selbst. Zahlungsdateien gehen von dort nicht hinaus, und in der Liquidität zählt das Geld nicht mit.

Unter „Kontoauszüge“ löschen Sie einen falschen Auszug. Das geht nur, solange kein Umsatz daraus gebucht ist.

## Regeln festlegen

Eine Regel sagt, wohin ein Umsatz gebucht wird. Gelernte Regeln entstehen beim Buchen, eigene schreiben Sie selbst.

1. Öffnen Sie unter [Bankkonten](/m/:id/bankkonten) „Regeln“ und klicken Sie auf „Regel“.
2. Füllen Sie unter „Wenn“ mindestens Name, Text oder IBAN aus. Alle ausgefüllten Merkmale müssen zutreffen.
3. Wählen Sie unter „Dann“ Gegenkonto, Steuer und Buchungstext und speichern Sie.

Eigene Regeln gehen gelernten vor. Eine offene Rechnung geht jeder Regel vor. Ist ein Vorschlag falsch gelernt, öffnen Sie die Regel und berichtigen oder löschen Sie sie.

## Rechnungen bezahlen

Der Weg hat vier Schritte: auswählen, freigeben, Datei erzeugen, bei der Bank hochladen.

1. Öffnen Sie [Zahlungen](/m/:id/zahlungen) und wählen Sie „Fällige Rechnungen“.
2. Prüfen Sie „Zahlen am“ und „Nächster Lauf“. Angekreuzt ist, was bis dahin fällig wird oder sein Skonto verliert.
3. Ändern Sie bei Bedarf den Zahlbetrag. Ein kleinerer Betrag ist eine Teilzahlung ohne Skonto.
4. Klicken Sie auf „In die Zahlungsliste“.
5. Prüfen Sie die Zahlungsliste und klicken Sie auf „Freigeben“. Ohne Auswahl gilt der Knopf für die ganze Liste.
6. Klicken Sie auf „Datei für die Bank“, wählen Sie das Konto und dann „Datei erstellen“.
7. Laden Sie jede Datei herunter, im Onlinebanking hoch und geben Sie sie dort frei.

Eine einzelne Zahlung erfassen Sie über „Überweisung“. Dort steht auch ein GiroCode für die App der Bank. Zahlen Sie damit, löschen Sie die Zahlung aus der Liste, sonst geht sie doppelt hinaus.

### Was das Programm dabei tut

- An die Bank geht ohne EBICS nichts von selbst. Erst Ihre Freigabe bei der Bank löst die Zahlung aus.
- Es prüft IBAN, Name und doppelte Beträge und warnt, wenn die IBAN von den Stammdaten abweicht.
- Aus einer Liste können mehrere Dateien entstehen. Löhne stehen immer in einer eigenen, ebenso Lastschriften.
- Eine geänderte Zahlung verliert ihre Freigabe.
- Die Rechnung bleibt offen, bis der Umsatz auf dem Kontoauszug steht. Dort ist er als Vorschlag schon zugeordnet.
- Ein zu früher Termin rückt auf den nächsten möglichen Banktag.

In den Einstellungen oben rechts schalten Sie „Vier Augen“ ein. Dann gibt niemand seine eigenen Zahlungen frei. Ausschalten kann das nur die Kanzleileitung. Unter „Buchen“ wählen Sie, ob schon die Datei gegen Geldtransit gebucht wird.

### Häufige Fehler

- **„IBAN fehlt“ steht beim Lieferanten.** Klicken Sie darauf und tragen Sie die IBAN in der Adresse ein.
- **Die IBAN weicht von den Stammdaten ab.** Fragen Sie beim Empfänger telefonisch nach. Nehmen Sie dafür eine Nummer, die Sie schon kennen, nicht die auf der Rechnung.
- **Der Knopf „Freigeben“ fehlt.** Dafür brauchen Sie das volle Recht bei Bank und Zahlungen. Rechte vergibt die [Verwaltung](/verwaltung/personen).
- **Löhne erscheinen nur als Summe.** Namen und Beträge sieht nur, wer das Recht für Lohn hat. Ohne dieses Recht erzeugen Sie die Datei in der Karte „Löhne und Abgaben“, sobald jemand die Löhne freigegeben hat. Herunterladen muss sie jemand mit dem Recht.

## Zahlungen vom Mandanten freigeben lassen

1. Wählen Sie in der Zahlungsliste im Menü „Vom Mandanten freigeben lassen“.
2. Warten Sie auf die Antwort. Bis dahin steht „beim Mandanten“ in der Liste.
3. Erzeugen Sie nach der Freigabe die Datei für die Bank.

Der Mandant bekommt die Liste als PDF in seinem Zugang. Ändern Sie danach eine der Zahlungen, zieht das Programm die ganze Anfrage zurück. Löhne gehen in einer eigenen Anfrage an die Personen, die Lohn lesen dürfen.

Fehlt der Menüpunkt, darf beim Mandanten niemand freigeben. Öffnen Sie die Person unter [Personen und Rechte](/verwaltung/personen) und schalten Sie „Darf freigeben“ ein. Mehr dazu steht unter [Mit Mandanten zusammenarbeiten](portal.md).

## Zahlungsdateien ansehen und zurücknehmen

„Dateien für die Bank“ zeigt jede erzeugte Datei mit Stand und Zahlungen.

- „Begleitzettel“ druckt die Liste zum Unterschreiben.
- „Zurücknehmen“ öffnet alle Zahlungen der Datei wieder. Laden Sie die Datei dann nicht mehr hoch. Ist sie schon bei der Bank, löschen Sie den Auftrag auch dort.
- „Abgelehnt“ holt eine einzelne Zahlung zurück, die die Bank nicht ausgeführt hat.
- Liefert die Bank ein Statusprotokoll als XML, lesen Sie es unter [Bank](/m/:id/bank) wie einen Auszug ein. Abgelehnte Zahlungen kommen dann selbst zurück in die Liste.

## Lastschriften einziehen

Sie brauchen eine Gläubiger-Identifikationsnummer in den [Stammdaten](/m/:id/stammdaten) und ein unterschriebenes Mandat des Kunden.

1. Öffnen Sie unter [Zahlungen](/m/:id/zahlungen) „Mandate“ und klicken Sie auf „Mandat anlegen“.
2. Wählen Sie Kunde, IBAN, Mandatsreferenz, Datum und Art. „Zum Unterschreiben“ druckt das Formular.
3. Wählen Sie unter „Fällige Rechnungen“ „Von Kunden einziehen“ und übernehmen Sie die Rechnungen.
4. Öffnen Sie in der Zahlungsliste die Lastschrift. Laden Sie die „Vorabankündigung“ und schicken Sie sie dem Kunden selbst.
5. Geben Sie frei und erzeugen Sie die Datei wie bei Überweisungen.

### Häufige Fehler

- **Der Kunde fehlt unter „Von Kunden einziehen“.** Er hat kein Mandat. Legen Sie es zuerst an.
- **Das Mandat ist ungültig.** Nach 36 Monaten ohne Einzug erlischt es. Lassen Sie den Kunden ein neues unterschreiben.

## Rückgaben bearbeiten

Kommt eine Lastschrift oder Überweisung zurück, steht sie unter [Zahlungen](/m/:id/zahlungen) bei „Rückgaben“, mit dem Grund der Bank und dem nächsten Schritt. Das Programm liest sie aus dem Kontoauszug oder dem Statusprotokoll der Bank.

1. Buchen Sie zuerst den Umsatz unter [Bank](/m/:id/bank). Die Rechnung ist dann wieder offen.
2. Klären Sie mit dem Zahler, woran es lag, und berichtigen Sie IBAN oder Mandat.
3. Öffnen Sie die Rückgabe und klicken Sie auf „Erneut einziehen“. Der neue Einzug steht in der Zahlungsliste.
4. Geben Sie den neuen Einzug frei und erzeugen Sie eine Datei. Die Gebühr der Bank ist nicht enthalten.
5. Ist nichts mehr zu tun, klicken Sie auf „Erledigt“.

Hat die Bank eine Zahlung gar nicht ausgeführt, steht sie wieder in der Zahlungsliste. Dort berichtigen Sie sie. „Ausgeben“ schreibt alle Rückgaben in eine CSV-Datei. Eine Lastschrift, die schon bei der Bank liegt, ruft das Programm nicht zurück. Das geht nur bei der Bank.

### Häufige Fehler

- **„Erneut einziehen“ fehlt.** Die Rückgabe ist noch nicht gebucht oder das Mandat gilt nicht mehr. Bei Überweisungen gibt es den Knopf nicht.
- **Der neue Einzug wird abgelehnt.** Die Rechnung ist inzwischen ganz oder teilweise bezahlt. Ziehen Sie den Rest unter „Fällige Rechnungen“ ein.

## Direkt mit der Bank verbinden

Mit EBICS holt das Programm die Auszüge täglich selbst ab und reicht Zahlungsdateien ein. Der Mandant braucht dafür einen EBICS-Vertrag mit seiner Bank. Die Verbindung ist mit einer nachgestellten Bank geprüft, noch nicht mit einer echten. Fragen Sie nach einem Testzugang und beginnen Sie mit einem kleinen Betrag.

1. Öffnen Sie unter [Bankkonten](/m/:id/bankkonten) „Direkt zur Bank“ und klicken Sie auf „Bankzugang anlegen“.
2. Tragen Sie Adresse, Host-ID, Kunden-ID und Teilnehmer-ID aus dem Schreiben der Bank ein.
3. Klicken Sie auf „Schlüssel übertragen“.
4. Laden Sie „Brief als PDF“, lassen Sie ihn unterschreiben und schicken Sie ihn an die Bank.
5. Klicken Sie nach der Freischaltung auf „Die Bank hat freigeschaltet“.
6. Vergleichen Sie die Hashwerte mit dem Schreiben der Bank und bestätigen Sie mit „Stimmt überein“.

Danach steht bei jeder Zahlungsdatei ein Knopf zum Senden. Mit „Zahlungen nur einreichen“ geben Sie den Auftrag weiter bei der Bank frei. Ist der Schalter aus, führt die Bank ihn ohne weitere Freigabe aus.

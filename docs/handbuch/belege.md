---
group: Buchführung
order: 110
pages:
  /m/:id/belege: belege-hochladen
  /m/:id/belege/:id: einen-beleg-pruefen-und-buchen
  /m/:id/rechnungsfreigabe: rechnungen-freigeben-lassen
  /m/:id/fehlende-belege: fehlende-belege-anfordern
  /m/:id/dokumente: dokumente-ablegen-und-finden
  /dokumente: in-allen-mandanten-suchen
---

# Belege

Rechnungen und Quittungen kommen in den Eingang, werden dort gelesen und mit einem Buchungsvorschlag versehen. Sie prüfen den Vorschlag und buchen mit einem Klick. Alles andere, zum Beispiel Verträge und Bescheide, liegt unter [Dokumente](/m/:id/dokumente).

## Belege hochladen

1. Öffnen Sie [Belege](/m/:id/belege).
2. Ziehen Sie die Dateien in das Feld oben, fügen Sie sie aus der Zwischenablage ein oder klicken Sie darauf und wählen Sie sie aus.
3. Auf dem Telefon tippen Sie auf „Fotografieren“.
4. Warten Sie, bis „wird gelesen“ verschwindet. Danach zeigt die Liste Betrag, Konto und Stand.

Möglich sind PDF, Fotos, E-Rechnungen, gespeicherte E-Mails (EML, auch MSG aus Outlook) und ZIP-Dateien. Das Programm packt ZIP-Dateien und E-Mails aus und legt jeden Anhang einzeln ab. Auch der Mandant kann über seinen eigenen Zugang hochladen und fotografieren.

### Was das Programm dabei tut

- Gelesen wird auf dem eigenen Server. Eine KI hilft nur bei unsicheren Belegen und nur, wenn sie unter [KI](/verwaltung/ki) eingerichtet ist.
- Dieselbe Datei legt es kein zweites Mal an. Es meldet dann „Dieses Dokument ist schon da.“
- Ob eine Rechnung eingeht oder ausgeht, erkennt es an der Stellung der Anschriften, an Steuernummer, USt-IdNr. und IBAN des Mandanten und an Angaben wie „Rechnung an“. Widersprechen sich die Zeichen, fragt es.
- Eine Quittung gilt als Ausgabe, außer der Mandant ist selbst der Laden.
- Tabellen und Textdateien liest es nicht. Sie stehen mit dem Stand „zuordnen“ im Eingang, bis Sie sie ablegen.
- Alles, was der Mandant schickt, kommt in denselben Eingang: aus der Seite „Belege“, aus Nachrichten, aus Antworten auf Ihre Fragen und aus der gemeinsamen Ablage. Im Beleg steht, wozu er geschickt wurde. Unterlagen zur Steuererklärung liegen bei der Erklärung, Bescheinigungen von Mitarbeitern bei der Person.

### Häufige Fehler

- **Ein HEIC-Foto wird abgelehnt.** Speichern Sie es als JPEG und laden Sie es noch einmal hoch.
- **Der Stand ist „nicht lesbar“.** Die Datei ist beschädigt, unscharf oder mit Passwort geschützt. Öffnen Sie den Beleg und tragen Sie die Angaben von Hand ein.
- **Der Stand ist „zuordnen“.** Das Programm hält das Dokument nicht für eine Rechnung oder Quittung. Wählen Sie die richtige Art oder klicken Sie auf „Ablegen“.

## Belege aus einem E-Mail-Postfach holen

Jeder Mandant kann ein eigenes Postfach haben, zum Beispiel für Rechnungen seiner Lieferanten.

1. Öffnen Sie unter [Belege](/m/:id/belege) das Menü oben rechts und wählen Sie „E-Mail-Postfach verbinden“.
2. Tragen Sie Server, Benutzername, Passwort und Ordner ein.
3. Klicken Sie auf „Prüfen und speichern“. Das Programm meldet sich dabei probeweise an.

### Was das Programm dabei tut

- Es holt alle zehn Minuten die ungelesenen E-Mails und markiert sie als gelesen. Gelöscht wird im Postfach nichts.
- Eine E-Mail ohne Anhang legt es nur dann in den Eingang, wenn sie von der Adresse des Mandanten, eines Ansprechpartners oder einer Person mit Zugang kommt. Alle anderen speichert es nicht, sie gelten im Postfach aber als gelesen. Nehmen Sie deshalb ein eigenes Postfach oder einen eigenen Ordner für Belege.
- Der Mailserver darf im Internet oder im Netz der Kanzlei stehen, aber nicht auf dem Rechner, auf dem OpenKanzlei läuft.

### Häufige Fehler

- **Gmail nimmt das Passwort nicht an.** Gmail verlangt ein App-Passwort.
- **Microsoft 365 lässt keine Anmeldung zu.** Dort gibt es keinen Zugang mit Passwort mehr. Richten Sie eine Weiterleitung an ein anderes Postfach ein.
- **„Das Postfach lässt sich nicht abrufen“ steht über der Liste.** Öffnen Sie das Postfach und prüfen Sie Passwort und Ordner.

## Stand und Ampel verstehen

Der Stand sagt, ob Sie den Beleg ohne Nacharbeit buchen können. Die Spalte „Hinweis“ nennt den Grund.

| Stand | Bedeutung |
|---|---|
| **bereit** | Alles ist sicher gelesen, das Konto stammt aus früheren Buchungen oder den Stammdaten. |
| **prüfen** | Der Beleg lässt sich buchen, aber etwas ist unsicher oder neu. |
| **klären** | Etwas fehlt oder spricht gegen die Buchung. |
| **in Freigabe** | Jemand muss die Rechnung noch freigeben. |
| **abgelehnt** | Die Freigabe wurde verweigert. |
| **gebucht** | Die Buchung ist mit dem Beleg verbunden. |

Häufige Gründe für **prüfen**: Der Lieferant bekommt ein neues Konto, das Konto ist nur vermutet oder ein Feld ist unsicher gelesen. Häufige Gründe für **klären**: Betrag oder Datum fehlen, das Wirtschaftsjahr ist geschlossen, der Beleg liegt doppelt vor oder es ist nicht klar, wer die Rechnung geschrieben hat.

„Zu prüfen“ zeigt alles, was nicht bereit ist, dazu Belege mit einer Frage des Mandanten.

## Einen Beleg prüfen und buchen

1. Klicken Sie in der Liste auf den Beleg. Links steht das Bild, rechts stehen die Angaben.
2. Lesen Sie die Hinweise oben rechts.
3. Prüfen Sie orange umrandete Felder. Das Bild markiert die gelesene Stelle. Berichtigen Sie den Wert oder klicken Sie auf „Stimmt so“.
4. Prüfen Sie im Buchungsvorschlag unter dem Betrag Konto, Steuer, Betrag und Text. „Aufteilen“ fügt eine weitere Zeile an.
5. Klicken Sie auf „Buchen“ oder drücken Sie **Strg + Enter**. Der nächste Beleg öffnet sich.

Steht der Zeiger in keinem Feld, bucht auch **Enter** allein. **Pfeil auf** und **Pfeil ab** blättern, **Esc** führt zur Liste. Angaben speichert das Programm, sobald Sie ein Feld verlassen.

### Was das Programm dabei tut

- Es bucht gegen das Konto des Lieferanten oder Kunden, mit dem Belegdatum, in den Stapel „Belege“ des Monats. Festgeschrieben wird dabei nichts.
- Bleibt das Gegenkonto leer, legt es Kreditor oder Debitor mit der gelesenen Anschrift und Bankverbindung an.
- Quittungen bucht es gegen die Kasse, Kartenzahlungen gegen Geldtransit.
- Es merkt sich Konto und Steuerschlüssel je Lieferant. Der nächste Beleg bekommt denselben Vorschlag.
- Rechnungen in fremder Währung rechnet es mit dem Referenzkurs der EZB vom Rechnungsdatum um. Die Buchung enthält Euro, Fremdbetrag und Kurs.
- Für die Umsatzsteuer gelten die Monatskurse des Finanzministeriums, Tageskurse nur mit Erlaubnis des Finanzamts (§ 16 Abs. 6 UStG). Ändern Sie dafür das Feld mit dem Kurs.

### Häufige Fehler

- **„Schon gebucht?“ erscheint unter dem Vorschlag.** Es gibt eine Buchung mit gleicher Nummer oder gleichem Betrag. Klicken Sie auf „Verbinden“, statt noch einmal zu buchen.
- **„Dieser Beleg liegt schon einmal vor.“** Nummer, Betrag und Aussteller stimmen mit einem anderen Beleg überein. Klicken Sie auf „Als doppelt löschen“. Sind es wirklich zwei Belege, buchen Sie trotzdem.
- **„Zu diesem Tag liegt kein Kurs der EZB vor. Bitte eintragen.“** Der Beleg ist in fremder Währung und der Kurs fehlt. Tragen Sie ihn selbst ein, zum Beispiel von der Abrechnung der Bank.
- **„Es ist nicht klar, ob der Mandant die Rechnung geschrieben oder bekommen hat.“** Klicken Sie unter „Art“ auf „Stimmt so“ oder wählen Sie die andere Art. Hinterlegen Sie Anschrift, Steuernummer und Bankkonten des Mandanten, dann fragt das Programm seltener.
- **Es ist nicht klar, was eine Gutschrift bedeutet.** Berichtigt der Lieferant eine Rechnung, bleibt es beim Rechnungseingang. Rechnet der Kunde eine Leistung des Mandanten ab (§ 14 Abs. 2 UStG), wählen Sie „Rechnungsausgang“. Das Vorzeichen des Betrags dreht das Programm dabei um.
- **Die Bankverbindung weicht von der hinterlegten ab.** Fragen Sie beim Lieferanten unter einer bekannten Nummer nach, bevor Sie zahlen.
- **Die Felder lassen sich nicht ändern.** Der Beleg ist gebucht oder in der Freigabe. Nehmen Sie zuerst die Buchung oder die Freigabe zurück.

## Viele Belege auf einmal buchen

1. Öffnen Sie „Eingang“ und klicken Sie oben auf den Knopf zum Buchen der bereiten Belege.
2. Kreuzen Sie vorher einzelne Belege an, wenn Sie nur diese buchen wollen.
3. Klicken Sie in der Meldung auf „Rückgängig“, wenn etwas nicht stimmt.

Gebucht werden nur Belege mit dem Stand **bereit**, auch wenn Sie andere ankreuzen. Lesen Sie die Liste trotzdem durch. Ein fehlendes Leistungsdatum zeigt erst die Seite des Belegs.

## Eine Belegbuchung zurücknehmen

1. Öffnen Sie den Beleg unter „Gebucht“ und klicken Sie auf „Buchung zurücknehmen“.
2. Berichtigen Sie die Angaben und buchen Sie neu.

Eine offene Buchung löscht das Programm. Eine festgeschriebene storniert es. Stammt die Buchung aus Bank oder Kasse, löst es nur die Verbindung. Der Beleg liegt danach wieder im Eingang.

## E-Rechnungen prüfen

XRechnungen und ZUGFeRD-Rechnungen erkennt das Programm selbst. Es liest sie nicht als Bild, sondern übernimmt die Daten aus der Datei.

1. Öffnen Sie den Beleg und wechseln Sie zwischen „Bild“ und „Rechnungsdaten“.
2. Vergleichen Sie beides. Rechtlich zählen die Daten.
3. Lesen Sie die Prüfung der Pflichtangaben. Bei „Vorsteuerabzug gefährdet“ fordern Sie eine berichtigte Rechnung an.
4. Lesen Sie den Prüfbericht darunter. Er nennt jeden Verstoß gegen die Regeln der Norm EN 16931 und der XRechnung.
5. Laden Sie die Daten im Menü über „XML herunterladen“, wenn Sie sie brauchen.

Geprüft werden die Pflichtangaben nach § 14 UStG, die Summen und die Regeln der Norm. Ein Verstoß gegen die Norm verhindert das Buchen nicht. Einen Empfang über das Peppol-Netz gibt es nicht. Laden Sie die Datei hoch oder nutzen Sie das Postfach.

## Den Mandanten zu einem Beleg fragen

1. Öffnen Sie im Beleg „Frage oder Notiz“ und schreiben Sie Ihre Frage.
2. Klicken Sie auf „Fragen“. Der Mandant bekommt eine Mitteilung und antwortet bei diesem Beleg.
3. Schreiben Sie Internes mit „Als Notiz“. Das sieht nur die Kanzlei.
4. Klicken Sie auf „Frage erledigt“, wenn sich die Sache anders geklärt hat.

Fragt der Mandant, steht „Frage“ in der Liste. Beim Buchen schließt das Programm offene Fragen selbst.

Im Menü der Belegseite legen Sie unter „Mitarbeit des Mandanten“ fest, wie viel er selbst tut. Er lädt nur hoch, ergänzt auch Angaben oder schlägt zusätzlich ein Konto vor. Gebucht wird immer in der Kanzlei. Was er anders angibt als gelesen, steht beim Beleg als Hinweis.

## Rechnungen freigeben lassen

Mit der Freigabe entscheiden bestimmte Personen, welche Eingangsrechnungen gebucht und bezahlt werden. Das können Personen der Kanzlei und des Mandanten sein.

1. Öffnen Sie [Rechnungsfreigabe](/m/:id/rechnungsfreigabe) und klicken Sie auf „Einrichten“.
2. Schalten Sie „Freigabe verwenden“ ein.
3. Geben Sie je Stufe Name, Betragsgrenze und Personen an. „Vier Augen“ verlangt zwei Freigaben.
4. Legen Sie weitere Stufen für höhere Beträge an und speichern Sie.
5. Geben Sie eine Rechnung im Beleg mit „Zur Freigabe geben“ weiter.
6. Wer gefragt ist, findet sie unter „Wartet auf Sie“ und klickt auf „Freigeben“ oder „Ablehnen“.

### Was das Programm dabei tut

- Alle Stufen, deren Grenze erreicht ist, entscheiden nacheinander. Die erste Ablehnung beendet die Runde.
- Mit „Ohne Freigabe nicht buchen“ sperrt es das Buchen bis zur letzten Freigabe.
- Mit „Sicher gelesene Rechnungen gleich vorlegen“ startet es die Freigabe selbst.
- Nach drei Tagen ohne Antwort erinnert es die Person mit einer Mitteilung im Programm, danach alle drei Tage wieder.

Ist jemand nicht da, klicken Sie auf „Vertretung“ und dann auf „Vertretung eintragen“. Wählen Sie, wer fehlt, wer vertritt und von wann bis wann. In dieser Zeit entscheidet die Vertretung über Freigaben und Umläufe. In der Kanzlei bekommt sie morgens auch die Mitteilung über die fälligen Fristen. Der Verlauf nennt beide Namen.

### Häufige Fehler

- **Die Ablehnung lässt sich nicht absenden.** Die Bemerkung fehlt. Sie ist dabei Pflicht.
- **Eine abgelehnte Rechnung liegt im Eingang.** Klären Sie den Grund und klicken Sie auf „Erneut vorlegen“.
- **Eine Rechnung in der Freigabe ist falsch gelesen.** Klicken Sie auf „Freigabe zurücknehmen“, berichtigen Sie sie und legen Sie sie neu vor.

## Eine Rechnung zur Zahlung geben

1. Öffnen Sie die Eingangsrechnung und klicken Sie auf „Zur Zahlung geben“.
2. Prüfen Sie IBAN, Betrag, Termin und Skonto.
3. Klicken Sie auf „In die Zahlungsliste“.

Damit ist nichts bezahlt. Freigabe und Datei für die Bank folgen unter [Zahlungen](/m/:id/zahlungen), siehe [Bank](bank.md).

## Fehlende Belege anfordern

Die Seite zeigt Buchungen mit Vorsteuer, zu denen keine Rechnung vorliegt. Ohne Rechnung gibt es keinen Vorsteuerabzug.

1. Öffnen Sie [Fehlende Belege](/m/:id/fehlende-belege) und wählen Sie oben den Monat.
2. Klicken Sie auf „Anfordern“. Der Mandant sieht die Anfrage in seinem Zugang.
3. Stimmen Betrag und Datum des nachgereichten Belegs, verbindet ihn das Programm selbst mit der Buchung. Sie müssen nichts tun.
4. Sonst steht in der Zeile „Beleg prüfen“. Klicken Sie darauf, sehen Sie sich den Beleg an und klicken Sie auf „Verbinden“.
5. Hat der Mandant nur geschrieben, steht dort „Antwort lesen“.

Ist der Beleg verbunden, verschwindet die Buchung aus der Liste und die Anfrage ist erledigt.

### Häufige Fehler

- **„Anfordern“ wird abgelehnt.** Beim Mandanten hat niemand einen Zugang mit Recht auf Belege. Laden Sie jemanden unter [Zugänge](/m/:id/zugaenge) ein.
- **Das Programm fragt: „Neu buchen statt verbinden?“** Der Beleg gehört zu einer Buchung, die schon da ist. Klicken Sie auf „Abbrechen“ und dann auf „Verbinden“, sonst steht der Aufwand doppelt in den Büchern.

## Dokumente ablegen und finden

Unter [Dokumente](/m/:id/dokumente) liegt alles, was je zu diesem Mandanten abgelegt wurde, auch die gebuchten Belege.

1. Grenzen Sie links nach Art, Ordner, Jahr oder Schlagwort ein. Mehrere Filter wirken zusammen.
2. Suchen Sie oben nach einem Wort. Die Suche geht durch den ganzen Text dieses Mandanten.
3. Klicken Sie auf „Hochladen“, um etwas abzulegen. Geben Sie Art, Ordner und Schlagworte an.
4. Kreuzen Sie Dokumente an, um sie mit „Einsortieren“ zu ordnen oder mit „Als ZIP“ mitzunehmen.

Rechnungen, die Sie buchen wollen, gehören in den Eingang unter [Belege](/m/:id/belege). Was Sie hier hochladen, erscheint dort nicht. Ordner entstehen, sobald Sie einen Namen eintragen.

## Dokumente ändern und teilen

Klicken Sie auf ein Dokument. Unter „Angaben“ stehen Titel, Art, Ordner und Aufbewahrung. „Verlauf“ zeigt, wer was damit getan hat.

- „Neue Fassung hochladen“ ersetzt die Datei. Die alte bleibt unter „Frühere Fassungen“ abrufbar. Bei gebuchten Belegen geht das nicht.
- „Auschecken“ lädt die Datei herunter und sperrt sie für andere, bis Sie eine neue Fassung ablegen oder sie zurückgeben. Eine vergessene Sperre löst die Kanzleileitung mit „Sperre lösen“.
- „Festschreiben“ hält Datei und Angaben dieser Fassung fest. Danach ist nur noch eine neue Fassung möglich.
- „Auftrag“ verbindet das Dokument mit einem [Auftrag](/auftraege) der Kanzlei.
- „Für den Mandanten freigeben“ zeigt ihm das Dokument in seinem Zugang und schickt eine Mitteilung. Briefe, Verträge und Auswertungen sieht er vorher nicht.
- „Nur für die Kanzlei“ verbirgt ein Dokument vor dem Mandanten, auch wenn er die Art sonst sieht.
- Lohnunterlagen sieht nur, wer das Recht für Lohn hat. Steuerunterlagen brauchen das Recht für Steuern.

## In allen Mandanten suchen

1. Öffnen Sie [Dokumente der Kanzlei](/dokumente) und schreiben Sie ein Wort, eine Nummer oder einen Betrag in das Suchfeld.
2. Grenzen Sie nach Mandant, Art und Jahr ein.
3. Klicken Sie auf einen Treffer. Das Dokument öffnet sich beim Mandanten.

Sie finden nur Dokumente von Mandanten, die Sie sehen dürfen, und nur Arten, für die Sie das Recht haben. Auch die Schnellsuche führt hierher.

## Dokumente bearbeiten und abzeichnen lassen

Verträge, Lohnunterlagen und Briefe gehen in einem Umlauf nacheinander an mehrere Personen. Für Eingangsrechnungen gibt es die Freigabe.

1. Öffnen Sie [Dokumente der Kanzlei](/dokumente), „Umläufe“, „Abläufe“ und klicken Sie auf „Ablauf anlegen“.
2. Geben Sie je Stufe die Aufgabe, die Personen oder Gruppen und eine Frist an.
3. Wählen Sie die Arten, für die der Ablauf gilt. „Von selbst starten“ gibt neue Dokumente dieser Arten gleich weiter.
4. Öffnen Sie ein Dokument und wählen Sie im Menü „In Umlauf geben“.
5. Wer gefragt ist, findet es unter „Für mich“ und erledigt, zeichnet ab oder gibt es zurück.

Der Verlauf am Dokument zeigt jede Stufe mit Person, Zeitpunkt und Bemerkung. Die Frist steht in der Liste, und das Programm erinnert daran. Abzeichnen ist ein Vermerk im Programm und ersetzt keine Unterschrift auf dem Dokument.

### Häufige Fehler

- **Der Umlauf startet nicht.** In einer Stufe dürfen zu wenige Personen das Dokument sehen. Prüfen Sie Rechte und Beschränkung.
- **Ein Umlauf fehlt in der Liste.** Er gilt nur für einen Mandanten, dessen Dokumente Sie nicht sehen dürfen.
- **Der Umlauf ist vorzeitig zu Ende.** Jemand hat „Zurückgeben“ gewählt. Die Bemerkung nennt den Grund. Starten Sie ihn danach neu.

## Zugriff auf einzelne Dokumente beschränken

1. Öffnen Sie das Dokument und wählen Sie im Menü „Zugriff“.
2. Kreuzen Sie Gruppen oder Personen an, auch solche des Mandanten.
3. Klicken Sie auf „Beschränken“.

Alle anderen finden das Dokument nicht mehr, weder in Listen und Suche noch im Export des Mandanten oder im Assistenten. Gruppen wie „Kanzleileitung“ legen Sie unter [Dokumente der Kanzlei](/dokumente), „Zugriff“ an. Dort sieht die Leitung auch, dass es beschränkte Dokumente gibt, aber nicht ihren Inhalt. Ist keine der Personen mehr da, wählt sie „Zugriff nehmen“ und nennt den Grund. Die bisherigen Personen erfahren davon.

## Eigene Dokumentarten anlegen

1. Öffnen Sie [Dokumente der Kanzlei](/dokumente), „Eigene Arten“, und klicken Sie auf „Art anlegen“.
2. Geben Sie Namen, Ordner und Felder an, zum Beispiel Objekt und Monatsmiete.
3. Wählen Sie die Art beim Hochladen oder am Dokument unter „Eigene Art“ und füllen Sie die Felder aus.

In der Liste der [Dokumente](/m/:id/dokumente) werden die Felder zu Spalten und Filtern, sobald Sie die Art links wählen. „Gehört zu“ bestimmt die Aufbewahrungsfrist und wer die Dokumente sehen darf.

## Dokumente löschen und aufbewahren

1. Kreuzen Sie die Dokumente an und klicken Sie auf „Löschen“.
2. Geben Sie den Grund an. Während der Aufbewahrungsfrist ist er Pflicht.
3. Holen Sie Irrtümer im Papierkorb mit „Zurückholen“ wieder.

### Was das Programm dabei tut

- Löschen legt nur in den Papierkorb. Endgültig verschwindet ein Dokument erst mit einem Löschlauf.
- Die Frist zählt ab Jahresende: Belege 8 Jahre, Auswertungen und Steuerunterlagen 10 Jahre, Briefe und Verträge 6 Jahre (§ 147 AO).
- „Löschsperre setzen“ im Menü des Dokuments hält es fest, auch im Papierkorb und nach Ablauf der Frist. Aufheben darf sie nur, wer Belege festschreiben darf.

### Häufige Fehler

- **„Zu diesem Beleg gibt es eine Buchung.“** Ein gebuchter Beleg muss bleiben. Nehmen Sie zuerst die Buchung zurück, wenn er wirklich falsch ist.

## Abgelaufene Dokumente endgültig löschen

Einmal im Jahr prüfen Sie, was weg darf. Das Programm erinnert Anfang Januar daran.

1. Öffnen Sie [Dokumente der Kanzlei](/dokumente), „Aufbewahrung“, und klicken Sie auf „Löschliste anlegen“.
2. Lesen Sie die Liste durch. Kreuzen Sie an, was bleiben soll, und klicken Sie auf „Behalten“.
3. Klicken Sie auf „Geprüft, zur Freigabe“.
4. Eine zweite Person prüft die Liste und klickt auf „Freigeben und löschen“.
5. Heben Sie das „Löschprotokoll“ auf. Es nennt Mandant, Art, Datum und Prüfsumme, aber keine Inhalte.

### Was das Programm dabei tut

- Es lässt Dokumente stehen, die eine Löschsperre haben oder an anderer Stelle etwas nachweisen, zum Beispiel eine Freigabe oder eine Übermittlung.
- Bei offenen Einsprüchen, laufenden Prüfungen und offener Festsetzungsfrist nimmt es Dokumente zuerst heraus und nennt den Grund.
- Unterlagen aus Personalakten kommen nicht auf diese Liste. Sie haben einen eigenen Weg, siehe [Personal](personal.md#unterlagen-fristgerecht-loeschen).
- Dateien, frühere Fassungen und der erkannte Text sind danach weg. Buchungen bleiben. In Sicherungen bleiben die Dateien, bis die Sicherung abläuft.

### Häufige Fehler

- **Niemand sonst darf freigeben.** Freigeben kann, wer Belege festschreiben darf. Hat nur eine Person dieses Recht, darf sie allein freigeben. Das steht dann im Protokoll.
- **Ein Dokument fehlt auf der Liste.** Der Grund steht rechts unter „Nicht auf der Liste“.
- **Der Mandant ist eine Bank oder Versicherung.** Für seine Belege gelten zehn statt acht Jahre. Tragen Sie ihn vorher unten auf der Seite ein.

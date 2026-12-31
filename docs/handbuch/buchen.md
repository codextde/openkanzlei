---
group: Buchführung
order: 100
pages:
  /m/:id/buchen: eine-buchung-erfassen
  /m/:id/journal: im-journal-suchen
  /m/:id/konten: kontenblaetter-ansehen
  /m/:id/konten/:nr: kontenblaetter-ansehen
  /m/:id/adressen: kunden-und-lieferanten-pflegen
  /m/:id/wiederkehrend: wiederkehrende-buchungen
  /m/:id/vorlagen: vorlagen-nutzen
---

# Buchen

Hier erfassen Sie Buchungen von Hand, prüfen sie im Stapel und schreiben sie fest. Belege, Bankumsätze und die Kasse haben eigene Seiten, die vieles davon selbst buchen: [Belege](belege.md), [Bank](bank.md) und [Kasse](kasse.md). Voraussetzung ist ein angelegtes Wirtschaftsjahr in den [Stammdaten](/m/:id/stammdaten).

## Eine Buchung erfassen

Die Buchungszeile führt Sie mit **Enter** von Feld zu Feld. Im letzten Feld bucht **Enter** die Zeile.

1. Öffnen Sie [Buchen](/m/:id/buchen) und wählen Sie oben den Monat.
2. Geben Sie den Umsatz ein, dazu die Seite, zum Beispiel **119 S**.
3. Füllen Sie die weiteren Felder aus. Die Tabelle unten sagt, was hineingehört.
4. Prüfen Sie unter der Zeile den Buchungssatz, die Salden und die Hinweise.
5. Drücken Sie **Enter** im Buchungstext oder klicken Sie auf „Buchen“. Die Buchung steht danach oben in der Liste.

| Feld | Was hineingehört |
|---|---|
| Umsatz | Der Bruttobetrag, immer ohne Minus. Rechnen geht auch: **100+19**. |
| Schlüssel | Der Steuerschlüssel. Leer heißt: Das Konto entscheidet. |
| Gegenkonto | Nummer oder ein Teil des Namens. Die Liste zeigt passende Konten, **Enter** nimmt das hervorgehobene. |
| Belegfeld 1 | Die Rechnungsnummer. Über sie finden Rechnung und Zahlung zusammen. |
| Belegfeld 2 | Die Fälligkeit, zum Beispiel **1504**, **15.04.26** oder **+30** für 30 Tage nach dem Datum. Anderer Text gilt als zweite Belegnummer. |
| Datum | Der Tag genügt. Monat und Jahr kommen aus der letzten Zeile. **1503** ist der 15. März. |
| Konto | Das Konto, auf das sich Soll oder Haben bezieht. |
| Kost1, Kost2 | Kostenstellen. **Enter** überspringt die Felder, wenn der Mandant keine hat. |
| Skonto | Der abgezogene Betrag. Nur mit Debitor oder Kreditor. **Enter** überspringt das Feld, **Alt + S** führt hinein. |
| Buchungstext | Bis zu 60 Zeichen. Ein vorgeschlagener Text ist markiert: Was Sie tippen, ersetzt ihn. |

Rechts unter der Zeile stehen Vorschläge: offene Rechnungen mit demselben Betrag und frühere Buchungen auf diesem Konto. Gehen Sie im Umsatz mit **Pfeil ab** auf einen Vorschlag und übernehmen Sie ihn mit **Enter**.

### Was das Programm dabei tut

- Eine neue Personenkontonummer legt es beim Buchen selbst an, mit einem vorläufigen Namen. Ergänzen Sie ihn unter [Adressen](/m/:id/adressen).
- Stehen beide Konten, ergänzt es Schlüssel, Text und Kostenstelle wie bei der letzten Buchung auf denselben Konten.
- Hinweise halten das Buchen nicht auf, zum Beispiel auf eine doppelte Rechnung oder ein Minus in der Kasse.
- Was es nicht versteht, lässt es stehen und sagt darunter, warum: ein Konto, das es nicht gibt, den 31.11. oder **1190,5o**. **Enter** geht erst weiter, wenn das Feld stimmt. **Esc** holt den alten Wert zurück.
- Lehnt es eine Buchung ab, kommt die Zeile zurück. Der Name des betroffenen Feldes ist rot, der Grund steht darunter.

### Häufige Fehler

- **„ist kein Wirtschaftsjahr angelegt“ steht unter dem Datum.** Legen Sie das Jahr in den [Stammdaten](/m/:id/stammdaten) an.
- **Das Wirtschaftsjahr ist abgeschlossen.** Nur die Kanzleileitung kann es unter [Jahr abschließen](/m/:id/abschluss/schliessen) wieder öffnen.
- **Das Datum liegt in einem anderen Monat als der Stapel.** Das Programm weist darauf hin und bucht trotzdem in den gewählten Stapel. Wechseln Sie vorher oben den Monat, wenn Sie das nicht wollen.

## Soll oder Haben wählen

Der Buchstabe am Umsatz gilt immer für das Feld Konto, nie für das Gegenkonto. Das Gegenkonto bekommt die andere Seite.

- **119 S** oder **119+** bucht das Konto im Soll. **119 H** oder **119-** bucht es im Haben.
- Ein Klick auf den Buchstaben wechselt die Seite. Ohne Angabe bleibt die Seite der vorigen Zeile.
- Eingangsrechnung: Kreditor in Konto, Aufwand in Gegenkonto, Seite **H**.
- Zahlungseingang: Bank in Konto, Debitor in Gegenkonto, Seite **S**.

## Mit der Tastatur buchen

Auf dem Mac gelten **⌘** statt **Strg** und **⌥** statt **Alt**. Die Liste steht auch im Programm, hinter dem Symbol ganz rechts oben.

| Taste | Wirkung |
|---|---|
| **Enter** | nächstes Feld, im letzten Feld buchen |
| **Umschalt + Enter** | ein Feld zurück |
| **Strg + Enter** | sofort buchen |
| **Esc** | Zeile leeren |
| **Alt + V** | Vorlage wählen |
| **Alt + A** | Betrag aufteilen |
| **Alt + W** | Währung und weitere Angaben |
| **Alt + B** | Beleg zuordnen |
| **Alt + S** | zum Skonto |
| **Alt + L** | in die Liste springen |

In der Liste ändert **Enter** die Buchung, **K** kopiert, **S** storniert, **Entf** löscht. **Esc** führt zurück in die Zeile.

In „Erfassung einstellen“ legen Sie fest, welche Felder nach dem Buchen stehen bleiben und welche **Enter** überspringt. Mit „Nummer +1“ zählt Belegfeld 1 weiter. Die Einstellung gilt nur für Sie auf diesem Computer.

## Steuerschlüssel und Automatikkonten

Automatikkonten rechnen die Steuer selbst, zum Beispiel Erlöse 19 %. Dort bleibt der Schlüssel leer. Bei allen anderen Konten sagt der Schlüssel, welche Steuer im Bruttobetrag steckt.

| Schlüssel | Bedeutung |
|---|---|
| **3**, **2** | Umsatzsteuer 19 %, 7 % |
| **9**, **8** | Vorsteuer 19 %, 7 % |
| **1**, **11** | steuerfrei mit Vorsteuerabzug, innergemeinschaftliche Lieferung |
| **19**, **18** | innergemeinschaftlicher Erwerb 19 %, 7 % |
| **94**, **91** | § 13b UStG 19 %, 7 %, mit Vorsteuerabzug |
| **46** | eigener Umsatz, für den der Empfänger die Steuer schuldet |
| **40** | hebt die Automatik des Kontos auf |
| **2** oder **8** davor | Generalumkehr, zum Beispiel **29**. Die **8** hebt zusätzlich die Automatik auf. |

Alle Schlüssel zeigt die Liste, sobald Sie in das Feld tippen.

### Was das Programm dabei tut

- Bei Erwerb und § 13b geben Sie den Nettobetrag der Rechnung ein. Das Programm bucht Steuer und Vorsteuer dazu.
- Bei Ist-Versteuerung steht die Umsatzsteuer erst auf einem Konto für nicht fällige Steuer. Mit der Zahlung wird sie fällig.
- Bei einem Kleinunternehmer rechnet es keine Steuer heraus.
- Für Verkäufe über den One-Stop-Shop erscheinen Felder für Land und Satz, sobald das Konto oder der Schlüssel dafür steht: **10** für die EU-Regelung, **51** für Importe (IOSS), **52** für die Nicht-EU-Regelung.

### Häufige Fehler

- **„Ein anderer Schlüssel ist hier nicht möglich.“** Das Konto rechnet schon selbst. Lassen Sie den Schlüssel leer oder wählen Sie ein Konto ohne Automatik.
- **„Beide Konten rechnen Steuer automatisch.“** Geben Sie **40** ein, wenn die Buchung keine Steuer enthält.
- **„Der Steuerschlüssel passt zu keinem der beiden Konten.“** Der Schlüssel braucht ein Aufwands-, Erlös- oder Anlagekonto auf einer Seite.

## Einen Betrag aufteilen

Nutzen Sie das, wenn eine Rechnung mehrere Konten oder Steuersätze hat.

1. Füllen Sie Umsatz, Konto und Belegfeld 1 in der Buchungszeile aus.
2. Klicken Sie auf „Aufteilen“ oder drücken Sie **Alt + A**.
3. Tragen Sie je Zeile Betrag, Schlüssel und Gegenkonto ein. „Zeile“ fügt eine weitere mit dem Rest an.
4. Buchen Sie, sobald „Vollständig verteilt“ erscheint. Vorher bleibt der Knopf gesperrt.

Jede Zeile wird eine eigene Buchung mit derselben Belegnummer. Ein Skonto aus der Buchungszeile geht dabei nicht mit.

## Skonto buchen

1. Geben Sie im Umsatz den gezahlten Betrag ein, nicht den Rechnungsbetrag.
2. Tragen Sie im Feld Skonto den abgezogenen Betrag ein. **Alt + S** führt hinein. Soll **Enter** dort immer halten, nehmen Sie den Haken in den Einstellungen der Erfassung weg.
3. Tragen Sie in Belegfeld 1 die Rechnungsnummer ein und buchen Sie.

### Was das Programm dabei tut

- Zahlung und Skonto gleichen die Rechnung zusammen aus.
- Es nimmt den Steuerschlüssel der Rechnung und berichtigt Umsatzsteuer oder Vorsteuer.

### Häufige Fehler

- **„bleibt unberichtigt (§ 17 Abs. 1 UStG)“ erscheint als Hinweis.** Die Rechnung hat mehrere Sätze oder fehlt. Buchen Sie das Skonto je Satz mit seinem Schlüssel. War die Rechnung ohne Steuer, geben Sie **40** ein.
- **„Skonto geht nur mit einem Debitor oder Kreditor.“** Buchen Sie den Abzug sonst als eigene Zeile auf das Skontokonto.

## In fremder Währung buchen

1. Geben Sie im Umsatz Betrag und Währung ein, zum Beispiel **250 USD**.
2. Prüfen Sie den Kurs. Das Programm holt den EZB-Kurs des Tages, sonst nimmt es den zuletzt gebuchten.
3. Tragen Sie den Kurs selbst ein, wenn „Kein Kurs gefunden, bitte eintragen“ erscheint. Er lautet auf Fremdwährung je Euro.
4. Buchen Sie. Gespeichert werden Eurobetrag, Fremdbetrag und Kurs.

Passen Eurobetrag und Fremdbetrag nicht zum Kurs, weist das Programm unter der Zeile darauf hin. Die Kursdifferenz einer Zahlung bucht die [Bank](/m/:id/bank), die Bewertung zum Jahresende machen die [Abschlussbuchungen](/m/:id/abschluss/buchungen).

Unter „Währung und mehr“ stehen auch Leistungsdatum, USt-IdNr., Menge und Buchungsart. „Bereich“ begrenzt eine Buchung auf Handelsbilanz, Steuerbilanz oder Kalkulation.

## Mit Kostenstellen buchen

Legen Sie die Nummern unter [Kostenstellen](/m/:id/kostenstellen) an. Danach hält **Enter** auch in Kost1 und Kost2. Kostenstellen wirken nur bei Aufwand, Erlös und Anlagen. Eine Menge braucht immer eine Kostenstelle.

## Mit dem Beleg daneben buchen

1. Klicken Sie auf „Beleg“ oder drücken Sie **Alt + B**. Die Liste zeigt alle Belege, die noch nicht gebucht sind.
2. Wählen Sie einen Beleg. Das Bild steht neben der Zeile, gelesene Felder sind ausgefüllt.
3. Klicken Sie auf „Anlegen“, wenn der Lieferant noch kein Konto hat.
4. Buchen Sie. Danach öffnet sich der nächste Beleg.

Bei mehreren Steuersätzen öffnet sich gleich die Aufteilung. Rechnungen in fremder Währung buchen Sie am besten auf diesem Weg.

## Stapel anlegen und prüfen

Buchungen sammeln sich in Stapeln, meist einer je Monat und Herkunft. Die erste Buchung eines Monats legt ihren Stapel selbst an. Bank, Belege, Kasse und Lohn haben eigene Stapel.

1. Wählen Sie den Stapel oben im Menü neben „Festschreiben“. „Alle Stapel und neuer Stapel“ zeigt das ganze Jahr.
2. Klicken Sie dort auf „Neuer Stapel“, wenn Sie getrennt buchen wollen, und geben Sie Bezeichnung und Monat an.
3. Vergleichen Sie über der Liste Buchungszahl, Soll, Haben und Saldo.
4. Tragen Sie die „Abstimmsumme“ ein, zum Beispiel die Veränderung laut Kontoauszug. Das Programm zeigt „stimmt“ oder die Differenz zum Saldo.

Löschen lässt sich nur ein leerer Stapel.

## Stapel festschreiben

Festschreiben macht Buchungen endgültig. Das geschieht nie von selbst, auch nicht mit der Voranmeldung.

1. Prüfen Sie den Stapel und klicken Sie auf „Festschreiben“.
2. Bestätigen Sie. Die Buchungen bekommen fortlaufende Journalnummern.
3. Für mehrere Stapel öffnen Sie „Alle Stapel und neuer Stapel“. Wählen Sie unten bei „Alles festschreiben bis“ den Monat.

### Was das Programm dabei tut

- Festgeschriebene Buchungen lassen sich ansehen, kopieren und stornieren. Ändern und löschen geht nicht mehr, auch nicht für die Kanzleileitung.
- Eine Prüfsumme verkettet alle festgeschriebenen Buchungen. Das Journal rechnet sie bei jedem Öffnen nach.
- „Alles festschreiben bis“ nimmt alle offenen Stapel bis zu diesem Monat, auch die von Bank, Belegen und Lohn.

### Häufige Fehler

- **Der Knopf „Festschreiben“ fehlt.** Der Stapel ist leer oder Ihnen fehlt das Recht dafür. Rechte vergibt die [Verwaltung](/verwaltung/personen).
- **„Dieser Stapel ist festgeschrieben.“** Klicken Sie auf „Weiter buchen“. Das Programm nimmt dann einen offenen Stapel.

## Eine Buchung berichtigen

Vor dem Festschreiben ändern Sie die Buchung selbst. Danach hilft nur ein Storno mit neuer Buchung.

1. Offene Buchung: Klicken Sie in der Liste darauf, ändern Sie die Zeile und klicken Sie auf „Änderung speichern“.
2. Offene Buchung entfernen: Wählen Sie am Zeilenende im Menü „Löschen“.
3. Festgeschriebene Buchung: Öffnen Sie sie im [Journal](/m/:id/journal) und klicken Sie auf „Stornieren“. Prüfen Sie das Datum der Stornobuchung.
4. Klicken Sie dann auf „Kopieren“, berichtigen Sie die Zeile und buchen Sie neu.

### Was das Programm dabei tut

- Der Storno ist eine Generalumkehr: gleiche Seiten, negative Beträge. Er kommt in einen offenen Stapel seines Monats.
- Mit dem alten Datum ändern sich auch Steuer und Auswertungen des alten Monats. Ist die Voranmeldung schon abgegeben, berichtigen Sie danach auch sie unter [Umsatzsteuer](/m/:id/umsatzsteuer).
- Jede Änderung und Löschung bleibt mit Person und Zeit gespeichert. Sie steht in den Einzelheiten der Buchung unter „Verlauf“.

### Häufige Fehler

- **„Diese Buchung ist schon storniert.“** Ein zweiter Storno ist nicht möglich. Buchen Sie den richtigen Betrag neu.
- **Eine offene Buchung mit Storno wurde danach geändert.** Beide heben sich dann nicht mehr auf. Löschen Sie bei offenen Buchungen lieber, statt zu stornieren.
- **Das Datum soll in ein anderes Wirtschaftsjahr.** Löschen Sie die Buchung und erfassen Sie sie im richtigen Jahr neu.

## Im Journal suchen

Das [Journal](/m/:id/journal) zeigt alle Buchungen des Zeitraums, die neuesten zuerst.

1. Wählen Sie oben Jahr oder Monat.
2. Suchen Sie nach Betrag, Text, Beleg oder Name, oder filtern Sie nach Stand, Stapel und Konto.
3. Klicken Sie auf eine Zeile. Sie sehen Soll und Haben, den Beleg und den Verlauf.
4. Holen Sie die Auswahl über „Ausgeben“ als PDF oder Excel.

Die Liste zeigt höchstens 5.000 Buchungen, die Excel-Datei alle. Ein PDF fasst höchstens 6.000.

Rechts über der Liste steht, ob die festgeschriebenen Buchungen unverändert sind. Meldet das Programm, eine Buchung „wurde nach dem Festschreiben verändert“, hat jemand die Datenbank bearbeitet. Prüfen Sie dann die [Datensicherung](/verwaltung/sicherung).

## Notizen und Fragen zu einer Buchung

Notizen und Aufgaben sieht nur die Kanzlei. Eine Frage geht an den Mandanten.

1. Öffnen Sie die Buchung im [Journal](/m/:id/journal).
2. Klicken Sie auf „Notiz“ oder „Mandant fragen“ und schreiben Sie den Text. Aus einer Notiz wird mit „Aufgabe“ etwas, das offen bleibt, bis Sie es abhaken.
3. Geben Sie bei einer Frage unter „Antwort bis“ einen Termin an, wenn es eilt.
4. Lesen Sie die Antwort an der Buchung oder im Journal unter [Fragen und Aufgaben](/m/:id/journal?ansicht=fragen).
5. Klicken Sie auf „Erledigt“ oder auf „Nachfragen“, wenn etwas fehlt.

Der Mandant findet die Frage unter „Fragen und Unterlagen“, mit Datum, Betrag und Text der Buchung. Er kann auch Dateien mitschicken. Im Journal zeigt ein Zeichen neben dem Buchungstext, wo es Notizen oder Fragen gibt.

## Kontenblätter ansehen

1. Öffnen Sie [Konten](/m/:id/konten) und wählen Sie „Sachkonten“, „Debitoren“ oder „Kreditoren“.
2. Setzen Sie „Auch Konten ohne Buchungen“, wenn Sie den ganzen Kontenplan brauchen.
3. Klicken Sie auf ein Konto. Das Kontoblatt zeigt jede Buchung mit laufendem Saldo.
4. Blättern Sie mit **Pfeil links** und **Pfeil rechts** zum nächsten Konto, oder tippen Sie eines unter „Anderes Konto“ ein.

„Ausgeben“ schreibt die Kontenblätter aller Konten des Zeitraums in eine Datei, als PDF oder für Excel. Offene Rechnungen eines Kunden zeigt der Knopf „Offene Posten“ auf seinem Kontoblatt.

## Eigene Konten anlegen

1. Klicken Sie unter [Konten](/m/:id/konten) auf „Neues Konto“.
2. Geben Sie Nummer und Bezeichnung ein. Die Stellenzahl steht unter dem Feld.
3. Wählen Sie unter „Eigenschaften wie Konto“ ein ähnliches Konto. Von ihm kommt der Platz in Bilanz, BWA und EÜR.
4. Wählen Sie unter „Steuer automatisch“ einen Satz, wenn das Konto selbst rechnen soll.
5. Setzen Sie „Bankkonto“ oder „Kasse“, wenn es ein solches Konto ist, und speichern Sie.

Name und Einordnung eines vorhandenen Kontos ändern Sie auf dem Kontoblatt über „Bearbeiten“. „Zurücksetzen“ entfernt Ihre Angaben wieder. Ein eigenes Konto verschwindet nur, solange nichts darauf gebucht ist.

## Mit einem eigenen Kontenrahmen arbeiten

Das brauchen Sie für Mandanten mit eigenen Nummern, zum Beispiel Verbände oder Filialen eines Konzerns. Jedes Konto bekommt gesagt, wie welches Konto im SKR03 oder SKR04 es arbeitet. Daraus folgen Steuer, BWA, Bilanz und EÜR.

1. Öffnen Sie unter Konten die Ansicht [Kontenrahmen](/m/:id/konten?ansicht=rahmen).
2. Klicken Sie auf „Neuer Kontenrahmen“ für eine Kopie oder auf „Aus Datei“ für eine Excel- oder CSV-Datei. Nötig sind die Spalten Konto und Bezeichnung.
3. Sehen Sie die Vorschläge durch. Das Programm hat sie nach dem Namen der Konten gesucht. „Alle übernehmen“ bestätigt sie.
4. Klicken Sie auf jedes offene Konto und wählen Sie, wie es arbeitet.
5. Klicken Sie auf „Für diesen Mandanten verwenden“.

### Was das Programm dabei tut

- Der Kontenrahmen gehört der Kanzlei. Mehrere Mandanten können damit arbeiten.
- Arbeiten zwei Konten gleich, bestimmen Sie am Konto mit „Das Programm bucht auf dieses Konto“, welches die selbst erzeugten Buchungen bekommt.
- Ist schon gebucht, wechselt es nur, wenn jedes gebuchte Konto seine Bedeutung behält.

## Kunden und Lieferanten pflegen

1. Öffnen Sie [Adressen](/m/:id/adressen) und wählen Sie Kunden oder Lieferanten.
2. Klicken Sie auf „Neuer Kunde“ oder „Neuer Lieferant“. Bleibt die Kontonummer leer, nimmt das Programm die nächste freie.
3. Tragen Sie Zahlungsziel und Skonto ein. Daraus entstehen Fälligkeit und Skontofrist.
4. Tragen Sie unter „Beim Buchen vorschlagen“ Gegenkonto und Schlüssel ein, wenn immer dasselbe gebucht wird.
5. Speichern Sie.

- „Nicht mahnen“ nimmt den Kunden aus dem [Mahnlauf](/m/:id/mahnungen).
- „Nicht in Zahlungsvorschläge aufnehmen“ sperrt einen Lieferanten unter [Zahlungen](/m/:id/zahlungen).
- „Ausgeben“ schreibt die Adressen in eine CSV-Datei.

### Häufige Fehler

- **Die Adresse lässt sich nicht löschen.** Auf dem Konto ist gebucht oder es gibt Belege dazu. Sie muss dann bleiben.
- **Die Kontonummer ist falsch.** Sie steht nach dem Anlegen fest. Legen Sie die Adresse neu an und löschen Sie die alte.
- **„Gibt es schon:“ erscheint beim Anlegen.** Prüfen Sie, ob Sie den Geschäftspartner doppelt anlegen.

## Wiederkehrende Buchungen

Miete, Leasing und Beiträge tragen Sie einmal ein. Das Programm bucht sie nicht von selbst, es legt sie Ihnen zum Termin vor.

1. Öffnen Sie [Wiederkehrend](/m/:id/wiederkehrend) und klicken Sie auf „Wiederkehrende Buchung“.
2. Geben Sie Bezeichnung, Rhythmus, Tag und Buchung ein. Tag 31 bedeutet den letzten Tag des Monats.
3. Lassen Sie „Letztes Mal“ leer, wenn die Buchung weiterläuft.
4. Öffnen Sie jeden Monat „Fällig“ und nehmen Sie Haken weg, die nicht passen.
5. Buchen Sie die Auswahl mit dem Knopf über der Liste. Sie landet in einem eigenen Stapel des Monats.

### Was das Programm dabei tut

- Ohne Monat oben zeigt „Fällig“ alles bis heute. Mit einem gewählten Monat sehen Sie auch künftige Termine.
- Platzhalter wie **{Monat}** oder **{Jahr}** im Text ersetzt es beim Buchen.
- „Auslassen“ streicht einen einzelnen Termin. Das lässt sich auf der Seite nicht zurücknehmen. Buchen Sie ihn sonst von Hand.

## Eine Rechnung auf Monate verteilen

Damit grenzen Sie Vorauszahlungen ab, zum Beispiel eine Versicherung für zwölf Monate.

1. Wählen Sie im Menü der Buchung „Auf Monate verteilen“, oder unter [Wiederkehrend](/m/:id/wiederkehrend) „Rechnung abgrenzen“.
2. Prüfen Sie den Betrag ohne Vorsteuer, die beiden Konten und den Zeitraum.
3. Wählen Sie „Gleiche Raten“ oder „Nach Tagen“.
4. Prüfen Sie den Schalter „Die Rechnung steht schon auf dem Aufwands- oder Erlöskonto“. Ist er an, bucht das Programm den Betrag beim Anlegen auf die Rechnungsabgrenzung um.
5. Klicken Sie auf „Abgrenzung anlegen“.
6. Buchen Sie jeden Monat die Rate unter „Fällig“. Sie wird am Monatsende fällig und nicht von selbst gebucht.

Eine Abgrenzung lässt sich beenden, aber nicht ändern. Den Rest auf der Rechnungsabgrenzung buchen Sie dann selbst aus. Bei Einnahmenüberschussrechnung warnt das Programm, weil dort die Zahlung zählt (§ 11 EStG).

## Vorlagen nutzen

Eine Vorlage füllt die Buchungszeile mit festen Angaben. Was in ihr leer ist, bleibt in der Zeile, wie es war.

1. Öffnen Sie [Vorlagen](/m/:id/vorlagen) und klicken Sie auf „Neue Vorlage“.
2. Geben Sie einen Namen und die festen Felder ein.
3. Wählen Sie unter „Gilt für“, ob sie nur für diesen Mandanten gilt oder für alle mit demselben Kontenrahmen.
4. Drücken Sie beim Buchen **Alt + V** und tippen Sie einen Teil des Namens. **Enter** nimmt die erste Vorlage der Liste.

### Mit einem Kürzel buchen

Geben Sie einer Vorlage ein Kürzel, zum Beispiel **bw** für Bewirtung. Tippen Sie es beim Buchen in den Buchungstext und drücken Sie **Enter**. Das Programm setzt Text, Konten und Schlüssel ein. Endet der Text der Vorlage mit drei Punkten, schreiben Sie dort weiter.

Buchungstexte aus einem anderen Programm lesen Sie unter [Import und Export](/m/:id/datev) ein. Sie werden zu Vorlagen mit ihrer Nummer als Kürzel.

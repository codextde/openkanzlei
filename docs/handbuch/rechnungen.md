---
group: Buchführung
order: 150
pages:
  /m/:id/rechnungen: rechnung-schreiben-und-fertigstellen
  /m/:id/rechnungen/:id: rechnung-schreiben-und-fertigstellen
  /m/:id/auftrag/angebote: vom-angebot-zur-rechnung
  /m/:id/auftrag/angebote/:id: vom-angebot-zur-rechnung
  /m/:id/auftrag/abos: wiederkehrende-rechnungen-einrichten
  /m/:id/auftrag/projekte: zeiten-und-auslagen-eines-projekts-abrechnen
  /m/:id/auftrag/kunden: kunden-artikel-und-preise-pflegen
  /m/:id/auftrag/artikel: kunden-artikel-und-preise-pflegen
  /m/:id/auftrag/lager: lager-und-bestellungen-fuehren
  /m/:id/auftrag/lager/:id: lager-und-bestellungen-fuehren
  /m/:id/auftrag/umsatz: umsaetze-auswerten
  /m/:id/auftrag/vorlage: vorlage-texte-und-nummern-einstellen
---

# Rechnungen schreiben

Hier schreiben Sie oder der Mandant Angebote, Rechnungen und Gutschriften. Jede fertige Rechnung ist sofort gebucht und archiviert. Voraussetzung sind Anschrift, Steuernummer oder USt-IdNr. und ein Bankkonto in den [Stammdaten](/m/:id/stammdaten).

## Rechnung schreiben und fertigstellen

1. Öffnen Sie [Rechnungen](/m/:id/rechnungen) und klicken Sie auf „Neue Rechnung“. Links steht das Formular, rechts die Vorschau.
2. Wählen Sie bei „Kunde“ den Empfänger. Tippen Sie einen neuen Namen, legen Sie den Kunden gleich an.
3. Prüfen Sie „Datum“, „Geleistet am“ und „Zahlbar bis“. Für einen Leistungszeitraum wählen Sie „Zeitraum angeben“.
4. Tragen Sie die Positionen ein. Artikel schlägt das Programm beim Tippen vor. Freier Text geht auch.
5. Prüfen Sie „Umsatzsteuer“. Passt der Fall nicht zum Kunden, zeigt das Programm einen Vorschlag. Mit „Übernehmen“ gilt er, bei Verkäufen an Privatkunden in der EU mit dem normalen Steuersatz des Landes. Gebrauchte Ware und Reisen haben eigene Fälle, siehe [Differenzbesteuerung](umsatzsteuer.md#gebrauchte-waren-mit-differenzbesteuerung-verkaufen).
6. Öffnen Sie bei Bedarf „Weitere Angaben“. Dort stehen Bestellnummer, Leitweg-ID, Format, Zahlungsart, Rabatt, Skonto, Währung und Texte. Bei fremder Währung tragen Sie auch den Kurs ein, das Programm holt ihn hier nicht.
7. Klicken Sie auf „Rechnung fertigstellen“ und bestätigen Sie mit „Fertigstellen“.

Der Entwurf speichert sich beim Tippen. Sie können die Seite jederzeit verlassen. Ein Entwurf hat keine Nummer und ist nicht gebucht. Löschen Sie ihn, entsteht keine Lücke.

### Was das Programm dabei tut
- Es vergibt die nächste Rechnungsnummer und legt das PDF im Archiv ab.
- Es bucht Debitor an Erlöse, mit dem Konto des Artikels oder dem Standardkonto für den Steuersatz.
- Es bucht den Abgang geführter Artikel im Lager.
- Es sperrt die Rechnung. Ändern lässt sie sich danach nicht mehr. Die Buchung ist damit noch nicht festgeschrieben.
- Es verschickt nichts. Den Versand starten Sie selbst.

### Häufige Fehler
- **„Es fehlt noch etwas“ erscheint statt der Nummer.** Die Liste nennt, was fehlt, zum Beispiel die Anschrift oder der Tag der Leistung. Ergänzen Sie es und klicken Sie erneut.
- **Es heißt, den Steuersatz gebe es in diesem Land nicht.** Für Verkäufe im One-Stop-Shop gilt der Satz des Landes, in dem der Kunde wohnt. Wählen Sie ihn in der Position.
- **Das Programm warnt vor dem Kreditlimit.** Die Rechnung lässt sich trotzdem fertigstellen. Klären Sie mit dem Mandanten, ob er noch liefern will.
- **Die Rechnung steht als offen in der Liste, obwohl sie bezahlt ist.** Der Stand kommt aus den offenen Posten. Buchen Sie die Zahlung mit der Rechnungsnummer oder gleichen Sie sie aus, siehe [Offene Posten und Mahnungen](mahnungen.md).

## E-Rechnung wählen und versenden

Das Format stellen Sie beim Kunden, in der Rechnung unter „Weitere Angaben“ oder für alle neuen Rechnungen unter [Vorlage und Nummern](/m/:id/auftrag/vorlage) ein.

| Format | Wofür |
|---|---|
| „PDF mit Rechnungsdaten (ZUGFeRD)“ | Unternehmen und Privatkunden. Das PDF ist lesbar und enthält die Daten der E-Rechnung. |
| „XRechnung (Behörden)“ | Behörden. Es entsteht eine XML-Datei und zusätzlich ein PDF zum Lesen. |
| „Nur PDF“ | Kunden, für die keine E-Rechnung nötig ist. |

1. Öffnen Sie die fertige Rechnung und klicken Sie auf „Per E-Mail senden“.
2. Prüfen Sie Adresse, Betreff und Nachricht. Klicken Sie auf „Senden“.
3. Senden Sie auf einem anderen Weg, wählen Sie unter „Mehr“ den Eintrag „PDF herunterladen“ oder „Rechnungsdaten (XML)“. Danach wählen Sie „Als versendet markieren“.

Antworten auf die E-Mail gehen an die Adresse des Mandanten. Eine Übertragung über Peppol gibt es nicht. Laden Sie die XRechnung im Portal der Behörde selbst hoch oder senden Sie sie per E-Mail.

### Häufige Fehler
- **„Noch kein Postausgang“ steht im Fenster.** Die Kanzlei richtet ihn unter [E-Mail](/verwaltung/email) ein. Bis dahin laden Sie das PDF herunter.
- **Die XRechnung lässt sich nicht fertigstellen.** Sie braucht mehr Angaben als andere Rechnungen: Ansprechpartner, Telefon und E-Mail des Mandanten sowie Leitweg-ID oder E-Mail des Kunden.

## Rechnung stornieren oder Gutschrift schreiben

Ist die ganze Rechnung falsch, stornieren Sie. Ist nur ein Teil falsch, schreiben Sie eine Gutschrift.

1. Öffnen Sie die Rechnung und klicken Sie auf „Mehr“.
2. Wählen Sie „Stornieren“ für den ganzen Betrag. Prüfen Sie das Datum, geben Sie den Grund an und bestätigen Sie.
3. Wählen Sie „Gutschrift schreiben“ für einen Teil. Es entsteht ein Entwurf mit allen Positionen der Rechnung.
4. Löschen oder kürzen Sie im Entwurf alles, was nicht gutgeschrieben wird. Stellen Sie ihn dann fertig.

### Was das Programm dabei tut
- Beim Storno entsteht eine Stornorechnung mit eigener Nummer. Die Buchungen werden mit dem Datum des Stornos zurückgenommen. Geführte Artikel gehen zurück ins Lager, Zeiten und Auslagen eines Projekts sind wieder offen.
- Die Gutschrift wird negativ gebucht und nennt die Rechnung, auf die sie sich bezieht.

### Häufige Fehler
- **Nach einer Gutschrift stimmt der Lagerbestand nicht.** Eine Gutschrift bringt Ware nicht zurück ins Lager. Buchen Sie die Menge unter [Lager und Bestellungen](/m/:id/auftrag/lager) mit „Zu- oder Abgang“.
- **Eine Abschlagsrechnung lässt sich nicht stornieren.** Die Schlussrechnung zieht sie schon ab. Stornieren Sie zuerst die Schlussrechnung.

## Vom Angebot zur Rechnung

1. Öffnen Sie [Angebote und Aufträge](/m/:id/auftrag/angebote) und legen Sie ein Angebot an. Der Entwurf funktioniert wie bei der Rechnung.
2. Nimmt der Kunde an, öffnen Sie das Angebot und klicken Sie auf „Auftrag daraus machen“. Lehnt er ab, wählen Sie unter „Mehr“ den Eintrag „Abgelehnt“.
3. Stellen Sie den Auftrag fertig. Er ist die Auftragsbestätigung.
4. Klicken Sie im Auftrag auf „Lieferschein schreiben“ oder wählen Sie unter „Mehr“ den Eintrag „Rechnung schreiben“.
5. Kürzen Sie die Mengen, wenn Sie nur einen Teil liefern oder berechnen. Der Rest bleibt im Auftrag stehen.

Aus jedem Angebot können Sie auch direkt eine Rechnung machen. „Stand des Auftrags“ zeigt, was bestellt, geliefert und berechnet ist. „Gehört dazu“ führt zu allen Belegen des Vorgangs.

Mehrere Lieferscheine eines Kunden fassen Sie zusammen: Wählen Sie sie unter „Lieferscheine“ aus und klicken Sie auf „Sammelrechnung schreiben“. Steuer und Rabatte müssen gleich sein.

Angebote, Aufträge und Lieferscheine werden nicht gebucht. Ein Lieferschein bucht nur den Abgang im Lager.

### Häufige Fehler
- **Ein Auftrag lässt sich nicht stornieren.** Dazu gibt es schon weitere Belege. Stornieren Sie zuerst diese oder wählen Sie „Als erledigt abschließen“.
- **Ein Lieferschein lässt sich nicht stornieren.** Der Abgang im Lager ist schon gebucht. Erfassen Sie die Rücklieferung im Lager mit „Zu- oder Abgang“.

## Abschläge und Schlussrechnung schreiben

1. Öffnen Sie den Auftrag und wählen Sie „Abschlag berechnen“.
2. Geben Sie einen Anteil in Prozent oder einen Betrag ohne Umsatzsteuer ein. Klicken Sie auf „Entwurf anlegen“.
3. Stellen Sie die Abschlagsrechnung fertig und senden Sie sie.
4. Buchen Sie die Zahlung mit der Nummer der Abschlagsrechnung. Fehlt die Nummer, gleichen Sie die Zahlung unter [Offene Posten](/m/:id/op) mit der Rechnung aus.
5. Ist alles geleistet, klicken Sie im Auftrag auf „Schlussrechnung schreiben“. Bezahlte Abschläge sind schon abgezogen.

Für Verkäufe im One-Stop-Shop gibt es keine Abschlagsrechnungen. Schreiben Sie dort eine Rechnung über den ganzen Preis mit dem Tag der Lieferung und ordnen Sie ihr die Zahlungen zu.

### Was das Programm dabei tut
- Bei Mandanten, die bilanzieren, steht der Abschlag zuerst ohne Umsatzsteuer auf einem Verrechnungskonto. Mit der Zahlung bucht das Programm ihn auf erhaltene Anzahlungen und die Umsatzsteuer dazu. Schuldet der Kunde die Steuer (§ 13b UStG), steht der Betrag im Monat der Zahlung in Kennzahl 60.
- Bei der Einnahmenüberschussrechnung zählt der Abschlag als Erlös, wenn er bezahlt ist. Die Umsatzsteuer wird auch hier erst mit der Zahlung fällig.
- Zahlt der Kunde zu viel, bleibt der Rest als Guthaben auf seinem Konto. Gleichen Sie es mit der Schlussrechnung aus.
- Die Schlussrechnung löst die Anzahlungen auf und bucht den ganzen Erlös.

### Häufige Fehler
- **Die Schlussrechnung lässt sich nicht fertigstellen, weil ein Abschlag nicht bezahlt ist.** Buchen Sie zuerst die Zahlung. Kommt sie nicht mehr, stornieren Sie die Abschlagsrechnung.
- **Der Abschlag bleibt nach der Zahlung ohne Umsatzsteuer.** Die Zahlung ist noch keiner Rechnung zugeordnet. Gleichen Sie beide unter [Offene Posten](/m/:id/op) aus. Die Steuer zählt dann für den Monat der Zahlung.

## Wiederkehrende Rechnungen einrichten

1. Öffnen Sie [Wiederkehrende Rechnungen](/m/:id/auftrag/abos) und klicken Sie auf „Neue Vereinbarung“.
2. Wählen Sie Kunde, Positionen, Abstand und „Nächste Rechnung am“. {Zeitraum} im Text ersetzt das Programm durch den berechneten Zeitraum.
3. Prüfen Sie „Umsatzsteuer“. Den Vorschlag des Programms nehmen Sie mit „Übernehmen“ an.
4. Wählen Sie bei „Berechnet wird“, ob der beginnende oder der abgelaufene Zeitraum gilt.
5. Entscheiden Sie, was „Am Stichtag“ geschieht: nur ein Entwurf, eine fertige und gebuchte Rechnung oder dazu gleich der Versand.
6. Speichern Sie.

Voreingestellt ist nur der Entwurf. Den stellen Sie selbst fertig. Mit „Läuft“ pausieren Sie eine Vereinbarung. War das Programm am Stichtag aus, holt es die Rechnungen nach.

### Häufige Fehler
- **Oben auf der Seite steht ein Fehler.** Dann fehlte für die Rechnung eine Angabe oder der Versand klappte nicht. Der Entwurf oder die unversendete Rechnung steht unter [Rechnungen](/m/:id/rechnungen).
- **Die Rechnung bleibt ein Entwurf, weil der Mandant zum One-Stop-Shop angemeldet ist.** Der Kunde ist eine Privatperson in einem anderen EU-Staat, berechnet ist deutsche Steuer. Ändern Sie in der Vereinbarung die Umsatzsteuer. Ist deutsche Steuer richtig, zum Beispiel bei einer Beratung, wählen Sie beim Kunden unter „Umsatzsteuer“ den Fall „Inland“.

## Zeiten und Auslagen eines Projekts abrechnen

1. Öffnen Sie [Projekte und Zeiten](/m/:id/auftrag/projekte) und legen Sie unter „Projekte“ mit „Neues Projekt“ Name und Kunde an. Stundensatz und Budget sind freiwillig.
2. Tragen Sie unter „Zeiten“ Dauer, Projekt und Person ein und drücken Sie die Eingabetaste. „1:30“, „1,5“ und „90m“ bedeuten dasselbe. Mit „Start“ läuft stattdessen eine Uhr, bis Sie auf „Stoppen und eintragen“ klicken.
3. Erfassen Sie unter „Auslagen“, was Sie für den Kunden bezahlt haben. Der Beleg geht zugleich zu den [Belegen](/m/:id/belege) und wird dort gebucht.
4. Öffnen Sie „Abrechnen“. Dort steht alles, was noch auf keiner Rechnung ist. Wählen Sie Projekte aus und klicken Sie auf „Rechnung schreiben“.
5. Entscheiden Sie, ob je Leistung, je Person oder je Zeit eine Position entsteht, und ob ein Stundennachweis anhängt. Mehrere Kunden bekommen je einen Entwurf.
6. Prüfen Sie den Entwurf und stellen Sie die Rechnung fertig.

Leistungen sind Artikel mit der Einheit Stunde. Es gilt der genaueste Satz: erst der des Projekts für Person und Leistung, dann der allgemeine des Projekts, dann der Person, zuletzt der Preis der Leistung. Personen und ihre Sätze stehen unter „Personen und Sätze“. Ist eine Person mit einem Mitarbeiter verknüpft, trägt sie ihre Zeiten im eigenen Zugang selbst ein.

### Was das Programm dabei tut
- Es merkt sich den Stundensatz am Tag der Eingabe. Neue Sätze gelten für offene Zeiten nur, wenn Sie das beim Speichern des Projekts wählen.
- Es sperrt Zeiten, die auf einer Rechnung stehen. Löschen Sie den Entwurf oder stornieren Sie die Rechnung, sind sie wieder offen.
- Der Stundennachweis nennt Tag, Person, Leistung und Dauer, aber keine Sätze. Bei einer XRechnung steckt er in der XML-Datei.

### Häufige Fehler
- **Es fehlt ein Stundensatz.** Tragen Sie ihn im Projekt oder bei der Person ein. Offene Zeiten ohne Satz bekommen ihn dann von selbst.
- **Der Kunde zahlt einen Festpreis.** Dann gilt der nächste Abschnitt.

## Projekt zum Festpreis mit Raten abrechnen

1. Öffnen Sie [Projekte und Zeiten](/m/:id/auftrag/projekte), dort „Projekte“, und legen Sie ein Projekt an oder öffnen Sie eines.
2. Wählen Sie bei „Abrechnung“ die Einstellung „Festpreis“ und tragen Sie den Preis ein. Gibt es schon einen Auftrag des Kunden, wählen Sie ihn aus. Preis und Positionen kommen dann von dort.
3. Klicken Sie auf „Rate hinzufügen“. Eine Rate ist ein Anteil am Preis oder ein Betrag. Fällig wird sie an einem Tag oder mit einem Meilenstein.
4. Speichern Sie. Danach steht neben jeder Rate „Rechnung schreiben“, bei einem Meilenstein zuerst „Erreicht“. Fällige Raten aller Projekte stehen auch unter „Abrechnen“.
5. Prüfen Sie den Entwurf und stellen Sie ihn fertig. Er geht wie jede Rechnung als ZUGFeRD oder XRechnung hinaus.
6. Klicken Sie am Ende auf „Schlussrechnung schreiben“.

**Abschlag oder Teilrechnung?** Ein Abschlag ist eine Zahlung vor dem Ende der Arbeit. Die Umsatzsteuer entsteht, wenn das Geld kommt. Die Schlussrechnung zieht ihn mit seiner Steuer ab (§ 14 Abs. 5 UStG). Eine Teilrechnung gilt für einen fertigen, abgenommenen Teil mit eigenem Preis. Die Umsatzsteuer entsteht sofort, auch ohne Zahlung, und in der Schlussrechnung steht dieser Teil nicht mehr.

### Was das Programm dabei tut
- Es legt mit der ersten Rechnung einen Auftrag an: je Teilrechnung eine Position und eine für den Rest. Preis und Teile stehen danach fest. Offene Abschläge lassen sich weiter ändern.
- Es zieht in der Schlussrechnung nur ab, was bezahlt ist. Ist ein Abschlag noch ganz offen, buchen Sie zuerst die Zahlung oder stornieren Sie ihn.
- Es gibt eine Rate wieder frei, wenn Sie ihren Entwurf löschen oder die Rechnung stornieren.
- Es zeigt im Projekt den Aufwand zu Ihren Stundensätzen neben dem Festpreis.

## Kunden, Artikel und Preise pflegen

1. Öffnen Sie [Kunden](/m/:id/auftrag/kunden) und klicken Sie auf „Neuer Kunde“. Jeder Kunde ist zugleich ein Debitor mit eigenem Konto.
2. Öffnen Sie „Zahlung, Preise und E-Rechnung“ für Zahlungsziel, Skonto, Preisliste, Format, Leitweg-ID und Kreditlimit. Neue Belege übernehmen das.
3. Öffnen Sie [Artikel und Leistungen](/m/:id/auftrag/artikel) und klicken Sie auf „Neuer Artikel“.
4. Tragen Sie Preis, Einheit und Steuersatz ein. Unter „Buchhaltung“ wählen Sie ein Erlöskonto. Bleibt das Feld leer, gilt das Standardkonto.
5. Legen Sie unter „Preislisten“ Nachlässe an und weisen Sie die Liste beim Kunden zu. Mengenpreise tragen Sie beim Artikel ein.

„CSV einlesen“ übernimmt Kunden oder Artikel aus einer Datei. Eine bekannte Nummer aktualisiert den Eintrag. Ein benutzter Artikel wird beim Löschen nur stillgelegt, damit alte Rechnungen stimmen.

## Lager und Bestellungen führen

1. Schalten Sie beim Artikel „Bestand führen“ ein und tragen Sie Mindestbestand und Lieferant ein.
2. Öffnen Sie [Lager und Bestellungen](/m/:id/auftrag/lager). „Bestand“ zeigt Menge und Wert, „Bewegungen“ jeden Zu- und Abgang.
3. Klicken Sie auf „Neue Bestellung“. Sind Artikel unter dem Mindestbestand, steht unter „Bestand“ ein Hinweis mit „Bestellungen vorbereiten“. Der Knopf legt je Lieferant einen Entwurf an. Artikel ohne Lieferant lässt er aus.
4. Kommt die Ware, öffnen Sie die Bestellung und klicken Sie auf „Wareneingang buchen“. Kürzen Sie die Mengen bei einer Teillieferung.
5. Buchen Sie die Rechnung des Lieferanten wie gewohnt unter [Belege](/m/:id/belege).

Für die Inventur wählen Sie im Menü „Inventur“ den Eintrag „Gezählte Mengen eintragen“. „Bestandsliste als PDF“ dient als Zählliste und Nachweis.

### Was das Programm dabei tut
- Es bewertet den Bestand mit dem gleitenden Durchschnitt der Einkaufspreise.
- Es bucht Lagerbewegungen nicht in der Buchführung. Die Bestandsveränderung buchen Sie zum Jahresende unter [Abschlussbuchungen](/m/:id/abschluss/buchungen).

## Umsätze auswerten

1. Öffnen Sie [Umsätze](/m/:id/auftrag/umsatz).
2. Wählen Sie, ob die Tabelle Kunden, Artikel, Gruppen oder Monate zeigt.
3. Vergleichen Sie mit dem Vorjahr oder laden Sie die Tabelle als CSV.

Den Rohertrag zeigt die Tabelle nur für Artikel und Gruppen, und nur wenn überall ein Einkaufspreis steht. Abschläge zählen erst mit der Schlussrechnung. Deshalb kann der Umsatz von der [BWA](/m/:id/bwa) abweichen.

## Vorlage, Texte und Nummern einstellen

Öffnen Sie [Vorlage und Nummern](/m/:id/auftrag/vorlage). Änderungen gelten sofort, aber nur für neue Belege.

- **„Aussehen“:** Logo als PNG oder JPG, Farbe, Fußzeile und GiroCode.
- **„Texte“:** Einleitung und Schluss je Beleg und Sprache sowie der Text der E-Mail.
- **„Vorgaben“:** Zahlungsziel, Skonto, Gültigkeit der Angebote, Kleinunternehmer und das Format neuer Rechnungen.
- **„Nummern“:** Muster und Zähler je Belegart. „Vergebene Nummern“ zeigt die Liste mit Lücken.

### Häufige Fehler
- **Der Mandant hat schon Rechnungen aus einem anderen Programm.** Setzen Sie den Zähler unter „Nummern“ vor der ersten Rechnung weiter. Sonst beginnt das Programm bei eins und Nummern kommen doppelt vor.

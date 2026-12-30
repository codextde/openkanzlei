---
group: Lohn und Personal
order: 300
pages:
  /m/:id/lohn: einen-monat-abrechnen
  /m/:id/mitarbeiter: neuen-mitarbeiter-anlegen
  /m/:id/bewegungsdaten: bewegungsdaten-des-monats-erfassen
  /m/:id/lohn-meldungen: beitragsnachweise-abgeben
  /m/:id/lohn-auswertungen: auswertungen-und-listen-holen
  /m/:id/lohn-einstellungen: lohn-fuer-einen-betrieb-einrichten
  /lohn-monat: alle-mandanten-eines-monats-sehen
---

# Lohn abrechnen

Hier rechnen Sie den Lohn eines Mandanten ab: von den Änderungen des Monats bis zu Abrechnung, Buchung, Zahlung und Meldung. Vorher brauchen Sie die [Lohn-Einstellungen](/m/:id/lohn-einstellungen) des Betriebs und vollständige Daten der Mitarbeiter. Das Programm rechnet und bucht. An Krankenkassen, Minijob-Zentrale, Finanzamt und Bank sendet es nichts von selbst. Auch Tariflohn, Besoldung, Baulohn, Kurzarbeit und Altersteilzeit rechnet es. Die Meldungen dazu geben Sie selbst ab.

## Einen Monat abrechnen

Der Monat läuft in drei Schritten: ansehen, freigeben, festschreiben. Bis zur Freigabe rechnet das Programm jede Änderung sofort neu. Die Monate gehen immer der Reihe nach.

1. Öffnen Sie die [Lohnabrechnung](/m/:id/lohn). Ist oben das ganze Jahr gewählt, sehen Sie den nächsten offenen Monat.
2. Erfassen Sie Änderungen in den [Bewegungsdaten](/m/:id/bewegungsdaten) und bei den [Mitarbeitern](/m/:id/mitarbeiter).
3. Vergleichen Sie oben Gesamtbrutto, Auszahlung und Kosten mit dem Vormonat.
4. Öffnen Sie Zeilen mit dem Zeichen „prüfen“ oder einer auffälligen Differenz. Ein Klick auf einen Betrag zeigt, wie er entstanden ist.
5. Sehen Sie sich unter „Buchungen“ die Buchungsvorschau an.
6. Klicken Sie auf „Freigeben“. Das Ergebnis ist jetzt gespeichert. Mit „Freigabe zurücknehmen“ rechnen Sie wieder offen weiter.
7. Klicken Sie auf „Festschreiben“ und bestätigen Sie. Danach lässt sich der Monat nicht mehr ändern, nur noch korrigieren.
8. Holen Sie sich „Alle Abrechnungen“ als PDF. Den „PDF-Entwurf“ einer Person gibt es schon vorher in ihrer Zeile. Unter „Mehr“ liegen Lohnjournal, Buchungsbeleg und Beitragsnachweise.
9. Erledigen Sie danach die [Zahlungen](lohn.md#loehne-beitraege-und-steuern-bezahlen) und die [Meldungen](/m/:id/lohn-meldungen).

Festschreiben darf nur, wer beim Lohn das Recht zum Abschließen hat. Für künftige Monate ist die Schaltfläche gesperrt.

### Was das Programm dabei tut

- Es bucht die Löhne zum letzten Tag des Monats, je Konto und Kostenstelle und ohne Namen. Das lässt sich in den Einstellungen abschalten.
- Es legt fällige Meldungen zur Sozialversicherung an. Abgeben müssen Sie sie selbst.
- Es erledigt die Frist der Lohnabrechnung und legt die nächsten Fristen an.
- Mitarbeiter mit eigenem Zugang sehen ihre Abrechnung ab diesem Moment.
- Unter „Buchungen“ vergleicht danach die Karte „Abstimmung“ Abrechnung und Buchführung. Rot heißt: Jemand hat eine Lohnbuchung von Hand geändert.

### Häufige Fehler

- **Rot steht, dass Angaben fehlen, „bevor freigegeben werden kann“.** Klicken Sie auf den Namen in der Meldung und tragen Sie die Angabe beim Mitarbeiter nach.
- **Es steht: „Seit der Freigabe haben sich Daten geändert“.** Prüfen Sie die Änderung und klicken Sie auf „Neu freigeben“. Vorher lässt sich der Monat nicht festschreiben.
- **Der Monat lässt sich nicht freigeben, weil ein früherer fehlt.** Rechnen Sie zuerst den genannten Monat ab.

## Bewegungsdaten des Monats erfassen

Bewegungsdaten sind alles, was nur in diesem Monat gilt: Stunden, Überstunden, Zuschläge, Prämien, Vorschüsse. Feste Gehälter gehören zum Mitarbeiter.

1. Öffnen Sie die [Bewegungsdaten](/m/:id/bewegungsdaten) und wählen Sie oben den Monat.
2. Holen Sie eine fehlende Spalte über „Lohnart als Spalte hinzufügen“.
3. Tippen Sie den Wert in die Zelle. **Enter** springt zur nächsten Person, **Tab** zur nächsten Lohnart. Gespeichert wird beim Verlassen der Zelle.
4. Nutzen Sie „Posten mit Text oder Kostenstelle“, wenn auf der Abrechnung ein eigener Text stehen soll oder der Satz abweicht.

Einträge des Vormonats holen Sie mit der Schaltfläche über der Tabelle. Sie kopiert nur, was von Hand erfasst war.

Häufige Lohnarten sind 1100 Überstunden, 1200 bis 1221 Zuschläge für Nacht, Sonntag und Feiertag, 2000 Weihnachtsgeld, 2010 Urlaubsgeld, 2030 Bonus und 8100 Vorschuss.

Urlaub, Krankheit und andere Fehlzeiten tragen Sie unter [Urlaub und Krankheit](/m/:id/abwesenheiten) ein, nicht hier. Den Lohn kürzt das Programm daraus selbst.

### Häufige Fehler

- **Stundenlöhner bekommen zu viel oder zu wenig.** Ohne Eintrag zählen die Stunden aus dem Wochenplan. Tragen Sie die geleisteten Stunden bei Lohnart 1010 ein, dann gelten nur diese.
- **Ein Eintrag lässt sich nicht ändern.** Er kommt aus Arbeitszeiten oder Reisekosten. Ändern Sie ihn dort.
- **Der Monat ist schon festgeschrieben.** Was Sie jetzt eintragen, zahlt die nächste Abrechnung als Korrektur nach.

## Stunden aus einer Datei einlesen

Klicken Sie in den [Bewegungsdaten](/m/:id/bewegungsdaten) auf „Datei einlesen“. Es gehen CSV mit Personalnummer, Lohnart und Menge oder Betrag, LODAS-Dateien und Zeitdateien für Lohn und Gehalt. Unbekannte Lohnarten ordnen Sie einmal zu, das Programm merkt sie sich. Zeilen mit Fehlern stehen in der Vorschau und werden nicht übernommen.

Dieselbe Datei zweimal zählt nur einmal. Eine berichtigte Datei ersetzt nur Werte, die in derselben Zeile stehen. Haben sich Zeilen verschoben, löschen Sie vorher die alten Werte in der Tabelle.

## Löhne, Beiträge und Steuern bezahlen

Nach dem Festschreiben erscheint in der [Lohnabrechnung](/m/:id/lohn) der Reiter „Zahlungen“. Dort stehen Nettolöhne, Vorsorge, Pfändungen und Beiträge. Die Lohnsteuer kommt dazu, sobald alle Monate ihres Zeitraums abgerechnet sind.

1. Angehakt ist alles, was offen ist. Nehmen Sie den Haken weg, wo noch nicht bezahlt werden soll.
2. Klicken Sie auf „In die Zahlungsliste“.
3. Geben Sie die Zahlungen unter [Zahlungen](/m/:id/zahlungen) frei und erzeugen Sie dort die Datei für die Bank.

Lohnzahlungen bekommen immer eine eigene Datei, getrennt von allen anderen Zahlungen. Öffnen kann sie nur, wer das Recht für Lohn hat. Die Nettolöhne gehen als eine Summe von der Bank ab. Auf dem Kontoauszug und in der Buchführung steht deshalb kein einzelner Lohn.

Zahlt der Mandant selbst, wählen Sie „Schon bezahlt“ und nennen den Tag. Beiträge sind meist schon vor der Abrechnung fällig. Sie lassen sich deshalb auch unter [Meldungen](/m/:id/lohn-meldungen) vorab in die Zahlungsliste geben.

### Häufige Fehler

- **Eine Zahlung hat keine gültige Bankverbindung.** Bei Krankenkasse und Finanzamt fehlt die IBAN in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen), sonst beim Mitarbeiter.
- **Eine Überzahlung steht in der Liste.** Das Programm fordert nichts zurück. Klären Sie das mit dem Mitarbeiter.

## Neuen Mitarbeiter anlegen

Am wenigsten tippen Sie mit einem Personalfragebogen: Laden Sie die Person unter [Eintritte](/m/:id/eintritte) ein, siehe [Personal](personal.md). So geht es von Hand:

1. Öffnen Sie [Mitarbeiter](/m/:id/mitarbeiter) und klicken Sie auf „Mitarbeiter anlegen“.
2. Nennen Sie Name, Geburtsdatum, Beschäftigung, Eintritt, Vergütung und „Stunden in der Woche“. Vorgeschlagen ist die volle Woche des Betriebs. Klicken Sie auf „Anlegen“.
3. Ergänzen Sie die Reiter Person, Vertrag, Steuer und Sozialversicherung.
4. Sehen Sie in der Liste nach, ob unter „Daten“ jetzt „vollständig“ steht. Rot hält die Abrechnung auf, Hinweise nicht.

Die Art der Beschäftigung setzt Personengruppe, Beitragsgruppen und Steuerart. Prüfen Sie diese im Reiter „Sozialversicherung“, wenn der Fall besonders liegt. Mehrere Personen übernehmen Sie über „Mehr“ und „Liste einlesen“ aus einer CSV-Datei. Die Vorschau prüft IBAN, Steuer-ID und SV-Nummer. Gelbe Hinweise halten niemanden auf, rote Zeilen werden nicht übernommen.

Die Steuermerkmale ruft das Programm nicht bei der ELStAM-Datenbank ab. Tragen Sie Klasse, Kinderfreibeträge und Kirche nach dem Abruf in Mein ELSTER ein.

### Häufige Fehler

- **Ohne Steuerklasse gilt Klasse VI.** Das kostet den Mitarbeiter Geld. Tragen Sie die Klasse vor der Freigabe ein.
- **Ein Mitarbeiter hat noch einen anderen Job.** Schalten Sie im Reiter „Sozialversicherung“ „Weitere Beschäftigungen“ ein und tragen Sie das Entgelt dort ein. Es zählt für Beitragsgrenzen, Übergangsbereich und Minijob-Grenze mit. Fehlt es, stimmen die Beiträge nicht.
- **„Mindestlohn“ steht als Warnung an der Abrechnung.** Der Lohn liegt unter dem Mindestlohn. Er gilt für alle Arbeitnehmer, auch im Minijob, für Werkstudenten und für freiwillige Praktika von mehr als drei Monaten. Er gilt nicht für Geschäftsführer, Auszubildende, Pflichtpraktika und unter 18 Jahren ohne Berufsabschluss (§ 22 MiLoG). Prüfen Sie die Art der Beschäftigung.
- **Die Ausbildungsvergütung ist zu niedrig.** Es gibt eine Mindestvergütung (§ 17 BBiG). 2026 begonnen sind es 724, 854, 977 und 1.014 € im ersten bis vierten Jahr, 2027 begonnen 764, 902, 1.031 und 1.070 €. Weniger geht nur mit einem Tarifvertrag, an den der Betrieb gebunden ist. Begann die Ausbildung in einem anderen Betrieb, tragen Sie „Ausbildung begonnen am“ ein. In Teilzeit darf die Vergütung im Verhältnis der Stunden sinken. Als volle Woche zählt die häufigste Arbeitszeit im Betrieb, bei Tarifangestellten die der Tabelle. Gilt eine andere, tragen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Frauen und Männer“ unter „Gruppen und Kriterien“ die „Wochenstunden einer Vollzeitstelle“ ein.
- **Löschen geht nicht.** Wer schon eine Abrechnung hat, bleibt gespeichert. Tragen Sie im Reiter „Vertrag“ den Austritt, den Grund und den Tag der Kündigung ein.

## Mitten im Jahr vom alten Programm wechseln

Öffnen Sie bei jedem [Mitarbeiter](/m/:id/mitarbeiter) „Mehr“ und „Vortrag aus anderem Lohnprogramm“. Tragen Sie die Summen des Jahres ein. Ohne sie stimmen Einmalzahlungen, Jahresausgleich und Lohnsteuerbescheinigung nicht. Bei einer Einmalzahlung weist die Abrechnung darauf hin. Den ersten Monat hier legen Sie in den Einstellungen mit „Erster Lohnmonat hier“ fest.

Wählen Sie bei „Jahr“ auch das Vorjahr, wenn von Januar bis März eine Einmalzahlung kommt. Passt sie nicht mehr unter die anteilige Beitragsbemessungsgrenze, zählt sie zum Dezember des Vorjahres (§ 23a Abs. 4 SGB IV). Dafür braucht das Programm SV-Tage und beitragspflichtiges Entgelt des Vorjahres aus dem Lohnkonto. Fehlen sie, steht das an der Abrechnung. Das gilt nur, wenn der Mitarbeiter schon im Vorjahr bei Ihnen war. Werte früherer Arbeitgeber zählen nicht.

Es gilt die Beitragsgruppe vom Dezember. War der Mitarbeiter damals privat versichert, ändern Sie die Beitragsgruppe im Reiter „Sozialversicherung“ mit „Gilt ab“ 1. Januar. War er in den Zweigen verschieden lang versichert, zum Beispiel erst im Minijob ohne Arbeitslosenversicherung, öffnen Sie „In den Zweigen verschieden lang versichert“. Dort tragen Sie die Tage für Kranken und Pflege, Rente und Arbeitslosen getrennt ein.

Hat der Mitarbeiter zum 1. Januar die Krankenkasse gewechselt, gehen die Beiträge für den Dezember an die alte Kasse. Sie stehen im Beitragsnachweis des Zahlungsmonats für die alte Kasse, ebenso geht die Meldung mit Grund 54 dorthin. Sie müssen nichts umbuchen. Die Bankverbindung der alten Kasse tragen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) ein.

Für viele Mitarbeiter lesen Sie die Werte ein: Klicken Sie auf „Mehr“ und „Liste einlesen“. Die CSV-Datei braucht je Jahr die Spalten „SV-Tage 2025“, „KV-Brutto 2025“ und „RV-Brutto 2025“, dazu wenn nötig „ALV-Brutto 2025“, „Steuerbrutto 2025“ und „Sonstige Bezüge 2025“. Wer schon da ist, wird an Personalnummer und Nachname erkannt und bekommt nur die Jahreswerte. Fehlen bei neuen Mitarbeitern die Wochenstunden, trägt das Programm die volle Woche des Betriebs ein und weist darauf hin.

## Gehalt, Bank oder Steuerklasse ändern

1. Öffnen Sie den Mitarbeiter und ändern Sie den Wert im passenden Reiter.
2. Prüfen Sie unten „Gilt ab“. Vorgeschlagen ist der erste noch offene Monat.
3. Klicken Sie auf „Speichern“.

Ab dem genannten Tag gilt der neue Stand. Der alte bleibt für frühere Monate erhalten. Im Reiter „Verlauf“ sehen Sie jede Änderung. Liegt der Tag in einem abgerechneten Monat, rechnet die nächste Abrechnung nach.

## Abgerechneten Monat korrigieren

Sie ändern nie die alte Abrechnung. Sie berichtigen die Daten, und das Programm zahlt den Unterschied nach oder behält ihn ein.

1. Berichtigen Sie Stammdaten, Bewegungsdaten oder Fehlzeiten im betroffenen Monat.
2. Rechnen Sie den nächsten Monat normal ab. Die Zeile des Mitarbeiters trägt den Zusatz „mit Nachberechnung“ und den Monat.
3. Muss es schneller gehen, öffnen Sie den letzten festgeschriebenen Monat und wählen unter „Mehr“ den Punkt „Korrekturlauf“. Geben Sie ihn mit „Korrektur freigeben“ frei und schreiben Sie ihn fest.

Ein Korrekturlauf geht nur für den zuletzt festgeschriebenen Monat und nur innerhalb des Jahres. Änderungen für das Vorjahr kommen mit der nächsten Monatsabrechnung.

### Häufige Fehler

- **Es steht: „Nichts zu korrigieren“.** Die Änderung gilt erst ab einem späteren Tag oder ändert keinen Betrag. Sehen Sie beim Mitarbeiter im Reiter „Verlauf“ nach, ab wann sie gilt.

## Firmenwagen, Dienstrad und Essen abrechnen

- **Firmenwagen** tragen Sie beim Mitarbeiter im Reiter „Steuer“ ein. Der geldwerte Vorteil steht dann jeden Monat in der Abrechnung.
- **Dienstrad:** Klicken Sie im selben Reiter auf „Dienstrad“ und wählen Sie die „Überlassung“. Zahlt der Mitarbeiter aus seinem Lohn, erfassen Sie die Rate zusätzlich als festen Bezug mit Lohnart 5110. Ein S-Pedelec gilt als Firmenwagen.
- **Einzelne Fahrten zur Arbeit** statt der Monatspauschale erfassen Sie als Tage mit Lohnart 3003 in den [Bewegungsdaten](/m/:id/bewegungsdaten). Legen Sie eine Erklärung des Mitarbeiters mit dem Datum jeder Fahrt zum Lohnkonto.
- **Fahrtenbuch:** Die privaten Kosten im Monat rechnen Sie selbst aus. Tragen Sie sie beim Firmenwagen getrennt ein: Kosten mit Vorsteuer und Kosten ohne Vorsteuer.
- **Essen im Betrieb:** Legen Sie Preis und Anbieter einmal in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) fest. Die Zahl der Essen erfassen Sie mit Lohnart 3040.

## Kurzarbeit abrechnen

Erfassen Sie die ausgefallenen Stunden in den [Bewegungsdaten](/m/:id/bewegungsdaten) mit Lohnart 6000, bei Saison-Kurzarbeit mit 6001. Das Programm kürzt den Lohn und berechnet Kurzarbeitergeld und Beiträge. Einen Zuschuss des Betriebs erfassen Sie mit 6010.

War jemand schon vor dem ersten Monat der Kurzarbeit krank, erfassen Sie seine Ausfallstunden mit Lohnart 6002. Er bekommt Krankengeld in Höhe des Kurzarbeitergelds, und Sie zahlen es aus. Schreiben Sie die Krankheitstage in den Text. Im Reiter „Kurzarbeit“ steht unter „Krankengeld für die Krankenkassen“ die Liste, mit der Sie das Geld bei der Kasse zurückholen.

Antrag und Abrechnungsliste für die Agentur für Arbeit erstellt das Programm. Abschicken müssen Sie beides selbst.

1. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Kurzarbeit“ und klicken Sie auf „Kurzarbeit“.
2. Tragen Sie Zeitraum, „Kug-Nummer“ und „Arbeitsausfall-Nummer“ aus dem Bescheid ein. Gilt er nur für eine Abteilung, wählen Sie sie.
3. Schreiben Sie den Lohnmonat fest. Danach steht unter „Anträge“ je Monat eine Zeile.
4. Öffnen Sie die Zeile und klären Sie die Hinweise. Holen Sie sich „Antrag und Liste“ als PDF.
5. Lassen Sie den Antrag unterschreiben und schicken Sie ihn an die Agentur. Klicken Sie dann auf „Beantragt“.
6. Klicken Sie auf „Geld eingegangen“, sobald die Agentur gezahlt hat.

Der Antrag muss innerhalb von drei Monaten bei der Agentur sein. Danach zahlt sie nichts mehr (§ 325 Abs. 3 SGB III). Das Programm trägt die Frist ein. Die Karte „Abgleich mit dem Hauptbuch“ zeigt, ob Anträge und Konto zusammenpassen.

### Häufige Fehler

- **Der Monat steht ohne Bewilligung da.** Für diese Zeit ist kein Bescheid eingetragen. Holen Sie das nach.
- **Nach dem Antrag hat sich etwas geändert.** Das Programm vergleicht Lohn und Angaben mit der abgegebenen Liste. Holen Sie die neue Liste, schicken Sie sie hin und klicken Sie auf „Korrektur beantragt“. Der Reiter „Dateien“ enthält den Korrekturantrag mit den Kennzeichen je Person.
- **Im Antrag fehlt die IBAN.** Tragen Sie die Bank des Mandanten in den [Stammdaten](/m/:id/stammdaten) ein.

## Nach Tarif bezahlen

Mitgeliefert sind die Tabellen des öffentlichen Dienstes: TVöD und TV-L, auch für Pflege, Sozial- und Erziehungsdienst. Dazu kommen Auszubildende nach TVAöD und TVA-L und Ärzte an kommunalen Krankenhäusern. Für den Sozial- und Erziehungsdienst gilt die Tabelle der Kommunen, der Bund hat keine eigene. Jeden anderen Tarif legen Sie als eigene Tabelle an.

1. Öffnen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) den Reiter „Tarif“ und prüfen Sie die „Tariftabellen“.
2. Klicken Sie für einen anderen Tarif auf „Eigene Tabelle“. Tragen Sie Gruppen, Stufen und Beträge ein. Mit „Aus Excel einfügen“ geht es schneller.
3. Wählen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Vertrag“ als „Vergütung“ den Eintrag „Nach Tariftabelle“.
4. Tragen Sie bei „Einstufung“ Tabelle, Gruppe, Stufe und „In dieser Stufe seit“ ein.

Steigt der Tarif, legen Sie bei der eigenen Tabelle mit „Neue Fassung“ die neuen Beträge an. Eine Erhöhung in Prozent rechnet das Programm aus.

### Was das Programm dabei tut

- Es nimmt den Betrag der Tabelle, bei Teilzeit den Anteil. Neue Beträge und die nächste Stufe gelten von selbst ab ihrem Tag.
- Den Aufstieg bestimmt „Nächste Stufe“. Sie können ein Datum setzen oder die Stufe anhalten.
- Elternzeit, unbezahlter Urlaub und Krankheit über 39 Wochen schieben die nächste Stufe hinaus (§ 17 Abs. 3 TVöD und TV-L). Dafür nimmt es die Fehlzeiten. Nach mehr als drei Jahren Unterbrechung, in der Elternzeit nach mehr als fünf, setzen Sie die Stufe selbst.
- Bei Auszubildenden steht statt der Stufe das Ausbildungsjahr. Das nächste Jahr beginnt nach zwölf Monaten.
- Ist eine Tabelle abgelaufen, rechnet es mit den letzten Beträgen weiter und zeigt einen Hinweis.

## Öffentlicher Dienst: Sonderzahlung und Zusatzversorgung

Diese Angaben stehen in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) im Reiter „Tarif“ unter „Öffentlicher Dienst“.

- **Jahressonderzahlung:** Schalten Sie „Jahressonderzahlung im November berechnen“ ein. Einen anderen Betrag erfassen Sie mit Lohnart 1450. Für Auszubildende gelten eigene Regeln, auch wenn sie im Jahr übernommen werden.
- **Krankengeldzuschuss:** Zahlt die Krankenkasse, tragen Sie beim Mitarbeiter unter „Feste Bezüge“ Lohnart 6031 ein. Als „Krankengeld am Tag, brutto“ nehmen Sie den Betrag der Kasse. Tage und Ende des Anspruchs kommen aus den Fehlzeiten.
- **Zusatzversorgung:** Wählen Sie die Kasse. Für eine kommunale Kasse nehmen Sie „Andere Kasse (ZVK)“ und tragen deren Sätze ein.
- **Hohe Entgelte:** Über dem Grenzwert der VBL kommen beim Bund und nach TV-L 8 % für die freiwillige Versicherung dazu (§ 82 VBL-Satzung). Wer schon vor 2002 eine zusätzliche Umlage hatte, bekommt beim Mitarbeiter den Schalter „Zusätzliche Umlage seit 2001“. Dann sind es 9 %, mit Lohnart 5142. Den steuerfreien, den pauschal und den voll versteuerten Teil trennt das Programm.
- **Leistungsentgelt:** Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Öffentlicher Dienst“. Tragen Sie die Bewertung je Person ein und klicken Sie auf „Auszahlen“. Der Betrag steht dann als Lohnart 1440 in den Bewegungsdaten. Solange der Monat offen ist, holen Sie ihn mit „Auszahlung zurücknehmen“ zurück. Danach geht nur eine Korrektur in den Bewegungsdaten.

### Jahresmeldung an die Zusatzversorgungskasse

1. Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Öffentlicher Dienst“.
2. Tragen Sie je Mitarbeiter die „Versicherungsnummer“ der Kasse ein.
3. Prüfen Sie Zeiträume, Schlüssel und Beträge. Mutterschutz, Elternzeit und längere Fehlzeiten haben eigene Zeilen.
4. Hat die Kasse Sie zugelassen, tragen Sie „Zulassungsnummer“ und „Versionsnummer“ ein und laden die „Meldedatei“.
5. Reichen Sie die Datei bei der Kasse ein und erhöhen Sie die „Nummer der Datei“.

Die Datei folgt der DATÜV-ZVE. Die Zulassung beantragen Sie mindestens drei Monate vorher bei der Kasse, bei der VBL mit dem Vordruck VL20. Ohne Zulassung tippen Sie die Werte im Portal ein. Anmeldungen bei der Kasse sind nicht enthalten. Die zusätzliche Umlage steht mit dem Merkmal 17 in der Datei.

### Lohn einer Gemeinde

Bei einer Gemeinde mit eingerichtetem Kontenrahmen bucht das Programm auf die Personalkonten des Landes, in Nordrhein-Westfalen zum Beispiel 5012, 5022 und 5032. Bezahlt wird über die [Gemeindekasse](/m/:id/gemeindekasse).

1. Tragen Sie beim Mitarbeiter unter „Kostenstellen“ das Produkt ein, bei mehreren den Anteil. Ohne Produkt lässt sich die Abrechnung nicht festschreiben.
2. Schreiben Sie die Abrechnung fest. Reichen die Mittel im Haushalt nicht, nennt das Programm Budget und Fehlbetrag.
3. Klicken Sie unter „Zahlungen“ auf „An die Gemeindekasse“. Das ist die Anordnung, Sie brauchen dafür die Anordnungsbefugnis.
4. Zwei Personen der Kasse zahlen im Reiter „Zahlungsläufe“. Die Nettolöhne stehen dort als eine Summe ohne Namen, nur die SEPA-Datei enthält die einzelnen Beträge.

Solange die Kasse nicht gezahlt hat, holen Sie eine Zahlung mit „Zurück“ wieder. Umlage U1 und Insolvenzgeldumlage sind bei Gemeinden ausgeschaltet (§ 11 Abs. 1 Nr. 1 AAG, § 358 Abs. 1 SGB III). Passt ein Konto nicht, geben Sie der Lohnart in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) ein eigenes.

## Beamte bezahlen

Mitgeliefert sind die Besoldungstabellen A und B des Bundes und der Länder Baden-Württemberg, Bayern, Brandenburg, Hessen, Niedersachsen, Nordrhein-Westfalen und Sachsen ab 2025, dazu Familienzuschlag, Zulagen und Anwärter. Für andere Länder legen Sie eine eigene Tabelle an und erfassen Zuschläge mit Lohnart 1475.

1. Tragen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) im Reiter „Tarif“ unter „Versorgungskasse der Beamten“ Name, IBAN und Satz der Umlage ein.
2. Legen Sie die Person unter [Mitarbeiter](/m/:id/mitarbeiter) mit der Beschäftigung „Beamter“ an.
3. Wählen Sie im Reiter „Vertrag“ die „Besoldungstabelle“, dann Besoldungsgruppe, Stufe und „In dieser Stufe seit“.
4. Nennen Sie Laufbahn, Familienstand und Kinder. In Bayern und Nordrhein-Westfalen zählt auch die Mietenstufe oder Ortsklasse der Wohnung.
5. Tragen Sie im Reiter „Sozialversicherung“ die private Kranken- und Pflegeversicherung ein oder „Freiwillig gesetzlich versichert“. Davon hängt die Lohnsteuer ab.

Bei Teilzeit genügen die Stunden an den Wochentagen. Gilt eine kürzere volle Arbeitszeit, etwa im Alter oder bei Schwerbehinderung, steht sie unter „Volle Wochenstunden“.

### Was das Programm dabei tut

- Es zahlt Grundgehalt, Familienzuschlag, Strukturzulage und Amtszulage je in einer Zeile, kürzt nach Kalendertagen und steigt von selbst in der Stufe auf.
- Sonderzahlungen kommen dazu, wo es sie gibt: in Hessen und Sachsen jeden Monat, in Bayern und Niedersachsen im Dezember.
- Bei „Begrenzt dienstfähig“ rechnet es den Zuschlag des Landes. Das erdiente Ruhegehalt ist oft die Untergrenze, das prüfen Sie selbst.
- Bei Krankheit und im Mutterschutz laufen die Bezüge weiter. Ist ein Kind krank, erfassen Sie bezahlte Tage als „Bezahlt frei“.
- Die Lohnsteuer enthält keinen Teil für Renten- und Arbeitslosenversicherung. Es gibt keine Beiträge und keine Meldungen an Krankenkassen.
- Eine pauschale Beihilfe zahlt es steuerfrei aus. Sie steht in Zeile 24a oder 24b der Lohnsteuerbescheinigung.
- Die Bezüge sind am letzten Bankarbeitstag vor dem Monat fällig. Rechnen Sie Beamte deshalb früh genug ab.
- Eine Gemeinde bucht auf eigene Konten, in Nordrhein-Westfalen auf 5011, 5121 und 5041.

### Was Sie selbst prüfen

- **Beträge unter Vorbehalt:** Der Bund zahlt seit April 2025 Abschläge. In Nordrhein-Westfalen fehlt für die Beträge ab 2027 noch das Gesetzblatt. Der Hinweis steht bei der Tabelle und in der ersten Abrechnung.
- **Verheiratete in Nordrhein-Westfalen:** Ab 2027 steckt der Zuschlag im Grundgehalt. Eine Ausgleichszulage erfassen Sie mit Lohnart 1477.
- **Nicht enthalten:** Altersteilzeit und Mehrarbeitsvergütung von Beamten, der Zuschlag bei begrenzter Dienstfähigkeit in Baden-Württemberg, Amtszulagen in Niedersachsen, Überleitungsstufen in Hessen und Ergänzungszuschläge nach dem Einkommen des Ehegatten. Die Beträge tragen Sie als laufende Bezüge ein.
- **Austritt ohne Versorgung:** Das Programm erinnert an die Nachversicherung in der Rentenversicherung (§§ 181 bis 186 SGB VI). Berechnen und melden müssen Sie sie selbst.
- **Pensionsrückstellungen:** Die Werte nennt das Gutachten der Versorgungskasse. Sie buchen sie zum Jahresabschluss.

## Baulohn mit Sozialkasse abrechnen

1. Wählen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) bei „Baugewerbe und Branchenmindestlohn“ die „Sozialkasse“, zum Beispiel SOKA-BAU oder die Malerkasse. Tragen Sie Tarifgebiet und „Betriebskontonummer“ ein.
2. Wählen Sie den „Mindestlohn der Branche“. Das Programm warnt dann, wenn ein Lohn darunter liegt.
3. Legen Sie bei jedem Mitarbeiter im Reiter „Vertrag“ fest, ob er gewerblich oder angestellt ist. Ohne diese Angabe rechnet das Programm keine Beiträge.
4. Rechnen Sie den Monat ab und schreiben Sie ihn fest.
5. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Sozialkasse“. Holen Sie sich das „Blatt zum Eingeben“ und tippen Sie die Werte im Portal der Kasse ein.
6. Klicken Sie danach auf „Gemeldet“.

Den Beitrag zahlen Sie mit den übrigen Lohnzahlungen. Die Winterumlage ist eine eigene Überweisung. Für SOKA-BAU, Gerüstbau und Maler führt das Programm auch die „Urlaubskonten“ nach den Regeln der jeweiligen Kasse. Tragen Sie dort zu Beginn den Vortrag ein: Klicken Sie auf die Zeile des Mitarbeiters.

- **Auszubildende:** Wählen Sie beim Mitarbeiter die „Art der Ausbildung“. Im Reiter „Sozialkasse“ steht dann unter „Ausbildung“, was die Kasse von der Vergütung erstattet: SOKA-BAU, die Sozialkasse des Berliner Baugewerbes, SOKA-DACH oder SOKA Gerüstbau. Fahrtkosten und überbetriebliche Ausbildung beantragen Sie dort gesondert.
- **Maler:** Das Urlaubskonto führt nur Geld, die Tage folgen daraus. Tragen Sie beim Mitarbeiter die Urlaubstage laut Malerkasse ein. Zuschläge für Kurzarbeit, Schlechtwetter oder Ehrenamt gehören in den Vortrag.
- **Gerüstbau:** Lohnausgleich im Winter und Ausfallgeld im Sommer erfassen Sie als eigene Lohnarten.
- **Steinmetze, Garten- und Landschaftsbau:** Diese Kassen nennen ihre Sätze nur im Bescheid. Tragen Sie sie in den Einstellungen ein. Ein Urlaubskonto gibt es dort nicht.
- **Betriebe in Bayern:** Die Konten führt die Urlaubskasse des Bayerischen Baugewerbes. Sätze und Tage sind gleich. Nach einem Austritt ist die Erstattung bis zum 15. des zweiten Monats danach zu melden.
- **Urlaub aus Krankheit** gilt drei Monate länger als der übrige Rest. Betrag und letzter Tag stehen beim Urlaubskonto unter dem Namen.

### Häufige Fehler

- **SOKA-BAU nimmt die Eingabe von Hand nicht mehr an.** Ab Januar 2027 verlangt sie Meldungen aus einem geprüften Lohnprogramm (§ 4 VTV). Das ist dieses Programm nicht. Der Onlineservice geht nur vorübergehend und mit Zustimmung der Kasse. Holen Sie die Zustimmung rechtzeitig ein.
- **Der Beitrag eines Malers fehlt.** Beim Mitarbeiter sind keine Urlaubstage laut Malerkasse eingetragen. Davon hängt der Satz ab.

## Altersteilzeit abrechnen

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Altersteilzeit“. Sie erscheint ab etwa 53 Jahren, wenn das Geburtsdatum eingetragen ist.
2. Wählen Sie das Modell und tragen Sie Beginn, Ende und im Blockmodell „Freistellung ab“ ein.
3. Prüfen Sie Aufstockung und Sicherung gegen Insolvenz. Lassen Sie das volle Gehalt stehen, das Programm halbiert es selbst.

Den Stand sehen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Altersteilzeit“. Dort gibt es das „Konto“ mit dem Wertguthaben als PDF und die Rückstellung zum Jahresende. Die Rückstellung buchen Sie selbst. Den Nachweis der Sicherung geben Sie dem Mitarbeiter alle sechs Monate. Endet die Altersteilzeit vorzeitig, wählen Sie dort „Störfall“. Das Guthaben zahlt das Programm mit dem letzten Lohn aus.

## Wertguthaben für eine Freistellung führen

Mitarbeiter können Lohn ansparen und sich später bezahlt freistellen lassen (§ 7b SGB IV). Steuer und Beiträge fallen erst bei der Auszahlung an.

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Wertguthaben“.
2. Tragen Sie „Vereinbart ab“ und „Einstellung im Monat“ ein. Einzelne Beträge erfassen Sie in den [Bewegungsdaten](/m/:id/bewegungsdaten): 6060 aus laufendem Lohn, 6061 aus einer Einmalzahlung.
3. Steht die Freistellung fest, nennen Sie „Freistellung ab“, „Freistellung bis“ und das „Entgelt in der Freistellung“. Das Programm zahlt dann aus dem Guthaben.
4. Prüfen Sie den Stand in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Wertguthaben“. Dort steht auch, wann der Mitarbeiter seinen Stand in Textform bekommt und ob eine Sicherung gegen Insolvenz fehlt.

Endet die Beschäftigung vorher, wählen Sie dort die Auszahlung. Auch mehrere Teile in verschiedenen Monaten sind möglich. Das Programm rechnet die Beiträge dann nach der SV-Luft der angesparten Monate. Erträge aus einer Geldanlage erfasst es nicht.

## Seeleute abrechnen

Klicken Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Vertrag“ auf „Seefahrt“. Tragen Sie Schiff, Dienststellung und die vier Ziffern der „Kennzahl der Dienststellung“ ein. Die Beiträge richten sich dann nach der Durchschnittsheuer der BG Verkehr, die Lohnsteuer nach dem Verdienst. Verpflegung an Bord und Seemannskasse rechnet das Programm mit. 

Bei Handelsschiffen im Verkehr mit ausländischen Häfen darf der Reeder die Lohnsteuer der Besatzung behalten. Schalten Sie dann „Der Reeder behält die Lohnsteuer ein (§ 41a Abs. 4 EStG)“ ein. Der Betrag steht in der Lohnsteuer-Anmeldung in Kennzahl 33 und wird nicht überwiesen. Das gilt bis zum Lohn für Mai 2027. Ab Januar 2027 geben Sie die Anmeldung mit diesem Betrag in Mein ELSTER ein.

## Betriebsrenten an frühere Mitarbeiter auszahlen

Zahlt der Betrieb selbst Renten, ist er Zahlstelle. Tragen Sie die „Zahlstellennummer“ in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) ein. Legen Sie die Person als „Empfänger einer Betriebsrente“ an und rechnen Sie sie jeden Monat mit ab.

1. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Betriebsrenten“. Er erscheint, sobald es eine Person mit Betriebsrente gibt.
2. Holen Sie sich das „Blatt zum Eingeben“ und geben Sie die Meldung im SV-Meldeportal ein. Klicken Sie danach auf „Abgegeben“.
3. Tragen Sie die Antwort der Krankenkasse mit „Eintragen“ ein. Erst sie sagt, ob Sie Beiträge einbehalten.

Auch hier sendet das Programm nichts selbst. Ab Januar 2027 verlangen die Kassen zusätzlich eine Meldung zum Zahlstellenkonto. Sie steht mit den Meldungen der Zahlstelle im Reiter „Dateien“. Geben Sie sie im Portal ein. Ändern sich Name, Anschrift oder Ansprechpartner, entsteht dort eine Änderung. Tragen Sie dazu unter „Angaben“ bei „Neue Angaben der Zahlstelle gelten ab“ den Tag ein. Ein Konto zu schließen ist im Verfahren nicht vorgesehen.

## Pfändung oder Abtretung erfassen

1. Öffnen Sie beim Mitarbeiter den Reiter „Bezüge und Abzüge“ und dort „Pfändungen und Abtretungen“.
2. Wählen Sie die Art und nennen Sie Gläubiger, Aktenzeichen, Forderung und Bankverbindung.
3. Tragen Sie „Zugestellt am“ genau ein. Dieser Tag bestimmt den Rang bei mehreren Pfändungen.
4. Nennen Sie die Zahl der unterhaltsberechtigten Personen. Bei Unterhalt brauchen Sie zusätzlich den unpfändbaren Betrag aus dem Beschluss.

Das Programm rechnet nach der Tabelle zu § 850c ZPO, zieht ab und stellt die Zahlung bereit. Es hört auf, wenn die Forderung getilgt ist.

### Erklärung an den Gläubiger (§ 840 ZPO)

Verlangt der Gläubiger im Beschluss eine Erklärung, hat der Betrieb zwei Wochen ab Zustellung Zeit. Die Frist steht im Fristenbuch.

1. Klicken Sie in der Zeile der Pfändung auf die Angabe unter „Erklärung § 840 ZPO“.
2. Ergänzen Sie die Anschrift des Gläubigers. Prüfen Sie, ob „Forderung wird anerkannt“ stimmt, und nennen Sie sonst den Grund.
3. Holen Sie den Brief als PDF, verschicken Sie ihn und klicken Sie auf „Verschickt“. Er liegt danach bei den Dokumenten des Mitarbeiters.

Will der Gläubiger keine Erklärung, klicken Sie auf „Nicht verlangt“.

## Einsatz im Ausland abrechnen

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Steuer“ und klicken Sie auf „Auslandseinsatz“.
2. Tragen Sie Land, ersten und letzten Tag ein. Beantworten Sie, wer den Lohn trägt und ob eine Betriebsstätte dort beteiligt ist.
3. Lesen Sie die Prüfung darunter. Sie zählt die Tage nach dem Abkommen und nennt den Zeitraum. Ist er für ein Land nicht geprüft, steht das dabei.
4. Bleibt der Lohn hier steuerfrei, tragen Sie die Bescheinigung des Finanzamts ein. Ohne sie rechnet das Programm mit voller Lohnsteuer.
5. Klicken Sie für die Sozialversicherung auf „A1 beantragen“. Den Antrag geben Sie im SV-Meldeportal ein.

Das Programm teilt den Lohn nach Arbeitstagen auf und schreibt den freien Teil in die Lohnsteuerbescheinigung. Eine Steuererklärung im Einsatzland erstellt es nicht. Ob der Mitarbeiter die Steuer im Einsatzland nachweist, prüft das Finanzamt erst in seiner Steuererklärung (§ 50d Abs. 8 und 9 EStG).

Vereinbaren Sie, dass der Betrieb die Steuer im Einsatzland trägt, schalten Sie „Hypothetische Steuer einbehalten“ ein. Das Programm behält dann mit Lohnart 8017 ein, was in Deutschland anfiele. Der Abzug mindert den steuerpflichtigen Lohn. Für die Beiträge gibt es keine veröffentlichte Regel, sie bleiben ungekürzt. Klären Sie das mit der Krankenkasse.

### Grenzgänger

Wer in Frankreich, der Schweiz oder Österreich wohnt und täglich zurückkehrt, bekommt beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Steuer“ den Eintrag „Grenzgänger“.

- Wählen Sie „Wohnt in“ und tragen Sie die Bescheinigung des Finanzamts ein. Ohne sie rechnet das Programm mit voller Lohnsteuer.
- Für Frankreich und Österreich fällt mit der Bescheinigung keine deutsche Lohnsteuer an, für die Schweiz höchstens 4,5 % (Art. 15a des Abkommens).
- Zählen Sie die Tage ohne Rückkehr. Sind es zu viele, gilt das ganze Jahr volle Lohnsteuer, und die nächste Abrechnung rechnet nach.

Beiträge zur Sozialversicherung bleiben in Deutschland.

### Entsandt nach Deutschland

Schickt ein Arbeitgeber im Ausland jemanden zu Ihnen, legen Sie ihn als Mitarbeiter an. Klicken Sie im Reiter „Steuer“ auf „Entsandt nach Deutschland“.

1. Tragen Sie Land, Zeitraum und „Arbeitgeber im Ausland“ ein. Beantworten Sie „Wer trägt den Lohn?“.
2. Lesen Sie die Prüfung. Sie zeigt, ob die Steuer ab dem ersten Tag anfällt oder nach dem Abkommen entfällt.
3. Liegt die A1 des Heimatlands vor, schalten Sie das ein. Dann fallen hier keine Beiträge an.
4. Lohn, den das Ausland zahlt, erfassen Sie jeden Monat mit Lohnart 1655. Er wird versteuert, aber nicht ausgezahlt.

## Netto vereinbaren

- **Jeden Monat netto:** Wählen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Vertrag“ bei „Abzüge“, was der Betrieb übernimmt. Das eingetragene Gehalt gilt dann als Netto. Lohnart 1096 zeigt die übernommenen Abzüge.
- **Eine Zahlung netto:** Erfassen Sie sie in den [Bewegungsdaten](/m/:id/bewegungsdaten) mit Lohnart 2095. Das Programm rechnet Steuer und Beiträge darauf hoch und weist sie mit Lohnart 2096 aus.

Übernommene Abzüge sind selbst Lohn. Sie kosten deshalb mehr als der Abzug (R 39b.9 LStR).

## Mutterschutz abrechnen

Tragen Sie die Schutzfrist als Fehlzeit „Mutterschutz“ ein. Den Zuschuss zum Mutterschaftsgeld rechnet das Programm aus den letzten drei Abrechnungen davor, mit Lohnart 6020.

- Krankheit, Kurzarbeit und Einmalzahlungen in diesen Monaten senken oder erhöhen ihn nicht. Unentschuldigte Tage schon.
- Ändert sich der Lohn auf Dauer, gilt der neue für alle drei Monate. Ändert er sich in der Schutzfrist, gilt er ab diesem Tag (§ 21 MuSchG).
- Fehlen Abrechnungen, nimmt es den vereinbarten Lohn und weist darauf hin.

Bei Provision, Akkord oder Zuschlägen zählt für Urlaub und Krankheit der Schnitt der Zeit davor (§ 11 BUrlG, § 4 EFZG). Das Programm erinnert daran. Den Betrag erfassen Sie mit Lohnart 1080 oder 1082.

## Betriebsrente, Vermögenswirksame Leistungen und Darlehen

Alle drei stehen beim Mitarbeiter im Reiter „Bezüge und Abzüge“. Für die Betriebsrente wählen Sie den Weg, zum Beispiel „Direktversicherung“, und tragen „Entgeltumwandlung im Monat“ und „Anteil Arbeitgeber“ ein. Steuerfreie und beitragsfreie Grenzen verteilt das Programm selbst. Bei einem Darlehen nennen Sie Betrag und Rate. Die Rate endet mit der Schuld.

Dasselbe Verfahren gilt für feste Zulagen: unter „Feste Bezüge“ mit Lohnart, Betrag und Zeitraum.

### Häufige Fehler

- **Ein Vertrag lässt sich nicht löschen.** Es wurde schon damit abgerechnet. Tragen Sie ein Ende ein.

## Beitragsnachweise abgeben

Das Programm rechnet, prüft und stellt die Angaben zusammen. Es übermittelt nichts an die Sozialversicherung. Sie geben die Werte im SV-Meldeportal ein.

1. Öffnen Sie [Meldungen](/m/:id/lohn-meldungen) und den Reiter „Beitragsnachweise“. Oben steht, bis wann der Nachweis bei der Kasse sein muss.
2. Klicken Sie auf „Blatt zum Eingeben“ und tippen Sie die Werte ins Portal.
3. Klicken Sie bei der Krankenkasse auf „Abgegeben“. Tragen Sie Datum und Ticket ein und wählen Sie „Als abgegeben vermerken“.

Vor dem Festschreiben sind die Beiträge geschätzt. Ein Unterschied geht in den nächsten Nachweis. Nach dem Vermerk sind die Zahlen des Nachweises fest. Zurücknehmen lässt er sich nicht.

## An- und Abmeldungen und Erstattungen erledigen

- **An- und Abmeldungen** entstehen bei Eintritt, Austritt, Kassenwechsel, langen Fehlzeiten und zum Jahresende. Abmeldung und Jahresmeldung erscheinen erst, wenn der letzte Monat festgeschrieben ist.
- **Fehlen Angaben**, steht das in der Zeile. Ergänzen Sie sie beim Mitarbeiter. Geben Sie die Meldung dann im SV-Meldeportal ein und klicken Sie auf „Abgegeben“.
- **Nach einer späteren Änderung** stehen eine Stornierung und eine neue Meldung in der Liste.
- **Sofortmeldung und Krankmeldung (eAU)** gehen ebenfalls nur von Hand im Portal. Welche Krankschreibung noch fehlt, zeigt der Reiter „Dateien“ unter „Krankschreibungen abrufen (eAU)“.
- **„Erstattung U1, U2“** zeigt je Monat, was die Kasse für Krankheit und Mutterschaft erstattet. Den Antrag stellen Sie im Portal.
- **Meldebescheinigungen** für die Mitarbeiter stehen im Reiter „An- und Abmeldungen“. Es kommen nur abgegebene Meldungen hinein. „Alle als PDF“ holt sie auf einmal, der Mitarbeiter findet seine auch im eigenen Zugang.
- **„Bescheinigungen“** sammelt, was Kassen, Rentenversicherung und Ämter fragen: Krankengeld, Kind krank, Mutterschaftsgeld, Verletztengeld, Übergangsgeld, Elterngeld, Zuzahlung zur Reha, mehrere Beschäftigungen, A1 mit Ausnahmevereinbarung, Arbeitsbescheinigung und Nebeneinkommen. Das „Blatt zum Eingeben“ hat die Reihenfolge des Portals.
- **„ELStAM“** hilft beim Abgleich: Vergleichen Sie die Liste einmal im Monat mit Mein ELSTER. Haken Sie an, was stimmt, und klicken Sie auf „Stimmt mit ELStAM“.

## Dateien für die Sozialversicherung prüfen

Unter [Meldungen](/m/:id/lohn-meldungen) baut der Reiter „Dateien“ aus allem, was offen ist, die Datensätze der Sozialversicherung: Meldungen, Beitragsnachweise, Erstattungen, Bescheinigungen, A1, Krankschreibungen, Kurzarbeitergeld, Betriebsrenten, Betriebsdaten und Lohnnachweis. Er prüft sie nach den veröffentlichten Regeln und nennt die amtliche Fehlernummer. Senden darf das Programm sie nicht. Dafür fehlt die Systemprüfung der ITSG. Die Abgabe bleibt deshalb beim SV-Meldeportal.

1. Klicken Sie unter „Angaben“ auf „Bearbeiten“. Tragen Sie Ansprechpartner, Unfallversicherung und Unternehmensnummer ein. Ist die Kanzlei Absender, nennen Sie ihre Betriebsnummer.
2. Ergänzen Sie, was unter „Es fehlt noch etwas“ steht.
3. Öffnen Sie eine Zeile unter „Bereit“. Fehler stehen oben, mit der Stelle, an der Sie die Angabe ändern.
4. Mit „Datei schreiben“ speichern Sie die Datei. Sie liegt danach unter „Geschriebene Dateien“.

Beim Antrag auf Kurzarbeitergeld gibt der Arbeitgeber Erklärungen ab. Lesen Sie sie und haken Sie „Der Arbeitgeber hat das bestätigt“ an. Hat jemand in Kurzarbeit gekündigt, braucht der Antrag den Tag: Tragen Sie ihn beim Mitarbeiter im Reiter „Vertrag“ unter „Gekündigt am“ ein. Ändert sich nach dem Antrag etwas, steht hier die Korrektur mit allen Personen bereit.

Fällt eine Krankheit weg oder begann sie an einem anderen Tag, steht „Abruf zurückziehen“ bereit, solange die Krankenkasse noch prüfen kann.

Ändern sich Name, Anschrift oder Rechtsform des Betriebs, wählen Sie unter „Angaben“ den Grund bei „Betriebsdaten melden“. Im Dezember steht der Stammdatenabruf der Unfallversicherung bereit, im Januar und Februar der Lohnnachweis.

## Rückmeldungen der Krankenkassen einlesen

Krankenkassen, Rentenversicherung und Bundesagentur antworten mit Dateien. Das Programm liest sie, ordnet jede Antwort ihrem Vorgang zu und macht einen Vorschlag. Von selbst ändert es nichts.

1. Entschlüsseln Sie die Datei zuerst in dem Programm, mit dem Sie sie abholen.
2. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Dateien“ und klicken Sie unter „Rückmeldungen“ auf „Einlesen“.
3. Öffnen Sie eine Zeile. Der Vorschlag steht auf dem Knopf, zum Beispiel „Beim Mitarbeiter eintragen“ oder „Wieder öffnen“.
4. Gibt es nichts zu übernehmen, klicken Sie auf „Erledigt“.

- **Fehlermeldungen** nennen die amtliche Fehlernummer. „Wieder öffnen“ nimmt den Vermerk „Abgegeben“ zurück. Berichtigen Sie dann die Angaben und melden Sie neu.
- **Krankschreibungen:** Weicht das Ende ab, wählen Sie, ob das Programm es ändert oder nur den Nachweis vermerkt.
- **Erstattungen:** Die Entscheidung der Krankenkasse steht danach auch im Reiter „Erstattung U1, U2“.
- **Höhe des Krankengelds:** Der neue Betrag gilt für den Zuschuss ab dem Tag der Rückmeldung. Die Zeit davor bleibt, wie sie war.
- **A1-Bescheinigungen** kommen mit „Beim Mitarbeiter ablegen“ in seine Unterlagen.
- **Passt niemand eindeutig**, wählen Sie den Mitarbeiter selbst.
- **„Rückmeldung nicht lesbar“** steht da, wenn der gespeicherte Inhalt beschädigt ist. Lesen Sie die Datei noch einmal ein.

Rückmeldungen für andere Betriebe in derselben Datei zählt das Programm nur. Lesen Sie die Datei dort noch einmal ein. Eine Liste aus Mein ELSTER lässt sich nicht einlesen, dafür gibt es kein veröffentlichtes Format.

## Lohnsteuer-Anmeldung übergeben

1. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Lohnsteuer-Anmeldung“.
2. Prüfen Sie die Summen und klicken Sie auf „An ELSTER übergeben“. Das geht erst, wenn alle Monate des Zeitraums festgeschrieben sind.
3. Öffnen Sie die [Übermittlungen](/m/:id/uebermittlungen). Erst dort geben Sie die Anmeldung wirklich ab.

Für 2027 kann das Programm Anmeldungen mit pauschaler Lohnsteuer noch nicht senden. Die Seite nennt dann die Kennzahlen. Geben Sie die Werte in Mein ELSTER ein und wählen Sie bei der Übermittlung „Von Hand übermittelt“.

Ändert sich danach etwas, erscheint „Berichtigte Anmeldung übergeben“. Ohne Steuernummer in den [Stammdaten](/m/:id/stammdaten) geht es nicht weiter.

## Jahreswechsel im Lohn erledigen

1. Schreiben Sie den Dezember fest. Den Lohnsteuer-Jahresausgleich rechnet das Programm darin mit, je nach Einstellung.
2. Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Jahresende“. Arbeiten Sie die Punkte unter „Noch nicht endgültig“ ab.
3. Drucken Sie die Lohnsteuerbescheinigungen mit „Alle als PDF“.
4. Klicken Sie auf „Übermittlung vorbereiten“. Die Bescheinigungen liegen dann bei den Übermittlungen. Tragen Sie sie in Mein ELSTER ein. Abgabe ist bis Ende Februar, der Tag steht auf der Seite.
5. Geben Sie den Lohnnachweis für die Berufsgenossenschaft bis 16. Februar im SV-Meldeportal ein. Entgelt, Stunden und Personen stehen auf der Seite. Die Excel-Datei enthält auch die Einzelaufstellung, die Sie aufbewahren müssen. Verdient jemand mehr, als die Satzung ansetzt, tragen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) den „Höchstjahresarbeitsverdienst“ ein.
6. Prüfen Sie ab 20 Arbeitsplätzen die Anzeige für schwerbehinderte Menschen. „Monate eintragen“ ergänzt Monate vor dem ersten Lohn hier. „Für IW-Elan“ erzeugt die Dateien. Abgabe ist bis 31. März.

Fällt ein letzter Tag auf Samstag, Sonntag oder Feiertag, gilt der nächste Werktag (§ 108 Abs. 3 AO, § 26 Abs. 3 SGB X). Das Programm nennt den neuen Tag und dazu den ursprünglichen. Das betrifft Lohnsteuer-Anmeldung, Lohnsteuerbescheinigungen, An- und Abmeldungen, Lohnnachweis und die Meldung an die Sozialkasse. Nicht verschoben werden Beiträge und Beitragsnachweise, sie richten sich nach Bankarbeitstagen. Auch die Sofortmeldung wartet nicht. Bei der Anzeige für schwerbehinderte Menschen bleibt es beim 31. März, weil die Agentur für Arbeit keinen späteren Tag nennt.

Die Tabelle „Neue Werte“ im Reiter „Jahresende“ zeigt, was sich im neuen Jahr ändert. Die neuen Rechengrößen gelten ab Januar von selbst. Sie kommen mit dem Programm, ebenso die Sätze der Krankenkassen. Sorgen Sie deshalb dafür, dass vor der ersten Abrechnung im Januar die neueste Version läuft.

## Auswertungen und Listen holen

[Lohnauswertungen](/m/:id/lohn-auswertungen) hat immer sechs Reiter. „Personalkosten“ zeigt Kosten, Verlauf und Krankheit aus festgeschriebenen Monaten. „Journal und Konten“ liefert Lohnjournal, Lohnkonten, Entgeltabrechnungen und Beitragsabrechnung als PDF oder Excel. „Jahresende“ sammelt die Arbeiten zum Jahreswechsel. „Frauen und Männer“, „Verdiensterhebung“ und „Betriebsprüfung“ stehen in den nächsten drei Abschnitten. Nur wenn es sie im Betrieb gibt, kommen „Altersteilzeit“, „Wertguthaben“ und „Öffentlicher Dienst“ dazu.

Einen Verdienstnachweis für Bank oder Amt finden Sie beim Mitarbeiter unter „Mehr“ und „Verdienstbescheinigung“. Die Arbeitsbescheinigung für die Agentur für Arbeit legen Sie unter [Meldungen](/m/:id/lohn-meldungen) im Reiter „Bescheinigungen“ an. Eingeben müssen Sie sie im SV-Meldeportal.

## Entgelt von Frauen und Männern vergleichen

Der Reiter „Frauen und Männer“ in den [Lohnauswertungen](/m/:id/lohn-auswertungen) vergleicht das Entgelt je Stunde aus den festgeschriebenen Monaten. „Was gilt“ nennt die Pflichten nach dem Entgelttransparenzgesetz.

1. Klicken Sie auf „Gruppen und Kriterien“. Fassen Sie gleiche und gleichwertige Arbeit zusammen und beschreiben Sie, wie das Entgelt festgelegt wird.
2. Holen Sie den Bericht über „Ausgeben“ als PDF oder für Excel. Bei zu wenigen Personen bleiben die Werte einer Gruppe verdeckt.
3. Fragt ein Mitarbeiter nach dem Entgelt des anderen Geschlechts, klicken Sie auf „Auskunft erteilen“. „Brief als PDF“ enthält die Antwort.

## Verdiensterhebung melden

Nur Betriebe in der Stichprobe melden ihre Verdienste jeden Monat an das Statistische Landesamt.

1. Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Verdiensterhebung“. Tragen Sie unter „Berichtseinheit“ Nummer und Tarifbindung ein.
2. Schreiben Sie den Monat fest und klären Sie, was unter „Es fehlt noch“ steht.
3. Klicken Sie auf „CSV für CORE“ und laden Sie die Datei dort hoch. Vermerken Sie danach die Abgabe.

## Betriebsprüfung der Rentenversicherung vorbereiten

Die Rentenversicherung prüft Arbeitgeber mindestens alle vier Jahre (§ 28p SGB IV) und will die Lohndaten dafür elektronisch (euBP). OpenKanzlei erstellt und prüft diese Dateien, darf sie aber nicht senden: Dafür braucht ein Programm das Zertifikat der ITSG.

1. Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Betriebsprüfung“. Tragen Sie unter „Angaben“ Anlass und Ansprechpartner ein.
2. Wählen Sie den Zeitraum. Verlangt sind volle Kalenderjahre, ab dem Jahr vor dem Prüfzeitraum bis zum letzten abgerechneten Monat. Die Datei entsteht aus den festgeschriebenen Monaten, mit allen Korrekturen, Stammdaten, Wertguthaben, Seeleuten und Beitragsnachweisen.
3. Beheben Sie, was als Fehler in der Liste steht. Darunter steht, wo die Angabe hingehört.
4. „Datei Lohn“ und „Datei Buchführung“ speichern die Dateien. Die Buchführung gilt für das Wirtschaftsjahr in der Leiste oben, und Sie brauchen dafür das Recht auf das Rechnungswesen.

Rechnet der Betrieb nur mit OpenKanzlei ab, beantragen Sie bei seinem Rentenversicherungsträger die Befreiung von der elektronischen Übermittlung. Die Rentenversicherung hat sie am 21. Dezember 2026 bis Ende 2027 verlängert. Lohnjournal, Lohnkonten und Beitragsabrechnung für den Prüfer finden Sie unter „Journal und Konten“.

## Lohn für einen Betrieb einrichten

1. Öffnen Sie die [Lohn-Einstellungen](/m/:id/lohn-einstellungen), Reiter „Betrieb“.
2. Tragen Sie Betriebsnummer, Ansprechperson, Zahltag und den Rhythmus der Lohnsteuer-Anmeldung ein.
3. Setzen Sie „Erster Lohnmonat hier“. Für frühere Monate legt das Programm keine Meldungen an.
4. Prüfen Sie „So wird gerechnet“: Teilmonate, Beitragsnachweis vor der Abrechnung, Jahresausgleich, Umlage U1 und Insolvenzgeldumlage.
5. Tragen Sie die Bankverbindungen der Kassen und des Finanzamts ein oder wählen Sie „Lastschrift“.
6. Ergänzen Sie Berufsgenossenschaft und Gefahrtarifstellen, bei Verpflegung auch „Essen im Betrieb“. Klicken Sie auf „Speichern“.

Für einen Baubetrieb kommt die [Sozialkasse](lohn.md#baulohn-mit-sozialkasse-abrechnen) dazu, für einen Tarif der Reiter [Tarif](lohn.md#nach-tarif-bezahlen).

## Eigene Lohnart anlegen

Suchen Sie zuerst in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) im Reiter „Lohnarten“ unter „Alle“. Fehlt sie wirklich, klicken Sie auf „Eigene Lohnart“. Sie bestimmen Steuer, Sozialversicherung, Pfändung, Konto und die Zeile der Lohnsteuerbescheinigung. Eine benutzte Lohnart lässt sich nur noch ausblenden.

## Alle Mandanten eines Monats sehen

[Lohn aller Mandanten](/lohn-monat) zeigt, wie weit die Kanzlei ist. Je Mandant sehen Sie Stand, Beitragsnachweise, Lohnsteuer und offene Meldungen. Wählen Sie „Noch zu tun“ für den Rest des Monats. Ein Klick auf die Zeile öffnet die Abrechnung des Mandanten.

Steht dort „Vormonat offen“, rechnen Sie erst den früheren Monat ab. Mehrere Mandanten auf einmal abrechnen geht nicht.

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

Zuschläge für Nacht, Sonntag und Feiertag sind frei, soweit der Lohn einer Stunde (Grundlohn) höchstens 50 € beträgt, ohne Sozialbeiträge bis 25 € (§ 3b EStG). Für Lohn ab Januar 2027 zählt dafür nur noch steuerpflichtiger Lohn. Nicht mehr mit zählen:

- Lohn, den ein Mitarbeiter in eine Unterstützungskasse, eine Direktzusage, ein Fahrrad oder ein Fahrzeug umwandelt
- Lohn, der in ein Wertguthaben geht
- der steuerfreie Teil der Aktivrente

Dadurch wird ein Teil des Zuschlags steuer- und beitragspflichtig. Das Programm rechnet ihn aus, zeigt ihn mit Lohnart 1240 und nennt im Rechenweg den Grund. Stunden vom Dezember 2026, die erst mit dem Januar bezahlt werden, tragen Sie im Dezember ein. Für sie gilt noch der alte Grundlohn.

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

Die Art der Beschäftigung setzt Personengruppe, Beitragsgruppen und Steuerart. Prüfen Sie diese im Reiter „Sozialversicherung“, wenn der Fall besonders liegt. Namen gehören so in die Felder, wie sie im Sozialversicherungsausweis stehen: Vorsatzwörter wie „von“ klein vor den Nachnamen, „Freiherr“ oder „Gräfin“ in den „Namenszusatz“, „bei Meier“ in den „Adresszusatz“. Mehrere Personen übernehmen Sie über „Mehr“ und „Liste einlesen“ aus einer CSV-Datei. Die Vorschau prüft IBAN, Steuer-ID und SV-Nummer. Gelbe Hinweise halten niemanden auf, rote Zeilen werden nicht übernommen.

Die Steuermerkmale ruft das Programm nicht bei der ELStAM-Datenbank ab. Tragen Sie Klasse, Kinderfreibeträge und Kirche nach dem Abruf in Mein ELSTER ein.

### Häufige Fehler

- **Ohne Steuerklasse gilt Klasse VI.** Das kostet den Mitarbeiter Geld. Tragen Sie die Klasse vor der Freigabe ein.
- **Ein Mitarbeiter hat noch einen anderen Job.** Schalten Sie im Reiter „Sozialversicherung“ „Weitere Beschäftigungen“ ein und tragen Sie das Entgelt dort ein. Es zählt für Beitragsgrenzen, Übergangsbereich und Minijob-Grenze mit. Fehlt es, stimmen die Beiträge nicht.
- **„Mindestlohn“ steht als Warnung an der Abrechnung.** Der Lohn liegt unter dem Mindestlohn. Er gilt für alle Arbeitnehmer, auch im Minijob, für Werkstudenten und für freiwillige Praktika von mehr als drei Monaten. Er gilt nicht für Geschäftsführer, Auszubildende, Pflichtpraktika und unter 18 Jahren ohne Berufsabschluss (§ 22 MiLoG). Prüfen Sie die Art der Beschäftigung.
- **Die Ausbildungsvergütung ist zu niedrig.** Es gibt eine Mindestvergütung (§ 17 BBiG). 2026 begonnen sind es 724, 854, 977 und 1.014 € im ersten bis vierten Jahr, 2027 begonnen 764, 902, 1.031 und 1.070 €. Weniger geht nur mit einem Tarifvertrag, an den der Betrieb gebunden ist. Begann die Ausbildung in einem anderen Betrieb, tragen Sie „Ausbildung begonnen am“ ein. In Teilzeit darf die Vergütung im Verhältnis der Stunden sinken. Als volle Woche zählt die häufigste Arbeitszeit im Betrieb, bei Tarifangestellten die der Tabelle. Gilt eine andere, tragen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Frauen und Männer“ unter „Gruppen und Kriterien“ die „Wochenstunden einer Vollzeitstelle“ ein.
- **Löschen geht nicht.** Wer schon eine Abrechnung hat, bleibt gespeichert. Tragen Sie im Reiter „Vertrag“ den Austritt, den Grund und den Tag der Kündigung ein. Der Austritt gilt immer ab dem letzten Arbeitstag, auch wenn Sie ihn später eintragen: Zu viel gezahlte Monate rechnet die nächste Abrechnung nach, die Abmeldung entsteht sofort.

## Mitten im Jahr vom alten Programm wechseln

Öffnen Sie bei jedem [Mitarbeiter](/m/:id/mitarbeiter) „Mehr“ und „Vortrag aus anderem Lohnprogramm“. Tragen Sie die Summen des Jahres ein. Ohne sie stimmen Einmalzahlungen, Jahresausgleich und Lohnsteuerbescheinigung nicht. Bei einer Einmalzahlung weist die Abrechnung darauf hin. Bei Mitarbeitern, die im Lauf des Jahres zu Ihnen gewechselt sind, gehört der Lohn früherer Arbeitgeber als „Steuerbrutto laufend“ dazu, er zählt für die Steuer auf Einmalzahlungen (§ 39b Abs. 3 EStG). Den ersten Monat hier legen Sie in den Einstellungen mit „Erster Lohnmonat hier“ fest.

Wählen Sie bei „Jahr“ auch das Vorjahr, wenn von Januar bis März eine Einmalzahlung kommt. Passt sie nicht mehr unter die anteilige Beitragsbemessungsgrenze, zählt sie zum Dezember des Vorjahres (§ 23a Abs. 4 SGB IV). Dafür braucht das Programm SV-Tage und beitragspflichtiges Entgelt des Vorjahres aus dem Lohnkonto. Fehlen sie, steht das an der Abrechnung. Das gilt nur, wenn der Mitarbeiter schon im Vorjahr bei Ihnen war. Werte früherer Arbeitgeber zählen nicht.

Es gilt die Beitragsgruppe vom Dezember. War der Mitarbeiter damals privat versichert, ändern Sie die Beitragsgruppe im Reiter „Sozialversicherung“ mit „Gilt ab“ 1. Januar. War er in den Zweigen verschieden lang versichert, zum Beispiel erst im Minijob ohne Arbeitslosenversicherung, öffnen Sie „In den Zweigen verschieden lang versichert“. Dort tragen Sie die Tage für Kranken und Pflege, Rente und Arbeitslosen getrennt ein.

Hat der Mitarbeiter zum 1. Januar die Krankenkasse gewechselt, gehen die Beiträge für den Dezember an die alte Kasse. Sie stehen im Beitragsnachweis des Zahlungsmonats für die alte Kasse, ebenso geht die Meldung mit Grund 54 dorthin. Sie müssen nichts umbuchen. Die Bankverbindung der alten Kasse tragen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) ein.

Was das alte Programm noch nicht gemeldet hat, meldet dieses mit. Öffnen Sie dafür „Für die Meldungen: was das alte Programm noch nicht gemeldet hat“ und tragen Sie das Entgelt seit der letzten Meldung ein, dazu Entgelt und Arbeitsstunden für die Unfallversicherung. Die Abmeldung oder Jahresmeldung nennt dann die ganze Zeit. „In den Lohnnachweis aufnehmen“ schalten Sie nur ein, wenn das alte Programm keinen eigenen abgegeben hat.

Wandelt jemand Lohn für die Betriebsrente um, öffnen Sie „Betriebliche Altersversorgung: was in diesem Jahr schon frei war“ und tragen Sie die Summen aus dem Lohnkonto ein. Die freien Beträge gelten für das ganze Jahr. Ohne die Angabe gibt das Programm sie ein zweites Mal.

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

### Nach einer Aktualisierung des Programms

Festgeschriebene Monate ändern sich nie von selbst, auch wenn das Programm nach einer Aktualisierung etwas anders rechnet. Auf der Seite [Lohnabrechnung](/m/:id/lohn) steht dann ein Hinweis.

1. Klicken Sie auf „Prüfen“. Später finden Sie das im letzten festgeschriebenen Monat unter „Mehr“ als „Festgeschriebene Monate prüfen“.
2. Sie sehen, bei wem heute etwas anderes herauskäme und wie viel. Auch Einstellungen, die Sie seitdem geändert haben, können der Grund sein.
3. Wählen Sie die Personen und klicken Sie auf „Personen nachrechnen“. Die Differenz steht in der nächsten Abrechnung, und Sie geben sie dort frei. Mit „Alles so lassen“ bleibt alles, wie es ist.

### Häufige Fehler

- **Es steht: „Nichts zu korrigieren“.** Die Änderung gilt erst ab einem späteren Tag oder ändert keinen Betrag. Sehen Sie beim Mitarbeiter im Reiter „Verlauf“ nach, ab wann sie gilt.

## Firmenwagen, Dienstrad und Essen abrechnen

- **Firmenwagen** tragen Sie beim Mitarbeiter im Reiter „Steuer“ ein. Der geldwerte Vorteil steht dann jeden Monat in der Abrechnung.
- **Firmenwagen neben Krankengeld oder Elterngeld:** Er bleibt beitragsfrei, solange er zusammen mit der Leistung der Kasse das Nettoentgelt um höchstens 50 € übersteigt (§ 23c SGB IV). Das gilt für alle Zahlungen in dieser Zeit. Tragen Sie die Leistung am Tag unter „Feste Bezüge“ mit Lohnart 6032 ein. Hat Ihr früheres Programm der Kasse schon einen Nettolohn bescheinigt, tragen Sie ihn für den Monat mit 6033 ein.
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
5. Lassen Sie den Antrag unterschreiben und schicken Sie ihn an die Agentur. Klicken Sie dann auf „Beantragt“. Auf Papier geht das noch bis Ende 2027, danach nur elektronisch (§ 323 Abs. 2 SGB III). Dasselbe gilt für die Anzeige des Arbeitsausfalls (§ 99 SGB III).
6. Klicken Sie auf „Geld eingegangen“, sobald die Agentur gezahlt hat.

Der Antrag muss innerhalb von drei Monaten bei der Agentur sein. Danach zahlt sie nichts mehr (§ 325 Abs. 3 SGB III). Das Programm trägt die Frist ein. Die Karte „Abgleich mit dem Hauptbuch“ zeigt, ob Anträge und Konto zusammenpassen.

### Häufige Fehler

- **Der Monat steht ohne Bewilligung da.** Für diese Zeit ist kein Bescheid eingetragen. Holen Sie das nach.
- **Nach dem Antrag hat sich etwas geändert.** Das Programm vergleicht Lohn und Angaben mit der abgegebenen Liste. Holen Sie die neue Liste, schicken Sie sie hin und klicken Sie auf „Korrektur beantragt“. Der Reiter „Dateien“ enthält den Korrekturantrag mit den Kennzeichen je Person.
- **Im Antrag fehlt die IBAN.** Tragen Sie die Bank des Mandanten in den [Stammdaten](/m/:id/stammdaten) ein.

## Qualifizierungsgeld abrechnen

Bildet sich ein Mitarbeiter in einem Betrieb im Strukturwandel weiter, zahlt die Agentur für Arbeit statt des ausgefallenen Lohns Qualifizierungsgeld (§ 82a SGB III). Sie zahlen es mit dem Lohn aus.

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Qualifizierungsgeld“.
2. Tragen Sie Beginn, Ende und „Stunden insgesamt“ ein. Weichen die Stunden in einem Monat ab, erfassen Sie sie in den [Bewegungsdaten](/m/:id/bewegungsdaten) mit Lohnart 6072.
3. Nennen Sie „Soll-Entgelt“ und „Ist-Entgelt“ aus dem Referenzmonat. Das ist der letzte Monat, der spätestens drei Monate vor Beginn der Weiterbildung abgerechnet war (§ 82b SGB III).
4. Prüfen Sie die „Steuerklasse im Referenzmonat“. Aus diesen Werten rechnet das Programm den Tagessatz, er bleibt für die ganze Weiterbildung.

Die Abrechnung kürzt den Lohn um die Stunden und zahlt das Geld mit Lohnart 6070. Eine Aufstockung des Betriebs erfassen Sie mit 6071, Lohn aus einer anderen Beschäftigung während der Weiterbildung mit 6074. Beiträge und Lohnsteuer laufen wie bei Kurzarbeit: Den Teil auf den ausgefallenen Lohn trägt der Betrieb. Antrag und Erstattung regeln Sie mit der Agentur.

## Transfergesellschaft abrechnen

Verlieren Mitarbeiter durch eine Betriebsänderung ihre Stelle, können sie für höchstens zwölf Monate in eine Transfergesellschaft wechseln. Die Agentur für Arbeit zahlt dort Transfer-Kurzarbeitergeld (§ 111 SGB III). Meist fallen alle Stunden aus.

1. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Kurzarbeit“, klicken Sie auf „Kurzarbeit“ und wählen Sie als „Art“ „Transfer-Kurzarbeitergeld“.
2. Tragen Sie Namen, Beginn, Ende und „TK-Nummer“ ein, dazu die Tage von Beratung, Einigung und Anzeige und die Zulassung des Trägers. Die Karte „Voraussetzungen“ zeigt danach, was noch fehlt. Am Ende kommt „Abschlussbericht abgegeben am“ dazu.
3. Öffnen Sie bei jedem [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Transfergesellschaft“. Tragen Sie Beginn, Ende, „Arbeitsuchend gemeldet am“ und „Profiling am“ ein.
4. Rechnen Sie den Monat ab. Danach steht im Reiter „Kurzarbeit“ der Antrag mit der Abrechnungsliste. Er geht denselben Weg wie bei der Kurzarbeit, auch die Frist von drei Monaten ist gleich.

### Was das Programm dabei tut

- Es nimmt alle Arbeitsstunden des Monats als ausgefallen und zahlt dafür das Geld mit Lohnart 6006. Urlaub und Feiertage zahlt der Betrieb. Wird einmal gearbeitet, erfassen Sie die Ausfallstunden selbst mit 6006. Das Programm erinnert daran, wenn bei Stundenlohn Arbeitsstunden erfasst sind.
- **Feiertage:** Nach dem Gesetz steht nur Lohn in Höhe des Kurzarbeitergelds zu (§ 2 Abs. 2 EFZG). Sagt der Vertrag nicht mehr zu, stellen Sie „Lohn an Feiertagen“ um. Das Programm rechnet auf diesen Lohn die üblichen Beiträge, auch den Teil des Mitarbeiters. Liegt so ein Feiertag in einer Krankheit, holt es ihn nicht aus der Umlage U1 zurück.
- **Beiträge** auf 80 % des ausgefallenen Lohns trägt der Betrieb allein. Eine Aufstockung erfassen Sie mit 6010. Sie ist steuerpflichtig und bleibt beitragsfrei, solange sie mit dem Kurzarbeitergeld 80 % des ausgefallenen Lohns nicht übersteigt.
- **Krankheit:** Wer in der Transfergesellschaft krank wird, bekommt das Geld weiter, solange auch der Lohn weiterliefe. Wer schon davor krank war, bekommt Krankengeld mit Lohnart 6002. Das Programm nennt Ihnen die Stunden.
- **Bescheinigung für die Krankenkasse:** Sie enthält Soll-Entgelt, Ist-Entgelt, Transfer-Kurzarbeitergeld und Zuschuss des letzten abgerechneten Monats. Wählen Sie „Festes Monatsentgelt“, wenn alle Stunden ausfallen.
- **Später dazu, früher weg:** Der Antrag nennt den Tag, wenn jemand nach dem Beginn kommt oder vor dem Ende geht. Bei mehreren Transfergesellschaften steht ihr Name beim Mitarbeiter als „Abteilung“.

Zuschüsse zu Transfermaßnahmen (§ 110 SGB III), die Berichte an die Agentur und die Listen zur Arbeitsuchendmeldung erstellt das Programm nicht.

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
- **Zusatzversorgung:** Klicken Sie im selben Reiter unter „Zusatzversorgung“ auf „Kasse hinzufügen“. Für eine kommunale Kasse nehmen Sie „Andere Kasse (ZVK)“ und tragen deren Sätze ein.
- **Hohe Entgelte:** Über dem Grenzwert der VBL kommen beim Bund und nach TV-L 8 % für die freiwillige Versicherung dazu (§ 82 VBL-Satzung). Wer schon vor 2002 eine zusätzliche Umlage hatte, bekommt beim Mitarbeiter den Schalter „Zusätzliche Umlage seit 2001“. Dann sind es 9 %, mit Lohnart 5142. Den steuerfreien, den pauschal und den voll versteuerten Teil trennt das Programm.
- **Leistungsentgelt:** Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Öffentlicher Dienst“. Tragen Sie die Bewertung je Person ein und klicken Sie auf „Auszahlen“. Der Betrag steht dann als Lohnart 1440 in den Bewegungsdaten. Solange der Monat offen ist, holen Sie ihn mit „Auszahlung zurücknehmen“ zurück. Danach geht nur eine Korrektur in den Bewegungsdaten.

### Mehrere Zusatzversorgungskassen

Ein Krankenhaus oder eine Stadt kann Mitarbeiter in zwei Kassen haben oder zwei Konten mit verschiedenen Sätzen.

1. Legen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) im Reiter „Tarif“ jede Kasse und jedes Konto mit „Kasse hinzufügen“ an. Jede hat eigene Sätze, eine eigene Mitglieds- oder Kontonummer und IBAN. „Gilt ab“ und „Gilt bis“ tragen Sie ein, wenn der Mandant später dazukommt oder ausscheidet.
2. Wählen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Vertrag“ unter „Zusatzversorgung“ die Kasse. Wer keine andere hat, ist bei der ersten der Liste versichert.
3. Für einen Wechsel ändern Sie die Auswahl und speichern sie ab dem Tag des Wechsels. Wechseln alle, klicken Sie in der Liste der Kassen auf den Pfeil und wählen unter „Mitarbeiter umstellen“ die neue Kasse und den Tag.

- **Wechsel mitten im Monat:** Das gilt auch für „Nicht versichert“: Umlage und Beitrag fallen nur für die Tage mit einer Kasse an. Das laufende Entgelt teilt das Programm nach den bezahlten Tagen und dem Gehalt dieser Tage. Eine Einmalzahlung gehört zur neuen Kasse. Die Abrechnung nennt bei jeder Zeile die Kasse.
- **Steuer und Beiträge:** Der steuerfreie Betrag (§ 3 Nr. 56 und Nr. 63 EStG), die Pauschalsteuer und der Freibetrag der Sozialversicherung gelten für alle Kassen zusammen einmal.
- **Zahlung und Listen:** Jede Kasse bekommt eine eigene Zahlung. In den Lohnauswertungen wählen Sie die Kasse über den Listen aus.
- **Jahresmeldung:** Jede Kasse bekommt eine eigene Datei mit den Zeiten bei ihr. Der Wechsel steht dort als Abmeldung.
- **Eine Kasse lässt sich nicht löschen:** Mit ihr sind schon Monate festgeschrieben, oder ein Mitarbeiter war dort versichert. Tragen Sie unter „Gilt bis“ den letzten Tag ein.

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

Bei SOKA-BAU ersetzen ab Januar 2027 [Dateien](lohn.md#an-soka-bau-melden) die letzten beiden Schritte.

Den Beitrag zahlen Sie mit den übrigen Lohnzahlungen. Die Winterumlage ist eine eigene Überweisung. Für SOKA-BAU, Gerüstbau und Maler führt das Programm auch die „Urlaubskonten“ nach den Regeln der jeweiligen Kasse. Tragen Sie dort zu Beginn den Vortrag ein: Klicken Sie auf die Zeile des Mitarbeiters.

- **Auszubildende:** Wählen Sie beim Mitarbeiter die „Art der Ausbildung“. Im Reiter „Sozialkasse“ steht dann unter „Ausbildung“, was die Kasse von der Vergütung erstattet: SOKA-BAU, die Sozialkasse des Berliner Baugewerbes, SOKA-DACH oder SOKA Gerüstbau.
- **Fahrtkosten der Auszubildenden:** Bei SOKA-BAU betreffen sie nur die überbetriebliche Ausbildung. Die Ausbildungsstätte zahlt sie aus und rechnet sie in Ihrem Auftrag mit der Kasse ab (§ 28 BBTV). In Lohn und Meldung kommen sie nicht vor. Bei den anderen Kassen fragen Sie dort nach.
- **Urlaub vor Altersteilzeit:** Kann ein gewerblicher Mitarbeiter ihn nicht mehr nehmen, zahlt ihn der Betrieb aus (§ 8 Nr. 12.1 BRTV). Erfassen Sie in den [Bewegungsdaten](/m/:id/bewegungsdaten) die Lohnart 1502 mit den Urlaubstagen: im ersten Monat der Altersteilzeit oder im letzten davor. Vorher muss die [Altersteilzeit](lohn.md#altersteilzeit-abrechnen) eingetragen sein. Den Betrag nimmt das Programm aus dem Urlaubskonto. Beiträge zur Sozialkasse fallen nicht an, SOKA-BAU erstattet ihn. In der Freistellungsphase gilt Urlaub mit der Auszahlung als genommen (§ 8 Nr. 12.2 BRTV). Das rechnet das Programm noch nicht.
- **Maler:** Das Urlaubskonto führt nur Geld, die Tage folgen daraus. Tragen Sie beim Mitarbeiter die Urlaubstage laut Malerkasse ein. Zuschläge für Kurzarbeit, Schlechtwetter oder Ehrenamt gehören in den Vortrag.
- **Gerüstbau:** Lohnausgleich im Winter und Ausfallgeld im Sommer erfassen Sie als eigene Lohnarten.
- **Steinmetze, Garten- und Landschaftsbau:** Diese Kassen nennen ihre Sätze nur im Bescheid. Tragen Sie sie in den Einstellungen ein. Ein Urlaubskonto gibt es dort nicht.
- **Betriebe in Bayern:** Die Konten führt die Urlaubskasse des Bayerischen Baugewerbes. Sätze und Tage sind gleich. Nach einem Austritt ist die Erstattung bis zum 15. des zweiten Monats danach zu melden.
- **Urlaub aus Krankheit** gilt drei Monate länger als der übrige Rest. Betrag und letzter Tag stehen beim Urlaubskonto unter dem Namen.

### Häufige Fehler

- **SOKA-BAU nimmt die Eingabe von Hand nicht mehr an.** Ab Januar 2027 verlangt sie Dateien aus einem geprüften Lohnprogramm (§ 110 SGB IV, § 4 VTV). Die Dateien schreibt das Programm. Bis zur Zulassung nimmt die Kasse sie aber nicht an. Der Onlineservice geht nur vorübergehend und mit Zustimmung der Kasse. Holen Sie die Zustimmung rechtzeitig ein.
- **Der Beitrag eines Malers fehlt.** Beim Mitarbeiter sind keine Urlaubstage laut Malerkasse eingetragen. Davon hängt der Satz ab.

## An SOKA-BAU melden

Ab Januar 2027 gehen die Meldungen an SOKA-BAU als Datei (§ 110 SGB IV). Das gilt für West und Ost, nicht für Berlin.

1. Tragen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) bei „Baugewerbe und Branchenmindestlohn“ den Monat unter „Meldungen als Datei ab Monat“ ein. Die „Betriebskontonummer“ braucht dafür acht Ziffern.
2. Rechnen Sie den Monat ab und schreiben Sie ihn fest.
3. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen?ansicht=dateien) den Reiter „Dateien“. Dort liegt für die Sozialkasse:
   - **Stammdaten:** Beginn und Ende der Beschäftigung, Elternzeit, Pflegezeit, Wehrdienst, Schwerbehinderung und neue persönliche Angaben. Wer schon vor der ersten Datei dabei war, wird nur bei Änderungen gemeldet.
   - **Monatsmeldungen:** Lohn, Stunden, Beschäftigungstage, Urlaub und Ausfallstunden jedes Mitarbeiters. Ändert sich ein gemeldeter Monat später, folgt eine Berichtigung.
   - **Kopien der An- und Abmeldungen:** Die Kasse bekommt jede Meldung zur Sozialversicherung ihrer Mitarbeiter mit.
4. Senden Sie die Dateien wie die anderen. Mit der ersten Datei gilt der Monat als gemeldet.
5. Lesen Sie die Rückmeldungen ein. Die Kasse nennt neue Arbeitnehmernummern, abweichende Werte, Fehler und das Urlaubskonto aus der letzten Beschäftigung. Übernehmen Sie die Nummer und den Vortrag mit einem Klick.

- **Neue Mitarbeiter ohne Nummer:** Lassen Sie die „Arbeitnehmernummer der Kasse“ leer. Das Programm meldet mit einer vorläufigen Nummer aus dem Geburtstag, bis die Kasse ihre nennt.
- **Poliere:** Wählen Sie „Angestellt“ und bei „Angestellt als“ den „Polier“. Sie haben bei der Kasse eine eigene Gruppe.
- **Ende der Ausbildung:** „Ausbildung beendet“ als Austrittsgrund und die Übernahme als Arbeitnehmer melden eine bestandene Ausbildung. Jeder andere Grund meldet einen Abbruch.
- **Resturlaub ins neue Jahr:** Nach dem Ende der Ausbildung oder dem Jahr des 18. Geburtstags melden Sie ihn unter „Bescheinigungen“ mit „Resturlaub an SOKA-BAU“.
- **Softwarenummer:** Senden kann das Programm erst mit der Zulassung und der Nummer, die SOKA-BAU dafür vergibt. Ein Administrator trägt sie unter „Senden“ ein.
- **Weiter von Hand:** Monate vor der ersten Datei und ihre Korrekturen, die Sozialkasse in Berlin, die anderen Kassen und eine verlängerte Ausbildung.
- **Verlängerte Ausbildung:** SOKA-BAU kennt dafür zwei Meldungen, eine für kurze (53) und eine für lange Zeit (54). Wo die Grenze liegt, beschreibt sie nicht öffentlich. Das Programm schreibt sie deshalb nicht. Teilen Sie der Kasse die Verlängerung bis zum 15. des nächsten Monats selbst mit (§ 10 VTV). Die Vergütung meldet das Programm weiter jeden Monat.

### Häufige Fehler

- **Es liegt keine Datei bereit.** In den Lohn-Einstellungen fehlt der Monat, er liegt in der Zukunft, oder der Abrechnungsmonat ist noch offen.
- **„Ganze Urlaubstage, halbe nimmt die Kasse nicht an“.** Teilen Sie den Urlaub so auf, dass im Monat ganze Tage stehen.

## Altersteilzeit abrechnen

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Altersteilzeit“. Sie erscheint ab etwa 53 Jahren, wenn das Geburtsdatum eingetragen ist.
2. Wählen Sie das Modell und tragen Sie Beginn, Ende und im Blockmodell „Freistellung ab“ ein.
3. Prüfen Sie Aufstockung und Sicherung gegen Insolvenz. Lassen Sie das volle Gehalt stehen, das Programm halbiert es selbst.

Den Stand sehen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Altersteilzeit“. Dort gibt es das „Konto“ mit dem Wertguthaben als PDF und die Rückstellung zum Jahresende. Die Rückstellung buchen Sie selbst. Den Nachweis der Sicherung geben Sie dem Mitarbeiter alle sechs Monate. Endet die Altersteilzeit vorzeitig, wählen Sie dort „Störfall“. Das Guthaben zahlt das Programm mit dem letzten Lohn aus.

- **Unregelmäßige Zulagen**, etwa Mehrarbeit oder wechselnde Zuschläge, gehören nicht zum Regelarbeitsentgelt. Das Programm stockt sie nicht auf.
- **Kleines Entgelt:** Liegt das halbierte Entgelt im Übergangsbereich, sinkt der Beitrag des Mitarbeiters.
- **Krankengeld:** Hat der Betrieb zusätzliche Rentenbeiträge auch dafür zugesagt, schalten Sie „Zusätzliche Rentenbeiträge auch während des Krankengelds“ ein. Die Beiträge meldet das Programm mit Grund 56.

## Wertguthaben für eine Freistellung führen

Mitarbeiter können Lohn ansparen und sich später bezahlt freistellen lassen (§ 7b SGB IV). Steuer und Beiträge fallen erst bei der Auszahlung an.

1. Öffnen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) den Reiter „Vertrag“ und klicken Sie auf „Wertguthaben“.
2. Tragen Sie „Vereinbart ab“ und „Einstellung im Monat“ ein. Einzelne Beträge erfassen Sie in den [Bewegungsdaten](/m/:id/bewegungsdaten): 6060 aus laufendem Lohn, 6061 aus einer Einmalzahlung.
3. Steht die Freistellung fest, nennen Sie „Freistellung ab“, „Freistellung bis“ und das „Entgelt in der Freistellung“. Das Programm zahlt dann aus dem Guthaben.
4. Prüfen Sie den Stand in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Wertguthaben“. Dort steht auch, wann der Mitarbeiter seinen Stand in Textform bekommt und ob eine Sicherung gegen Insolvenz fehlt.

Endet die Beschäftigung vorher, wählen Sie dort die Auszahlung. Auch mehrere Teile in verschiedenen Monaten sind möglich. Das Programm rechnet die Beiträge dann nach der SV-Luft der angesparten Monate. Erträge aus einer Geldanlage erfasst es nicht.

## Unständig Beschäftigte abrechnen

Unständig beschäftigt ist, wer für einzelne Tage kommt: Jeder Einsatz dauert weniger als eine Woche, weil die Arbeit nicht länger geht oder weil es vorher so vereinbart ist (§ 27 Abs. 3 Nr. 1 SGB III). Wer immer wieder nach einem Rahmenvertrag arbeitet, gehört nicht dazu.

1. Legen Sie die Person unter [Mitarbeiter](/m/:id/mitarbeiter) mit der Beschäftigung „Unständig beschäftigt (einzelne Einsätze)“ an. Zahlen Sie nach Stunden, tragen Sie auch den „Stundenlohn, wenn es einen festen gibt“ ein.
2. Wählen Sie im Reiter „Sozialversicherung“ die Personengruppe. 118 (berufsmäßig) gilt, wenn alle kurzen Einsätze zusammen in dem Monat deutlich mehr Lohn und Zeit ausmachen als die übrige Arbeit der Person. Als Richtwert nehmen die Krankenkassen 20 Prozent mehr. Sonst gilt 117. Prüfen Sie das jeden Kalendermonat.
3. Tragen Sie in den [Bewegungsdaten](/m/:id/bewegungsdaten) unter „Einsätze“ die Tage, die Stunden und den Lohn ein. Bleibt „Letzter Tag“ leer, ist es ein Tag. Bleibt „Lohn“ leer, zählt der Stundenlohn. Eine „Kostenstelle“ gilt für diesen Einsatz.
4. Geben Sie den Monat frei wie sonst. Ohne Einsatz entsteht für die Person keine Abrechnung.

Tage hintereinander zählen als ein Einsatz. Geht er über das Monatsende, teilt das Programm Stunden und Lohn nach Tagen auf.

### Was das Programm dabei tut

- **Beiträge:** Bei 118 gelten in Kranken-, Pflege- und Rentenversicherung die Grenzen des ganzen Monats, gleich wie viele Tage es waren. Beiträge zur Arbeitslosenversicherung fallen nicht an. Bei 117 gilt die Monatsgrenze nur in der Rentenversicherung, sonst zählen die Tage.
- **Krankengeld:** Ohne eigene Erklärung haben beide keinen Anspruch, deshalb beginnt die Beitragsgruppe mit 3. Hat die Person bei ihrer Kasse Krankengeld gewählt, tragen Sie vorn die 1 ein.
- **Mehrere Betriebe in einem Monat:** Tragen Sie die anderen unter „Weitere Beschäftigungen“ mit Beginn und Ende ein. Liegt alles zusammen über der Grenze, zählt jeder Teil im Verhältnis. Nennt die Krankenkasse das Entgelt aller Beschäftigungen, gilt ihre Zahl.
- **Umlagen:** U2 und Insolvenzgeldumlage, keine U1.
- **Lohnsteuer:** Jeder Einsatz wird für seine Kalendertage nach der Tagestabelle versteuert. Bei einem hohen Tageslohn ist das viel. Der Ausgleich kommt mit der Steuererklärung. Einen Lohnsteuer-Jahresausgleich im Dezember macht das Programm hier nicht (§ 42b EStG).
- **Pauschal mit 25 Prozent:** Wählen Sie im Reiter „Steuer“ „Kurzfristig, 25 % pauschal“. Über 19 € in der Stunde hält das Programm die Abrechnung an, über 150 € am Tag warnt es (§ 40a EStG).
- **Meldungen:** Bei 118 fasst eine Abmeldung alle Einsätze zusammen, zwischen denen höchstens drei Wochen liegen. Sie entsteht deshalb erst nach drei Wochen. Bei 117 bekommt jeder Einsatz seine eigene Meldung. Ist die Sofortmeldung Pflicht, steht sie je Einsatz bereit.
- **Hinweis für die Person:** Wer berufsmäßig so arbeitet, muss Beginn und Ende dieser Arbeit selbst der Krankenkasse melden. Darauf muss der Betrieb hinweisen (§ 199 Abs. 1 SGB V). Der Satz steht auf der Abrechnung.

### Häufige Fehler

- **Der Monatslohn liegt nicht über der Minijob-Grenze.** Dann ist die Beschäftigung kurzfristig und frei von Beiträgen. Das Programm weist darauf hin. Stellen Sie die Person für diesen Monat auf Personengruppe 110 um. Die 70 Arbeitstage im Jahr zählen Sie selbst.
- **Der Einsatz dauert sieben Tage oder länger.** Das hält die Abrechnung an. Legen Sie die Person mit einer anderen Beschäftigung neu an. Bei einer ganzen Arbeitswoche von Montag bis Freitag kommt eine Warnung.
- **Freiwillig oder privat versichert:** Setzen Sie die Beitragsgruppe der Krankenversicherung auf 0 und wählen Sie bei „Krankenversichert“ das Passende. Den Zuschuss rechnet das Programm im Verhältnis zum Lohn aller Beschäftigungen des Monats.
- **Versorgungswerk:** Tragen Sie den Beitrag für den ganzen Monat ein. Für den Zuschuss gilt dasselbe Verhältnis.

## Seeleute abrechnen

Klicken Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Vertrag“ auf „Seefahrt“. Tragen Sie Schiff, Dienststellung und die vier Ziffern der „Kennzahl der Dienststellung“ ein. Die Beiträge richten sich dann nach der Durchschnittsheuer der BG Verkehr, die Lohnsteuer nach dem Verdienst. Verpflegung an Bord und Seemannskasse rechnet das Programm mit. 

Bei Handelsschiffen im Verkehr mit ausländischen Häfen darf der Reeder die Lohnsteuer der Besatzung behalten. Schalten Sie dann „Der Reeder behält die Lohnsteuer ein (§ 41a Abs. 4 EStG)“ ein. Der Betrag steht in der Lohnsteuer-Anmeldung in Kennzahl 33 und wird nicht überwiesen. Das gilt bis zum Lohn für Mai 2027. Ab Januar 2027 geben Sie die Anmeldung mit diesem Betrag in Mein ELSTER ein.

## Betriebsrenten an frühere Mitarbeiter auszahlen

Zahlt der Betrieb selbst Renten, ist er Zahlstelle. Die „Zahlstellennummer“ vergibt die ITSG kostenlos auf Antrag im SV-Meldeportal. Tragen Sie sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) ein. Legen Sie die Person als „Empfänger einer Betriebsrente“ an und rechnen Sie sie jeden Monat mit ab.

1. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Betriebsrenten“. Er erscheint, sobald es eine Person mit Betriebsrente gibt.
2. Holen Sie sich das „Blatt zum Eingeben“ und geben Sie die Meldung im SV-Meldeportal ein. Klicken Sie danach auf „Abgegeben“.
3. Tragen Sie die Antwort der Krankenkasse mit „Eintragen“ ein. Erst sie sagt, ob Sie Beiträge einbehalten.

„Betrag im Monat“ ist immer der Betrag für einen Monat. Zahlen Sie die Rente seltener aus, wählen Sie bei „Zahlweise“ zum Beispiel „Vierteljährlich“ und den Monat der Zahlung. Freigrenze, Freibetrag und Lohnsteuer rechnet das Programm dann für jeden Monat, für den die Zahlung ist. 450 € für ein Vierteljahr sind 150 € im Monat und bleiben ohne Beiträge. Beginnt oder endet die Rente mittendrin, zahlt es die Monate, die schon offen sind, sofort aus.

Den Freibetrag für Betriebsrenten bekommt, wer nur eine Rente hat, immer. Zahlen Sie einer Person mehrere, rechnet das Programm ohne Freibetrag, bis die Krankenkasse geantwortet hat.

**Was Sie beim Empfänger angeben**

- **„Grundlage“** sagt, ob der Betrieb die Rente zahlt oder ob sie auf einem Gesetz oder einem Versorgungswerk beruht. Danach richten sich Freibetrag und Meldung.
- **„Ein Teil beruht auf eigenen Beiträgen oder Riester-Förderung“**: Dieser Teil ist beitragsfrei und gehört nicht in den „Betrag im Monat“. Zahlen Sie ihn mit aus, tragen Sie ihn als „Beitragsfreier Teil im Monat“ ein.
- **Beim Tod** tragen Sie das „Ende“ ein. Zahlen Sie den Monat voll, schalten Sie „Der letzte Monat wird voll gezahlt“ ein. Weiß die Krankenkasse schon davon, entsteht mit „Die Krankenkasse hat den Tod selbst gemeldet“ keine Meldung.
- **Einmalige Kapitalleistung:** Tragen Sie in den Bewegungsdaten unter „Ausgezahlt am, wenn abweichend“ den Tag ein, wenn es nicht der Zahltag war.
- **Ohne Versicherungsnummer** steht im Reiter „Dateien“ zuerst die Abfrage bei der Rentenversicherung bereit.

**Antwort der Krankenkasse.** Kommt sie als Datei, lesen Sie sie unter „Rückmeldungen“ ein und übernehmen sie mit einem Klick, auch einen Todesfall. In der Liste steht danach „aus der Datei der Krankenkasse“, sonst „von Hand eingetragen“.

**Meldung von Hand.** Will die Krankenkasse eine Meldung, die das Programm nicht von selbst erzeugt, klicken Sie auf „Meldung von Hand“.

**Zahlstellenkonto.** Ab Januar 2027 verlangen die Krankenkassen zusätzlich eine Meldung zum Zahlstellenkonto. Sie steht mit den Meldungen der Zahlstelle im Reiter „Dateien“. Ändern sich Name, Anschrift oder Ansprechpartner, entsteht dort eine Änderung. Tragen Sie dazu unter „Betriebsdaten“ bei „Neue Angaben gelten ab“ den Tag ein. Dort stehen auch die Postanschrift und das Lastschriftmandat. Bei „Beiträge aus“ wählen Sie, ob es für Lohn oder Betriebsrenten gilt. Ein Konto zu schließen ist im Verfahren nicht vorgesehen.

**Neue Zahlstellennummer.** Bekommt der Betrieb nach einer Fusion eine andere, ändern Sie sie in den Lohn-Einstellungen und tragen bei „Neue Zahlstellennummer gilt ab“ den Tag ein. Jede Rente wird unter der alten Nummer beendet und unter der neuen begonnen. War die Nummer nur falsch, lassen Sie den Tag leer.

Solange die Zulassung der ITSG fehlt, sendet das Programm auch hier nichts selbst. Geben Sie die Meldungen im SV-Meldeportal ab.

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
5. Klicken Sie für die Sozialversicherung auf „A1 beantragen“. Für Staaten mit einem Abkommen, zum Beispiel USA, China oder Türkei, wählen Sie die Art „SVA, Entsendung“. Mehr dazu steht unter [Anträge für das Ausland](lohn.md#a1-und-andere-antraege-fuer-das-ausland).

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

- **Aus Weihnachtsgeld umwandeln:** Wählen Sie bei „Umgewandelt aus“ „einer Einmalzahlung“. Dann zieht das Programm den Betrag nur in Monaten mit einer Einmalzahlung ab.
- **Riester:** Will der Mitarbeiter den Vertrag über Zulagen fördern lassen, wählen Sie bei „Förderung“ „Riester-Förderung“. Steuer und Beiträge fallen dann auf die ganze Umwandlung an.
- **Zusage der Firma selbst:** Dafür gibt es „Direktzusage“. Sie braucht keine IBAN, das Geld bleibt im Betrieb. Die Rückstellung bucht der Jahresabschluss.
- **Zuschuss von 15 %:** Fehlt er bei einer Umwandlung, steht das im Januar und bei einem neuen Vertrag an der Abrechnung (§ 1a Abs. 1a BetrAVG).
- **Geringe Löhne:** Zahlt der Betrieb mindestens 240 € im Jahr zusätzlich, darf er 30 % davon von der Lohnsteuer behalten (§ 100 EStG). Erfassen Sie den Beitrag unter „Feste Bezüge“ mit Lohnart 5131. Den Abzug, die Lohngrenze und den Höchstbetrag beachtet das Programm.
- **Zweiter Job oder Steuerklasse VI:** Hier ist nichts frei (§ 3 Nr. 63 EStG). Das Programm versteuert den Beitrag.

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
- **Nach einer späteren Änderung** stehen eine Stornierung und eine neue Meldung in der Liste. Geben Sie die Stornierung zuerst ab, sie steht oben.
- **Eine Nachberechnung** unter den fehlenden Angaben heißt: Eine Änderung für abgerechnete Monate ist noch nicht verrechnet. Die Meldung wartet auf die nächste Abrechnung, damit ihr Entgelt stimmt.
- **Meldungen für frühere Zeiten** nennt ein Hinweis über der Liste. Sie sind erst nach ihrer Frist entstanden: weil Sie Daten nachträglich geändert haben, oder weil eine neue Version den Fall erst erkennt. Prüfen Sie, ob Sie ihn schon gemeldet haben.
- **„Heute anders gemeldet“** steht oben, wenn die Daten gleich geblieben sind, das Programm eine abgegebene Meldung nach einer Aktualisierung aber anders machen würde. Es ändert dann nichts von selbst. Vergleichen Sie „Gemeldet“ und „Heute“ und wählen Sie „Stornieren und neu melden“ oder „So lassen“. Wechselten in einem alten Monat Versicherung und Entgelt mitten im Monat, verlangt das Programm vorher eine Nachrechnung ([so geht es](lohn.md#abgerechneten-monat-korrigieren)).
- **Teilzeit in der Elternzeit:** Tragen Sie die Elternzeit in Abschnitten ein, die Monate mit Teilzeit für sich und mit „Arbeitet in Teilzeit weiter“. Für die Krankenkasse endet die Elternzeit am Tag davor (Grund 37) und beginnt danach neu (Grund 17).
- **Geschäftsführer einer GmbH:** Wählen Sie beim Mitarbeiter im Reiter „Sozialversicherung“ aus, ob er „An der GmbH beteiligt“ ist. Das steht in der Anmeldung, und die Rentenversicherung klärt dann, ob er versicherungspflichtig ist.
- **Sofortmeldung und Krankmeldung (eAU)** gehen ebenfalls nur von Hand im Portal. Welche Krankschreibung noch fehlt, zeigt der Reiter „Dateien“ unter „Krankschreibungen abrufen (eAU)“.
- **Meldebescheinigungen** für die Mitarbeiter stehen im Reiter „An- und Abmeldungen“. Es kommen nur abgegebene Meldungen hinein. „Alle als PDF“ holt sie auf einmal, der Mitarbeiter findet seine auch im eigenen Zugang.
- **„Abfrage der Krankenkasse“** ist auch eine Bescheinigung. Nehmen Sie sie, wenn der Mitarbeiter seine Krankenkasse nicht nennt oder eine Kasse antwortet, dass sie nicht zuständig ist.
- **„Unbedenklichkeitsbescheinigungen“** beantragen Sie im selben Reiter, einmal oder regelmäßig. Die Bescheinigung kommt als PDF unter „Rückmeldungen“ zurück. Ein Dienstleister legt seine Vollmacht bei.
- **„ELStAM“** hilft beim Abgleich: Vergleichen Sie die Liste einmal im Monat mit Mein ELSTER. Haken Sie an, was stimmt, und klicken Sie auf „Stimmt mit ELStAM“.

## Erstattung für Krankheit und Mutterschaft beantragen

Im Reiter „Erstattung U1, U2“ steht für jeden festgeschriebenen Monat, was die Krankenkasse erstattet: einen Teil des Lohns bei Krankheit (U1) und die Kosten bei Mutterschaft (U2). Für jede Krankheit und jedes Verbot entsteht ein eigener Antrag.

1. Öffnen Sie die Zeile und prüfen Sie Zeitraum und Betrag.
2. Klicken Sie auf „Angaben“, wenn ein Dritter die Krankheit verursacht hat, es ein Arbeitsunfall war oder der Mitarbeiter am ersten Tag noch gearbeitet hat.
3. Stellen Sie den Antrag im SV-Meldeportal und klicken Sie auf „Beantragt“.

- **Beschäftigungsverbot:** Tragen Sie es unter [Urlaub und Krankheit](/m/:id/abwesenheiten) ein. Beginn und Ende stehen dann im Antrag.
- **Betriebsrente:** Was der Betrieb für die Zeit an Direktversicherung, Pensionskasse, Pensionsfonds oder Zusatzversorgung zahlt, erstattet die Kasse mit. Der Betrag steht in einer eigenen Zeile.
- **Kurzarbeit und Krankheit im selben Monat:** Der Betrag ist zuerst geschätzt. Tragen Sie unter „Angaben“ ein, wie viele Ausfallstunden auf die Krankheitstage fallen.
- **Schon gestellte Anträge:** Frühere Versionen haben nicht festgehalten, was beantragt ist. Beim ersten Öffnen fragt das Programm „Haben Sie ältere Anträge schon gestellt?“. Klicken Sie auf „Vermerken“ und wählen Sie unter „Alle bis einschließlich“ den letzten Monat. Dann geht keiner doppelt hinaus.
- **„Antrag stimmt nicht mehr“:** Zeitraum oder Betrag haben sich nach dem Antrag geändert. Wählen Sie „Stornieren und neu beantragen“ oder „So lassen“.

## Bescheinigungen für Krankengeld und Arbeitslosengeld ausstellen

Der Reiter „Bescheinigungen“ sammelt, was Krankenkassen, Rentenversicherung und Ämter im Einzelfall wissen wollen. Unter „Wird gebraucht“ schlägt das Programm vor, was sich aus Fehlzeiten und Abrechnungen ergibt: Krankengeld, Kind krank, Mutterschutz, Vorerkrankungen, Nebeneinkommen neben Arbeitslosengeld.

1. Klicken Sie auf „Erstellen“ oder auf „Bescheinigung“, und wählen Sie Mitarbeiter und Art.
2. Beantworten Sie die Fragen. Entgelt, Arbeitszeit und Fehlzeiten kommen aus den Abrechnungen.
3. Ergänzen Sie, was unter „Es fehlt noch“ steht. Oft ist es ein Monat, den das frühere Lohnprogramm abgerechnet hat.
4. Geben Sie die Werte mit dem „Blatt zum Eingeben“ im SV-Meldeportal ein. Es hat die Reihenfolge des Portals. Klicken Sie danach auf „Abgegeben“.

Für die Bundesagentur für Arbeit gibt es fünf Arten:

- **„Arbeitsbescheinigung“** nach dem Ende der Beschäftigung, wenn der Mitarbeiter oder die Agentur sie verlangt.
- **„Arbeitsbescheinigung für andere Staaten“**, wenn jemand im Ausland Leistungen beantragt. Den Zeitraum nennt das Schreiben der Agentur.
- **„Nebeneinkommen bei Arbeitslosengeld“** für jeden Monat, in dem jemand daneben Arbeitslosengeld bekommt. Schalten Sie das beim ersten Mal ein, dann erinnert das Programm in den Monaten danach.
- **„Bescheinigung für Teilarbeitslosengeld“**, wenn jemand eine von mehreren Beschäftigungen verliert. Sie nennt die Beschäftigung, die bleibt.
- **„Bescheinigung für die freiwillige Arbeitslosenversicherung“**, wenn sich jemand nach dem Ende selbstständig macht oder im Ausland arbeitet und sich weiter versichern will.

### Eine abgegebene Bescheinigung berichtigen

Ändert sich danach etwas, was in der Bescheinigung stand, erscheint sie unter „Geändert seit der Abgabe“. Klicken Sie auf „Entscheiden“ und wählen Sie:

- **„Stornieren und neu ausstellen“** nimmt die alte zurück und legt die neue an. Bei der Bundesagentur für Arbeit heißt der Knopf „Neu ausstellen“, dort ersetzt die neue die alte.
- **„So lassen“**, wenn es bei der alten bleiben soll. Dieselbe Änderung erscheint dann nicht noch einmal.

War eine Bescheinigung für eine Krankenkasse ganz überflüssig, öffnen Sie sie und klicken Sie auf „Stornieren“. Haben Sie sie im SV-Meldeportal eingegeben, stornieren Sie dort, und das Programm vermerkt es nur.

### Häufige Fehler

- **Mehrere Krankheiten hängen vielleicht zusammen.** Schlägt das Programm die „Anfrage zu Vorerkrankungen“ vor, fragen Sie die Krankenkasse. Sagt sie, dass es dieselbe Krankheit ist, übernehmen Sie die Antwort. Danach zählen die sechs Wochen zusammen.
- **Der Arbeitsort liegt woanders als der Betrieb.** Tragen Sie ihn unter „Arbeitsort zuletzt“ ein, auch im Ausland.
- **Bei Verletztengeld fehlt der Empfänger.** Wählen Sie im Reiter „Dateien“ bei den Angaben den „Unfallversicherungsträger“.
- **Der erste Monat im neuen Betrieb ist noch nicht abgerechnet.** Die Bescheinigung wartet, bis er festgeschrieben ist.

## A1 und andere Anträge für das Ausland

Für jeden Einsatz im Ausland braucht der Mitarbeiter einen Nachweis, dass er hier versichert bleibt. Klicken Sie unter [Meldungen](/m/:id/lohn-meldungen) im Reiter „Bescheinigungen“ auf „Bescheinigung“ und wählen Sie die Art:

- **„A1, Entsendung“:** ein Einsatz in EU, EWR, Schweiz oder Vereinigtem Königreich, höchstens 24 Monate.
- **„A1, mehrere Staaten“ und „A1, mehrere Arbeitgeber“:** Jemand arbeitet gewöhnlich in mehreren Ländern.
- **„A1, Grenzgänger“ und „A1, öffentlicher Dienst“:** für Pendler aus dem Ausland und für Beamte und Angestellte öffentlicher Arbeitgeber.
- **„A1, Flug- und Kabinenbesatzung“:** für Piloten und Kabinenpersonal mit Heimatbasis an einem deutschen Flughafen, ohne Höchstdauer.
- **„SVA, Entsendung“:** ein Einsatz in einem Staat mit Sozialversicherungsabkommen. Das Fenster fragt nur, was das jeweilige Abkommen wissen will.
- **„A1, Ausnahmevereinbarung“ und „SVA, Ausnahmevereinbarung“:** wenn eine Entsendung nicht reicht.

Wer den Antrag bekommt, weiß das Programm: bei gesetzlich Versicherten die Krankenkasse, auch bei Minijobs. Sonst ist es die Rentenversicherung, das Versorgungswerk oder die DVKA.

1. Beantworten Sie die Fragen und speichern Sie. Steht dort eine Warnung, würde die Stelle den Antrag so ablehnen.
2. Schreiben Sie die Datei im Reiter „Dateien“ oder geben Sie den Antrag mit dem „Blatt zum Eingeben“ ab.
3. Hat der Server den Antrag angenommen, holen Sie die „Antragsbestätigung“. Sie begleitet den Mitarbeiter, bis die Bescheinigung da ist.
4. Die Antwort steht unter „Rückmeldungen“. Eine Ablehnung nennt den Grund im amtlichen Wortlaut. Liegen Schreiben bei, öffnen Sie sie dort.

- **Ein abgegebener Antrag war falsch oder der Einsatz fällt aus:** Öffnen Sie ihn, klicken Sie auf „Stornieren“ und wählen Sie den Grund. Die Stornierung geht mit der nächsten Datei hinaus. Haben Sie den Antrag im SV-Meldeportal eingegeben, stornieren Sie ihn dort, und das Programm vermerkt es nur. Danach steht hier „Neuer Antrag“.
- **Der Einsatz dauert länger:** Bei einem Abkommen nehmen Sie „SVA, Ausnahmevereinbarung“. Für einige Staaten schalten Sie dort „Nur eine laufende Entsendung verlängern“ ein.

## Umlagen und besondere Versicherungen

- **Umlagen U1, U2 und Insolvenzgeld** stellen Sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) unter „Umlagen“ ein, auch den Satz der Erstattung je Krankenkasse. Bei einer Änderung wählen Sie „Änderung gilt ab“. Festgeschriebene Monate behalten die alten Werte, sie stehen unter „Frühere Werte“.
- **Geschäftsführer einer GmbH** zählen nicht für die Umlage U1, für U2 und Insolvenzgeld schon. Weitere Ausnahmen haken Sie beim Mitarbeiter im Reiter „Sozialversicherung“ bei „Ohne Umlagen“ an.
- **Ausgleichskasse der Branche:** Zahlt der Betrieb seine Umlagen dorthin, schalten Sie „Umlagen gehen an eine Ausgleichskasse der Branche“ ein und nennen Kasse und Sätze.
- **Freiwillig gesetzlich versichert:** In der Beitragsgruppe 9 führt der Betrieb die Beiträge ab. Zahlt der Mitarbeiter selbst, setzen Sie die 0 und wählen bei „Krankenversichert“ „Freiwillig gesetzlich, zahlt selbst“. Den Zuschuss rechnet das Programm. Sinkt der Lohn unter die Beitragsbemessungsgrenze, gilt die Wahl unter „Zuschuss der Firma“. Bei Kurzarbeit kann der Betrieb bei der Kasse geringere Beiträge beantragen. Tragen Sie dann „Beitragsminderung beantragt am“ ein.
- **Landwirtschaftliche Krankenkasse:** Für ihre Mitglieder gelten die Beitragsgruppen 4 und 5. Umlagen nimmt sie nicht an. Wählen Sie dafür in den Einstellungen die „Krankenkasse für U1 und U2“.
- **Zweiter Minijob neben einer freiwilligen Versicherung:** Mit Personengruppe 101 und Beitragsgruppe 6100 geht die Pauschale an die Minijob-Zentrale, der Rest an die Krankenkasse. Beide bekommen ihre eigene Meldung.
- **Werkstatt für behinderte Menschen, Einrichtung der Jugendhilfe:** Die Personengruppen 107, 111 und 127 rechnen mit festen Mindestwerten. Wer die Beiträge trägt, bestimmen die Schalter im selben Reiter. Der Lohn darf hier 0 sein.
- **Betriebe des Bergbaus** rechnet das Programm nicht ab. Es hält die Abrechnung an und sagt das.
- **Mehrere Beschäftigungen:** Nennt die Krankenkasse das Entgelt aller Beschäftigungen, tragen Sie es unter [Meldungen](/m/:id/lohn-meldungen) im Reiter „Bescheinigungen“ bei „Mehrere Beschäftigungen“ ein, dazu die „SV-Tage aller Beschäftigungen“.

## Rentner beschäftigen

Bezieht jemand neben der Arbeit eine Rente, richten sich Personengruppe und Beitragsgruppen danach. Tragen Sie die Rente beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Sozialversicherung“ unter „Rente neben der Beschäftigung“ ein, dazu den „Beginn der Rente“ aus dem Bescheid.

- **Volle Altersrente nach der Regelaltersgrenze:** Der Mitarbeiter ist frei von der Rentenversicherung (Personengruppe 119). Den Anteil des Betriebs zahlen Sie weiter.
- **Verzicht darauf:** Der Mitarbeiter kann schriftlich erklären, dass er weiter einzahlen will (§ 5 Abs. 4 SGB VI). Wählen Sie „Auf Rentenversicherungsfreiheit verzichtet“ und tragen Sie „Verzicht eingegangen am“ und „Verzicht gilt ab“ ein. Er gilt frühestens am Tag, nachdem die Erklärung bei Ihnen ist. Dann ist es Personengruppe 120.
- **Jahrgänge vor 1964** erreichen die Regelaltersgrenze früher. Das Programm rechnet sie aus dem Geburtsdatum aus. Nach Anpassungsgeld des Bergbaus schalten Sie „Vor der Rente Anpassungsgeld des Bergbaus bezogen“ ein.

Passen Rente, Personengruppe und Beitragsgruppen nicht zusammen, steht das beim Mitarbeiter, und der Monat lässt sich nicht freigeben. Das gilt auch, wenn bei Personengruppe 119 oder 120 noch keine Rente eingetragen ist.

## Mitglieder eines Versorgungswerks abrechnen

Ärzte, Anwälte, Steuerberater und andere Kammerberufe sind oft von der Rentenversicherung befreit und zahlen an ihr Versorgungswerk. Der Betrieb schickt dem Versorgungswerk dann zweierlei: eine Kopie jeder Meldung zur Sozialversicherung und jeden Monat Tage, Entgelt und Beitrag (§ 28a Abs. 10 und 11 SGB IV).

1. Setzen Sie beim [Mitarbeiter](/m/:id/mitarbeiter) im Reiter „Sozialversicherung“ die Rentenversicherung in der Beitragsgruppe auf 0.
2. Tragen Sie „Versorgungswerk im Monat“ ein, also den ganzen Beitrag. Den Zuschuss des Betriebs rechnet das Programm.
3. Wählen Sie das „Versorgungswerk“ und tragen Sie die „Mitgliedsnummer Versorgungswerk“ ein.

Ab Januar 2027 stehen unter [Meldungen](/m/:id/lohn-meldungen) im Reiter „Dateien“ die Kopien und nach jedem festgeschriebenen Monat die „Beitragserhebung der Versorgungswerke“ bereit. Ändert sich ein Monat später, steht er berichtigt noch einmal da. Er ersetzt den früheren ganz.

- **Die Mitgliedsnummer ist noch nicht da:** Anmeldung und Monatsmeldung gehen ohne sie. Abmeldung und Jahresmeldung warten darauf.
- **Falsches Versorgungswerk gewählt:** Berichtigen Sie es ab dem Beginn. Das erste bekommt den Monat dann mit null zurück.
- **Wechsel des Versorgungswerks:** Ändern Sie es mit „Gilt ab“. Das Programm meldet beim alten ab und beim neuen an.
- **Altersteilzeit und Kurzarbeit:** Das Versorgungswerk bekommt Lohn und angenommenes Entgelt in einer Summe: bei Kurzarbeit 80 % des ausgefallenen Lohns, bei Altersteilzeit den Unterschiedsbetrag (§ 163 Abs. 5 und 6 SGB VI). Den Beitrag darauf trägt der Betrieb allein. Er steckt im „Zuschuss Versorgungswerk“ auf der Abrechnung.
- **Von Hand melden** Sie einen Störfall der Altersteilzeit. Monate mit Kurzarbeit oder Altersteilzeit, die vor diesem Programmstand festgeschrieben sind, rechnen Sie neu ab oder melden sie selbst. Das steht dann unter „Es fehlt noch etwas“.
- Einige Versorgungswerke nehmen keine Dateien an. Das steht unter dem Feld.

## Dateien für die Sozialversicherung prüfen

Unter [Meldungen](/m/:id/lohn-meldungen) baut der Reiter „Dateien“ aus allem, was offen ist, die Datensätze der Sozialversicherung: Meldungen, Beitragsnachweise, Erstattungen, Bescheinigungen, Anträge für das Ausland, Krankschreibungen, Kurzarbeitergeld, Betriebsrenten, Kinderzahl, Betriebsdaten und Lohnnachweis. Er prüft sie nach den veröffentlichten Regeln und nennt die amtliche Fehlernummer. Senden darf das Programm sie erst mit der Systemprüfung der ITSG, und die fehlt noch. Bis dahin geben Sie im SV-Meldeportal ab.

1. Klicken Sie unter „Angaben“ auf „Bearbeiten“. Tragen Sie Ansprechpartner, Unfallversicherung und Unternehmensnummer ein. Ist die Kanzlei Absender, nennen Sie ihre Betriebsnummer.
2. Ergänzen Sie, was unter „Es fehlt noch etwas“ steht.
3. Öffnen Sie eine Zeile unter „Bereit“. Fehler stehen oben, mit der Stelle, an der Sie die Angabe ändern.
4. Mit „Datei schreiben“ speichern Sie die Datei. Sie liegt danach unter „Geschriebene Dateien“.

Beim Antrag auf Kurzarbeitergeld gibt der Arbeitgeber Erklärungen ab. Lesen Sie sie und haken Sie „Der Arbeitgeber hat das bestätigt“ an. Hat jemand in Kurzarbeit gekündigt, braucht der Antrag den Tag: Tragen Sie ihn beim Mitarbeiter im Reiter „Vertrag“ unter „Gekündigt am“ ein. Ändert sich nach dem Antrag etwas, steht hier die Korrektur mit allen Personen bereit.

Der Abruf einer Krankschreibung steht erst bereit, wenn der Mitarbeiter sich krankgemeldet hat und der Tag vorbei ist, an dem sie vorliegen musste. Dauert die Krankheit länger, kommt die Folge von selbst dazu. Fällt eine Krankheit weg oder begann sie an einem anderen Tag, steht „Abruf zurückziehen“ bereit, solange die Krankenkasse noch prüfen kann.

Im Dezember steht der Stammdatenabruf der Unfallversicherung bereit, im Januar und Februar der Lohnnachweis.

### Betriebsdaten melden

Bundesagentur und Krankenkassen führen Name, Anschrift und Ansprechpartner jedes Betriebs. Die Karte „Betriebsdaten“ im Reiter „Dateien“ zeigt, was sie bekommen. Klicken Sie auf „Bearbeiten“ und tragen Sie „Rechtsform“ und „Wirtschaftsunterklasse“ ein, wenn nötig auch eine andere „Postanschrift“.

- **Bundesagentur (DXBD):** Ab 2027 steht einmal eine Meldung mit allen Daten bereit. Haben Sie sie schon anders abgegeben, klicken Sie auf „Schon gemeldet“. Danach entsteht eine Meldung nur, wenn sich etwas ändert. Tragen Sie dafür bei „Neue Angaben gelten ab“ den Tag der Änderung ein.
- **Rückfrage der Bundesagentur:** Sie steht unter „Rückmeldungen“. Die Antwort muss innerhalb von sechs Wochen dort sein.
- **Ende des Betriebs oder Abfrage der Daten:** Wählen Sie das unter „Von Hand an die Bundesagentur melden“.
- **Krankenkassen (DSAK):** Fordert eine Kasse die Daten für ihr Arbeitgeberkonto an, steht die Antwort bereit. Danach geht jede Änderung an sie, zum Beispiel eine neue Anschrift oder ein anderer Satz bei der Umlage U1.
- **Lastschrift:** Unter „Lastschrift für die Beiträge“ erteilen Sie einer Kasse ein Mandat oder widerrufen es. Es geht mit der nächsten Datei hinaus.

## Senden an die Sozialversicherung einrichten

Senden und Abholen sind im Programm fertig, aber nur gegen eine eigene Gegenstelle geprüft, noch nie gegen die echten Server. Solange die Zulassung der ITSG fehlt, bleibt der Knopf „Senden“ weg. Das Zertifikat können Sie schon vorher nutzen: um verschlüsselte Rückmeldungen einzulesen.

Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Dateien“ und klicken Sie in der Karte „Senden“ auf „Einrichten“.

1. **Zertifikat beantragen.** Prüfen Sie Unternehmen und Ansprechpartner und klicken Sie auf „Antrag erzeugen“. Laden Sie „Antrag (p10)“ und „Hashcode (PDF)“ herunter und reichen Sie beides beim Trust Center der ITSG ein. Das Zertifikat kostet dort eine Gebühr.
2. **Antwort einlesen.** Das Trust Center schickt eine Datei mit der Endung p7c. Ziehen Sie sie in dasselbe Fenster.
3. **Mandanten freigeben.** Sendet die Kanzlei, spricht ihr Zertifikat nur für Mandanten, die ein Administrator hier freigegeben hat. Die Freigabe gilt für alle Nummern, die dabei zu sehen sind: Betriebsnummer, Betriebsstätten, Zahlstelle, Konto bei der Sozialkasse und Unternehmensnummer der Unfallversicherung. Ändert sich eine davon oder kommt eine dazu, endet sie. Jede Nummer darf nur bei einem Mandanten stehen.
4. **Liste der Annahmestellen.** Laden Sie sie über den Link beim Trust Center und lesen Sie sie ein. Das macht ein Administrator, einmal für alle Mandanten.
5. **Sperrliste.** Sie nennt gesperrte Zertifikate und erscheint jede Woche neu. Lesen Sie sie auf demselben Weg ein. Eine ältere Liste ersetzt keine neuere.
6. **Zulassung der ITSG.** Produktnummer und Modifikationsnummer bleiben leer, bis OpenKanzlei geprüft ist. Dasselbe gilt für die „Softwarenummer der SOKA-BAU“, die nur Baubetriebe brauchen.
7. **Testbetrieb.** Er ist am Anfang eingeschaltet. Dateien gehen dann als Testdaten hinaus und gelten nicht als abgegeben.

Das Zertifikat gehört zur Betriebsnummer des Absenders. Sendet die Kanzlei, verwaltet es nur ein Administrator. 30 Tage vor dem Ende erinnert die Seite. Beantragen Sie das neue dann gleich. Sobald das Trust Center das neue ausstellt, gilt das alte nicht mehr: Lesen Sie die Antwort deshalb am selben Tag ein.

**Dateinummern.** Annahmestellen erwarten die Dateien eines Absenders ohne Lücke gezählt. Hat vorher ein anderes Programm gesendet, trägt ein Administrator unter „Einrichten“ die letzte Nummer ein, für eine Stelle ohne Eintrag mit „Zeile hinzufügen“. Das gilt auch für einen Mandanten, den Sie aus einer anderen Installation übernommen haben. Haben Sie eine Sicherung zurückgespielt, weiß das Programm nicht, was danach hinausging. Es sendet dann erst wieder echte Dateien, wenn ein Administrator dort auf „Nummern bestätigen“ geklickt hat.

## Dateien senden und Antworten abholen

Das geht erst, wenn alles aus dem vorigen Abschnitt eingerichtet ist. Senden darf, wer im Lohn festschreiben darf.

1. Schreiben Sie die Datei und klicken Sie unter „Geschriebene Dateien“ auf „Senden“. Das Programm fragt noch einmal nach.
2. Steht dort „gesendet am“, hat der Server die Datei angenommen. Meldungen, Beitragsnachweise, Bescheinigungen, Anträge auf Kurzarbeitergeld und die Meldungen der Zahlstelle gelten damit als abgegeben, mit Tag und Nummer. Es zählt der Stand beim Senden: Was Sie danach ändern, geht als Stornierung und neue Meldung hinaus. Ob der Inhalt stimmt, sagt erst die Rückmeldung.
3. Klicken Sie später auf „Antworten abholen“. Zwischen zwei Abfragen verlangt der Server 15 Minuten Pause. Für den Absender der Kanzlei geht das nur in der Kanzlei, nicht im Portal.

- **„nicht angenommen“** nennt den Grund, und Sie können noch einmal senden. Kommt eine ganze Datei erst später zurück, sind ihre Vorgänge wieder offen.
- **„ungeklärt“** heißt: Die Verbindung brach ab, und niemand weiß, ob die Datei ankam. Das Programm sendet sie dann nicht noch einmal. Fragen Sie bei der Annahmestelle nach und wählen Sie im Menü „Ist angekommen“ oder „Ist nicht angekommen“.
- **„Verschlüsselt mit Auftragssatz“** im selben Menü speichert die signierte und verschlüsselte Datei, wie sie hinausginge. Dafür gelten dieselben Rechte und Prüfungen wie für das Senden.
- **„Anders übermittelt“** vermerkt eine Datei, die ein anderes Programm oder ein Dienstleister gesendet hat. Ihre Vorgänge gelten danach als abgegeben. Eine geschriebene Datei allein zählt noch nicht als abgegeben.
- **„Erneut anfragen“** öffnet Abfragen, Erstattungsanträge und Abrufe wieder, auf die keine Antwort kommt. Sie gehen dann als neue Datensätze hinaus. Prüft die Krankenkasse eine Krankschreibung noch, geht das erst nach 14 oder 28 Tagen. Von selbst sendet das Programm keinen Vorgang zweimal.
- **„Abgeholt, aber nicht zugeordnet“** sammelt Antworten, die zu keinem Mandanten sicher passen oder die sich nicht öffnen lassen. Ihr Inhalt wird nach 90 Tagen gelöscht.
- **„nicht zu senden“** steht bei Stellen, für die das Trust Center kein Zertifikat veröffentlicht: der Deutschen Gesetzlichen Unfallversicherung und der Bundesagentur bei Entgeltersatzleistungen. Geben Sie dort im SV-Meldeportal ab.
- **Dateien der Betriebsprüfung (euBP)** schreiben und senden Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Betriebsprüfung“.

## Rückmeldungen der Krankenkassen einlesen

Krankenkassen, Rentenversicherung und Bundesagentur antworten mit Dateien. Das Programm liest sie, ordnet jede Antwort ihrem Vorgang zu und macht einen Vorschlag. Von selbst ändert es nichts.

1. Eine verschlüsselte Datei öffnet das Programm selbst, wenn sie für das hier hinterlegte Zertifikat bestimmt ist. Sonst entschlüsseln Sie sie zuerst dort, wo Sie sie abholen.
2. Öffnen Sie unter [Meldungen](/m/:id/lohn-meldungen) den Reiter „Dateien“ und klicken Sie unter „Rückmeldungen“ auf „Einlesen“.
3. Öffnen Sie eine Zeile. Der Vorschlag steht auf dem Knopf, zum Beispiel „Beim Mitarbeiter eintragen“ oder „Wieder öffnen“.
4. Gibt es nichts zu übernehmen, klicken Sie auf „Erledigt“. Hat die Rückmeldung ein Dokument, wird es dabei gelöscht. Das Programm fragt vorher.

- **Fehlermeldungen** nennen die amtliche Fehlernummer. „Wieder öffnen“ nimmt den Vermerk „Abgegeben“ zurück. Berichtigen Sie dann die Angaben und melden Sie neu.
- **Krankschreibungen:** Weicht das Ende ab, wählen Sie, ob das Programm es ändert oder nur den Nachweis vermerkt.
- **Erstattungen:** Die Entscheidung der Krankenkasse steht danach auch im Reiter „Erstattung U1, U2“.
- **Höhe des Krankengelds:** Der neue Betrag gilt für den Zuschuss ab dem Tag der Rückmeldung. Die Zeit davor bleibt, wie sie war.
- **A1 und Bescheinigungen nach einem Abkommen** kommen mit „Beim Mitarbeiter ablegen“ in seine Unterlagen.
- **Passt niemand eindeutig**, wählen Sie den Mitarbeiter selbst.
- **„Rückmeldung nicht lesbar“** steht da, wenn der gespeicherte Inhalt beschädigt ist. Lesen Sie die Datei noch einmal ein.

Rückmeldungen für andere Betriebe in derselben Datei zählt das Programm nur. Lesen Sie die Datei dort noch einmal ein. Eine Liste aus Mein ELSTER lässt sich nicht einlesen, dafür gibt es kein veröffentlichtes Format.

### Anforderungen der Rentenversicherung

Elterngeldstellen und Rentenversicherung fordern Entgeltdaten elektronisch an (rvBEA). Holen Sie die Antworten deshalb mindestens einmal in der Woche ab. Jede Anforderung erkennt den Mitarbeiter an seiner Versicherungsnummer, und das Programm bereitet die Antwort gleich vor.

1. Öffnen Sie die Anforderung unter „Rückmeldungen“. Dort steht, welche Monate gefragt sind und bis wann die Antwort hinaus muss.
2. Sehen Sie sich die Antwort im Reiter „Bescheinigungen“ an. Die Werte kommen aus den Abrechnungen. Für Monate vor dem Eintritt und nach dem Austritt trägt das Programm den Grund selbst ein.
3. Schreiben und senden Sie die Datei. Stornieren lässt sich eine solche Antwort nicht.

- **Zu einem Monat gibt es nichts zu melden:** Nennen Sie den Grund unter „Monate, für die es nichts zu melden gibt“, zur ganzen Anforderung im Feld darüber.
- **Niemand hat diese Versicherungsnummer:** Ordnen Sie den Mitarbeiter zu oder wählen Sie in der Rückmeldung den Grund.
- **Ein Monat ist noch nicht abgerechnet:** Die Antwort wartet, bis er festgeschrieben ist.
- **„Gesonderte Meldung angefordert“** kommt vor einem Rentenantrag. Daraus wird die Meldung mit Grund 57 im Reiter „An- und Abmeldungen“. Gab es in dem Monat keinen Lohn, war die Beschäftigung vorbei oder ist alles gemeldet, liegt stattdessen dieser Grund als Antwort bereit.

## Kinderzahl für die Pflegeversicherung abfragen

Wie viele Kinder den Beitrag zur Pflegeversicherung senken, sagt das Bundeszentralamt für Steuern (§ 55a SGB XI). Für jede Person, für die hier Beiträge zur Pflegeversicherung anfallen, steht deshalb im Reiter „Dateien“ einmal eine Abfrage bereit. Danach meldet das Bundeszentralamt jede Änderung von selbst. Nach dem Austritt steht das Ende der Abfrage bereit, es muss innerhalb von sechs Wochen hinaus.

1. Schreiben Sie die Datei „Kinderzahl für die Pflegeversicherung (DaBPV)“ und übermitteln Sie sie. Wer noch fehlt, steht unter „Es fehlt noch etwas“, meist wegen der Steuer-Identifikationsnummer.
2. Lesen Sie die Antworten unter „Rückmeldungen“ ein. Was schon so im Programm steht, ist damit erledigt.
3. Öffnen Sie die übrigen und vergleichen Sie. „Übernehmen“ gilt auch für abgerechnete Monate: Den Unterschied rechnet die nächste Abrechnung nach.

Haben Sie für andere Angaben Nachweise, gehen diese vor. Klicken Sie dann auf „Erledigt“. Das Bundeszentralamt kennt zum Beispiel keine Stiefkinder und keine Kinder im Ausland.

Eine übernommene Auskunft steht beim Mitarbeiter im Reiter „Sozialversicherung“ unter „Kinder laut Bundeszentralamt“. Entfernen Sie sie dort, gelten wieder die Kinder, die Sie selbst eingetragen haben.

- **Vergangene Monate** fragen Sie unter „Bescheinigungen“ mit der Art „Kinderzahl für einen Zeitraum“ ab. Das geht für vier Kalenderjahre zurück und nur für Zeiten, in denen hier Beiträge zur Pflegeversicherung anfielen.
- **Neue Steuer-Identifikationsnummer, neues Geburtsdatum oder neue Betriebsnummer:** Das Programm beendet zuerst die alte Abfrage. Am Tag danach steht die neue bereit.
- **„Steuer-Identifikationsnummer und Geburtsdatum passen nicht zusammen“:** Es zählt das Geburtsdatum aus dem Ausweis. Berichtigen Sie es, die Abfrage ist schon wieder offen.
- **Empfänger einer Betriebsrente** fragt das Programm ab, sobald die Krankenkasse geantwortet hat, dass Sie Beiträge zur Pflegeversicherung einbehalten.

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
5. Geben Sie den [Lohnnachweis](lohn.md#unfallversicherung-und-lohnnachweis) für die Berufsgenossenschaft bis 16. Februar ab.
6. Prüfen Sie ab 20 Arbeitsplätzen die Anzeige für schwerbehinderte Menschen. „Monate eintragen“ ergänzt Monate vor dem ersten Lohn hier. „Für IW-Elan“ erzeugt die Dateien. Abgabe ist bis 31. März.

Fällt ein letzter Tag auf Samstag, Sonntag oder Feiertag, gilt der nächste Werktag (§ 108 Abs. 3 AO, § 26 Abs. 3 SGB X). Das Programm nennt den neuen Tag und dazu den ursprünglichen. Das betrifft Lohnsteuer-Anmeldung, Lohnsteuerbescheinigungen, An- und Abmeldungen, Lohnnachweis und die Meldung an die Sozialkasse. Nicht verschoben werden Beiträge und Beitragsnachweise, sie richten sich nach Bankarbeitstagen. Auch die Sofortmeldung wartet nicht. Bei der Anzeige für schwerbehinderte Menschen bleibt es beim 31. März, weil die Agentur für Arbeit keinen späteren Tag nennt.

Die Tabelle „Neue Werte“ im Reiter „Jahresende“ zeigt, was sich im neuen Jahr ändert. Die neuen Rechengrößen gelten ab Januar von selbst. Sie kommen mit dem Programm, ebenso die Sätze der Krankenkassen. Sorgen Sie deshalb dafür, dass vor der ersten Abrechnung im Januar die neueste Version läuft.

## Unfallversicherung und Lohnnachweis

In den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) stehen unter „Berufsgenossenschaft“ Name, Mitgliedsnummer, „PIN für den Lohnnachweis“ und die Gefahrtarifstellen. Beim Mitarbeiter wählen Sie im Reiter „Sozialversicherung“ seine Tarifstelle. Arbeitet er in mehreren, fügen Sie weitere mit ihrem Anteil hinzu. Entgelt und Stunden teilen sich danach auf.

1. Ab Dezember steht in den [Lohnauswertungen](/m/:id/lohn-auswertungen) im Reiter „Jahresende“ die Abfrage der Stammdaten für das nächste Jahr. Nach der Abrechnung für Dezember kommt der Lohnnachweis dazu, fällig am 16. Februar (§ 165 SGB VII).
2. Geben Sie beides im SV-Meldeportal ein oder schreiben Sie die Datei. Klicken Sie danach auf „Abgegeben“.
3. Heben Sie die „Beitragsabrechnung“ auf. Sie nennt die Personen hinter den Summen.

Ein abgegebener Lohnnachweis bleibt, wie er ist. Rechnen Sie später nach, steht „heute anders“ dabei. Erst wenn Sie „Stornieren und neu melden“ wählen, liegen Stornierung und neuer Nachweis bereit.

- **Höchstjahresarbeitsverdienst:** Das Programm kennt die Beträge der gewerblichen Berufsgenossenschaften und Unfallkassen. Einen anderen tragen Sie in den Einstellungen mit „Betrag ab Jahr“ ein.
- **Neue oder zweite Unfallversicherung:** Tragen Sie sie unter „Weitere oder frühere Unfallversicherung“ mit „Zuständig seit“ und „Zuständig bis“ ein. Jede bekommt ihren eigenen Lohnnachweis.
- **Wechsel im Jahr:** Wird jemand Inhaber oder Betriebsrentner, zählt er mit der Zeit davor. Zwei Beschäftigungen derselben Person zählen zusammen. Das Programm erkennt sie an der Versicherungsnummer, sonst an Name und Geburtsdatum.
- **Lohnarten:** Fast alles, was Arbeitslohn ist, zählt mit, auch steuerfreie Zuschläge für Sonntag, Feiertag und Nacht. Bei eigenen Lohnarten steht dafür „Zählt für die Unfallversicherung“.

### Ende, Verkauf, Insolvenz, Programmwechsel

Diese vier Ereignisse lösen eigene Meldungen aus. Tragen Sie sie in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) unter „Ende, Verkauf, Insolvenz, Programmwechsel“ mit ihrem Tag ein. Unter der Auswahl steht, was das Programm daraus macht. Bei einem Verkauf treten alle Mitarbeiter am Tag davor aus. Der neue Inhaber ist ein eigener Mandant. Bei einer Insolvenz endet die Insolvenzgeldumlage am Tag vor dem Beschluss. Sind Monate danach schon festgeschrieben, korrigiert sie die nächste Abrechnung.

## Auswertungen und Listen holen

[Lohnauswertungen](/m/:id/lohn-auswertungen) hat immer sechs Reiter. „Personalkosten“ zeigt Kosten, Verlauf und Krankheit aus festgeschriebenen Monaten. „Journal und Konten“ liefert Lohnjournal, Lohnkonten, Entgeltabrechnungen und Beitragsabrechnung als PDF oder Excel. Im Lohnkonto stehen auch Fehlzeiten, die Zeiten je Beitragsgruppe und das Entgelt für die Unfallversicherung je Tarifstelle. Die Beitragsabrechnung führt je Krankenkasse alle Personen mit SV-Tagen, Entgelt und Beiträgen auf (§ 9 BVV). „Jahresende“ sammelt die Arbeiten zum Jahreswechsel. „Frauen und Männer“, „Verdiensterhebung“ und „Betriebsprüfung“ stehen in den nächsten drei Abschnitten. Nur wenn es sie im Betrieb gibt, kommen „Altersteilzeit“, „Wertguthaben“ und „Öffentlicher Dienst“ dazu.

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

Die Rentenversicherung prüft Arbeitgeber mindestens alle vier Jahre (§ 28p SGB IV) und will die Lohndaten dafür elektronisch (euBP). OpenKanzlei erstellt und prüft diese Dateien. Zum Senden braucht ein Programm die Systemprüfung der ITSG, und die hat OpenKanzlei noch nicht.

1. Öffnen Sie in den [Lohnauswertungen](/m/:id/lohn-auswertungen) den Reiter „Betriebsprüfung“. Unter „Angaben“ wählen Sie den Anlass und tragen ein, was im Schreiben der Rentenversicherung steht: sein Datum und den Prüfzeitraum. Bei einem Wechsel des Programms oder des Dienstleisters ist es der letzte Tag mit dem bisherigen.
2. Beantworten Sie dort auch, ob das Ergebnis elektronisch kommen soll. Diese Antwort ist Pflicht und nie voreingestellt. Der Fragebogen ist freiwillig.
3. Prüfen Sie den Zeitraum, er folgt aus diesen Angaben. Beim Lohn beginnt er im Januar vor dem Prüfzeitraum und endet mit dem letzten festgeschriebenen Monat. Die Buchführung umfasst den Prüfzeitraum selbst. Steht kein Prüfzeitraum im Schreiben, sind es die fünf Kalenderjahre davor.
4. Beheben Sie, was als Fehler in der Liste steht. Darunter steht, wo die Angabe hingehört.
5. „Datei Lohn“ und „Datei Buchführung“ speichern die Dateien zum Ansehen. Für die Buchführung brauchen Sie das Recht auf das Rechnungswesen. Sie geht auch für Mandanten, deren Löhne woanders abgerechnet werden: Die Betriebsnummer tragen Sie dann unter „Angaben“ ein.
6. „Zum Senden schreiben“ legt die Dateien unter „Geschriebene Dateien“ ab. Ist das Senden eingerichtet, gehen sie von dort hinaus, eine nach der anderen.

Die Lohndatei zeigt die Abrechnungen so, wie sie waren:

- Jede Abrechnung des Zeitraums steht darin, Korrekturen zusätzlich mit ihren vollen Beträgen. Korrigiert ein Monat im Zeitraum einen Monat davor, kommt für diese Person das ganze Kalenderjahr des korrigierten Monats mit.
- Stammdaten stehen so darin, wie die Abrechnungen sie kannten. Haben Sie etwas rückwirkend geändert, steht der Tag zweimal da, einmal mit dem alten und einmal mit dem neuen Stand.
- Name, Anschrift und Steuernummer des Betriebs gelten ab dem Tag, an dem Sie sie in den Stammdaten geändert haben. Umlagepflicht und Erstattungssatz liest das Programm aus den Abrechnungen.
- Für gewerbliche Arbeitnehmer im Bauhauptgewerbe stehen bezahlte Stunden, Krankheitsstunden, Überstunden und der Stand des Urlaubskontos dabei. Kurzarbeit zählt nicht als bezahlte Zeit.
- Bei Wertguthaben und Altersteilzeit steht im ersten Monat, was vorher angespart war.
- Wer nur eine Betriebsrente bekommt, fehlt: Dafür gibt es eine eigene Prüfung.

Dateien über 100 MB teilt das Programm. In der Buchführung steht jedes Konto, das in einem der Jahre bewegt war, in der Datei jedes Jahres.

Lohn und Buchführung sind je eine Sendung, auch wenn sie aus mehreren Dateien besteht. Liegt bei der Rentenversicherung schon eine vollständige Sendung, nimmt sie keine zweite. Schreiben und senden Sie dann zuerst eine Stornierung, mit „Lohn stornieren“ oder „Buchführung stornieren“. Ob eine Datei „geprüft und angenommen“ oder „abgewiesen“ ist, steht dort, sobald Sie die Antworten abgeholt haben. Ist eine abgewiesen, sagt das Programm beim nächsten Schreiben, ob vorher eine Stornierung nötig ist.

Findet die Prüfung Unterschiede und kommen sie als Datei, stehen sie im Reiter „Dateien“ unter „Rückmeldungen“. Zu jeder betroffenen Person steht dort ein Vorschlag, welche Meldung zu stornieren und wie neu zu melden ist.

Rechnet der Betrieb nur mit OpenKanzlei ab, beantragen Sie bei seinem Rentenversicherungsträger die Befreiung von der elektronischen Übermittlung. Die Rentenversicherung hat sie am 21. Dezember 2026 bis Ende 2027 verlängert. Lohnjournal, Lohnkonten und Beitragsabrechnung für den Prüfer finden Sie unter „Journal und Konten“.

## Lohn für einen Betrieb einrichten

1. Öffnen Sie die [Lohn-Einstellungen](/m/:id/lohn-einstellungen), Reiter „Betrieb“.
2. Tragen Sie Betriebsnummer, Ansprechperson, Zahltag und den Rhythmus der Lohnsteuer-Anmeldung ein.
3. Setzen Sie „Erster Lohnmonat hier“. Für frühere Monate legt das Programm keine Meldungen an.
4. Prüfen Sie „So wird gerechnet“: Teilmonate, Beitragsnachweis vor der Abrechnung, Jahresausgleich, Umlage U1 und Insolvenzgeldumlage.
5. Tragen Sie die Bankverbindungen der Kassen und des Finanzamts ein oder wählen Sie „Lastschrift“.
6. Ergänzen Sie Berufsgenossenschaft und Gefahrtarifstellen, bei Verpflegung auch „Essen im Betrieb“. Klicken Sie auf „Speichern“.

Hat der Betrieb mehrere Standorte mit eigener Betriebsnummer, fügen Sie sie mit „Betriebsstätte mit eigener Betriebsnummer“ hinzu. Beim Mitarbeiter wählen Sie dann im Reiter „Sozialversicherung“ seine „Betriebsstätte“. Seine Meldungen nennen deren Nummer, die Beiträge laufen weiter unter der Hauptbetriebsnummer.

**Beitragssätze der Krankenkassen** holt das Programm jeden Tag aus der Stammdatendatei der Sozialversicherung (§ 95b SGB IV). Den Stand sehen Sie in den Lohn-Einstellungen, „Aktualisieren“ holt ihn sofort. Hat der Rechner kein Internet, laden Sie die Datei an einem anderen. Ein Administrator liest sie mit „Datei laden“ ein und sieht vorher, welche Sätze sich ändern. Sie gelten für alle Mandanten.

Für einen Baubetrieb kommt die [Sozialkasse](lohn.md#baulohn-mit-sozialkasse-abrechnen) dazu, für einen Tarif der Reiter [Tarif](lohn.md#nach-tarif-bezahlen).

## Eigene Lohnart anlegen

Suchen Sie zuerst in den [Lohn-Einstellungen](/m/:id/lohn-einstellungen) im Reiter „Lohnarten“ unter „Alle“. Fehlt sie wirklich, klicken Sie auf „Eigene Lohnart“. Sie bestimmen Steuer, Sozialversicherung, Pfändung, Konto und die Zeile der Lohnsteuerbescheinigung. Eine benutzte Lohnart lässt sich nur noch ausblenden.

## Alle Mandanten eines Monats sehen

[Lohn aller Mandanten](/lohn-monat) zeigt, wie weit die Kanzlei ist. Je Mandant sehen Sie Stand, Beitragsnachweise, Lohnsteuer und offene Meldungen. Wählen Sie „Noch zu tun“ für den Rest des Monats. Ein Klick auf die Zeile öffnet die Abrechnung des Mandanten.

Steht dort „Vormonat offen“, rechnen Sie erst den früheren Monat ab. Mehrere Mandanten auf einmal abrechnen geht nicht.

---
group: Steuern und Abschluss
order: 235
pages:
  /m/:id/weitere-steuern:
  /m/:id/weitere-steuern/grundsteuer/:id: grundsteuerbescheid-pruefen-und-zahlungen-vormerken
  /m/:id/weitere-steuern/erbschaft/:id: erbschaft-oder-schenkung-berechnen
  /m/:id/weitere-steuern/steuerabzug/:id: steuerabzug-anmelden
  /m/:id/weitere-steuern/zinsen/:id: zinsen-und-zuschlaege-nachrechnen
  /m/:id/weitere-steuern/meldung/:kind: meldepflichten-pruefen
---

# Weitere Steuern

[Weitere Steuern](/m/:id/weitere-steuern) sammelt Steuern und Pflichten, die nicht jeden Mandanten treffen. Das Programm rechnet, führt Fristen und bereitet Angaben vor. Es sendet von hier nichts, bucht nichts und legt keine Überweisung an.

| Reiter | Wofür | Frist im Fristenbuch |
|---|---|---|
| Grundsteuer | Grundstücke berechnen, Änderungen anzeigen, Bescheide prüfen | Von selbst |
| Erbschaft und Schenkung | Steuer je Erwerber, Grundstücke und Höfe bewerten | Erst nach dem Einschalten |
| Steuerabzug | Honorare ins Ausland (§ 50a EStG) und Bauleistungen (§ 48 EStG) | Von selbst |
| Forschungszulage | Kosten sammeln, Antrag vorbereiten | Von selbst, sobald Kosten eingetragen sind |
| Strom- und Energiesteuer | Entlastung für verbrauchte Energie | Von selbst |
| Zuckergetränkesteuer | Steuer auf Getränke mit Zucker, ab 2028 | Von selbst, sobald Mengen eingetragen sind |
| Meldepflichten | Prüfen, was der Mandant melden muss | Erst nach einem Klick |
| Zinsen und Zuschläge | Bescheide nachrechnen, dagegen schreiben | Nie |

Bei Privatpersonen fehlen Steuerabzug, Forschungszulage, Energie- und Zuckergetränkesteuer. Was Sie abgegeben haben, tragen Sie überall selbst ein. Dafür brauchen Sie bei Steuern das Recht „abschließen“.

## Grundstück für die Grundsteuer anlegen

Das Programm berechnet Wert, Messbetrag und Steuer nach dem Recht des Bundeslandes.

1. Öffnen Sie den Reiter [Grundsteuer](/m/:id/weitere-steuern?ansicht=grundsteuer) und klicken Sie auf „Grundstück“.
2. Tragen Sie Lage, „Aktenzeichen“, Flurstücke und Eigentümer ein. Klicken Sie auf „Weiter“.
3. Wählen Sie unter „Seit wann“ zwischen „Bestand am 1.1.2022“ und „Später entstanden“.
4. Beantworten Sie die Fragen zur Berechnung. Welche erscheinen, hängt vom Land ab.
5. Tragen Sie „Hebesatz der Gemeinde in %“ ein. Unten steht sofort das Ergebnis.
6. Klicken Sie auf „Speichern“.

Einen neuen Hebesatz tragen Sie später am Grundstück über den Stift ein, mit dem ersten Jahr. Er gilt, bis ein neuer eingetragen ist.

Die Liste zeigt je Grundstück die Steuer des Jahres und unter „Als Nächstes“, was offen ist. „Ausgeben“ schreibt alle Grundstücke in eine CSV-Datei.

### Häufige Fehler

- **Das Land lässt sich nicht ändern.** Die Berechnung hängt davon ab. Löschen Sie das Grundstück und legen Sie es neu an.
- **Ein Grundstück mit bezahlten Terminen lässt sich nicht löschen.** Tragen Sie im Menü unter „Stammdaten ändern“ den Tag bei „Verkauft am“ ein.
- **Der Anteil einer Gemeinde ist null.** Unter 25 € geht der Anteil an die Gemeinde mit dem größten Anteil.

### Bodenrichtwert nachschlagen

In Berlin, Brandenburg, Hamburg, Niedersachsen, Nordrhein-Westfalen, Sachsen und Thüringen fragt das Programm den offenen Dienst des Landes.

1. Tragen Sie Gemarkung, Flur und Flurstück ein und klicken Sie auf „Bodenrichtwert“.
2. Klicken Sie im Fenster „Bodenrichtwert nachschlagen“ auf „Nachschlagen“. Gesendet wird nur das Flurstück.
3. Vergleichen Sie Nutzung und Zone und klicken Sie auf „Übernehmen“.

Nordrhein-Westfalen gibt nur das laufende Jahr und den 1.1.2022 heraus. In den anderen Ländern tragen Sie den Wert selbst ein: Hessen erlaubt Programmen die Abfrage nicht, Rheinland-Pfalz weist sie ab, sonst fehlt ein offener Dienst.

### Hebesätze der Gemeinden einlesen

Eine Liste je Jahr gilt für alle Mandanten der Kanzlei. Einlesen und löschen kann sie, wer für alle Standorte arbeitet.

1. Laden Sie beim Statistischen Landesamt oder bei der Regionalstatistik den Realsteuervergleich mit allen Gemeinden. Abholen darf ihn nur ein Mensch, Programmen verbietet die Seite das.
2. Öffnen Sie im Menü der Grundstücke „Hebesätze der Gemeinden“, wählen Sie das Jahr und legen Sie die Datei ab.
3. Hält das Programm einen Satz für einen Fehler, fragt es nach. Das gilt unter 10 % und über 5.000 %. Prüfen Sie die Datei oder lesen Sie sie ohne diese Sätze ein.
4. Weicht ein Hebesatz ab, steht über den Grundstücken ein Hinweis. „Übernehmen“ trägt die neuen Sätze ein.

Beim Eintragen eines Hebesatzes bietet das Programm den Satz der Gemeinde zum Anklicken an, auch für die Gewerbesteuer in den Stammdaten. Ohne eigene Liste kennt es nur die Gewerbesteuer mit dem Stand von 2024. Die Grundsteuersätze von damals gelten seit der Reform nicht mehr.

### Grundstück in mehreren Gemeinden

1. Öffnen Sie bei der Berechnung „Mehrere Gemeinden“ und klicken Sie auf „Selbst zerlegen“.
2. Tragen Sie je Gemeinde die Fläche ein, bei Höfen den Reinertrag. Die erste Zeile ist die Gemeinde dieses Eintrags.
3. Legen Sie das Grundstück für jede weitere Gemeinde noch einmal an, jeweils mit deren Hebesatz.

Haben sich die Gemeinden anders geeinigt, tragen Sie stattdessen den Anteil in Prozent aus dem Zerlegungsbescheid ein.

## Änderung am Grundstück anzeigen

Anbau, Abriss, neue Nutzung oder neue Fläche zeigt der Eigentümer selbst an, gesammelt für das Jahr. Die Frist nennt das Fenster unter dem Datum.

1. Öffnen Sie das Grundstück und klicken Sie auf „Änderung melden“.
2. Wählen Sie „Art der Feststellung“ und tragen Sie „Geändert am“ ein.
3. Haken Sie an, was sich geändert hat. Passen Sie die Angaben zur Berechnung an und speichern Sie.
4. Klicken Sie unter „Erklärungen und Anzeigen“ auf die Zeile. Die Eingabehilfe zeigt, was noch fehlt.
5. Laden Sie sie als PDF oder CSV und tragen Sie die Werte in Mein ELSTER ein.
6. Klicken Sie auf „Als abgegeben eintragen“. Damit ist die Frist erledigt, die Angaben sind gesperrt.

Einen Verkauf meldet der Notar. Tragen Sie den Tag in den Stammdaten ein. Bei der ersten Feststellung entsteht nur dann eine Frist, wenn Sie „Frist laut Aufforderung“ ausfüllen.

### Häufige Fehler

- **„Alle Änderungen eines Jahres gehören in eine Anzeige.“** Für dieses Jahr gibt es schon eine. Öffnen Sie sie im Menü der Zeile mit „Ändern“ und ergänzen Sie sie.
- **Die Anzeige des Jahres ist schon abgegeben und falsch.** Das Programm öffnet sie nicht wieder und nimmt für dieses Jahr keine zweite an. Berichtigen Sie direkt in Mein ELSTER und halten Sie das in den Stammdaten unter „Notiz“ fest.

## Grundsteuerbescheid prüfen und Zahlungen vormerken

Erfassen Sie Wertbescheid, Messbescheid und Grundsteuerbescheid hier und nicht unter [Bescheide](/m/:id/bescheide). In Hessen gibt es keinen Wertbescheid, außer bei Höfen.

1. Klicken Sie auf der Seite des Grundstücks auf „Bescheid“.
2. Wählen Sie die Art und tragen Sie Datum und Betrag ein. Beim Grundsteuerbescheid gehört der Hebesatz dazu.
3. Vergleichen Sie „Laut Bescheid“ und „Berechnet“. „Stimmt“ oder die Abweichung steht daneben.
4. Wählen Sie im Menü „Geprüft, in Ordnung“ oder „Rechtsbehelf eingelegt“.
5. Wählen Sie unter den Zahlungen die Zahlungsweise. Klicken Sie auf „Termine anlegen“, falls die Zeilen noch „Vorschau“ zeigen.
6. Setzen Sie nach der Abbuchung das Häkchen bei „Bezahlt“.

### Was das Programm dabei tut

- Jeder Bescheid setzt eine Frist von einem Monat in die [Fristen](/fristen). Ist sie erledigt, bestätigt dort eine zweite Person.
- Der Grundsteuerbescheid setzt den Hebesatz und legt die Zahlungstermine des Jahres an.
- Das Häkchen ist nur ein Vermerk. Die Zahlung buchen Sie wie jede andere. Im [Steuerkonto](/m/:id/steuerkonto) erscheint sie nicht.

### Häufige Fehler

- **Der Rechtsbehelf fehlt.** Einen Brief schreibt das Programm hier nicht. Setzen Sie ihn selbst auf und beachten Sie die Belehrung im Bescheid.
- **Im neuen Jahr fehlen die Termine.** Legen Sie sie jedes Jahr neu an.
- **„Für dieses Jahr fehlt noch der Hebesatz oder ein Grundsteuerbescheid.“** Tragen Sie eines von beiden ein.
- **Ein Bescheid wurde wieder geöffnet.** Die Frist läuft dadurch nicht wieder an. Legen Sie in den [Fristen](/fristen) eine neue an.

## Erlass der Grundsteuer beantragen

Bei Leerstand oder Ertragsausfall über die Hälfte kommt ein Erlass in Frage. Der Antrag muss bis 31. März des Folgejahres gestellt sein. In Baden-Württemberg gibt es ihn nicht wegen Leerstand.

1. Klicken Sie am Grundstück unter „Erlass“ auf „Antrag“.
2. Tragen Sie Jahr, Grund, Beträge und „Begründung im Antrag“ ein.
3. Laden Sie im Menü „Antrag als PDF“ und verschicken Sie den Brief selbst.
4. Wählen Sie „Als gestellt eintragen“, später „Entscheidung eintragen“.

In Bayern und Hamburg gibt es zusätzlich den Grund „Härtefall nach Landesrecht“, etwa für ein überaltertes oder übergroßes Gebäude. Sie tragen ein, wie viel Prozent erlassen werden sollen. Einen festen Satz nennt das Gesetz nicht. Hamburg erlässt nur den Teil, der auf die Gebäude entfällt.

## Erbschaft oder Schenkung berechnen

Hier entsteht die Steuer je Erwerber und die Eingabehilfe für die Erklärung. Für die Planung vor der Übertragung nutzen Sie Schenkung und Erbe, siehe [Beratung](beratung.md).

1. Öffnen Sie den Reiter [Erbschaft und Schenkung](/m/:id/weitere-steuern?ansicht=erbschaft) und klicken Sie auf „Fall“.
2. Wählen Sie „Erbfall“, „Schenkung“ oder „Familienstiftung“ (Ersatzerbschaftsteuer alle 30 Jahre). Tragen Sie Name und Tag ein und klicken Sie auf „Anlegen“.
3. Tragen Sie unter „Beteiligte“ alle Erwerber ein. Bei Vermächtnissen ist „Erbteil“ 0.
4. Tragen Sie je Person frühere Erwerbe aus zehn Jahren und „Vom Erwerb erfahren am“ ein.
5. Erfassen Sie unter „Vermögen“ und „Schulden“ jeden Posten. Legen Sie fest, wer ihn bekommt.
6. Arbeiten Sie den Hinweis „Es fehlt noch“ ab.
7. Prüfen Sie unter „Steuer“ den Rechenweg je Person.
8. Schalten Sie unter „Fristen“ den Schalter „Im Fristenbuch führen“ ein.

Die Seite speichert von selbst. „Nicht gespeichert“ oben heißt, dass etwas nicht angenommen wurde. Kosten des Erbfalls zieht das Programm als Pauschbetrag ab. Einzeln erfassen Sie sie nur, wenn sie höher sind.

Der Reiter „Fristen“ zeigt je Erwerber die Anzeige nach drei Monaten. Mit „Anzeige“ entsteht der Brief als PDF. Verschicken Sie ihn selbst und tragen Sie bei der Person „Anzeige verschickt am“ ein. Eine Erklärung ist erst fällig, wenn das Finanzamt sie verlangt. Tragen Sie dann „Abzugeben bis“ ein.

### Besondere Fälle

| Fall | Wo |
|---|---|
| Beide Seiten leben im Ausland | „Beteiligte“, Karte Erblasser oder Schenker, Feld „Steuerpflicht“. Gerechnet wird dann nur Inlandsvermögen. Andere Werte kreuzen Sie unter „Vermögen“ als Inlandsvermögen an |
| Nacherbe, Schlusserbe nach Berliner Testament | Person öffnen, Antrag ankreuzen, dann unter „Vermögen“ ankreuzen, was vom zuerst Verstorbenen stammt |
| Familienstiftung errichten | Person öffnen, „eine Familienstiftung, Errichtung“ wählen und als Verhältnis den entferntesten Berechtigten |
| Über 26 Mio. € Betriebsvermögen | Person öffnen, Antrag nach § 28a ErbStG und eigenes Vermögen eintragen. „Steuer“ stellt ihn § 13c gegenüber |

### Wenn später eine Befreiung wegfällt

Öffnen Sie den Fall und den Reiter „Nach dem Erwerb“. Klicken Sie auf „Vorgang“ und tragen Sie Verkauf, Überentnahme, verfehlte Lohnsumme oder den Auszug aus dem Familienheim ein. Das geht auch, wenn die Erklärung schon abgegeben ist. Sie sehen die Steuer vorher und nachher, den Rechenweg und die Frist. „Anzeige“ schreibt den Brief an das Finanzamt mit der neuen Berechnung.

### Häufige Fehler

- **Die Fristen fehlen in der Fristenliste.** „Im Fristenbuch führen“ ist ausgeschaltet. So beginnt jeder neue Fall.
- **Der Fall lässt sich nicht anlegen.** Tage vor dem 1.1.2023 rechnet das Programm nicht.
- **Aus der Schenkung wurde ein Erbfall.** Die Art lässt sich nicht ändern. Legen Sie einen neuen Fall an.
- **Die Steuer passt nicht zum Bescheid.** Öffnen Sie die Person unter „Beteiligte“ und prüfen Sie die Gruppen Nacherbe, Familienstiftung und § 28a ErbStG. Beschränkte Steuerpflicht wählen Sie beim Erblasser oder Schenker.

## Grundstücke und Höfe für die Erbschaftsteuer bewerten

1. Öffnen Sie im Fall den Reiter „Bewertung“.
2. Klicken Sie auf „Grundstück“ oder „Hof, Wald, Weinbau“. Der Posten unter „Vermögen“ entsteht gleich mit.
3. Tragen Sie die Werte des Gutachterausschusses ein. Wo sie fehlen, nimmt das Programm die Ersatzwerte des Gesetzes.
4. Prüfen Sie rechts den Rechenweg und die Hinweise.
5. Laden Sie das „Bewertungsblatt“ für die Akte.

Der Wert geht von selbst in die Steuer ein. Bindend ist aber erst die Feststellung des Finanzamts am Ort des Grundstücks. Grundbesitz im Ausland bewertet das Programm nicht.

Steht „Noch keinem Gegenstand zugeordnet“ über der Bewertung, zählt sie nicht mit. Wählen Sie sie unter „Vermögen“ beim Grundstück aus.

### Nebenbetrieb, Sonderkultur oder Abbauland

Das Programm rechnet mit dem Einzelertragswert. Tragen Sie bei dieser Nutzung die Gewinne der letzten fünf Jahre und einen angemessenen Unternehmerlohn ein. Der Durchschnitt ohne den Lohn wird mit 18,6 vervielfacht.

### Gemeinsamer Betrieb

Gehört der Hof einer Gesellschaft, einer Erbengemeinschaft oder einer gemeinschaftlichen Tierhaltung, füllen Sie die Karte „Gemeinsamer Betrieb, § 168 BewG“ aus.

1. Wählen Sie bei „Betrieb gehört“ die Art und tragen Sie alle Beteiligten mit Anteil, eigenen Maschinen und Schulden ein.
2. Wählen Sie bei jeder Fläche und Wohnung, ob sie der Gesellschaft oder einem Beteiligten gehört.
3. Wählen Sie „Es geht über der Anteil von“. Nur dieser Teil geht in die Steuer ein.

Bei der gemeinschaftlichen Tierhaltung gilt der Mindestwert. Das Programm prüft auch, ob die Vieheinheiten zur Fläche passen (§ 13b EStG).

## Erbschaftsteuererklärung abgeben

1. Laden Sie unter „Eingabehilfe“ das PDF oder die CSV. Die Zeilen folgen den amtlichen Vordrucken.
2. Übertragen Sie die Werte in Mein ELSTER oder in den Vordruck.
3. Wählen Sie im Menü „Abgabe eintragen“ und bestätigen Sie den Tag.

Danach ist der Fall gesperrt und die Frist der Erklärung erledigt. Berechnung und Eingabehilfe liegen als PDF in den [Dokumenten](/m/:id/dokumente). „Wieder öffnen“ hebt die Sperre auf. Die Frist kommt dadurch nicht zurück.

## Steuerabzug erfassen

Es gibt zwei Bereiche. „Ausland, § 50a“ gilt für Honorare und Lizenzen an Künstler, Rechteinhaber und Aufsichtsräte im Ausland. „Bauleistungen, § 48“ gilt für Zahlungen über der Freigrenze an Bauunternehmen ohne Freistellungsbescheinigung.

1. Öffnen Sie den Reiter [Steuerabzug](/m/:id/weitere-steuern?ansicht=steuerabzug) und wählen Sie den Bereich.
2. Legen Sie Empfänger oder Bauunternehmen an.
3. Tragen Sie im Menü unter „Einstellungen“ die „Steuernummer beim BZSt“ ein. Bei Vermietern prüfen Sie „Nur steuerfreie Vermietung“.
4. Klicken Sie auf „Zahlung“. Tragen Sie Betrag und Zahltag ein.
5. Lesen Sie die Vorschau: Steuer, Auszahlung und Grund. Überweisen Sie nur die Auszahlung.
6. Speichern Sie. Die Zahlung steht in der passenden Anmeldung.

Bei Bauleistungen zeigt „Zu prüfen“ Zahlungen aus der Buchführung über der Freigrenze. „Übernehmen“ trägt sie als nicht einbehalten ein. „Keine Bauleistung“ entfernt den Vorschlag auf Dauer. Im Bereich Ausland stehen dort Lieferanten, die laut Buchführung für Lizenzen, Auftritte oder als Aufsichtsrat bezahlt wurden. Klicken Sie auf „Empfänger anlegen“ oder „Kein Steuerabzug“.

### Häufige Fehler

- **„Zahlung“ fehlt.** Legen Sie zuerst einen Empfänger an.
- **Der Betrag ging voll hinaus.** Haken Sie „Voll ausgezahlt, die Steuer wurde nicht einbehalten“ an. Der Mandant haftet dann. Anmelden müssen Sie trotzdem.
- **Das Vorjahr fehlt in der Auswahl.** Dort stehen nur das laufende Jahr und Jahre mit eingetragenen Zahlungen. Tragen Sie eine Zahlung des Vorjahres von Hand ein, dann erscheint das Jahr samt Vorschlägen.

### Anordnung des Finanzamts

Das Finanzamt des Empfängers kann einen Abzug auch für andere Einnahmen verlangen, etwa für Miete oder einen Grundstückskauf (§ 50a Abs. 7 EStG).

1. Wählen Sie im Menü des Empfängers „Anordnungen des Finanzamts“ und klicken Sie auf „Anordnung“.
2. Tragen Sie Tag, Finanzamt, Steuersatz und Anmeldung ein. Vorgabe sind 25 %, bei Körperschaften 15 %.
3. Wählen Sie bei der Zahlung unter „Wofür“ die „Anordnung des Finanzamts“.

Diese Zahlungen haben eine eigene Anmeldung. Sie geht an das Finanzamt der Anordnung, nicht an das BZSt.

### Zweite Stufe

Sitzt der Mandant selbst im Ausland und unterlag seine Einnahme schon dem vollen Abzug, darf er auf den Abzug bei seinem Empfänger verzichten. Haken Sie bei der Zahlung „Zweite Stufe“ an. Die Zahlung steht dann mit null Euro in der Anmeldung.

Macht der Mandant später Betriebsausgaben geltend oder beantragt er Veranlagung oder Erstattung, wählen Sie im Menü der Zahlung „Steuerabzug nachholen“. Die Steuer kommt in die Anmeldung des laufenden Quartals.

In der Importdatei fehlen Zahlungen der zweiten Stufe, weil Vorlage und Datensatz des BZSt kein Feld dafür haben. Tragen Sie sie im Portal ein.

## Freistellungsbescheinigung eintragen

Ohne gültige Bescheinigung am Zahltag behält der Mandant die Steuer ein.

1. Wählen Sie im Menü des Empfängers „Freistellungsbescheinigungen“ und klicken Sie auf „Bescheinigung“.
2. Tragen Sie Nummer, Gültigkeit und „Liegt vor seit“ ein. Hängen Sie den Scan an.
3. Prüfen Sie die Bescheinigung selbst auf der Seite des Bundeszentralamts. Das Programm fragt dort nicht nach.

Ein Kulturorchester aus dem Ausland kann auch ohne Abkommen befreit sein. Haken Sie dann „Kulturorchestererlass (§ 50 Abs. 4 EStG), vom Finanzamt des Mandanten“ an. Der Bescheid gilt nur für Auftritte und steht auch in der Importdatei.

Vor dem Ablauf erinnert eine Frist, bei Bauleistungen 30 und im Ausland 100 Tage vorher. Einen Widerruf tragen Sie bei „Widerrufen zum“ ein.

## Steuerabzug anmelden

Zahlungen ins Ausland sammelt das Programm je Quartal, Bauleistungen je Unternehmen und Monat. Anmeldung und Zahlung sind am 10. des folgenden Monats fällig.

1. Klicken Sie unter „Anmeldungen“ auf den Zeitraum.
2. Arbeiten Sie „Das fehlt für das Formular“ ab.
3. Laden Sie die „Eingabehilfe“. Tragen Sie die Werte ein: für das Ausland im Portal des BZSt, für Bauleistungen in Mein ELSTER.
4. Überweisen Sie die Steuer selbst. Empfänger und Betrag stehen rechts unter „Zahlung“.
5. Klicken Sie auf „Als angemeldet eintragen“. Tragen Sie Tag, Transferticket und „Gezahlt am“ ein.

Für das Ausland gibt es zusätzlich „Importdatei für das BZSt-Portal“. Sie ist dort noch nicht erprobt. Prüfen Sie nach dem Hochladen jeden Wert.

### Was das Programm dabei tut

- Der Eintrag erledigt die Frist und sperrt Zahlungen und Bescheinigungen des Zeitraums.
- Die Steuerbescheinigung für den Empfänger erscheint erst, wenn „Gezahlt am“ eingetragen ist.
- Bauunternehmen bekommen die „Abrechnung an das Unternehmen“ als PDF. Dafür muss dessen Finanzamt eingetragen sein.

### Häufige Fehler

- **Eine Zahlung lässt sich nicht ändern.** Der Zeitraum ist angemeldet. Wählen Sie dort im Menü „Berichtigen“. Geben Sie die Anmeldung danach im Portal noch einmal ab.
- **Es gibt keine Bescheinigung.** Bei dieser Zahlung wurde nichts einbehalten oder die Steuer ist noch nicht als gezahlt eingetragen.

## Forschungszulage beantragen

Vor dem Antrag beim Finanzamt braucht jedes Vorhaben eine Bescheinigung der BSFZ. Die Antworten dafür bereiten Sie weiter unten im Abschnitt „Antrag auf Bescheinigung“ vor.

1. Öffnen Sie den Reiter [Forschungszulage](/m/:id/weitere-steuern?ansicht=forschungszulage) und klicken Sie auf „Vorhaben anlegen“.
2. Tragen Sie Beginn und Daten der Bescheinigung ein.
3. Wählen Sie oben das Wirtschaftsjahr.
4. Tragen Sie unter „Forschende“ Personen ein. „Aus dem Lohn“ übernimmt Gehälter aus abgeschlossenen Abrechnungen.
5. Führen Sie je Person den „Stundenzettel“. Seine Stunden ersetzen die eingetragene Summe.
6. Erfassen Sie Aufträge an Dritte, Geräte und andere Förderung über „Eintrag“.
7. Prüfen Sie „Unternehmen und Steuer“. Dort steht, ob der höhere Satz für kleine und mittlere Unternehmen gilt.
8. Klären Sie, was unter „Vor dem Antrag klären“ steht.
9. Klicken Sie auf „Antrag“, laden Sie die Eingabehilfe und stellen Sie den Antrag in Mein ELSTER.
10. Klicken Sie auf „Als gestellt eintragen“. Das geht erst nach dem Ende des Wirtschaftsjahres.

Danach ist das Jahr gesperrt und die Frist erledigt. „Zurücknehmen“ wirkt nur im Programm. Beim Finanzamt ändert es nichts.

### Häufige Fehler

- **„Aus dem Lohn“ fehlt.** Dafür brauchen Sie ein Leserecht für Lohn.
- **Stunden sind gekappt.** Je Person zählt höchstens die Arbeitszeit abzüglich Urlaub, Krankheit und Feiertagen. Die Feiertage tragen Sie selbst ein.
- **„Der Antrag für dieses Jahr ist schon gestellt.“** Je Jahr gibt es einen Antrag. Nehmen Sie ihn zurück, bevor Sie Kosten ändern.

### Antrag auf Bescheinigung

1. Legen Sie das Vorhaben an und tragen Sie auch das voraussichtliche Ende ein.
2. Öffnen Sie in der Zeile des Vorhabens das Menü und wählen Sie „Antrag auf Bescheinigung“.
3. Füllen Sie „Angaben“ und „Beschreibung“ aus. Neben jeder Antwort steht, wie viele Zeichen das Portal noch nimmt.
4. Tragen Sie den „Arbeitsplan“ ein. Jeder Auftragnehmer muss in einem Arbeitspaket stehen.
5. Klicken Sie unter „Kosten und Personal“ auf ein Jahr. Personenmonate und Arbeitsplan müssen zusammen passen.
6. Klären Sie, was unter „Es fehlt noch“ steht. Laden Sie das Blatt als „PDF“ oder „CSV“ und übertragen Sie es in das Portal der BSFZ.

Aufträge, die Sie schon als Kosten erfasst haben, schlägt das Programm als Auftragnehmer vor. Senden kann es nichts, weil die BSFZ kein Datenformat veröffentlicht. Die Liste der Forschungszweige steht nur im Portal.

## Strom- und Energiesteuer zurückholen

Produzierende Betriebe und Landwirte bekommen Teile der Steuer erstattet, manche Verwendungen stehen jeder Branche offen. Sie brauchen die Jahresrechnungen der Versorger.

1. Öffnen Sie den Reiter [Strom- und Energiesteuer](/m/:id/weitere-steuern?ansicht=energiesteuer) und wählen Sie das Jahr des Verbrauchs.
2. Prüfen Sie „Branche“ und klicken Sie auf „Bestätigen“. Der Vorschlag ist nur geschätzt.
3. Klicken Sie auf „Menge“. Tragen Sie Energie, Menge und Verwendung ein.
4. Klicken Sie unter „Entlastungen“ auf eine Zeile. Dort stehen Eingabehilfe, Selbstbehalt und fehlende Beilagen.
5. Stellen Sie den Antrag im Zoll-Portal. Das Unternehmen braucht dafür sein ELSTER-Organisationszertifikat.
6. Klicken Sie auf „Als gestellt eintragen“, später auf „Erstattung eintragen“.

Der Antrag muss bis 31. Dezember des Folgejahres bei der Zolldirektion sein. So heißen die Hauptzollämter seit 1. Januar 2027 (§ 1 Nr. 3 FVG). Auf Vordrucken und Bescheiden darf bis Ende 2027 noch der alte Name stehen. Nach dem Eintrag sind die Mengen gesperrt.

### Nach Monat, Quartal oder Halbjahr beantragen

Wer viel verbraucht, muss nicht auf das Jahresende warten.

1. Tragen Sie die Mengen nach Monaten ein. Eine Menge für das ganze Jahr verhindert die Wahl.
2. Öffnen Sie die Entlastung und wählen Sie den „Zeitraum des Antrags“. Darunter steht, welche Bedingung gilt.
3. Beantragen Sie die Zeiträume der Reihe nach. Der Selbstbehalt von 250 € geht nur einmal ab, vom ersten Zeitraum.

Die Wahl gilt für das ganze Jahr und geht nur, solange kein Antrag gestellt ist. Sie geht auch dann nicht, wenn der Versorger oder die Zolldirektion die Entlastung schon bei den Vorauszahlungen berücksichtigt. Das prüfen Sie selbst. Agrardiesel gibt es nur für das Kalenderjahr.

### Welche Verwendung wofür

| Verwendung | Entlastung | Vordruck |
|---|---|---|
| Strom, Heizen und Prozesse im Betrieb | §§ 9a, 9b StromStG, §§ 51, 54 EnergieStG | 1452, 1453, 1115, 1118 |
| Eigene Stromerzeugung und Kraft-Wärme-Kopplung | §§ 53, 53a EnergieStG | 1131, 1135 |
| Busse und Bahnen im Nahverkehr | § 9c StromStG, § 56 EnergieStG | 1120, für Busse bis Ende 2026 auch 1121 |
| Kraftstoff verheizt | § 49 EnergieStG | 1111c |
| Rohstoff, Lösemittel, Schiffe, Flugzeuge, Ausfuhr, Steuerlager, Eigenverbrauch | §§ 46 bis 48, 52 EnergieStG | 1100, 1101, 1103, 1104, 1111b |

Von Mai bis Juni und von Oktober bis Dezember 2026 war die Steuer auf Diesel und Benzin gesenkt. Das Programm rechnet dann mit den niedrigeren Sätzen und verlangt den Monat. Für Diesel im Nahverkehr und im Eigenverbrauch gibt es in diesen Monaten nichts.

### Busse und Bahnen im Nahverkehr

Wählen Sie die Verwendung „Elektrobusse im Nahverkehr“ oder „Busse und Bahnen im Nahverkehr“. Das Programm rechnet je Fahrzeug aus Kilometern und geladenem Strom oder getanktem Kraftstoff, wie im Berechnungsbogen C. Haben Sie den begünstigten Verbrauch schon, schalten Sie die Berechnung aus und tragen die Menge ein.

### Erklärungen zu Beihilfen

Die Karte „Erklärungen zu Beihilfen“ erscheint, sobald eine Erklärung nötig ist:

| Erklärung | Wann | Spätestens |
|---|---|---|
| Selbsterklärung „Staatliche Beihilfen“, Vordruck 1139 | Ab 10.000 € je Entlastung im Jahr, bei § 53a EnergieStG immer | Mit dem ersten Antrag des Jahres |
| Erklärung nach § 5 EnSTransV | Mehr als 100.000 € je Entlastung in einem Jahr ausgezahlt | 30. Juni des Folgejahres |
| Anzeige nach § 4 EnSTransV | Mehr als 100.000 € Vorteil aus steuerfreiem oder ermäßigtem Bezug | 30. Juni des Folgejahres |

In Landwirtschaft und Fischerei gelten 10.000 € statt 100.000 €. Für die Anzeige tragen Sie den steuerfreien Eigenstrom oder das ermäßigte Gas als Menge mit der passenden Verwendung ein.

Klicken Sie auf „Angaben zum Unternehmen“ und beantworten Sie die Fragen. Bei Kapitalgesellschaften zeigt das Programm, ob nach der letzten Bilanz mehr als die Hälfte des Stammkapitals verloren ist. Die Antworten zur Selbsterklärung geben Sie jedes Jahr neu. Das ausgefüllte Blatt laden Sie als „PDF“ oder „CSV“.

### Häufige Fehler

- **Die Entlastung ist null.** Den Grund lesen Sie nach einem Klick auf die Zeile. Zum Beispiel liegt der Betrag unter dem Selbstbehalt.
- **Das Programm verlangt einen Monat.** In diesem Jahr hat sich der Satz geändert, oder der Antrag läuft nicht nach dem Kalenderjahr. Teilen Sie die Menge nach Monaten auf.
- **Alle Zeiträume stehen auf null.** Der erste Zeitraum erreicht den Mindestbetrag nicht. Wählen Sie einen längeren Zeitraum.
- **§ 53 EnergieStG fehlt für 2025 und früher.** Das Programm kennt diese Entlastung erst ab dem Verbrauch 2026. Für 2025 lief die Frist am 31.12.2026 ab.

## Zuckergetränkesteuer anmelden

Ab 1. Januar 2028 kostet ein Liter 0,25 € ab 5 g, 0,30 € ab 7 g und 0,35 € ab 9 g Zucker je 100 ml. Sie trifft Steuerlager, Hersteller ohne Steuerlager, Bezieher aus anderen EU-Staaten und Versandhändler von dort.

1. Öffnen Sie den Reiter [Zuckergetränkesteuer](/m/:id/weitere-steuern?ansicht=zuckergetraenke) und klicken Sie auf „Menge“.
2. Wählen Sie, wie die Steuer entsteht, und tragen Sie Monat, Getränk, Zucker und Liter ein.
3. Geben Sie unter „Betrieb“ an, ob der Mandant kleiner Hersteller ist, wie viele Liter er im Jahr herstellt und ob er monatlich anmelden darf.
4. Laden Sie im Menü des Monats das „Blatt für die Anmeldung“ und übertragen Sie es in die Anmeldung beim Zoll.
5. Klicken Sie im selben Menü auf „Ist angemeldet“. Danach sind die Mengen des Monats gesperrt.

Angemeldet wird bis zum 15., gezahlt bis zum 25. des nächsten Monats. Wer ohne Steuerlager herstellt oder aus der EU bezieht, meldet sofort an, außer die Zolldirektion erlaubt den Monat. Beim Bezug aus der EU steht der Zahltag im Fristenbuch; haken Sie ihn dort ab.

Unabhängige Hersteller bis 70.000 Liter im Jahr zahlen für eigene Getränke nichts (§ 24 ZuckergetränkeStG). Es zählt, was sie herstellen, auch wenn es im Lager bleibt oder ausgeführt wird. Zugekaufte Getränke im Steuerlager bleiben steuerpflichtig; setzen Sie bei der Menge den Schalter „Zugekauft“. Über 70.000 Litern zählt die ganze Jahresmenge.

Verordnung und Vordruck waren am 31.12.2026 nicht veröffentlicht. Bei Sirup rechnet das Programm mit den Litern der verkauften Ware und dem Zucker des fertigen Getränks. Ob der Zoll das auch so sieht, sagt das Gesetz nicht ausdrücklich. Einfuhr aus Drittländern und die Steuerentlastung nach § 19 führen Sie außerhalb.

## Meldepflichten prüfen

Die Liste prüft zehn Pflichten, etwa Transparenzregister, Verpackungen, Intrastat, DAC6 und Verrechnungspreise.

1. Öffnen Sie den Reiter [Meldepflichten](/m/:id/weitere-steuern?ansicht=meldepflichten) und wählen Sie das Jahr.
2. Klicken Sie auf Zeilen mit „Angaben fehlen“ und beantworten Sie die Fragen. Jede Antwort ist sofort gespeichert.
3. Lesen Sie Ergebnis, Schwelle und zuständige Stelle.
4. Klicken Sie bei „Pflicht“ auf „Ins Fristenbuch“. Von selbst entsteht keine Frist.
5. Erstellen Sie die Meldung über den Knopf in der Pflicht, zum Beispiel „Bericht erstellen“ oder „Mengenregister“.
6. Geben Sie sie bei der genannten Stelle ab und klicken Sie auf „Heute erledigt“.

„Beachten“ heißt: Die volle Pflicht greift nicht, etwas bleibt aber zu tun. Dauerhafte Antworten gelten im nächsten Jahr weiter. Für die Akte gibt es „Prüfung als PDF“.

### Was das Programm erstellt

| Pflicht | Ergebnis | Wohin |
|---|---|---|
| Länderbezogener Bericht | XML nach dem Schema des BZSt, PDF | Hochladen im BZSt online.portal |
| Steuergestaltungen (DAC6) | XML nach dem Schema des BZSt, PDF | Hochladen im BZSt online.portal |
| Intrastat | INSTAT/XML und zwei CSV-Dateien | Hochladen bei .CORE oder IDEV |
| Transaktionsmatrix | PDF und CSV | Vorlage in der Außenprüfung |
| Mindeststeuer | Berechnung, Mindeststeuer-Bericht als XML, Blatt zur Gruppenträgermeldung | Bericht hochladen, Meldung eintippen im BZSt online.portal |
| Plattformen | XML nach dem Datensatz des BZSt, Mitteilungen an die Anbieter | Hochladen im BZSt online.portal |
| Ausland, § 138 Abs. 2 AO | Prüfung je Vorgang, Blatt mit allen Angaben | Mit der Steuererklärung in ELSTER |
| Transparenzregister | Wirtschaftlich Berechtigte mit Art und Umfang | Eintippen im Transparenzregister |
| Verpackungen, Einwegkunststoff | Mengenregister mit Jahresblatt | Eintippen bei LUCID und DIVID |

Eine Datei gibt es nur dort, wo die Behörde ein Format veröffentlicht. Einen eigenen Zugang zum Portal brauchen Sie immer.

### Intrastat melden

1. Wählen Sie den Monat und klicken Sie auf „Aus den Büchern“. Das Programm nimmt jede innergemeinschaftliche Lieferung und jeden Erwerb einmal auf. Gutschriften bleiben liegen.
2. Öffnen Sie jede Zeile und ergänzen Sie Warennummer und Gewicht. Beim nächsten Einkauf vom selben Partner steht die Warennummer schon da.
3. Vergleichen Sie die Summe oben mit den Büchern.
4. Laden Sie über „Datei“ das Format für Ihr Portal. Gleiche Waren stehen darin in einer Zeile.
5. Klicken Sie auf „Heute gemeldet“. Ohne Bewegung melden Sie im Portal eine Fehlanzeige.

Steuernummer, Unterscheidungsnummer und Kennnummer der Kanzlei stehen unter „Einrichten“.

### Transaktionsmatrix erstellen

1. Klicken Sie auf „Aus den Büchern“ und haken Sie die nahestehenden Partner im Ausland an.
2. Ergänzen Sie je Zeile Vertrag und Verrechnungspreismethode. Beides steht nicht in den Büchern.
3. Tragen Sie den Tag der Prüfungsanordnung ein. Die Matrix ist 30 Tage später fällig, sonst kostet es 5.000 €.

Übernehmen Sie später noch einmal, ändern sich nur die Beträge.

### Mindeststeuer berechnen

1. Tragen Sie unter „Gruppenträger“ die Gesellschaften und den Ansprechpartner ein. Das Blatt zur Meldung laden Sie dort als PDF.
2. Tragen Sie unter „Länderbericht“ die Zahlen je Staat ein. Besteht ein Staat einen Test des § 84 MinStG, entfällt dort die volle Berechnung.
3. Klicken Sie unter „Einheiten“ auf „Aus der Buchführung“. Übernommen werden Gesellschaften der Gruppe, deren Bücher in der Kanzlei liegen. Fehlen für eine Gesellschaft die Bücher oder der Durchschnittskurs im [Konzernabschluss](/konzern), nennt das Programm sie und lässt Ihre Zahlen stehen. Diese tragen Sie selbst ein.
4. Öffnen Sie jede Einheit und ergänzen Sie die Korrekturen zu Gewinn und Steuern.
5. Prüfen Sie „Berechnung“: Gewinn, erfasste Steuern, effektiver Satz, Freibetrag und Erhöhungsbetrag je Staat, dazu die Steuer in Deutschland.
6. Erstellen Sie unter „Bericht“ die Datei für das BZSt.

Beträge in anderer Währung rechnen Sie vorher in Euro um. Hat ein Unternehmen im Lauf des Jahres den Eigentümer gewechselt, ergänzen Sie den Bericht im Portal. Ob das Portal jede Datei annimmt, ist nicht erprobt.

### Anbieter einer Plattform melden

1. Klicken Sie auf „Ändern“ und tragen Sie Steuernummer und Name der Plattform ein.
2. Laden Sie die „Vorlage“ und lassen Sie den Mandanten die Liste füllen, eine Zeile je Anbieter und Tätigkeit. Legen Sie die Datei ab.
3. Prüfen Sie den Stand. „Nicht zu melden“ heißt zum Beispiel: weniger als 30 Verkäufe und unter 2.000 €.
4. Klicken Sie ab dem 1. Januar auf „Datei erstellen“ und laden Sie sie im Portal hoch. Letzter Tag ist der 31. Januar.
5. Schicken Sie jedem Anbieter seinen Abschnitt aus „Mitteilungen an die Anbieter“.

Eine neue Liste ersetzt die alte. Die nächste Datei enthält nur Änderungen, erst Berichtigungen, danach neue Anbieter.

Für das Jahr 2027 und später zählen auch Anbieter in Drittstaaten mit Abkommen (§ 1 Abs. 1 Nr. 2 PStTG). Die Meldung für 2027 ist bis zum 31. Januar 2028 fällig. Welche Staaten das sind, war am 31.12.2026 nicht bekannt gemacht. Tragen Sie Tag und Staaten unter „Drittstaaten mit Abkommen“ ein, sobald die Liste da ist. Das nächste Jahr übernimmt sie. Nehmen Sie einen Staat wieder heraus, berichtigt die nächste Datei, was schon gemeldet ist. Bis dahin steht bei diesen Anbietern „Nicht zu melden“.

### Vorgänge im Ausland und wirtschaftlich Berechtigte

Für § 138 Abs. 2 AO tragen Sie jeden Vorgang des Jahres ein. Das Programm sagt, ob er mitzuteilen ist und warum. Die Angaben gehen mit der Steuererklärung an das Finanzamt.

Für das Transparenzregister übernimmt das Programm die Personen aus [Gesellschafter](/m/:id/gesellschafter). Ergänzen Sie Geburtsdatum, Geburtsort, Wohnort und Staatsangehörigkeiten. Den Geburtsort verlangt das Register ab 10. Juli 2027, vorher ist er freiwillig. Steht eine Gesellschaft dazwischen, wählen Sie, wer sie beherrscht. Ihr Anteil zählt dann ganz bei dieser Person.

### Berichtigung beim Länderbericht

Ändern Sie die Zahlen und klicken Sie auf „Berichtigung erstellen“. Die neue Datei enthält nur, was sich geändert hat. Hat das BZSt eine Datei abgelehnt, verwerfen Sie sie zuerst.

### Häufige Fehler

- **„Datei“ bleibt grau.** Mindestens eine Zeile ist unvollständig. Der Hinweis oben sagt, was fehlt.
- **In der Transaktionsmatrix fehlt ein Partner.** Beim Kunden oder Lieferanten steht als Land Deutschland. Ändern Sie es dort.
- **Intrastat zeigt weniger als die Voranmeldung.** Gutschriften gehören meist als Rücksendung mit umgekehrter Richtung in die Meldung. Legen Sie dafür selbst eine Zeile an.

## Zinsen und Zuschläge nachrechnen

Prüfen Sie damit Säumnis- und Verspätungszuschläge sowie Zinsen des Finanzamts. Steuerjahre ab 2018 sind möglich.

1. Öffnen Sie den Reiter [Zinsen und Zuschläge](/m/:id/weitere-steuern?ansicht=zinsen) und wählen Sie unter „Berechnung“ die Art.
2. Tragen Sie links die Angaben ein. „Aus einem Bescheid übernehmen“ holt sie aus einem erfassten Bescheid.
3. Tragen Sie „Festgesetzter Betrag“ und „Bescheid vom“ ein.
4. Prüfen Sie rechts Ergebnis, Rechenweg und Hinweise.
5. Klicken Sie auf „Speichern“. Von selbst speichert diese Seite nicht.
6. Wählen Sie bei Bedarf unter „Schreiben“ den Brief, prüfen Sie den Entwurf und klicken Sie auf „Brief erstellen“.
7. Verschicken Sie den Brief selbst.

Gegen Säumniszuschläge gibt es keinen Einspruch. Wählen Sie dort „Antrag auf Abrechnungsbescheid“ oder „Antrag auf Erlass“. Bei der Gewerbesteuer tragen Sie die Gemeinde als Empfänger ein.

### Was das Programm dabei tut

- Der Brief liegt als PDF in den Dokumenten und steht im [Postausgang](/post) als hinausgegangen.
- Eine Einspruchsfrist trägt es nicht ein. Es nennt nur den Tag neben „Bescheid vom“. Erfassen Sie den Bescheid unter [Bescheide](/m/:id/bescheide) oder legen Sie die Frist in den [Fristen](/fristen) an.
- Die Beträge gehen nicht in das Steuerkonto. Erfassen Sie sie dort über „Einzelnen Betrag erfassen“.

### Häufige Fehler

- **Die Knöpfe für Schreiben sind grau.** Speichern Sie zuerst. Auch „Festgesetzter Betrag“ muss ausgefüllt sein.
- **„Nach Ermessen des Finanzamts“ steht statt eines Betrags.** Für diesen Verspätungszuschlag schreibt das Gesetz keine Höhe vor. Prüfen Sie die Begründung im Bescheid.
- **„Bitte ergänzen Sie die Begründung.“** Im Brief stehen noch Auslassungspunkte. Ersetzen Sie sie durch Ihren Text.

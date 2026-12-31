---
group: Buchführung
order: 130
pages:
  /m/:id/kasse: jeden-tag-eintragen
---

# Kasse

Das Kassenbuch hält fest, was bar hereinkommt und hinausgeht. Nach dem Tagesabschluss entstehen daraus die Buchungen. Das Programm ist selbst keine Registrierkasse und ersetzt keine TSE. Wer elektronisch kassiert, übernimmt hier den Tagesabschluss seiner Kasse.

## Kasse einrichten

1. Öffnen Sie [Kasse](/m/:id/kasse) und klicken Sie auf „Kasse einrichten“.
2. Wählen Sie „Offene Ladenkasse“ oder „Registrierkasse“. Bei der offenen Ladenkasse ergibt die Zählung die Tageseinnahme.
3. Tragen Sie den ersten Tag und das Bargeld an diesem Morgen ein. Das Programm schlägt den Saldo aus der Buchführung vor.
4. Wählen Sie das Kassenkonto und ob täglich oder „am Ende des Monats“ gebucht wird.
5. Speichern Sie. Weitere Kassen legen Sie im Menü über „Weitere Kasse“ an.

### Häufige Fehler

- **„Kein freies Kassenkonto“ erscheint.** Jede Kasse braucht ein eigenes Konto. Legen Sie es unter [Konten](/m/:id/konten) an und setzen Sie dort „Kasse“.
- **Anfangsbestand oder Beginn sind falsch.** Beides steht fest, sobald die Kasse Einträge hat. Löschen Sie offene Einträge zuerst. Nach einem Tagesabschluss geht das nicht mehr.

## Jeden Tag eintragen

Bargeld gehört noch am selben Tag ins Kassenbuch (§ 146 Abs. 1 AO). Eintragen kann der Mandant selbst, wenn er einen Zugang mit Recht auf Bank und Zahlungen hat.

1. Klicken Sie auf „Einnahme“ oder „Ausgabe“.
2. Geben Sie den Betrag ein und wählen Sie einen der Knöpfe darunter, zum Beispiel Porto oder Tanken.
3. Schreiben Sie kurz dazu, wofür das Geld war.
4. Prüfen Sie das Datum und hängen Sie den Beleg als Foto oder PDF an.
5. Klicken Sie auf „Speichern“ oder auf „Speichern und nächster“.

- Mit „Betrag aufteilen, zum Beispiel 7 % und 19 %“ verteilen Sie einen Betrag auf mehrere Sätze.
- Zahlt ein Kunde bar, suchen Sie seine Rechnung unter „Kunde zahlt eine Rechnung“. Betrag, Text und Konto kommen von dort.
- Geld zwischen Kasse und Bank läuft über Geldtransit. Nehmen Sie dafür die Knöpfe für die Bank, damit der Kontoauszug später passt.
- Ist kein Knopf passend, beschreiben Sie den Zweck. Die Kanzlei ordnet das Konto später zu.

Die Knöpfe ändern Sie im Menü unter „Vorlagen“. Jede Vorlage hat Konto, Steuerschlüssel und Kostenstelle.

### Häufige Fehler

- **Die Ausgabe wird abgelehnt.** So viel Geld war an diesem Tag nicht in der Kasse. Tragen Sie zuerst die fehlende Einnahme oder Einlage ein.
- **Der Tag ist abgeschlossen.** In einen abgeschlossenen Tag lässt sich nichts nachtragen. Tragen Sie den Vorgang am ersten offenen Tag ein.
- **Kartenzahlungen stehen im Kassenbuch.** Sie sind kein Bargeld. Bei Z-Berichten trennt das Programm sie selbst ab.

## Zählen und den Tag abschließen

Schließen Sie erst ab, wenn an diesem Tag nichts mehr kommt.

1. Klicken Sie auf „Zählen und abschließen“.
2. Tragen Sie die Zahl der Scheine und Münzen ein, dazu Tag und Namen.
3. Vergleichen Sie „Gezählt“ mit „Laut Kassenbuch“.
4. Wählen Sie bei einer Differenz, was sie ist: Tageseinnahme, Überschuss, Fehlbetrag oder nur ein Vermerk.
5. Klicken Sie auf „Tag abschließen“. Drucken Sie bei Bedarf den „Kassenbericht“.

Bei der offenen Ladenkasse ist die Differenz meist die Tageseinnahme. Tragen Sie deshalb zuerst alle Ausgaben und Einlagen ein. Haben Sie zwei Steuersätze, geben Sie den zweiten unter „Davon anderer Satz“ an.

### Was das Programm dabei tut

- Der Abschluss gilt für alle offenen Tage bis zum gewählten Datum. Die Zeilen bekommen fortlaufende Nummern und sind gesperrt.
- Eine Prüfsumme verkettet die Tage. Ändert jemand die Daten außerhalb des Programms, meldet das „Abschlüsse“.
- Ein Zählprotokoll lässt sich nicht ändern oder löschen. „Nur Zählung speichern“ hält eine Zählung ohne Abschluss fest.
- Von selbst schließt das Programm keinen Tag ab. Es zeigt nur, seit wann Zeilen offen sind.

## Wann gebucht wird

Offene Zeilen stehen noch nicht in der Buchführung. Gebucht wird beim Abschluss, in den Stapel „Kasse“ des Monats.

- Bei „mit jedem Tagesabschluss“ bucht das Programm alle abgeschlossenen Tage sofort.
- Bei „am Ende des Monats“ bucht es, sobald der letzte Tag des Monats abgeschlossen ist. „Jetzt buchen“ holt es früher nach.
- Zeilen ohne Konto warten und tragen den Hinweis „Konto fehlt“. Öffnen Sie die Zeile, wählen Sie das Konto und klicken Sie auf „Zuordnung speichern“.
- Festgeschrieben sind die Buchungen damit nicht. Das geschieht unter [Buchen](buchen.md).

### Häufige Fehler

- **„Kassenbuch und Buchführung weichen ab“ steht oben.** Jemand hat direkt auf das Kassenkonto gebucht oder eine Buchung gelöscht. Öffnen Sie das Konto unter [Konten](/m/:id/konten) und nehmen Sie die fremde Buchung zurück.
- **Nicht alles wurde gebucht.** Die Meldung nennt Zeile und Grund, zum Beispiel ein fehlendes Wirtschaftsjahr. Beheben Sie ihn und klicken Sie auf „Jetzt buchen“.

## Einen Kasseneintrag berichtigen

1. Offener Tag: Klicken Sie auf die Zeile und ändern oder löschen Sie sie.
2. Abgeschlossener Tag: Öffnen Sie die Zeile und klicken Sie auf „Stornieren“.
3. Geben Sie den Grund an. Die Gegenzeile steht an einem offenen Tag.
4. Tragen Sie den richtigen Betrag neu ein.

Die alte Zeile bleibt durchgestrichen stehen. Ist sie schon gebucht, storniert das Programm auch die Buchung, sobald der Tag der Gegenzeile abgeschlossen ist. Zeilen aus Zählung oder Z-Bericht lassen sich nur löschen und neu erfassen, nicht ändern. Einen fehlenden Beleg hängen Sie auch nach dem Abschluss noch an.

## Z-Berichte der Registrierkasse übernehmen

Tippen Sie den Tagesabschluss vom Bon ab oder lesen Sie den Datenexport der Kasse ein.

1. Öffnen Sie „Z-Berichte“ und klicken Sie auf „Z-Bericht eintragen“.
2. Tragen Sie Nummer, Tag, Umsätze je Steuersatz und Kartenzahlungen ein. Bar ergibt sich aus dem Rest.
3. Klicken Sie auf „Eintragen“ und schließen Sie den Tag danach wie gewohnt ab.

Für mehrere Tage auf einmal:

1. Speichern Sie an der Kasse den Export als DSFinV-K oder als DFKA-Taxonomie.
2. Klicken Sie auf „Kassendaten einlesen“ und ziehen Sie die Datei hinein. Beim DSFinV-K-Export nehmen Sie die ZIP-Datei oder alle CSV-Dateien. Das Programm erkennt das Format selbst, auch die Version 3.0 der DSFinV-K.
3. Prüfen Sie Tage, Summen und Hinweise. Bis hierher ist nichts gespeichert.
4. Lassen Sie „Auch in das Kassenbuch übernehmen“ eingeschaltet und prüfen Sie unter „Wohin gebucht wird“ die Konten.
5. Übernehmen Sie die Abschlüsse.

### Was das Programm dabei tut

- Jeder Z-Bericht wird eine Zeile im Kassenbuch. Kartenzahlungen nimmt es gleich wieder heraus.
- Den ganzen Export bewahrt es zehn Jahre unter [Dokumente](/m/:id/dokumente) auf. Die einzelnen Belege stehen im Kassenarchiv.
- Es meldet fehlende Nummern, weil die Berichte lückenlos sein müssen.
- Schon erfasste Berichte überspringt es.

### Häufige Fehler

- **„Umsätze und Zahlungen gehen nicht auf“ erscheint.** Prüfen Sie Trinkgeld, Gutscheine und Kartenzahlungen auf dem Bon.
- **Der Export nennt ein anderes Unternehmen.** Prüfen Sie, ob Sie beim richtigen Mandanten sind.
- **„Nur für das Kassenarchiv“ erscheint.** Die Abschlüsse passen nicht mehr in das Kassenbuch, meist ist einer der Tage schon abgeschlossen. Archivieren geht trotzdem. Lesen Sie Kassendaten künftig ein, bevor Sie den Tag abschließen.
- **Die Datei ist zu groß.** Mehr als 60 MB nimmt das Programm nicht auf einmal. Teilen Sie den Export nach Zeiträumen.

## Kassendaten archivieren und prüfen

Der Reiter „Kassenarchiv“ bewahrt die Daten der Registrierkasse auf. Er prüft sie auf Auffälligkeiten, nach denen auch eine Betriebsprüfung fragt. Ein Kassenbuch im Programm ist dafür nicht nötig.

1. Speichern Sie an der Kasse den Datenexport und den TAR-Export der TSE.
2. Öffnen Sie [Kasse](/m/:id/kasse), dort „Kassenarchiv“, und klicken Sie auf „Kassendaten einlesen“. Wählen Sie die Dateien.
3. Sollen die Daten nur in das Archiv, schalten Sie „Auch in das Kassenbuch übernehmen“ aus. Klicken Sie dann auf „Archivieren“.
4. Wählen Sie oben den Zeitraum und lesen Sie die Prüfungen. Ein Klick zeigt die Belege dazu.
5. Suchen Sie unter „Einzelne Belege“ nach Nummer, Artikel, Bediener oder Tisch.
6. Fragen Sie den Mandanten nach dem Grund, wenn etwas auffällt.

Das Programm sucht nach Lücken in den Nummern, Abschlüssen, die nicht aufgehen, Stornos, Trainingsbelegen, Nullbelegen, hohen Rabatten und ungewöhnlichen Zeiten. Mit dem Export der TSE prüft es auch Signaturen und Zähler und vergleicht sie mit den Belegen.

### Was das Programm dabei tut

- Das Prüfen bucht nichts. Bleibt der Schalter aus Schritt 3 an, kommen neue Abschlüsse aber in das Kassenbuch.
- Die Originaldatei bleibt zehn Jahre bei den [Dokumenten](/m/:id/dokumente). „Herausnehmen“ entfernt nur Belege und Prüfergebnisse aus dem Archiv.
- Den Export der TSE prüft es im Hintergrund. Bei großen Dateien dauert das.
- Es vergleicht das oberste Zertifikat der TSE mit denen, die Deutsche Telekom Security, DARZ und D-Trust veröffentlichen. Führen die Zertifikate dorthin, nennt es die Zertifizierung aus der Liste des BSI. Sonst sagt es nur, welche Nummer der Export angibt.
- Ob ein Zertifikat gesperrt ist, prüft es nur auf Ihren Klick.
- Kommt der Mandant aus einer anderen Installation von OpenKanzlei, liest es den Export der TSE neu ein und prüft ihn selbst. Die Sperrung prüfen Sie dort noch einmal.

### Häufige Fehler

- **Ein Befund gilt als Beweis.** Er ist nur ein Hinweis. Ein Storno oder eine Lücke kann einen guten Grund haben. Halten Sie ihn fest.
- **„Nicht prüfbar“ steht beim Export der TSE.** Die Originaldatei fehlt bei den Dokumenten, zum Beispiel nach einem Umzug. Lesen Sie den Export noch einmal ein.
- **„Herausnehmen“ wird abgelehnt.** Abschlüsse aus der Datei stehen im Kassenbuch. Löschen oder stornieren Sie dort zuerst die Z-Berichte.

## Echtheit und Sperrung der TSE prüfen

Klicken Sie im Kassenarchiv auf den TSE-Export. Unter „Zertifikate der TSE“ steht, ob die Zertifikate zu einem bekannten Herausgeber führen.

**Sperrung prüfen.** Klicken Sie auf „Sperrung prüfen“. Ihr Server lädt dann die Sperrlisten der Herausgeber. Es zählt der Zeitpunkt der Signatur: Wurde eine TSE später gesperrt, bleiben ältere Belege gültig. Darf Ihr Server nicht ins Internet, laden Sie die Sperrlisten im Browser und wählen „Sperrliste als Datei“.

**Unbekanntes Wurzelzertifikat.** Das ist noch kein Zeichen für eine Fälschung. Nicht jeder Hersteller veröffentlicht sein Zertifikat.

1. Suchen Sie auf der Seite des Herstellers den Fingerabdruck des Wurzelzertifikats. Findet sich nichts, fragen Sie den Hersteller.
2. Klicken Sie auf „Wurzelzertifikat vergleichen“. Das kann nur die Administration.
3. Tragen Sie Betreiber, Adresse der Seite und Fingerabdruck ein. Bitte nicht den Fingerabdruck aus dem Export abschreiben.
4. Klicken Sie auf „Vergleichen und hinterlegen“. Das Zertifikat gilt danach für alle Mandanten.

### Häufige Fehler

- **„Der Fingerabdruck passt nicht zu diesem Zertifikat“ erscheint.** Prüfen Sie, ob Sie den Fingerabdruck des Wurzelzertifikats haben, nicht den eines Zwischenzertifikats. Passt er weiter nicht, fragen Sie den Hersteller, bevor Sie den Daten trauen.
- **Die Sperrliste ist abgelaufen.** Sperrlisten gelten oft nur einen Tag. Laden Sie die Datei neu.
- **Die Zertifizierung des BSI ist abgelaufen.** Der Mandant fragt beim Hersteller nach, ob es eine neue gibt oder ob die TSE getauscht werden muss.

## Kartenzahlungen abrechnen

Kartenumsätze sammeln sich auf einem eigenen Konto, bis der Anbieter sie überweist. Der Reiter „Kartenzahlungen“ erscheint mit dem ersten Kartenumsatz.

1. Klicken Sie auf „Abrechnung des Anbieters“.
2. Tragen Sie Kartenumsätze, Auszahlung und Datum aus der Abrechnung ein.
3. Buchen Sie. Hier entsteht nur die Buchung der Gebühr.
4. Buchen Sie die Auszahlung mit dem [Kontoauszug](bank.md) auf das Konto der Kartenzahlungen.

Meist sind die Gebühren steuerfrei (§ 4 Nr. 8 UStG). Schalten Sie die Umsatzsteuer nur ein, wenn die Abrechnung sie ausweist.

## Kassen dem Finanzamt melden

Elektronische Kassen sind dem Finanzamt binnen eines Monats nach Anschaffung oder Abschaffung zu melden (§ 146a Abs. 4 AO). Eine offene Ladenkasse nicht.

Ab 2028 gibt es eine Kassenpflicht (§ 146b AO). Sie trifft Betriebe mit mehr als 100.000 € Gesamtumsatz im Jahr und mindestens 12.000 € Umsatz in bar. Sie brauchen dann eine elektronische Kasse mit TSE, das Kassenbuch allein genügt nicht mehr. Waren die Grenzen 2026 überschritten, gilt das ab dem 1. Januar 2028. Kommt das erstmals 2027 oder später vor, gilt es ab dem 1. Juli des folgenden Jahres. Das Programm prüft die Grenzen nicht.

Ab dem 10. Juli 2027 dürfen Betriebe höchstens 10.000 € in bar zahlen oder annehmen, auch in Teilbeträgen. Was darüber bar bezahlt wird, ist keine Betriebsausgabe (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Auch das prüft das Programm nicht.

1. Öffnen Sie „Kassensysteme“ und klicken Sie auf „Kasse eintragen“.
2. Tragen Sie Kasse, TSE und Tage ein. Die Seriennummer der TSE hat 64 Zeichen und steht auf dem Kassenbeleg.
3. Klären Sie, was über der Liste unter „Vorher klären“ steht. Das Formular nimmt die Kasse sonst nicht an.
4. Laden Sie „Angaben für die Mitteilung“. Das Blatt folgt dem Formular Feld für Feld, je Betriebsstätte.
5. Geben Sie die Mitteilung in Mein ELSTER ab. Das Programm sendet sie nicht.
6. Tragen Sie danach das Datum unter „Gemeldet am“ ein. Der Hinweis auf die Frist verschwindet.

Eine gemeldete Kasse löschen Sie nicht. Tragen Sie „Abgeschafft am“ und den Grund ein und melden Sie auch das. Jede Mitteilung nennt alle Kassen einer Betriebsstätte, auch die schon gemeldeten. Auf dem Blatt steht deshalb, ob es die erste Mitteilung oder eine Änderung ist und welche Kasse neu oder außer Betrieb ist.

Mein ELSTER nimmt auch eine Datei an. Deren Aufbau zeigt ELSTER nur angemeldeten Entwicklern, die ihn nicht weitergeben dürfen. OpenKanzlei erzeugt diese Datei deshalb nicht.

## Kassenbuch drucken und vorzeigen

- Das Menü der Seite gibt das Kassenbuch des gewählten Zeitraums als PDF oder CSV aus.
- „Abschlüsse“ zeigt jeden Tag mit Zählung und druckt den Kassenbericht dazu.
- Bei einer Kassennachschau (§ 146d AO, bis Ende 2026 § 146b AO) zeigen Sie das Kassenbuch als PDF und den letzten DSFinV-K-Export der Kasse. Das Original laden Sie im Kassenarchiv mit „Original herunterladen“.
- „Was das Gesetz verlangt“ fasst die Pflichten für den Mandanten zusammen.

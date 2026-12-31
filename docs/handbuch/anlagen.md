---
group: Buchführung
order: 160
pages:
  /m/:id/anlagen: anlage-nachsehen-und-aendern
  /m/:id/anlagen/erfassen: anlage-aus-einer-buchung-erfassen
  /m/:id/anlagen/abschreibung: abschreibung-buchen
  /m/:id/anlagen/auswertungen: anlagenspiegel-und-listen-ausgeben
  /m/:id/anlagen/7g: investitionsabzugsbetrag-bilden-und-verwenden
  /m/:id/anlagen/kaufpreis: kaufpreis-eines-grundstuecks-aufteilen
  /m/:id/anlagen/inventur: anlagen-zaehlen
  /m/:id/darlehen: darlehen-erfassen-und-raten-buchen
---

# Anlagen, Darlehen und Leasing

Hier führen Sie das Anlagenverzeichnis, buchen die Abschreibung und verwalten Darlehen und Leasingverträge. Buchen Sie den Kauf zuerst wie jede Rechnung auf das Anlagenkonto. Danach erfassen Sie die Anlage aus dieser Buchung.

## Anlage aus einer Buchung erfassen

1. Öffnen Sie [Erfassen und abstimmen](/m/:id/anlagen/erfassen). „Zu erfassen“ zeigt alle Buchungen auf Anlagenkonten, zu denen noch keine Anlage gehört.
2. Klicken Sie bei der Buchung auf „Erfassen“. Name und Nutzungsdauer sind schon vorgeschlagen, die Dauer aus der amtlichen AfA-Tabelle.
3. Prüfen Sie Konto, Methode und Nutzungsdauer. „Methoden vergleichen“ zeigt die Abschreibung der nächsten Jahre nebeneinander.
4. Tragen Sie bei Bedarf Kostenstelle, Standort und Seriennummer ein.
5. Prüfen Sie den Abschreibungsplan und speichern Sie.

- **Mehrere Stücke auf einer Rechnung:** Wählen Sie „In Stücke teilen“ oder „Weitere Anlage“. Die Teile ergeben zusammen den gebuchten Betrag.
- **Spätere Kosten oder Gutschriften:** Klicken Sie auf „Zuordnen“ und wählen Sie die vorhandene Anlage.
- **Geringwertige Wirtschaftsgüter:** Bis 800 € netto erscheint der Knopf „Als GWG abziehen“. Damit wird die Anlage sofort voll abgeschrieben.
- **Abweichende Steuerbilanz:** Wählen Sie „Steuerrecht“ und dann „Eigenen Plan anlegen“. Für die Kostenrechnung geht dasselbe unter „Kalkulatorisch“, für IFRS und [eigene Bewertungen](anlagen.md#eigene-bewertungen-anlegen) unter deren Namen.
- **Eigene Tabelle der Nutzungsdauern:** Laden Sie im Menü auf der Seite [Anlagen](/m/:id/anlagen) unter „Eigene Nutzungsdauern“ eine CSV-Datei, etwa für eine Branche. Beim Erfassen steht sie vor der amtlichen Tabelle.

### Was das Programm dabei tut
- Es bucht beim Erfassen nichts, solange das Konto gleich bleibt. Wählen Sie ein anderes Konto, bucht es um.
- Es legt den Plan an. Die Abschreibung buchen Sie im nächsten Schritt.

### Häufige Fehler
- **Der Kauf fehlt unter „Zu erfassen“.** Er ist auf einem Aufwandskonto gebucht. Buchen Sie ihn auf ein Anlagenkonto um.
- **„Unterschied ungeklärt“ steht bei der Abstimmung.** Buchführung und Verzeichnis weichen ab. Die Tabelle nennt je Konto die Gründe, zum Beispiel eine von Hand gebuchte Abschreibung. Ordnen Sie sie zu.

## Anlagen aus dem Altprogramm übernehmen

1. Öffnen Sie [Anlagen](/m/:id/anlagen) und wählen Sie im Menü „CSV importieren“.
2. Laden Sie die Vorlage herunter und füllen Sie sie aus. Nötig sind Bezeichnung, Konto, Anschaffungsdatum und Anschaffungskosten.
3. Geben Sie an, zu welchem Tag die Buchwerte gelten. Das ist der erste Tag eines Wirtschaftsjahres.
4. Prüfen Sie die Vorschau und übernehmen Sie. Ist eine Zeile falsch, wird keine übernommen.

Einzelne alte Anlagen erfassen Sie mit „Neue Anlage“, „Übernahme zum“ und „Übernommener Buchwert“. Der Buchwert in der Buchführung kommt aus der Eröffnungsbilanz. Der Import bucht ihn nicht.

## Kaufpreis eines Grundstücks aufteilen

Abgeschrieben wird nur das Gebäude, nicht der Boden. Nennt der Kaufvertrag keinen eigenen Preis für beide, schätzen Sie die Anteile hier. Das Programm rechnet nach dem Verfahren des Bundesfinanzministeriums.

1. Öffnen Sie [Kaufpreisaufteilung](/m/:id/anlagen/kaufpreis) und klicken Sie auf „Kaufpreis aufteilen“.
2. Tragen Sie Kaufvertrag, Kaufpreis mit Nebenkosten, Art des Gebäudes, Baujahr und Flächen ein.
3. Tragen Sie den „Bodenrichtwert je m²“ ein. Sie finden ihn im Portal BORIS des Bundeslandes. Das Programm holt ihn nicht.
4. Bei einer Eigentumswohnung öffnen Sie „Miteigentum, zweite Fläche, Nutzungsdauer“ und geben den „Miteigentumsanteil“ an.
5. Wählen Sie das Verfahren und füllen Sie seine Felder aus. Die Aufteilung erscheint darunter, „Rechenweg“ zeigt jeden Schritt.
6. Speichern Sie. „PDF“ gibt die Rechnung für die Akte aus.
7. Klicken Sie auf „Anlagen anlegen“ und prüfen Sie den Tag des Übergangs und die beiden Konten.
8. Wählen Sie die „Buchung des Kaufs“, falls sie angeboten wird, und klicken Sie auf „Anlegen“.

- **„Vergleichswert“:** für Wohnungen und kleine Wohnhäuser, wenn der Gutachterausschuss Werte je Quadratmeter veröffentlicht.
- **„Ertragswert“:** für vermietete Häuser und Geschäfte. Sie brauchen die übliche Kaltmiete.
- **„Sachwert“:** wenn es weder Vergleichswerte noch eine übliche Miete gibt.

### Was das Programm dabei tut
- Es legt zwei Anlagen an: den Boden ohne Abschreibung und das Gebäude mit dem gesetzlichen Satz.
- Haben Sie die Buchung des Kaufs gewählt, bucht es die Anteile auf die beiden Konten um. Ohne sie bucht es nichts.

### Häufige Fehler
- **Die Buchung des Kaufs wird nicht angeboten.** Das Programm bietet nur eine Buchung an, die genau den Kaufpreis hat und noch zu keiner Anlage gehört. Legen Sie die Anlagen sonst ohne sie an und buchen Sie selbst um.
- **Die Aufteilung lässt sich nicht mehr ändern.** Die Anlagen sind schon angelegt. Ändern Sie die Anlagen selbst.
- **Der Kaufvertrag nennt eigene Preise.** Sie gehen vor, wenn sie die wirklichen Werte treffen. Erfassen Sie dann Boden und Gebäude aus der Buchung.
- **Sie halten eine andere Aufteilung für richtig.** Bei Kaufverträgen ab dem 23. Dezember 2026 brauchen Sie dafür das Gutachten eines öffentlich bestellten oder zertifizierten Sachverständigen, der das Grundstück besichtigt hat (§ 6f EStG). Für ältere Verträge genügen auch Marktdaten.

## Gebäude nach Steuerrecht abschreiben

Öffnen Sie die Anlage, wählen Sie „Bearbeiten“ und dann „Steuerrecht“. Für Gebäude gibt es eigene Methoden:

- **„Gebäude linear“:** Wählen Sie den Satz nach Nutzung und Baujahr.
- **„Gebäude degressiv 5 %“:** für neue Wohngebäude. Tragen Sie den „Baubeginn“ ein, beim Kauf den Tag des Vertrags.
- **„Denkmal oder Sanierungsgebiet“:** Legen Sie für die bescheinigten Baukosten eine eigene Anlage an. Tragen Sie die „Bescheinigung“ mit Behörde, Tag und Aktenzeichen ein.
- **„Sonderabschreibung für Mietwohnungen“:** Schalten Sie sie zusätzlich ein und geben Sie Wohnfläche und Bauantrag an. Das Programm warnt, wenn die Kosten über der Grenze des § 7b EStG liegen.

Bilanziert der Mandant, klicken Sie zuerst auf „Eigenen Plan anlegen“. Im Handelsrecht behält die Anlage ihren bisherigen Plan. Denkmal und Sonderabschreibung gibt es nur im Steuerrecht.

## Abschreibung buchen

Das Programm bucht keine Abschreibung von selbst. Sie starten den Lauf monatlich oder zum Jahresende.

1. Öffnen Sie [Abschreibung](/m/:id/anlagen/abschreibung).
2. Wählen Sie bei „Bis zum Monat“ einen Monat oder das ganze Jahr.
3. Wählen Sie „Je Anlage buchen“, wenn jede Anlage eine eigene Buchung bekommen soll.
4. Prüfen Sie die Liste und die Vorschau unter „Buchungen“.
5. Klicken Sie auf den Knopf zum Buchen.

### Was das Programm dabei tut
- Es bucht nur, was noch fehlt. Ein zweiter Lauf bucht nichts doppelt.
- Es bucht im selben Lauf die Auflösung von Sonderposten, das Disagio und die Verteilung von Leasingsonderzahlungen.
- Der Lauf für das ganze Jahr zählt als Abschlussbuchung. In der BWA lässt er sich ausblenden.

### Häufige Fehler
- **Ein Lauf war falsch.** Nehmen Sie ihn unter „Läufe“ zurück. Das geht, solange die Buchungen nicht festgeschrieben sind.
- **Die BWA zeigt keine Abschreibungen.** Der Lauf fehlt noch. Buchen Sie bis zum Monat der BWA.
- **Die Leistung fehlt.** Bei Abschreibung nach Leistung tragen Sie die Leistung des Jahres bei der Anlage ein.

## Anlage nachsehen und ändern

[Anlagen](/m/:id/anlagen) zeigt das Verzeichnis. Sie filtern nach Konto, Kostenstelle und Zustand und wechseln zwischen Handelsrecht, Steuerrecht, kalkulatorischen Werten und, wenn eingeschaltet, IFRS und eigenen Bewertungen. Wählen Sie mehrere Zeilen, um sie gemeinsam zu ändern oder Etiketten zu drucken.

Klicken Sie auf eine Anlage. „Übersicht“ zeigt ihren Wert in jeder Bewertung, „Abschreibungsplan“ alle Jahre, „Vorgänge“ jede Änderung, „Dateien“ die Belege. Im Menü unten ändern Sie die Anlage:

- **„Umbuchen oder umziehen“:** anderes Konto, andere Kostenstelle oder anderer Standort ab einem Tag.
- **„Außerplanmäßig abschreiben oder zuschreiben“:** neuer Wert zum Jahresende.
- **„Neue Nutzungsdauer“:** verteilt den Buchwert vom Jahresbeginn auf die neue Restdauer.
- **„Nachträgliche Kosten oder Minderung“:** ändert die Anschaffungskosten. Ist die Rechnung schon gebucht, ordnen Sie sie stattdessen unter Erfassen zu.
- **„Fertigstellen“:** macht aus einer Anlage im Bau eine fertige Anlage. Ab diesem Tag wird abgeschrieben.

Jedes Fenster zeigt vor dem Speichern, was gebucht wird. Unter „Vorgänge“ nehmen Sie den letzten Vorgang mit „Zurücknehmen“ zurück, wenn er nicht festgeschrieben ist. Löschen lässt sich eine Anlage nur, solange nichts zu ihr gebucht ist.

## Anlage verkaufen oder ausbuchen

1. Öffnen Sie die Anlage und klicken Sie auf „Abgang“.
2. Wählen Sie Verkauf, Verschrottung, Diebstahl oder Entnahme. Bei Kapitalgesellschaften gibt es keine Entnahme.
3. Tragen Sie Datum und Verkaufspreis brutto ein. Wählen Sie Käufer oder Geldkonto und die Umsatzsteuer.
4. Haben Sie den Verkauf schon als Rechnung gebucht, setzen Sie das Häkchen „Der Erlös ist schon gebucht oder kommt über eine Ausgangsrechnung“.
5. Geht nur ein Teil ab, schalten Sie „Nur ein Teil geht ab“ ein und geben Sie dessen Kosten an.
6. Prüfen Sie die Buchungen und klicken Sie auf „Abgang buchen“.

### Was das Programm dabei tut
- Es bucht die Abschreibung bis zum Abgang, den Restbuchwert und den Erlös.

### Häufige Fehler
- **Das Programm verlangt zuerst einen Lauf für ein früheres Jahr.** Dort fehlt noch Abschreibung. Buchen Sie den Lauf, danach den Abgang.
- **Der Erlös ist doppelt gebucht.** Das Häkchen aus Schritt 4 fehlte. Nehmen Sie den Abgang zurück und buchen Sie ihn neu.

## Anlagenspiegel und Listen ausgeben

1. Öffnen Sie [Anlagenspiegel und Listen](/m/:id/anlagen/auswertungen) und wählen Sie die Auswertung.
2. Prüfen Sie die Werte und laden Sie sie als PDF oder für Excel.

Es gibt Anlagenspiegel, Inventarverzeichnis, Zugänge, Abgänge, Versicherungswerte, Leasing und Darlehen und eine „Vorschau auf kommende Jahre“. „Abzugsbeträge und Korrekturen“ und „Rücklagen § 6b und R 6.6“ zeigen, was nur steuerlich gilt. „Bewertungen im Vergleich“ stellt Abschreibung und Buchwert aller Bewertungen nebeneinander.

Einige Listen hängen vom Mandanten ab:

- **Einnahmenüberschussrechnung:** „Anlage AVEÜR“ kommt dazu. Das Programm übermittelt sie nicht. Unter [Anlage EÜR](/m/:id/anlage-euer) stehen die Werte in den Zeilen des amtlichen Vordrucks. Tragen Sie sie von dort in Mein ELSTER ein.
- **Bilanz:** „Steuerliche Wahlrechte“ kommt dazu. Dieses Verzeichnis verlangt § 5 Abs. 1 EStG, wenn die Steuerbilanz von der Handelsbilanz abweicht.

### Häufige Fehler
- **Im Anlagenspiegel steht eine Zeile mit dem Zusatz, dass sie nicht im Verzeichnis ist.** Auf dem Konto ist gebucht, aber die Anlage fehlt. Klicken Sie auf „Erfassen“.

## Investitionsabzugsbetrag bilden und verwenden

Der Investitionsabzugsbetrag nach § 7g EStG mindert den Gewinn schon vor dem Kauf.

1. Öffnen Sie [§ 7g, § 6b und Zuschüsse](/m/:id/anlagen/7g) und klicken Sie auf „Abzugsbetrag bilden“.
2. Geben Sie die geplante Anschaffung, die Kosten und den Gewinn vor Abzug ein. Das Programm nennt den höchsten zulässigen Betrag.
3. Kaufen Sie die Anlage, klicken Sie auf „Für Anlage verwenden“. Wählen Sie sie aus und prüfen Sie die Hinzurechnung.
4. Kaufen Sie nicht, klicken Sie auf „Auflösen“. Das Programm schätzt die Nachzahlungszinsen.

### Was das Programm dabei tut
- Es bucht Bildung und Auflösung nicht, denn sie gehören nicht in die Buchführung. Die Seite zeigt die Beträge je Jahr. Anlage EÜR, E-Bilanz und [Steuererklärung](/m/:id/steuern) rechnen von selbst damit.
- Es warnt, wenn die Frist für den Kauf vorbei ist.

Die Sonderabschreibung für kleine Betriebe schalten Sie bei der Anlage im Plan nach Steuerrecht ein.

## Rücklage für einen Veräußerungsgewinn bilden

Verkaufen Sie Grund und Boden, ein Gebäude oder Anteile, dürfen Sie den Gewinn nach § 6b EStG auf eine neue Anlage übertragen. Dasselbe gilt für eine Entschädigung nach Brand, Diebstahl oder Enteignung (R 6.6 EStR). Bis zur neuen Anlage steht der Gewinn in einer Rücklage. Für Anteile gilt das nicht bei Kapitalgesellschaften.

1. Buchen Sie zuerst den Abgang der alten Anlage.
2. Öffnen Sie [§ 7g, § 6b und Zuschüsse](/m/:id/anlagen/7g). Steht der Abgang dort, klicken Sie auf „In eine Rücklage stellen“. Sonst wählen Sie „Rücklage bilden“.
3. Wählen Sie die „Vorschrift“ und prüfen Sie Preis, Kosten und Buchwert. Das Programm nennt die höchste zulässige Rücklage.
4. Prüfen Sie die Buchungen und klicken Sie auf „Rücklage bilden“.
5. Haben Sie die neue Anlage gekauft und erfasst, öffnen Sie die Rücklage und klicken auf „Übertragen“. Wählen Sie die Anlage.
6. Kommt kein neuer Kauf, klicken Sie auf „Auflösen“.

### Was das Programm dabei tut
- Es bucht die Rücklage zum Ende des Jahres. Bei Mandanten mit Bilanz gilt sie nur in der Steuerbilanz.
- Die Übertragung mindert Kosten und Abschreibung der neuen Anlage im Steuerrecht. Das Handelsrecht bleibt gleich.
- Beim Auflösen nach § 6b EStG rechnet es den Gewinnzuschlag von 6 % je volles Jahr aus. Er steht bei den Korrekturen und wird nicht gebucht.
- Es warnt, wenn die Frist endet. Es löst die Rücklage nicht von selbst auf.

### Häufige Fehler
- **Das Programm verlangt einen Grund.** Die Anlage gehört noch keine sechs Jahre zum Betrieb. Zählt die Zeit eines Vorgängers mit, tragen Sie das ein.
- **Die neue Anlage fehlt in der Auswahl.** Sie ist noch nicht erfasst, oder Art und Tag des Kaufs passen nicht zur Vorschrift.
- **Die Rücklage stammt aus dem Altprogramm.** Setzen Sie das Häkchen „Die Rücklage besteht schon aus früheren Jahren“. Dann bucht das Programm nichts. Bilanziert der Mandant, muss der Betrag in den Anfangsbeständen der Steuerbilanz stehen.
- **Der Neubau dauert länger.** Tragen Sie bei der Rücklage unter „Längere Frist“ den Grund und den Nachweis ein.

## Zuschuss erfassen

1. Klicken Sie unter [§ 7g, § 6b und Zuschüsse](/m/:id/anlagen/7g) auf „Zuschuss erfassen“ und wählen Sie die Anlage.
2. Wählen Sie „Kosten mindern“ oder „Sonderposten bilden“.
3. Geben Sie das Gegenkonto an, meist Bank oder Forderung. Bleibt es leer, wird nichts gebucht.

Einen Sonderposten löst der Abschreibungslauf im Verhältnis der Abschreibung auf.

## Anlagen zählen

1. Öffnen Sie [Inventur](/m/:id/anlagen/inventur) und klicken Sie auf „Inventur beginnen“. Geben Sie Name und Stichtag an.
2. Drucken Sie im Verzeichnis die Etiketten mit QR-Code. Die Kamera des Telefons öffnet damit die Anlage.
3. Bestätigen Sie jede Anlage mit „Vorhanden“ oder „Fehlt“. Ergänzen Sie Standort und Zustand.
4. Klicken Sie auf „Abschließen“, wenn alles gezählt ist. Danach ist die Inventur unveränderbar.
5. Laden Sie das „Protokoll“ für die Unterlagen herunter.

Fehlende Anlagen bucht das Programm nicht aus. Buchen Sie für jede einen Abgang. Grundstücke, Gebäude, Beteiligungen und Software stehen nicht auf der Zählliste.

## Darlehen erfassen und Raten buchen

1. Öffnen Sie [Darlehen und Leasing](/m/:id/darlehen) und klicken Sie auf „Neues Darlehen“.
2. Geben Sie Betrag, Zinssatz, Termine und Tilgungsart ein. Disagio, Zinsänderungen und Sondertilgungen stehen im aufklappbaren Teil darunter.
3. Bei einem laufenden Darlehen geben Sie „Restschuld übernommen am“ an.
4. Vergleichen Sie den „Tilgungsplan“ mit dem Plan der Bank und speichern Sie.
5. Buchen Sie jede Rate dort, wo sie ankommt. Kommt sie mit dem Kontoauszug, buchen Sie sie unter [Bank](/m/:id/bank) und teilen Zins und Tilgung nach dem Plan auf.
6. Kommt sie nicht über den Kontoauszug, buchen Sie die fälligen Raten direkt beim Darlehen.

Zum Jahresende vergleichen Sie im Abgleich die Restschuld mit dem „Jahresauszug der Bank“. „Abgrenzen“ bucht aufgelaufene Zinsen in das alte Jahr. „Restlaufzeiten“ druckt die Übersicht für den Anhang.

### Was das Programm dabei tut
- Es bucht beim Speichern nichts, auch nicht die Auszahlung. Buchen Sie sie über die Bank.
- Es erkennt Raten aus dem Kontoauszug am Betrag, wenn sie höchstens 20 Tage vom Termin abweichen.

### Häufige Fehler
- **Raten sind doppelt gebucht.** Sie wurden beim Darlehen und über die Bank gebucht. Löschen oder stornieren Sie eine der beiden Buchungen.
- **Ein Darlehen lässt sich nicht löschen.** Es sind schon Raten gebucht.

## Leasingvertrag erfassen

1. Öffnen Sie [Darlehen und Leasing](/m/:id/darlehen), wählen Sie „Leasing“ und klicken Sie auf „Neuer Vertrag“.
2. Geben Sie Laufzeit, Rate, Nutzungsdauer und Optionen ein. Das Programm prüft nach den Leasingerlassen, wem der Gegenstand zuzurechnen ist.
3. Speichern Sie. Die Raten buchen Sie weiter über Rechnung oder Bank auf das Aufwandskonto.
4. Ist der Gegenstand dem Mandanten zuzurechnen, klicken Sie auf „Im Anlagevermögen aktivieren“. Es entstehen Anlage, Darlehen und Buchung.

Raten, die vor dem Aktivieren als Aufwand gebucht sind, buchen Sie selbst um. Eine Sonderzahlung verteilt der Abschreibungslauf auf die Laufzeit. Buchen Sie die Zahlung dafür zuerst auf die aktive Rechnungsabgrenzung. Bei der Einnahmenüberschussrechnung ist sie sofort abziehbar, wenn der Vertrag höchstens fünf Jahre läuft. „IFRS 16“ ist nur eine Ansicht und bucht nichts.

## Eigene Bewertungen anlegen

Neben Handelsrecht, Steuerrecht, kalkulatorischen Werten und IFRS legen Sie je Mandant bis zu zwei eigene Bewertungen an, zum Beispiel für die Bank oder die Ersatzplanung.

1. Wählen Sie auf der Seite [Anlagen](/m/:id/anlagen) im Menü „Einstellungen“ und klicken Sie neben „Eigene Bewertungen“ auf „Bewertung“.
2. Geben Sie einen Namen ein und wählen Sie die Methode: wie der Hauptplan, linear oder degressiv mit eigenem Satz.
3. Wählen Sie die Nutzungsdauer: wie der Hauptplan, feste Jahre oder einen Anteil in Prozent, und speichern Sie.
4. Weicht eine einzelne Anlage davon ab, öffnen Sie sie mit „Bearbeiten“, wählen die Bewertung und dann „Eigenen Plan anlegen“.
5. Vergleichen Sie die Werte unter [Anlagenspiegel und Listen](/m/:id/anlagen/auswertungen) mit „Bewertungen im Vergleich“.

### Was das Programm dabei tut
- Es rechnet die Bewertung für alle beweglichen und immateriellen Anlagen und den Firmenwert. Grundstücke, Gebäude, Beteiligungen, Sammelposten und sofort abgeschriebene Anlagen behalten die Werte des Hauptplans.
- Es zeigt sie im Verzeichnis, bei der Anlage, im Anlagenspiegel und in PDF und Excel. Gebucht wird davon nichts.
- Sonderabschreibungen und übertragene Rücklagen lässt es weg, denn sie gelten nur im Steuerrecht.

### Häufige Fehler
- **Nach dem Entfernen fehlen Pläne.** Mit der Bewertung löscht das Programm auch die Pläne, die Sie bei einzelnen Anlagen dafür angelegt haben.

## Werte nach IFRS führen

Diesen Teil brauchen Sie nur, wenn eine Bank oder ein Konzern Zahlen nach IFRS verlangt. Der Mandant muss bilanzieren.

1. Wählen Sie auf der Seite [Anlagen](/m/:id/anlagen) im Menü „Einstellungen“ und schalten Sie „Bewertung nach IFRS“ ein. Tragen Sie den Steuersatz für latente Steuern ein.
2. Öffnen Sie eine Anlage, wählen Sie „IFRS“ und legen Sie einen eigenen Plan an, wenn die Werte abweichen.
3. Trennen Sie wesentliche Teile mit „Komponente hinzufügen“, zum Beispiel das Dach oder einen Motor.
4. Wählen Sie unter [Anlagenspiegel und Listen](/m/:id/anlagen/auswertungen) die „Überleitung auf IFRS“. Sie zeigt die Unterschiede zum Handelsrecht, das Leasing und die latenten Steuern.

Das Programm bucht davon nichts. Die Überleitung umfasst nur Anlagen und Leasing. Finanzinstrumente und Immobilien zum Zeitwert rechnen Sie außerhalb des Programms.

---
group: Buchführung
order: 180
pages:
  /m/:id/kommunal: gemeinde-einrichten
  /m/:id/haushalt: haushaltsplan-aufstellen
  /m/:id/abgaben: abgaben-veranlagen
  /m/:id/gemeindekasse: anordnung-schreiben
  /m/:id/jahresrechnung: jahresrechnung-lesen
  /m/:id/gemeindevermoegen: anlagen-und-sonderposten-fuehren
  /m/:id/gesamtabschluss: gesamtabschluss-aufstellen
---

# Gemeinden

Diese Seiten gibt es nur für Mandanten mit der Rechtsform „Kommune, öffentliche Körperschaft“. Sie stehen im Menü unter „Kommunal“ und decken Haushalt, Abgaben, Kasse, Jahresrechnung und Gesamtabschluss ab. Ausgeliefert sind zehn Länder: Baden-Württemberg, Bayern, Brandenburg, Hessen, Mecklenburg-Vorpommern, Niedersachsen, Nordrhein-Westfalen, Rheinland-Pfalz, Sachsen und Sachsen-Anhalt. Was je Land dabei ist, steht weiter unten in der Tabelle zu den Ländern. In jedem anderen Land laden Sie Konten, Produkte und Formulare aus einer Datei.

Im Menü einer Gemeinde ersetzen sie die kaufmännischen Seiten für Bank, Zahlungen, Kasse, offene Posten, Mahnungen, Anlagen und Abschluss. [Buchen](/m/:id/buchen), [Konten](/m/:id/konten) und Belege bleiben.

## Gemeinde einrichten

Richten Sie den Kontenrahmen ein, bevor Sie etwas buchen. Bis zur ersten Buchung können Sie das Land noch wechseln, danach nicht mehr.

1. Legen Sie den Mandanten mit der Rechtsform „Kommune, öffentliche Körperschaft“ und vierstelligen Sachkonten an. Die Rechtsform steht in den [Stammdaten](/m/:id/stammdaten).
2. Öffnen Sie [Gemeinde](/m/:id/kommunal), prüfen Sie das Land und klicken Sie auf „Einrichten“. Vorgeschlagen ist das Land aus den Stammdaten. Dafür brauchen Sie im Rechnungswesen das Recht „abschließen“.
3. Öffnen Sie den Reiter „Produkte“ und klicken Sie auf „Aus dem Produktrahmen übernehmen“. Eigene Produkte legen Sie mit „Produkt anlegen“ an. Die Nummer beginnt mit der Nummer der Produktgruppe, zum Beispiel 111, in Baden-Württemberg 11.10.
4. Vergeben Sie im Reiter „Zuständigkeiten“ die Rollen: mindestens eine Person ordnet an, zwei führen die Kasse.
5. Tragen Sie unter „Einstellungen“ die Stelle für Widersprüche, die Vollstreckungsbehörde und die Namen für die Unterschriften ein. Entscheiden Sie bei „Buchung ohne Mittel“, ob das Programm ablehnt oder nur warnt. Gibt das Land bei der Mahngebühr nur einen Rahmen vor, legen Sie hier Ihren Betrag fest.
6. Tragen Sie unter [Jahresrechnung](/m/:id/jahresrechnung), Reiter „Jahresabschluss“, die „Eröffnungsbilanz“ ein.
7. Öffnen Sie in der [Gemeindekasse](/m/:id/gemeindekasse) den Reiter „Offene Posten“ und wählen Sie „Alle“. Mit „Bestand übernehmen“ lesen Sie die offenen Posten aus dem alten Programm als CSV ein.

Danach zeigt der Reiter „Übersicht“ unter „Zu erledigen“, was als Nächstes ansteht.

### Was das Programm dabei tut

- Es blendet die kaufmännischen Konten aus und legt Ergebnis-, Finanz- und Bilanzkonten an.
- Jedes Produkt wird zugleich Kostenstelle. Jede Buchung auf Aufwand oder Ertrag braucht ein Produkt.
- Die Zeile der Finanzrechnung entsteht bei jeder Zahlung von selbst.
- Der übernommene Bestand wird nicht gebucht. Seine Summe steht schon in der Eröffnungsbilanz.

### Das Land wählen

Vom Land hängen ab: Kontenrahmen und Produktrahmen, die Gliederung von Ergebnis, Finanzen und Bilanz, der Wortlaut der Haushaltssatzung, die Verwendung des Jahresergebnisses, Fristen, Mahngebühr, Stundungszinsen und Nutzungsdauern. Der Reiter „Übersicht“ nennt die Fristen, die Quellen mit ihrem Stand und was für Ihr Land fehlt. Der Reiter „Einstellungen“ nennt die Konten, die das Programm zum Rahmen des Landes ergänzt.

| Land | Nutzungsdauern | Mahngebühr | Rechtsbehelfsbelehrung |
|---|---|---|---|
| Nordrhein-Westfalen | Tabelle des Landes | rechnet das Programm | hinterlegt |
| Baden-Württemberg | Empfehlung des Landes | rechnet das Programm | hinterlegt |
| Bayern | keine Tabelle | Ihr Betrag, 5 bis 150 Euro | tragen Sie ein |
| Brandenburg | keine Tabelle | rechnet das Programm | hinterlegt |
| Hessen | keine Tabelle | Ihr Betrag | tragen Sie ein |
| Mecklenburg-Vorpommern | Tabelle des Landes | Ihr Betrag | tragen Sie ein |
| Niedersachsen | Tabelle des Landes | rechnet das Programm | tragen Sie ein |
| Rheinland-Pfalz | keine Tabelle | Ihr Betrag | tragen Sie ein |
| Sachsen | Tabelle des Landes | Ihr Betrag, 8 bis 40 Euro | hinterlegt |
| Sachsen-Anhalt | Tabelle des Landes von 2006 | Ihr Betrag | tragen Sie ein |

Das Land wechseln Sie unter „Einstellungen“ in der Karte „Land“, solange es keine Buchung, keinen Ansatz und keine Anordnung gibt.

### Häufige Fehler

- **Der Kontenrahmen lässt sich nicht einrichten.** In dem Mandanten ist schon gebucht, oder die Sachkonten sind länger als vier Stellen. Legen Sie einen neuen Mandanten an.
- **Mein Land steht nicht zur Wahl.** Für das Saarland, Schleswig-Holstein, Thüringen und die Stadtstaaten liefert das Programm keinen Kontenrahmen mit. Laden Sie Ihren eigenen, wie im nächsten Abschnitt beschrieben.
- **Ein Bescheid lässt sich nicht freigeben, weil die Belehrung fehlt.** Tragen Sie den Text unter „Einstellungen“ ein. Fragen Sie im Zweifel Ihre Rechtsstelle.
- **Eine Person soll anordnen und zahlen.** Das geht nicht. Jede Person hat nur eine Rolle, die neue ersetzt die alte.
- **Ein Produkt lässt sich nicht löschen.** Es hat Ansätze oder Buchungen. Schalten Sie „Wird verwendet“ aus.
- **Der Knopf „Bestand übernehmen“ fehlt.** Er erscheint nur, solange es keinen einzigen Posten gibt und „Alle“ gewählt ist. Außerdem brauchen Sie für Bank und Zahlungen das Recht „abschließen“.

## Eigenen Kontenrahmen laden

Für ein Land, das nicht mitgeliefert ist, richten Sie die Gemeinde mit den amtlichen Unterlagen Ihres Landes ein. Sie brauchen Kontenrahmen, Produktrahmen und die Muster für Ergebnisrechnung, Finanzrechnung und Bilanz. Planen, Buchen und Abschließen gehen danach wie in jedem anderen Land.

1. Öffnen Sie [Gemeinde](/m/:id/kommunal). Wählen Sie unter „Mit eigenen Unterlagen einrichten“ Ihr Land und bei „Aufbau wie in“ ein Land, dessen Kontenklassen Ihren gleichen. Klicken Sie auf „Beginnen“.
2. Laden Sie mit „Als Excel“ die Vorlage. Sie enthält den Aufbau des gewählten Landes.
3. Ersetzen Sie den Inhalt der Blätter durch die Angaben aus Ihren Dokumenten und ziehen Sie die Datei auf „Excel oder CSV hierher ziehen oder auswählen“.
4. Arbeiten Sie die Karte „Prüfung“ ab. Das Programm nennt jedes Konto ohne Platz in Ergebnisrechnung, Finanzrechnung oder Bilanz und schlägt fehlende Zuordnungen vor. „Eintragen“ öffnet die Stelle.
5. Vergleichen Sie jeden Teil, der noch „Aus der Vorlage“ stammt, mit Ihrem Dokument und bestätigen Sie ihn mit „Verglichen“.
6. Klicken Sie auf „Einrichten“. Das geht erst ohne Fehler.

Fristen, Mahngebühr, Stundungszinsen, den Wortlaut der Satzung und die Rechtsgrundlagen tragen Sie auf derselben Seite unter „Fristen, Wortlaut, Gebühren“ ein. Was im gewählten Land Gesetz ist, übernimmt das Programm nicht. Was leer bleibt, nennt die Prüfung als Hinweis. Später finden Sie alles im Reiter „Eigener Rahmen“.

### Aufbau der Datei

Jedes Blatt lässt sich auch einzeln laden, als Excel oder als CSV. Was nicht in der Datei steht, bleibt, wie es war.

| Blatt | Spalten |
|---|---|
| Konten | Konto (vier Stellen), Bezeichnung, Merkmal (darf leer sein) |
| Produkte | Produktbereich (zwei Ziffern), Produktgruppe (drei Ziffern oder 11.10), Bezeichnung |
| Formulare | Formular, Nummer, Bezeichnung, Art (Ertrag, Aufwand, Einzahlung, Auszahlung oder Summe, bei Aktiva und Passiva leer), Konten (Anfänge der Nummern, mit Komma), Summe aus (Nummern der Zeilen) |
| Zuordnung | Schlüssel, Bedeutung, Wert, Hinweis: welches Konto welche Aufgabe hat |
| Wortlaut | Schlüssel, Bedeutung, Wert, Hinweis: Fristen, Gebühren und Texte |

Für die Konten reicht auch die Kontenliste Ihres bisherigen Programms mit den Spalten Konto und Bezeichnung. Unterkonten mit mehr als vier Stellen fasst das Programm zusammen, Überschriften lässt es weg.

### Häufige Fehler

- **Konten, die mit 0 beginnen, fehlen.** Excel hat die führenden Nullen entfernt. Formatieren Sie die Spalte als Text und laden Sie die Datei noch einmal.
- **Für eine Aufgabe gibt es im amtlichen Rahmen kein Konto.** Legen Sie es mit „Konto ergänzen“ an, zum Beispiel die Barkasse.
- **Die Datei wird nicht übernommen, weil Konten fehlen.** Mit ihnen ist schon gearbeitet worden. In einem Rahmen, der in Gebrauch ist, dürfen Sie Konten ergänzen, aber benutzte weder entfernen noch in eine andere Kontengruppe legen.
- **Die Änderung wird abgelehnt, weil sich ein abgeschlossenes Jahr ändern würde.** Der Rahmen gilt für alle Jahre. Ein Konto, das in einem abgeschlossenen Jahr benutzt ist, bleibt deshalb in seiner Zeile. Legen Sie für die neue Zuordnung ein neues Konto an.
- **Die Stufen der Mahngebühr werden abgelehnt.** Es fehlt, was für hohe Forderungen gilt. Schreiben Sie zum Beispiel: 50 = 5; 500 = 10; darüber = 20.

## Haushaltsplan aufstellen

Ein Haushalt hat Ansätze je Produkt und Konto und die Planung der drei folgenden Jahre. Das Haushaltsjahr muss in den [Stammdaten](/m/:id/stammdaten) angelegt sein.

1. Wählen Sie oben das Jahr und öffnen Sie [Haushalt](/m/:id/haushalt).
2. Klicken Sie auf „Leeren Haushalt beginnen“ oder „Mit den Zahlen des Vorjahres beginnen“.
3. Klicken Sie auf „Ansatz eintragen“ und wählen Sie Produkt und Konto. Investitionen, Zuschüsse und Kredite planen Sie auf den Konten der Finanzrechnung, meist 68, 69, 78 und 79, in Hessen 82 und 84.
4. Prüfen Sie „Ergebnisplan“ und „Finanzplan“. Die laufenden Ein- und Auszahlungen leitet das Programm aus Erträgen und Aufwendungen ab.
5. Ergänzen Sie unter „Mehr“ die „Höchstbeträge und Vorbericht“ und laden Sie „Satzung und Plan“ für den Rat.
6. Klicken Sie nach der Ratssitzung auf „Beschluss eintragen“. Das darf nur eine Person mit Anordnungsbefugnis.
7. Zeigen Sie die Satzung selbst bei der Aufsicht an und machen Sie sie bekannt. Klicken Sie dann auf „Bekanntmachung eintragen“ und geben Sie beide Tage ein.

Größere Investitionen legen Sie vorher im Reiter „Investitionen“ mit „Maßnahme anlegen“ an. Jede Maßnahme hat ein eigenes Budget über alle Konten.

### Was das Programm dabei tut

- Mit dem Beschluss stehen die Ansätze fest. Ab dann prüft das Programm jede Buchung gegen die verfügbaren Mittel.
- Spätere Änderungen gehen nur über „Nachtrag beginnen“ oder den Reiter „Änderungen“.
- An die Aufsichtsbehörde sendet es nichts.

### Häufige Fehler

- **Der Nachtrag lässt sich nicht beginnen.** Der Haushalt und frühere Nachträge müssen erst beschlossen sein.
- **Verpflichtungen werden abgelehnt.** Es gibt sie nur für Auszahlungen für Investitionen.
- **Ein Ansatz soll weg.** Leeren Sie alle Beträge der Zeile und speichern Sie.

## Mittel überwachen, binden und ändern

Im Reiter „Verfügbare Mittel“ sehen Sie je Ansatz, was gebucht, gebunden und noch frei ist. Mit „Fast verbraucht“ und „Überzogen“ finden Sie die knappen Stellen. „Budget bilden“ fasst Ansätze zusammen, die sich gegenseitig decken.

**Auftrag erteilen.** Klicken Sie im Reiter „Vormerkungen und Aufträge“ auf „Mittel binden“, bevor Sie bestellen. Dann kann niemand das Geld doppelt ausgeben. Die spätere Anordnung ruft den Betrag ab. Ist der Auftrag erledigt, geben Sie den Rest mit „Freigeben“ zurück. Zahlungen in späteren Jahren brauchen eine Verpflichtungsermächtigung.

**Das Geld reicht nicht.**

1. Klicken Sie im Reiter „Änderungen“ auf „Änderung beantragen“.
2. Wählen Sie die Art, zum Beispiel „Umschichtung“ oder „Überplanmäßig“.
3. Tragen Sie Produkt, Konto, Betrag, Deckung und Begründung ein.
4. Lassen Sie eine zweite Person mit Anordnungsbefugnis auf „Bewilligen“ klicken.

Bei hohen Beträgen erinnert das Programm daran, dass der Rat zustimmen muss. Die Zustimmung prüft es nicht. Eine „Sperre“ hält Mittel zurück, eine „Übertragung aus dem Vorjahr“ nimmt nicht verbrauchte mit.

### Häufige Fehler

- **Eine Buchung meldet, dass Mittel fehlen.** Beantragen Sie eine Änderung. Sobald sie bewilligt ist, geht die Buchung durch.
- **Im Januar fehlt das neue Haushaltsjahr.** Klicken Sie oben auf „Jahr anlegen“, dafür brauchen Sie im Rechnungswesen das Recht „bearbeiten“. Danach arbeiten Sie im neuen Jahr weiter, auch ohne beschlossenen Haushalt und mit den bisherigen Hebesätzen.
- **Oben steht „Vorläufige Haushaltsführung“.** Der Haushalt ist noch nicht beschlossen. Das Programm prüft dann keine Mittel, Sie müssen selbst entscheiden, was zulässig ist.

## Abgaben veranlagen

Die [Veranlagung](/m/:id/abgaben) macht aus Grundstücken, Betrieben, Hunden und Anschlüssen Bescheide und Forderungen.

1. Tragen Sie im Reiter „Hebesätze und Gebühren“ ein, was der Rat beschlossen hat. Klicken Sie dafür auf die Zeile und dann auf „Neuen Satz eintragen“. Für Hundesteuer und Gebühren legen Sie zuerst mit „Satz anlegen“ den Tarif an.
2. Klicken Sie im Reiter „Objekte“ auf „Objekt anlegen“. Wählen Sie Abgabe, Person und Lage.
3. Öffnen Sie das Objekt und tragen Sie den Messbetrag vom Finanzamt oder den Verbrauch ein.
4. Öffnen Sie „Läufe“. Oben steht jeder Unterschied zwischen den Objekten und den bisherigen Bescheiden.
5. Klicken Sie auf „Jahreslauf vorbereiten“. Für spätere Änderungen markieren Sie Zeilen und klicken auf „Bescheid für Auswahl“.
6. Prüfen Sie die Beträge im Lauf. Eine zweite Person mit Anordnungsbefugnis klickt auf „Freigeben und buchen“.
7. Laden Sie „Alle Bescheide als PDF“ und verschicken Sie sie. Einzelne Bescheide öffnen Sie im Reiter „Bescheide“.

### Was das Programm dabei tut

- Die Freigabe bucht die Forderungen und legt für jede Rate einen offenen Posten mit Kassenzeichen an.
- Die Grundsteuer schuldet, wem das Grundstück am 1. Januar gehört. Gebühren rechnet das Programm nach Monaten.
- Bei der endgültigen Gewerbesteuer verrechnet es die Vorauszahlungen und setzt Zinsen nach § 233a AO fest.
- Verschickt wird nichts von selbst.

### Häufige Fehler

- **„Noch nicht berechenbar“ erscheint.** Es fehlt ein Hebesatz, ein Gebührensatz oder ein Produkt der Gruppe Steuern (611, in Baden-Württemberg 61.10, in Hessen 16.01). Die Meldung nennt, was fehlt.
- **Ein Objekt taucht in keinem Lauf auf.** Es fehlt der Messbetrag oder der Verbrauch, oder das Grundstück begann erst nach dem 1. Januar.
- **Das Haus ist verkauft.** Ändern Sie nicht die Person. Tragen Sie beim alten Objekt das Ende ein und legen Sie für die neue Person ein neues mit demselben Messbetrag an. Es zählt ab dem nächsten 1. Januar.
- **Die Freigabe wird abgelehnt.** Seit der Vorbereitung haben sich Objekte oder Sätze geändert. Löschen Sie den Lauf und bereiten Sie ihn neu vor.
- **Ein Bescheid ist falsch.** Ein freigegebener Lauf bleibt stehen. Berichtigen Sie das Objekt und erstellen Sie einen Änderungsbescheid.

## Anordnung schreiben

Jede Einzahlung und jede Auszahlung ohne Bescheid beginnt mit einer Anordnung. Erst danach darf die Kasse handeln.

1. Öffnen Sie [Gemeindekasse](/m/:id/gemeindekasse) und klicken Sie im Reiter „Anordnungen“ auf „Anordnung schreiben“.
2. Wählen Sie „Auszahlung“ oder „Annahme“. Gibt es einen Auftrag, wählen Sie ihn unter „Zu Auftrag oder Vormerkung“.
3. Tragen Sie Person, Betrag, Fälligkeit, Grund, Produkt und Konto ein und speichern Sie.
4. Prüfen Sie die Rechnung und klicken Sie auf „Sachlich und rechnerisch richtig“.
5. Eine zweite Person mit Anordnungsbefugnis öffnet die Anordnung und klickt auf „Anordnen“.

Mit „Anordnen“ bucht das Programm die Forderung oder Verbindlichkeit. Der Posten bekommt ein Kassenzeichen. Bezahlt ist damit noch nichts.

### Häufige Fehler

- **„Anordnen“ fehlt.** Sie haben die Richtigkeit selbst festgestellt oder haben keine Anordnungsbefugnis.
- **Der Betrag liegt über der Grenze.** Lassen Sie jemanden mit höherer Grenze anordnen.
- **Die Angaben stimmen nicht.** Vor der Anordnung klicken Sie auf „Zurückgeben“ und schreiben dazu, was zu ändern ist. Danach hilft nur „Aufheben“ durch eine Person mit Anordnungsbefugnis. Das storniert die Buchung.

## Zahlungen der Gemeindekasse buchen

Zahlen und zuordnen dürfen nur Personen mit der Rolle Gemeindekasse. Alle anderen sehen die Seite nur an.

**Zahlungseingang, täglich.**

1. Klicken Sie im Reiter „Zahlungseingang“ auf „Kontoauszug einlesen“ und wählen Sie die Datei der Bank (CAMT.053 oder MT940).
2. Bearbeiten Sie, was unter „Ungeklärt“ stehen bleibt. Wählen Sie die passenden Posten und klicken Sie auf „Zuordnen“.
3. Gehört das Geld nicht der Gemeinde, klicken Sie auf „Zurückzahlen“. Es geht mit dem nächsten Zahlungslauf zurück.
4. Tragen Sie Bargeld über „Einzelne Zahlung“ mit der Barkasse als Konto ein.

Zahlungen mit Kassenzeichen gleicht das Programm selbst aus. Eine zurückgegebene Lastschrift öffnet ihre Forderung wieder.

**Zahlungsläufe.**

1. Wählen Sie im Reiter „Zahlungsläufe“ „Überweisungen“ oder „Lastschriften“. Die Liste zeigt alles, was in den nächsten 14 Tagen fällig ist.
2. Markieren Sie die Zahlungen und bereiten Sie den Lauf vor.
3. Eine zweite Person der Kasse klickt auf „Freigeben“. Damit sind die Zahlungen gebucht.
4. Klicken Sie auf „SEPA-Datei laden“ und laden Sie die Datei selbst bei der Bank hoch. Das Programm sendet sie nicht.

Löhne kommen aus der [Lohnabrechnung](/m/:id/lohn) und stehen hier unter „Personalabrechnung“, ohne Namen. Zeilen mit demselben Kassenzeichen zahlen Sie zusammen.

Unter „Offene Posten“ öffnet ein Klick das Konto eines Kassenzeichens mit allen Zahlungen und Mahnungen. Dort tragen Sie unter „Lastschrift“ auch das Mandat ein und verrechnen ein Guthaben.

### Häufige Fehler

- **Eine Zahlung ist falsch zugeordnet.** Öffnen Sie das Kassenzeichen und klicken Sie bei der Zahlung auf „Aufheben“. Das Geld liegt danach wieder unter „Ungeklärt“.
- **Ein Posten fehlt im Lauf für Lastschriften.** Die Person hat kein Mandat mit IBAN und Datum.
- **Die SEPA-Datei lässt sich nicht laden.** In den [Stammdaten](/m/:id/stammdaten) fehlt die IBAN der Gemeinde, bei Lastschriften auch die Gläubiger-Identifikationsnummer.
- **Eine Buchung lässt sich unter Buchen nicht stornieren.** Sie gehört zu einer Anordnung, einem Bescheid oder einer Zahlung. Ändern Sie sie dort.

## Mahnen, stunden und erlassen

**Mahnen.** Öffnen Sie in der [Gemeindekasse](/m/:id/gemeindekasse) den Reiter „Mahnung“, markieren Sie die Fälle und klicken Sie auf „Mahnen“. Das Programm bucht Mahngebühr und Säumniszuschlag und legt die Briefe unter [Dokumente](/m/:id/dokumente) ab. Verschicken Sie sie selbst.

**An die Vollstreckung übergeben.** Ist die Frist der Mahnung vorbei, steht der Fall unter „Übergabe an die Vollstreckung“. Markieren Sie ihn und klicken Sie auf „Übergeben“. Das Programm hält dabei die Säumniszuschläge bis heute fest, in Brandenburg auch die Grundgebühr. Vollstreckt eine andere Behörde für Sie, laden Sie vorher das „Ausstandsverzeichnis“ und schicken es ihr. Wie es weitergeht, steht im nächsten Abschnitt.

**Stunden, niederschlagen oder erlassen.**

1. Öffnen Sie unter „Offene Posten“ das Kassenzeichen und klicken Sie auf „Stunden oder erlassen“.
2. Wählen Sie die Art und bei einer Stundung die Raten. Begründen Sie den Antrag.
3. Eine zweite Person mit Anordnungsbefugnis entscheidet im Reiter „Stundung und Erlass“ mit „Bewilligen“ oder „Ablehnen“.

- Eine Stundung verschiebt die Fälligkeit und berechnet auf Wunsch Zinsen. In Bayern und Brandenburg gelten für örtliche Abgaben 2 Prozentpunkte über dem Basiszins, sonst 0,5 Prozent im Monat. Für örtliche Abgaben in Baden-Württemberg, Hessen, Mecklenburg-Vorpommern, Rheinland-Pfalz und Sachsen-Anhalt rechnet das Programm keine Zinsen. Ein Erlass bucht die Forderung aus. Für beide entsteht ein Bescheid.
- Eine befristete Niederschlagung hält nur Mahnung und Vollstreckung an. „Wieder verfolgen“ hebt sie auf. Eine unbefristete bucht die Forderung aus. Die Person bekommt darüber keinen Bescheid.

### Häufige Fehler

- **Ein überfälliger Posten fehlt in der Mahnliste.** Er ist gestundet, schon gemahnt, noch in der Schonfrist oder der Betrag ist zu klein.
- **Über einen Antrag lässt sich nicht entscheiden.** Der offene Betrag hat sich geändert. Lehnen Sie ab und stellen Sie den Antrag neu.

## Vollstrecken

Übergebene Fälle stehen in der [Gemeindekasse](/m/:id/gemeindekasse) im Reiter „Vollstreckung“. Ein Klick auf einen Fall zeigt, was offen ist und was Sie schon unternommen haben.

**Konto oder Lohn pfänden.**

1. Öffnen Sie den Fall und klicken Sie auf „Forderung pfänden“.
2. Wählen Sie Bank, Arbeitgeber oder eine andere Forderung und tragen Sie die Anschrift ein. Prüfen Sie die Gebühr.
3. Klicken Sie auf „Verfügung schreiben“. Es entstehen die Pfändungs- und Einziehungsverfügung an die Bank oder den Arbeitgeber und die Mitteilung an die Person. Lassen Sie beide förmlich zustellen.
4. Tragen Sie unter „Pfändungen“ über das Menü den Tag der Zustellung ein. Ab dann laufen zwei Wochen für die Antwort, die Sie dort ebenfalls eintragen.
5. Ist gezahlt, wählen Sie „Aufheben“. Das Programm schreibt den Brief dazu.

**Außendienst beauftragen.** Markieren Sie Fälle und klicken Sie auf „Außendienst beauftragen“. Jeder Fall bekommt einen Auftrag zum Vorzeigen, die „Wegeliste“ sortiert nach Straße. Mit „Ergebnis eintragen“ halten Sie fest, was vor Ort geschah. Daraus entstehen Niederschrift, Gebühr, Wegegeld und die Buchung des Bargelds.

**Raten vereinbaren.** Öffnen Sie den Fall und klicken Sie auf „Raten vereinbaren“. Solange gezahlt wird, sperrt das Programm Pfändung und Außendienst. In Niedersachsen endet die Vereinbarung von selbst, wenn eine Rate länger als 14 Tage fehlt. In den anderen Ländern beenden Sie sie.

**Gepfändete Sachen verwerten.** Wählen Sie bei „Ergebnis eintragen“ das Ergebnis „Gepfändet“ und tragen Sie jede Sache mit ihrem gewöhnlichen Wert ein. Sie stehen danach unter „Gepfändete Sachen“.

1. Markieren Sie die Sachen eines Falls und klicken Sie auf „Verwerten“. Wählen Sie Versteigerung vor Ort, im Internet oder den Verkauf aus freier Hand. Zwischen Pfändung und Termin liegt eine volle Woche.
2. Hängen Sie die Bekanntmachung aus oder veröffentlichen Sie sie. Die Anordnung geht an die Person, die verkauft.
3. Wählen Sie nach dem Termin unter „Verwertung“ im Menü „Erlös eintragen“. Das Programm rechnet die Gebühr, bucht den Erlös auf den Fall und schreibt die Abrechnung. Ein Überschuss steht im nächsten Zahlungslauf.
4. Zahlt die Person vorher, wählen Sie „Termin aufheben“ und dann „Freigeben“.

Ein Gebot unter der Hälfte des gewöhnlichen Werts lehnt das Programm ab, wo das Land diese Grenze kennt. In Nordrhein-Westfalen gibt es sie nicht. Deckt der Erlös alles, gibt es die übrigen Sachen frei.

**Vermögensauskunft verlangen.** Öffnen Sie den Fall und wählen Sie unter „Weitere Maßnahmen“ den Punkt „Vermögensauskunft verlangen“.

1. Fragen Sie vorher beim zentralen Vollstreckungsgericht, ob es ein Verzeichnis aus den letzten zwei Jahren gibt, und tragen Sie den Tag ein.
2. Legen Sie Termin und Ort fest und klicken Sie auf „Ladung schreiben“. Das Schreiben fordert zuerst zur Zahlung in zwei Wochen auf. Lassen Sie es der Person selbst förmlich zustellen.
3. Tragen Sie die Zustellung ein, nach dem Termin das Ergebnis. Es entsteht eine Niederschrift. Wie das Verzeichnis zum Gericht kommt, steht unten.
4. Kam die Person nicht, reicht ihr Vermögen nicht oder zahlt sie einen Monat lang nicht, wählen Sie „Eintragung anordnen“. Das Programm sagt, ab wann Sie die Anordnung an das Gericht übermitteln dürfen.

In Bayern nehmen nur größere Städte, Landkreise und Bezirke die Auskunft selbst ab. Andere Gemeinden wählen „Der Gerichtsvollzieher nimmt die Auskunft ab“, dann entsteht der Auftrag an ihn. Einen Haftbefehl beantragen Sie selbst beim Amtsgericht.

**Datei für das zentrale Vollstreckungsgericht.** Vermögensverzeichnis und Eintragungsanordnung nimmt das Gericht nur als Datei nach XJustiz an.

1. Wählen Sie in der Tabelle der Vermögensauskünfte im Menü „Datei für das Gericht“. Prüfen Sie Name, Geburtstag und Anschrift.
2. Klicken Sie auf „Datei schreiben“. Sie laden ein ZIP mit der Nachricht und, beim Verzeichnis, dem PDF.
3. Senden Sie die Dateien mit Ihrem besonderen Behördenpostfach oder EGVP. Dafür muss die Gemeinde beim Gericht als Einlieferer registriert sein. Das Programm sendet nicht selbst.
4. Lesen Sie die Antwort im selben Fenster ein. Das Programm übernimmt Tag und Verfahrensnummer. Für Berichtigung und Löschung schreibt es mit dieser Nummer eine neue Datei. Solange die Antwort fehlt, gibt es keine zweite neue Datei. Haben Sie die erste nicht gesendet, klicken Sie dort auf „Verwerfen“.

Drei Monate nach der Hinterlegung darf das Verzeichnis bei Ihnen nicht mehr als Datei liegen (§ 5 Abs. 2 der Vermögensverzeichnisverordnung). Das Programm gibt die Datei dann nicht mehr heraus. Löschen Sie auch Ihre eigenen Kopien.

**Forderung im Grundbuch sichern.** Wählen Sie unter „Weitere Maßnahmen“ den Punkt „Hypothek eintragen lassen“ und tragen Sie Grundbuchamt, Blatt und Flurstück ein. Das geht nur für mehr als 750 Euro ohne Zinsen, bei mehreren Grundstücken für jeden Teil. Grundsteuer und Beiträge sind öffentliche Lasten. Für sie beantragt das Programm die Hypothek nur für den Fall, dass ihr Vorrang wegfällt. Das Ersuchen braucht Unterschrift und Siegel. Ist alles gezahlt, schreibt „Löschung bewilligen“ die Bewilligung für die Person.

**Arrest anordnen.** Der Arrest sichert eine Forderung, die Sie noch nicht vollstrecken können, wenn jemand sein Vermögen beiseiteschafft. Klicken Sie über den Fällen auf „Weitere Schritte“ und „Arrest anordnen“.

1. Tragen Sie Person, Forderungen, die Hinterlegungssumme und die Tatsachen ein. Schlechte Zahlungsmoral genügt nicht. Je nach Land schreibt das Programm die Anordnung oder den Antrag an das Amtsgericht. Die Anordnung unterschreiben Sie mit der Hand.
2. Wählen Sie unter „Arrest“ im Menü „Pfänden oder Hypothek eintragen lassen“. Die Vollziehung geht nur einen Monat lang, die Liste nennt den letzten Tag.
3. Ist die Forderung festgesetzt, gemahnt und übergeben, wählen Sie „Forderung ist vollstreckbar“. Dann zieht das Programm die gepfändete Forderung mit ihrem alten Rang ein. Eine Arresthypothek schreibt das Grundbuchamt auf Ihren Antrag um. Tragen Sie das im selben Menü mit „Arresthypothek beenden“ ein, bei beweglichen Sachen mit „Pfändung der Sachen beenden“. Dort heben Sie beides auch auf, wenn gezahlt ist.
4. Hinterlegt die Person die Summe, wählen Sie „Arrest aufheben“. Alle Stellen bekommen ein Schreiben.

**Grundstück versteigern oder verwalten lassen.** Der Punkt steht im Fall unter „Weitere Maßnahmen“. Das Programm schreibt den Antrag an das Vollstreckungsgericht mit den Ansprüchen in der Rangfolge des Zwangsversteigerungsgesetzes und die Mitteilung an die Person. Laufende Grundsteuer und Rückstände aus zwei Jahren stehen vor den Hypotheken der Banken (§ 10 Abs. 1 Nr. 3 ZVG). Prüfen Sie den Rang bei jedem Anspruch.

- Betreibt schon ein anderer Gläubiger das Verfahren, treten Sie ihm bei. Wollen Sie nur Ihre Lasten anmelden, wählen Sie „Weitere Schritte“ und „Zur Zwangsversteigerung anmelden“.
- Tragen Sie Aktenzeichen, Beschlagnahme und Termin mit „Nachricht des Gerichts eintragen“ ein. Mit „Ansprüche zum Termin anmelden“ schicken Sie den Stand zum Termin nach.
- „Verfahren beenden“ schreibt die Rücknahme, wenn alles gezahlt ist.

**Andere Behörden.** „Andere Behörde ersuchen“ unter „Weitere Maßnahmen“ schreibt ein Vollstreckungsersuchen, wenn die Person woanders wohnt. Es gibt es auch als CSV. Kommt ein Ersuchen zu Ihnen, erfassen Sie es mit „Ersuchen erfassen“ oder „Datei einlesen“. Was Sie dafür einziehen, bleibt fremdes Geld. „Eingezogenes weiterleiten“ stellt es in den nächsten Zahlungslauf, „Abschließen“ schreibt der Behörde das Ergebnis.

| Land | Rechtsgrundlagen | Gebühren | Wegegeld |
|---|---|---|---|
| Nordrhein-Westfalen, Brandenburg, Niedersachsen, Baden-Württemberg | hinterlegt | rechnet das Programm | rechnet das Programm |
| Sachsen | hinterlegt | rechnet das Programm | Ihr Betrag |
| Bayern | hinterlegt | Ihr Betrag | Ihr Betrag |
| Hessen, Mecklenburg-Vorpommern, Rheinland-Pfalz, Sachsen-Anhalt | tragen Sie für jede Maßnahme ein | Ihr Betrag | Ihr Betrag |

Eigene Beträge, die Rechtsgrundlagen und die Belehrung unter den Schreiben stehen bei [Gemeinde](/m/:id/kommunal) unter „Einstellungen“. Für Baden-Württemberg gilt die Fassung des Gesetzes von 2017 und der Kostenordnung von 2013. Prüfen Sie dort, ob sich etwas geändert hat. Für den Arrest ist auch in Bayern keine Rechtsgrundlage hinterlegt.

### Häufige Fehler

- **„Forderung des Privatrechts“ steht im Fall.** Mieten und Kaufpreise kann die Gemeinde nicht selbst pfänden. Sie brauchen einen Titel des Gerichts.
- **Pfändung oder Außendienst werden abgelehnt.** Es läuft eine Ratenzahlung. Beenden Sie sie zuerst.
- **Eine Maßnahme fehlt unter „Weitere Maßnahmen“.** Für Ihr Land ist kein Recht hinterlegt. Tragen Sie die Rechtsgrundlage unter „Einstellungen“ ein.
- **„Termin zu früh“ steht bei der Vermögensauskunft.** Die Ladung kam zu spät an. Heben Sie den Termin auf und laden Sie neu.
- **Das Ergebnis braucht eine Erlaubnis.** Der Besuch lag zwischen 21 und 6 Uhr, an einem Sonntag oder an einem Feiertag.

## Dokumente zustellen

Ladungen, Pfändungen und Arreste wirken erst, wenn sie nachweisbar zugestellt sind. Öffnen Sie in der [Gemeindekasse](/m/:id/gemeindekasse) den Reiter „Zustellung“.

1. Klicken Sie auf „Dokument zustellen“. Wählen Sie Dokument, Weg und Tag und prüfen Sie die Anschrift.
2. Drucken Sie den Vordruck, den das Programm dazu schreibt: das Empfangsbekenntnis, den Vermerk über die Aufgabe zur Post oder die Benachrichtigung für den Aushang.
3. Kommt der Nachweis zurück, wählen Sie im Menü „Zustellung eintragen“ und legen den Scan dazu. Der Tag steht dann auch bei der Ladung, der Pfändung oder dem Arrest.
4. Kam das Dokument nicht an, wählen Sie „Kam nicht an“ und danach einen anderen Weg.

| Weg | Zugestellt am |
|---|---|
| Post mit Zustellungsurkunde | Tag auf der Urkunde |
| Einschreiben mit Rückschein | Tag auf dem Rückschein |
| Einschreiben mit Übergabe | vierter Tag nach der Aufgabe, wenn es nicht später ankam |
| Übergabe durch die Gemeinde, Behörde oder Kanzlei | Tag auf dem Empfangsbekenntnis |
| Öffentliche Zustellung | zwei Wochen nach der Bekanntmachung |

- Den Auftrag und die Urkunde der Post druckt das Programm nicht. Nehmen Sie die amtlichen Vordrucke.
- De-Mail, das Postfach von BundID und das Behördenpostfach mit eBO brauchen einen eigenen Vertrag oder eine Registrierung der Gemeinde. Das Programm sendet dort nicht. Haben Sie selbst gesendet, halten Sie Zugang und Bestätigung mit dem Weg „Elektronisch, außerhalb des Programms gesendet“ fest.

## Tagesabschluss der Gemeindekasse

Der Abschluss vergleicht die Bücher mit Kontoauszug und Barkasse.

1. Öffnen Sie in der [Gemeindekasse](/m/:id/gemeindekasse) den Reiter „Tagesabschluss“ und wählen Sie den Tag.
2. Tragen Sie unter „Auszug oder gezählt“ den Endstand des Kontoauszugs und das gezählte Bargeld ein.
3. Klären Sie jeden Unterschied. Bleibt einer, erklären Sie ihn in der „Bemerkung“.
4. Klicken Sie auf „Tag abschließen“.

„Alles stimmt überein“ trägt überall den Buchbestand ein. Nehmen Sie den Knopf nur, wenn Sie Auszug und Bargeld schon verglichen haben.

Das Protokoll liegt danach unter [Dokumente](/m/:id/dokumente). Zahlungen bis zu diesem Tag lassen sich nicht mehr buchen oder ändern. Wieder öffnen können Sie nur den letzten Tag, mit einem Grund und dem Recht „abschließen“.

## Jahresrechnung lesen

Die Reiter der [Jahresrechnung](/m/:id/jahresrechnung) folgen den amtlichen Mustern. „Ergebnisrechnung“ und „Finanzrechnung“ vergleichen Ansatz und Ist, für die ganze Gemeinde oder ein Produkt. Ein Klick auf eine Zeile zeigt die Konten, „Ausgeben“ erstellt PDF oder Excel. „Produkte“ zeigt die Teilrechnungen.

Unter „Anlagen zum Abschluss“ stehen die Spiegel für Anlagen, Forderungen, Verbindlichkeiten und Eigenkapital. Die „Restlaufzeiten der Kredite“ tragen Sie dort von Hand ein.

Steht über der Finanzrechnung eine Zahlung ohne Platz, klicken Sie auf „Zuordnen“ und wählen ein Konto der Finanzrechnung. Ist die Zahlung schon festgeschrieben, geht das nicht mehr. Buchen Sie sie dann um.

## Haushaltsjahr abschließen

1. Legen Sie in den [Stammdaten](/m/:id/stammdaten) das nächste Haushaltsjahr an.
2. Buchen Sie die Abschreibungen bis Dezember.
3. Schreiben Sie unter [Buchen](/m/:id/buchen) alle Stapel fest.
4. Öffnen Sie in der [Jahresrechnung](/m/:id/jahresrechnung) den Reiter „Jahresabschluss“ und arbeiten Sie die „Prüfungen“ ab. Rote Punkte verhindern den Abschluss, gelbe sehen Sie sich an.
5. Schreiben Sie Anhang und Lagebericht oder Rechenschaftsbericht unter „Texte zum Abschluss“.
6. Laden Sie „Jahresabschluss als PDF“.
7. Klicken Sie auf „Jahr abschließen“. Das geht frühestens am Tag nach dem Jahresende. Sie brauchen dafür beim Jahresabschluss das Recht „abschließen“.
8. In Nordrhein-Westfalen, Niedersachsen, Bayern, Rheinland-Pfalz, Mecklenburg-Vorpommern und Sachsen-Anhalt klicken Sie im neuen Jahr nach dem Ratsbeschluss auf „Beschluss buchen“ und verteilen das Ergebnis auf die Rücklagen. In den anderen Ländern geht das Ergebnis schon beim Vortrag in die Rücklagen oder in den Fehlbetrag, wie es das Land vorschreibt.

### Was das Programm dabei tut

- Der Abschluss trägt die Salden ins neue Jahr vor und sperrt das alte Jahr.
- Schon vorher können Sie mit „Salden vortragen“ arbeiten und den Vortrag beliebig oft auffrischen.
- An Rechnungsprüfung und Aufsicht sendet das Programm nichts.

### Häufige Fehler

- **Aktiva und Passiva sind verschieden.** Meist fehlt ein Teil der Eröffnungsbilanz. Ergänzen Sie ihn im selben Reiter.
- **Anlagenverzeichnis und Konten sind verschieden.** Eine angeordnete Anlage fehlt im Verzeichnis, oder die Abschreibung ist nicht gebucht.
- **„Beschluss buchen“ fehlt.** Der Vortrag aus dem Vorjahr steht noch aus, oder Sie haben keine Anordnungsbefugnis.

## Gesamtabschluss aufstellen

Der [Gesamtabschluss](/m/:id/gesamtabschluss) fasst die Gemeinde mit ihren Gesellschaften, Eigenbetrieben und Verbänden zusammen, in den Zeilen und Posten der Jahresrechnung. Führt die Kanzlei die Bücher eines Trägers als Mandanten, kommen seine Zahlen von dort.

1. Lesen Sie im Reiter „Aufgabenträger“ die Karte „Pflicht und Befreiung“. Sie nennt die Vorschrift Ihres Landes. Kennt das Land feste Grenzen, prüft das Programm sie an beiden Stichtagen.
2. Legen Sie mit „Aufgabenträger“ jeden Träger an: Anteil, Einfluss, Anschaffungskosten und wer ihn hält. Aus dem Einfluss folgt, ob er voll, at equity oder zu Anschaffungskosten zählt. Tragen Sie den Tag der ersten Einbeziehung und stille Reserven ein.
3. Klicken Sie auf „Entscheidung“ und wählen Sie, ob die Kommune den Gesamtabschluss oder den Beteiligungsbericht erstellt.
4. Prüfen Sie im Reiter „Abstimmung“ die Unterschiede zwischen den Büchern und die Karte „Posten der Aufgabenträger in den Zeilen der Kommune“. Mit „Anpassung“ gleichen Sie andere Regeln der Bewertung aus, mit „Bestand“ nehmen Sie Gewinne aus Lieferungen untereinander heraus.
5. Lesen Sie den Reiter „Abschluss“: Ergebnisrechnung, Bilanz, Kapitalflussrechnung nach DRS 21, Eigenkapital und Übersichten. Jede Spalte zeigt einen Schritt der Rechnung.
6. Ergänzen Sie im Reiter „Anhang und Bericht“, was unter „Vor der Endfassung zu klären“ steht. Geben Sie dann die „Endfassung als PDF“ oder Excel aus.

Der Reiter „Beteiligungsbericht“ zeigt zu jeder Beteiligung Zweck, Organe, Zahlen und die Beziehungen zur Gemeinde. Texte und Jahreszahlen tragen Sie beim Träger ein, die Zahlen eines Jahres mit dem Knopf „Angaben“ in seiner Zeile.

### Was das Programm dabei tut

- Es verrechnet den Wert der Anteile mit dem Eigenkapital am Tag der ersten Einbeziehung. Ein Rest wird Firmenwert oder steht als Unterschiedsbetrag auf der Passivseite.
- Es rechnet Forderungen, Schulden, Erträge und Aufwendungen untereinander heraus und zeigt die Anteile anderer Gesellschafter.
- Firmenwert, stille Reserven und Anpassungen schreibt es Jahr für Jahr fort. In Rheinland-Pfalz schreibt es den Firmenwert nicht ab.
- Es bucht nichts, weder bei der Gemeinde noch bei den Trägern.

| Land | Gesamtabschluss | Befreiung |
|---|---|---|
| Nordrhein-Westfalen | Pflicht | zwei von drei Grenzen, § 116a GO NRW |
| Baden-Württemberg | als erweiterter Beteiligungsbericht | nach Bilanzsumme und Krediten |
| Rheinland-Pfalz, Sachsen-Anhalt (ab 2028) | Pflicht | bis 20 Prozent der Bilanzsumme oder der Schulden |
| Niedersachsen | Pflicht | bei untergeordneter Bedeutung, ohne feste Grenze |
| Bayern | Pflicht | keine nach der Größe |
| Mecklenburg-Vorpommern | nur große und kreisfreie Städte | entfällt für die anderen |
| Sachsen | freiwillig | Verzicht der Aufsicht anzeigen |
| Hessen, Brandenburg | nicht verlangt | Beteiligungsbericht genügt |

Mit eigenem Kontenrahmen tragen Sie die Vorschrift Ihres Landes unter „Rechtsgrundlage“ ein. Für Baden-Württemberg, Hessen, Mecklenburg-Vorpommern, Niedersachsen, Rheinland-Pfalz und Sachsen-Anhalt stammt der Wortlaut aus privaten Sammlungen. Vergleichen Sie ihn mit dem Gesetzblatt.

### Häufige Fehler

- **Ein Träger steht nur im Beteiligungsbericht.** Bei „Bücher bei der Kanzlei“ ist kein Mandant gewählt. Der Abschluss braucht einen, auch wenn Sie bei einem Träger at equity nur Eigenkapital und Ergebnis eintragen.
- **Ein Träger soll vorerst nicht dazugehören.** Wählen Sie bei ihm „Nicht einbeziehen“. Das gilt für alle Jahre. Seine Angaben, verknüpften Konten und Anpassungen bleiben gespeichert und gelten wieder, wenn Sie ihn einbeziehen. Verloren gehen sie nur, wenn Sie ihn entfernen oder einen anderen Mandanten wählen.
- **Zahlen für die Befreiung fehlen.** Tragen Sie sie bei „Vorjahr der Kommune eintragen“ und beim Träger unter „Angaben“ ein.
- **Ein Unterschied bleibt in der Abstimmung.** Eine Rechnung ist nur auf einer Seite gebucht, Geld ist unterwegs, oder die Gemeinde hat Umsatzsteuer mitgebucht, die sie nicht abziehen kann.
- **Eine Gesellschaft hält eine andere, und ihr Anteil ändert sich.** Tragen Sie den „Kauf oder Verkauf“ bei beiden ein. Den Anteil der Gemeinde an der unteren rechnet das Programm beim Anlegen aus, spätere Änderungen nicht.

## Betriebe und Steuern der Gemeinde

Die Gemeinde zahlt Körperschaftsteuer nur für ihre Betriebe gewerblicher Art, für jeden mit eigenem Gewinn. Öffnen Sie [Gemeinde](/m/:id/kommunal), Reiter „Betriebe und Steuern“.

1. Klicken Sie unter „Noch nicht beurteilte Erträge“ auf eine Zeile oder auf „Tätigkeit anlegen“. Wählen Sie die Produkte und die Erträge, die der Umsatz sind.
2. Kreuzen Sie an, was zutrifft: öffentliche Gewalt, Vermögensverwaltung, Verpachtung, Wettbewerb. Das Programm sagt, ob die Tätigkeit ein Betrieb gewerblicher Art ist (§ 4 KStG) und ob sie zur Umsatzsteuer gehört (§ 2b UStG).
3. Gilt Ihre Erklärung zum alten Umsatzsteuerrecht noch, schalten Sie sie unten ein. Sie endet mit dem Jahr 2026.

Die Umsatzsteuer steht im nächsten Abschnitt.

**Eigene Bücher für einen Betrieb.** Steuererklärungen und E-Bilanz macht ein eigener Mandant.

1. Legen Sie unter [Mandant anlegen](/mandanten/neu) einen Mandanten mit der Rechtsform „Betrieb gewerblicher Art“ an, mit Bilanz oder mit Einnahmenüberschussrechnung. Tragen Sie den Hebesatz nur ein, wenn der Betrieb Gewinn erzielen soll. Dann gibt es auch eine Gewerbesteuererklärung.
2. Klicken Sie bei der Tätigkeit auf „Bücher“, wählen Sie den Mandanten und das Konto für die Verrechnung mit der Gemeinde.
3. Ordnen Sie jedem Konto der Gemeinde ein Konto des Betriebs zu und klicken Sie auf „Buchungen übernehmen“.
4. Öffnen Sie von dort „Steuererklärungen“ und „E-Bilanz“.

- Sie können beliebig oft übernehmen. Gebucht werden Monatssummen, und nur, was sich geändert hat.
- Eröffnungsbilanz und steuerliche Korrekturen buchen Sie im Mandanten des Betriebs.
- Bei einem Betrieb mit Einnahmenüberschussrechnung kommt nur an, was bezahlt ist. Die Umsatzsteuer zählt dort als Einnahme und Ausgabe.

**Kapitalertragsteuer auf den Gewinn.** Verlässt der Gewinn den Betrieb, fallen 15 Prozent und der Solidaritätszuschlag an (§ 20 Abs. 1 Nr. 10 Buchst. b EStG).

1. Klicken Sie bei der Tätigkeit auf „Steuern“. Wählen Sie unter „Art und Verluste“, ob es ein Regiebetrieb oder ein Eigenbetrieb ist.
2. Tragen Sie unter „Angaben zum Jahr“ ein, was der Rat beschlossen hat: Rücklage, Abführung und den Tag dazu. Bei einem Regiebetrieb muss der Beschluss über die Rücklage bis zum 31. August gefasst sein.
3. Die Karte „Kapitalertragsteuer-Anmeldung“ zeigt Betrag und Frist und unter „So tragen Sie es im ELSTER-Formular ein“ die Felder. Geben Sie die Anmeldung dort selbst ab.
4. Klicken Sie auf „Als angemeldet vermerken“ und „Zahlung anordnen“.

Ohne Bilanz fällt die Steuer erst über 350.000 Euro Umsatz oder 30.000 Euro Gewinn an. Den Bestand der Einlagen führt das Programm mit.

**Dauerverluste.** Macht der Betrieb auf Dauer Verlust, wählen Sie unter „Art und Verluste“ den Grund und schreiben die Prognose auf. Verkehr, Umwelt, Soziales, Kultur, Bildung und Gesundheit sind begünstigt (§ 8 Abs. 7 KStG). Sonst gilt der Verlust als verdeckte Gewinnausschüttung. Die Körperschaftsteuererklärung des Betriebs schlägt ihn dann vor.

### Häufige Fehler

- **„Ein Produkt gehört schon zu den Büchern“ erscheint.** Zwei Betriebe teilen sich ein Produkt. Führen Sie je Betrieb eigene Produkte.
- **Die Ergebnisse in beiden Büchern sind verschieden.** Übernehmen Sie noch einmal. Bleibt der Unterschied, haben Sie im Mandanten des Betriebs selbst gebucht.
- **„Gewinn nach Bilanzgrundsätzen fehlt“ erscheint.** Der Betrieb rechnet nach Einnahmen und Ausgaben, liegt aber über der Grenze. Schätzen Sie den Gewinn, den eine Bilanz zeigen würde.

## Umsatzsteuer der Gemeinde anmelden

Die Gemeinde und alle ihre Betriebe sind zusammen ein Unternehmer. Es gibt eine Voranmeldung und eine Jahreserklärung. Öffnen Sie [Gemeinde](/m/:id/kommunal), Reiter „Umsatzsteuer“.

1. Klicken Sie auf „Umsatzsteuer einrichten“. Wählen Sie Besteuerung, Zeitraum und das Produkt für die Zahlungen an das Finanzamt.
2. Klicken Sie auf „Schlüssel festlegen“ und sagen Sie für jedes Produkt, wie viel Vorsteuer abziehbar ist: ganz, gar nicht oder nach Fläche, Zeit oder Personal (§ 15 Abs. 4 UStG).
3. Wählen Sie in der Anordnung unter „Umsatzsteuer“ den Satz. Das Programm teilt die Steuer ab. Nicht abziehbare Vorsteuer bleibt Aufwand des Produkts und belastet den Haushalt.
4. Geben Sie die [Voranmeldung](/m/:id/umsatzsteuer) ab, wie bei jedem Mandanten.
5. Klicken Sie danach im Reiter „Umsatzsteuer“ beim Zeitraum auf „Verrechnen“ und „Zahlung anordnen“.

- Buchungen in den Büchern eines Betriebs zählen in der Erklärung der Gemeinde mit. Der Betrieb gibt selbst keine ab.
- Nach dem Jahr tragen Sie den endgültigen Anteil ein und klicken auf „Berichtigung buchen“. Der Unterschied steht nur in der Jahreserklärung.
- Bei Anschaffungen mit mehr als 1.000 Euro Vorsteuer merkt sich das Programm den Anteil für die Berichtigung in späteren Jahren (§ 15a UStG).

### Häufige Fehler

- **Eine Rechnung mit Vorsteuer lässt sich nicht anordnen.** Für das Produkt fehlt der Schlüssel.
- **„Tätigkeiten und Buchungen passen nicht zusammen“ erscheint.** Eine Tätigkeit ist steuerpflichtig, aber ihre Erträge sind ohne Steuer gebucht, oder umgekehrt.
- **Für den Betrieb lässt sich keine Voranmeldung erstellen.** Er steht in der Erklärung der Gemeinde, sobald die Umsatzsteuer dort eingerichtet ist.
- **„Ein Betrieb ohne Zugriff“ erscheint, oder das Verrechnen wird abgelehnt.** Ihnen fehlen die Rechte beim Mandanten des Betriebs. Für seine Zahlen brauchen Sie dort Buchführung und Steuern lesen, zum Verrechnen und Übernehmen Buchführung schreiben. Die Summe der gemeinsamen Erklärung sehen Sie trotzdem.
- **Die Besteuerung lässt sich nicht wechseln.** Es gibt noch offene Rechnungen mit Umsatzsteuer. Ihre Steuer würde sonst doppelt oder gar nicht zählen.

## Anlagen und Sonderposten führen

Unter [Vermögen und Gebühren](/m/:id/gemeindevermoegen) steht das Anlagenverzeichnis der Gemeinde.

1. Ordnen Sie den Kauf in der Gemeindekasse auf ein Konto der Klasse 0 an. Er erscheint dann unter „Angeordnet, aber noch nicht im Verzeichnis“.
2. Klicken Sie dort auf „Aufnehmen“. Bestehende Anlagen tragen Sie mit „Anlage erfassen“ ein.
3. Wählen Sie die Art nach der Tabelle und die Nutzungsdauer. Weichen Sie ab, verlangt das Programm eine Begründung für den Anhang.
4. Öffnen Sie die Anlage und tragen Sie Zuwendungen und Beiträge unter „Sonderposten“ ein.
5. Klicken Sie auf „Abschreiben“ und wählen Sie den Monat. Gebucht wird alles, was bis dahin fehlt, auch die Auflösung der Sonderposten.

- Anlagen im Bau schreiben Sie nicht ab. Weitere Rechnungen ergänzen Sie über „Nachträgliche Kosten“. Mit „Fertigstellen“ ziehen sie auf ihr endgültiges Konto um.
- „Abgang eintragen“ bucht Verkauf oder Verschrottung. Gewinn oder Verlust geht in Nordrhein-Westfalen direkt in die allgemeine Rücklage, in den anderen Ländern in das Ergebnis. Den Verkaufspreis legt das Programm als Forderung an.
- Der Reiter „Nutzungsdauern“ zeigt die Tabelle des Landes, wenn es eine gibt. Eine eigene lesen Sie mit „Tabelle einlesen“ als CSV ein.

### Häufige Fehler

- **„Verzeichnis und Konten weichen ab“ erscheint.** Buchen Sie die fehlende Abschreibung oder nehmen Sie die fehlende Anlage auf.
- **Kosten oder Dauer lassen sich nicht ändern.** Für die Anlage ist schon abgeschrieben.
- **Nachträgliche Kosten werden abgelehnt.** Sie gehen nur bei Anlagen im Bau. Erfassen Sie sonst eine eigene Anlage.

## Gebühren kalkulieren

1. Öffnen Sie unter [Vermögen und Gebühren](/m/:id/gemeindevermoegen) den Reiter „Gebührenkalkulation“ und klicken Sie auf „Gebühr kalkulieren“.
2. Wählen Sie Produkt, erstes Jahr und den Zeitraum. Das Land begrenzt ihn: drei Jahre in Nordrhein-Westfalen, Niedersachsen und Brandenburg, vier in Bayern, fünf in Baden-Württemberg und Sachsen.
3. Klicken Sie auf „Laden“. Kosten, Abschreibungen und Mengen kommen aus den Büchern, dem Anlagenverzeichnis und den Objekten des gewählten Jahres.
4. Ergänzen Sie Zinssatz, Anteil der Allgemeinheit und die Über- oder Unterdeckung der Vorjahre.
5. Prüfen Sie den Kasten am Ende. Die Sätze dürfen nicht mehr bringen, als zu decken ist.
6. Speichern Sie. Hat der Rat beschlossen, öffnen Sie die Kalkulation und klicken auf „Sätze übernehmen“. Sie gelten ab dem 1. Januar des ersten Jahres.

Nach dem Jahr zeigt die Kalkulation die Nachkalkulation. „Überdeckung in den Sonderposten einstellen“ bucht einen Überschuss zurück, damit er den Zahlenden zugutekommt. Die Frist dafür steht daneben. Eine Unterdeckung wird nicht gebucht.

### Häufige Fehler

- **Unter „Sätze“ steht nichts.** Das Produkt hat noch keinen Gebührensatz. Legen Sie ihn in der [Veranlagung](/m/:id/abgaben) unter „Hebesätze und Gebühren“ an und laden Sie die Zahlen neu.

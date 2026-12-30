---
group: Steuern und Abschluss
order: 220
pages:
  /m/:id/e-bilanz: e-bilanz-erstellen-und-pruefen
  /m/:id/offenlegung: jahresabschluss-offenlegen
---

# E-Bilanz und Offenlegung

Die E-Bilanz geht an das Finanzamt, die Offenlegung an das Unternehmensregister. Beides setzt einen fertigen [Jahresabschluss](jahresabschluss.md) voraus. Beides sind getrennte Wege, das eine ersetzt das andere nicht.

## Taxonomie laden

Die Taxonomie ist das amtliche Verzeichnis der Bilanzposten. Sie darf nicht mit dem Programm verteilt werden. Deshalb lädt sie jede Kanzlei einmal selbst, danach gilt sie für alle Mandanten.

1. Öffnen Sie [E-Bilanz](/m/:id/e-bilanz). Fehlt die Taxonomie für das Jahr, steht hier nur die Karte zum Laden.
2. Klicken Sie auf „Taxonomie laden“. Das Paket kommt direkt von esteuer.de.
3. Hat der Server keinen Zugang zum Internet, laden Sie das ZIP an einem anderen Rechner. Legen Sie es unverändert in das Feld „ZIP ablegen“.

Das Programm nimmt nur das unveränderte amtliche Paket an. Für ein neues Jahr mit neuer Taxonomie laden Sie noch einmal.

## E-Bilanz erstellen und prüfen

Das Programm ordnet jedes Konto einer Position der Taxonomie zu und prüft Summen und Pflichtfelder. Bei Mandanten mit Einnahmenüberschussrechnung gibt es keine E-Bilanz.

1. Öffnen Sie [E-Bilanz](/m/:id/e-bilanz) und beginnen Sie mit dem Reiter „Prüfung“. Rote Meldungen halten die Übergabe auf, blaue nicht.
2. Folgen Sie dem Knopf an der Meldung. Er führt zu „Angaben“, „Zuordnung“, „Stammdaten“ oder „Gesellschafter“.
3. Wählen Sie unter „Zuordnung“ den Filter „Zu prüfen“. Klicken Sie auf ein Konto mit „fehlt“ oder „nur grob“ und wählen Sie die passende Position.
4. Füllen Sie „Angaben“ aus und klicken Sie auf „Speichern“.
5. Schalten Sie dort „Endgültig“ ein, wenn der Abschluss fertig ist. Voreingestellt ist vorläufig.
6. Prüfen Sie das Ergebnis unter „Vorschau“. „Konten“ zeigt, was in jeder Position steckt.

„Herunterladen“ liefert „Lesefassung (PDF)“ und „XBRL-Datei“.

### Was das Programm dabei tut

- Eine Zuordnung von Hand gilt für alle Jahre des Mandanten. „Automatisch zuordnen“ hebt sie wieder auf.
- Die Gewinn- und Verlustrechnung geht immer nach dem Gesamtkostenverfahren an das Finanzamt, auch wenn der Bericht anders gegliedert ist.
- Unterschiede zwischen Handels- und Steuerbilanz kommen aus den Abschlussbuchungen.
- Für jede Sonder- und Ergänzungsbilanz eines Gesellschafters entsteht ein eigener Datensatz. Der Reiter „Sonderbilanzen“ prüft ihn und legt ihn zu den Übermittlungen.
- Der Anlagenspiegel ist nicht Teil der E-Bilanz.

### Häufige Fehler

- **„Die Eröffnungsbilanz ist nicht gebucht. Bitte zuerst die Salden vortragen.“** Holen Sie den [Saldenvortrag](/m/:id/abschluss/salden) nach.
- **Buchungen gelten nur für die Handels- oder nur für die Steuerbilanz.** Wählen Sie unter „Angaben“ eine andere „Bilanzart“. Die Meldung nennt die möglichen.
- **Die Steuernummer fehlt.** Tragen Sie sie in den [Stammdaten](/m/:id/stammdaten) ein.

## E-Bilanz freigeben und übergeben

Die Seite E-Bilanz sendet selbst nichts. Sie legt die E-Bilanz zu den Übermittlungen, dort wird sie geprüft und gesendet.

1. Schalten Sie „Endgültig“ ein und beheben Sie alle roten Meldungen.
2. Klicken Sie auf „Zur Freigabe“. Der Mandant bekommt die Lesefassung als PDF im Portal.
3. Klicken Sie auf „An ELSTER übergeben“. Die Meldung „Liegt jetzt bei den Übermittlungen“ heißt: vorbereitet, nicht gesendet. Nach einer Anfrage zur Freigabe liegt der Entwurf schon dort.
4. Klicken Sie auf „Zur Übermittlung“ und öffnen Sie den Entwurf des Mandanten.
5. Klicken Sie auf „Prüfen“ und dann auf „Senden“. Die Voraussetzungen stehen unter [Übermitteln mit ELSTER](uebermitteln.md).

Ohne eingerichtetes ERiC kann das Programm die E-Bilanz nicht senden. Das Portal Mein ELSTER hat dafür kein Formular. Laden Sie dann die „XBRL-Datei“ und senden Sie sie mit einer anderen Software, die E-Bilanzen übermittelt. Vermerken Sie die Abgabe danach im Entwurf mit „Von Hand übermittelt“.

### Häufige Fehler

- **„Als vorläufig übergeben?“** Nur ein endgültiger Bericht erfüllt die Abgabepflicht. Brechen Sie ab und schalten Sie unter „Angaben“ „Endgültig“ ein.
- **Nach der Übergabe haben sich Zahlen geändert.** Der Entwurf folgt nicht. Löschen Sie ihn unter [Übermittlungen](/uebermittlungen) mit „Entwurf löschen“ und übergeben Sie neu.
- **Eine abgegebene E-Bilanz ist falsch.** Eine berichtigte Fassung lässt sich von dieser Seite nicht noch einmal übergeben. Laden Sie die „XBRL-Datei“ mit dem passenden „Grund der Übermittlung“ und senden Sie sie mit anderer Software.
- **Oben steht „gesendet“.** Das Programm hat gesendet, aber noch keine Antwort. Schauen Sie unter Übermittlungen nach, ob die E-Bilanz angenommen ist.

## Jahresabschluss offenlegen

Kapitalgesellschaften, Genossenschaften und Gesellschaften ohne natürliche Person als Vollhafter müssen offenlegen (§ 325 HGB). Bei anderen Mandanten steht „Keine Offenlegung nötig“ mit dem Grund für ihre Rechtsform. Die Einreichung machen Sie selbst auf der Publikations-Plattform. Das Programm liefert Werte und Texte und überwacht die Frist.

1. Öffnen Sie [Offenlegung](/m/:id/offenlegung) und tragen Sie „Festgestellt am“ ein.
2. Wählen Sie bei Kleinstkapitalgesellschaften und Kleinstgenossenschaften „Hinterlegen“ oder „Veröffentlichen“. Alle anderen müssen veröffentlichen.
3. Melden Sie sich auf publikations-plattform.de an und legen Sie dort den Auftrag an.
4. Übertragen Sie die Beträge aus „Werte für das Webformular“. Ein Klick auf einen Betrag kopiert ihn.
5. Übertragen Sie die Texte aus „Texte“ mit „Kopieren“.
6. Tragen Sie nach dem Absenden „Eingereicht am“ und „Auftragsnummer“ ein.
7. Tragen Sie nach der Bestätigung den Tag der Veröffentlichung oder Hinterlegung ein. Hängen Sie die Bestätigung an.
8. Klicken Sie auf „Speichern“. „Offengelegte Fassung ablegen“ speichert das PDF bei den Dokumenten.

Gilt das [Publizitätsgesetz](jahresabschluss.md#publizitaetsgesetz-pruefen), legen auch sehr große Kaufleute, Vereine, Stiftungen und Betriebe offen. Einzelkaufleute und Personengesellschaften dürfen statt der Gewinn- und Verlustrechnung eine Anlage zur Bilanz einreichen (§ 9 Abs. 2 PublG).

Rechts stehen Frist, Gebühr und Ordnungsgeld für die Größenklasse. „Dateien“ liefert Bilanz und Texte als XHTML und die Zahlen als CSV.

### Was das Programm dabei tut

- Posten und Texte sind schon so gekürzt, wie es die Größenklasse erlaubt.
- Erst der Tag der Veröffentlichung oder Hinterlegung erledigt die Frist. Das Einreichdatum allein reicht nicht.
- Es sendet nichts an das Unternehmensregister.

### Häufige Fehler

- **„In den Texten fehlen Angaben“.** Füllen Sie die Lücken unter [Bericht und Anhang](/m/:id/abschluss/bericht). Hier lassen sich Texte nicht ändern.
- **„Offengelegte Fassung ablegen“ ist grau.** Tragen Sie „Festgestellt am“ ein und speichern Sie zuerst.
- **Die Größenklasse stimmt nicht.** Prüfen Sie sie im [Jahresabschluss](/m/:id/abschluss) unter „Größenklasse“.

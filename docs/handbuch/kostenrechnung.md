---
group: Auswertung und Beratung
order: 410
pages:
  /m/:id/kostenstellen: kostenstelle-anlegen-und-auswerten
  /m/:id/bab: betriebsabrechnungsbogen-lesen
  /m/:id/kostentraeger: deckungsbeitrag-und-projekte-auswerten
---

# Kostenrechnung

Die Kostenrechnung zeigt, wo Kosten entstehen und was ein Auftrag übrig lässt. Kostenstellen stehen für Orte im Betrieb, Kostenträger für Aufträge, Projekte oder Produkte. Die Zahlen kommen aus den Buchungen, eine zweite Erfassung ist nicht nötig.

## Kostenstelle anlegen und auswerten

1. Öffnen Sie [Kostenstellen](/m/:id/kostenstellen) und klicken Sie auf „Kostenstelle anlegen“.
2. Geben Sie Nummer und Bezeichnung ein. Die Nummer ist später fest und darf keine Leerzeichen haben.
3. Wählen Sie den „Bereich“. Er entscheidet, in welchen Zuschlagssatz die Kosten eingehen. „Allgemein (wird umgelegt)“ gilt für Gebäude oder Fuhrpark.
4. Tragen Sie Fläche und Mitarbeiter ein, wenn Sie danach umlegen wollen.
5. Speichern Sie. Die Nummer steht jetzt beim [Buchen](/m/:id/buchen) zur Auswahl.

Klicken Sie in der Liste auf eine Kostenstelle. „Kostenstellenblatt“ zeigt Ist, Plan, Vorjahr und Umlagen. Unter „Buchungen“ sehen Sie jede Buchung und ändern mit einem Klick die Zuordnung. Mit „Übergeordnet“ bauen Sie bis zu fünf Ebenen. Eine obere Kostenstelle enthält alle darunter.

### Häufige Fehler
- **Eine Kostenstelle trägt den Hinweis „Nicht angelegt“.** Jemand hat auf eine Nummer gebucht, die es nicht gibt. Legen Sie sie an oder ordnen Sie die Buchung um.
- **Das Löschen wird abgelehnt.** Auf die Nummer ist gebucht oder etwas ist ihr untergeordnet. Schalten Sie in den Stammdaten „Aktiv“ aus. Sie fehlt dann in der Auswahl beim Buchen.

## Buchungen ohne Kostenstelle zuordnen

1. Öffnen Sie [Kostenstellen](/m/:id/kostenstellen) und dort „Ohne Kostenstelle“.
2. Wählen Sie die Buchungen aus.
3. Wählen Sie rechts eine Kostenstelle oder einen Verteilungsschlüssel und klicken Sie auf „Zuordnen“.
4. Soll eine Buchung auf mehrere Stellen gehen, klicken Sie auf „Aufteilen“. Die Anteile müssen zusammen 100 % ergeben.

Für Konten, die immer gleich zugeordnet werden, legen Sie unter „Regeln“ eine Kostenstelle oder einen Schlüssel fest. Neue Buchungen folgen der Regel von selbst. Für vorhandene Buchungen klicken Sie auf „Regeln anwenden“.

### Was das Programm dabei tut
- Eine offene Buchung mit nur einem Ziel ändert es direkt.
- Eine festgeschriebene oder aufgeteilte Buchung bleibt, wie sie ist. Die Zuordnung gilt nur in der Kostenrechnung und steht im Protokoll.

### Häufige Fehler
- **Material fehlt in der Liste.** Material gehört direkt zum Kostenträger, nicht zur Kostenstelle. Sie finden es unter [Kostenträger](/m/:id/kostentraeger).
- **Ein Schlüssel hat keine Werte.** Tragen Sie die Mengen unter BAB und Umlagen ein oder Fläche und Mitarbeiter bei den Kostenstellen.

## Kosten planen

1. Klicken Sie auf eine Kostenstelle und öffnen Sie den Plan des Jahres.
2. Tragen Sie je Kostenart den Betrag für das Jahr ein und klicken Sie auf „Plan speichern“.

Das Programm verteilt den Betrag gleichmäßig auf die Monate. „Plan aus dem Vorjahr“ im Menü „Mehr“ übernimmt die Werte des Vorjahres mit einer Veränderung in Prozent. Ein vorhandener Plan des Jahres wird dabei für alle Kostenstellen ersetzt. Dasselbe gibt es für [Kostenträger](/m/:id/kostentraeger).

## Kalkulatorische Kosten buchen

Unternehmerlohn, Zinsen auf eigenes Kapital oder Miete für eigene Räume stehen nicht in der Buchführung, gehören aber in die Kalkulation.

1. Öffnen Sie [Kostenstellen](/m/:id/kostenstellen) und dort „Kalkulatorische Kosten“.
2. Klicken Sie auf „Anlegen“. Wählen Sie Art, Betrag, Kostenstelle und Beginn. Bei Zinsen übernehmen Sie das Kapital auf Wunsch aus der Bilanz.
3. Wählen Sie oben den Monat oder das Jahr und klicken Sie auf den Knopf zum Buchen.

### Was das Programm dabei tut
- Es bucht je Monat in ein eigenes Buch. Handelsbilanz, Steuerbilanz und BWA ändern sich nicht.
- Kalkulatorische Abschreibungen ersetzen in der Kostenrechnung die gebuchten.
- Schon gebuchte Monate lässt es aus. „Zurücknehmen“ löscht offene Buchungen und storniert festgeschriebene.

### Häufige Fehler
- **Monate in der Zukunft sind schon gebucht.** Oben war das ganze Jahr gewählt. Wählen Sie den Monat und nehmen Sie ihn zurück.
- **Ein Eintrag lässt sich nicht löschen.** Es gibt schon Buchungen dazu. Tragen Sie ein Ende ein oder schalten Sie „Wird gebucht“ aus.

## Kosten umlegen

Umlagen verteilen die Kosten allgemeiner Kostenstellen auf die Stellen, die sie nutzen.

1. Öffnen Sie [BAB und Umlagen](/m/:id/bab) und dort „Umlagen und Schlüssel“.
2. Klicken Sie auf „Schlüssel anlegen“. Verteilt wird nach festen Anteilen, eingetragenen oder gebuchten Mengen, Fläche, Mitarbeitern oder Kosten.
3. Klicken Sie auf „Umlage anlegen“. Wählen Sie die Kostenstelle, das Verfahren, den Schlüssel und die Reihenfolge.
4. Klicken Sie beim Umlagelauf auf den Monat und prüfen Sie Vorher und Nachher.
5. Legen Sie den Monat um. Sind frühere Monate offen, bietet das Programm an, alle auf einmal umzulegen.

### Was das Programm dabei tut
- Es legt in der angegebenen Reihenfolge um. Eine Stelle mit „Alles umlegen“ steht danach auf null und bekommt nichts mehr.
- Es bucht nichts in der Buchführung. Die Umlage gilt nur in der Kostenrechnung.

### Häufige Fehler
- **Ein Monat zeigt „Neu umlegen“.** Nach dem Lauf wurde noch gebucht oder zugeordnet. Klicken Sie auf den Monat und legen Sie neu um.
- **Der Lauf meldet, dass eine Kostenstelle schon abgerechnet ist.** Sie hat in einer früheren Umlage schon alles abgegeben. Ändern Sie die Reihenfolge.
- **Der Schlüssel hat keinen Empfänger.** Alle Empfänger sind schon abgerechnet oder haben keine Menge. Prüfen Sie den Schlüssel.

## Betriebsabrechnungsbogen lesen

1. Öffnen Sie [BAB und Umlagen](/m/:id/bab). Die Zeilen sind Kostenarten, die Spalten Kostenstellen.
2. Wechseln Sie zu „Konten“, um die einzelnen Konten zu sehen. Ein Klick auf eine Zahl zeigt die Buchungen.
3. Prüfen Sie die Spalte „Ohne Kostenstelle“. Dort sollte nichts stehen.
4. Lesen Sie unten die Zuschlagssätze für Material, Fertigung, Verwaltung und Vertrieb.
5. Klicken Sie auf „Für Kalkulation übernehmen“, wenn die Sätze stimmen. Erst dann rechnen Kalkulation und Projekte damit.

Bei vielen Kostenstellen fassen Sie die Spalten über „Alle Kostenstellen“ bis zu einer Ebene zusammen. „Abstimmung mit der BWA“ erklärt den Unterschied zu den Kosten der BWA. „Ausgeben“ erstellt PDF oder Excel.

### Häufige Fehler
- **Die Zuschlagssätze sind zu niedrig.** Es fehlen Umlagen. Der Hinweis oben nennt, wie viele Monate umgelegt sind.
- **Für die Fertigung fehlt der Satz.** Es sind keine Fertigungslöhne gebucht. Unter „Einstellungen“ legen Sie fest, welche Lohnkonten dazu zählen.
- **Kosten gehen in keinen Satz ein.** Die Kostenstelle hat keinen Bereich. Tragen Sie ihn in ihren Stammdaten ein.

## Eigene Gliederung für den BAB anlegen

1. Klicken Sie im Bogen auf „Vorlage“ und wählen Sie „Neu anlegen“. Die Vorlage beginnt mit der üblichen Gliederung.
2. Passen Sie Zeilen und Spalten an. Eine Zeile fasst Kostenarten oder Konten zusammen, eine Spalte Kostenstellen.
3. Entscheiden Sie bei der Umlage zwischen den monatlichen Läufen und einer eigenen Umlage der Vorlage.
4. Legen Sie die Zuschlagssätze und ihre Basis fest. Speichern Sie.

Die Gliederung wählen Sie danach im Feld daneben. „Als Vorgabe verwenden“ öffnet den Bogen immer damit. „Zu anderen Mandanten übertragen“ kopiert die Vorlage. Neue Schlüssel kommen dort ohne Mengen an, tragen Sie sie nach.

Konten und Kostenstellen, die in der Vorlage fehlen, zeigt der Bogen gesammelt an. So geht kein Betrag verloren.

## Deckungsbeitrag und Projekte auswerten

1. Öffnen Sie [Kostenträger](/m/:id/kostentraeger) und klicken Sie auf „Kostenträger anlegen“.
2. Geben Sie Nummer, Bezeichnung, Kunde, geplanten Erlös und geplante Kosten ein.
3. Buchen Sie Erlöse, Material und Löhne mit dieser Nummer. Was fehlt, ordnen Sie unter „Ohne Kostenträger“ zu.
4. Lesen Sie unter „Deckungsbeitrag“, was jeder Kostenträger im Zeitraum übrig lässt.
5. Öffnen Sie „Projekte“ für das Ergebnis über alle Jahre. „Vom Plan“ zeigt, wie viel der geplanten Kosten schon verbraucht ist.

| Stufe | Was abgezogen ist |
|---|---|
| Deckungsbeitrag I | Material |
| Deckungsbeitrag II | zusätzlich Löhne auf dem Kostenträger |
| Deckungsbeitrag III | zusätzlich alle weiteren direkten Kosten |

### Häufige Fehler
- **Ein Projekt sieht zu gut aus.** Ohne Zuschlagssätze fehlen die Gemeinkosten. Übernehmen Sie die Sätze zuerst im [BAB](/m/:id/bab).
- **Projekte und Deckungsbeitrag zeigen verschiedene Zahlen.** Projekte zählen alle Jahre und die Gemeinkosten. Der Deckungsbeitrag zählt nur den gewählten Zeitraum und nur direkte Kosten.

## Preis kalkulieren

1. Öffnen Sie [Kostenträger](/m/:id/kostentraeger), dort „Kalkulation“, und klicken Sie auf „Kalkulation anlegen“.
2. Tragen Sie Material mit Menge und Preis ein, darunter die Stunden mit Lohn je Stunde.
3. Prüfen Sie die Zuschläge. „Sätze aus dem BAB“ holt die übernommenen Sätze.
4. Ergänzen Sie Gewinn, Skonto, Provision und Rabatt. Rechts steht der Weg bis zum Listenpreis.
5. Klicken Sie auf „Speichern“.

Eine gespeicherte Kalkulation behält ihre Sätze. Ändert sich der BAB, klicken Sie erneut auf „Sätze aus dem BAB“. Der Preis geht nicht von selbst in die Artikel über. Tragen Sie ihn unter [Artikel und Leistungen](/m/:id/auftrag/artikel) ein.

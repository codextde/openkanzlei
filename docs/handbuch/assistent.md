---
group: Kanzlei
order: 540
pages:
  /m/:id/fragen: fragen-zu-den-zahlen-eines-mandanten-stellen
  /m/:id/briefe: brief-entwerfen-und-ablegen
  /verwaltung/ki: ki-einrichten
  /hilfe:
  /hilfe/:kapitel:
  /ich/hilfe:
  /ich/hilfe/:kapitel:
---

# Hilfe, Fragen und Briefe

Dieses Kapitel erklärt die Hilfe, die Antworten der KI und die Seite Briefe. Die Hilfe und die Briefe arbeiten ohne KI. Für Antworten auf Fragen braucht es ein KI-Modell, das die Administration einrichtet.

## Hilfe zu einer Seite öffnen

Drücken Sie **F1** oder klicken Sie unten in der Seitenleiste auf „Hilfe“. Am Telefon steht der Knopf oben rechts. Es öffnet sich das Kapitel zur Seite, an der Stelle, die am besten passt. Die Hilfe bleibt offen, während Sie weiterarbeiten.

1. Geben Sie oben ein Stichwort oder eine Frage ein, zum Beispiel: Skonto falsch gebucht.
2. Die passenden Stellen erscheinen beim Tippen. Ein Klick öffnet die Stelle.
3. Ist ein KI-Modell eingerichtet, schreibt **Enter** eine Antwort aus dem Handbuch. Darunter stehen die Stellen, aus denen sie kommt.

„Ganzes Handbuch“ zeigt alle Kapitel. Dort finden Sie „Kapitel drucken“ und „Alles als PDF“.

### Was das Programm dabei tut

- Die Suche läuft auf Ihrem Server. Dabei wird nichts gesendet.
- Bei einer Antwort gehen Ihre Frage und Auszüge aus dem Handbuch an das Modell. Zahlen und Belege von Mandanten sind nicht dabei.

### Häufige Fehler

- **Die Antwort sagt, dazu stehe nichts im Handbuch.** Nehmen Sie das Wort, das im Menü steht. Fragen zu Beträgen beantwortet die Hilfe nicht. Dafür gibt es beim Mandanten die Seite [Fragen](/m/:id/fragen).

## Fragen zu den Zahlen eines Mandanten stellen

Auf der Seite [Fragen](/m/:id/fragen) antwortet die KI aus der Buchführung und den Belegen des Mandanten. Hat die Kanzlei [Gesetze und Urteile](gesetze.md) geladen, liest sie auch dort nach. Sie kann nur lesen. Buchen, ändern und verschicken kann sie nicht.

1. Schreiben Sie die Frage in das Feld unten. **Enter** schickt sie ab.
2. Soll es um ein bestimmtes Schreiben gehen, klicken Sie auf das Blatt neben dem Feld und wählen das Dokument.
3. Prüfen Sie die Antwort. Die Verweise darin öffnen Konto, Buchung, Beleg, Vorschrift oder Entscheidung. Eine Vorschrift ohne Verweis hat die KI nicht nachgelesen. Fragen Sie nach einem früheren Jahr, liest sie die Fassung dieses Jahres. Fehlt sie der Kanzlei, steht das in der Antwort. Eine Anmerkung aus dem [Kanzleikommentar](gesetze.md#kanzleikommentar-schreiben) nennt sie mit Namen und Datum als Meinung der Kanzlei. Verlagswerke liest sie nur, wenn die Kanzlei sie [freigegeben](gesetze.md#verlagswerke-hochladen) hat.
4. „Als Notiz ablegen“ speichert die Antwort als PDF im Ordner „Notizen“ der [Dokumente](/m/:id/dokumente). Der Mandant sieht sie nicht.
5. „Als Brief weiterschreiben“ legt einen Entwurf an und öffnet ihn unter [Briefe](/m/:id/briefe).

### Was das Programm dabei tut

- Die KI sieht nur, was Sie selbst sehen dürfen. Ohne Recht auf Lohn kommen auch keine Lohnunterlagen in die Antwort.
- Unter dem Feld steht, an welches Modell gesendet wird und ob Namen ersetzt werden. „Nachgesehen“ zeigt, welche Konten und Dokumente gelesen wurden.
- Gespräche sehen nur Sie. Löschen Sie eines mit dem Papierkorb oben.

### Häufige Fehler

- **„Es ist kein KI-Anbieter eingerichtet.“** Das macht die Administration unter [KI](/verwaltung/ki).
- **Die KI ist für den Mandanten nicht freigegeben.** Jeder Mandant wird einzeln freigegeben, auch das unter KI.
- **Die Antwort nennt eine falsche Zahl.** Antworten können falsch sein. Öffnen Sie den Verweis und vergleichen Sie, bevor Sie etwas weitergeben.

## Eigene Assistenten anlegen und starten

Eine Anweisung, die Sie oft brauchen, speichern Sie als Assistenten. Ein Beispiel ist der Monatsbrief zur BWA. Sie finden sie auf der Seite [Fragen](/m/:id/fragen) im Reiter „Eigene Assistenten“.

1. Klicken Sie auf „Assistent anlegen“ und geben Sie einen Namen ein.
2. Schreiben Sie unter „Anweisung“, was entstehen soll: für wen, wie lang, in welchem Ton.
3. Legen Sie unter „Felder beim Start“ an, was sich jedes Mal ändert, zum Beispiel Monat oder Dokument. Im Text setzen Sie ein Feld mit geschweiften Klammern ein, zum Beispiel {Monat}.
4. Wählen Sie unter „Darf nachsehen in“ die Quellen.
5. Schalten Sie „Das Ergebnis ist ein Brief“ ein, wenn Betreff, Anrede und Gruß dazugehören.
6. „Für die ganze Kanzlei“ gibt ihn allen Kollegen. Speichern Sie.

Zum Benutzen öffnen Sie einen Mandanten und klicken auf „Starten“. Das Ergebnis erscheint als Gespräch. Sie können nachfragen, es als Notiz ablegen oder als Brief weiterschreiben.

### Was das Programm dabei tut

- Es zählt immer das Recht der Person, die startet. Wer einen Assistenten teilt, teilt damit keine Daten.
- Kollegen können geteilte Assistenten starten und kopieren. Ändern und löschen können nur Sie und die Kanzleileitung.

### Häufige Fehler

- **In der Anweisung steht ein Feld, das es nicht gibt.** Der Name in den Klammern muss genau so heißen wie das Feld.
- **„Starten“ ist grau.** Es ist kein Modell eingerichtet oder der Mandant ist nicht freigegeben. Der Hinweis über der Liste nennt den Grund.

## Brief entwerfen und ablegen

Auf der Seite [Briefe](/m/:id/briefe) schreiben Sie auf dem Briefbogen der Kanzlei. Das geht mit und ohne KI. Rechts steht der fertige Brief.

1. Wählen Sie „An den Mandanten“ oder „An das Finanzamt“. Die Anschrift kommt aus den Stammdaten.
2. Mit KI: Beschreiben Sie unter „Worum geht es?“ den Anlass und klicken Sie auf „Entwurf schreiben“.
3. Ergänzen Sie Betreff und Text. Lücken stehen in eckigen Klammern.
4. „Entwurf speichern“ hebt den Brief für später auf. Alle Kollegen mit Recht auf Belege sehen ihn.
5. „In die Akte legen“ erstellt das PDF unter [Dokumente](/m/:id/dokumente). Mit „Für den Mandanten freigeben“ sieht ihn auch der Mandant.

### Was das Programm dabei tut

- Verschickt wird nichts. Drucken Sie den Brief oder geben Sie ihn für den Mandanten frei.
- Beim Ablegen verschwindet der Entwurf.

### Häufige Fehler

- **„Im Brief ist noch eine Lücke“.** Ersetzen Sie jede Stelle in eckigen Klammern. Vorher legt das Programm den Brief nicht ab.

## Akte zusammenfassen, Fristen suchen, Schreiben entwerfen

Für Kanzleien mit [Rechtsberatung](rechtsberatung.md). Jede [Akte](/akten/:id) hat den Reiter „Assistent“. Fristen sucht er auch ohne KI, nach festen Regeln. Für Zusammenfassung und Entwürfe braucht es ein Modell.

**Fristen suchen**

1. Legen Sie Schreiben des Gerichts oder der Gegenseite in die Akte. Klicken Sie im Reiter „Assistent“ auf „Dokumente durchsuchen“.
2. Lesen Sie jeden Vorschlag mit der Stelle, aus der er kommt. Der Name des Dokuments öffnet das Schreiben.
3. Klicken Sie auf „Prüfen und eintragen“. Bei Fristen ab Zustellung tragen Sie den Tag aus dem Empfangsbekenntnis oder von der Zustellungsurkunde ein.
4. Prüfen Sie „Letzter Tag“ und die zuständige Person. Klicken Sie auf „Eintragen“.

**Zusammenfassen:** „Akte zusammenfassen“ schreibt eine Seite: worum es geht, was streitig ist, was ansteht und was fehlt. „Als Vermerk übernehmen“ stellt den Text in den Verlauf der Akte.

**Schreiben entwerfen**

1. Klicken Sie auf „Schreiben beginnen“ und wählen Sie den Empfänger.
2. Haken Sie Bausteine an. Oben stehen Ihre eigenen, darunter fertige Schreiben. Sie kommen in der Reihenfolge in den Brief, in der Sie sie anhaken.
3. Ergänzen Sie unter „Was soll hinein?“, was der Brief sagen soll. Wählen Sie Dokumente, die dazugehören.
4. Klicken Sie auf „Entwurf schreiben“. Ohne KI heißt der Knopf „Bausteine einsetzen“, dann stehen die Texte ohne Änderung untereinander.
5. Lesen Sie den Text und füllen Sie die Lücken in eckigen Klammern. „PDF erstellen“ legt das Schreiben in die Akte.

### Was das Programm dabei tut

- Ohne Ihr Eintragen steht nichts im Fristenbuch. Das Ende gesetzlicher Fristen rechnet das Programm aus, nie die KI.
- Einen Vorschlag der KI zeigt es nur, wenn Zitat und Tag so im Dokument stehen. Was die festen Regeln finden, bleibt immer in der Liste.
- Eigene Schreiben durchsucht es nicht. Die Fristen darin gelten für andere.

### Häufige Fehler

- **Eine Frist fehlt in der Liste.** Die Suche ersetzt das Lesen nicht. Unter der Überschrift steht, welche Dokumente nicht lesbar waren, zum Beispiel Word und Excel.
- **„Akten der Rechtsberatung“ ist aus.** Die Administration schaltet es unter [KI](/verwaltung/ki) ein und gibt den Mandanten frei. Klären Sie vorher § 43e BRAO.
- **Ein Diktat lässt sich nicht abschreiben.** Eine Aufnahme lässt sich nicht mit Platzhaltern versehen. Werden Namen ersetzt, geht sie nur an ein Modell im eigenen Netz.

## KI einrichten

Diese Seite sieht nur die Administration. Ohne Einrichtung ist die KI aus und es werden keine Daten gesendet. Klären Sie vorher den Vertrag zur Auftragsverarbeitung und die Verschwiegenheit (§ 62a StBerG, § 203 StGB). Den Vertrag schließt die Kanzlei selbst mit dem Anbieter.

1. Öffnen Sie [KI](/verwaltung/ki) und schalten Sie „KI verwenden“ ein.
2. Wählen Sie „Anthropic“ oder „Eigener oder anderer Server“. Ein eigener Server läuft im Haus, zum Beispiel mit Ollama.
3. Tragen Sie Modell und Schlüssel ein. Der Schlüssel wird verschlüsselt gespeichert und nie wieder angezeigt.
4. Lassen Sie „Vor dem Senden ersetzen“ an, wenn das Modell nicht im eigenen Netz läuft.
5. Wählen Sie unter „Wofür“ die Aufgaben und speichern Sie.
6. Klicken Sie auf „Verbindung testen“. Dabei gehen keine Daten von Mandanten hinaus.
7. Markieren Sie Mandanten in der Liste und klicken Sie auf „Freigeben“.

### Was das Programm dabei tut

- „Welche Daten das Haus verlassen“ nennt genau, was an welche Adresse geht.
- Mit dem Ersetzen werden Namen und Anschriften aus den Stammdaten, IBAN, Steuernummern, Sozialversicherungsnummern, Geburtstage, Telefon und E-Mail zu Platzhaltern. In der Antwort stehen wieder die echten Angaben.
- „Ersetzen ausprobieren“ zeigt, wie ein Text hinausginge. Dabei wird nichts gesendet.
- „Was zuletzt gesendet wurde“ nennt jede Anfrage mit Zeit, Person, Mandant und Modell. Der Inhalt wird nicht aufgehoben.

### Häufige Fehler

- **Ein Name bleibt lesbar.** Ersetzt wird nur, was in den Stammdaten steht oder an seiner Form zu erkennen ist. Tragen Sie die Person als Kontakt ein oder lassen Sie den Mandanten gesperrt.
- **Belege werden schlechter gelesen als vorher.** Beim Ersetzen geht nur der erkannte Text hinaus, nie das Bild. Mit einem Modell im eigenen Netz können Sie das Ersetzen ausschalten.
- **Der Schlüssel wird nicht angenommen.** Er gehört zu der Adresse, für die er eingegeben wurde. Nach einem Wechsel der Adresse geben Sie ihn neu ein.

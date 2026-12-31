---
group: Verwaltung
order: 610
pages:
  /verwaltung/personen: zugang-anlegen-und-rechte-vergeben
  /verwaltung/kanzlei: kanzleidaten-und-briefbogen-eintragen
  /verwaltung/email: e-mail-versand-einrichten
  /verwaltung/schnittstellen: andere-programme-anbinden
  /verwaltung/protokoll: protokoll-lesen
  /verwaltung/datenschutz: daten-loeschen-und-auskunft-geben
  /verwaltung/status: systemstatus-pruefen
---

# Verwaltung

Hier richten Sie das Programm für die ganze Kanzlei ein: Personen, Rechte, Briefkopf, E-Mail und Datenschutz. Die Seiten sehen nur Personen mit der Rolle Administration. Die [Sicherung](sicherung.md) hat ein eigenes Kapitel.

## Zugang anlegen und Rechte vergeben

Jede Person bekommt einen eigenen Zugang, auch Mandanten und ihre Beschäftigten.

1. Öffnen Sie [Personen und Rechte](/verwaltung/personen) und klicken Sie auf „Zugang anlegen“.
2. Wählen Sie „Kanzlei“, „Mandant“ oder „Beschäftigte eines Mandanten“. Tragen Sie Name und E-Mail ein.
3. Wählen Sie bei der Kanzlei die „Rolle“ und darunter die Rechte. Eine „Vorlage“ füllt sie passend aus, zum Beispiel für Buchhaltung oder Sekretariat.
4. Lassen Sie „Alle Mandanten“ eingeschaltet oder nennen Sie die Mandanten einzeln.
5. Klicken Sie auf „Anlegen und einladen“. Geben Sie den Link weiter oder schicken Sie ihn per E-Mail.

| Rolle | Darf |
|---|---|
| „Mitarbeit, Rechte wie unten“ | Nur, was Sie je Bereich ankreuzen |
| „Kanzleileitung, darf alles bei allen Mandanten“ | Alles außer der Verwaltung |
| „Administration, zusätzlich diese Verwaltung“ | Alles |

Je Bereich gibt es vier Stufen: kein Zugriff, lesen, bearbeiten, abschließen. Abschließen heißt festschreiben, an Behörden senden und Lohn abrechnen.

### Häufige Fehler
- **Der Link ist abgelaufen.** Er gilt 14 Tage und nur einmal. Öffnen Sie die Person und klicken Sie auf „Neuer Einladungslink“.
- **Der Link lässt sich nicht per E-Mail schicken.** Es ist noch kein Postausgang eingerichtet. Geben Sie den Link auf einem anderen sicheren Weg weiter.
- **„Den eigenen Zugang kann man nicht herabstufen.“** Das muss eine andere Person mit der Rolle Administration tun.

## Rechte für einzelne Mandanten ändern

1. Öffnen Sie die Person unter [Personen und Rechte](/verwaltung/personen).
2. Klicken Sie auf „Mandant hinzufügen“, falls der Mandant noch nicht in der Liste steht.
3. Klicken Sie beim Mandanten auf „Abweichende Rechte“ und wählen Sie die Stufe je Bereich.

Was Sie dort wählen, ersetzt das allgemeine Recht für diesen Bereich. So sperren Sie zum Beispiel den Lohn eines einzelnen Mandanten.

## Rechte für eine Gruppe von Mandanten vergeben

Betreut ein Team immer dieselben Mandanten, geben Sie die Rechte einmal für alle.

1. Öffnen Sie [Personen und Rechte](/verwaltung/personen), Ansicht „Mandantengruppen“.
2. Klicken Sie auf „Gruppe anlegen“ und geben Sie ihr einen Namen.
3. Wählen Sie die Mandanten und die Personen. Legen Sie je Person die Rechte fest.

Kommt ein Mandant in die Gruppe, gelten die Rechte dort sofort. Ist jemand in zwei Gruppen, zählt bei gemeinsamen Mandanten das stärkere Recht. Was Sie bei einer Person für einen einzelnen Mandanten eintragen, geht vor.

## Standorte trennen

Mehrere Standorte oder Gesellschaften können in einer Installation arbeiten, ohne einander zu sehen. Ohne Standort bleibt alles, wie es ist.

1. Öffnen Sie [Personen und Rechte](/verwaltung/personen), Ansicht „Standorte“, und klicken Sie auf „Standort anlegen“.
2. Ordnen Sie dem Standort Mandanten und Personen zu. Mit einer Gemeinde kommen die Mandanten ihrer Betriebe mit, einzeln lassen sie sich nicht verschieben.
3. Geben Sie einer Person des Standorts die Rolle Administration. Sie verwaltet dann nur die Personen und Mandanten dieses Standorts.

Wer zu einem Standort gehört, sieht die Mandanten, Personen, Aufgaben, Auswertungen und das Protokoll der anderen nicht, auch nicht in der Suche. Wer keinem Standort zugeordnet ist, arbeitet für die ganze Kanzlei. Am Standort steht eine solche Person erst in den Listen, wenn sie dort einen Mandanten betreut. Ihre Abwesenheiten, Stunden und freien Termine bleiben dort auch dann verborgen. Briefkopf, Postausgang, Sicherung und Honorarregeln gelten für alle Standorte gemeinsam.

## Zugänge für Mandanten und Beschäftigte

Bei Mandanten kommen zwei Schalter dazu. „Darf freigeben“ erlaubt Freigaben für Steuererklärungen, Abschlüsse und Zahlungen. „Verwaltet die Zugänge des Unternehmens“ erlaubt, Kolleginnen und Kollegen einzuladen und ihnen Rechte zu geben, höchstens die eigenen. Wie viele Zugänge der Mandant haben darf, stellen Sie in seinen [Stammdaten](/m/:id/stammdaten) ein. Was der Mandant damit tun kann, steht unter [Mit Mandanten zusammenarbeiten](portal.md).

Beschäftigte sehen nur sich selbst, zum Beispiel ihre Lohnabrechnungen und ihren Urlaub. Legen Sie diesen Zugang am besten in der Personalakte an. Dann ist er gleich mit der richtigen Person verbunden, siehe [Personal verwalten](personal.md).

## Zugang sperren oder Passwort erneuern

Öffnen Sie die Person unter [Personen und Rechte](/verwaltung/personen). Dort stehen diese Möglichkeiten:

| Schaltfläche | Wofür |
|---|---|
| „Link für neues Passwort“ | Jemand hat das Passwort vergessen. |
| „Zweiten Faktor entfernen“ | Das Telefon ist verloren. Authenticator-App und alle Passkeys gelten dann nicht mehr. Prüfen Sie erst, ob wirklich die Person selbst fragt. |
| „Überall abmelden“ | Ein Gerät ist weg oder wurde fremd benutzt. |
| „Passwort sperren“ | Jemand Fremdes war im Zugang. Passwort, Passkeys, Sitzungen und API-Schlüssel gelten sofort nicht mehr. |
| „Zugang sperren“ | Jemand verlässt die Kanzlei oder den Mandanten. |

Einen Zugang löschen können Sie nicht. Gesperrt bleibt er im Reiter „Gesperrt“, damit an jeder Buchung der Name stehen bleibt. Prüferinnen und Prüfer verwalten Sie besser in der [Betriebsprüfung](/m/:id/betriebspruefung) des Mandanten.

## Zweiten Faktor vorschreiben

1. Richten Sie zuerst Ihren eigenen zweiten Faktor unter [Mein Zugang](/ich/zugang) ein.
2. Schalten Sie unter [Personen und Rechte](/verwaltung/personen) „Zweiter Faktor ist Pflicht für die Kanzlei“ ein.
3. Schalten Sie bei Bedarf „Auch für Mandanten und Beschäftigte“ ein.

Als zweiter Faktor zählen die Authenticator-App und ein Passkey. Wer noch keinen hat, wird sofort abgemeldet. Bei der nächsten Anmeldung richtet er die Authenticator-App ein. Einen Passkey legt jede Person danach unter [Mein Zugang](/ich/zugang) an. Kündigen Sie das vorher an.

## Kanzleidaten und Briefbogen eintragen

Diese Angaben stehen auf Briefen und Rechnungen und gehen in Meldungen und Übergaben ein.

1. Öffnen Sie die [Kanzleidaten](/verwaltung/kanzlei). Füllen Sie Anschrift, Kontakt, Steuernummer, Register und Bank aus.
2. Tragen Sie die „Beraternummer“ ein, wenn Sie Daten im DATEV-Format übergeben.
3. Klicken Sie auf „Speichern“.
4. Laden Sie bei „Logo für den Briefbogen“ ein Bild hoch, PNG oder JPG bis 1 MB. Es ist sofort gespeichert.
5. Öffnen Sie den „Musterbrief“ und prüfen Sie das Ergebnis.

Bei „Adresse dieser Anwendung“ steht, unter welcher Adresse das Programm im Browser erreichbar ist. Sie wird für Links in E-Mails gebraucht. Ohne sie fehlt auf der Anmeldeseite „Passwort vergessen“. Auch Passkeys gelten nur unter dieser Adresse.

### Häufige Fehler
- **Der Musterbrief zeigt alte Daten.** Er zeigt nur, was gespeichert ist. Klicken Sie zuerst auf „Speichern“.
- **Nach einer neuen Adresse geht kein Passkey mehr.** Melden Sie sich mit Passwort an. Jede Person legt ihre Passkeys unter der neuen Adresse neu an.

## E-Mail-Versand einrichten

Ohne Postausgang verschickt das Programm keine E-Mail. Einladungen gehen dann nur als Link, Mitteilungen stehen nur im Programm.

1. Öffnen Sie [E-Mail](/verwaltung/email). Tragen Sie bei „Postausgang (SMTP)“ Server, Port, Benutzername, Passwort und Absender ein. Die Daten nennt Ihr E-Mail-Anbieter.
2. Nehmen Sie als Port 465 oder 587, je nach Anbieter.
3. Speichern Sie. Klicken Sie auf „Testen“ und schicken Sie sich eine Testnachricht.

Die Seite gilt nur für den Versand. Ein Postfach, aus dem Belege abgeholt werden, richten Sie beim Mandanten unter [Belege](/m/:id/belege) ein.

## Andere Programme anbinden

Die Seite [API und Webhooks](/verwaltung/schnittstellen) ist für die Person, die ein anderes Programm anbindet.

- Der Reiter „API“ beschreibt jede Funktion. „OpenAPI-Datei“ gibt die Beschreibung für Entwickler aus.
- Den Schlüssel dafür legt jede Person selbst unter [Mein Zugang](/ich/zugang) an. Er hat dieselben Rechte wie die Person.
- Im Reiter „Webhooks“ melden Sie Ereignisse an eine Adresse im Internet, zum Beispiel eine neue Buchung. Es gehen nur Nummern hinaus, keine Inhalte.

Das Geheimnis eines Webhooks sehen Sie nur beim Anlegen. „Test abschicken“ prüft die Verbindung. Scheitert ein Aufruf, versucht es das Programm etwa zwei Stunden lang erneut.

## Protokoll lesen

Das [Protokoll](/verwaltung/protokoll) hält fest, wer wann was geändert, ausgegeben oder gesendet hat.

1. Filtern Sie nach Person, Mandant, Gegenstand, Aktion oder Zeit.
2. Klicken Sie auf eine Zeile. Sie sehen den Stand vorher und nachher.
3. Holen Sie über „Ausgeben“ alle gefilterten Einträge als CSV-Datei. Die Zeiten stehen dort in Weltzeit, also eine oder zwei Stunden früher.

Einträge lassen sich nicht ändern. Nur wenn ein Mandant endgültig gelöscht wird, verschwinden auch seine Einträge.

## Sehen, wer etwas geöffnet hat

Die Ansicht „Einsicht“ im [Protokoll](/verwaltung/protokoll) zeigt, wer welches Dokument, welche Lohnabrechnung und welche Auswertung geöffnet hat, in der Kanzlei und beim Mandanten.

1. Filtern Sie nach Person, Mandant, Art oder Zeit, oder suchen Sie nach dem Namen der Datei.
2. Holen Sie das Ergebnis bei Bedarf über „Ausgeben“ als CSV-Datei.

Jede Sache steht je Person einmal am Tag da, mit der Zahl der Aufrufe. Nach einem Jahr löscht das Programm die Einträge. Informieren Sie Ihr Team darüber, dass es dieses Protokoll gibt.

## Daten löschen und Auskunft geben

Unter [Datenschutz](/verwaltung/datenschutz) steht je Mandant, bis wann seine Daten aufbewahrt werden müssen. Für Bücher und Abschlüsse sind es zehn Jahre (§ 147 Abs. 3 AO).

**Auskunft geben:** Öffnen Sie den Mandanten und laden Sie den „Datenauszug“. Er enthält auch Internes der Kanzlei. Zur Weitergabe ist der Auszug gedacht, den der Mandant mit seinem Zugang selbst lädt.

**Löschen verhindern:** Tragen Sie bei „Löschsperre“ einen Grund ein, etwa ein laufendes Verfahren, und klicken Sie auf „Sperren“. Dann löscht auch niemand einzelne Belege, Personalakten oder Bewerbungen dieses Mandanten.

**Endgültig löschen:** Das geht nur, wenn das Mandat beendet und die Aufbewahrung abgelaufen ist oder der Mandant nie benutzt wurde.

1. Laden Sie zuerst den Datenauszug, falls Sie die Daten noch brauchen.
2. Öffnen Sie den Mandanten und klicken Sie auf „Alle Daten löschen“.
3. Geben Sie die Nummer des Mandanten und Ihr eigenes Passwort ein.

Das lässt sich nicht zurücknehmen. In den Sicherungen stehen die Daten noch, bis diese ablaufen. Unter „Löschnachweise“ liegt danach ein PDF ohne Namen als Beleg für die Löschung.

Der Reiter „Verarbeitungsverzeichnis“ gibt das Verzeichnis nach Art. 30 DSGVO als PDF aus. Es ist eine Vorlage. Prüfen und ergänzen Sie es.

### Häufige Fehler
- **„Das Mandat ist noch nicht beendet. Bitte in den Stammdaten das Ende eintragen.“** Tragen Sie in den [Stammdaten](/m/:id/stammdaten) „Mandat bis“ ein.
- **Der Mandant ist archiviert, aber nicht gelöscht.** Archivieren blendet nur aus. Gelöscht wird nur hier und nie von selbst.

## Mandant aus einer anderen Installation einlesen

So übernehmen Sie einen Mandanten von einer Kanzlei, die auch mit OpenKanzlei arbeitet. Beide Kanzleien brauchen dieselbe Version des Programms. Es gibt zwei Wege:

| Datenauszug | Wer lädt ihn herunter | Was ist dabei |
|---|---|---|
| Vom Mandanten | Der Mandant selbst, im Portal der bisherigen Kanzlei unter Stammdaten | Alles, was dem Mandanten gehört |
| Von der Kanzlei | Kanzleileitung oder Administration der anderen Kanzlei, unter Datenschutz | Auch Notizen, Fristen, Aufträge und Arbeitspapiere |

Wechselt ein Mandant zu Ihnen, genügt sein eigener Auszug. Die bisherige Kanzlei muss dafür nichts tun.

1. Lassen Sie sich den „Datenauszug“ geben.
2. Öffnen Sie unter [Datenschutz](/verwaltung/datenschutz) den Reiter „Einlesen“ und ziehen Sie die ZIP-Datei hinein. Besteht der Auszug aus mehreren Teilen, wählen Sie alle zusammen aus.
3. Vergleichen Sie Name, Jahre und Zahlen. Vergleichen Sie auch die „Prüfzahl“. Der Mandant zeigt sie Ihnen im Portal der bisherigen Kanzlei, beim Datenauszug. Beim Auszug der Kanzlei steht sie in deren Protokoll. Stimmt sie überein, hat unterwegs niemand etwas verändert.
4. Lesen Sie „Das kommt nicht mit“ und „Bitte beachten“.
5. Prüfen Sie die „Mandantennummer in dieser Kanzlei“ und klicken Sie auf „Mandant einlesen“.
6. Vergeben Sie danach Zugänge und Rechte neu. Verbinden Sie Bank und Postfach neu.
7. Legen Sie fest, ab wann nur noch bei Ihnen gebucht, gezahlt und gemeldet wird.

### Was das Programm dabei tut
Es liest den Auszug erst zur Probe ein und zeigt das Ergebnis. Gespeichert wird erst mit Ihrem Klick, und zwar alles oder nichts. Festgeschriebene Buchungen bleiben unverändert und werden geprüft. Eine veränderte Datei lehnt das Programm ab. Hat jemand auch die Prüfsummen neu berechnet, stimmt die Prüfzahl nicht mehr. Nicht dabei sind Passwörter, Bankzugänge und das Honorar der anderen Kanzlei. Bei der anderen Kanzlei ändert sich nichts.

### Wenn der Mandant seinen Auszug selbst mitbringt
Mit kommen Wirtschaftsjahre, Buchungen, Konten, Debitoren und Kreditoren, offene Posten, Bank, Zahlungen, Kasse, Anlagen, Verträge, Rechnungen, Lohn und Personal. Dazu kommen abgegebene Erklärungen und Meldungen, Bescheide, Nachrichten und Belege.

- Es fehlt, was die bisherige Kanzlei für sich erarbeitet hat. Das Programm zählt es unter „Das kommt nicht mit“ auf.
- Auch das Fristenbuch fehlt. Laufende Einspruchsfristen nennt das Programm unter „Bitte beachten“. Tragen Sie sie gleich ein.
- Bei den Dokumenten zählt, was der Mandant im Portal sehen darf. Bescheide, abgegebene Meldungen und Verträge zu Darlehen, Leasing und Anlagen sind immer dabei, außer sie sind dort „Nur für die Kanzlei“.
- Fehlte der Person im Portal ein Leserecht, fehlt der ganze Bereich. Das Programm nennt ihn. Lassen Sie den Auszug dann von jemandem laden, der alles lesen darf.
- Freigegebene Zahlungen sind wieder offen und müssen hier neu freigegeben werden.

### Wenn die andere Kanzlei den Auszug lädt
Ihr Änderungsprotokoll liegt danach bei den Belegen im Ordner „Übernahme“.

### Häufige Fehler
- **Die Versionen passen nicht zusammen.** Bringen Sie beide Installationen auf denselben Stand. Lassen Sie den Auszug danach neu herunterladen.
- **Ein Teil fehlt.** Brechen Sie ab und wählen Sie alle Teile zusammen aus.
- **Das Programm nennt einen Tag, den es nicht gibt.** Frühere Versionen nahmen auch den 31. Februar an. Der Mandant wird trotzdem eingelesen. Berichtigen Sie danach das Datum an der genannten Stelle.
- **Ein Eintrag ist beschädigt.** Das Programm nennt ihn und liest nichts ein. Die andere Kanzlei muss ihn erst berichtigen, siehe [Meldung „Nicht lesbar“](sicherung.md#meldung-nicht-lesbar).
- **Die andere Kanzlei nutzt ein anderes Programm.** Dann nehmen Sie den [Umzug aus einem anderen Programm](datenaustausch.md).

## Doppelt angelegte Mandanten zusammenführen

Das ist für einen Mandanten, der versehentlich zweimal angelegt ist.

1. Öffnen Sie unter [Datenschutz](/verwaltung/datenschutz) den Reiter „Zusammenführen“.
2. Wählen Sie bei „Wird aufgelöst“ den überflüssigen und bei „Bleibt bestehen“ den richtigen Mandanten.
3. Prüfen Sie die Vorschau. Sie zeigt, was umzieht und welche Konten danach anders heißen.
4. Achten Sie auf den gelben Hinweis, wer den Mandanten danach auch sehen kann.
5. Klicken Sie auf „Zusammenführen“ und geben Sie Ihr eigenes Passwort ein.

Buchungen, Belege und alles andere ziehen um. Gleiche Geschäftspartner werden einer. Das lässt sich nicht rückgängig machen. Der leere Mandant kommt ins Archiv, Sie können ihn danach löschen.

### Häufige Fehler
- **„Diese beiden lassen sich nicht zusammenführen“** Darunter steht der Grund. Beim aufgelösten Mandanten darf nichts festgeschrieben, gemeldet oder abgeschlossen sein. Auch Kontenrahmen und Art der Gewinnermittlung müssen gleich sein. Handeln beide mit [Gebrauchtwaren](umsatzsteuer.md#gebrauchte-waren-mit-differenzbesteuerung-verkaufen), müssen beide die Einzeldifferenz oder beide die Gesamtdifferenz nutzen.
- **Beide Mandanten haben schon festgeschriebene Buchungen.** Dann geht es nicht. Arbeiten Sie im richtigen weiter, archivieren Sie den anderen und bewahren Sie ihn auf.

## Systemstatus prüfen

Der [Systemstatus](/verwaltung/status) zeigt Version, Speicherplatz, letzte Sicherung und die Aufgaben im Hintergrund.

1. Sehen Sie einmal im Monat nach, ob ein Feld gelb oder rot ist.
2. Klicken Sie nach einem Update oder einer Störung auf „Alles prüfen“. Das Programm liest alle festgeschriebenen Buchungen und alle Belege und meldet, was fehlt oder verändert ist.
3. Geben Sie „Letzte Fehler“ an die Person weiter, die den Server betreut.

Unter „Hilfe und neue Versionen“ tragen Sie ein, wer bei Fragen zum Programm hilft. Alle Personen sehen das unter [Mein Zugang](/ich/zugang), Ansicht „Über das Programm“. Für Fehlerberichte, Quellcode und neue Versionen stehen dort schon die Seiten des Projekts. Die Fehlerliste des Projekts ist öffentlich: Schreiben Sie keine Namen oder Zahlen von Mandanten hinein. Mandanten und Mitarbeiter von Mandanten sehen sie nicht. Das Programm fragt nie von selbst nach Neuerungen. Erst wenn Sie auf „Nach neuer Version suchen“ klicken, ruft es die eingetragene Adresse ab.

Auch ELSTER, KI und Rechtsberatung stehen in der Verwaltung. Dazu gibt es eigene Kapitel: [Übermitteln mit ELSTER](uebermitteln.md), [KI](assistent.md) und [Rechtsberatung](rechtsberatung.md).

import type { Variant } from './assessments.ts'

/** `lines`: tax, period, what was fixed (or is open) and what is paid; interest and surcharges by their kind. */
const v = (name: string, lines: string[], text: string, open = false): Variant => ({ name, truth: { lines, open }, text })

export const accounts: Variant[] = [
  v('Soll, Ist, Rückstand', ['est 2025 1000 400', 'ust 2026-10 500 0'], `Finanzamt Musterstadt
Kontoauszug
Abfragedatum: 28.12.2026
Zeitraum  Fällig am  Soll  Ist  Rückstand
Einkommensteuer
2025  12.10.2026  1.000,00  400,00  600,00
Umsatzsteuer
10/2026  10.12.2026  500,00  0,00  500,00
Summe  1.500,00  400,00  1.100,00`),
  v('jede Zeile mit Steuer', ['ust 2026-10 500 200', 'lsta 2026-11 800 800'], `Finanzamt Musterstadt
Kontoabfrage
Stand: 28.12.2026
Abgabeart  Zeitraum  fällig am  Betrag  getilgt  offener Betrag
Umsatzsteuer  Okt 2026  10.12.2026  500,00  200,00  300,00
Lohnsteuer  Nov 2026  10.12.2026  800,00  800,00  0,00`),
  v('Buchungen mit Vorzeichen', ['ust 2026-10 500 500', 'ust 2026-11 640 0'], `Finanzamt Musterstadt
Kontoauszug zum Steuerkonto
Stand: 28.12.2026
Umsatzsteuer
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
Okt 2026  10.12.2026  500,00  Voranmeldung
Okt 2026  11.12.2026  -500,00  Zahlung
Nov 2026  11.01.2027  640,00  Voranmeldung`),
  v('Buchungen ohne Vorzeichen', ['lsta 2026-10 812 812', 'lsta 2026-11 799 0'], `Finanzamt Musterstadt
Steuerkonto
Stand: 28.12.2026
Lohnsteuer
Zeitraum  Fällig am  Betrag  Art
Okt 2026  10.11.2026  812,00  Anmeldung
Okt 2026  10.11.2026  812,00  Lastschrift
Nov 2026  10.12.2026  799,00  Anmeldung`),
  v('nur Rückstand', ['ust 2026-10 300 0', 'lsta 2026-10 120 0'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Abgabeart  Zeitraum  fällig am  Rückstand
Umsatzsteuer  Okt 2026  10.12.2026  300,00
Lohnsteuer  Okt 2026  10.11.2026  120,00`, true),
  v('Mahnung', ['ust 2026-10 700 0', 'fee ust 2026-10 7 0'], `Finanzamt Musterstadt  Datum 26.12.2026
Mahnung
Abgabeart  Zeitraum  fällig am  Rückstand EUR  Säumniszuschläge EUR
Umsatzsteuer  Okt 2026  10.12.2026  700,00  7,00
Gesamtbetrag  707,00`, true),
  v('Mahnung mit zwei Steuern', ['kst 2025 2400 0', 'fee kst 2025 24 0', 'ust 2026-Q3 815 0', 'fee ust 2026-Q3 8 0'], `Finanzamt Musterstadt
Datum 26.12.2026
Mahnung
Steuerart  Zeitraum  fällig am  Rückstand  Säumniszuschlag  Summe
Körperschaftsteuer  2025  15.10.2026  2.400,00  24,00  2.424,00
Umsatzsteuer  3. Vj. 2026  10.11.2026  815,00  8,00  823,00
Zu zahlen  3.247,00`, true),
  v('Zahlungserinnerung mit einem Betrag', ['ust 2026-11 412.5 0'], `Finanzamt Musterstadt
Datum 28.12.2026
Zahlungserinnerung
Umsatzsteuer  Nov 2026  10.12.2026  412,50
Bitte überweisen Sie bis zum 11.01.2027  412,50`, true),
  v('Quartale', ['est 2026-Q3 1200 1200', 'est 2026-Q4 1200 0'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Abgabeart  Zeitraum  fällig am  Soll  Ist
Einkommensteuer  3. Vj. 2026  10.09.2026  1.200,00  1.200,00
Einkommensteuer  4. Vj. 2026  10.12.2026  1.200,00  0,00`),
  v('Jahre und Monate gemischt', ['kst 2025 5000 5000', 'ust 2026-11 731.2 0', 'lsta 2026-11 288.8 288.8'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Abgabeart  Zeitraum  fällig am  festgesetzt  gezahlt  offen
Körperschaftsteuer  2025  12.10.2026  5.000,00  5.000,00  0,00
Umsatzsteuer  Nov 2026  28.12.2026  731,20  0,00  731,20
Lohnsteuer  Nov 2026  10.12.2026  288,80  288,80  0,00
Summe  6.020,00  5.288,80  731,20`),
  v('mit Saldo', ['ust 2026-10 500 500', 'ust 2026-11 300 0'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Umsatzsteuer
Zeitraum  Fällig am  Betrag  Erläuterung  Saldo
Okt 2026  10.12.2026  500,00  Voranmeldung  500,00
Okt 2026  10.12.2026  -500,00  Zahlung  0,00
Nov 2026  28.12.2026  300,00  Voranmeldung  300,00`),
  v('Erstattung', ['ust 2026-10 -250 -250'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Umsatzsteuer
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
Okt 2026  10.12.2026  -250,00  Voranmeldung
Okt 2026  15.12.2026  250,00  Erstattung`),
  v('Zinsbescheid', ['interest est 2024 312 0'], `Finanzamt Musterstadt
12.11.2026
Bescheid für 2024 über Zinsen zur Einkommensteuer
Festgesetzte Zinsen  312,00 €
Bitte zahlen Sie bis zum 15.12.2026  312,00 €`),
  v('Zinsbescheid mit Erstattungszinsen', ['interest kst 2024 -84 0'], `Finanzamt Musterstadt
12.11.2026
Zinsbescheid
Bescheid für 2024 über die Festsetzung der Zinsen zur Körperschaftsteuer
Erstattungszinsen  84,00 €
Der Betrag wird erstattet.`),
  v('Säumniszuschläge', ['fee ust 2026-10 36 0'], `Finanzamt Musterstadt
Datum 28.12.2026
Mitteilung über Säumniszuschläge
Säumniszuschlag zur Umsatzsteuer  Okt 2026  36,00`),
  v('Umsatz- und Lohnsteuer unter Überschriften', ['ust 2026-09 410 410', 'ust 2026-10 395 0', 'lsta 2026-10 222 222'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Zeitraum  Fällig am  Soll  Ist  Rest
Umsatzsteuer
Sep 2026  10.11.2026  410,00  410,00  0,00
Okt 2026  10.12.2026  395,00  0,00  395,00
Lohnsteuer
Okt 2026  10.11.2026  222,00  222,00  0,00`),
  v('gezeichnete Tabelle', ['ust 2026-10 500 200', 'lsta 2026-11 800 800'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
| Abgabeart | Zeitraum | fällig am | Soll | Ist | Rückstand |
| Umsatzsteuer | Okt 2026 | 10.12.2026 | 500,00 | 200,00 | 300,00 |
| Lohnsteuer | Nov 2026 | 10.12.2026 | 800,00 | 800,00 | 0,00 |`),
  v('Zahlung mit Minus in der Spalte', ['ust 2026-10 500 200', 'lsta 2026-11 800 800'], `Finanzamt Musterstadt
Kontoauszug
Stand: 28.12.2026
Abgabeart  Zeitraum  fällig am  Soll  Ist  Rückstand
Umsatzsteuer  Okt 2026  10.12.2026  500,00  -200,00  300,00
Lohnsteuer  Nov 2026  10.12.2026  800,00  -800,00  0,00`),
  v('Teilzahlungen', ['est 2025 3000 2000'], `Finanzamt Musterstadt
Steuerkonto
Stand: 28.12.2026
Einkommensteuer 2025
Tag  Betrag  Erläuterung
12.10.2026  3.000,00  Festsetzung 2025
20.10.2026  -1.500,00  Zahlung 2025
20.11.2026  -500,00  Zahlung 2025`),
  v('Rückstandsaufstellung', ['est 2024 1810 0', 'ust 2026-Q2 640 0'], `Finanzamt Musterstadt
Datum: 28.12.2026
Kontoauszug
Rückstandsaufstellung
Einkommensteuer  2024  13.07.2026  1.810,00
Umsatzsteuer  2. Vj. 2026  10.08.2026  640,00
Gesamtbetrag  2.450,00`, true),
]

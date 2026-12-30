import type { Variant } from './assessments.ts'

/** `lines`: quarter or year with the amount for the tax account. */
const T = (main: number, before: number | null, interest: number | null = null, lines: [string, number][] = [], town: string | null = 'Musterstadt') => ({ year: 2025, date: '2026-11-12', main, credited: before, payable: before === null ? null : main - before, interest, town, lines })
const four = (year: number, amount: number): [string, number][] => [1, 2, 3, 4].map((q) => [`${year}-Q${q}`, amount])
const v = (name: string, truth: Record<string, unknown>, text: string): Variant => ({ name, truth, text })

export const trades: Variant[] = [
  v('Rechnung in einer Zeile', T(1_200_000, 1_000_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.000,00`),
  v('Rechnung untereinander', T(1_200_000, 1_000_000), `Stadt Musterstadt  Steueramt
Datum: 12.11.2026
Gewerbesteuerbescheid 2025
Festsetzung für 2025
Steuermessbetrag  3.000,00 €
Hebesatz  400 v. H.
Gewerbesteuer  12.000,00 €
abzüglich festgesetzte Vorauszahlungen  10.000,00 €
Noch zu zahlen  2.000,00 €`),
  v('Erstattung', T(1_050_000, 1_200_000), `Gemeinde Musterstadt
12.11.2026
Bescheid über Gewerbesteuer für das Jahr 2025
Messbetrag  Hebesatz  Steuer
3.000,00 €  350  10.500,00 €
bereits gezahlt  12.000,00 €
Erstattungsbetrag  1.500,00 €`),
  v('neue Vorauszahlungen', T(1_200_000, 1_000_000, null, four(2027, 300_000)), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.000,00
Vorauszahlungen 2027
15.02.2027  3.000,00
15.05.2027  3.000,00
15.08.2027  3.000,00
15.11.2027  3.000,00`),
  v('Vorauszahlungen jeweils', T(1_200_000, 1_000_000, null, four(2027, 300_000)), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.000,00
Vorauszahlungen für 2027
15.02., 15.05., 15.08. und 15.11.2027 jeweils  3.000,00`),
  v('mit Nachzahlungszinsen', T(1_200_000, 1_000_000, 3_600), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlungszinsen 2025  36,00
Zu zahlen  2.036,00`),
  v('mit Erstattungszinsen', T(1_050_000, 1_200_000, -2_700), `Gemeinde Musterstadt
12.11.2026
Bescheid über Gewerbesteuer für das Jahr 2025
Messbetrag  Hebesatz  Steuer
3.000,00 €  350  10.500,00 €
bereits gezahlt  12.000,00 €
Erstattungszinsen 2025  27,00 €
Erstattung insgesamt  1.527,00 €`),
  v('mit Verspätungszuschlag', T(1_200_000, 1_000_000, null, [['2025', 12_500]]), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Verspätungszuschlag 2025  125,00
Zu zahlen  2.125,00`),
  v('neu, bisher, Änderung', T(1_200_000, 900_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Jahr  Messbetrag  Hebesatz  neu  bisher  Änderung
2025  3.000,00  400  12.000,00  9.000,00  3.000,00
Nachzahlung  3.000,00`),
  v('bisher, neu, Änderung', T(1_200_000, 900_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Jahr  Messbetrag  Hebesatz  bisher  neu  Änderung
2025  3.000,00  400  9.000,00  12.000,00  3.000,00
Nachzahlung  3.000,00`),
  v('zerlegt', T(700_000, 600_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Messbetrag laut Finanzamt  5.000,00
Zerlegungsanteil  2.000,00
Hebesatz  350 v.H.
Gewerbesteuer  7.000,00
bereits festgesetzt  6.000,00
Nachzahlung  1.000,00`),
  v('ohne Vorauszahlung', T(1_200_000, null), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00`),
  v('krummer Betrag', T(1_213_800, 1_000_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Kalenderjahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
2.856,00  425 %  12.138,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.138,00`),
  v('gezeichnete Tabelle', T(1_200_000, 1_000_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
| Steuermessbetrag | Hebesatz | Gewerbesteuer |
| 3.000,00 | 400 | 12.000,00 |
| abzüglich Vorauszahlungen | | 10.000,00 |
| Nachzahlung | | 2.000,00 |`),
  v('Zahltag', T(1_200_000, 1_000_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Bitte zahlen Sie bis zum 15.12.2026  2.000,00`),
  v('Rate mit fällig', T(1_200_000, 1_000_000, null, four(2027, 250_000)), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.000,00
Festsetzung der Vorauszahlungen ab 2027
Messbetrag 2.500,00, Hebesatz 400 %, Jahresbetrag  10.000,00
1. Rate fällig am 15.02.2027  2.500,00
2. Rate fällig am 15.05.2027  2.500,00
3. Rate fällig am 15.08.2027  2.500,00
4. Rate fällig am 15.11.2027  2.500,00`),
  v('Vorauszahlungen neu und bisher', T(1_200_000, 1_000_000, null, four(2027, 300_000)), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlung  2.000,00
Vorauszahlungen 2027
Fälligkeit  bisher  neu
15.02.2027  2.500,00  3.000,00
15.05.2027  2.500,00  3.000,00
15.08.2027  2.500,00  3.000,00
15.11.2027  2.500,00  3.000,00`),
  v('Landeshauptstadt mit Anschrift', T(2_050_000, 2_000_000, null, [], 'Musterburg'), `Landeshauptstadt Musterburg, Kämmereiamt, Postfach 12 34, 70000 Musterburg
Muster GmbH
Beispielweg 5
70001 Musterburg
Datum: 12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
5.000,00 €  410 %  20.500,00 €
abzüglich Vorauszahlungen  20.000,00 €
Nachzahlung  500,00 €`),
  v('nichts zu zahlen', T(1_200_000, 1_200_000), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  12.000,00
Noch zu zahlen  0,00`),
  v('Zuschlag und Vorauszahlung', T(1_200_000, 1_000_000, 3_600, [['2025', 5_000], ...four(2027, 300_000)]), `Stadt Musterstadt
12.11.2026
Gewerbesteuerbescheid für das Jahr 2025
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.000,00  400 %  12.000,00
abzüglich Vorauszahlungen  10.000,00
Nachzahlungszinsen 2025  36,00
Verspätungszuschlag 2025  50,00
Zu zahlen  2.086,00
Vorauszahlungen 2027
15.02.2027  3.000,00
15.05.2027  3.000,00
15.08.2027  3.000,00
15.11.2027  3.000,00`),
]

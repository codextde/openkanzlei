import type { Variant } from './assessments.ts'

const v = (name: string, tax: 'est' | 'kst' | 'gewst', lines: [string, number][], text: string): Variant => ({ name, truth: { tax, lines }, text })
const four = (year: number, ...amounts: number[]): [string, number][] => [1, 2, 3, 4].map((q) => [`${year}-Q${q}`, amounts[q - 1] ?? amounts[0]!])

export const prepaid: Variant[] = [
  v('Tag und Betrag', 'est', four(2027, 50_000), `Finanzamt Musterstadt
12.11.2026
Bescheid über die Festsetzung der Vorauszahlungen
Festsetzung der Vorauszahlungen 2027
10.03.2027  500,00
10.06.2027  500,00
10.09.2027  500,00
10.12.2027  500,00`),
  v('drei Spalten', 'est', four(2027, 114_900), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
Fällig am  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer  Insgesamt
10.03.2027  1.000,00  55,00  94,00  1.149,00
10.06.2027  1.000,00  55,00  94,00  1.149,00
10.09.2027  1.000,00  55,00  94,00  1.149,00
10.12.2027  1.000,00  55,00  94,00  1.149,00`),
  v('jeweils', 'est', four(2027, 75_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen für 2027
jeweils zum 10.03., 10.06., 10.09. und 10.12.2027  750,00`),
  v('vierteljährlich', 'kst', four(2027, 200_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid Körperschaftsteuer
Festsetzung der Vorauszahlungen
vierteljährlich am 10.03.2027, 10.06.2027, 10.09.2027 und 10.12.2027  2.000,00`),
  v('Tage oben, Beträge unten', 'est', four(2027, 40_000, 40_000, 45_000, 45_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
10.03.2027  10.06.2027  10.09.2027  10.12.2027
400,00  400,00  450,00  450,00`),
  v('Monatsnamen', 'est', [['2027-Q1', 60_000], ['2027-Q2', 60_000]], `Finanzamt Musterstadt
12. November 2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
fällig am 10. März 2027  600,00 EUR
fällig am 10. Juni 2027  600,00 EUR`),
  v('mit Quartal', 'est', four(2027, 80_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
I. Quartal  10.03.2027  800,00
II. Quartal  10.06.2027  800,00
III. Quartal  10.09.2027  800,00
IV. Quartal  10.12.2027  800,00
Summe  3.200,00`),
  v('bisher und neu', 'gewst', four(2027, 120_000), `Stadt Musterstadt
12.11.2026
Vorauszahlungsbescheid Gewerbesteuer
Vorauszahlungen 2027
Fälligkeit  bisher  neu
15.02.2027  1.000,00  1.200,00
15.05.2027  1.000,00  1.200,00
15.08.2027  1.000,00  1.200,00
15.11.2027  1.000,00  1.200,00`),
  v('neu, bisher, Unterschied', 'gewst', four(2027, 120_000), `Stadt Musterstadt
12.11.2026
Vorauszahlungsbescheid Gewerbesteuer
Vorauszahlungen 2027
Fälligkeit  neu  bisher  Unterschied
15.02.2027  1.200,00  1.000,00  200,00
15.05.2027  1.200,00  1.000,00  200,00
15.08.2027  1.200,00  1.000,00  200,00
15.11.2027  1.200,00  1.000,00  200,00`),
  v('Rate mit Nummer', 'gewst', four(2027, 90_000), `Stadt Musterstadt
12.11.2026
Bescheid über Gewerbesteuer-Vorauszahlungen
Vorauszahlungen
1. Rate  15.02.2027  900,00 €
2. Rate  15.05.2027  900,00 €
3. Rate  15.08.2027  900,00 €
4. Rate  15.11.2027  900,00 €
Jahresbetrag  3.600,00 €`),
  v('zwei Jahre', 'est', [['2026-Q4', 30_000], ...four(2027, 70_000)], `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen für 2026
10.12.2026  300,00
Festsetzung der Vorauszahlungen für 2027
10.03.2027  700,00
10.06.2027  700,00
10.09.2027  700,00
10.12.2027  700,00`),
  v('gezeichnete Tabelle', 'est', four(2027, 109_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
| Fällig am | Einkommensteuer | Solidaritätszuschlag | Kirchensteuer | Insgesamt |
| 10.03.2027 | 1.000,00 | 0,00 | 90,00 | 1.090,00 |
| 10.06.2027 | 1.000,00 | 0,00 | 90,00 | 1.090,00 |
| 10.09.2027 | 1.000,00 | 0,00 | 90,00 | 1.090,00 |
| 10.12.2027 | 1.000,00 | 0,00 | 90,00 | 1.090,00 |`),
  v('Körperschaftsteuer mit SolZ', 'kst', four(2027, 158_250), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
Fällig am  Körperschaftsteuer  Solidaritätszuschlag  Insgesamt
10.03.2027  1.500,00  82,50  1.582,50
10.06.2027  1.500,00  82,50  1.582,50
10.09.2027  1.500,00  82,50  1.582,50
10.12.2027  1.500,00  82,50  1.582,50`),
  v('Tag am Wochenende verschoben', 'gewst', [['2027-Q1', 110_000], ['2027-Q2', 110_000], ['2027-Q3', 110_000]], `Stadt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Vorauszahlungen Gewerbesteuer 2027
15.02.2027  1.100,00
18.05.2027  1.100,00
16.08.2027  1.100,00`),
  v('erst ab dem zweiten Quartal', 'est', [['2027-Q2', 99_000], ['2027-Q3', 99_000], ['2027-Q4', 99_000]], `Finanzamt Musterstadt
12.02.2027
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
10.06.2027  990,00
10.09.2027  990,00
10.12.2027  990,00`),
  v('Bemessung davor', 'gewst', four(2027, 175_000), `Stadt Musterstadt
12.11.2026
Bescheid über die Festsetzung von Vorauszahlungen zur Gewerbesteuer
Vorauszahlungen 2027
Messbetrag 2.000,00  Hebesatz 350 %  Jahressumme  7.000,00
15.02.2027  1.750,00
15.05.2027  1.750,00
15.08.2027  1.750,00
15.11.2027  1.750,00`),
  v('kurzes Jahr', 'est', four(2027, 65_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
10.03.27  650,00
10.06.27  650,00
10.09.27  650,00
10.12.27  650,00`),
  v('Summe am Ende', 'est', four(2027, 52_500), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen 2027
10.03.2027  525,00
10.06.2027  525,00
10.09.2027  525,00
10.12.2027  525,00
Insgesamt  2.100,00
Rechtsbehelfsbelehrung
Gegen diesen Bescheid ist der Einspruch gegeben.`),
  v('je Termin mit Doppelpunkt', 'est', four(2027, 35_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen für 2027
10.03.2027: 350,00 €
10.06.2027: 350,00 €
10.09.2027: 350,00 €
10.12.2027: 350,00 €`),
  v('verschiedene Beträge', 'est', four(2027, 10_000, 20_000, 30_000, 40_000), `Finanzamt Musterstadt
12.11.2026
Vorauszahlungsbescheid
Festsetzung der Vorauszahlungen
am 10.03.2027  100,00
am 10.06.2027  200,00
am 10.09.2027  300,00
am 10.12.2027  400,00`),
]

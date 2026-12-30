/** A letter nobody ever wrote, and what a careful reader takes from it. Null: the letter does not say it. */
export interface Variant {
  name: string
  truth: Record<string, unknown>
  text: string
}
const T = (main: number, soli: number | null, church: number | null, payable: number, interest: number | null = null) => ({ kind: 'est', year: 2025, date: '2026-11-12', main, soli, church, interest, payable, credited: main + (soli ?? 0) + (church ?? 0) + (interest ?? 0) - payable })
const v = (name: string, truth: Record<string, unknown>, text: string): Variant => ({ name, truth, text })

export const assessments: Variant[] = [
 v('drei Spalten, Summe', T(1234500,0,111105,255605), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über
Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  12.345,00  0,00  1.111,05  13.456,05
Abzug vom Lohn  8.000,00  0,00  720,00  8.720,00
Vorauszahlungen  2.000,00  0,00  180,00  2.180,00
verbleibende Steuer  2.345,00  0,00  211,05  2.556,05
Bitte zahlen Sie bis zum 15.12.2026  2.345,00  0,00  211,05  2.556,05`),
 v('ohne Kirche', T(2050000,0,null,150000), `Finanzamt Neustadt  Datum 12.11.2026
Bescheid für 2025 über Einkommensteuer und Solidaritätszuschlag
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Insgesamt
Festgesetzt werden  20.500,00  0,00  20.500,00
ab Vorauszahlungen  19.000,00  0,00  19.000,00
Noch zu zahlen  1.500,00  0,00  1.500,00`),
 v('Erstattung', T(641200,0,57708,-134250), `Finanzamt Altdorf
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Datum: 12.11.2026
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer rk.  Insgesamt
Festgesetzt werden  6.412,00  0,00  577,08  6.989,08
ab Steuerabzug vom Lohn  7.643,65  0,00  687,93  8.331,58
zu viel gezahlt  1.231,65  0,00  110,85  1.342,50`),
 v('mit Zinsen', T(3000000,0,270000,1057200,57200), `Finanzamt Musterstadt
12. November 2026
Bescheid für 2025 über Einkommensteuer und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Zinsen zur Einkommensteuer  Insgesamt
Festgesetzt werden  30.000,00  0,00  2.700,00  572,00  33.272,00
Abzug vom Lohn  20.642,20  0,00  2.057,80  0,00  22.700,00
mithin sind zu wenig entrichtet  9.357,80  0,00  642,20  572,00  10.572,00`),
 v('zwei Zeilen Betrag darunter', T(912000,null,null,72000), `Finanzamt Musterstadt
12.11.2026
Einkommensteuerbescheid für 2025
Die Einkommensteuer wird auf 9.120,00 EUR festgesetzt.
Anzurechnen sind Lohnsteuerabzüge  8.400,00
Bitte überweisen Sie bis zum 15.12.2026
720,00 EUR`),
 v('Fließtext', T(1500000,null,null,300000), `Finanzamt Altdorf  12.11.2026
Bescheid für 2025 über Einkommensteuer
Festgesetzte Einkommensteuer  15.000,00 €
Bereits gezahlte Vorauszahlungen  12.000,00 €
Abschlusszahlung  3.000,00 €`),
 v('Ehepaar', T(4210000,0,378900,378900), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  42.100,00  0,00  3.789,00  45.889,00
Abzug vom Lohn Ehemann  30.000,00  0,00  2.700,00  32.700,00
Abzug vom Lohn Ehefrau  9.200,00  0,00  200,00  9.400,00
Noch zu entrichten  2.900,00  0,00  889,00  3.789,00`),
 v('nur Betrag am Ende', T(800000,0,72000,212000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer  Insgesamt
Festgesetzt werden  8.000,00  0,00  720,00  8.720,00
Vorauszahlungen  6.000,00  0,00  600,00  6.600,00
Restbetrag  2.120,00`),
 v('gezeichnete Tabelle', T(1234500,null,111105,255605), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
| | Einkommensteuer | Solidaritätszuschlag | Kirchensteuer | Insgesamt |
| Festgesetzt werden | 12.345,00 | | 1.111,05 | 13.456,05 |
| bereits getilgt | 10.000,00 | | 900,00 | 10.900,00 |
| zu wenig gezahlt | 2.345,00 | | 211,05 | 2.556,05 |`),
 v('Hinweis auf Vorauszahlungen', T(2400000,null,null,400000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer
Festsetzung und Abrechnung
Festgesetzt werden  24.000,00
Vorauszahlungen  20.000,00
Noch zu zahlen  4.000,00
Festsetzung der Vorauszahlungen
10.03.2027  1.000,00
10.06.2027  1.000,00
10.09.2027  1.000,00
10.12.2027  1.000,00`),
 v('Stand der Abrechnung', T(1800000,0,162000,62000), `Finanzamt Neustadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  18.000,00  0,00  1.620,00  19.620,00
Abrechnung nach dem Stand vom 05.11.2026
abzurechnen sind  18.000,00  0,00  1.620,00  19.620,00
bereits getilgt  17.400,00  0,00  1.600,00  19.000,00
mithin sind zu wenig entrichtet  600,00  0,00  20,00  620,00`),
 v('SolZ Spitze', T(12000000,660000,1080000,1740000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  120.000,00  6.600,00  10.800,00  137.400,00
Vorauszahlungen  105.000,00  5.500,00  9.500,00  120.000,00
Noch zu zahlen  15.000,00  1.100,00  1.300,00  17.400,00`),
 v('Lohn, KapESt, Vorauszahlung', T(1000000,0,90000,46000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  10.000,00  0,00  900,00  10.900,00
Abzug vom Lohn  7.000,00  0,00  630,00  7.630,00
Kapitalertragsteuer  810,00  0,00  0,00  810,00
Vorauszahlungen  1.700,00  0,00  300,00  2.000,00
Bitte zahlen Sie spätestens am 15.12.2026  490,00  0,00  -30,00  460,00`),
 v('zu zahlender Betrag', T(730000,null,null,130000), `Finanzamt Musterstadt
12.11.2026
Einkommensteuerbescheid 2025
Bescheid für 2025 über Einkommensteuer
Festgesetzt werden  7.300,00
abzüglich Vorauszahlungen  6.000,00
Zu zahlender Betrag  1.300,00`),
 v('Erstattungsbetrag', T(730000,null,null,-70000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer
Festgesetzt werden  7.300,00
abzüglich Vorauszahlungen  8.000,00
Erstattungsbetrag  700,00
Der Betrag wird auf das Konto DE02 1203 0000 0000 2020 51 erstattet.`),
 v('zu viel entrichtet minus', T(730000,null,65700,-104300), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Kirchensteuer  Insgesamt
Festgesetzt werden  7.300,00  657,00  7.957,00
bereits getilgt  8.200,00  800,00  9.000,00
mithin sind zu viel entrichtet  900,00  143,00  1.043,00`),
 v('zwei Kirchen', T(2000000,0,180000,180000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Kirchensteuer rk.  Insgesamt
Festgesetzt werden  20.000,00  0,00  900,00  900,00  21.800,00
Vorauszahlungen  20.000,00  0,00  0,00  0,00  20.000,00
Noch zu zahlen  0,00  0,00  900,00  900,00  1.800,00`),
 v('Spalten vertauscht', T(1000000,0,90000,90000), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer, Kirchensteuer und Solidaritätszuschlag
Festsetzung und Abrechnung
  Insgesamt  Einkommensteuer  Kirchensteuer  Solidaritätszuschlag
Festgesetzt werden  10.900,00  10.000,00  900,00  0,00
Vorauszahlungen  10.000,00  10.000,00  0,00  0,00
Noch zu zahlen  900,00  0,00  900,00  0,00`),
 v('Nachzahlung in Worten', T(555500,null,null,55500), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer
Festgesetzt werden  5.555,00
Steuerabzug vom Lohn  5.000,00
Nachzahlung  555,00
Fällig am 15.12.2026  555,00`),
 v('nichts zu zahlen', T(500000,null,null,0), `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über Einkommensteuer
Festgesetzt werden  5.000,00
Steuerabzug vom Lohn  5.000,00
Noch zu zahlen  0,00`),
]

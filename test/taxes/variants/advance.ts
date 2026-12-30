import type { Variant } from './assessments.ts'

/** Notices of VAT and wage tax. `lines`: field and amount in euros; the first amount is the tax itself. */
const v = (name: string, type: 'UStVA' | 'USt' | 'LStA', amount: number, lines: Record<string, number>, text: string, date = '2026-12-14'): Variant => ({ name, truth: { type, amount, lines, date }, text })

export const advances: Variant[] = [
  v('mit Kennzahlen', 'UStVA', 1520, { Kz81: 12000, Kz66: 760 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Festgesetzt werden  1.520,00
Steuerpflichtige Umsätze zum Steuersatz von 19 %  81  12.000  2.280,00
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  66  760,00`),
  v('ohne Kennzahlen', 'UStVA', 1660, { Kz81: 12000, Kz86: 2000, Kz66: 760 }, `Finanzamt Musterstadt
Datum: 14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Festgesetzt werden  1.660,00
Lieferungen und sonstige Leistungen
zum Steuersatz von 19 v. H.  12.000  2.280,00
zum Steuersatz von 7 v. H.  2.000  140,00
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  760,00`),
  v('Überschuss', 'UStVA', -480, { Kz81: 4000, Kz66: 1240 }, `Finanzamt Musterstadt
Datum: 14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Die Umsatzsteuer-Vorauszahlung wird auf -480,00 Euro festgesetzt.
Umsätze zum Steuersatz von 19 %  81  4.000  760,00
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  66  1.240,00`),
  v('Fließtext', 'UStVA', 2345.67, {}, `Finanzamt Musterstadt
Datum: 14.12.2026
Bescheid über Umsatzsteuer für Oktober 2026
Die Umsatzsteuer wird festgesetzt auf 2.345,67 €`),
  v('verbleibende Vorauszahlung', 'UStVA', 1900, { Kz66: 950 }, `Finanzamt Musterstadt
Datum: 14.12.2026
Umsatzsteuer-Vorauszahlung Oktober 2026
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  950,00
Verbleibende Umsatzsteuer-Vorauszahlung  1.900,00`),
  v('verbleibender Überschuss', 'UStVA', -333.4, { Kz66: 950 }, `Finanzamt Musterstadt
Datum: 14.12.2026
Umsatzsteuer-Vorauszahlung Oktober 2026
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  950,00
Verbleibender Überschuss  333,40`),
  v('innergemeinschaftlich', 'UStVA', 2280, { Kz81: 12000, Kz89: 3000, Kz61: 570, Kz41: 8000 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Festgesetzt werden  2.280,00
Innergemeinschaftliche Lieferungen  8.000
Steuerpflichtige Umsätze zum Steuersatz von 19 %  12.000  2.280,00
Innergemeinschaftliche Erwerbe zum Steuersatz von 19 %  3.000  570,00
Vorsteuerbeträge aus dem innergemeinschaftlichen Erwerb  570,00`),
  v('Leistungen nach § 13b', 'UStVA', 2280, { Kz81: 12000, Kz46: 1000, Kz47: 190, Kz67: 190 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Festgesetzt werden  2.280,00
Steuerpflichtige Umsätze zum Steuersatz von 19 %  12.000  2.280,00
Leistungen eines im übrigen Gemeinschaftsgebiet ansässigen Unternehmers (§ 13b Abs. 1 UStG)  1.000  190,00
Vorsteuerbeträge aus Leistungen im Sinne des § 13b UStG  190,00`),
  v('Tabelle mit Zinsen', 'USt', 5681, { E3003303: 41900, E3003304: 7961 }, `Finanzamt Musterstadt
14.12.2026
Bescheid für 2025 über Umsatzsteuer
Festsetzung
  Umsatzsteuer  Zinsen zur Umsatzsteuer  Insgesamt
Festgesetzt werden  5.681,00  112,00  5.793,00
Lieferungen und sonstige Leistungen
zum Steuersatz von 19 v. H.  41.900  7.961,00`),
  v('Jahr mit zwei Sätzen', 'USt', 5491, { E3003303: 41900, E3003304: 7961, E3004401: 2000, E3004402: 140, E3006201: 2610 }, `Finanzamt Musterstadt
Datum 14.12.2026
Bescheid für 2025 über Umsatzsteuer
Festgesetzt werden  5.491,00
Lieferungen und sonstige Leistungen
zum Steuersatz von 19 v. H.  41.900  7.961,00
zum Steuersatz von 7 v. H.  2.000  140,00
Abziehbare Vorsteuerbeträge
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  2.610,00
Verbleibende Umsatzsteuer  5.491,00`),
  v('Jahr mit Erwerben', 'USt', 6000, { E3100902: 3000, E3100903: 570, E3006301: 570, E3011301: 5000 }, `Finanzamt Musterstadt
Datum 14.12.2026
Bescheid für 2025 über Umsatzsteuer
Festgesetzt werden  6.000,00
Innergemeinschaftliche Erwerbe
zum Steuersatz von 19 %  3.000  570,00
Vorsteuerbeträge aus innergemeinschaftlichen Erwerben  570,00
Vorauszahlungssoll 2025  5.000,00
Noch zu zahlen  1.000,00`),
  v('gezeichnete Tabelle', 'USt', 5681, { E3003303: 41900, E3003304: 7961, E3004401: 2000, E3004402: 140 }, `Finanzamt Musterstadt
Datum 14.12.2026
Bescheid für 2025 über Umsatzsteuer
| Festgesetzt werden | | 5.681,00 |
| Lieferungen und sonstige Leistungen | | |
| zum Steuersatz von 19 v. H. | 41.900 | 7.961,00 |
| zum Steuersatz von 7 v. H. | 2.000 | 140,00 |`),
  v('unentgeltliche Wertabgaben', 'USt', 7961, { E3003303: 41900, E3003304: 7961, E3003405: 1000, E3003406: 190 }, `Finanzamt Musterstadt
Datum 14.12.2026
Bescheid für 2025 über Umsatzsteuer
Festgesetzt werden  7.961,00
Lieferungen und sonstige Leistungen zum Steuersatz von 19 v. H.  41.900  7.961,00
Lieferungen nach § 3 Absatz 1b UStG zu 19 %  1.000  190,00`),
  v('Änderungsbescheid', 'USt', 6100, { E3006201: 2610 }, `Finanzamt Musterstadt
Datum 14.12.2026
Bescheid für 2025 über Umsatzsteuer
Dieser Bescheid ändert den Bescheid vom 10.02.2026.
Festgesetzt werden  6.100,00
bisher festgesetzt waren  5.681,00
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  2.610,00`),
  v('Lohnsteuer', 'LStA', 1284.5, { Kz42: 1200, Kz49: 0, Kz61: 84.5 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über Lohnsteuer November 2026
Festgesetzt werden  1.284,50
Summe der einzubehaltenden Lohnsteuer  1.200,00
Solidaritätszuschlag  0,00
Evangelische Kirchensteuer  84,50`),
  v('Lohnsteuer mit Kennzahlen', 'LStA', 1342, { Kz42: 1200, Kz61: 60, Kz62: 82 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über Lohnsteuer November 2026
Festgesetzt werden  1.342,00
Summe der einzubehaltenden Lohnsteuer  42  1.200,00
Evangelische Kirchensteuer  61  60,00
Römisch-katholische Kirchensteuer  62  82,00`),
  v('pauschale Lohnsteuer', 'LStA', 260, { Kz41: 200, Kz44: 60 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über Lohnsteuer November 2026
Festgesetzt werden  260,00
Summe der pauschalen Lohnsteuer ohne § 37b EStG  200,00
Summe der pauschalen Lohnsteuer nach § 37b EStG  60,00`),
  v('Lohnsteuer Quartal', 'LStA', 330, { Kz42: 310, Kz47: 20 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über Lohnsteuer 3. Quartal 2026
Die Lohnsteuer wird auf 330,00 EUR festgesetzt.
Summe der einzubehaltenden Lohnsteuer  310,00
Pauschale Kirchensteuer  20,00`),
  v('Lohnsteuer mit Gesamtbetrag', 'LStA', 955.25, { Kz42: 900, Kz61: 55.25 }, `Finanzamt Musterstadt
Datum: 14.12.2026
Lohnsteuer November 2026, Festsetzung durch das Finanzamt
Summe der einzubehaltenden Lohnsteuer  900,00
Evangelische Kirchensteuer  55,25
Gesamtbetrag  955,25`),
  v('steuerfreie Umsätze', 'UStVA', 190, { Kz81: 1000, Kz41: 5200 }, `Finanzamt Musterstadt
14.12.2026
Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
Festgesetzt werden  190,00
Steuerfreie innergemeinschaftliche Lieferungen  41  5.200
Steuerpflichtige Umsätze zum Steuersatz von 19 %  81  1.000  190,00`),
]

import { describe, expect, test } from 'bun:test'
import { readAccount } from '../../src/core/tax/notices/account.ts'
import { paperOf } from '../../src/core/tax/notices/paper.ts'
import { readPrepayments } from '../../src/core/tax/notices/prepayments.ts'
import { amountsIn, columnsAbove, dayOf, periodIn, rowsOf, split } from '../../src/core/tax/notices/rows.ts'
import { readTrade } from '../../src/core/tax/notices/trade.ts'
import { readTradeData, tradeDataIn } from '../../src/core/tax/notices/tradeData.ts'

// Every name, number and amount is invented; the layouts follow the sample notices the tax administrations publish.

describe('Zeilen eines Bescheids', () => {
  test('amounts, also with the minus behind them, never a date or a percentage', () => {
    expect(amountsIn('1.234,56 -12,00 45,00- 3.512,00 EUR +1,30 EUR am 12.10.2026 mit 490 % − 5,00')).toEqual([123_456, -1_200, -4_500, 351_200, 130, -500])
    expect(amountsIn('│ 1.398.602,50 │ 0,00 │')).toEqual([139_860_250, 0])
    // As a scan reads them.
    expect(rowsOf('_____1.334.511,00; ___1.353.880.00] __| _..6.005.299,50 1,675.445,00}').flatMap((r) => r.amounts)).toEqual([133_451_100, 135_388_000, 600_529_950, 167_544_500])
  })
  test('periods in the ways the offices write them', () => {
    expect(['Umsatzsteuer Jan 2027', 'März 27', '1. Vj. 2027', 'IV. Quartal 2026', 'II/2027', 'Lohnsteuer 03/2027 10.04.2027 560,00', 'Umsatzsteuer-Sondervorauszahlung 2027', '2025 28.06.2026 -1.688,00', 'vom 12.10.2026', '4. Kalendervierteljahr 2026'].map(periodIn)).toEqual([
      '2027-01', '2027-03', '2027-Q1', '2026-Q4', '2027-Q2', '2027-03', '2027-S', '2025', null, '2026-Q4',
    ])
  })
  test('spaced letters, filling dots and the frame of a table', () => {
    const rows = rowsOf('B e s c h e i d für 2 0 2 5 über\nGewerbesteuermessbetrag . . . . . . . . 297.500,00\n│ Festgesetzt werden │  1,00 │  │')
    expect(rows.map((r) => r.text)).toEqual(['Bescheid für 2025 über', 'Gewerbesteuermessbetrag 297.500,00', 'Festgesetzt werden 1,00'])
    expect(rows[2]!.cells).toEqual(['Festgesetzt werden', '1,00', ''])
  })
  test('the columns above say what an amount is', () => {
    const at = (text: string) => {
      const rows = rowsOf(text)
      return split(rows, rows.findIndex((r) => r.text.startsWith('Festgesetzt')))
    }
    expect(at('Festsetzung\nEinkommen-  Kirchensteuer  Solidaritäts-  Insgesamt\nsteuer  Ehemann  zuschlag\n€  €  €  €\nFestgesetzt werden  17.900,00  1.611,00  984,50  20.495,50')).toEqual({ main: 1_790_000, church: 161_100, soli: 98_450, total: 2_049_550 })
    // Two churches, the surcharge follows on the next page.
    expect(at('evangelische  röm-katholische\nEinkommensteuer  Kirchensteuer  Kirchensteuer\n€  Ehefrau  Ehemann\nFestgesetzt werden  52.000,00  2.100,00  2.080,00')).toEqual({ main: 5_200_000, church: 418_000 })
    expect(at('Solidaritäts-\nInsgesamt\nzuschlag\nFestgesetzt werden  2.623,28')).toEqual({ soli: 262_328 })
    expect(at('│  │  │  Zinsen  │  │\n│  │  Gewerbesteuer │  zur  │  Insgesamt  │\n│  │  │  Gewerbesteuer │  │\n│ Festgesetzt werden  │  9.400,00  │  112,00  │  9.512,00  │')).toEqual({ main: 940_000, interest: 11_200, total: 951_200 })
    expect(columnsAbove(rowsOf('Festgesetzt werden 1,00 2,00'), 0, 2)).toBeNull()
  })
  test('the day of the paper, not one inside the text', () => {
    expect(dayOf(rowsOf('Fällig am 15.05.2027\nDatum: 12.03.2027'))).toBe('2027-03-12')
    expect(dayOf(rowsOf('Bescheid für 2025 über die Gewerbesteuer vom 18.02.2027'))).toBe('2027-02-18')
    expect(dayOf(rowsOf('Finanzamt Musterstadt  18.10.2026\nDieser Bescheid ändert den Bescheid vom 10.08.2026.'))).toBe('2026-10-18')
    expect(dayOf(rowsOf('Stadt Beispielburg  Datum: 22. Dezember 2026  Seite: 1'))).toBe('2026-12-22')
  })
})

const cities = {
  /** Assessment, amount fixed before and change below each other; dates and amounts in two rows. */
  stacked: `Stadt Beispielhausen  Kassen- und Steueramt
Datum
12.02.2027
Buchungszeichen: 40011122  (Bei Zahlungen bitte angeben.)
Gewerbesteuer- und Zinsbescheid
Festsetzung und Berechnung
Erhebungs-  Messbetrag  Hebesatz  Jahresbetrag  Abrechnung
zeitraum
2025
Veranlagung  4.200,00 EUR  460%  19.320,00 EUR  19.320,00 EUR
Bisher festgesetzt  5.520,00 EUR
Zugang  13.800,00 EUR
2025
Nachzahlungszinsen  83,00 EUR  83,00 EUR
Bisher festgesetzt  0,00 EUR
Zugang  83,00 EUR
2027
Vorauszahlung  4.200,00 EUR  460%  19.320,00 EUR  19.320,00 EUR
Bisher festgesetzt  5.520,00 EUR
Zugang  13.800,00 EUR
Ihre Fälligkeiten
Fälligkeit(en)  15.03.2027
Veranlagung 2025  13.800,00
Betrag in EUR  13.883,00
Vorauszahlungen fällig im aktuellen Wirtschaftsjahr
Fälligkeit(en)  15.05.2027  15.8.2027  15.11.2027
Betrag in EUR  4.830,00  4.830,00  4.830,00
Vorauszahlungen fällig in 2028 und in den Folgejahren
Fälligkeit(en)  15.02  15.05  15.08  15.11
Betrag in EUR  4.830,00  4.830,00  4.830,00  4.830,00
Zinsabrechnung für Zinsen nach § 233a Abgabenordnung
Nachzahlungszinsen  83,40 EUR`,
  /** One row for each claim, scanned with the rules of the table in between. */
  ledger: `Landeshauptstadt Musterberg  Stadtkämmerei
Datum: 07.09.2026
Kassenkonto-Nr.: 5551234
Gewerbesteuerbescheid
I. Gewerbesteuer- und Vorauszahlungsfestsetzung
Forderungsart |Wirt-  Fälligkeit  Messbetrag/  |Hebe-  Steuerschuld  Erhöhungs-/
schafts-  Zerlegungsanteil|satz  Minderungsbetrag
jahr  V.H.  bisher  neu
Gewerbesteuer|  2024  |12.10.2026  815,00 EUR| 490  3.920,00 EUR  3.993,50 EUR  +73,50 EUR
Verspätzuschl|  2024  |12.10.2026  490  0,00 EUR  50,00 EUR  +50,00 EUR
Vorauszahlung|  2026  15.02.2026  490  980,00 EUR  980,00 EUR
Vorauszahlung!  2026  1!15.05.2026  .  490  980,00 EUR  980,00 EUR
Vorauszahlung|  2026  1|15.08.2026  490  980,00 EUR  980,00 EUR
Vorauszahlung!  2026  1!15.11.2026  490  980,00 EUR  998,00 EUR  +18,00 EUR
Zusätzlich sind ab dem nächsten Kalenderjahr die Vorauszahlungen zu den gesetzlichen Terminen zu entrichten.`,
  /** Several years in one notice, new amount before the old one. */
  years: `Landeshauptstadt Beispielburg  Steueramt
Datum: 22. Dezember 2026  Seite: 1
Gewerbesteuerbescheid - vorläufig -
Änderung der Gewerbesteuerfestsetzung
Jahr  Zeitraum  neuer Messbetrag  alter Messbetrag  Hebesatz %  neue Jahressteuer  alte Jahressteuer  Änderungsbetrag
BR 2023  01.01.-31.12.  17.800,00  18.200,00  450,00  80.100,00  81.900,00  -1.800,00
BR 2024  01.01.-31.12.  13.300,00  13.500,00  450,00  59.850,00  60.750,00  -900,00`,
  /** City state: the tax office writes the notice itself. */
  state: `Finanzamt Musterstadt-Nord  18.10.2026
Steuernummer 41/700/00012
Bescheid
für 2024 über die
Gewerbesteuer
Festsetzung und Abrechnung
Der Bescheid ergeht unter dem Vorbehalt der Nachprüfung nach § 164 Abs. 1 AO.
Festsetzung
│  │  │  Zinsen  │  │
│  │  Gewerbesteuer │  zur  │  Insgesamt  │
│  │  │  Gewerbesteuer │  │
│ Festgesetzt werden  │  9.400,00  │  112,00  │  9.512,00  │
│ Bereits getilgt/ausgezahlt  │  4.000,00  │  0,00  │  4.000,00  │
│ Noch zu zahlen  │  5.400,00  │  112,00  │  5.512,00  │
Gewerbesteuermessbetrag . . . . . . . . . . . . . 2.000,00
Auf diesen Betrag wurde der Hebesatz von 470 % angewendet . . . . 9.400,00`,
  /** What most smaller towns print. */
  plain: `Stadt Musterstadt  Amt für Finanzen
Gewerbesteuerbescheid für das Jahr 2025 vom 10.02.2027
Kassenzeichen 01.20033.4
Steuermessbetrag  Hebesatz  Gewerbesteuer
3.115,00 €  x  475 v. H.  =  14.796,25 €
abzüglich festgesetzte Vorauszahlungen  16.000,00 €
Erstattung  1.203,75-
Erstattungszinsen nach § 233a AO  25,00-
Verspätungszuschlag  50,00 €
Vorauszahlungen 2027
15.05.2027  3.699,00 €
15.08.2027  3.699,00 €
15.11.2027  3.699,00 €`,
}

describe('Gewerbesteuerbescheide der Städte', () => {
  test('amount fixed before and change below each other', () => {
    const r = readTrade(cities.stacked)
    expect(r.date).toBe('2027-02-12')
    expect(r.years).toEqual([{ year: 2025, base: 420_000, rate: 460, tax: 1_932_000, before: 552_000, interest: 8_300 }])
    expect(r.lines.map((l) => [l.period, l.due, l.amount])).toEqual([
      ['2027-Q2', '2027-05-15', 483_000], ['2027-Q3', '2027-08-15', 483_000], ['2027-Q4', '2027-11-15', 483_000],
      ['2028-Q1', '2028-02-15', 483_000], ['2028-Q2', '2028-05-15', 483_000], ['2028-Q3', '2028-08-15', 483_000], ['2028-Q4', '2028-11-15', 483_000],
    ])
  })
  test('one row for each claim: the new amount counts, the surcharge goes to the account', () => {
    const r = readTrade(cities.ledger)
    expect(r.years).toEqual([{ year: 2024, base: 81_500, rate: 490, tax: 399_350, before: 392_000, interest: null }])
    expect(r.lines).toContainEqual({ tax: 'gewst', kind: 'fee', period: '2024', due: '2026-10-12', amount: 5_000, paid: 0, paidOn: null })
    expect(r.lines.filter((l) => l.kind === 'assessment').map((l) => [l.period, l.amount])).toEqual([['2026-Q1', 98_000], ['2026-Q2', 98_000], ['2026-Q3', 98_000], ['2026-Q4', 99_800]])
  })
  test('several years in one notice', () => {
    expect(readTrade(cities.years).years).toEqual([
      { year: 2023, base: 1_780_000, rate: 450, tax: 8_010_000, before: 8_190_000, interest: null },
      { year: 2024, base: 1_330_000, rate: 450, tax: 5_985_000, before: 6_075_000, interest: null },
    ])
    // The scan spoils the new amount of 2024: the old one is no answer.
    expect(readTrade(cities.years.replace('59.850,00', '59.580,00')).years.map((y) => y.year)).toEqual([2023])
  })
  test('city states: the layout of the tax office', () => {
    expect(readTrade(cities.state).years).toEqual([{ year: 2024, base: 200_000, rate: 470, tax: 940_000, before: 400_000, interest: 11_200 }])
  })
  test('refund with the minus behind the amount', () => {
    const r = readTrade(cities.plain)
    expect(r.years).toEqual([{ year: 2025, base: 311_500, rate: 475, tax: 1_479_625, before: 1_600_000, interest: -2_500 }])
    expect(r.lines.map((l) => [l.kind, l.period, l.amount])).toEqual([['fee', '2025', 5_000], ['assessment', '2027-Q2', 369_900], ['assessment', '2027-Q3', 369_900], ['assessment', '2027-Q4', 369_900]])
  })
  test('nothing is invented when the figures do not prove each other', () => {
    expect(readTrade('Gewerbesteuerbescheid 2025\nMessbetrag 100,00 Hebesatz 400 % Gewerbesteuer 410,00').years).toEqual([])
  })
})

/** Invented data in the published format "Digitaler Gewerbesteuerbescheid" 1.3. */
const claim = (kind: string, year: number, now: string, before: string | null, requests: [string, string][], extra = '', state = 'SOLL') => `<festsetzungsAngaben>
  <abgabeart listURI="urn:x"><code>${kind}</code></abgabeart><festsetzungsart><code>AE</code></festsetzungsart><erhebungszeitraum><bezugsjahr>${year}</bezugsjahr></erhebungszeitraum>
  <festsetzungAktuell>${now}</festsetzungAktuell>${before === null ? '' : `<festsetzungBisher>${before}</festsetzungBisher>`}
  <zahlungsaufforderungsAngaben><SOLLoderIST><code>${state}</code></SOLLoderIST>${requests.map(([amount, due]) => `<zahlungsaufforderung><betrag>${amount}</betrag><faelligkeit>${due}</faelligkeit></zahlungsaufforderung>`).join('')}</zahlungsaufforderungsAngaben>
</festsetzungsAngaben>${extra}`
const once = (day: string) => `<zahlungBis>${day}</zahlungBis>`
const data = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?>
<gewst:bescheide.gewerbesteuer.generisch.0010 xmlns:gewst="http://www.esteuer.de/gewerbesteuer-bescheide/1.3/"><briefkopf><bescheidDatum>2027-02-12</bescheidDatum></briefkopf>${inner}</gewst:bescheide.gewerbesteuer.generisch.0010>`

describe('Digitaler Gewerbesteuerbescheid', () => {
  test('tax, interest, surcharge and prepayments out of the data', () => {
    const r = readTradeData(data(`<gwstVeranlagung>${claim('GV', 2025, '19320.00', '5520.00', [['13800.00', once('2027-03-15')]], '<messbetrag>4200.00</messbetrag><hebesatz>460</hebesatz>')}</gwstVeranlagung>
      <gwstVerspaetungszuschlag>${claim('VS', 2025, '75.00', '0.00', [['75.00', once('2027-03-15')]])}</gwstVerspaetungszuschlag>
      <gwstZinsen>${claim('ZS', 2025, '83.00', '0.00', [['83.00', once('2027-03-15')]])}</gwstZinsen>
      <gwstVorauszahlungen>${claim('JV', 2027, '19320.00', '5520.00', [])}</gwstVorauszahlungen>
      <gwstVorauszahlungen>${claim('VZ', 2027, '4830.00', '1380.00', [['4830.00', once('2027-05-15')]])}</gwstVorauszahlungen>
      <gwstVorauszahlungen>${claim('VZ', 2028, '4830.00', null, [['4830.00', '<regelmaessig><zahlungAb>2028-02-15</zahlungAb><wiederholung><code>VJ</code></wiederholung></regelmaessig>']])}</gwstVorauszahlungen>
      <bescheidKennzeichnung><kennzeichnungCode><code>13</code></kennzeichnungCode></bescheidKennzeichnung>`))
    expect(r.years).toEqual([{ year: 2025, base: 420_000, rate: 460, tax: 1_932_000, before: 552_000, interest: 8_300 }])
    expect(r).toMatchObject({ date: '2027-02-12', reserved: true, provisional: false })
    expect(r.lines.map((l) => [l.kind, l.period, l.due, l.amount])).toEqual([
      ['fee', '2025', '2027-03-15', 7_500], ['assessment', '2027-Q2', '2027-05-15', 483_000],
      ['assessment', '2028-Q1', '2028-02-15', 483_000], ['assessment', '2028-Q2', '2028-05-15', 483_000], ['assessment', '2028-Q3', '2028-08-15', 483_000], ['assessment', '2028-Q4', '2028-11-15', 483_000],
    ])
  })
  test('what is already paid comes from the payment requests', () => {
    const [y] = readTradeData(data(`<gwstVeranlagung>${claim('GV', 2024, '9400.00', null, [['-600.00', once('2027-03-15')]], '<messbetrag>2000</messbetrag><hebesatz>470</hebesatz>', 'IST')}</gwstVeranlagung>`)).years
    expect(y).toMatchObject({ tax: 940_000, before: 1_000_000 })
  })
  test('only the data of a trade tax notice counts', () => {
    const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) })
    expect(tradeDataIn([file('factur-x.xml', '<Invoice/>'), file('Gewerbesteuer-XML.xml', data(''))])).toContain('bescheidDatum')
    expect(tradeDataIn([file('factur-x.xml', '<Invoice/>')])).toBeNull()
  })
})

describe('Vorauszahlungsbescheide', () => {
  const read = (text: string, tax: 'est' | 'kst' | 'gewst' = 'est') => readPrepayments(rowsOf(text), tax).lines
  test('one row for each date, the columns are named', () => {
    const lines = read(`Bescheid für 2027 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung der Vorauszahlungen
fällig am  Einkommensteuer  Kirchensteuer  Solidaritätszuschlag  Insgesamt
10.03.2027  2.500,00  200,00  137,50  2.837,50
10.06.2027  2.500,00  200,00  137,50  2.837,50`)
    expect(lines).toEqual([
      { tax: 'est', kind: 'assessment', period: '2027-Q1', due: '2027-03-10', amount: 283_750, soli: 13_750, church: 20_000, paid: 0, paidOn: null },
      { tax: 'est', kind: 'assessment', period: '2027-Q2', due: '2027-06-10', amount: 283_750, soli: 13_750, church: 20_000, paid: 0, paidOn: null },
    ])
  })
  test('the same amount on several days, the year only once', () => {
    expect(read('Vorauszahlungen zur Körperschaftsteuer ab 2027\nam 10.03., 10.06., 10.09. und 10.12. je  1.000,00  55,00', 'kst').map((l) => [l.period, l.due, l.amount, l.soli])).toEqual([
      ['2027-Q1', '2027-03-10', 105_500, 5_500], ['2027-Q2', '2027-06-10', 105_500, 5_500], ['2027-Q3', '2027-09-10', 105_500, 5_500], ['2027-Q4', '2027-12-10', 105_500, 5_500],
    ])
  })
  test('an amount without its day is left to the person', () => {
    const r = readPrepayments(rowsOf('Vorauszahlungen fällig im aktuellen Jahr\nFälligkeit(en) 15.02.2027 15.05.2027 15.08.2027 15.11.2027\nBetrag in EUR 17.130,40'), 'gewst')
    expect(r).toEqual({ lines: [], unclear: ['Betrag in EUR 17.130,40'] })
  })
})

describe('Kontoauszug, Mahnung, Säumniszuschläge und Zinsen', () => {
  const statement = `Steuerart: Einkommensteuer
Zeitraum: 2025
Abfragedatum: 30.06.2027 15:55:36
Einkommensteuer
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
2025  28.06.2027  1.688,00  Veranlagung
Zwischensumme:  1.688,00
Solidaritätszuschlag zur Einkommenst.
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
2025  28.06.2027  92,60  Veranlagung
Zwischensumme:  92,60
Kirchensteuer (evangelisch)
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
2025  28.06.2027  129,10  Veranlagung
Zwischensumme:  129,10
Gesamtsumme:  1.909,70`

  test('account query of Mein ELSTER: surcharge and church tax belong to the same amount', () => {
    const r = readAccount(statement)
    expect(paperOf(statement)).toBe('statement')
    expect(readAccount(statement.replaceAll('Zwischensumme:', '')).lines[0]!.amount).toBe(190_970)
    expect(r).toEqual({ date: '2027-06-30', lines: [{ tax: 'est', kind: 'assessment', period: '2025', due: '2027-06-28', amount: 190_970, soli: 9_260, church: 12_910, paid: 0, paidOn: null }], unclear: [], printed: 190_970, open: false })
  })
  test('assessments and payments of several taxes', () => {
    const r = readAccount(`Kontoauszug zum Steuerkonto  Stand vom 31.03.2027
Umsatzsteuer
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
Jan 2027  10.02.2027  1.234,00  Voranmeldung
Jan 2027  12.02.2027  -1.234,00  Zahlung
Feb 2027  10.03.2027  -310,00  Voranmeldung
1. Vj. 2027  10.03.2027  500,00  Vorauszahlung Einkommensteuer
Lohnsteuer
Jan 2027  10.02.2027  560,00  Anmeldung
Jan 2027  20.02.2027  5,50  Säumniszuschlag`)
    expect(r.lines.map((l) => [l.tax, l.kind, l.period, l.amount, l.paid, l.paidOn])).toEqual([
      ['ust', 'assessment', '2027-01', 123_400, 123_400, '2027-02-12'], ['ust', 'assessment', '2027-02', -31_000, 0, null], ['est', 'assessment', '2027-Q1', 50_000, 0, null],
      ['lsta', 'assessment', '2027-01', 56_000, 0, null], ['lsta', 'fee', '2027-01', 550, 0, null],
    ])
  })
  test('a payment without its assessment keeps the amount open', () => {
    expect(readAccount('Steuerkonto\nZahlungen und Erstattungen\nUmsatzsteuer Feb 2027 10.03.2027 -310,00 Lastschrift').lines).toEqual([{ tax: 'ust', kind: 'assessment', period: '2027-02', due: null, amount: null, paid: 31_000, paidOn: '2027-03-10' }])
  })
  const reminder = `Finanzamt Musterstadt  Datum 26.03.2027
Mahnung
Folgende Beträge haben Sie noch nicht gezahlt:
Abgabeart  Zeitraum  fällig am  Rückstand EUR  Säumniszuschläge EUR
Umsatzsteuer  Jan 2027  10.02.2027  1.234,00  24,00
Lohnsteuer  Februar 2027  10.03.2027  560,00  5,50
Einkommensteuer  1. Vj. 2027  10.03.2027  500,00  5,00
Kirchensteuer ev  1. Vj. 2027  10.03.2027  40,00
Summe  2.334,00  34,50
Gesamtbetrag  2.368,50`
  test('reminder: what is open, and the late payment penalties as amounts of their own', () => {
    const r = readAccount(reminder)
    expect(paperOf(reminder)).toBe('reminder')
    expect(r).toMatchObject({ date: '2027-03-26', open: true, printed: 236_850, unclear: [] })
    expect(r.lines.map((l) => [l.tax, l.kind, l.period, l.amount, l.church ?? 0])).toEqual([
      ['ust', 'assessment', '2027-01', 123_400, 0], ['ust', 'fee', '2027-01', 2_400, 0], ['lsta', 'assessment', '2027-02', 56_000, 0], ['lsta', 'fee', '2027-02', 550, 0], ['est', 'assessment', '2027-Q1', 54_000, 4_000], ['est', 'fee', '2027-Q1', 500, 0],
    ])
  })
  test('reminder of a town', () => {
    const r = readAccount('Stadtkasse Musterstadt\nMahnung vom 05.03.2027\nGewerbesteuer Vorauszahlung 1. Vj. 2027 15.02.2027 3.699,00\nMahngebühr 2027 12,50\nSäumniszuschlag Gewerbesteuer 1. Vj. 2027 36,50\nZu zahlen bis zum 19.03.2027 3.748,00')
    expect(r.lines.map((l) => [l.tax, l.kind, l.period, l.due, l.amount])).toEqual([['gewst', 'assessment', '2027-Q1', '2027-02-15', 369_900], ['gewst', 'fee', '2027', '2027-03-19', 1_250], ['gewst', 'fee', '2027-Q1', '2027-03-19', 3_650]])
    expect(r.printed).toBe(374_800)
  })
  test('late payment penalties and interest under § 233a AO', () => {
    const late = 'Finanzamt Musterstadt\nDatum: 20.04.2027\nSäumniszuschläge zur Umsatzsteuer\nZeitraum  fällig am  Betrag EUR\nJan 2027  27.04.2027  24,00'
    expect(paperOf(late)).toBe('late')
    expect(readAccount(late).lines).toEqual([{ tax: 'ust', kind: 'fee', period: '2027-01', due: '2027-04-27', amount: 2_400, paid: 0, paidOn: null }])
    const interest = `Finanzamt Musterstadt
Datum: 20.04.2027
Bescheid für 2024 über Zinsen zur Umsatzsteuer
Unterschiedsbetrag zu Ihren Ungunsten  12.300,00
12.300,00 € vom 01.04.2026 bis 23.04.2027
(9 volle Monate zu 0,15 % = 1,35 %)  166,05
festzusetzende Zinsen (Nachzahlungszinsen)  166,00
Bitte zahlen Sie 166,00 € bis zum 25.05.2027`
    expect(paperOf(interest)).toBe('interest')
    expect(readAccount(interest).lines).toEqual([{ tax: 'ust', kind: 'interest', period: '2024', due: '2027-05-25', amount: 16_600, paid: 0, paidOn: null }])
  })
  test('what kind of paper it is', () => {
    expect(paperOf('Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer\nFestgesetzt werden 1,00\nVorauszahlungen 2027')).toBe('assessment')
    expect(paperOf('Bescheid für 2027 über Einkommensteuer\nFestsetzung der Vorauszahlungen')).toBe('prepayment')
    expect(paperOf('Vorauszahlungsbescheid Gewerbesteuer 2027')).toBe('prepayment')
    expect(paperOf('Gewerbesteuer- und Zinsbescheid')).toBe('assessment')
    expect(paperOf('Guten Tag')).toBeNull()
  })
  test('a row nobody can place is named, not dropped', () => {
    expect(readAccount('Steuerkonto\nVollstreckungskosten 05.03.2027 33,00').unclear).toEqual(['Vollstreckungskosten 05.03.2027 33,00'])
  })
})

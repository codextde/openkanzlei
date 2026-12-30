import { beforeAll, describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import type { Client } from '../../src/server/module.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { bookDepreciation } from '../../src/server/modules/assets/service.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { bookOverdrawn } from '../../src/server/modules/closing/eur/booking.ts'
import { eurFiling } from '../../src/server/modules/closing/eur/filing.ts'
import { eurInput, saveEurInput } from '../../src/server/modules/closing/eur/input.ts'
import { overdrawnInterest } from '../../src/server/modules/closing/eur/interest.ts'
import { eurReturn } from '../../src/server/modules/closing/eur/return.ts'
import { savePartnerAsset, savePartnerEntry } from '../../src/server/modules/closing/partnerBooks.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const address = { taxNumber: '192/5000/1265', state: 'NW', taxOffice: '5192', street: 'Musterstraße 1', zip: '40476', city: 'Düsseldorf' }
const owner = { legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist', fiscalYearStart: '2025-01-01', ...address } as const
const yearOf = (c: Client, name = '2025'): FiscalYear => fiscalYears(w.db, c.id).find((y) => y.name === name)!
const at = (date: string, account: string, contra: string, euro: number): EntryInput => ({ date, amount: euro * 100, side: 'S', account, contra, taxKey: '40' })
const person = (extra: Partial<ShareholderInput>): ShareholderInput => ({ name: 'Muster', firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...extra })

/** Profit 36,800, of which 300 for entertainment count as refused; drawn 90,000, paid in 10,000. */
function shop(extra: Partial<Parameters<typeof testClient>[1]> = {}): Client {
  const c = testClient(w.db, { ...owner, ...extra })
  addFiscalYear(w.db, c.id, '2026-01-01')
  post(w.db, c.id, [
    at('2025-02-14', '1200', '8400', 60_000), at('2025-03-14', '4210', '1200', 12_000), at('2025-04-14', '4650', '1200', 1_000),
    at('2025-06-30', '2118', '1200', 5_000), at('2025-06-30', '2126', '1200', 1_500), at('2025-06-30', '2120', '1200', 4_000),
    at('2025-07-01', '1800', '1200', 90_000), at('2025-07-02', '1200', '1890', 10_000),
  ])
  return c
}
const settle = (c: Client) => saveEurInput(w.db, c, yearOf(c), {
  interest: { fixed: { '2120': 1_000_00 } }, people: { owner: { carried: { overdrawing: 5_000_00, withdrawals: 200_000_00, deposits: 50_000_00 } } },
}, null)
const lines = (c: Client, annex: 'euer' | 'aveuer' | 'sz', name = '2025') =>
  new Map(eurReturn(w.db, c, yearOf(c, name)).annexes.find((a) => a.id === annex)!.sections.flatMap((s) => s.rows.map((r) => [`${r.line}/${r.kz ?? ''}`, r.amount === null ? null : r.amount / 100] as const)))
const pick = (rows: Map<string, number | null>, ...keys: string[]) => keys.map((k) => rows.get(k))

describe('Anlage EÜR', () => {
  test('Zeilen des amtlichen Vordrucks 2025 mit Summen, Schuldzinsen und Hinzurechnung nach § 4 Abs. 4a EStG', () => {
    const c = shop()
    settle(c)
    const form = lines(c, 'euer')
    expect(pick(form, '15/112', '23/159', '39/150', '63/175', '63/165', '55/232', '56/234', '75/199')).toEqual([60_000, 60_000, 12_000, 700, 300, 2_500, 8_000, 23_200])
    expect(pick(form, '92/290', '95/293', '96/271', '97/219', '106/122', '107/123')).toEqual([36_800, 36_800, 2_910, 39_710, 90_000, 10_000])
  })

  test('Anlage SZ: 6 % von 48.500 € kumulierter Überentnahme, das nächste Jahr schreibt fort', () => {
    const c = shop()
    settle(c)
    const form = lines(c, 'sz')
    expect(pick(form, '5/', '6/', '8/152', '11/', '12/100', '14/210', '15/', '16/315', '17/')).toEqual([60_000, 23_200, 300, 36_500, 90_000, 10_000, 43_500, 5_000, 48_500])
    expect(pick(form, '19/325', '20/', '22/335', '23/', '24/', '25/', '26/', '28/', '29/', '30/')).toEqual([200_000, 290_000, 50_000, 60_000, 230_000, 2_910, 8_000, 2_050, 5_950, 2_910])
    expect(pick(lines(c, 'sz', '2026'), '16/315', '19/325', '22/335', '30/')).toEqual([48_500, 290_000, 60_000, 0])
    expect(pick(lines(c, 'euer', '2026'), '97/271')).toEqual([0])
  })

  test('Anlage AVEÜR: Kfz des Vorjahres und neue Maschine stehen in ihren Zeilen und passen zur AfA der Anlage EÜR', () => {
    const c = testClient(w.db, { ...owner, fiscalYearStart: '2024-01-01' })
    addFiscalYear(w.db, c.id, '2025-01-01')
    const linear = (months: number) => ({ tax: { method: { kind: 'linear' as const, months } } })
    saveAsset(w.db, c.id, { name: 'Transporter', account: '0350', acquired: '2024-01-05', cost: 36_000_00, plans: linear(72) })
    saveAsset(w.db, c.id, { name: 'Drehbank', account: '0210', acquired: '2025-01-10', cost: 12_000_00, plans: linear(60) })
    for (const name of ['2024', '2025']) bookDepreciation(w.db, c.id, yearOf(c, name).id, { mode: 'year' })
    const form = lines(c, 'aveuer')
    expect(pick(form, '40/400', '41/401', '42/402', '44/404', '46/406')).toEqual([36_000, 30_000, 0, 6_000, 24_000])
    expect(pick(form, '55/420', '57/422', '59/424', '61/426', '63/490')).toEqual([0, 12_000, 2_400, 9_600, 8_400])
    expect(pick(lines(c, 'euer'), '33/130')).toEqual([8_400])
    expect(eurReturn(w.db, c, yearOf(c)).findings.filter((f) => f.text.includes('AVEÜR'))).toEqual([])
    post(w.db, c.id, [at('2025-12-31', '4830', '0210', 100)])
    expect(eurReturn(w.db, c, yearOf(c)).findings.some((f) => f.text.includes('Zeile 63 der Anlage AVEÜR'))).toBe(true)
  })

  test('Körperschaften füllen nur die Zeilen bis zur Summe der Betriebsausgaben aus', () => {
    const c = testClient(w.db, { ...owner, legalForm: 'verein' })
    const r = eurReturn(w.db, c, yearOf(c))
    expect([r.annexes.map((a) => a.id), r.annexes[0]!.sections.some((s) => s.title.startsWith('3.'))]).toEqual([['euer', 'aveuer'], false])
    expect(overdrawnInterest(w.db, c, yearOf(c))).toBeNull()
  })
})

describe('Personengesellschaft mit Einnahmenüberschussrechnung', () => {
  type Kind = 'special' | 'supplement'
  function firm(): { c: Client; anna: number; bernd: number } {
    const c = testClient(w.db, { ...owner, legalForm: 'ohg' })
    addFiscalYear(w.db, c.id, '2026-01-01')
    const [anna, bernd] = [['Anna', '1800'], ['Bernd', '1801']].map(([name, nr]) => saveShareholder(w.db, c, person({ name, denominator: 2, privateAccounts: [nr!], taxNumber: '192/5000/1273' }))) as [number, number]
    return { c, anna, bernd }
  }
  const book = (c: Client, shareholderId: number, debit: string, credit: string, euro: number, text = 'Test') =>
    savePartnerEntry(w.db, c, yearOf(c), { shareholderId, kind: 'special', date: '2025-06-30', debit, credit, amount: euro * 100, opening: false, text }, null)
  const own = (c: Client, shareholderId: number, kind: Kind, account: string, name: string, euro: number, life: { months?: number; rate?: number } = {}, more: object = {}) =>
    savePartnerAsset(w.db, c, yearOf(c), { shareholderId, kind, account, name, acquired: '2025-01-01', cost: euro * 100, months: null, rate: null, takenOn: null, takenValue: null, leftOn: null, ...life, ...more })
  const rowsOf = (c: Client, title: string, name = '2025') =>
    new Map(eurReturn(w.db, c, yearOf(c, name)).annexes.find((a) => a.title === title)!.sections.flatMap((s) => s.rows.map((r) => [`${r.line}/${r.kz ?? ''}`, r.amount === null ? null : r.amount / 100] as const)))

  test('Anlagen SE und AVSE: nur Bezahltes, jede Ausgabe in ihrer Zeile, die übrigen mit Namen', () => {
    const { c, anna } = firm()
    own(c, anna, 'special', '0100', 'Grundstück Halle', 50_000)
    own(c, anna, 'special', '0200', 'Halle', 200_000, { rate: 300 })
    own(c, anna, 'special', '0300', 'Pkw Kombi', 36_000, { months: 72 })
    own(c, anna, 'special', '0300', 'Hubwagen', 1_200, { months: 60 })
    for (const [debit, credit, euro, text] of [
      ['2200', '4000', 12_000], ['2200', '4100', 18_000], ['5100', '2100', 3_000], ['5200', '2100', 1_200], ['5300', '2100', 400], ['5400', '2100', 500], ['5500', '2100', 250, 'Fachseminar'],
      ['2200', '3100', 100_000], ['3100', '2100', 8_000], ['0500', '2100', 5_000], ['5500', '3200', 700, 'Gutachten'],
    ] as const) book(c, anna, debit, credit, euro, text)
    const r = eurReturn(w.db, c, yearOf(c))
    expect(r.annexes.map((a) => a.title)).toEqual(['Anlage EÜR', 'Anlage AVEÜR', 'Anlage SE, Anna', 'Anlage AVSE, Anna'])
    const se = rowsOf(c, 'Anlage SE, Anna')
    expect(pick(se, '8/200', '9/202', '10/204', '18/159')).toEqual([12_000, 0, 18_000, 30_000])
    expect(pick(se, '24/136', '26/130', '35/151', '43/223', '49/232', '50/234', '54/183', '64/146', '69/199')).toEqual([6_000, 6_240, 1_200, 500, 0, 3_000, 250, 400, 17_590])
    expect(pick(se, '70/', '71/', '86/290', '89/293', '90/271', '91/219', '92/')).toEqual([30_000, 17_590, 12_410, 12_410, 0, 12_410, 12_410])
    expect(r.annexes[2]!.sections.flatMap((s) => s.rows).find((x) => x.kz === '183')!.note).toBe('Fachseminar')
    expect(r.findings.some((f) => f.text.includes('Anna') && f.text.includes('700,00 €'))).toBe(true)
    const av = rowsOf(c, 'Anlage AVSE, Anna')
    expect(pick(av, '7/100', '9/102', '11/106', '14/112', '16/114', '18/116', '25/190')).toEqual([0, 50_000, 50_000, 200_000, 6_000, 194_000, 6_000])
    expect(pick(av, '45/402', '47/404', '49/406', '60/422', '62/424', '64/426', '66/490')).toEqual([36_000, 6_000, 30_000, 1_200, 240, 960, 6_240])
    // The form of 2026 has one line more from line 21 on; the asset list starts with last year's values.
    expect(pick(rowsOf(c, 'Anlage SE, Anna', '2026'), '25/136', '27/130', '70/199', '87/290')).toEqual([6_000, 6_240, 12_240, -12_240])
    expect(pick(rowsOf(c, 'Anlage AVSE, Anna', '2026'), '12/110', '13/111', '14/112', '18/116')).toEqual([200_000, 194_000, 0, 188_000])
  })

  test('Fahrten mit dem eigenen Pkw und Versicherungen des Gebäudes haben ihre Zeile, abgeschriebene Güter bleiben bei den Anschaffungskosten', () => {
    const { c, anna } = firm()
    book(c, anna, '5300', '2100', 1_260, 'Fahrten zu Märkten mit eigenem Pkw, 0,30 € je km')
    book(c, anna, '5300', '2100', 80, 'Bahnfahrt zur Messe')
    book(c, anna, '5400', '2100', 248, 'Gebäudeversicherung Scheune')
    book(c, anna, '5400', '2100', 90, 'Beitrag Berufsverband')
    own(c, anna, 'special', '0300', 'Waage', 600, { months: 12 })
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '35/151', '43/223', '64/146', '65/147')).toEqual([248, 90, 80, 1_260])
    expect(pick(rowsOf(c, 'Anlage AVSE, Anna', '2026'), '58/420', '59/421', '62/424', '64/426')).toEqual([600, 0, 0, 0])
  })

  test('Umsatzsteuer aus Sondereinnahmen und -ausgaben hat ihre eigenen Zeilen, mit Bilanz ist sie neutral', () => {
    const { c, anna } = firm()
    for (const [debit, credit, euro] of [['2200', '4100', 10_000], ['2200', '4800', 1_900], ['5200', '2100', 1_000], ['5800', '2100', 190], ['5810', '2100', 1_500], ['2200', '4810', 60]] as const) book(c, anna, debit, credit, euro)
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '10/204', '12/140', '13/141', '18/159', '51/185', '52/186', '86/290')).toEqual([10_000, 1_900, 60, 11_960, 190, 1_500, 9_270])
    w.db.run("UPDATE clients SET profitMethod = 'bilanz' WHERE id = ?", [c.id])
    expect(() => savePartnerEntry(w.db, { ...c, profitMethod: 'bilanz' }, yearOf(c), { shareholderId: anna, kind: 'special', date: '2025-06-30', debit: '2200', credit: '4800', amount: 100, opening: false, text: 'Test' }, null)).toThrow('kein Ertrag')
  })

  test('Elektroauto des Gesellschafters: Nummer, Antrieb, 1 %, Wege zum Betrieb und der Deckel mit einem Viertel der Abschreibung', () => {
    const { c, anna, bernd } = firm()
    const car = (euro: number, more: object = {}) => ({ drive: 'electric' as const, listPrice: euro * 100, commuteKm: 0, commuteDays: null, logbook: null, ...more })
    const id = own(c, anna, 'special', '0300', 'Elektroauto Anna', 36_000, { months: 72 }, { car: car(40_000, { commuteKm: 30 }) })
    book(c, anna, '5400', '2100', 1_000, 'Kfz-Versicherung')
    book(c, anna, '5300', '2100', 890, 'Ladestrom')
    // A quarter of 40,000 euros: 1 % for twelve months; the ways to the business stay below the distance allowance.
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '15/106', '63/145', '64/146', '66/142', '67/176', '86/290')).toEqual([1_200, 1_000, 890, 1_080, 1_080, -6_690])
    const annexes = eurReturn(w.db, c, yearOf(c)).annexes
    const text = (title: string, id: string) => annexes.find((a) => a.title === title)!.sections.flatMap((s) => s.rows).find((r) => r.id === id)!.text
    expect([text('Anlage SE, Anna', 'head.number'), text('Anlage AVSE, Anna', 'head.number'), text('Anlage AVSE, Anna', 'avse.407')]).toEqual(['1', '1', 'Ja'])

    // BMF of 5.11.2021, Rn. 15: 1,500 + 1,000 + 890 euros, 17 % of the kilometres are private.
    const asset = { shareholderId: anna, kind: 'special' as const, account: '0300', name: 'Elektroauto Anna', acquired: '2025-01-01', cost: 36_000_00, months: 72, rate: null, takenOn: null, takenValue: null, leftOn: null }
    const change = (terms: ReturnType<typeof car>, fy = yearOf(c)) => savePartnerAsset(w.db, c, fy, { ...asset, car: terms }, id)
    change(car(40_000, { logbook: { total: 10_000, private: 1_700, commute: 0 } }))
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '15/106')).toEqual([576.3])
    // Rn. 13: a list price above the limit counts by half, the costs with half the depreciation are the cap.
    change(car(130_000, { commuteKm: 0 }))
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '15/106')).toEqual([4_890])
    // Next year's terms leave this year alone, and the logbook speaks for its own year.
    change(car(40_000, { logbook: { total: 10_000, private: 5_000, commute: 0 } }))
    change(car(20_000), yearOf(c, '2026'))
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '15/106')).toEqual([1_695])
    expect(pick(rowsOf(c, 'Anlage SE, Anna', '2026'), '15/106')).toEqual([600])

    own(c, bernd, 'special', '0300', 'Kombi Bernd', 30_000, { months: 60 })
    expect(eurReturn(w.db, c, yearOf(c)).findings.some((f) => f.text.includes('Bernd') && f.text.includes('Antrieb'))).toBe(true)
    expect(() => saveShareholder(w.db, c, person({ name: 'Clara', number: 2 }))).toThrow('schon jemand')
  })

  test('Abgang aus dem Sonderbetriebsvermögen: Buchwert als Einnahme und Ausgabe, das Ergebnis bleibt', () => {
    const { c, anna } = firm()
    own(c, anna, 'special', '0100', 'Parkplatz', 9_000, {}, { leftOn: '2025-08-31' })
    book(c, anna, '2200', '4300', 1_500, 'Verkauf Parkplatz über Buchwert')
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '11/206', '14/102', '32/135', '86/290')).toEqual([1_500, 9_000, 9_000, 1_500])
    expect(pick(rowsOf(c, 'Anlage AVSE, Anna'), '9/102', '10/105', '11/106')).toEqual([9_000, 9_000, 0])
    expect(eurReturn(w.db, c, yearOf(c)).annexes[2]!.sections[0]!.rows.find((x) => x.line === 7)!.text).toBe('Ja')
  })

  test('Anlage ER: Beispiel der amtlichen Anleitung, dazu ein Minderwert', () => {
    const { c, bernd } = firm()
    own(c, bernd, 'supplement', '0200', 'Grund und Boden', 5_000)
    own(c, bernd, 'supplement', '0300', 'Gebäude', 30_000, { rate: 50 })
    const er = rowsOf(c, 'Anlage ER, Bernd')
    expect(pick(er, '7/100', '7/101', '7/102', '8/110', '8/111', '8/112')).toEqual([0, 5_000, 0, 0, 30_000, -150])
    expect(pick(er, '21/810', '35/820', '36/', '37/', '38/830', '41/889')).toEqual([-150, 0, -150, 0, -150, -150])
    expect(pick(rowsOf(c, 'Anlage ER, Bernd', '2026'), '7/100', '8/110', '8/111', '8/112')).toEqual([5_000, 29_850, 0, -150])
    own(c, bernd, 'supplement', '0400', 'Maschinen', -10_000, { months: 60 })
    expect(pick(rowsOf(c, 'Anlage ER, Bernd'), '28/425', '28/426', '28/427', '35/820', '37/', '38/830')).toEqual([0, 10_000, -2_000, -2_000, -2_000, 1_850])
  })

  test('Von Hand gebuchte Bestände und Werte ohne Wirtschaftsgut stehen auch in den Anlagen', () => {
    const { c, anna } = firm()
    const typed = (kind: Kind, debit: string, credit: string, euro: number, opening = false) => savePartnerEntry(w.db, c, yearOf(c), { shareholderId: anna, kind, date: opening ? '2025-01-01' : '2025-09-30', debit, credit, amount: euro * 100, opening, text: 'Von Hand' }, null)
    typed('special', '0400', '2000', 2_500, true)
    typed('special', '2000', '3100', 40_000, true)
    expect(eurReturn(w.db, c, yearOf(c)).annexes.map((a) => a.title)).toEqual(['Anlage EÜR', 'Anlage AVEÜR', 'Anlage AVSE, Anna'])
    expect(pick(rowsOf(c, 'Anlage AVSE, Anna'), '86/500', '87/501', '88/502', '90/506')).toEqual([2_500, 2_500, 0, 2_500])
    typed('supplement', '0600', '2000', 4_000, true)
    typed('supplement', '5500', '0600', 1_000)
    typed('supplement', '2200', '4000', 300)
    expect(pick(rowsOf(c, 'Anlage ER, Anna'), '20/710', '20/711', '20/712', '34/715', '34/716', '34/717', '38/830')).toEqual([4_000, 0, -1_000, 0, 300, -300, -700])
  })

  test('Bilanz: auch geschuldete Sonderzinsen sind der Vorschlag, die Eingabe geht vor', () => {
    const c = testClient(w.db, { ...owner, legalForm: 'ohg', profitMethod: 'bilanz' })
    const id = saveShareholder(w.db, c, person({ name: 'Anna', privateAccounts: ['1800'] }))
    book(c, id, '5100', '2100', 3_000)
    book(c, id, '5100', '3200', 500)
    const interest = () => overdrawnInterest(w.db, c, yearOf(c))!.people[0]!
    expect([interest().booked.interest, interest().result.interest, interest().result.profit]).toEqual([3_500_00, 3_500_00, -3_500_00])
    saveEurInput(w.db, c, yearOf(c), { people: { [id]: { interest: 1_000_00 } } }, null)
    expect(interest().result.interest).toBe(1_000_00)
  })

  test('§ 4 Abs. 4a EStG: Beispiel der Anleitung zu Zeile 90, 600 € verteilen sich auf Gesamthand und Sonderbereich', () => {
    const { c, anna } = firm()
    post(w.db, c.id, [at('2025-03-01', '1200', '8400', 60_000), at('2025-06-30', '2118', '1200', 20_000), at('2025-07-01', '1800', '1200', 30_000)])
    book(c, anna, '5100', '2100', 2_000)
    const [first] = overdrawnInterest(w.db, c, yearOf(c))!.people
    expect([first!.booked.interest, first!.result.profit, first!.result.withdrawals, first!.result.deposits, first!.result.base, first!.result.added]).toEqual([2_000_00, 18_000_00, 30_000_00, 2_000_00, 10_000_00, 600_00])
    expect(pick(lines(c, 'euer'), '96/271')).toEqual([500])
    expect(eurReturn(w.db, c, yearOf(c)).findings.some((f) => f.text.startsWith('Über- und Unterentnahmen aus früheren Jahren'))).toBe(true)
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '49/232', '50/234', '89/293', '90/271', '91/219', '92/')).toEqual([0, 2_000, -2_000, 100, -1_900, -1_900])
    // The firm knows that this loan paid for fixed assets.
    saveEurInput(w.db, c, yearOf(c), { people: { [anna]: { interest: 0 } } }, null)
    expect(pick(rowsOf(c, 'Anlage SE, Anna'), '49/232', '50/234', '90/271')).toEqual([2_000, 0, 0])
    expect(pick(lines(c, 'euer'), '96/271')).toEqual([600])
  })

  test('Nur Zinsen im Sonderbereich: die Hinweise zur Überentnahme kommen auch dann', () => {
    const { c, anna } = firm()
    book(c, anna, '5100', '2100', 3_000)
    expect(eurReturn(w.db, c, yearOf(c)).findings.some((f) => f.text.startsWith('Über- und Unterentnahmen aus früheren Jahren'))).toBe(true)
  })

  test('PDF, CSV und Übermittlung enthalten die Anlagen der Gesellschafter', async () => {
    const { c, anna } = firm()
    post(w.db, c.id, [at('2025-03-01', '1200', '8400', 60_000)])
    book(c, anna, '2200', '4000', 12_000)
    book(c, anna, '5500', '2100', 250, 'Fachseminar')
    const get = (what: string) => w.fetch(`closing/${c.id}/${yearOf(c).id}/${what}`)
    const text = await (await get('euer.csv')).text()
    expect(text).toContain('"Anlage SE, Anna";"2. Sonderbetriebsausgaben";"54";"183";"Übrige unbeschränkt abziehbare Sonderbetriebsausgaben (Fachseminar)";"250,00"')
    expect((await get('euer.pdf')).headers.get('content-type')).toBe('application/pdf')
    await w.call('closing.fileEur', { clientId: c.id, fiscalYearId: yearOf(c).id, date: '2026-05-20', ticket: null, confirmed: true })
    const filing = eurFiling(w.db, yearOf(c))!
    expect(filing.xml).toContain('Fachseminar')
    expect(filing.summary).toContainEqual(['Sonderberechnung Anna', '11.750,00 €'])
  })
})

describe('Schuldzinsen bei Bilanzierung', () => {
  test('Einzelunternehmen: Umbuchung auf 2113, ein zweiter Lauf ändert nichts', () => {
    const c = shop({ profitMethod: 'bilanz' })
    settle(c)
    const fy = yearOf(c)
    // Result 36,500: entertainment is an expense in full.
    expect(overdrawnInterest(w.db, c, fy)).toMatchObject({ open: 8_000_00, added: 2_910_00 })
    expect(bookOverdrawn(w.db, c, fy, null)).toBe(2)
    const balance = (nr: string) => balances(w.db, c.id, fy, { book: 'tax' }).get(nr)?.balance ?? 0
    expect([balance('2113'), balance('2118') + balance('2120') + balance('2113')]).toEqual([2_910_00, 9_000_00])
    expect(bookOverdrawn(w.db, c, fy, null)).toBe(0)
    expect(overdrawnInterest(w.db, c, fy)!.added).toBe(2_910_00)
  })

  test('OHG, Beispiel 8 des BMF-Schreibens vom 2.11.2018 aus der Buchführung', () => {
    const c = testClient(w.db, { ...owner, legalForm: 'ohg', profitMethod: 'bilanz' })
    for (const [name, nr] of [['A', '1800'], ['B', '1801'], ['C', '1810']] as const) saveShareholder(w.db, c, person({ name, numerator: 1, denominator: 3, privateAccounts: [nr] }))
    post(w.db, c.id, [at('2025-03-01', '1200', '8400', 130_000), at('2025-06-30', '2118', '1200', 10_000), at('2025-07-01', '1800', '1200', 20_000), at('2025-07-01', '1801', '1200', 80_000), at('2025-07-01', '1810', '1200', 80_000)])
    const r = overdrawnInterest(w.db, c, yearOf(c))!
    expect(r.people.map((p) => [p.name, p.result.base, p.result.added])).toEqual([['A', 0, 0], ['B', 40_000_00, 2_400_00], ['C', 40_000_00, 2_400_00]])
    expect(r.added).toBe(4_800_00)
  })
})

describe('Abgabe von Hand', () => {
  const file = (c: Client, extra: object = {}) => w.call('closing.fileEur', { clientId: c.id, fiscalYearId: yearOf(c).id, date: '2026-05-20', ticket: 'et0815', confirmed: true, ...extra })
  test('steht danach bei den Übermittlungen, geänderte Zahlen verlangen eine Berichtigung', async () => {
    const c = shop()
    settle(c)
    await file(c)
    const filing = eurFiling(w.db, yearOf(c))!
    expect([filing.type, filing.period, filing.status, filing.ticket, filing.sentAt?.slice(0, 10), filing.corrected]).toEqual(['EUER', '2025', 'manual', 'et0815', '2026-05-20', false])
    expect(filing.summary).toContainEqual(['Steuerpflichtiger Gewinn', '39.710,00 €'])
    await expect(file(c)).rejects.toThrow('schon abgegeben')
    post(w.db, c.id, [at('2025-08-01', '4210', '1200', 100)])
    const read = await w.call('closing.eurReturn', { clientId: c.id, fiscalYearId: yearOf(c).id })
    expect(read.filing.changed).toBe(true)
    await file(c, { date: '2026-06-01', ticket: null })
    expect(eurFiling(w.db, yearOf(c))).toMatchObject({ corrected: true, status: 'manual' })
  })

  test('ohne Steuernummer geht es nicht, Hinweise müssen bestätigt werden', async () => {
    const c = shop({ taxNumber: null })
    await expect(file(c)).rejects.toThrow('Steuernummer')
    const known = shop()
    expect(eurReturn(w.db, known, yearOf(known)).findings.some((f) => f.level === 'hint')).toBe(true)
    await expect(file(known, { confirmed: false })).rejects.toThrow('Hinweis')
  })

  test('Vordruck des Jahres fehlt', () => {
    const c = testClient(w.db, { ...owner, fiscalYearStart: '2024-01-01' })
    expect(eurReturn(w.db, c, yearOf(c, '2024')).findings.some((f) => f.level === 'error' && f.text.includes('2024'))).toBe(true)
  })

  test('PDF und CSV der ganzen Erklärung', async () => {
    const c = shop()
    settle(c)
    const get = (what: string) => w.fetch(`closing/${c.id}/${yearOf(c).id}/${what}`)
    expect((await get('euer.pdf')).headers.get('content-type')).toBe('application/pdf')
    expect(await (await get('euer.csv')).text()).toContain('"96";"271";"Hinzurechnungsbetrag nach § 4 Abs. 4a EStG";"2.910,00"')
  })
})

test('Jahre, Gesellschafter und Zeilen anderer werden abgewiesen', async () => {
  const [mine, other] = [shop(), shop()]
  const key = { clientId: mine.id, fiscalYearId: yearOf(other).id }
  for (const [name, more] of [['eurReturn', {}], ['saveEur', { amounts: { 'g.240': 1 } }], ['fileEur', { date: '2026-05-20', ticket: null, confirmed: true }]] as const) await expect(w.call(`closing.${name}`, { ...key, ...more })).rejects.toThrow()
  const stranger = saveShareholder(w.db, other, person({}))
  const save = (more: object) => w.call('closing.saveEur', { clientId: mine.id, fiscalYearId: yearOf(mine).id, ...more })
  await expect(save({ people: { [stranger]: { interest: 100 } } })).rejects.toThrow('Person')
  await expect(save({ amounts: { 'g.219': 1 } })).rejects.toThrow('Zeile')
  await save({ amounts: { 'g.240': 3_000_00 } })
  expect(eurInput(w.db, yearOf(mine)).amounts).toEqual({ 'g.240': 3_000_00 })
  expect(pick(lines(mine, 'euer'), '78/240', '92/290')).toEqual([3_000, 33_800])
})

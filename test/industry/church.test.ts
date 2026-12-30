import { describe, expect, test } from 'bun:test'
import { churchAccounts } from '../../src/core/industry/church/accounts.ts'
import { assessBusiness, businessTax } from '../../src/core/industry/church/business.ts'
import { capitalTarget, consumption, openWindow } from '../../src/core/industry/church/capital.ts'
import { shiftGain, shiftTable } from '../../src/core/industry/church/shifts.ts'
import { statement } from '../../src/core/industry/church/statement.ts'
import { church } from '../../src/core/industry/packs/church.ts'
import { rateAt } from '../../src/core/industry/rates.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const rate = (key: string, date = '2026-12-31') => rateAt(church.rates!, key, date)

describe('Kapitalerhalt', () => {
  const moves = [
    { date: '2020-05-04', kind: 'stiftung' as const, amount: 500_000_00 },
    { date: '2022-03-01', kind: 'zustiftung' as const, amount: 110_200_00 },
    { date: '2024-11-01', kind: 'entnahme' as const, amount: 11_930_00 },
  ]
  const index = { 2020: 100, 2022: 110.2, 2024: 119.3, 2025: 121.9 }
  test('nominal die Summe, real jede Bewegung mit dem Index ihres Jahres', () => {
    // 500,000 × 1.219 + 110,200 × 121.9/110.2 − 11,930 × 121.9/119.3 = 609,500 + 121,900 − 12,190
    expect(capitalTarget(moves, index, '2025-12-31')).toEqual({ nominal: 598_270_00, real: 719_210_00, missing: [] })
  })
  test('ohne Indexwert gibt es keinen realen Wert, und das Jahr wird genannt', () => {
    expect(capitalTarget(moves, index, '2026-12-31')).toEqual({ nominal: 598_270_00, real: null, missing: [2026] })
    expect(capitalTarget(moves, { 2025: 121.9 }, '2025-12-31').missing).toEqual([2020, 2022, 2024])
  })
  test('Bewegungen nach dem Stichtag zählen nicht', () => {
    expect(capitalTarget(moves, index, '2021-12-31').nominal).toBe(500_000_00)
  })
  test('Zuführungen nach § 62 Abs. 4 AO im Jahr der Errichtung und in den drei Jahren danach', () => {
    expect(openWindow('2023-09-15', rate('capitalYears'))).toEqual({ from: '2023-01-01', to: '2026-12-31' })
  })
  test('Verbrauchsvermögen: gleichmäßig bis zum letzten Jahr, mindestens zehn Jahre', () => {
    expect(consumption({ foundedOn: '2022-04-01', until: 2033, left: 80_000_00, year: 2026, atLeast: rate('consumeYears') })).toEqual({ years: 8, perYear: 10_000_00, tooShort: false })
    expect(consumption({ foundedOn: '2022-04-01', until: 2029, left: 80_000_00, year: 2026, atLeast: 10 }).tooShort).toBe(true)
  })
})

describe('Umschichtungen', () => {
  test('Ergebnis ist Erlös ohne Kosten und Buchwert', () => {
    expect(shiftGain({ book: 80_000_00, proceeds: 92_500_00, costs: 300_00 })).toBe(12_200_00)
  })
  test('je Jahr mit fortgeführtem Stand', () => {
    const t = shiftTable([
      { date: '2025-04-01', book: 80_000_00, proceeds: 92_500_00, costs: 300_00 },
      { date: '2026-02-01', book: 50_000_00, proceeds: 45_000_00, costs: 0 },
      { date: '2026-06-01', book: 10_000_00, proceeds: 11_000_00, costs: 0 },
    ])
    expect(t).toEqual([
      { year: 2025, gains: 12_200_00, losses: 0, net: 12_200_00, balance: 12_200_00 },
      { year: 2026, gains: 1_000_00, losses: 5_000_00, net: -4_000_00, balance: 8_200_00 },
    ])
  })
})

describe('Vermögensübersicht', () => {
  test('Buch- und Verkehrswerte je Teil, Schulden abgezogen', () => {
    const s = statement(
      [
        { name: 'Mietshaus', kind: 'land', part: 'grundstock', book: 400_000_00, market: 650_000_00 },
        { name: 'Anleihen', kind: 'securities', part: 'grundstock', book: 100_000_00, market: null },
        { name: 'Girokonto', kind: 'cash', part: 'sonstig', book: 20_000_00, market: 20_000_00 },
      ],
      15_000_00,
    )
    expect(s.parts.map((p) => [p.part, p.book, p.market])).toEqual([['grundstock', 500_000_00, 750_000_00], ['sonstig', 20_000_00, 20_000_00]])
    // Without a market value the book value stands in, and the line says so.
    expect([s.book, s.market, s.net, s.withoutMarket]).toEqual([520_000_00, 770_000_00, 505_000_00, 1])
  })
})

describe('Betrieb gewerblicher Art', () => {
  const limits = { regular: rate('businessRegular'), unit: rate('businessUnit'), competition: rate('publicCompetition') }
  const base = { turnover: 0, sovereign: false, assets: false, lease: false, competition: false }
  test('hoheitliche Tätigkeit und Vermögensverwaltung sind keiner', () => {
    expect(assessBusiness({ ...base, turnover: 300_000_00, sovereign: true }, limits).state).toBe('sovereign')
    expect(assessBusiness({ ...base, turnover: 300_000_00, assets: true }, limits).state).toBe('assets')
  })
  test('über 45.000 Euro in der Regel, darunter nur mit besonderem Grund', () => {
    expect(assessBusiness({ ...base, turnover: 45_000_00 }, limits)).toEqual({ state: 'small', unit: false, vat: 'taxed' })
    expect(assessBusiness({ ...base, turnover: 45_000_01 }, limits).state).toBe('business')
    expect(assessBusiness({ ...base, turnover: 20_000_00, competition: true }, limits).state).toBe('business')
    expect(assessBusiness({ ...base, turnover: 5_000_00, lease: true }, limits).state).toBe('business')
  })
  test('über 130.000 Euro gilt er als eigene Einrichtung', () => {
    expect(assessBusiness({ ...base, turnover: 130_000_01 }, limits).unit).toBe(true)
  })
  test('§ 2b UStG: hoheitlich bis 17.500 Euro kein Unternehmer, darüber ist der Wettbewerb zu prüfen', () => {
    expect(assessBusiness({ ...base, sovereign: true, turnover: 17_500_00 }, limits).vat).toBe('free')
    expect(assessBusiness({ ...base, sovereign: true, turnover: 17_500_01 }, limits).vat).toBe('check')
    expect(assessBusiness({ ...base, turnover: 100_00 }, limits).vat).toBe('taxed')
  })
  test('Körperschaftsteuer nach dem Freibetrag, mit Solidaritätszuschlag', () => {
    expect(businessTax(25_000_00, { allowance: rate('allowance'), corporateTax: rate('corporateTax') })).toEqual({ taxable: 20_000_00, tax: 3_000_00, surcharge: 165_00 })
    expect(businessTax(4_000_00, { allowance: 5_000_00, corporateTax: 15 })).toEqual({ taxable: 0, tax: 0, surcharge: 0 })
    expect(rate('corporateTax', '2028-12-31')).toBe(14)
  })
})

describe('Konten', () => {
  for (const [chart, from, to] of [['skr03', '5400', '5499'], ['skr04', '8200', '8249']] as const) {
    test(`liegen im eigenen Block und auf freien Nummern (${chart})`, () => {
      const known = new Set(standardChart(chart).map((a) => a.nr))
      const mine = churchAccounts(chart)
      expect(new Set(mine.map((a) => a.nr)).size).toBe(mine.length)
      expect(mine.every((a) => a.nr >= from && a.nr <= to && !known.has(a.nr) && known.has(a.like))).toBe(true)
    })
  }
})

const w = await world()
const { call, db } = w
async function foundation(overrides: Parameters<typeof testClient>[1] = {}) {
  const c = testClient(db, { name: 'Musterstiftung', legalForm: 'stiftung', vatMethod: 'none', vatPeriod: 'none', since: '2024-02-01', ...overrides })
  await call('clients.addYear', { clientId: c.id })
  await call('industry.activatePack', { clientId: c.id, pack: 'church' })
  const fy = fiscalYears(db, c.id).find((y) => y.start === '2026-01-01')!
  return { c, fy, year: { clientId: c.id, fiscalYearId: fy.id } }
}

describe('Stiftung am Server', async () => {
  const { c, fy, year } = await foundation()
  const clientId = c.id
  const save = (more: object) => call('industry.churchSaveCapital', { clientId, date: '2026-01-10', kind: 'stiftung', amount: 100_000_00, giver: null, note: null, ...more })

  test('Zustiftung buchen: Bank an Stiftungskapital, Verzeichnis und Bücher stimmen überein', async () => {
    await expect(save({ book: true })).rejects.toThrow('Konto wählen')
    // The failed booking takes the movement back with it.
    expect((await call('industry.churchCapital', { ...year, to: fy.end })).movements).toEqual([])
    const { entryIds } = await save({ book: true, money: '1200' })
    expect(entryIds).toHaveLength(1)
    await save({ kind: 'zustiftung', amount: 5_000_00, date: '2026-03-01', book: true, money: '1200' })
    const v = await call('industry.churchCapital', { ...year, to: fy.end })
    expect([v.nominal, v.stock, v.difference, v.equity, v.nominalKept]).toEqual([105_000_00, 105_000_00, 0, 105_000_00, true])
    expect([v.real, v.missing, v.estimate, v.realGap]).toEqual([null, [2026], { year: 2025, real: 105_000_00 }, 0])
  })

  test('mit eingetragenem Index gibt es den realen Wert', async () => {
    await call('industry.churchSaveSettings', { clientId, body: 'stiftung', foundedOn: '2024-02-01', until: null, shiftsExcluded: false, goal: 'real', index: { 2026: 125 } })
    const v = await call('industry.churchCapital', { ...year, to: fy.end })
    expect([v.real, v.realGap, v.window]).toEqual([105_000_00, 0, { from: '2024-01-01', to: '2027-12-31' }])
  })

  test('Umschichtung einstellen und zurücknehmen; danach darf sich das Verzeichnis nicht ändern', async () => {
    const { id } = await call('industry.churchSaveShift', { clientId, date: '2026-05-01', name: 'Fonds', book: 40_000_00, proceeds: 46_000_00, costs: 100_00, note: null })
    post(db, clientId, [{ date: '2026-05-01', amount: 5_900_00, side: 'S', account: '1200', contra: '5410', text: 'Gewinn Fonds' }])
    await call('industry.churchBookShifts', year)
    const v = await call('industry.churchShifts', year)
    expect([v.net, v.ledger, v.reserve, v.booked, v.usable]).toEqual([5_900_00, 5_900_00, 5_900_00, true, 5_900_00])
    await expect(call('industry.churchBookShifts', year)).rejects.toThrow('schon eingestellt')
    await expect(call('industry.churchRemoveShift', { clientId, id })).rejects.toThrow('zuerst zurücknehmen')
    const capital = await call('industry.churchCapital', { ...year, to: fy.end })
    // The transfer moves the result inside the equity, it does not count twice.
    expect([capital.kept, capital.equity]).toEqual([110_900_00, 110_900_00])
    await call('industry.churchUnbookShifts', year)
    expect((await call('industry.churchShifts', year)).reserve).toBe(0)
    await call('industry.churchBookShifts', year)
  })

  test('Vermögensübersicht aus der Bilanz, mit Zeitwert und Schulden', async () => {
    expect((await call('industry.churchTakeAssets', year)).added).toBe(1)
    const before = await call('industry.churchAssets', year)
    expect([before.book, before.assetsInBooks, before.open.length]).toEqual([110_900_00, 110_900_00, 0])
    const [row] = before.parts[0].assets
    await call('industry.churchSaveAsset', { clientId, fiscalYearId: fy.id, id: row.id, account: row.account, name: 'Girokonto', kind: 'cash', part: 'grundstock', book: row.book, market: 111_000_00 })
    const after = await call('industry.churchAssets', year)
    expect([after.parts[0].part, after.market, after.net]).toEqual(['grundstock', 111_000_00, 110_900_00])
    await expect(call('industry.churchSaveAsset', { clientId, fiscalYearId: fy.id, account: row.account, name: 'Doppelt', kind: 'cash', part: 'sonstig', book: 0, market: null })).rejects.toThrow('schon in der Übersicht')
  })

  test('Zuführung nach der Frist wird gemeldet, das angegriffene Grundstockvermögen auch', async () => {
    const late = await foundation({ since: '2020-05-01' })
    await call('industry.churchSaveCapital', { clientId: late.c.id, date: '2026-04-01', kind: 'zufuehrung', amount: 1_000_00, giver: null, note: null })
    const found = (await call('industry.checks', late.year)).map((x: any) => x.id)
    expect(found).toContain('window')
    expect(found).toContain('nominal')
  })

  test('PDF und Excel; andere Mandanten und Personen ohne Recht bleiben draußen', async () => {
    for (const name of ['vermoegen', 'kapital', 'umschichtungen', 'betriebe']) {
      const pdf = await w.fetch(`industry/church/${clientId}/${name}?fy=${fy.id}`)
      expect([name, pdf.status, pdf.headers.get('content-type')]).toEqual([name, 200, 'application/pdf'])
      expect((await w.fetch(`industry/church/${clientId}/${name}?fy=${fy.id}&format=xlsx`)).status).toBe(200)
    }
    const stranger = await person(w, { email: 'fremd@church.example' })
    expect((await stranger.fetch(`industry/church/${clientId}/vermoegen?fy=${fy.id}`)).ok).toBe(false)
    await expect(stranger.call('industry.churchCapital', { ...year, to: fy.end })).rejects.toThrow()
    const other = await foundation()
    const movement = db.value<number>('SELECT id FROM churchCapital WHERE clientId = ? LIMIT 1', [clientId])
    await expect(call('industry.churchRemoveCapital', { clientId: other.c.id, id: movement })).rejects.toThrow('gibt es nicht')
    await expect(call('industry.churchCapital', { ...year, clientId: other.c.id, to: fy.end })).rejects.toThrow()
  })
})

describe('Kirchengemeinde am Server', () => {
  test('Tätigkeiten mit Einordnung und Steuer', async () => {
    const { c, year } = await foundation({ name: 'Kirchengemeinde Muster', legalForm: 'verein' })
    const clientId = c.id
    expect((await call('industry.churchSettings', { clientId })).body).toBe('kirche')
    const base = { clientId, sovereign: false, assets: false, lease: false, competition: false, note: null, year: 2026 }
    await call('industry.churchSaveActivity', { ...base, name: 'Gemeindecafé', turnover: 60_000_00, profit: 15_000_00 })
    const { id } = await call('industry.churchSaveActivity', { ...base, name: 'Pfarrfest', turnover: 12_000_00, profit: 3_000_00 })
    await call('industry.churchSaveActivity', { ...base, name: 'Friedhof', sovereign: true, turnover: 80_000_00, profit: null })
    const { rows } = await call('industry.churchActivities', year)
    expect(rows.map((r: any) => [r.name, r.state, r.tax?.tax ?? null])).toEqual([['Friedhof', 'sovereign', null], ['Gemeindecafé', 'business', 1_500_00], ['Pfarrfest', 'small', null]])
    expect((await call('industry.checks', year)).map((x: any) => x.id)).toEqual(['business'])
    await call('industry.churchRemoveActivity', { clientId, id })
    expect((await call('industry.churchActivities', year)).rows).toHaveLength(2)
  })
})

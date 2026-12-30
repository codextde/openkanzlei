import { describe, expect, test } from 'bun:test'
import { co2Split, landlordPercent } from '../../src/core/industry/estate/co2.ts'
import { costKinds } from '../../src/core/industry/estate/costs.ts'
import { arrearsState, dueOf, statementDeadline, termsAt } from '../../src/core/industry/estate/lease.ts'
import { consumption, degreeDays } from '../../src/core/industry/estate/meters.ts'
import { occupancies, settle, type StatementInput } from '../../src/core/industry/estate/statement.ts'
import { ownerPlan, reserve } from '../../src/core/industry/estate/weg.ts'
import { sum } from '../../src/core/money.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const units = [{ id: 1, nr: 'EG', area: 80, mea: 400 }, { id: 2, nr: 'OG', area: 60, mea: 250 }, { id: 3, nr: 'DG', area: 50, mea: 200 }, { id: 4, nr: 'GH', area: 50, mea: 150 }]
const leases = [
  { id: 11, unitId: 1, start: '2020-01-01', end: null, persons: 3 }, { id: 12, unitId: 2, start: '2021-04-01', end: null, persons: 2 },
  { id: 13, unitId: 3, start: '2019-01-01', end: '2026-05-31', persons: 1 }, { id: 14, unitId: 3, start: '2026-07-01', end: null, persons: 2 }, { id: 15, unitId: 4, start: '2022-01-01', end: null, persons: 1 },
]
const input = (over: Partial<StatementInput>): StatementInput => ({ from: '2026-01-01', to: '2026-12-31', units, occupancies: occupancies(units, leases, '2026-01-01', '2026-12-31'), lines: [], meters: [], heatShare: 70, basis: 'degree', co2: null, ...over })
const line = { id: 'a', kind: 1, text: 'Grundsteuer', amount: 1_200_00, key: 'area' as const, unitId: null, services: 0, craftsmen: 0 }

describe('Betriebskosten', () => {
  test('§ 2 BetrKV nennt 17 Arten', () => {
    expect(costKinds).toHaveLength(17)
    expect(costKinds.map((k) => k.nr)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1))
  })
  test('§ 556a Abs. 1 BGB: nach Wohnfläche, Mieterwechsel nach Tagen, Leerstand trägt der Vermieter', () => {
    const r = settle(input({ lines: [line] }))
    // 1,200 € over 240 m²: 400, 300, 250, 250; the third flat by 151, 30 and 184 of 365 days.
    expect(r.occupancies.map((o) => o.leaseId)).toEqual([11, 12, 13, null, 14, 15])
    expect(r.lines[0]!.shares).toEqual([400_00, 300_00, 103_42, 20_55, 126_03, 250_00])
    expect(r.landlord).toBe(20_55)
  })
  test('nach Wohneinheiten, Miteigentumsanteilen, Personen und direkt', () => {
    const one = (key: 'units' | 'mea' | 'persons' | 'direct', amount: number, unitId: number | null = null) => settle(input({ lines: [{ ...line, key, amount, unitId }] })).lines[0]!.shares
    expect(one('units', 400_00)).toEqual([100_00, 100_00, 41_37, 8_22, 50_41, 100_00])
    expect(one('mea', 1_000_00)[0]).toBe(400_00)
    // Person days: 3 x 365, 2 x 365, 151, 30 (vacancy counts as one person), 2 x 184, 365 = 2,739.
    expect(one('persons', 2_739_00)).toEqual([1_095_00, 730_00, 151_00, 30_00, 368_00, 365_00])
    expect(one('direct', 90_00, 2)).toEqual([0, 90_00, 0, 0, 0, 0])
  })
  test('§ 35a EStG: Anteile der Lohnkosten folgen dem Schlüssel', () => {
    const r = settle(input({ lines: [{ ...line, services: 600_00, craftsmen: 120_00 }] }))
    expect([r.sums[0]!.services, r.sums[0]!.craftsmen]).toEqual([200_00, 40_00])
  })
})

describe('Heizkosten', () => {
  const meter = (unitId: number, readings: [string, number][]) => ({ id: unitId, unitId, kind: 'heat' as const, readings: readings.map(([date, value]) => ({ date, value })) })
  const heat = { ...line, id: 'h', kind: 4, text: 'Heizung', amount: 10_000_00, key: 'heat' as const }
  const meters = [meter(1, [['2025-12-31', 100], ['2026-12-31', 8_100]]), meter(2, [['2025-12-31', 0], ['2026-12-31', 5_000]]), meter(3, [['2025-12-31', 500], ['2026-05-31', 2_000], ['2026-06-30', 2_000], ['2026-12-31', 4_000]]), meter(4, [['2025-12-31', 0], ['2026-12-31', 3_500]])]
  test('§ 7 Abs. 1 HeizkostenV: 70 % nach Verbrauch, 30 % nach Fläche, Zwischenablesung nach § 9b', () => {
    const r = settle(input({ lines: [heat], meters }))
    // 20,000 kWh in all. Flat 1: 7,000 x 8,000 / 20,000 + 3,000 x 80 / 240.
    expect(r.lines[0]!.shares[0]).toBe(3_800_00)
    // Tenant until May: 7,000 x 1,500 / 20,000 + 625 x 570 / 1,000 degree days.
    expect(r.lines[0]!.shares[2]).toBe(525_00 + 356_25)
    expect(sum(r.lines[0]!.shares)).toBe(10_000_00)
    expect(r.lines[0]!.estimated).toEqual([])
  })
  test('§ 9b Abs. 2 HeizkostenV: Gradtage oder Kalendertage für den festen Teil', () => {
    expect(degreeDays('2026-01-01', '2026-12-31')).toBeCloseTo(1_000, 6)
    expect(degreeDays('2026-01-01', '2026-05-31')).toBeCloseTo(570, 6)
    const days = settle(input({ lines: [heat], meters, basis: 'time' })).lines[0]!.shares[2]!
    expect(days).toBe(525_00 + 258_56)
  })
  test('§ 9b Abs. 3 HeizkostenV: ohne Zwischenablesung teilen die Gradtage auch den Verbrauch', () => {
    const readings = consumption(meters.map((m) => (m.unitId === 3 ? meter(3, [['2025-12-31', 500], ['2026-12-31', 4_000]]) : m)), input({}).occupancies, 'heat', units)
    expect(readings.values[2]).toBeCloseTo(3_500 * 0.57, 6)
    expect(readings.noInterim).toEqual([3])
  })
  test('§ 9a HeizkostenV: fehlt ein Wert, zählt der Durchschnitt, über 25 % der Fläche nur noch die Fläche', () => {
    const one = settle(input({ lines: [heat], meters: meters.filter((m) => m.unitId !== 4) })).lines[0]!
    // 50 of 240 m² is below 25 %; the others average 16,500 kWh over 190 m².
    expect(one.estimated).toEqual([4])
    expect(one.areaOnly).toBe(false)
    const many = settle(input({ lines: [heat], meters: meters.filter((m) => m.unitId !== 1) })).lines[0]!
    expect(many.areaOnly).toBe(true)
    expect(many.shares[0]).toBe(3_333_33)
  })
})

describe('CO2-Kosten', () => {
  test('Anlage zu § 5 CO2KostAufG: zehn Stufen', () => {
    expect([11.9, 12, 21.9, 22, 26.9, 51.9, 52].map((n) => landlordPercent(n))).toEqual([0, 10, 20, 30, 30, 80, 95])
  })
  test('§ 5 Abs. 1 CO2KostAufG: 6.000 kg auf 240 m² sind Stufe 22 bis 27, der Vermieter zahlt 30 %', () => {
    const c = { kg: 6_000, cost: 330_00, area: 240, from: '2026-01-01', to: '2026-12-31', shop: false, limits: 0 as const }
    expect(co2Split(c)).toEqual({ perArea: 25, percent: 30, landlord: 99_00, tenants: 231_00 })
    // § 9: one obligation halves the share of the landlord, two of them end it. § 8: other buildings 50 %.
    expect(co2Split({ ...c, limits: 1 }).landlord).toBe(49_50)
    expect(co2Split({ ...c, limits: 2 }).landlord).toBe(0)
    expect(co2Split({ ...c, shop: true }).landlord).toBe(165_00)
  })
  test('§ 5 Abs. 1 Satz 4 CO2KostAufG: bei kürzerem Zeitraum sinken die Grenzen mit', () => {
    expect(co2Split({ kg: 3_000, cost: 100_00, area: 240, from: '2026-01-01', to: '2026-06-30', shop: false, limits: 0 }).percent).toBe(30)
  })
  test('der Anteil des Vermieters geht vor der Verteilung ab', () => {
    const r = settle(input({ lines: [{ ...line, id: 'h', kind: 4, amount: 10_000_00, key: 'heat' }], co2: { kg: 6_000, cost: 330_00, shop: false, limits: 0 } }))
    expect(r.lines[0]!.landlordCut).toBe(99_00)
    expect(sum(r.lines[0]!.shares)).toBe(9_901_00)
    expect(r.landlord).toBeGreaterThan(99_00)
  })
})

describe('Mieten und Fristen', () => {
  test('ein angefangener Monat zählt nach Tagen', () => {
    const terms = [{ from: '2026-01-01', rent: 800_00, costs: 100_00, heating: 60_00, parking: 0, reserve: 0 }, { from: '2026-09-01', rent: 850_00, costs: 100_00, heating: 60_00, parking: 0, reserve: 0 }]
    expect(dueOf({ start: '2026-07-15', end: null }, terms, '2026-07')).toEqual({ rent: 438_71, costs: 54_84, heating: 32_90, parking: 0, reserve: 0 })
    expect(dueOf({ start: '2026-07-15', end: '2026-10-31' }, terms, '2026-11')).toBeNull()
    expect(termsAt(terms, '2026-09')!.rent).toBe(850_00)
  })
  test('§ 556 Abs. 3 Satz 2 BGB: bis zum Ablauf des zwölften Monats', () => {
    expect(statementDeadline('2025-12-31')).toBe('2026-12-31')
    expect(statementDeadline('2023-02-28')).toBe('2024-02-29')
  })
  test('§ 543 Abs. 2 Nr. 3 b BGB: Rückstand von zwei Monatsmieten', () => {
    expect(arrearsState(1_919_99, 960_00)).toBe('open')
    expect(arrearsState(1_920_00, 960_00)).toBe('notice')
    expect(arrearsState(0, 960_00)).toBe('none')
  })
})

describe('Wohnungseigentum', () => {
  test('§ 28 Abs. 1 WEG: Vorschüsse aus dem Wirtschaftsplan nach Miteigentumsanteilen', () => {
    const plan = ownerPlan({ lines: [{ amount: 12_000_00, key: 'mea', unitId: null }, { amount: 600_00, key: 'units', unitId: null }], reserve: 3_600_00, units: [{ id: 1, area: 80, mea: 300 }, { id: 2, area: 120, mea: 700 }] })
    expect(plan).toEqual([{ unitId: 1, cost: 3_900_00, reserve: 1_080_00, monthlyCost: 325_00, monthlyReserve: 90_00 }, { unitId: 2, cost: 8_700_00, reserve: 2_520_00, monthlyCost: 725_00, monthlyReserve: 210_00 }])
  })
  test('§ 28 Abs. 4 WEG: Entwicklung der Erhaltungsrücklage', () => {
    expect(reserve({ opening: 20_000_00, due: 3_600_00, paid: 3_000_00, interest: 50_00, spent: 5_000_00 })).toEqual({ closing: 18_050_00, missing: 600_00 })
  })
})

describe('Hausverwaltung in der Buchhaltung', () => {
  async function house(kind: 'house' | 'weg' = 'house') {
    const w = await world()
    const c = testClient(w.db, { legalForm: 'gmbh', vatMethod: 'none', fiscalYearStart: '2025-01-01', street: 'Hof 1', zip: '74523', city: 'Schwäbisch Hall' })
    addFiscalYear(w.db, c.id, '2026-01-01')
    const { activatePack } = await import('../../src/server/modules/industry/packs.ts')
    activatePack(w.db, c, 'estate')
    const tenant = (account: string, name: string, more = {}) => savePartner(w.db, c, { kind: 'customer', account, name, street: 'Weg 2', zip: '74523', city: 'Schwäbisch Hall', ...more })
    const { id: objectId } = await w.call('industry.estateSaveObject', { clientId: c.id, kind, name: 'Weg 2', street: 'Weg 2', zip: '74523', city: 'Schwäbisch Hall', cost1: 'W2', bank: '1210', books: true, heatShare: 70, basis: 'degree', shop: false, limits: 0, since: null, note: null })
    const unit = async (nr: string, area: number, mea: number) => (await w.call('industry.estateSaveUnit', { clientId: c.id, objectId, nr, name: null, area, mea })).id as number
    const lease = (unitId: number, partnerId: number, more = {}, terms = {}) => w.call('industry.estateSaveLease', { clientId: c.id, unitId, partnerId, start: '2025-01-01', end: null, persons: 1, dueDay: 3, collect: false, deposit: 0, note: null, terms: { rent: 800_00, costs: 100_00, heating: 0, parking: 0, reserve: 0, ...terms }, ...more })
    const balance = (nr: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])
    const months = async () => { for (let m = 1; m <= 12; m++) await w.call('industry.estatePostDues', { clientId: c.id, month: `2025-${String(m).padStart(2, '0')}` }) }
    return { ...w, c, objectId, tenant, unit, lease, balance, months }
  }

  test('Sollstellung: Forderung je Mieter, zweiter Lauf bucht nichts, Rückstand nach § 543 BGB', async () => {
    const { db, call, c, tenant, unit, lease, balance } = await house()
    const [a, b] = [await unit('A', 60, 0), await unit('B', 40, 0)]
    await lease(a, tenant('10001', 'Anna'))
    await lease(b, tenant('10002', 'Bert'), {}, { rent: 500_00 })
    expect(await call('industry.estatePostDues', { clientId: c.id, month: '2025-03' })).toEqual({ count: 2 })
    expect(await call('industry.estatePostDues', { clientId: c.id, month: '2025-03' })).toEqual({ count: 0 })
    await call('industry.estatePostDues', { clientId: c.id, month: '2025-04' })
    expect([balance('10001'), balance('10002'), balance('6550'), balance('6552')]).toEqual([1_800_00, 1_200_00, -2_600_00, -400_00])
    post(db, c.id, [{ date: '2025-04-03', amount: 900_00, side: 'S', account: '1210', contra: '10001', doc1: 'M2503-W2A' }])
    const { arrears, rows, vacant } = await call('industry.estateRentRoll', { clientId: c.id, month: '2025-03' })
    expect(rows.map((r: { open: number }) => r.open)).toEqual([0, 600_00])
    expect(vacant).toBe(0)
    expect(arrears.map((x: { partner: string; open: number; state: string }) => [x.partner, x.open, x.state])).toEqual([['Anna', 900_00, 'open'], ['Bert', 1_200_00, 'notice']])
    await expect(call('industry.estateUndoDues', { clientId: c.id, month: '2025-03' })).rejects.toThrow('schon Geld eingegangen')
    await call('industry.estateUndoDues', { clientId: c.id, month: '2025-04' })
    expect(balance('10002')).toBe(600_00)
    await expect(lease(a, tenant('10003', 'Cem'), { start: '2025-06-01' })).rejects.toThrow('läuft schon der Vertrag')
  })

  test('Einzug per Lastschrift nur mit Mandat und nur einmal', async () => {
    const { db, call, c, tenant, unit, lease } = await house()
    const iban = 'DE02120300000000202051'
    await lease(await unit('A', 60, 0), tenant('10001', 'Anna', { iban, mandateRef: 'M1', mandateDate: '2026-11-01' }), { collect: true })
    await lease(await unit('B', 60, 0), tenant('10002', 'Bert', { iban }), { collect: true })
    await call('industry.estatePostDues', { clientId: c.id, month: '2025-12' })
    const { collect } = await call('industry.estateRentRoll', { clientId: c.id, month: '2025-12' })
    expect(collect).toMatchObject({ count: 1, amount: 900_00, problems: ['Bert: Es gibt kein SEPA-Mandat.'] })
    expect(await call('industry.estateCollect', { clientId: c.id, month: '2025-12' })).toEqual({ count: 1, amount: 900_00 })
    expect(db.one("SELECT kind, amount, partnerId IS NOT NULL AS known FROM bankPayments WHERE clientId = ?", [c.id])).toEqual({ kind: 'debit', amount: 900_00, known: 1 })
    await expect(call('industry.estateCollect', { clientId: c.id, month: '2025-12' })).rejects.toThrow('nichts einzuziehen')
  })

  test('Abrechnung: gezahlte Vorauszahlungen zählen, Buchung und Brief, § 556 Abs. 3 BGB', async () => {
    const w = await house()
    const { db, call, c, objectId, tenant, unit, lease, balance, months } = w
    const partnerId = tenant('10001', 'Anna')
    await lease(await unit('A', 60, 0), partnerId)
    await unit('B', 40, 0)
    await months()
    // Eleven of twelve months are paid; 6571 is property tax, 6590 administration.
    for (let m = 1; m <= 11; m++) post(db, c.id, [{ date: '2025-12-20', amount: 900_00, side: 'S', account: '1210', contra: '10001', doc1: `M25${String(m).padStart(2, '0')}-W2A` }])
    post(db, c.id, [{ date: '2025-08-15', amount: 3_000_00, side: 'S', account: '6571', contra: '1210', cost1: 'W2' }, { date: '2025-08-16', amount: 500_00, side: 'S', account: '6590', contra: '1210', cost1: 'W2' }])
    const period = { clientId: c.id, objectId, from: '2025-01-01', to: '2025-12-31' }
    const s = await call('industry.estateStatement', period)
    expect(s.data.lines).toMatchObject([{ kind: 1, amount: 3_000_00, key: 'area' }])
    expect(s.parties.map((p: { partner: string | null; total: number; advances: number; claimed: number; balance: number }) => [p.partner, p.total, p.advances, p.claimed, p.balance])).toEqual([['Anna', 1_800_00, 1_100_00, 1_200_00, 700_00], [null, 1_200_00, 0, 0, 0]])
    const { id } = await call('industry.estateSaveStatement', { ...period, data: s.data })
    expect(await call('industry.estateSendStatement', { clientId: c.id, id, date: '2026-04-01', termDays: 30 })).toEqual({ letters: 1, entries: 1, late: false })
    // The unpaid December stays open: 900 € and the difference of 600 € to the claimed advances.
    expect([balance('10001'), balance('6554')]).toEqual([1_500_00, -600_00])
    expect(db.value('SELECT COUNT(*) FROM documents WHERE clientId = ? AND partnerId = ?', [c.id, partnerId])).toBe(1)
    for (const path of [`letter/${id}/0`, `statement/${id}`, `statement/${id}?format=xlsx`, 'rentroll/2025-05', `house/${objectId}/${db.value('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])}`]) expect((await w.fetch(`industry/estate/${c.id}/${path}`)).status).toBe(200)
    await expect(call('industry.estateSaveStatement', { ...period, data: s.data })).rejects.toThrow('schon verschickt')
    await call('industry.estateReopenStatement', { clientId: c.id, id })
    expect(balance('10001')).toBe(900_00)
    // After twelve months a claim is lost, § 556 Abs. 3 Satz 3 BGB.
    expect(await call('industry.estateSendStatement', { clientId: c.id, id, date: '2027-01-05', termDays: 30 })).toEqual({ letters: 1, entries: 0, late: true })
    expect(balance('10001')).toBe(900_00)
  })

  test('§ 28 WEG: Plan beschließen setzt das Hausgeld, Jahresabrechnung und Vermögensbericht', async () => {
    const w = await house('weg')
    const { call, c, objectId, tenant, unit, lease, months } = w
    await lease(await unit('1', 60, 600), tenant('10001', 'Ines'), {}, { rent: 0, costs: 0 })
    await lease(await unit('2', 40, 400), tenant('10002', 'Omar'), {}, { rent: 0, costs: 0 })
    await call('industry.estateSavePlan', { clientId: c.id, objectId, year: 2025, reserve: 1_200_00, lines: [{ text: 'Versicherung', amount: 6_000_00, key: 'mea', unitId: null }] })
    const [plan] = await call('industry.estatePlans', { clientId: c.id, objectId })
    expect(plan.owners).toMatchObject([{ partner: 'Ines', monthlyCost: 300_00, monthlyReserve: 60_00 }, { partner: 'Omar', monthlyCost: 200_00, monthlyReserve: 40_00 }])
    await call('industry.estateDecidePlan', { clientId: c.id, id: plan.id, decidedOn: '2024-11-20', from: '2025-01-01' })
    await months()
    const period = { clientId: c.id, objectId, from: '2025-01-01', to: '2025-12-31' }
    const data = { lines: [{ id: 'a', kind: 13, text: 'Versicherung', amount: 6_500_00, key: 'mea', unitId: null, services: 0, craftsmen: 0 }], co2: null, advances: {}, reserve: { opening: 10_000_00, interest: 0, spent: 2_000_00 }, assets: [{ text: 'Bank', amount: 500_00 }] }
    const { id } = await call('industry.estateSaveStatement', { ...period, data })
    const s = await call('industry.estateStatement', period)
    // Measured against the resolved advances although nobody has paid; the reserve only counts money.
    expect(s.parties.map((p: { balance: number }) => p.balance)).toEqual([300_00, 200_00])
    expect(s.reserve).toMatchObject({ due: 1_200_00, paid: 0, closing: 8_000_00, missing: 1_200_00 })
    for (const path of [`assets/${id}`, `letter/${id}/1`, `plan/${objectId}/2025`]) expect((await w.fetch(`industry/estate/${c.id}/${path}`)).status).toBe(200)
  })

  test('Zeiträume vor dem Kauf rechnet der Verkäufer ab', async () => {
    const { db, c, call, objectId, unit, lease, tenant } = await house()
    const { pendingStatements } = await import('../../src/server/modules/industry/estate/statements.ts')
    await lease(await unit('A', 60, 0), tenant('10001', 'Anna'))
    const pending = () => pendingStatements(db, c.id, db.one('SELECT * FROM estateObjects WHERE id = ?', [objectId])!, '2026-12-29')
    expect(pending()).toEqual([{ from: '2025-01-01', to: '2025-12-31', deadline: '2026-12-31' }])
    const { units: _u, leases: _l, meters: _m, ...object } = await call('industry.estateObject', { clientId: c.id, id: objectId })
    const save = (since: string) => call('industry.estateSaveObject', { ...object, books: true, shop: false, since })
    await save('2026-01-01')
    expect(pending()).toEqual([])
    await save('2025-12-01')
    expect(pending()).toHaveLength(1)
  })

  test('fremder Mandant und fehlendes Recht abgewiesen', async () => {
    const w = await house()
    const { db, call, c, objectId } = w
    const other = testClient(db)
    const { activatePack } = await import('../../src/server/modules/industry/packs.ts')
    activatePack(db, other, 'estate')
    await expect(call('industry.estateObject', { clientId: other.id, id: objectId })).rejects.toThrow('gibt es nicht')
    await expect(call('industry.estateSaveUnit', { clientId: other.id, objectId, nr: 'X', name: null, area: 1, mea: 0 })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`industry/estate/${other.id}/house/${objectId}/1`)).status).toBe(404)
    const reader = await person(w, { email: 'leser@test.example', clients: [{ clientId: c.id, perms: { rewe: 'read' } }] })
    expect((await reader.call('industry.estateObjects', { clientId: c.id })).length).toBe(1)
    await expect(reader.call('industry.estatePostDues', { clientId: c.id, month: '2025-01' })).rejects.toThrow()
    await expect(reader.call('industry.estateObjects', { clientId: other.id })).rejects.toThrow()
  })
})

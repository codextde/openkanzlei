import { beforeAll, describe, expect, test } from 'bun:test'
import { year as yearOf, today } from '../../src/core/dates.ts'
import { emptyBuilding, emptyFacts, type Facts } from '../../src/core/tax/property/types.ts'
import { rentLevels } from '../../src/server/modules/propertyTax/register.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let clientId: number
let other: number
const place = { name: 'Mietshaus', state: 'NW', street: 'Kastanienallee 27', zip: '44139', place: 'Dortmund', taxOffice: 'Finanzamt Dortmund-Ost', fileNumber: '315 012 3', usage: 'Vermietet', ownership: 4, soldOn: null, note: null,
  parcels: [{ district: 'Dortmund', sheet: '8831', field: '12', parcel: '402', area: 900, numerator: 1, denominator: 1 }],
  owners: ['A Muster', 'B Muster'].map((name) => ({ name, street: '', city: '', taxNumber: '', taxId: '', numerator: 1, denominator: 2 })) }
// Same house as in federal.test.ts: 1.041.200 €, Messbetrag 322,77 €
const house: Facts = { ...emptyFacts('rental'), zones: [{ area: 900, price: 40_000, stage: 'ready', separate: false }], level: 5, buildings: [{ ...emptyBuilding('Haus'), year: 1995, useful: 60, homes: [{ count: 4, area: 200 }, { count: 4, area: 320 }, { count: 0, area: 0 }] }] }
const bw: Facts = { ...emptyFacts('single'), zones: [{ area: 400, price: 25_000, stage: 'ready', separate: false }], living: true }
const open = (ref: string) => w.db.one<{ due: string; status: string; kind: string }>('SELECT due, status, kind FROM deadlines WHERE ref = ?', [ref])

beforeAll(async () => {
  w = await world()
  clientId = testClient(w.db, { state: 'NW' }).id
  other = testClient(w.db).id
})
const create = async (change: object = {}, facts = house, rate: number | null = 62_500) => (await w.call('propertyTax.save', { clientId, ...place, ...change, facts, rate })).id as number

test('register: value, Messbetrag and tax of a year', async () => {
  const id = await create()
  const { rows } = await w.call('propertyTax.list', { clientId, year: 2026 })
  // 322,77 € × 625 % = 2.017,3125 €
  expect(rows.find((r: any) => r.id === id)).toMatchObject({ value: 104_120_000, base: 32_277, rate: 62_500, tax: 201_731, declaration: null })
  await expect(w.call('propertyTax.list', { clientId, year: 2024 })).rejects.toThrow('ab 2025')
})

test('Hamburg: municipal rate by law, small amounts by law (§ 10 HmbGrStG)', async () => {
  const id = await create({ state: 'HH', place: 'Hamburg' }, { ...emptyFacts('flat'), zones: [{ area: 25, price: 0, stage: 'ready', separate: false }], normal: true, buildings: [{ ...emptyBuilding(), living: 100 }] }, null)
  const { view } = await w.call('propertyTax.get', { clientId, id, year: 2025 })
  expect(view).toMatchObject({ rate: 97_500, fixedRate: true, tax: 26_568, rhythm: 'quarter' })
})

describe('change of the property', () => {
  test('§ 222, § 228 Abs. 2 BewG: extension, report and new figures from the next year', async () => {
    const id = await create()
    const larger = { ...house, buildings: [{ ...house.buildings[0]!, homes: [{ count: 4, area: 200 }, { count: 4, area: 320 }, { count: 1, area: 110 }] }] }
    await expect(w.call('propertyTax.saveStatement', { clientId, propertyId: id, reason: 'value', changedOn: null, facts: larger, changes: ['32'], text: '', due: null })).rejects.toThrow('wann sich etwas geändert hat')
    const s = await w.call('propertyTax.saveStatement', { clientId, propertyId: id, reason: 'value', changedOn: '2026-06-30', facts: larger, changes: ['32', '36'], text: 'Dach ausgebaut', due: null })
    expect(open(`return:land:${s.id}`)).toEqual({ due: '2027-03-31', status: 'open', kind: 'return' })
    await expect(w.call('propertyTax.saveStatement', { clientId, propertyId: id, reason: 'value', changedOn: '2026-11-01', facts: larger, changes: [], text: '', due: null })).rejects.toThrow('gibt es schon eine Feststellung')
    const now = await w.call('propertyTax.get', { clientId, id, year: 2026 })
    const next = await w.call('propertyTax.get', { clientId, id, year: 2027 })
    expect(now.view.assessment.value).toBe(104_120_000)
    // 110 m² × (6,41 + 1,28) € × 12 = 10.150,80 € more rent: 75.267,60 € less 23 % = 57.956,05 € × 20,07 = 1.163.177,92 € + 34.920 €
    expect(next.view.assessment.value).toBe(119_800_000)
    expect(next.statements[0]).toMatchObject({ needed: true, before: { value: 104_120_000 } })
    const line = (label: string) => next.statements[0].form.flatMap((p: any) => p.rows).find((r: any) => r.label.startsWith(label))
    expect(line('Grund der Feststellung')).toEqual({ line: '4', label: 'Grund der Feststellung', value: '4 = Wertfortschreibung' })
    expect(line('Wohnungen ab 100 m²')).toMatchObject({ line: '13', value: '1, zusammen 110 m²' })
    await w.call('propertyTax.fileStatement', { clientId, propertyId: id, id: s.id, date: today(), ticket: null })
    expect(open(`return:land:${s.id}`)!.status).toBe('done')
    await expect(w.call('propertyTax.removeStatement', { clientId, propertyId: id, id: s.id })).rejects.toThrow('schon abgegeben')
  })
  test('§ 10 GrStG: after the sale the seller owes the tax until the end of the year', async () => {
    const id = await create({ soldOn: '2026-05-04' })
    expect((await w.call('propertyTax.get', { clientId, id, year: 2026 })).view.tax).toBe(201_731)
    expect((await w.call('propertyTax.get', { clientId, id, year: 2027 })).view.tax).toBeNull()
  })
  test('refuses what cannot be', async () => {
    await expect(create({}, { ...house, buildings: [{ ...house.buildings[0]!, renewed: 1990 }] })).rejects.toThrow('vor dem Baujahr')
    await expect(create({}, { ...house, buildings: [{ ...house.buildings[0]!, homes: [{ count: 0, area: 50 }, { count: 0, area: 0 }, { count: 0, area: 0 }] }] })).rejects.toThrow('Anzahl und Wohnfläche')
    await expect(create({}, { ...house, numerator: 3, denominator: 2 })).rejects.toThrow('größer als das Ganze')
  })
})

describe('notices and payments', () => {
  test('comparison: one cent in the Messbetrag does not count, a wrong area does', async () => {
    const id = await create()
    const notice = (kind: string, amount: number, rate: number | null = null) => w.call('propertyTax.saveNotice', { clientId, propertyId: id, kind, year: kind === 'value' ? 2022 : 2025, date: '2025-01-15', amount, rate, note: null })
    const value = await notice('value', 98_700_000)
    await notice('base', 32_278)
    await notice('tax', 201_738, 62_500)
    const { notices } = await w.call('propertyTax.get', { clientId, id, year: 2025 })
    expect(notices.map((n: any) => [n.kind, n.difference, n.agrees])).toEqual(expect.arrayContaining([['value', -5_420_000, false], ['base', 1, true], ['tax', 7, true]]))
    // Sent on 15 January 2025, delivered on the fourth day, Sunday the 19th moves to Monday the 20th; one month later
    expect(open(`objection:land:${value.id}`)).toEqual({ due: '2025-02-20', status: 'open', kind: 'objection' })
    expect((await w.call('propertyTax.list', { clientId, year: 2025 })).rows.find((r: any) => r.id === id).differs).toBe(1)
    await w.call('propertyTax.closeNotice', { clientId, propertyId: id, id: value.id, status: 'objection' })
    expect(open(`objection:land:${value.id}`)!.status).toBe('check')
  })
  test('§§ 28, 31 GrStG: dates from the notice, what was due before it one month later', async () => {
    const id = await create()
    await w.call('propertyTax.saveNotice', { clientId, propertyId: id, kind: 'tax', year: 2027, date: '2027-06-01', amount: 200_000, rate: 62_500, note: null })
    const { dues } = await w.call('propertyTax.get', { clientId, id, year: 2027 })
    // Delivered Monday 7 June 2027 (5 June is a Saturday), so February and May are due on 7 July
    expect(dues.map((d: any) => [d.due, d.amount])).toEqual([['2027-07-07', 100_000], ['2027-08-16', 50_000], ['2027-11-15', 50_000]])
    expect(open(`payment:land:${dues[0].id}`)).toMatchObject({ due: '2027-07-07', kind: 'payment' })
    await w.call('propertyTax.payDue', { clientId, propertyId: id, id: dues[0].id, paidOn: '2027-07-01' })
    expect(open(`payment:land:${dues[0].id}`)!.status).toBe('done')
    await expect(w.call('propertyTax.remove', { clientId, id })).rejects.toThrow('Zahlungen eingetragen')
  })
  test('§ 28 Abs. 3 GrStG: one payment on 1 July; small rates only for small amounts', async () => {
    const id = await create()
    await w.call('propertyTax.makeDues', { clientId, propertyId: id, year: 2027 })
    await expect(w.call('propertyTax.saveRhythm', { clientId, propertyId: id, year: 2027, rhythm: 'half' })).rejects.toThrow('nur bis 30')
    await w.call('propertyTax.saveRhythm', { clientId, propertyId: id, year: 2027, rhythm: 'yearly' })
    expect((await w.call('propertyTax.get', { clientId, id, year: 2027 })).dues.map((d: any) => [d.due, d.amount])).toEqual([['2027-07-01', 201_731]])
  })
  test('without a rate there is nothing to pay yet', async () => {
    const id = await create({}, house, null)
    await expect(w.call('propertyTax.makeDues', { clientId, propertyId: id, year: 2026 })).rejects.toThrow('Hebesatz')
  })
})

describe('remission', () => {
  const input = { kind: 'rent', normal: 2_000_000, actual: 500_000, idle: 0, ownShare: 0 }
  test('§§ 34, 35 GrStG: 25 % for lost rent, request until 31 March, letter', async () => {
    const id = await create()
    await expect(w.call('propertyTax.saveRemission', { clientId, propertyId: id, year: 2026, input: { ...input, actual: 1_000_000 }, reason: '' })).rejects.toThrow('mehr als 50 %')
    const r = await w.call('propertyTax.saveRemission', { clientId, propertyId: id, year: 2026, input, reason: 'Wasserschaden' })
    // 2.017,31 € × 25 % = 504,3275 €
    expect((await w.call('propertyTax.get', { clientId, id, year: 2026 })).remissions[0]).toMatchObject({ amount: 50_433, due: '2027-03-31' })
    expect(open(`return:land-remission:${r.id}`)).toMatchObject({ due: '2027-03-31', status: 'open' })
    const letter = await w.fetch(`propertyTax/${clientId}/${id}/remissions/${r.id}/letter.pdf`)
    expect([letter.status, letter.headers.get('content-type')]).toEqual([200, 'application/pdf'])
  })
  test('§ 8 HmbGrStG: hardship only for the part of the building; other states do not know it', async () => {
    const flat = { ...emptyFacts('flat'), zones: [{ area: 25, price: 0, stage: 'ready' as const, separate: false }], normal: true, buildings: [{ ...emptyBuilding(), living: 100 }] }
    const id = await create({ state: 'HH', place: 'Hamburg' }, flat, null)
    const hardship = { kind: 'hardship', hardship: 'barred', normal: 0, actual: 0, idle: 20, ownShare: 0 }
    const r = await w.call('propertyTax.saveRemission', { clientId, propertyId: id, year: 2026, input: hardship, reason: '' })
    // Messbetrag 27,25 €, of it 26,25 € for the building: 265,68 € × 26,25 / 27,25 = 255,93 €, 20 % of it 51,19 €
    expect((await w.call('propertyTax.get', { clientId, id, year: 2026 })).remissions[0]).toMatchObject({ amount: 5_119, due: '2027-03-31' })
    expect((await w.fetch(`propertyTax/${clientId}/${id}/remissions/${r.id}/letter.pdf`)).status).toBe(200)
    await expect(w.call('propertyTax.saveRemission', { clientId, propertyId: id, year: 2025, input: { ...hardship, hardship: 'sports' }, reason: '' })).rejects.toThrow('kennt das Land nicht')
    await expect(w.call('propertyTax.saveRemission', { clientId, propertyId: await create(), year: 2026, input: hardship, reason: '' })).rejects.toThrow('passt nicht')
  })
  test('§ 22 GrStG: the tax follows the share of this municipality', async () => {
    const id = await create({}, { ...house, shares: [{ place: 'Dortmund', size: 600 }, { place: 'Witten', size: 300 }] })
    // 322,77 € × 2/3 = 215,18 €, × 625 % = 1.344,875 €
    expect((await w.call('propertyTax.get', { clientId, id, year: 2026 })).view).toMatchObject({ assessment: { fullBase: 32_277, base: 21_518 }, tax: 134_488 })
  })
  test('§§ 56 to 58 LGrStG: Baden-Württemberg has none for lost rent', async () => {
    const id = await create({ state: 'BW', place: 'Michelfeld' }, bw, 35_000)
    expect((await w.call('propertyTax.get', { clientId, id, year: 2026 })).view.tax).toBe(31_850)
    await expect(w.call('propertyTax.saveRemission', { clientId, propertyId: id, year: 2026, input, reason: '' })).rejects.toThrow('Baden-Württemberg')
  })
})

test('rights: the property of another client is refused', async () => {
  const id = await create()
  for (const [name, input] of [['get', { id, year: 2026 }], ['remove', { id }], ['makeDues', { propertyId: id, year: 2026 }], ['save', { id, ...place }], ['saveRate', { propertyId: id, fromYear: 2026, rate: 100 }]] as const)
    await expect(w.call(`propertyTax.${name}`, { clientId: other, ...input })).rejects.toThrow('Dieses Grundstück gibt es nicht')
  expect((await w.fetch(`propertyTax/${other}/${id}/calculation.pdf?year=2026`)).status).toBe(404)
  expect((await w.fetch(`propertyTax/${other}/${id}/calculation.pdf?year=2026`, { headers: { cookie: '' } })).status).toBe(401)
})

test('files: entry aid, calculation and register', async () => {
  const id = await create({ name: 'Für Dateien' })
  const { statements } = await w.call('propertyTax.get', { clientId, id, year: 2026 })
  for (const path of [`${id}/calculation.pdf?year=2026`, `${id}/statements/${statements[0].id}/declaration.pdf`]) {
    const file = await w.fetch(`propertyTax/${clientId}/${path}`)
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
  }
  const text = await (await w.fetch(`propertyTax/${clientId}/${id}/statements/${statements[0].id}/declaration.csv`)).text()
  expect(text).toContain('"Anlage Grundstück GW-2";"3";"Art des Grundstücks";"4 = Mietwohngrundstück"')
  expect(await (await w.fetch(`propertyTax/${clientId}/register.csv?year=2026`)).text()).toContain('"Für Dateien";"Kastanienallee 27, 44139 Dortmund";"NW"')
})

test('MietNEinV: rent level by municipality', () => {
  expect(rentLevels('BW', 'aach')[0]).toEqual({ key: '08335001', name: 'Aach, Stadt', level: 2 })
  expect(rentLevels('BW', 'Affalterbach')[0]!.level).toBe(4)
  expect(rentLevels('BW', 'Gibt es nicht')).toEqual([])
  expect(yearOf(today())).toBeGreaterThan(2025)
})

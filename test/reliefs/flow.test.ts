import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, makeDate, today, year as yearOf } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let firm: Client
let other: Client
const euro = (n: number) => Math.round(n * 100)
beforeAll(async () => {
  w = await world()
  firm = testClient(w.db, { name: 'Muster Technik GmbH', legalForm: 'gmbh', fiscalYearStart: '2025-01-01', city: 'Ulm', zip: '89073', street: 'Weg 1', taxNumber: '57123/45678', industry: 'Maschinenbau' })
  other = testClient(w.db, { name: 'Andere GmbH', fiscalYearStart: '2025-01-01' })
})
const c = () => ({ clientId: firm.id })
const deadlines = (like: string) => w.db.all<{ due: string; status: string; title: string }>('SELECT due, status, title FROM deadlines WHERE ref LIKE ? ORDER BY id', [like])
const project = { title: 'Leiser Antrieb', number: '2025-0001', mode: 'own', start: '2025-02-01', end: null, appliedOn: '2025-01-10', decidedOn: '2025-05-02', certificate: 'BSFZ 1', aid: 0, note: null }
const wages = { kind: 'person', role: 'wages', name: 'Eva Muster', activity: 'Konstruktion', segment: '2025-01-01', pay: euro(70_000), social: euro(10_000), weekHours: 40, weekDays: 5, weeks: 52, absent: 45, months: 12, hours: {} }

describe('Forschungszulage vom Vorhaben bis zum Antrag', () => {
  let id: number
  let personId: number
  const end = { fiscalEnd: '2025-12-31' }
  test('Vorhaben, Löhne, Frist', async () => {
    id = (await w.call('reliefs.saveProject', { ...c(), ...project })).id
    expect(deadlines(`relief:research:${firm.id}:%`)).toEqual([])
    // 40 × 52 − 45 × 8 = 1.720 agreed hours, half of them in the project
    personId = (await w.call('reliefs.saveCost', { ...c(), ...end, projectId: null, cost: { ...wages, hours: { [id]: 860 } } })).id
    const r = await w.call('reliefs.research', { ...c(), ...end })
    expect(r.people[0].agreed).toBe(1720)
    expect(r.result).toMatchObject({ base: euro(40_000), allowance: euro(10_000) })
    expect(r.obstacles).toEqual([])
    expect(deadlines(`relief:research:${firm.id}:%`)).toMatchObject([{ due: '2029-12-31', status: 'open', title: 'Forschungszulage 2025 beantragen' }])
  })
  test('der Stundenzettel ersetzt die getippten Stunden', async () => {
    await w.call('reliefs.saveHours', { ...c(), personId, projectId: id, month: '2025-03', hours: Array(31).fill(0).map((_, i) => (i < 20 ? 8.6 : 0)) })
    const r = await w.call('reliefs.research', { ...c(), ...end })
    expect(r.people[0].recorded).toEqual({ [id]: 172 })
    expect(r.result.base).toBe(euro(8_000))
    expect(Object.keys((await w.call('reliefs.timeSheet', { ...c(), personId, projectId: id })).days)).toHaveLength(20)
    await expect(w.call('reliefs.saveHours', { ...c(), personId, projectId: id, month: '2026-01', hours: [8] })).rejects.toThrow('außerhalb')
    await expect(w.call('reliefs.saveHours', { ...c(), personId, projectId: id, month: '2025-02', hours: Array(29).fill(1) })).rejects.toThrow('weniger Tage')
    await w.call('reliefs.saveHours', { ...c(), personId, projectId: id, month: '2025-03', hours: [] })
    expect((await w.call('reliefs.research', { ...c(), ...end })).result.base).toBe(euro(40_000))
  })
  test('KMU, Beihilfen und Anrechnung', async () => {
    const settings = { sme: true, affiliated: false, capShare: null, deMinimis: 0, difficulty: false, recovery: false, taxYear: 2025, tax: euro(20_000), prepaid: euro(12_000), reduce: false }
    await w.call('reliefs.saveResearchYear', { ...c(), ...end, settings })
    const r = await w.call('reliefs.research', { ...c(), ...end })
    expect(r.result.allowance).toBe(euro(14_000))
    expect(r.effect).toMatchObject({ payable: euro(-6_000) })
    expect(await w.call('reliefs.corporateTaxOf', { ...c(), year: 2025 })).toEqual({ tax: 0, prepaid: 0 })
    await expect(w.call('reliefs.saveResearchYear', { ...c(), ...end, settings: { ...settings, capShare: euro(10_000_001) } })).rejects.toThrow('Höchstbetrag')
  })
  test('was nicht passt, wird abgelehnt', async () => {
    const save = (cost: object, projectId: number | null = id) => w.call('reliefs.saveCost', { ...c(), ...end, projectId, cost })
    await expect(save({ ...wages, role: 'own' }, null)).rejects.toThrow('nur Löhne')
    await expect(save({ ...wages, segment: '2024-01-01' }, null)).rejects.toThrow('Zeitraum')
    const order = { kind: 'contract', segment: '2025-01-01', name: 'Labor AG', address: '', country: 'CH', taxNumber: '', ordered: '2025-03-01', fee: euro(1_000) }
    await expect(save(order)).rejects.toThrow('EU oder im EWR')
    await expect(save({ ...order, country: 'AT' }, null)).rejects.toThrow('Vorhaben')
    await expect(w.call('reliefs.saveProject', { ...c(), ...project, start: '2019-12-31' })).rejects.toThrow('nach dem 1. Januar 2020')
    await expect(w.call('reliefs.research', { ...c(), fiscalEnd: '2010-12-31' })).rejects.toThrow('gibt es nicht')
  })
  test('Eingabehilfe und Stundenzettel als Datei', async () => {
    const pdf = await w.fetch(`reliefs/${firm.id}/research/2025-12-31/entry-aid.pdf`)
    expect(pdf.status).toBe(200)
    expect(new TextDecoder().decode((await pdf.bytes()).slice(0, 5))).toBe('%PDF-')
    const csv = await (await w.fetch(`reliefs/${firm.id}/research/2025-12-31/entry-aid.csv`)).text()
    expect(csv).toContain('2025-0001')
    expect(csv).toContain('14.000,00')
    expect((await w.fetch(`reliefs/${firm.id}/time-sheet/${personId}/${id}/sheet.pdf`)).status).toBe(200)
  })
  test('ein Antrag je Jahr, danach steht alles fest', async () => {
    await expect(w.call('reliefs.fileResearch', { ...c(), ...end, date: '2025-11-01', ticket: null })).rejects.toThrow('nach dem Ende')
    await w.call('reliefs.fileResearch', { ...c(), ...end, date: '2026-03-02', ticket: 'et123' })
    expect(await w.call('reliefs.research', { ...c(), ...end })).toMatchObject({ filedOn: '2026-03-02', filedAmount: euro(14_000) })
    // Strict deadlines wait for a second look.
    expect(deadlines(`relief:research:${firm.id}:%`).map((d) => d.status)).toEqual(['check'])
    await expect(w.call('reliefs.removeCost', { ...c(), id: personId })).rejects.toThrow('schon gestellt')
    await expect(w.call('reliefs.removeProject', { ...c(), id })).rejects.toThrow('Nachweis')
    await w.call('reliefs.reopenResearch', { ...c(), ...end })
    expect(deadlines(`relief:research:${firm.id}:%`).map((d) => d.status)).toEqual(['check', 'open'])
    await w.call('reliefs.removeCost', { ...c(), id: personId })
    expect(deadlines(`relief:research:${firm.id}:%`).map((d) => d.status)).toEqual(['check', 'check'])
  })
  test('Mitunternehmer: Vergütung und Verteilung nach Anteilen', async () => {
    const kg = testClient(w.db, { name: 'Forscher OHG', legalForm: 'ohg', fiscalYearStart: '2025-01-01' })
    const base: Omit<ShareholderInput, 'firstName' | 'name' | 'numerator' | 'denominator'> = { role: 'unlimited', person: 'natural', manager: true, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }
    saveShareholder(w.db, kg, { ...base, firstName: 'Ada', name: 'Eins', numerator: 2, denominator: 3 })
    saveShareholder(w.db, kg, { ...base, firstName: 'Bo', name: 'Zwei', numerator: 1, denominator: 3 })
    const p = await w.call('reliefs.saveProject', { clientId: kg.id, ...project })
    await w.call('reliefs.saveCost', { clientId: kg.id, ...end, projectId: null, cost: { ...wages, role: 'partner', name: 'Ada Eins', pay: euro(90_000), social: 0, hours: { [p.id]: 1_000 } } })
    const r = await w.call('reliefs.research', { clientId: kg.id, ...end })
    expect(r.result).toMatchObject({ base: euro(70_000), allowance: euro(17_500), deMinimis: { value: 0 } })
    expect(r.partners.map((x: { name: string; amount: number }) => [x.name, x.amount])).toEqual([['Ada Eins', 1_166_667], ['Bo Zwei', 583_333]])
  })
})

describe('Antrag auf Bescheinigung', () => {
  test('Vorschlag aus den Aufträgen, Antworten, Blatt, Rechte', async () => {
    const { id } = await w.call('reliefs.saveProject', { ...c(), ...project, title: 'Leiser Rührer', end: null })
    await w.call('reliefs.saveCost', { ...c(), fiscalEnd: '2025-12-31', projectId: id, cost: { kind: 'contract', segment: '2025-01-01', name: 'Institut für Strömung', address: 'Kaistraße 4, Kiel', country: 'DE', taxNumber: '', ordered: '2025-02-01', fee: euro(9_000) } })
    const start = await w.call('reliefs.certificate', { ...c(), id })
    expect(start).toMatchObject({ kept: false, data: { contract: 'part', contractors: [{ name: 'Institut für Strömung', costs: { 2025: euro(9_000) } }] } })
    expect(start.gaps.length).toBeGreaterThan(5)
    await w.call('reliefs.saveCertificate', { ...c(), id, data: { ...start.data, goal: 'Rührer mit halber Lautstärke', keywords: ['Rührer'] } })
    expect(await w.call('reliefs.certificate', { ...c(), id })).toMatchObject({ kept: true, data: { goal: 'Rührer mit halber Lautstärke' } })
    const sheet = await (await w.fetch(`reliefs/${firm.id}/certificate/${id}/sheet.csv`)).text()
    expect(sheet).toContain('28 von 1500 Zeichen')
    expect(sheet).toContain('Institut für Strömung')
    expect((await w.fetch(`reliefs/${firm.id}/certificate/${id}/sheet.pdf`)).status).toBe(200)
    await expect(w.call('reliefs.certificate', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    await expect(w.call('reliefs.saveCertificate', { clientId: other.id, id, data: start.data })).rejects.toThrow('gibt es nicht')
    await w.call('reliefs.removeProject', { ...c(), id })
  })
})

describe('Strom- und Energiesteuer', () => {
  const y = yearOf(today()) - 1
  test('Mengen, Ergebnis, Frist', async () => {
    const start = await w.call('reliefs.energy', { ...c(), year: y })
    expect(start).toMatchObject({ firm: 'production', confirmed: false, reliefs: [] })
    const use = { ...c(), year: y, month: null, energy: 'strom', use: 'betrieb', quantity: 120_000, note: null }
    const { id } = await w.call('reliefs.saveEnergyUse', use)
    const r = await w.call('reliefs.energy', { ...c(), year: y })
    expect(r.reliefs).toMatchObject([{ id: '9b', amount: euro(2_150), form: '1453' }])
    expect(deadlines(`relief:energy:${firm.id}:${y}:9b%`)).toMatchObject([{ due: makeDate(y + 1, 12, 31), status: 'open' }])
    await expect(w.call('reliefs.saveEnergyUse', { ...use, use: 'heizen' })).rejects.toThrow('passt nicht')
    await w.call('reliefs.saveEnergyFirm', { ...c(), year: y, firm: 'other' })
    expect((await w.call('reliefs.energy', { ...c(), year: y })).reliefs[0]).toMatchObject({ amount: 0 })
    await w.call('reliefs.saveEnergyFirm', { ...c(), year: y, firm: 'production' })
    // Gone and back again: the closed entry stays, a new one follows.
    expect(deadlines(`relief:energy:${firm.id}:${y}:9b%`).map((d) => d.status)).toEqual(['check', 'open'])
    expect((await w.fetch(`reliefs/${firm.id}/energy/${y}/9b/entry-aid.pdf`)).status).toBe(200)
    expect(await (await w.fetch(`reliefs/${firm.id}/energy/${y}/9b/entry-aid.csv`)).text()).toContain('2.150,00')
    await w.call('reliefs.fileEnergy', { ...c(), year: y, relief: '9b', date: today() })
    await expect(w.call('reliefs.removeEnergyUse', { ...c(), id })).rejects.toThrow('schon gestellt')
    expect(deadlines(`relief:energy:${firm.id}:${y}:9b%`).some((d) => d.status === 'open')).toBe(false)
  })
  test('hohe Auszahlung: Erklärung nach der EnSTransV bis 30. Juni', async () => {
    const paid = today()
    await w.call('reliefs.payEnergy', { ...c(), year: y, relief: '9b', date: paid, amount: euro(100_001) })
    expect((await w.call('reliefs.energy', { ...c(), year: y })).reliefs[0].declareBy).toBe(makeDate(y + 2, 6, 30))
    expect(deadlines(`relief:transparency:${firm.id}:%`)).toMatchObject([{ due: makeDate(y + 2, 6, 30), status: 'open' }])
    await w.call('reliefs.payEnergy', { ...c(), year: y, relief: '9b', date: paid, amount: euro(2_150) })
    expect(deadlines(`relief:transparency:${firm.id}:%`)[0]!.status).toBe('done')
  })
})

describe('Energiesteuer nach Quartalen, Nahverkehr und Erklärungen', () => {
  const y = yearOf(today()) - 1
  let id: { clientId: number }
  const load = (year = y) => w.call('reliefs.energy', { ...id, year })
  const use = (month: number | null, quantity: number, more: object = {}) => w.call('reliefs.saveEnergyUse', { ...id, year: y, month, energy: 'strom', use: 'betrieb', quantity, note: null, ...more })
  test('Quartale der Reihe nach, der Selbstbehalt nur einmal', async () => {
    id = { clientId: testClient(w.db, { name: 'Gießerei GmbH', industry: 'Metallverarbeitung', fiscalYearStart: `${y - 1}-01-01` }).id }
    const whole = await use(null, 1_000)
    await expect(w.call('reliefs.saveEnergyPeriod', { ...id, year: y, relief: '9b', period: 'quarter' })).rejects.toThrow('nach Monaten')
    await w.call('reliefs.removeEnergyUse', { ...id, id: whole.id })
    await expect(w.call('reliefs.saveEnergyPeriod', { ...id, year: y, relief: '57', period: 'quarter' })).rejects.toThrow('diesen Zeitraum nicht')
    await w.call('reliefs.saveEnergyPeriod', { ...id, year: y, relief: '9b', period: 'quarter' })
    await expect(use(null, 1_000)).rejects.toThrow('Monat')
    const first = await use(2, 60_000)
    await use(5, 40_000)
    expect((await load()).reliefs.map((r: { span: string; amount: number }) => [r.span, r.amount])).toEqual([['1. Quartal', euro(950)], ['2. Quartal', euro(800)]])
    const file = (part: number, date = makeDate(y, 7, 10)) => w.call('reliefs.fileEnergy', { ...id, year: y, relief: '9b', part, date })
    await expect(file(2)).rejects.toThrow('der Reihe nach')
    await expect(file(1, makeDate(y, 3, 31))).rejects.toThrow('nach dem 31.03.')
    await file(1)
    await expect(w.call('reliefs.removeEnergyUse', { ...id, id: first.id })).rejects.toThrow('schon gestellt')
    await expect(w.call('reliefs.saveEnergyPeriod', { ...id, year: y, relief: '9b', period: 'month' })).rejects.toThrow('ganze Jahr')
    expect(deadlines(`relief:energy:${id.clientId}:${y}:9b%`).at(-1)!.status).toBe('open')
    await file(2)
    expect(deadlines(`relief:energy:${id.clientId}:${y}:9b%`).some((d) => d.status === 'open')).toBe(false)
    // A later quarter reopens the job.
    await use(8, 30_000)
    expect(deadlines(`relief:energy:${id.clientId}:${y}:9b%`).filter((d) => d.status === 'open')).toHaveLength(1)
    expect(await (await w.fetch(`reliefs/${id.clientId}/energy/${y}/9b-2/entry-aid.csv`)).text()).toContain(`2. Quartal ${y}`)
    expect((await w.fetch(`reliefs/${id.clientId}/energy/${y}/9b/entry-aid.csv`)).status).toBe(404)
  })
  test('Auszahlungen eines Jahres zählen für die EnSTransV zusammen', async () => {
    const pay = (part: number, amount: number) => w.call('reliefs.payEnergy', { ...id, year: y, relief: '9b', part, date: makeDate(y, 9, 1), amount })
    await pay(1, euro(60_000))
    expect((await load()).sheets).toEqual([])
    await pay(2, euro(50_000))
    const { sheets } = await load()
    expect(sheets).toMatchObject([{ key: `9b-${y}`, kind: 'refund', amount: euro(110_000), due: makeDate(y + 1, 6, 30), missing: ['Identifikator', 'Wirtschaftszweig', 'Unternehmensgröße'] }])
    expect(await (await w.fetch(`reliefs/${id.clientId}/energy-sheets/${y}/9b-${y}/sheet.csv`)).text()).toContain('100.000 kWh')
    expect((await w.fetch(`reliefs/${id.clientId}/energy-sheets/${y}/9b-${y}/sheet.pdf`)).status).toBe(200)
    await w.call('reliefs.withdrawEnergy', { ...id, year: y, relief: '9b', part: 2 })
    expect((await load()).sheets).toEqual([])
  })
  test('§ 9c StromStG: Verbrauch der Busse aus Kilometern', async () => {
    const trip = { km: 48_200, lineKm: 41_350, total: 57_843.2 }
    await expect(use(null, 0, { use: 'oepnv', trip: { ...trip, lineKm: 50_000 } })).rejects.toThrow('nicht mehr sein')
    await use(null, 0, { use: 'oepnv', trip, note: 'HH-EB 210' })
    const r = (await load()).reliefs.find((x: { id: string }) => x.id === '9c')
    // 49,623 MWh × 9,08 €
    expect(r).toMatchObject({ rows: [{ quantity: 49_623 }], amount: euro(450.58), form: '1121' })
    expect(await (await w.fetch(`reliefs/${id.clientId}/energy/${y}/9c/entry-aid.csv`)).text()).toContain('120,008 kWh')
  })
  test('Selbsterklärung 1139 ab 10.000 € und Anzeige für begünstigte Anlagen', async () => {
    await w.call('reliefs.saveEnergyUse', { ...id, year: y, month: null, energy: 'strom', use: 'prozess', quantity: 1, note: null })
    await w.call('reliefs.saveEnergyUse', { ...id, year: y, month: 11, energy: 'strom', use: 'betrieb', quantity: 600_000, note: null })
    await w.call('reliefs.saveEnergyUse', { ...id, year: y, month: null, energy: 'erdgas', use: 'anlage', quantity: 9_000_000, note: null })
    const before = (await load()).sheets as { key: string; missing: string[]; stop: string[]; due: string }[]
    expect(before.map((s) => s.key)).toEqual(['self', `anlage-${y}`])
    expect(before[1]!.due).toBe(makeDate(y + 1, 6, 30))
    const facts = { identifier: 'DE123456789', branch: '27.51 Eisengießereien', size: 'small', fishery: false, primary: false, young: false, covered: false, answers: { insolvency: false, halfLost: true, rescue: false, recovery: false } }
    await w.call('reliefs.saveEnergyFacts', { ...id, year: y, facts })
    const after = (await load()).sheets as typeof before
    expect(after[0]).toMatchObject({ missing: [], stop: [expect.stringContaining('Stammkapitals')] })
    expect(after[1]!.missing).toEqual([])
    // The firm stays known, the statements are made anew.
    expect((await load(y + 1)).facts).toMatchObject({ branch: '27.51 Eisengießereien', answers: {} })
  })
})

describe('Meldepflichten', () => {
  const y = yearOf(today())
  const load = async () => (await w.call('reliefs.duties', { ...c(), year: y })).rows as { id: string; state: string; why: string; dates: { due: string; booked: boolean }[]; questions: { key: string; source: string | null }[] }[]
  test('Antworten, Frist auf Wunsch, erledigt', async () => {
    expect((await load()).find((d) => d.id === 'platform')!.state).toBe('ask')
    await w.call('reliefs.saveDutyAnswers', { ...c(), year: y, answers: { platform: true } })
    let duty = (await load()).find((d) => d.id === 'platform')!
    expect(duty).toMatchObject({ state: 'duty', dates: [{ due: makeDate(y + 1, 1, 31), booked: false }] })
    await w.call('reliefs.bookDuty', { ...c(), year: y, duty: 'platform' })
    duty = (await load()).find((d) => d.id === 'platform')!
    expect(duty.dates[0]!.booked).toBe(true)
    await w.call('reliefs.saveDutyAnswers', { ...c(), year: y, answers: { platform: false } })
    expect(deadlines(`duty:${firm.id}:${y}:platform:%`).map((d) => d.status)).toEqual(['done'])
    await w.call('reliefs.dutyDone', { ...c(), year: y, duty: 'owners', date: today() })
    expect((await load()).find((d) => d.id === 'owners')).toMatchObject({ doneOn: today() })
    await expect(w.call('reliefs.saveDutyAnswers', { ...c(), year: y, answers: { platform: 'ja' } })).rejects.toThrow('passt nicht')
    await expect(w.call('reliefs.dutyDone', { ...c(), year: y, duty: 'owners', date: addDays(today(), 1) })).rejects.toThrow('Zukunft')
    expect((await w.fetch(`reliefs/${firm.id}/duties/${y}/check.pdf`)).status).toBe(200)
  })
  test('bleibende Antworten gelten im nächsten Jahr, Beträge nicht', async () => {
    await w.call('reliefs.saveDutyAnswers', { ...c(), year: y, answers: { group: 'none', foreign: 'business' } })
    const { answers } = await w.call('reliefs.duties', { ...c(), year: y + 1 })
    expect(answers).toMatchObject({ group: 'none' })
    expect(answers.foreign).toBeUndefined()
  })
  test('Eingänge und Versendungen kommen aus der Umsatzsteuer', async () => {
    const trader = testClient(w.db, { name: 'Handel GmbH', fiscalYearStart: '2026-01-01' })
    post(w.db, trader.id, [{ date: '2026-02-10', amount: euro(1_200_000), side: 'H', account: '8125', contra: '1200' }])
    const { rows, answers } = await w.call('reliefs.duties', { clientId: trader.id, year: 2026 })
    expect(answers.dispatches).toBe(euro(1_200_000))
    expect(rows.find((r: { id: string }) => r.id === 'intrastat')).toMatchObject({ state: 'duty', why: expect.stringContaining('Versendungen') })
  })
})

describe('Rechte', () => {
  test('fremde Mandanten und fremde Einträge', async () => {
    const outside = person(w, 'client', [[other.id, { steuern: 'write', lohn: 'none' }]])
    for (const name of ['reliefs.research', 'reliefs.researchWages']) await expect(outside.call(name, { clientId: firm.id, fiscalEnd: '2025-12-31', segment: '2025-01-01' })).rejects.toThrow()
    await expect(outside.call('reliefs.energy', { clientId: firm.id, year: 2025 })).rejects.toThrow()
    await expect(outside.call('reliefs.duties', { clientId: firm.id, year: 2025 })).rejects.toThrow()
    for (const path of ['research/2025-12-31/entry-aid.csv', 'energy/2025/9b/entry-aid.csv', 'duties/2025/check.pdf']) expect((await w.fetch(`reliefs/${firm.id}/${path}`, { headers: { cookie: outside.cookie } })).status).toBe(403)
    const id = w.db.value<number>('SELECT id FROM researchProjects WHERE clientId = ?', [firm.id])!
    await expect(outside.call('reliefs.saveProject', { clientId: other.id, id, ...project })).rejects.toThrow('gibt es nicht')
    await expect(outside.call('reliefs.removeProject', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    const use = w.db.value<number>('SELECT id FROM energyUse WHERE clientId = ?', [firm.id])!
    await expect(outside.call('reliefs.removeEnergyUse', { clientId: other.id, id: use })).rejects.toThrow('gibt es nicht')
    expect(await outside.call('reliefs.researchWages', { clientId: other.id, fiscalEnd: '2025-12-31', segment: '2025-01-01' })).toBeNull()
    await expect(outside.call('reliefs.fileEnergy', { clientId: other.id, year: 2025, relief: '9b', date: '2026-01-10' })).rejects.toThrow()
  })
})

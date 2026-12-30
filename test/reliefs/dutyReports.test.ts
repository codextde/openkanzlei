import { beforeAll, describe, expect, test } from 'bun:test'
import { emptyCountry, emptyEntity } from '../../src/core/tax/reliefs/cbcr.ts'
import { emptyDac6 } from '../../src/core/tax/reliefs/dac6.ts'
import { takeOver } from '../../src/core/tax/reliefs/matrix.ts'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let firm: Client
let other: Client
const euro = (n: number) => Math.round(n * 100)
const c = () => ({ clientId: firm.id })
beforeAll(async () => {
  w = await world()
  firm = testClient(w.db, { name: 'Muster Technik GmbH', legalForm: 'gmbh', fiscalYearStart: '2025-01-01', state: 'BW', city: 'Ulm', zip: '89073', street: 'Weg 1', taxNumber: '57123/45678' })
  other = testClient(w.db, { name: 'Andere GmbH', fiscalYearStart: '2025-01-01' })
  savePartner(w.db, firm, { kind: 'supplier', name: 'Legno S.r.l.', account: '70001', country: 'IT', vatId: 'IT12345670017' })
  savePartner(w.db, firm, { kind: 'customer', name: 'Moser GmbH', account: '10001', country: 'AT', vatId: 'ATU12345675' })
  savePartner(w.db, firm, { kind: 'supplier', name: 'Muster Holding AG', account: '70002', country: 'CH' })
  post(w.db, firm.id, [
    { date: '2025-03-10', amount: euro(4_000), side: 'S', account: '3425', contra: '70001', doc1: 'R1', text: 'Furnier' },
    { date: '2025-03-20', amount: euro(1_000), side: 'H', account: '3425', contra: '70001', doc1: 'G1', text: 'Gutschrift' },
    { date: '2025-03-12', amount: euro(9_000), side: 'S', account: '10001', contra: '8125', doc1: 'A1', text: 'Theke', vatId: 'ATU12345675' },
    { date: '2025-05-02', amount: euro(12_000), side: 'S', account: '4900', contra: '70002', doc1: 'V1', text: 'Verwaltung' },
  ])
})

describe('Intrastat aus den Büchern', () => {
  const month = { month: '2025-03' }
  test('nimmt jede Warenbewegung einmal auf und lässt Gutschriften liegen', async () => {
    expect(await w.call('reliefs.takeIntrastat', { ...c(), ...month })).toEqual({ added: 2, credits: 1 })
    expect(await w.call('reliefs.takeIntrastat', { ...c(), ...month })).toEqual({ added: 0, credits: 1 })
    const data = await w.call('reliefs.intrastat', { ...c(), ...month })
    expect(data.lines).toMatchObject([
      { flow: 'A', state: 'IT', invoiced: euro(4_000), partner: 'Legno S.r.l.', doc: 'R1', region: '08' }, { flow: 'D', state: 'AT', invoiced: euro(9_000), vatId: 'ATU12345675' },
    ])
    expect(data.lines[0].problems).toContain('Warennummer mit 8 Ziffern')
    expect(data.flows).toMatchObject([{ flow: 'A', books: euro(3_000), reported: euro(4_000), open: 1 }, { flow: 'D', books: euro(9_000), reported: euro(9_000), open: 0 }])
  })
  test('die Datei kommt erst, wenn alle Zeilen vollständig sind', async () => {
    const path = `reliefs/${firm.id}/intrastat/2025-03`
    expect((await w.fetch(`${path}/instat.xml`)).status).toBe(400)
    const { lines } = await w.call('reliefs.intrastat', { ...c(), ...month })
    for (const { id, entryId: _, problems: __, partner, doc, ...line } of lines) await w.call('reliefs.saveIntrastatLine', { ...c(), ...month, id, partner, doc, line: { ...line, code: '44089085', description: 'Furnier', origin: line.flow === 'A' ? 'IT' : 'DE', mass: 120 } })
    const xml = await (await w.fetch(`${path}/instat.xml`)).text()
    expect(xml).toContain('<netMass>120</netMass>')
    expect(xml).toContain('<invoicedAmount>9000</invoicedAmount>')
    expect((await (await w.fetch(`${path}/idev.csv`)).text()).trim().split('\r\n')).toHaveLength(2)
    expect((await w.fetch(`${path}/core.csv`)).status).toBe(200)
    await w.call('reliefs.intrastatFiled', { ...c(), ...month, date: '2025-04-14' })
    expect((await w.call('reliefs.intrastat', { ...c(), ...month })).filed).toBe('2025-04-14')
  })
  test('eine neue Bewegung übernimmt Warennummer und Region vom letzten Mal', async () => {
    post(w.db, firm.id, [{ date: '2025-04-03', amount: euro(500), side: 'S', account: '3425', contra: '70001', doc1: 'R2', text: 'Furnier' }])
    await w.call('reliefs.takeIntrastat', { ...c(), month: '2025-04' })
    const { lines } = await w.call('reliefs.intrastat', { ...c(), month: '2025-04' })
    expect(lines).toMatchObject([{ code: '44089085', origin: 'IT', mass: null, problems: ['Eigenmasse in kg oder Menge in der besonderen Maßeinheit'] }])
  })
  test('eine Zeile eines anderen Mandanten bleibt unberührt', async () => {
    const { lines } = await w.call('reliefs.intrastat', { ...c(), month: '2025-04' })
    await expect(w.call('reliefs.removeIntrastatLine', { clientId: other.id, id: lines[0].id })).rejects.toThrow('Diese Zeile gibt es nicht.')
  })
})

describe('Transaktionsmatrix', () => {
  const year = { kind: 'matrix', year: 2025, id: null }
  test('schlägt Geschäfte mit Partnern im Ausland nach Konten vor', async () => {
    const r = await w.call('reliefs.dutyReport', { ...c(), ...year })
    expect(r.partners.find((p: { name: string }) => p.name === 'Muster Holding AG')).toMatchObject({ state: 'CH', rows: [{ account: '4900', side: 'receives', price: euro(12_000) }] })
    expect(r.partners.find((p: { name: string }) => p.name === 'Moser GmbH')).toMatchObject({ rows: [{ side: 'renders', subject: 'goods', price: euro(9_000) }] })
  })
  test('speichert, warnt bei zwei Bearbeitern und gibt PDF und CSV aus', async () => {
    const r = await w.call('reliefs.dutyReport', { ...c(), ...year })
    const rows = takeOver([], r.partners.find((p: { name: string }) => p.name === 'Muster Holding AG').rows, () => 'a').map((x) => ({ ...x, contract: 'Dienstleistungsvertrag 2024', method: 'cost' as const }))
    const save = { ...c(), ...year, version: 0, data: { ordered: '2026-03-10', rows } }
    const saved = await w.call('reliefs.saveDutyReport', save)
    await expect(w.call('reliefs.saveDutyReport', save)).rejects.toThrow('inzwischen geändert')
    expect(saved.version).toBe(1)
    const text = await (await w.fetch(`reliefs/${firm.id}/duty-sheets/matrix/2025/matrix.csv`)).text()
    expect(text).toContain('"Muster Holding AG";"Muster Technik GmbH";"12.000,00";"12.000,00";"Dienstleistungsvertrag 2024";"Kostenaufschlagsmethode";"Schweiz";"Nein"')
    expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/matrix/2025/sheet.pdf`)).headers.get('content-type')).toBe('application/pdf')
  })
})

describe('Dateien für das BZSt', () => {
  test('Länderbericht: erst vollständig, dann Datei, dann Berichtigung', async () => {
    const key = { kind: 'cbcr', year: 2025, id: null }
    const r = await w.call('reliefs.dutyReport', { ...c(), ...key })
    expect(r.data).toMatchObject({ start: '2025-01-01', end: '2025-12-31', entity: { name: 'Muster Technik GmbH', city: 'Ulm' } })
    const country = { ...emptyCountry('de', 'DE'), unrelated: euro(800_000_000), entities: [{ ...emptyEntity('e'), name: 'Muster Technik GmbH', activities: ['CBC504'] }] }
    const first = await w.call('reliefs.saveDutyReport', { ...c(), ...key, version: 0, data: { ...r.data, countries: [country] } })
    await expect(w.call('reliefs.makeDutyFile', { ...c(), kind: 'cbcr', id: first.id })).rejects.toThrow('BZSt-Nummer')
    const full = { ...r.data, bzNumber: 'BZ123456789', entity: { ...r.data.entity, taxNumber: '285712345678' }, countries: [country] }
    await w.call('reliefs.saveDutyReport', { ...c(), ...key, id: first.id, version: 1, data: full })
    const file = await w.call('reliefs.makeDutyFile', { ...c(), kind: 'cbcr', id: first.id })
    expect(await (await w.fetch(`reliefs/${firm.id}/duty-files/${file.id}`)).text()).toContain('CBC401')
    await expect(w.call('reliefs.makeDutyFile', { ...c(), kind: 'cbcr', id: first.id })).rejects.toThrow('nichts geändert')
    await w.call('reliefs.saveDutyReport', { ...c(), ...key, id: first.id, version: 2, data: { ...full, countries: [{ ...country, employees: 900 }] } })
    const second = await w.call('reliefs.makeDutyFile', { ...c(), kind: 'cbcr', id: first.id })
    expect(await (await w.fetch(`reliefs/${firm.id}/duty-files/${second.id}`)).text()).toContain('CBC402')
    await expect(w.call('reliefs.dropDutyFile', { ...c(), id: file.id })).rejects.toThrow('Nur die letzte Datei')
    await w.call('reliefs.dropDutyFile', { ...c(), id: second.id })
    expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/cbcr/2025/sheet.pdf`)).status).toBe(200)
    expect((await w.fetch(`reliefs/${other.id}/duty-files/${file.id}`)).status).toBe(404)
  })
  test('Steuergestaltungen stehen einzeln in der Liste', async () => {
    const d = { ...emptyDac6(), name: 'Lizenzverlagerung', states: ['DE', 'IE'] }
    const { id } = await w.call('reliefs.saveDutyReport', { ...c(), kind: 'dac6', year: 2025, id: null, version: 0, data: d })
    expect(await w.call('reliefs.arrangements', c())).toMatchObject([{ id, name: 'Lizenzverlagerung', files: 0 }])
    await expect(w.call('reliefs.makeDutyFile', { ...c(), kind: 'dac6', id })).rejects.toThrow('Es fehlt noch')
    await w.call('reliefs.removeDutyReport', { ...c(), id })
    expect(await w.call('reliefs.arrangements', c())).toEqual([])
  })
  test('Gruppenträgermeldung als Blatt', async () => {
    expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/mintax/2025/sheet.pdf`)).status).toBe(200)
  })
})

describe('Mengenregister', () => {
  const add = (kind: string, material: string, month: string, kg: number) => w.call('reliefs.saveQuantity', { ...c(), id: null, kind, material, month, kg, note: '' })
  test('Einwegkunststoff mit Abgabe nach § 2 EWKFondsV', async () => {
    await add('plastic', 'cups', '2025-02', 80.5)
    await add('plastic', 'cups', '2025-03', 40)
    await add('plastic', 'cups', '2026-01', 7)
    const { plastic } = await w.call('reliefs.quantities', { ...c(), kind: 'plastic', year: 2025 })
    // 120.5 kg × 1.236 € = 148.94 €; from 100 kg on somebody has to audit.
    expect(plastic).toMatchObject({ kg: 120.5, levy: euro(148.94), audit: true })
    expect(await (await w.fetch(`reliefs/${firm.id}/quantities/plastic/2025/sheet.csv`)).text()).toContain('"Getränkebecher";"120,5 kg"')
    await expect(add('plastic', 'glass', '2025-02', 1)).rejects.toThrow('Diese Art gibt es nicht.')
  })
  test('Verpackungen nach Material', async () => {
    await add('packaging', 'paper', '2025-02', 51_000)
    const { packaging } = await w.call('reliefs.quantities', { ...c(), kind: 'packaging', year: 2025 })
    expect(packaging).toMatchObject({ kg: 51_000, small: false, statement: true })
    expect((await w.fetch(`reliefs/${firm.id}/quantities/packaging/2025/sheet.pdf`)).status).toBe(200)
  })
})

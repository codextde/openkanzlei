import { beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
type Person = ReturnType<typeof person>
let kern: Client
let other: Client
let eva: Person
const year = Number(today().slice(0, 4))
beforeAll(async () => void (w = await world()))
beforeEach(() => {
  kern = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat', taxNumber: '57123/45678' })
  other = testClient(w.db, { name: 'Andere, Udo', legalForm: 'privat' })
  eva = person(w, 'client', [[kern.id, { stammdaten: 'read', steuern: 'read' }]])
})
const at = () => ({ clientId: kern.id })
const start = async (y = year): Promise<number> => (await eva.call('taxes.startYear', { ...at(), year: y })).id
const page = (who: Person = eva, y = year) => who.call('taxes.collect', { ...at(), year: y })
const line = async (key: string) => (await page()).current.topics.flatMap((t: any) => t.lines).find((l: any) => l.key === key)
const png = (n = 0) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n])
async function send(who: Person, id: number, key: string, bytes = png(), name = 'Quittung.png', clientId = kern.id): Promise<{ status: number; body: any }> {
  const form = new FormData()
  form.append('file', new File([bytes], name, { type: 'text/html' }))
  form.append('key', key)
  const r = await w.fetch(`taxes/${clientId}/collect/${id}`, { method: 'POST', headers: { cookie: who.cookie }, body: form })
  return { status: r.status, body: await r.json() }
}
const notices = () => w.db.all<{ title: string; href: string }>("SELECT n.title, n.href FROM notices n JOIN users u ON u.id = n.userId WHERE u.kind = 'staff' AND n.clientId = ? ORDER BY n.id", [kern.id])

describe('Steuerjahr selbst anfangen', () => {
  test('Privatpersonen dürfen es ohne Zutun der Kanzlei, die erfährt davon', async () => {
    expect(await page()).toMatchObject({ allowed: true, current: null })
    const id = await start()
    expect(w.db.one('SELECT kind, year, status FROM taxReturns WHERE id = ?', [id])).toEqual({ kind: 'est', year, status: 'open' })
    expect(notices()).toEqual([{ title: `Muster, Eva hat das Steuerjahr ${year} angefangen`, href: `/m/${kern.id}/steuern/${id}?ansicht=unterlagen` }])
    // Once more opens the same one
    expect(await start()).toBe(id)
    expect((await page()).current).toMatchObject({ id, year, closed: false })
  })
  test('Firmen nur, wenn die Kanzlei es erlaubt; Kapitalgesellschaften nie', async () => {
    const shop = testClient(w.db, { name: 'Café', legalForm: 'einzelunternehmen' })
    const owner = person(w, 'client', [[shop.id, { stammdaten: 'read', steuern: 'read' }]])
    expect(await owner.call('taxes.collect', { clientId: shop.id })).toMatchObject({ allowed: false })
    await expect(owner.call('taxes.startYear', { clientId: shop.id, year })).rejects.toThrow('nicht freigeschaltet')
    await expect(owner.call('taxes.allowCollecting', { clientId: shop.id, on: true })).rejects.toThrow()
    await w.call('taxes.allowCollecting', { clientId: shop.id, on: true })
    expect((await owner.call('taxes.startYear', { clientId: shop.id, year })).id).toBeNumber()
    await expect(w.call('taxes.allowCollecting', { clientId: testClient(w.db).id, on: true })).rejects.toThrow('Einkommensteuer')
  })
  test('schaltet die Kanzlei es ab, geht auch bei Privatpersonen nichts mehr', async () => {
    const id = await start()
    await w.call('taxes.allowCollecting', { ...at(), on: false })
    await expect(eva.call('taxes.saveReceipt', { ...at(), id, key: 'health', amount: 5_00 })).rejects.toThrow('nicht freigeschaltet')
    expect((await send(eva, id, 'health')).status).toBe(400)
  })
  test('nur das laufende und das letzte Jahr', async () => {
    await expect(start(year - 2)).rejects.toThrow('Kanzlei')
    await expect(start(year + 1)).rejects.toThrow()
    expect(await start(year - 1)).toBeNumber()
  })
})

describe('Belege sammeln', () => {
  test('Foto, Betrag und Summe je Zeile; die Kanzlei sieht die Unterlage', async () => {
    const id = await start()
    expect(await line('health')).toMatchObject({ state: 'missing', receipts: [], sum: 0 })
    const { body } = await send(eva, id, 'health')
    await eva.call('taxes.saveReceipt', { ...at(), id, receiptId: body.ids[0], key: 'health', purpose: 'medical', date: `${year}-01-01`, amount: 80_00, part: 30_00, note: 'Zahnarzt' })
    await eva.call('taxes.saveReceipt', { ...at(), id, key: 'health', purpose: 'medical', date: `${year}-01-01`, amount: 20_00, note: 'Apotheke, Beleg folgt' })
    expect(await line('health')).toMatchObject({ state: 'here', sum: 100_00 })
    const paper = (await w.call('taxes.return', { ...at(), id })).papers.find((p: any) => p.key === 'health')
    expect(paper).toMatchObject({ state: 'received', documents: [{ name: 'Quittung.png', mime: 'image/png' }] })
    expect(paper.receipts.map((r: any) => r.amount)).toEqual([80_00, 20_00])
    // One unread line is enough for many receipts
    expect(notices().map((n) => n.title)).toEqual([`Muster, Eva hat das Steuerjahr ${year} angefangen`, `Neue Belege für die Steuer ${year}`])
  })
  test('dieselbe Datei zweimal und fremde Dateiarten werden abgelehnt', async () => {
    const id = await start()
    await send(eva, id, 'health')
    expect((await send(eva, id, 'donations')).body.error).toContain('schon')
    expect((await send(eva, id, 'health', png(1), 'seite.html')).status).toBe(400)
  })
  test('was nicht zutrifft, fehlt nicht mehr; eine weitere Zeile lässt sich anlegen', async () => {
    const id = await start()
    await eva.call('taxes.setLine', { ...at(), id, key: 'donations', needed: false })
    expect(await line('donations')).toMatchObject({ state: 'waived' })
    // A receipt brings it back
    await eva.call('taxes.saveReceipt', { ...at(), id, key: 'donations', purpose: 'gift', amount: 50_00, note: 'Tafel' })
    expect(await line('donations')).toMatchObject({ state: 'here' })
    const { key } = await eva.call('taxes.addLine', { ...at(), id, kind: 'work' })
    expect(await line(key)).toMatchObject({ state: 'missing', title: 'Ausgaben für den Beruf' })
    await expect(eva.call('taxes.addLine', { ...at(), id, kind: 'work' })).rejects.toThrow('schon')
    await expect(eva.call('taxes.saveReceipt', { ...at(), id, key: 'nichts', amount: 1 })).rejects.toThrow('Zeile')
  })
  test('eine Anforderung der Kanzlei ist mit dem Beleg erledigt', async () => {
    const id = await start()
    await w.call('taxes.requestPapers', { ...at(), id, keys: ['insurance'], due: null })
    expect(await line('insurance')).toMatchObject({ state: 'asked' })
    await send(eva, id, 'insurance')
    expect(w.db.value<string>("SELECT status FROM portalRequests WHERE ref = ?", [`tax:${id}:insurance`])).toBe('done')
  })
  test('fertig: die Kanzlei erfährt es, die Erklärung gilt als vollständig', async () => {
    const id = await start(year - 1)
    await eva.call('taxes.finishCollecting', { ...at(), id })
    expect(w.db.value<string>('SELECT status FROM taxReturns WHERE id = ?', [id])).toBe('complete')
    expect(notices().at(-1)!.title).toBe(`Muster, Eva: alle Belege für die Steuer ${year - 1} sind da`)
    expect((await page(eva, year - 1)).current.finishedAt).toBeString()
  })
})

describe('Übernahme durch die Kanzlei', () => {
  const values = async (id: number) => (await w.call('taxes.return', { ...at(), id })).data
  test('Beträge kommen in die Felder der Erklärung, jeder Beleg einmal', async () => {
    const id = await start()
    await eva.call('taxes.addLine', { ...at(), id, kind: 'work' })
    const add = (key: string, purpose: string, amount: number, more = {}) => eva.call('taxes.saveReceipt', { ...at(), id, key, purpose, amount, ...more })
    await add('work:A', 'tools', 300_00)
    await add('work:A', 'tools', 40_00)
    await add('work:A', 'training', 120_00)
    await add('health', 'medical', 500_00, { part: 100_00 })
    await add('household', 'craftsmen', 900_00, { part: 400_00, note: 'Maler Hofmann', date: `${year}-01-01` })
    await add('donations', 'gift', 50_00, { note: 'Tafel', date: `${year}-01-01` })
    await add('donations', 'party', 60_00)
    await add('insurance', 'liability', 90_00)
    for (const key of ['work:A', 'health', 'household', 'donations', 'insurance']) await w.call('taxes.takeReceipts', { ...at(), id, key })
    const d = await values(id)
    expect(d['costs:A'][0].values).toEqual({ tools: 340_00, training: 120_00 })
    expect(d.burden[0].values).toMatchObject({ kind: 'medical', amount: 500_00, refunded: 100_00 })
    expect(d.household[0].values).toEqual({ what: 'Maler Hofmann', kind: 'craftsmen', total: 900_00, labour: 400_00 })
    expect(d.donation[0].values).toEqual({ recipient: 'Tafel', amount: 50_00, paid: `${year}-01-01` })
    expect(d.special[0].values).toEqual({ party: 60_00 })
    expect(d['insurance:A'][0].values).toEqual({ liability: 90_00 })
    // A later receipt adds to it, those taken before do not count again
    await add('work:A', 'tools', 10_00)
    await w.call('taxes.takeReceipts', { ...at(), id, key: 'work:A' })
    expect((await values(id))['costs:A'][0].values.tools).toBe(350_00)
    await expect(w.call('taxes.takeReceipts', { ...at(), id, key: 'work:A' })).rejects.toThrow('nichts')
  })
  test('ein übernommener Beleg bleibt, wie er ist; ein anderer lässt sich zurücknehmen', async () => {
    const id = await start()
    const { body } = await send(eva, id, 'health')
    await eva.call('taxes.saveReceipt', { ...at(), id, receiptId: body.ids[0], key: 'health', purpose: 'medical', amount: 10_00 })
    await w.call('taxes.takeReceipts', { ...at(), id, key: 'health' })
    await expect(eva.call('taxes.removeReceipt', { ...at(), id, receiptId: body.ids[0] })).rejects.toThrow('übernommen')
    await expect(eva.call('taxes.saveReceipt', { ...at(), id, receiptId: body.ids[0], key: 'health', amount: 99_00 })).rejects.toThrow('übernommen')
    const second = (await send(eva, id, 'health', png(2))).body.ids[0]
    await eva.call('taxes.removeReceipt', { ...at(), id, receiptId: second })
    expect((await line('health')).receipts).toHaveLength(1)
    expect(w.db.value("SELECT COUNT(*) FROM documents WHERE clientId = ? AND deletedAt IS NULL", [kern.id])).toBe(1)
  })
})

describe('Rechte', () => {
  test('Lesen genügt zum Sammeln, an die Erklärung selbst kommt der Mandant nicht', async () => {
    const id = await start()
    await eva.call('taxes.saveReceipt', { ...at(), id, key: 'health', purpose: 'medical', amount: 10_00 })
    const before = w.db.one<object>('SELECT data, status FROM taxReturns WHERE id = ?', [id])
    for (const [name, input] of [
      ['save', { id, changes: [{ path: 'person:A/1/firstName', value: 'X' }] }], ['addEntry', { id, key: 'job:A' }], ['removeEntry', { id, key: 'job:A', item: 'x' }], ['takeOver', { id }], ['takeReceipts', { id, key: 'health' }], ['open', { year, kind: 'est' }],
      ['setStatus', { id, status: 'review' }], ['markFiled', { id, date: today(), ticket: null }], ['remove', { id }], ['paper', { id, key: 'health', title: 'Belege', state: 'waived' }], ['requestPapers', { id, keys: ['health'], due: null }], ['allowCollecting', { on: false }],
    ] as [string, object][]) await expect(eva.call(`taxes.${name}`, { ...at(), ...input })).rejects.toThrow()
    expect(w.db.one<object>('SELECT data, status FROM taxReturns WHERE id = ?', [id])).toEqual(before)
  })
  test('auch mit Schreibrecht übernimmt nur die Kanzlei', async () => {
    const id = await start()
    const udo = person(w, 'client', [[kern.id, { stammdaten: 'read', steuern: 'write' }]])
    await udo.call('taxes.saveReceipt', { ...at(), id, key: 'health', purpose: 'medical', amount: 10_00 })
    await expect(udo.call('taxes.takeReceipts', { ...at(), id, key: 'health' })).rejects.toThrow('nur Ihre Kanzlei')
    await expect(udo.call('taxes.allowCollecting', { ...at(), on: false })).rejects.toThrow('nur Ihre Kanzlei')
  })
  test('ohne Steuerrecht und bei fremden Mandanten geht nichts', async () => {
    const id = await start()
    const mia = person(w, 'client', [[kern.id, { stammdaten: 'read', belege: 'write' }]])
    const udo = person(w, 'client', [[other.id, { stammdaten: 'read', steuern: 'read' }]])
    const { body } = await send(eva, id, 'health')
    const receiptId = body.ids[0]
    for (const who of [mia, udo]) {
      await expect(page(who)).rejects.toThrow()
      await expect(who.call('taxes.startYear', { ...at(), year: year - 1 })).rejects.toThrow()
      expect((await send(who, id, 'health', png(3))).status).toBe(403)
      expect((await w.fetch(`taxes/${kern.id}/collect/${id}/files/${receiptId}`, { headers: { cookie: who.cookie } })).status).toBe(403)
    }
    // Own client, foreign return
    for (const [name, input] of [['saveReceipt', { key: 'health', amount: 1 }], ['saveReceipt', { receiptId, key: 'health', amount: 1 }], ['removeReceipt', { receiptId }], ['setLine', { key: 'health', needed: false }], ['addLine', { kind: 'work' }], ['finishCollecting', {}]] as [string, object][])
      await expect(udo.call(`taxes.${name}`, { clientId: other.id, id, ...input })).rejects.toThrow('gibt es nicht')
    expect((await send(udo, id, 'health', png(4), 'a.png', other.id)).status).toBe(404)
    expect((await w.fetch(`taxes/${other.id}/collect/${id}/files/${receiptId}`, { headers: { cookie: udo.cookie } })).status).toBe(404)
    // The receipt itself opens for Eva, although she has no right to the documents
    const file = await w.fetch(`taxes/${kern.id}/collect/${id}/files/${receiptId}`, { headers: { cookie: eva.cookie } })
    expect([file.status, file.headers.get('content-type')]).toEqual([200, 'image/png'])
  })
  test('eine Erklärung zu einer anderen Steuer ist nichts zum Sammeln, eine abgegebene ist zu', async () => {
    const id = await start(year - 1)
    const note = w.db.insert('taxReturns', { clientId: kern.id, year, kind: 'other', title: 'Grundsteuer', createdAt: today(), updatedAt: today() })
    await expect(eva.call('taxes.saveReceipt', { ...at(), id: note, key: 'health', amount: 1 })).rejects.toThrow('gibt es nicht')
    await w.call('taxes.markFiled', { ...at(), id, date: today(), ticket: null })
    await expect(eva.call('taxes.saveReceipt', { ...at(), id, key: 'health', amount: 1 })).rejects.toThrow('abgegeben')
    expect((await page(eva, year - 1)).current).toMatchObject({ closed: true })
  })
})

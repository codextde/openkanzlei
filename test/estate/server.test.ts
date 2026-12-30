import { beforeAll, describe, expect, test } from 'bun:test'
import { emptyAcquirer, emptyAsset, emptyDebt, type Estate } from '../../src/core/tax/estate/types.ts'
import { emptyProperty } from '../../src/core/tax/estate/property.ts'
import type { Client } from '../../src/server/module.ts'
import { person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let client: Client
let other: Client
beforeAll(async () => {
  w = await world()
  client = testClient(w.db, { name: 'Familie Muster', legalForm: 'privat', state: 'NW', street: 'Am Bach 1', zip: '50667', city: 'Köln' })
  other = testClient(w.db)
})
const euro = (n: number) => n * 100
const add = async (kind: 'gift' | 'death' = 'death', role: 'giver' | 'acquirer' | 'none' = 'acquirer') => (await w.call<{ id: number }>('estate.addCase', { clientId: client.id, kind, date: '2026-05-04', role, title: 'Nachlass Muster' })).id
const get = (id: number) => w.call<{ version: number; input: Estate; filedOn: string | null }>('estate.case', { clientId: client.id, id })
const save = async (id: number, change: (e: Estate) => Estate) => {
  const { version, input } = await get(id)
  return w.call('estate.saveCase', { clientId: client.id, id, version, input: change(input) })
}
const deadlines = (id: number) => w.db.all<{ title: string; due: string; status: string }>('SELECT title, due, status FROM deadlines WHERE ref LIKE ? ORDER BY due', [`estate:${id}:%`])

const filled = (e: Estate): Estate => ({
  ...e, giver: { ...e.giver, name: 'Erna Muster' }, acquirers: [{ ...e.acquirers[0]!, knownOn: '2026-05-04' }, { ...emptyAcquirer('n'), name: 'Nils Neffe', relation: 'nephew', num: 0 }],
  assets: [{ ...emptyAsset('h', 'land'), name: 'Haus', property: 'p' }, { ...emptyAsset('b', 'bank'), value: euro(300_000) }], debts: [{ ...emptyDebt('v', 'legacy'), value: euro(50_000), receiver: 'n' }],
  properties: [{ ...emptyProperty('p'), name: 'Haus', kind: 'undeveloped', area: 1_000, landValue: euro(400) }],
})

describe('cases', () => {
  test('a new case takes over the client and the list shows the tax of all acquirers', async () => {
    const id = await add()
    expect((await get(id)).input.acquirers[0]).toMatchObject({ name: 'Familie Muster', street: 'Am Bach 1', city: '50667 Köln' })
    await save(id, filled)
    const row = (await w.call<any[]>('estate.cases', { clientId: client.id })).find((r) => r.id === id)
    // child: 400,000 + 300,000 - 50,000 - 15,000 - 400,000 = 235,000 at 11 %; nephew: 50,000 - 20,000 = 30,000 at 15 %
    expect(row).toMatchObject({ value: euro(700_000), tax: euro(25_850 + 4_500), acquirers: 2, missing: 0 })
    expect(row.next).toMatchObject({ due: '2026-08-04' })
  })
  test('two people at once: the second one is told', async () => {
    const id = await add()
    const { input } = await get(id)
    await w.call('estate.saveCase', { clientId: client.id, id, version: 1, input })
    await expect(w.call('estate.saveCase', { clientId: client.id, id, version: 1, input })).rejects.toThrow('neu laden')
  })
  test('nonsense is refused with the field', async () => {
    const id = await add()
    await expect(save(id, (e) => ({ ...e, assets: [{ ...emptyAsset('x', 'bank'), value: -5 }] }))).rejects.toThrow('negativ')
    await expect(save(id, (e) => ({ ...e, date: '2019-01-01' }))).rejects.toThrow('vor dem 01.01.2023')
    await expect(save(id, (e) => ({ ...e, kind: 'gift' }))).rejects.toThrow('kein Erbfall')
    await expect(w.call('estate.addCase', { clientId: client.id, kind: 'gift', date: '2022-12-31', role: 'none', title: 'Alt' })).rejects.toThrow('vor dem 01.01.2023')
  })
  test('cases of another client stay closed', async () => {
    const id = await add()
    for (const [name, input] of [['case', {}], ['saveCase', { version: 1 }], ['copyCase', {}], ['trackCase', { on: true }], ['fileCase', { date: '2026-06-01' }], ['reopenCase', {}], ['archiveCase', { paper: 'forms' }], ['removeCase', {}]] as const) {
      await expect(w.call(`estate.${name}`, { clientId: other.id, id, ...input })).rejects.toThrow('gibt es nicht')
    }
    for (const paper of ['calculation.pdf', 'valuation.pdf', 'forms.pdf', 'forms.csv', 'assets.csv', 'notice.pdf?who=e1']) expect((await w.fetch(`estate/${other.id}/${id}/${paper}`)).status).toBe(404)
  })
  test('readers cannot change a case, and a client only sees it', async () => {
    const id = await add()
    const { input } = await get(id)
    const reader = await person(w, { email: 'leser@test.example', kind: 'staff', role: 'staff', perms: { steuern: 'read' }, clients: [{ clientId: client.id, perms: {} }] })
    const outside = await person(w, { email: 'mandant@test.example', clients: [{ clientId: client.id, perms: { steuern: 'write' } }] })
    const stranger = await person(w, { email: 'fremd@test.example', clients: [{ clientId: other.id, perms: { steuern: 'write' } }] })
    for (const who of [reader, outside]) {
      expect(await who.call('estate.case', { clientId: client.id, id })).toMatchObject({ title: 'Nachlass Muster' })
      await expect(who.call('estate.saveCase', { clientId: client.id, id, version: 1, input })).rejects.toThrow()
      await expect(who.call('estate.removeCase', { clientId: client.id, id })).rejects.toThrow()
      await expect(who.call('estate.fileCase', { clientId: client.id, id, date: '2026-06-01' })).rejects.toThrow()
    }
    await expect(stranger.call('estate.case', { clientId: client.id, id })).rejects.toThrow()
    expect(await get(id)).toMatchObject({ version: 1, filedOn: null })
  })
  test('copy and remove', async () => {
    const id = await add()
    const { id: copy } = await w.call('estate.copyCase', { clientId: client.id, id })
    expect(await get(copy)).toMatchObject({ title: 'Nachlass Muster, Kopie' })
    await w.call('estate.removeCase', { clientId: client.id, id: copy })
    await expect(get(copy)).rejects.toThrow('gibt es nicht')
  })
})

describe('deadline book and filing', () => {
  test('dates go into the deadline book only when wanted, follow changes and leave with the case', async () => {
    const id = await add()
    await save(id, filled)
    expect(deadlines(id)).toEqual([])
    await w.call('estate.trackCase', { clientId: client.id, id, on: true })
    // Three months from the day of death; the nephew's from the same day, as his own is missing.
    expect(deadlines(id).map((d) => [d.due, d.status])).toEqual([['2026-08-04', 'open'], ['2026-08-04', 'open']])
    await save(id, (e) => ({ ...e, filing: { asked: '2026-09-01', due: '2026-11-30', filed: null }, acquirers: e.acquirers.map((a, n) => (n ? { ...a, knownOn: '2026-06-01' } : a)) }))
    expect(deadlines(id).map((d) => d.due)).toEqual(['2026-08-04', '2026-09-01', '2026-11-30'])
    await save(id, (e) => ({ ...e, acquirers: e.acquirers.map((a, n) => (n ? a : { ...a, noticeSent: '2026-07-01' })) }))
    // A notice has no extension, so somebody else looks at it before it is off the list.
    expect(deadlines(id)[0]!.status).toBe('check')
    await w.call('estate.removeCase', { clientId: client.id, id })
    expect(deadlines(id).every((d) => d.status !== 'open')).toBe(true)
  })
  test('a filed case is closed, its papers are kept, and it can be opened again', async () => {
    const id = await add()
    await save(id, (e) => ({ ...filled(e), filing: { asked: null, due: '2026-11-30', filed: '2026-01-01' } }))
    expect((await get(id)).filedOn).toBeNull()
    await w.call('estate.trackCase', { clientId: client.id, id, on: true })
    await expect(w.call('estate.fileCase', { clientId: client.id, id, date: '2026-05-01' })).rejects.toThrow('Todestag')
    const { documents } = await w.call<{ documents: number[] }>('estate.fileCase', { clientId: client.id, id, date: '2026-11-20' })
    expect(documents).toHaveLength(2)
    expect((await get(id)).input.filing.filed).toBe('2026-11-20')
    expect(deadlines(id).find((d) => d.due === '2026-11-30')!.status).toBe('done')
    await expect(save(id, (e) => e)).rejects.toThrow('abgegeben')
    await w.call('estate.reopenCase', { clientId: client.id, id })
    await save(id, (e) => e)
  })
})

test('papers', async () => {
  const id = await add()
  await save(id, filled)
  for (const paper of ['calculation.pdf', 'calculation.pdf?who=n', 'valuation.pdf', 'valuation.pdf?unit=p', 'forms.pdf', 'notice.pdf?who=n']) {
    const response = await w.fetch(`estate/${client.id}/${id}/${paper}`)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(Buffer.from((await response.arrayBuffer()).slice(0, 5)).toString()).toBe('%PDF-')
  }
  expect((await w.fetch(`estate/${client.id}/${id}/calculation.pdf?who=nobody`)).status).toBe(404)
  const csv = await (await w.fetch(`estate/${client.id}/${id}/forms.csv`)).text()
  expect(csv).toContain('"Erbschaftsteuererklärung, Mantelbogen";"Erna Muster";"Erblasser";"1";"Todestag";"04.05.2026"')
  expect(await (await w.fetch(`estate/${client.id}/${id}/assets.csv`)).text()).toContain('"Nils Neffe";"Vermächtnis";"50.000,00";"0,00"')
  const { documentId } = await w.call<{ documentId: number }>('estate.archiveCase', { clientId: client.id, id, paper: 'calculation' })
  expect(w.db.value<string>('SELECT title FROM documents WHERE id = ?', [documentId])).toBe('Berechnung Nachlass Muster')
})

describe('after the acquisition', () => {
  const gift = async () => {
    const id = await add('gift')
    await save(id, (e) => ({ ...e, giver: { ...e.giver, name: 'Hans Muster', taxOffice: 'Finanzamt Köln' }, assets: [{ ...emptyAsset('b', 'business'), name: 'Werkstatt', value: euro(4_000_000) }] }))
    return { id, who: (await get(id)).input.acquirers[0]!.id }
  }
  const sale = { kind: 'sale', asset: 'b', date: '2029-06-01', percent: 100, amount: 0, reinvested: false, notified: null }
  test('a sale can be added to a filed case, raises the tax and puts the notice into the deadline book', async () => {
    const { id, who } = await gift()
    await w.call('estate.fileCase', { clientId: client.id, id, date: '2026-06-01' })
    await w.call('estate.trackCase', { clientId: client.id, id, on: true })
    const { id: event } = await w.call<{ id: number }>('estate.addLater', { clientId: client.id, caseId: id, who, ...sale })
    expect(deadlines(id).find((d) => d.title.startsWith('Anzeige: Werkstatt'))).toMatchObject({ due: '2029-07-02', status: 'open' })
    // 4,000,000 less 85 % for three of five years = 1,960,000 less 400,000 at 19 %
    expect((await w.call<{ id: number; tax: number }[]>('estate.cases', { clientId: client.id })).find((c) => c.id === id)!.tax).toBe(euro(296_400))
    const letter = await w.fetch(`estate/${client.id}/${id}/later.pdf?who=${who}`)
    expect(letter.headers.get('content-type')).toBe('application/pdf')
    await w.call('estate.notifyLater', { clientId: client.id, id: event, date: '2029-06-15' })
    expect(deadlines(id).find((d) => d.title.startsWith('Anzeige: Werkstatt'))!.status).not.toBe('open')
    await w.call('estate.removeLater', { clientId: client.id, id: event })
    expect((await w.call<{ later: unknown[] }>('estate.case', { clientId: client.id, id })).later).toEqual([])
  })
  test('nonsense is refused and other clients stay out', async () => {
    const { id, who } = await gift()
    const add = (over: object, clientId = client.id) => w.call('estate.addLater', { clientId, caseId: id, who, ...sale, ...over })
    expect(add({ date: '2026-05-03' })).rejects.toThrow('vor dem Erwerb')
    expect(add({ asset: 'x' })).rejects.toThrow('welches Vermögen')
    expect(add({ kind: 'withdrawal' })).rejects.toThrow('Betrag')
    expect(add({}, other.id)).rejects.toThrow('gibt es nicht')
    const { id: event } = (await add({})) as { id: number }
    expect(w.call('estate.removeLater', { clientId: other.id, id: event })).rejects.toThrow('gibt es nicht')
  })
})
test('a family foundation has its own kind of case, notice and papers', async () => {
  const { id } = await w.call<{ id: number }>('estate.addCase', { clientId: client.id, kind: 'periodic', date: '2026-05-04', role: 'acquirer', title: 'Stiftung 2026' })
  await save(id, (e) => ({ ...e, assets: [{ ...emptyAsset('s', 'securities'), name: 'Depot', value: euro(2_000_000) }] }))
  const row = (await w.call<{ id: number; tax: number; next: { title: string } | null }[]>('estate.cases', { clientId: client.id })).find((c) => c.id === id)!
  expect(row.tax).toBe(euro(180_000))
  expect(row.next!.title).toContain('Anzeige')
  const csv = await (await w.fetch(`estate/${client.id}/${id}/forms.csv`)).text()
  expect(csv).toContain('Angaben zur Ersatzerbschaftsteuer')
  for (const paper of ['calculation.pdf', 'forms.pdf', `notice.pdf?who=${(await get(id)).input.acquirers[0]!.id}`]) expect((await w.fetch(`estate/${client.id}/${id}/${paper}`)).headers.get('content-type')).toBe('application/pdf')
})

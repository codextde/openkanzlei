import { beforeAll, describe, expect, test } from 'bun:test'
import { today, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { paper, send } from './paper.ts'
import { person } from './person.ts'

let w: World
let c: Client
let anna: ReturnType<typeof person>
let bernd: ReturnType<typeof person>
const bytes = (text: string) => new TextEncoder().encode(text)
const add = (name: string, extra: object = {}) => saveDocument(w.db, { clientId: c.id, name, title: name, mime: 'text/plain', bytes: bytes(name), kind: 'contract', status: 'filed', ...extra })
const on = (p: ReturnType<typeof person>, name: string, input: object = {}) => p.call(`documents.${name}`, { clientId: c.id, ...input })
const upload = async (p: { cookie: string }, id: number, text: string, fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append('file', new File([text], `${text}.txt`))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const r = await w.fetch(`documents/${c.id}/${id}/version`, { method: 'POST', body: form, headers: { cookie: p.cookie } })
  return (await r.json()) as { version?: number; error?: string }
}
beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  ;[anna, bernd] = [person(w, 'staff', [[c.id, { belege: 'commit', rewe: 'write' }]]), person(w, 'staff', [[c.id, { belege: 'write' }]])]
  for (const [p, name] of [[anna, 'Anna'], [bernd, 'Bernd']] as const) w.db.update('users', p.id, { name, perms: JSON.stringify({ kanzlei: 'write' }) })
})

describe('check-out', () => {
  test('one person works on it, the others read', async () => {
    const id = add('Satzung')
    await on(anna, 'checkOut', { id, note: 'Neue Fassung für die Versammlung' })
    expect((await on(bernd, 'get', { id })).lock).toMatchObject({ name: 'Anna', note: 'Neue Fassung für die Versammlung', mine: false })
    const refusals: [string, object][] = [['checkOut', { id }], ['save', { id, title: 'Anders' }], ['remove', { ids: [id], reason: 'x' }], ['sort', { ids: [id], folder: 'X' }], ['finalise', { ids: [id] }], ['indexDocument', { id, typeId: null, values: {} }]]
    for (const [name, input] of refusals.filter(([n]) => n !== 'finalise')) await expect(on(bernd, name, input), name).rejects.toThrow('Anna hat das Dokument ausgecheckt')
    expect((await upload(bernd, id, 'Fremd')).error).toContain('Anna hat das Dokument ausgecheckt')
    // The new version brings it back.
    expect((await upload(anna, id, 'Satzung neu')).version).toBe(2)
    expect((await on(bernd, 'get', { id })).lock).toBeNull()
  })
  test('stays checked out when wanted, comes back unchanged, and can be freed by the head of the firm', async () => {
    const id = add('Protokoll')
    await on(anna, 'checkOut', { id })
    await upload(anna, id, 'Protokoll Entwurf', { keep: '1' })
    expect((await on(bernd, 'get', { id })).lock.name).toBe('Anna')
    await expect(on(bernd, 'checkIn', { id })).rejects.toThrow('Anna hat das Dokument ausgecheckt')
    await w.call('documents.checkIn', { clientId: c.id, id })
    expect(w.db.value<string>('SELECT title FROM notices WHERE userId = ? ORDER BY id DESC', [anna.id])).toContain('zurückgegeben')
    expect((await on(bernd, 'get', { id })).lock).toBeNull()
  })
})

describe('versions fixed for good', () => {
  test('neither file nor data change, not even in the database; a new version is a new one', async () => {
    const id = add('Vertrag', { date: today() })
    await expect(on(bernd, 'finalise', { ids: [id] })).rejects.toThrow('fehlt das Recht')
    await on(anna, 'finalise', { ids: [id] })
    expect((await on(bernd, 'get', { id })).final).toMatchObject({ name: 'Anna' })
    await expect(on(anna, 'finalise', { ids: [id] })).rejects.toThrow('schon festgeschrieben')
    await expect(on(anna, 'save', { id, date: '2020-01-01' })).rejects.toThrow('festgeschrieben')
    await expect(on(anna, 'remove', { ids: [id], reason: 'falsch' })).rejects.toThrow('festgeschrieben')
    // Sorting does not change the paper.
    await on(anna, 'save', { id, folder: 'Verträge' })
    expect(() => w.db.update('documents', id, { sha: 'x' })).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM documents WHERE id = ?', [id])).toThrow('festgeschrieben')
    await upload(bernd, id, 'Nachtrag')
    const doc = await on(bernd, 'get', { id })
    expect(doc.final).toBeNull()
    expect(doc.versions[0]).toMatchObject({ version: 1, name: 'Vertrag', finalBy: 'Anna' })
    expect(() => w.db.run('DELETE FROM documentVersions WHERE documentId = ?', [id])).toThrow('festgeschrieben')
    // The way back to the older version must not be a way around it.
    await on(anna, 'save', { id, date: '2026-02-02' })
  })
  test('a fixed invoice can still be booked, its printed number and date stay', async () => {
    const invoice = await paper({ from: 'Papierhaus Winter GmbH', number: 'W-1', date: '03.12.2026', items: [['Kopierpapier A4', '100,00 €']], sums: [['Nettobetrag', '100,00 €'], ['zzgl. 19 % USt', '19,00 €'], ['Gesamtbetrag', '119,00 €']] })
    const { body } = await send(w, c.id, [{ name: 'w.pdf', bytes: invoice }])
    await readWaiting(w.db)
    const id = body.taken[0]!.id
    await on(anna, 'finalise', { ids: [id] })
    const { proposal: p } = await on(anna, 'propose', { id })
    await on(anna, 'book', { id, booking: { date: '2026-12-04', number: 'W-1', settle: p.settle, lines: p.lines.map(({ account, taxKey, amount, text }: any) => ({ account, taxKey, amount, text })) } })
    expect(await on(anna, 'get', { id })).toMatchObject({ status: 'booked', date: '2026-12-03' })
  })
})

describe('own types with own fields', () => {
  const fields = [
    { key: 'ende', label: 'Laufzeit bis', type: 'date', required: true, options: [] }, { key: 'miete', label: 'Miete im Monat', type: 'money', required: false, options: [] },
    { key: 'stand', label: 'Stand', type: 'choice', required: false, options: ['läuft', 'gekündigt'] }, { key: 'objekt', label: 'Objekt', type: 'text', required: false, options: [] },
  ]
  let typeId = 0
  test('a type may keep papers longer than the law, never shorter', async () => {
    await expect(w.call('documents.saveDocumentType', { name: 'Mietvertrag', kind: 'contract', folder: 'Mieten', keepYears: 3, fields })).rejects.toThrow('mindestens 6 Jahre')
    typeId = await w.call('documents.saveDocumentType', { name: 'Mietvertrag', kind: 'contract', folder: 'Mieten', keepYears: 12, fields })
    await expect(w.call('documents.saveDocumentType', { name: 'mietvertrag', kind: 'contract', folder: null, keepYears: null, fields: [] })).rejects.toThrow('gibt es schon')
    await expect(w.call('documents.saveDocumentType', { name: 'Leer', kind: 'contract', folder: null, keepYears: null, fields: [{ ...fields[2], options: ['eins'] }] })).rejects.toThrow('mindestens zwei')
  })
  test('uploading as a type sorts it in; values are checked and put in order', async () => {
    const { body } = await send(w, c.id, [{ name: 'halle.csv', bytes: bytes('Halle 3') }], { target: 'archive', typeId: String(typeId) })
    const id = body.taken[0]!.id
    const doc = () => on(bernd, 'get', { id })
    expect(await doc()).toMatchObject({ kind: 'contract', folder: 'Mieten', type: { name: 'Mietvertrag' }, keepUntil: `${year(today()) + 12}-12-31`, values: {} })
    await expect(on(bernd, 'indexDocument', { id, typeId, values: { ende: '' } })).rejects.toThrow('„Laufzeit bis“ fehlt')
    await expect(on(bernd, 'indexDocument', { id, typeId, values: { ende: '31.02.2027' } })).rejects.toThrow('kein Datum')
    await expect(on(bernd, 'indexDocument', { id, typeId, values: { ende: '31.12.2030', miete: 'viel' } })).rejects.toThrow('kein Betrag')
    await expect(on(bernd, 'indexDocument', { id, typeId, values: { ende: '31.12.2030', stand: 'egal' } })).rejects.toThrow('steht nicht zur Auswahl')
    await on(bernd, 'indexDocument', { id, typeId, values: { ende: '31.12.2030', miete: '1.850,00', stand: 'läuft', objekt: 'Halle 3, Stuttgarter Straße', fremd: 'x' } })
    expect((await doc()).values).toEqual({ ende: '2030-12-31', miete: '1850.00', stand: 'läuft', objekt: 'Halle 3, Stuttgarter Straße' })
  })
  test('the archive filters and searches by them', async () => {
    const other = add('Mietvertrag Büro')
    await on(bernd, 'indexDocument', { id: other, typeId, values: { ende: '2027-06-30', objekt: 'Büro Marktplatz' } })
    const list = async (q: object) => (await on(bernd, 'list', q)).rows.map((r: any) => r.title ?? r.name).sort()
    expect(await list({ typeId })).toEqual(['Mietvertrag Büro', 'halle.csv'])
    expect(await list({ search: 'stuttgarter straße' })).toEqual(['halle.csv'])
    expect(await list({ typeId, field: 'ende', from: '2030-01-01', to: '2030-12-31' })).toEqual(['halle.csv'])
    expect(await list({ typeId, field: 'miete', from: '1000', to: '2000' })).toEqual(['halle.csv'])
    expect((await on(bernd, 'shelf')).types).toEqual([{ id: typeId, name: 'Mietvertrag', count: 2 }])
    expect((await w.call('documents.searchAll', { search: 'Marktplatz' })).rows).toHaveLength(1)
  })
  test('a type in use is put away, not lost; other kinds need another type', async () => {
    await w.call('documents.removeDocumentType', { id: typeId })
    expect(await w.call('documents.documentTypes', {})).toEqual([])
    const { rows } = await on(bernd, 'list', { typeId })
    expect((await on(bernd, 'get', { id: rows[0].id })).type.name).toBe('Mietvertrag')
    await expect(on(bernd, 'indexDocument', { id: add('Neu'), typeId, values: {} })).rejects.toThrow('gibt es nicht mehr')
  })
})

test('a document belongs to an order of the firm, of the same client only', async () => {
  const at = new Date().toISOString()
  const engagementId = w.db.insert('engagements', { clientId: c.id, year: 2026, kind: 'accounts', title: 'Jahresabschluss 2026', createdAt: at })
  const foreign = w.db.insert('engagements', { clientId: testClient(w.db).id, year: 2026, kind: 'accounts', title: 'Jahresabschluss 2026', createdAt: at })
  const id = add('Inventurliste')
  expect((await on(bernd, 'engagementsFor')).map((e: any) => e.title)).toEqual(['Jahresabschluss 2026'])
  await expect(on(bernd, 'linkEngagement', { ids: [id], engagementId: foreign })).rejects.toThrow('gibt es nicht')
  await on(bernd, 'linkEngagement', { ids: [id], engagementId })
  expect((await on(bernd, 'get', { id })).engagement).toMatchObject({ title: 'Jahresabschluss 2026' })
  expect((await on(bernd, 'list', { engagementId })).rows).toHaveLength(1)
  await on(bernd, 'linkEngagement', { ids: [id], engagementId: null })
  expect((await on(bernd, 'get', { id })).engagement).toBeNull()
})

test('a document without a date of its own stands in the year it came in, by the clock in Germany', async () => {
  const other = testClient(w.db)
  const late = saveDocument(w.db, { clientId: other.id, name: 'spät.txt', title: 'Spät', mime: 'text/plain', bytes: bytes('spät'), kind: 'contract', status: 'filed' })
  w.db.run('UPDATE documents SET date = NULL, createdAt = ? WHERE id = ?', ['2026-12-31T23:10:00.000Z', late])
  expect((await w.call('documents.shelf', { clientId: other.id })).years).toEqual([{ year: '2027', count: 1 }])
  const found = async (y: number) => (await w.call('documents.list', { clientId: other.id, year: y })).rows.length
  expect([await found(2026), await found(2027)]).toEqual([0, 1])
})

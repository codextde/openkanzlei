import { expect, test } from 'bun:test'
import { post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import type { Client } from '../../src/server/module.ts'
import { testClient, type World, world } from '../helpers.ts'

const yearId = (w: World, c: Client) => w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
/** Twelve sales with one missing number, two identical purchases, a cost without a document. */
function books(w: World, c: Client) {
  const sales = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13].map((n) => ({ date: `2026-0${(n % 6) + 1}-10`, amount: 11_900_00, side: 'S' as const, account: '10000', contra: '8400', doc1: `R-${String(n).padStart(3, '0')}`, text: 'Auftrag' }))
  const bill = { date: '2026-03-04', amount: 1_190_00, side: 'S' as const, account: '4930', contra: '70000', taxKey: '9', doc1: 'L-77', text: 'Papier' }
  post(w.db, c.id, sales)
  return post(w.db, c.id, [bill, { ...bill, date: '2026-04-09' }, { date: '2026-05-05', amount: 6_000_00, side: 'S', account: '4600', contra: '1200', text: 'Anzeige' }])
}

test('analysis: findings, status and note survive the next run, corrected ones are kept as proof', async () => {
  const w = await world()
  const c = testClient(w.db)
  const fiscalYearId = yearId(w, c)
  await expect(w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId })).rejects.toThrow('noch nichts gebucht')
  const [, twice] = books(w, c)
  const view = () => w.call('audit.analysis', { clientId: c.id, fiscalYearId })
  await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId })
  const first = await view()
  const kind = (v: any, k: string) => v.findings.find((f: any) => f.kind === k)
  expect(kind(first, 'duplicate')).toMatchObject({ severity: 'high', status: 'open', entries: 2, amount: 1_190_00 })
  expect(kind(first, 'gap').reason).toContain('R-007')
  expect(first.run.stale).toBe(false)
  expect(await w.call('audit.findingLines', { clientId: c.id, id: kind(first, 'duplicate').id })).toMatchObject([{ doc1: 'L-77', debitName: 'Bürobedarf', credit: '70000' }, { date: '2026-04-09' }])

  await expect(w.call('audit.decide', { clientId: c.id, ids: [kind(first, 'gap').id], status: 'clear' })).rejects.toThrow('festhalten')
  await w.call('audit.decide', { clientId: c.id, ids: [kind(first, 'gap').id], status: 'clear', note: 'Entwurf verworfen, Vermerk liegt vor' })
  await w.call('audit.decide', { clientId: c.id, ids: [kind(first, 'duplicate').id], status: 'error', note: 'Doppelt erfasst' })
  reverseEntry(w.db, c.id, twice!)
  expect((await view()).run.stale).toBe(true)
  await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId })
  const second = await view()
  expect(kind(second, 'gap')).toMatchObject({ status: 'clear', note: 'Entwurf verworfen, Vermerk liegt vor', gone: false })
  expect(kind(second, 'duplicate')).toMatchObject({ status: 'error', gone: true })

  // More bookings under a cleared question open it again and keep the note.
  const advert = kind(second, 'noDocument')
  await w.call('audit.decide', { clientId: c.id, ids: [advert.id], status: 'clear', note: 'Rechnung liegt in Papier vor' })
  post(w.db, c.id, [{ date: '2026-06-05', amount: 7_000_00, side: 'S', account: '4600', contra: '1200', text: 'Anzeige' }])
  await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId })
  expect(kind(await view(), 'noDocument')).toMatchObject({ status: 'open', note: 'Rechnung liegt in Papier vor', entries: 2 })
  const pdf = await w.fetch(`audit/${c.id}/analysis/${fiscalYearId}`)
  expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
})

test('audit file: programme, sample, corrections and the end of the work', async () => {
  const w = await world()
  const c = testClient(w.db)
  const fiscalYearId = yearId(w, c)
  books(w, c)
  const call = (name: string, input: object) => w.call(`audit.${name}`, { clientId: c.id, ...input })
  const file = () => call('file', { fiscalYearId })
  expect(await file()).toBeNull()
  const id = await call('startFile', { fiscalYearId, purpose: 'voluntary' })
  const start = await file()
  // 12 × 10,000 net sales less two times 1,000 paper and 6,000 for the advert.
  expect(start.figures).toMatchObject({ revenue: 120_000_00, profit: 112_000_00 })
  expect(start.measure).toMatchObject({ total: 5_600_00, performance: 3_900_00, trivial: 280_00 })
  expect(start.positions.map((p: any) => p.key)).toEqual(expect.arrayContaining(['sales', 'receivables', 'payables', 'vat', 'concern']))
  expect(start.positions.some((p: any) => p.key === 'stock')).toBe(false)
  await expect(call('startFile', { fiscalYearId, purpose: 'voluntary' })).rejects.toThrow('schon eine Prüfung')
  await expect(call('finishFile', { id })).rejects.toThrow('Ergebnis der Prüfung fehlt')

  // Sample over all sales: 29,000 / 3.00 is a step below 10,000, so every invoice is drawn for certain.
  const sampleId = await call('drawSample', { fileId: id, name: 'Rechnungen', source: 'sales', method: 'units', confidence: 0.95, tolerable: 29_000_00 })
  let sample = await call('sample', { fiscalYearId, id: sampleId })
  expect(sample).toMatchObject({ population: 12, total: 120_000_00, count: 12, checked: 0, accept: null, moved: false })
  await call('checkItems', { id: sampleId, items: sample.items.map((i: any, n: number) => ({ id: i.id, audited: n === 0 ? 9_500_00 : i.amount, note: n === 0 ? 'Nachlass nicht gebucht' : null })) })
  sample = await call('sample', { fiscalYearId, id: sampleId })
  expect(sample).toMatchObject({ checked: 12, errors: 1, known: 500_00 })

  // § 249 HGB: a provision for closing costs lowers the profit by its amount, without tax.
  const provision = await call('saveCorrection', { fileId: id, text: 'Rückstellung Abschluss', debit: '4957', credit: '0977', amount: 2_500_00 })
  const sale = await call('saveCorrection', { fileId: id, text: 'Rechnung fehlt', debit: '10000', credit: '8400', amount: 1_190_00 })
  const passed = await call('saveCorrection', { fileId: id, text: 'Abgrenzung Versicherung', debit: '0980', credit: '4360', amount: 90_00 })
  expect((await file()).corrections.map((x: any) => x.effect)).toEqual([-2_500_00, 1_190_00, 90_00])
  await call('settleCorrection', { id: provision, action: 'book' })
  await expect(call('settleCorrection', { id: passed, action: 'waive' })).rejects.toThrow('begründen')
  await call('settleCorrection', { id: passed, action: 'waive', reason: 'Unter der Grenze' })
  await call('removeCorrection', { id: sale })
  let view = await file()
  expect(view.corrections[0]).toMatchObject({ state: 'booked', effect: -2_500_00 })
  expect(w.db.one('SELECT phase, date, origin FROM entries WHERE id = ?', [view.corrections[0].entryId])).toEqual({ phase: 'close', date: '2026-12-31', origin: `audit:${provision}` })
  expect(view.passed).toEqual({ sum: 90_00, gross: 90_00 })
  expect(view.figures.profit).toBe(112_000_00 - 2_500_00)
  // Reversed in the journal: the proposal is open again.
  reverseEntry(w.db, c.id, view.corrections[0].entryId)
  view = await file()
  expect(view.corrections[0]).toMatchObject({ state: 'proposed', entryId: null })
  await call('settleCorrection', { id: provision, action: 'book' })

  const steps = view.positions.flatMap((p: any) => p.steps)
  await expect(call('saveStep', { id: steps[0].id, state: 'skipped' })).rejects.toThrow('begründen')
  for (const s of steps) await call('saveStep', { id: s.id, state: 'done' })
  for (const x of view.checklist) await call('tick', { id, key: x.key, done: true })
  expect((await file()).open.join(' ')).toContain('nicht abgezeichnet')
  await call('signAll', { fileId: id, role: 'preparer' })
  await call('savePlan', { id, plan: { conclusion: 'Der Abschluss gibt ein zutreffendes Bild.' } })
  expect((await file()).open).toEqual([])
  await call('finishFile', { id })
  view = await file()
  expect(view.finishedAt).toBeString()
  expect(w.db.one('SELECT folder, title FROM documents WHERE id = ?', [view.documentId])).toEqual({ folder: 'Prüfung', title: 'Prüfungsbericht 2026' })
  await expect(call('saveStep', { id: steps[0].id, state: 'open' })).rejects.toThrow('abgeschlossen')
  await call('reopenFile', { id, reason: 'Nachtrag' })
  await call('unsign', { fileId: id, position: view.positions[0].key, role: 'preparer' })
  await call('saveStep', { id: steps[0].id, state: 'open' })
})

test('another client is refused, and advice alone does not open the books', async () => {
  const w = await world()
  const [a, b] = [testClient(w.db), testClient(w.db)]
  books(w, a)
  books(w, b)
  const [ya, yb] = [yearId(w, a), yearId(w, b)]
  await w.call('audit.runAnalysis', { clientId: a.id, fiscalYearId: ya })
  const id = await w.call('audit.startFile', { clientId: a.id, fiscalYearId: ya, purpose: 'voluntary' })
  const { positions, risks } = await w.call('audit.file', { clientId: a.id, fiscalYearId: ya })
  const { findings } = await w.call('audit.analysis', { clientId: a.id, fiscalYearId: ya })
  const sample = await w.call('audit.drawSample', { clientId: a.id, fileId: id, name: '', source: 'sales', method: 'random', size: 3, confidence: 0.95, tolerable: 1_000_00 })
  const correction = await w.call('audit.saveCorrection', { clientId: a.id, fileId: id, text: 'x', debit: '4930', credit: '1200', amount: 1 })
  const foreign: [string, object][] = [
    ['analysis', { fiscalYearId: ya }], ['runAnalysis', { fiscalYearId: ya }], ['findingLines', { id: findings[0].id }], ['decide', { ids: [findings[0].id], status: 'error' }], ['digits', { fiscalYearId: ya, set: 'all', position: 1 }], ['course', { fiscalYearId: ya }], ['structure', { fiscalYearId: ya }],
    ['file', { fiscalYearId: ya }], ['savePlan', { id, plan: { lead: 'x' } }], ['saveStep', { id: positions[0].steps[0].id, state: 'done' }], ['removeRisk', { id: risks[0].id }], ['tick', { id, key: 'agree', done: true }], ['finishFile', { id }], ['reopenFile', { id, reason: 'Test' }], ['removeFile', { id }],
    ['sample', { fiscalYearId: yb, id: sample }], ['checkItems', { id: sample, items: [{ id: 1, audited: 0 }] }], ['removeSample', { id: sample }], ['settleCorrection', { id: correction, action: 'book' }], ['removeCorrection', { id: correction }],
  ]
  for (const [name, input] of foreign) await expect(w.call(`audit.${name}`, { clientId: b.id, ...input }), name).rejects.toThrow(/gibt es nicht/)
  expect((await w.fetch(`audit/${b.id}/analysis/${ya}`)).status).toBeGreaterThanOrEqual(400)

  const { passwordHash } = w.db.one<{ passwordHash: string }>('SELECT passwordHash FROM users LIMIT 1')!
  const person = (email: string, kind: string, perms: object) => w.db.insert('users', { email, name: email, kind, role: kind, passwordHash, allClients: kind === 'staff' ? 1 : 0, perms: JSON.stringify(perms), createdAt: '2026-01-01' })
  person('rat@test.example', 'staff', { beratung: 'write' })
  person('buch@test.example', 'staff', { beratung: 'read', rewe: 'read' })
  w.db.insert('clientAccess', { clientId: a.id, userId: person('mandant@test.example', 'client', {}), perms: JSON.stringify({ beratung: 'write', rewe: 'read' }) })
  const as = async (email: string, name: string, input: object) => {
    const login = await w.fetch('system.login', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'sehr-geheim-1' }) })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    return (await w.fetch(`audit.${name}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: a.id, ...input }) })).status
  }
  expect(await as('rat@test.example', 'analysis', { fiscalYearId: ya })).toBe(403)
  expect(await as('buch@test.example', 'analysis', { fiscalYearId: ya })).toBe(200)
  expect(await as('buch@test.example', 'runAnalysis', { fiscalYearId: ya })).toBe(403)
  expect(await as('mandant@test.example', 'analysis', { fiscalYearId: ya })).toBe(403)
})

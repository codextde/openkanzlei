import { beforeEach, describe, expect, test } from 'bun:test'
import { entityOf } from '../../src/core/closing/entity.ts'
import { type AuditedAccounts, opinionText, type OpinionInput } from '../../src/core/audit/opinion.ts'
import { type Item, layersOf, layerSample, projectLayers } from '../../src/core/audit/sampling.ts'
import type { Client } from '../../src/server/module.ts'
import { getFile, openPoints, startFile, viewFile } from '../../src/server/modules/audit/file.ts'
import { opinionContent } from '../../src/server/modules/audit/opinion.ts'
import { fiscalYear } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const items: Item[] = [...Array.from({ length: 80 }, (_, i) => ({ id: i + 1, amount: 100_00 + i })), ...Array.from({ length: 15 }, (_, i) => ({ id: 101 + i, amount: 1_000_00 })), { id: 200, amount: 9_000_00 }, { id: 201, amount: 7_000_00 }]

describe('samples in layers by value', () => {
  test('everything above the tolerable error is looked at, the rest is shared out by the money in each layer', () => {
    const layers = layersOf(items, [0, 500_00, 5_000_00], 20)
    // 8,031.60 and 15,000 euros below the top: 20 items go 7 to 13.
    expect(layers).toEqual([{ from: 0, to: 500_00, count: 80, total: 8_031_60, size: 7, all: false }, { from: 500_00, to: 5_000_00, count: 15, total: 15_000_00, size: 13, all: false }, { from: 5_000_00, to: null, count: 2, total: 16_000_00, size: 2, all: true }])
    const drawn = layerSample(items, layers, 42)
    expect([0, 1, 2].map((n) => drawn.filter((d) => d.layer === n).length)).toEqual([7, 13, 2])
    expect(layerSample(items, layers, 42)).toEqual(drawn)
    expect(layerSample(items, layers, 43).map((d) => d.item.id)).not.toEqual(drawn.map((d) => d.item.id))
  })
  test('a layer smaller than its share is taken whole, and what is left goes to the others', () => {
    const few: Item[] = [{ id: 1, amount: 900_00 }, { id: 2, amount: 900_00 }, ...Array.from({ length: 30 }, (_, i) => ({ id: 10 + i, amount: 10_00 }))]
    expect(layersOf(few, [0, 500_00, 5_000_00], 10).map((l) => [l.count, l.size, l.all])).toEqual([[30, 8, false], [2, 2, true]])
  })
  test('errors are carried over layer by layer', () => {
    const layers = [{ total: 10_000_00 }, { total: 50_000_00 }]
    // 2 % wrong in the first layer, half a percent in the second.
    expect(projectLayers([{ book: 1_000_00, audited: 980_00, layer: 0 }, { book: 4_000_00, audited: 3_980_00, layer: 1 }], layers)).toEqual({ errors: 2, known: 40_00, likely: 450_00 })
  })
})

describe('opinion after § 322 HGB', () => {
  const accounts: AuditedAccounts = { entity: entityOf({ legalForm: 'gmbh' }), notes: 'full', management: true, managementDue: false, samples: true, goingConcern: true, optional: false }
  const input: OpinionInput = { kind: 'unqualified', accounts, exhausted: false, client: 'Muster GmbH', city: 'Ulm', start: '2026-01-01', end: '2026-12-31', report: true, reason: '', concern: '', emphasis: '' }
  const text = (more: Partial<OpinionInput> = {}) => opinionText({ ...input, ...more })
  const all = (more: Partial<OpinionInput> = {}) => text(more).sections.map((s) => s.text.join(' ')).join(' ')
  test('without objections: the declaration of paragraph 3 and the words on the management report of paragraph 6', () => {
    expect(text().title).toBe('Bestätigungsvermerk des unabhängigen Abschlussprüfers')
    expect(all()).toContain('zu keinen Einwendungen geführt')
    expect(all()).toContain('ein den tatsächlichen Verhältnissen entsprechendes Bild der Vermögens-, Finanz- und Ertragslage')
    expect(all()).toContain('Chancen und Risiken der zukünftigen Entwicklung')
    expect(all({ report: false })).not.toContain('Lagebericht')
    expect(text().missing).toEqual([])
  })
  test('a refusal is not called Bestätigungsvermerk and needs its reason (paragraph 4 and 5)', () => {
    for (const kind of ['adverse', 'disclaimer'] as const) expect(text({ kind, reason: 'x' }).title).toBe('Vermerk über die Versagung des Bestätigungsvermerks')
    expect(text({ kind: 'qualified' }).missing).toEqual(['Grund der Einschränkung'])
    expect(text({ kind: 'adverse' }).missing).toEqual(['Grund der Versagung'])
    expect(all({ kind: 'qualified', reason: 'Die Vorräte wurden nicht gezählt.' })).toContain('Die Vorräte wurden nicht gezählt.')
    expect(all({ kind: 'disclaimer', reason: 'x' })).toContain('nicht in der Lage sind, ein Prüfungsurteil abzugeben')
    expect(all({ kind: 'disclaimer', reason: 'x' })).not.toContain('zu keinen Einwendungen')
  })
  test('§ 264 Abs. 1 Satz 5: a smallest-size company without notes is not said to have any', () => {
    expect(all()).toContain('besteht aus der Bilanz zum 31.12.2026, der Gewinn- und Verlustrechnung und dem Anhang')
    const small = all({ accounts: { ...accounts, notes: 'below', management: false } })
    expect(small).toContain('besteht aus der Bilanz zum 31.12.2026 mit den Angaben unter der Bilanz und der Gewinn- und Verlustrechnung.')
    expect(small).not.toContain('dem Anhang')
    // The tick on the management report counts for nothing when there is none.
    expect(small).not.toContain('Lagebericht')
  })
  test('§ 264 Abs. 2: the true and fair view is only asked of corporations', () => {
    const sole = all({ accounts: { ...accounts, entity: entityOf({ legalForm: 'einzelunternehmen' }), notes: 'none', management: false } })
    expect(sole).toContain('den Grundsätzen ordnungsmäßiger Buchführung')
    expect(sole).toContain('für alle Kaufleute')
    for (const word of ['tatsächlichen Verhältnissen', 'Gesellschaft', 'Anhang']) expect(sole).not.toContain(word)
    expect(all({ accounts: { ...accounts, entity: entityOf({ legalForm: 'gmbh_co_kg' }) } })).toContain('§ 264a HGB')
  })
  test('the text names only work that is on file', () => {
    expect(all()).toContain('in Stichproben')
    expect(all()).toContain('fortgeführt wird')
    const less = all({ accounts: { ...accounts, samples: false, goingConcern: false } })
    expect(less).not.toContain('Stichproben')
    expect(less).not.toContain('fortgeführt wird')
  })
  test('§ 322 Abs. 5: every way to clear it up must have been tried; § 316 Abs. 1: a due management report is audited', () => {
    expect(text({ kind: 'disclaimer', reason: 'x' }).missing.join()).toContain('ausgeschöpft')
    expect(all({ kind: 'disclaimer', reason: 'x' })).not.toContain('ausgeschöpft')
    expect(text({ kind: 'disclaimer', reason: 'x', exhausted: true }).missing).toEqual([])
    expect(text({ report: false, accounts: { ...accounts, managementDue: true } }).missing).toEqual(['Prüfung des Lageberichts (§ 316 Abs. 1 HGB)'])
  })
  test('risks to the going concern have a part of their own (paragraph 2 sentence 3)', () => {
    expect(text({ concern: 'Die Kreditlinie endet im Juni.' }).sections.map((s) => s.title)).toContain('Risiken für den Fortbestand')
    expect(text().sections.map((s) => s.title)).not.toContain('Risiken für den Fortbestand')
  })
})

describe('draft of the opinion', () => {
  test('open work makes a draft with the open points, a finished file does not', async () => {
    const w = await world()
    const c = testClient(w.db)
    const fiscalYearId = w.db.value<number>("SELECT id FROM fiscalYears WHERE clientId = ? AND name = '2026'", [c.id])!
    const fy = fiscalYear(w.db, c.id, fiscalYearId)
    const id = startFile(w.db, c, fy, 'voluntary', { id: 1, name: 'Prüferin' })
    await w.call('audit.saveOpinion', { clientId: c.id, id, opinion: { kind: 'unqualified', report: false, reason: '', concern: '', emphasis: '', place: 'Ulm' } })
    const view = () => viewFile(w.db, c, fy, getFile(w.db, c.id, id, false))
    expect(openPoints(view()).join(' ')).toContain('Unabhängigkeit')
    expect(opinionContent(view())).toMatchObject({ draft: true })
    expect(JSON.stringify(opinionContent(view()).content)).toContain('noch offen')
    w.db.update('auditFiles', id, { finishedAt: '2027-04-01T10:00:00.000Z' })
    expect(opinionContent(view())).toMatchObject({ draft: false })
    expect(JSON.stringify(opinionContent(view()).content)).not.toContain('noch offen')
  })
})

describe('work papers', () => {
  let w: World
  let c: Client
  let fiscalYearId: number
  let id: number
  const call = (name: string, input: object = {}) => w.call(`audit.${name}`, { clientId: c.id, ...input })
  const as = async (cookie: string, name: string, input: object = {}): Promise<any> => {
    const response = await w.fetch(`audit.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ clientId: c.id, ...input }) })
    const body = await response.json() as any
    if (!response.ok) throw new Error(body.error)
    return body
  }
  const file = () => call('file', { fiscalYearId })
  const area = async (key: string) => (await file()).positions.find((p: any) => p.key === key)
  beforeEach(async () => {
    w = await world()
    c = testClient(w.db)
    fiscalYearId = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
    post(w.db, c.id, [{ date: '2026-03-10', amount: 11_900_00, side: 'S', account: '1200', contra: '8400', text: 'Auftrag' }, ...Array.from({ length: 40 }, (_, i) => ({ date: '2026-04-10', amount: 100_00 + i, side: 'S' as const, account: '1200', contra: '8400', taxKey: null, text: `Verkauf ${i}` }))])
    id = await call('startFile', { fiscalYearId, purpose: 'statutory' })
    const passwordHash = w.db.value<string>('SELECT passwordHash FROM users LIMIT 1')
    w.db.insert('users', { email: 'zwei@test.example', name: 'Zweite Person', kind: 'staff', role: 'admin', perms: '{}', passwordHash, createdAt: new Date().toISOString() })
  })

  test('an area is signed by who did the work and then by somebody else; signed work is closed', async () => {
    const login = await w.fetch('system.login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'zwei@test.example', password: 'sehr-geheim-1' }) })
    const other = login.headers.get('set-cookie')!.split(';')[0]!
    await expect(call('sign', { fileId: id, position: 'later', role: 'preparer' })).rejects.toThrow('noch offen')
    for (const s of (await area('later')).steps) await call('saveStep', { id: s.id, state: 'done' })
    await expect(call('sign', { fileId: id, position: 'later', role: 'reviewer' })).rejects.toThrow('zuerst')
    await call('sign', { fileId: id, position: 'later', role: 'preparer' })
    await expect(call('sign', { fileId: id, position: 'later', role: 'reviewer' })).rejects.toThrow('andere Person')
    await as(other, 'sign', { fileId: id, position: 'later', role: 'reviewer' })
    expect((await area('later')).signs).toMatchObject({ preparer: { name: 'Test Admin' }, reviewer: { name: 'Zweite Person' } })
    const step = (await area('later')).steps[0].id
    await expect(call('saveStep', { id: step, state: 'open' })).rejects.toThrow('abgezeichnet')
    await expect(call('addStep', { fileId: id, position: 'later', text: 'Neu' })).rejects.toThrow('abgezeichnet')
    // Taking back the first signature takes the second one along.
    await call('unsign', { fileId: id, position: 'later', role: 'preparer' })
    expect((await area('later')).signs).toEqual({ preparer: null, reviewer: null })
    await call('saveStep', { id: step, state: 'open' })
    const open = (await file()).open.join(' ')
    expect(open).toContain('nicht abgezeichnet')
    expect(open).not.toContain('Durchsicht')
    await call('savePlan', { id, plan: { reviewer: 'Zweite Person' } })
    expect((await file()).open.join(' ')).toContain('ohne Durchsicht')
  })

  test('files hang on an area or a step, stay inside the firm and are listed in the report', async () => {
    const step = (await area('later')).steps[0].id
    const body = new FormData()
    body.append('file', new File([new TextEncoder().encode('%PDF-1')], 'Protokoll.pdf', { type: 'application/pdf' }))
    body.append('position', 'later')
    body.append('stepId', String(step))
    expect((await w.fetch(`audit/${c.id}/papers/${id}`, { method: 'POST', body })).status).toBe(200)
    const [paper] = (await area('later')).papers
    expect(paper).toMatchObject({ name: 'Protokoll.pdf', stepId: step })
    expect(w.db.one('SELECT internal, folder FROM documents WHERE id = ?', [paper.documentId])).toEqual({ internal: 1, folder: 'Prüfung 2026' })
    const stranger = testClient(w.db)
    await expect(w.call('audit.removePaper', { clientId: stranger.id, id: paper.id })).rejects.toThrow('gibt es nicht')
    await call('removePaper', { id: paper.id })
    expect((await area('later')).papers).toEqual([])
  })

  test('letters to bank and lawyer, reminder, answers and list', async () => {
    const bank = await call('addRequest', { fileId: id, kind: 'bank', name: 'Musterbank Ulm', street: 'Markt 1', zip: '89073', city: 'Ulm', replyBy: '2027-02-15', accounts: ['1200'] })
    const lawyer = await call('addRequest', { fileId: id, kind: 'lawyer', name: 'Kanzlei Recht', street: '', zip: '', city: '', replyBy: '2026-02-15', accounts: [] })
    const letter = await w.fetch(`audit/${c.id}/request/${bank}/letter.pdf`)
    expect(new TextDecoder().decode((await letter.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    await call('sendRequest', { ids: [bank, lawyer], date: '2027-01-20' })
    const balance = 11_900_00 + 40 * 100_00 + 780
    await call('answerRequest', { id: bank, answeredAt: '2027-02-01', result: 'differs', note: '', accounts: [{ account: '1200', theirs: balance - 500 }] }).then(() => expect.unreachable(), (e) => expect(e.message).toContain('Differenz'))
    await call('answerRequest', { id: bank, answeredAt: '2027-02-01', result: 'differs', note: 'Scheck erst im Januar belastet', accounts: [{ account: '1200', theirs: balance - 500 }] })
    const list = (await file()).requests
    expect(list.map((r: any) => [r.kind, r.state, r.accounts.map((a: any) => a.ours - a.theirs)])).toEqual([['bank', 'differs', [500]], ['lawyer', 'late', []]])
    expect((await file()).open.join(' ')).toContain('Kanzlei Recht')
    await call('answerRequest', { id: lawyer, answeredAt: null, result: 'none', note: 'Keine Antwort; Rechtsstreite aus Rechnungen des Anwalts ermittelt.', accounts: [] })
    expect((await file()).open.join(' ')).not.toContain('Kanzlei Recht')
    expect((await w.fetch(`audit/${c.id}/requests/${id}/list.pdf`)).status).toBe(200)
  })

  test('layers: drawn, checked and carried over', async () => {
    const plan = await call('samplePlan', { fiscalYearId, source: 'sales', method: 'layers', size: 12, confidence: 0.95, tolerable: 3_000_00 })
    expect(plan.layers.map((l: any) => [l.count, l.all])).toEqual([[40, false], [1, true]])
    const sampleId = await call('drawSample', { fileId: id, name: '', source: 'sales', method: 'layers', size: 12, confidence: 0.95, tolerable: 3_000_00, seed: 7 })
    const sample = await call('sample', { fiscalYearId, id: sampleId })
    expect(sample).toMatchObject({ method: 'layers', count: 13, layers: [{ count: 40, size: 12 }, { count: 1, size: 1 }] })
    await call('checkItems', { id: sampleId, items: sample.items.map((i: any) => ({ id: i.id, audited: i.layer === 0 ? Math.round(i.amount * 0.9) : i.amount })) })
    const done = await call('sample', { fiscalYearId, id: sampleId })
    // A tenth is wrong in the small layer only.
    expect(Math.abs(done.likely - done.layers[0].total * 0.1)).toBeLessThan(200)
    expect(done.accept).toBe(true)
  })

  test('the opinion is only for a real audit and stays without a signature', async () => {
    await call('saveOpinion', { id, opinion: { kind: 'qualified', report: false, reason: 'Die Vorräte wurden nicht gezählt.', concern: '', emphasis: '', place: 'Ulm' } })
    expect((await file()).opinion).toMatchObject({ kind: 'qualified', place: 'Ulm', text: { title: expect.stringContaining('Eingeschränkter') } })
    expect((await w.fetch(`audit/${c.id}/opinion/${id}`)).status).toBe(200)
    // The client is a smallest-size company: no notes, no management report.
    expect((await file()).accounts).toMatchObject({ entity: { form: 'gmbh' }, notes: 'below', management: false, samples: false })
    expect(JSON.stringify((await file()).opinion.text)).not.toContain('Anhang mit')
    await expect(call('saveOpinion', { id, opinion: { kind: 'unqualified', report: true, reason: '', concern: '', emphasis: '', place: '' } })).rejects.toThrow('keinen Lagebericht')
    await call('savePlan', { id, plan: { purpose: 'plausibility' } })
    expect((await file()).opinion).toBeNull()
    expect((await w.fetch(`audit/${c.id}/opinion/${id}`)).status).toBe(404)
    await expect(call('saveOpinion', { id, opinion: { kind: 'unqualified', report: false, reason: '', concern: '', emphasis: '', place: '' } })).rejects.toThrow('Plausibilit')
  })
})

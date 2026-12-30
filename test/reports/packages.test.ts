import { expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
const booked = (extra: Parameters<typeof testClient>[1] = {}) => {
  const c = testClient(db, extra)
  post(db, c.id, [at('2026-01-10', '1200', '8400', 11_900), at('2026-01-11', '3400', '1200', 4_760), at('2026-01-12', '4210', '1200', 1_000), at('2026-02-10', '1200', '8400', 5_950)])
  return { ...c, yearId: fiscalYearAt(db, c.id, '2026-01-01')!.id }
}
const [mine, other] = [booked(), booked()]
const templateOf = (rows: unknown[], columns: unknown[] = [{ id: '1', kind: 'month' }]) => ({ rows, columns })
const turnover = { id: 'a', kind: 'accounts', label: 'Umsatz', ranges: '8000-8999', side: 'H' }

/** Signs in a second person with the given rights. */
async function person(email: string, clients: { clientId: number; perms: Record<string, string> }[], staff = false) {
  const { invite } = await call('system.saveUser', { email, name: 'Person', kind: staff ? 'staff' : 'client', role: staff ? 'staff' : 'client', ...(staff ? { perms: { rewe: 'write' } } : {}), clients })
  const accepted = await fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  return {
    get: (path: string) => fetch(path, { headers: { cookie } }),
    async call(name: string, input: unknown) {
      const response = await fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
      return { status: response.status, body: await response.json() as any }
    },
  }
}

test('monthly package: settings, one PDF, filed as document, into the portal, then it stays', async () => {
  const settings = await call('reports.packageSettings', { clientId: mine.id })
  expect(settings.items.map((i: { kind: string }) => i.kind)).toEqual(['bwa', 'bwaCompare', 'bwaMonths', 'trial', 'ratios'])
  await call('reports.savePackageSettings', { clientId: mine.id, items: [{ kind: 'bwa' }, { kind: 'cashflow' }], explain: true, mailTo: 'chef@test.example' })
  expect(await call('reports.packageSettings', { clientId: mine.id })).toMatchObject({ items: [{ kind: 'bwa' }, { kind: 'cashflow' }], mailTo: 'chef@test.example', mailReady: false })

  const request = { clientId: mine.id, month: '2026-01', items: [{ kind: 'bwa' }, { kind: 'cashflow' }], explain: true, comment: 'Guter Start.' }
  const run = await call('reports.createPackage', request)
  expect(run).toMatchObject({ month: '2026-01', title: 'Auswertungen Januar 2026', comment: 'Guter Start.', sentAt: null, publishedAt: null })
  expect(db.one('SELECT kind, status, folder, mime, clientId FROM documents WHERE id = ?', [run.documentId])).toEqual({ kind: 'report', status: 'filed', folder: 'Auswertungen', mime: 'application/pdf', clientId: mine.id })

  await expect(call('reports.mailRun', { clientId: mine.id, id: run.id, to: 'chef@test.example' })).rejects.toThrow('Postausgang')
  expect((await call('reports.runs', { clientId: mine.id }))[0].sentAt).toBeNull()

  const reader = await person('leser@test.example', [{ clientId: mine.id, perms: { rewe: 'read' } }])
  expect((await reader.call('reports.runs', { clientId: mine.id })).body).toEqual([])
  await call('reports.publishRun', { clientId: mine.id, id: run.id })
  expect((await reader.call('reports.runs', { clientId: mine.id })).body).toHaveLength(1)
  expect(db.value('SELECT COUNT(*) FROM portalShares WHERE documentId = ?', [run.documentId])).toBe(1)
  await expect(call('reports.removeRun', { clientId: mine.id, id: run.id })).rejects.toThrow('Mandant hat diesen Bericht schon')

  const draft = await call('reports.createPackage', request)
  await call('reports.removeRun', { clientId: mine.id, id: draft.id })
  expect(db.value('SELECT deletedAt IS NOT NULL FROM documents WHERE id = ?', [draft.documentId])).toBe(1)
  await expect(call('reports.createPackage', { ...request, items: [] })).rejects.toThrow('mindestens einen')
  await expect(call('reports.createPackage', { ...request, month: '2030-01' })).rejects.toThrow('kein Wirtschaftsjahr')
})

test('the same month for many clients; what fails is named and stops nobody', async () => {
  const empty = testClient(db, { name: 'Ohne Jahr GmbH', fiscalYearStart: '2027-01-01' })
  const results = await call('reports.createMany', { clientIds: [mine.id, other.id, empty.id], month: '2026-02', deliver: 'portal' })
  expect(results.map((r: { error: string | null }) => r.error)).toEqual([null, null, expect.stringContaining('kein Wirtschaftsjahr')])
  const figures = await call('reports.firmFigures', { month: '2026-02' })
  expect(figures.find((f: { id: number }) => f.id === other.id)).toMatchObject({ turnover: 500_000, yearTurnover: 1_500_000, yearResult: 1_000_000, run: { publishedAt: expect.any(String) } })
  expect(db.value("SELECT COUNT(*) FROM auditLog WHERE entity = 'reportRun' AND action = 'publish' AND clientId = ?", [other.id])).toBe(1)
  expect((await call('reports.createMany', { clientIds: [other.id], month: '2026-02', deliver: 'mail' }))[0].error).toContain('E-Mail-Adresse')
})

test('every report comes as PDF and as Excel, several clients as one archive', async () => {
  for (const kind of ['bwa', 'bwaCompare', 'bwaMonths', 'explanation', 'trial', 'statement', 'eur', 'ratios', 'cashflow', 'openItems']) {
    const pdf = await fetch(`reports/${mine.id}/${mine.yearId}/${kind}?month=2026-01&proof=1`)
    expect([kind, pdf.status, new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))]).toEqual([kind, 200, '%PDF-'])
  }
  const xlsx = await fetch(`reports/${mine.id}/${mine.yearId}/bwa?month=2026-01&format=xlsx`)
  const sheet = new TextDecoder().decode(unzipSync(new Uint8Array(await xlsx.arrayBuffer()))['xl/worksheets/sheet1.xml'])
  expect(sheet).toContain('<v>10000</v>')
  const zip = unzipSync(new Uint8Array(await (await fetch(`reports/many?kind=bwa&month=2026-01&ids=${mine.id},${other.id}`)).arrayBuffer()))
  expect(Object.keys(zip)).toHaveLength(2)
  expect((await fetch(`reports/${mine.id}/${mine.yearId}/constructor`)).status).toBe(404)
  expect((await fetch(`reports/${mine.id}/package?month=2026-01&items=kaputt`)).status).toBe(400)
  await expect(call('reports.bwa', { clientId: mine.id, fiscalYearId: other.yearId })).rejects.toThrow()
})

test('own reports: columns compare the two amounts before them, rows only look upwards', async () => {
  const definition = templateOf(
    [turnover, { id: 'b', kind: 'accounts', label: 'Waren', ranges: '3000-3999', side: 'S' }, { id: 'c', kind: 'sum', label: 'Rohertrag', parts: [{ row: 'a', sign: 1 }, { row: 'b', sign: -1 }] }, { id: 'd', kind: 'percent', label: 'Quote', of: ['c', 'a'] }],
    [{ id: '1', kind: 'month' }, { id: '2', kind: 'previousMonth' }, { id: '3', kind: 'difference' }, { id: '4', kind: 'differencePercent' }, { id: '5', kind: 'year' }],
  )
  const table = await call('reports.preview', { clientId: mine.id, fiscalYearId: mine.yearId, month: '2026-02', definition })
  // February 5,000 against January 10,000: 5,000 less, that is half. Goods 4,000 in January only.
  expect(table.rows.map((r: { values: number[] }) => r.values)).toEqual([
    [500_000, 1_000_000, -500_000, -50, 1_500_000], [0, 400_000, -400_000, -100, 400_000], [500_000, 600_000, -100_000, -16.7, 1_100_000], [100, 60, null, null, 73.3],
  ])
  const preview = (rows: unknown[]) => call('reports.preview', { clientId: mine.id, fiscalYearId: mine.yearId, month: '2026-02', definition: templateOf(rows) })
  await expect(preview([{ ...turnover, ranges: 'alles' }])).rejects.toThrow('Zeile 1')
  await expect(preview([{ id: 'c', kind: 'sum', label: 'Summe', parts: [{ row: 'a', sign: 1 }] }, turnover])).rejects.toThrow('weiter oben')
})

test('another client stays out of reach: figures, files, reports, templates, payments', async () => {
  const { id: templateId } = await call('reports.saveTemplate', { clientId: other.id, name: 'Nur dort', forFirm: false, definition: templateOf([turnover]) })
  const { id: shared } = await call('reports.saveTemplate', { clientId: other.id, name: 'Für alle', forFirm: true, definition: templateOf([turnover]) })
  expect((await call('reports.templates', { clientId: mine.id })).map((t: { id: number }) => t.id)).toEqual([shared])
  await expect(call('reports.removeTemplate', { clientId: mine.id, id: templateId })).rejects.toThrow('gibt es nicht')
  await expect(call('reports.saveTemplate', { clientId: mine.id, id: templateId, name: 'Fremd', forFirm: false, definition: templateOf([turnover]) })).rejects.toThrow('gibt es nicht')
  expect((await fetch(`reports/${mine.id}/${mine.yearId}/custom?month=2026-01&templateId=${templateId}`)).status).toBe(400)

  const foreign = await call('reports.createPackage', { clientId: other.id, month: '2026-01', items: [{ kind: 'bwa' }], explain: false })
  for (const name of ['publishRun', 'removeRun']) await expect(call(`reports.${name}`, { clientId: mine.id, id: foreign.id })).rejects.toThrow('gibt es nicht')
  const entry = db.value<number>('SELECT id FROM entries WHERE clientId = ?', [other.id])
  await expect(call('reports.countEntry', { clientId: mine.id, entryId: entry, fiscalYearId: mine.yearId })).rejects.toThrow('gibt es nicht')

  const reader = await person('nur-lesen@test.example', [{ clientId: mine.id, perms: { rewe: 'read' } }])
  expect((await reader.call('reports.bwa', { clientId: mine.id, fiscalYearId: mine.yearId })).status).toBe(200)
  for (const name of ['bwa', 'trial', 'statement', 'eur', 'ratios', 'cashflow', 'overview']) expect([name, (await reader.call(`reports.${name}`, { clientId: other.id, fiscalYearId: other.yearId, month: null })).status]).toEqual([name, 403])
  expect((await reader.get(`reports/${other.id}/${other.yearId}/bwa`)).status).toBe(403)
  expect((await reader.get(`reports/many?kind=bwa&month=2026-01&ids=${mine.id},${other.id}`)).status).toBe(403)
  expect((await reader.call('reports.publishRun', { clientId: mine.id, id: foreign.id })).status).toBe(403)

  // Someone of the client with the right to write still does not send out reports of the firm.
  const writer = await person('schreiben@test.example', [{ clientId: mine.id, perms: { rewe: 'write' } }])
  expect((await writer.call('reports.createPackage', { clientId: mine.id, month: '2026-01', items: [{ kind: 'bwa' }], explain: false })).status).toBe(403)
  expect((await writer.call('reports.saveTemplate', { clientId: mine.id, name: 'Eigener', forFirm: true, definition: templateOf([turnover]) })).status).toBe(403)
})

test('the bulk run tells nothing about clients the person has no right to, not even that they exist', async () => {
  const secret = booked({ name: 'Geheim GmbH' })
  const colleague = await person('teilrecht@test.example', [{ clientId: mine.id, perms: { rewe: 'write' } }, { clientId: other.id, perms: { rewe: 'read' } }], true)
  const { body } = await colleague.call('reports.createMany', { clientIds: [mine.id, other.id, secret.id, 999_999], month: '2026-01', deliver: 'file' })
  expect(body.find((r: { clientId: number }) => r.clientId === mine.id)).toMatchObject({ name: 'Test GmbH', error: null })
  for (const clientId of [other.id, secret.id, 999_999]) expect(body.find((r: { clientId: number }) => r.clientId === clientId)).toEqual({ clientId, name: '', error: 'Dafür fehlt das Recht.' })
  expect(JSON.stringify(body)).not.toContain('Geheim')
  expect(db.value('SELECT COUNT(*) FROM reportRuns WHERE clientId = ?', [secret.id])).toBe(0)
})

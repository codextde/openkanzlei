import { beforeEach, expect, test } from 'bun:test'
import { testClient, type World, world } from '../helpers.ts'
import { send } from '../exchange/help.ts'

let w: World
beforeEach(async () => {
  w = await world()
})
const journal = ['Datum;Betrag;Konto;Gegenkonto;Beleg;Text', '10.01.2025;1.190,00;4930;70001;ER-1;Papier', '12.01.2025;1.190,00;4930;70001;ER-1;Papier', '05.02.2025;300,00;4930;1000;K-1;Barkauf', '06.02.2025;100,00;1000;8400;K-2;Bareinnahme', '07.02.2025;kaputt;1000;8400;K-3;Unlesbar'].join('\n')

test('books of another program are checked without booking them; notes stay with the source', async () => {
  const c = testClient(w.db)
  const { ids } = await send(w, c.id, [{ name: 'journal 2025.csv', bytes: journal }])
  const id = await w.call('exchange.analyseImport', { clientId: c.id, id: ids[0] })
  expect(w.db.value('SELECT COUNT(*) FROM entries WHERE clientId = ?', [c.id])).toBe(0)
  expect(await w.call('audit.sources', { clientId: c.id })).toMatchObject([{ id, name: 'journal 2025.csv', start: '2025-01-10', end: '2025-02-06', entries: 4, skipped: 1 }])
  const { findings, run } = await w.call('audit.source', { clientId: c.id, id })
  expect(findings.map((f: any) => [f.kind, f.severity])).toEqual([['duplicate', 'high'], ['negativeCash', 'high']])
  expect(findings[0].title).toBe('Kreditor 70001: ER-1 zweimal gebucht')
  expect(findings[1].reason).toContain('-300,00')
  // What the file cannot tell is not claimed to be checked.
  expect(run.checks.map((x: any) => x.key)).not.toContain('noDocument')
  const lines = await w.call('audit.findingLines', { clientId: c.id, id: findings[0].id, source: true })
  expect(lines.map((l: any) => [l.date, l.debit, l.credit, l.amount, l.debitName])).toEqual([['2025-01-10', '4930', '70001', 119_000, 'Bürobedarf'], ['2025-01-12', '4930', '70001', 119_000, 'Bürobedarf']])
  await w.call('audit.decide', { clientId: c.id, ids: [findings[0].id], status: 'clear', note: 'Teillieferung', source: true })
  expect((await w.call('audit.source', { clientId: c.id, id })).findings[0]).toMatchObject({ status: 'clear', note: 'Teillieferung' })
  expect(await w.call('audit.digits', { clientId: c.id, sourceId: id, set: 'all', position: 1 })).toMatchObject({ n: 4 })
})

test('a source belongs to its client', async () => {
  const c = testClient(w.db)
  const other = testClient(w.db)
  const { ids } = await send(w, c.id, [{ name: 'journal 2025.csv', bytes: journal }])
  const id = await w.call('exchange.analyseImport', { clientId: c.id, id: ids[0] })
  const finding = (await w.call('audit.source', { clientId: c.id, id })).findings[0].id
  await expect(w.call('audit.source', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  await expect(w.call('audit.findingLines', { clientId: other.id, id: finding, source: true })).rejects.toThrow('gibt es nicht')
  await expect(w.call('audit.decide', { clientId: other.id, ids: [finding], status: 'error', source: true })).rejects.toThrow('gibt es nicht')
  await expect(w.call('audit.digits', { clientId: other.id, sourceId: id, set: 'all', position: 1 })).rejects.toThrow('gibt es nicht')
  await expect(w.call('audit.removeSource', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  await w.call('audit.removeSource', { clientId: c.id, id })
  expect(w.db.value('SELECT COUNT(*) FROM auditSourceRows')).toBe(0)
})

import { addDays, addMonths } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { writeAudit } from '../../access.ts'
import { AppError, type Client } from '../../module.ts'
import { addFiscalYear } from '../clients/index.ts'
import { forgetChart, getChart } from '../ledger/chart.ts'
import { commitBatch, deleteEntry, openBatch, post, updateEntry } from '../ledger/service.ts'
import { assertReady, checkBookings } from './importCheck.ts'
import { getImport, type ImportRow, remember } from './importFile.ts'
import { documentByGuid } from './importDocuments.ts'
import { count, parts } from './settings.ts'

/** Files up to this size are booked in one transaction; larger ones in steps, so that the others can go on working. */
const oneGo = 3000
const step = 1000
const active = new Set<number>()

export const item = (db: Db, importId: number, entity: string, key: string | number, before: unknown = null) => void db.insert('exchangeImportItems', { importId, entity, key: String(key), before: before === null ? null : JSON.stringify(before) })
export const finish = (db: Db, i: ImportRow, result: Record<string, unknown>) => {
  db.update('exchangeImports', i.id, { status: 'done', done: i.total, result: JSON.stringify(result), error: null, finishedAt: new Date().toISOString() })
}

/** Adds years, accounts, cost centres and personal accounts the postings need. */
function prepare(db: Db, client: Client, i: ImportRow, work: ReturnType<typeof checkBookings>): void {
  for (const start of work.check.newYears) item(db, i.id, 'year', addFiscalYear(db, client.id, start, addDays(addMonths(start, 12), -1)))
  if (work.check.newYears.length) {
    const first = db.value<string>('SELECT MIN(start) FROM fiscalYears WHERE clientId = ?', [client.id])!
    if (first < client.fiscalYearStart) db.run('UPDATE clients SET fiscalYearStart = ? WHERE id = ?', [first, client.id])
  }
  for (const [nr, a] of work.accounts) {
    db.insert('accountOverrides', { clientId: client.id, nr, name: a.name, basedOn: a.like, props: '{}' })
    item(db, i.id, 'account', nr)
  }
  const now = new Date().toISOString()
  const chart = getChart(db, client)
  for (const nr of work.partners) {
    const kind = chart.personalKind(nr)
    item(db, i.id, 'partner', db.insert('partners', { clientId: client.id, kind, account: nr, name: `${kind === 'customer' ? 'Debitor' : 'Kreditor'} ${nr}`, createdAt: now }))
  }
  for (const [key, dimension] of work.costs) {
    const nr = key.slice(2)
    item(db, i.id, 'cost', db.insert('costCenters', { clientId: client.id, dimension, nr, name: `Kostenstelle ${nr}` }))
  }
  forgetChart(db, client.id)
}

/** Books a file. All or nothing: with an error in a later step everything booked before is taken out again. */
export async function runBookings(db: Db, client: Client, id: number, userId: number | null): Promise<void> {
  const i = getImport(db, client.id, id)
  const work = checkBookings(db, client, i)
  assertReady(work)
  const batches = new Map<string, number>()
  const title = `Import ${id}${i.info.header?.title ? ` ${i.info.header.title}` : ''}`.slice(0, 60)
  const run = (rows: typeof work.list) => {
    for (const [month, list] of Map.groupBy(rows, (r) => `${r.entry.date.slice(0, 7)}|${r.entry.phase === 'close' ? 'close' : ''}`)) {
      let batchId = batches.get(month)
      if (!batchId) batches.set(month, (batchId = openBatch(db, client.id, list[0]!.entry.date, 'import', userId, title)))
      const documents = list.map((r) => (r.guid ? documentByGuid(db, client.id, r.guid) : null))
      const ids = post(db, client.id, list.map((r, n): EntryInput => ({ ...r.entry, documentId: documents[n], origin: `import:${id}:${r.line}` })), { batchId, userId })
      list.forEach((r, n) => r.guid && !documents[n] && db.insert('exchangeWaiting', { entryId: ids[n]!, clientId: client.id, guid: r.guid }))
    }
  }
  const last = () => {
    const committed = i.options.commit ? [...batches.values()].reduce((n, batch) => n + commitBatch(db, client.id, batch, userId), 0) : 0
    finish(db, { ...i, total: work.list.length }, { booked: work.list.length, total: work.check.total, duplicates: work.check.duplicates.length, years: work.check.newYears.length, partners: work.partners.size, accounts: work.accounts.size, from: work.check.from, to: work.check.to, committed })
    db.update('exchangeImports', id, { total: work.list.length })
    remember(db, client.id, 'accounts', '', i.options.accounts)
    remember(db, client.id, 'keys', '', i.options.keys)
    writeAudit(db, userId, client.id, 'import', 'exchangeImport', id, { file: i.name, sha: i.sha, booked: work.list.length, total: work.check.total })
  }
  if (work.list.length <= oneGo) return db.tx(() => (prepare(db, client, i, work), run(work.list), last()))

  active.add(id)
  db.raw.run('PRAGMA cache_size = -262144')
  try {
    db.tx(() => (db.update('exchangeImports', id, { status: 'running', done: 0, total: work.list.length }), prepare(db, client, i, work)))
    let done = 0
    for (const part of parts(work.list, step)) {
      await Bun.sleep(0)
      db.tx(() => (run(part), db.update('exchangeImports', id, { done: (done += part.length) })))
    }
    db.tx(last)
  } catch (error) {
    await takeOut(db, client, id, userId)
    db.update('exchangeImports', id, { status: 'failed', error: error instanceof Error ? error.message : String(error), done: 0 })
    writeAudit(db, userId, client.id, 'importFailed', 'exchangeImport', id, { file: i.name })
    if (!(error instanceof AppError)) console.error('import', id, error)
  } finally {
    db.raw.run('PRAGMA cache_size = -2000')
    active.delete(id)
  }
}
export const isLarge = (i: ImportRow): boolean => i.total > oneGo

/** Deletes what the import booked and made, newest first. */
async function takeOut(db: Db, client: Client, id: number, userId: number | null): Promise<number> {
  const range = [client.id, `import:${id}:`, `import:${id};`]
  const entries = db.all<{ id: number }>('SELECT id FROM entries WHERE clientId = ? AND origin >= ? AND origin < ? ORDER BY id DESC', range).map((e) => e.id)
  for (const part of parts(entries, step)) {
    db.tx(() => part.forEach((entry) => deleteEntry(db, client.id, entry, userId)))
    if (entries.length > step) await Bun.sleep(0)
  }
  db.tx(() => {
    db.run("DELETE FROM batches WHERE clientId = ? AND origin = 'import' AND status = 'open' AND (name = ? OR name LIKE ?) AND NOT EXISTS (SELECT 1 FROM entries WHERE batchId = batches.id)", [client.id, `Import ${id}`, `Import ${id} %`])
    undoItems(db, client, id)
  })
  return entries.length
}

/** Puts master data back; what has been used since stays. */
function undoItems(db: Db, client: Client, id: number): void {
  const used = (nr: string) => db.value('SELECT 1 FROM postings WHERE clientId = ? AND account = ? LIMIT 1', [client.id, nr]) !== null
  for (const x of db.all<{ entity: string; key: string; before: string | null }>('SELECT entity, key, before FROM exchangeImportItems WHERE importId = ? ORDER BY id DESC', [id])) {
    const before = x.before ? (JSON.parse(x.before) as Record<string, string | number | null>) : null
    if (x.entity === 'partner') {
      const row = db.one<{ account: string }>('SELECT account FROM partners WHERE id = ? AND clientId = ?', [Number(x.key), client.id])
      if (row && before) db.run(`UPDATE partners SET ${Object.keys(before).map((k) => `"${k}" = $${k}`).join(', ')} WHERE id = $rowId`, { ...before, rowId: Number(x.key) })
      else if (row && !used(row.account) && !db.value('SELECT 1 FROM documents WHERE partnerId = ? LIMIT 1', [Number(x.key)])) db.run('DELETE FROM partners WHERE id = ?', [Number(x.key)])
    } else if (x.entity === 'account') {
      if (before) db.run('UPDATE accountOverrides SET name = ? WHERE clientId = ? AND nr = ?', [before.name, client.id, x.key])
      else if (!used(x.key) || getChart(db, client).std(x.key) === x.key) db.run('DELETE FROM accountOverrides WHERE clientId = ? AND nr = ? AND (basedOn IS NULL OR NOT EXISTS (SELECT 1 FROM postings p WHERE p.clientId = accountOverrides.clientId AND p.account = accountOverrides.nr))', [client.id, x.key])
    } else if (x.entity === 'cost') db.run('DELETE FROM costCenters WHERE id = ? AND clientId = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE clientId = costCenters.clientId AND (cost1 = costCenters.nr OR cost2 = costCenters.nr))', [Number(x.key), client.id])
    else if (x.entity === 'term') db.run('DELETE FROM exchangeTerms WHERE clientId = ? AND nr = ?', [client.id, Number(x.key)])
    else if (x.entity === 'template') db.run('DELETE FROM bookingTemplates WHERE id = ? AND clientId = ?', [Number(x.key), client.id])
    else if (x.entity === 'recurring') db.run('DELETE FROM recurring WHERE id = ? AND clientId = ?', [Number(x.key), client.id])
    else if (x.entity === 'document') db.run("UPDATE documents SET deletedAt = ? WHERE id = ? AND clientId = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE documentId = documents.id AND journalNo IS NOT NULL)", [new Date().toISOString(), Number(x.key), client.id])
    else if (x.entity === 'control') db.run('DELETE FROM exchangeControls WHERE id = ? AND clientId = ?', [Number(x.key), client.id])
    else if (x.entity === 'year') db.run('DELETE FROM fiscalYears WHERE id = ? AND clientId = ? AND NOT EXISTS (SELECT 1 FROM batches WHERE fiscalYearId = fiscalYears.id) AND NOT EXISTS (SELECT 1 FROM fiscalYears l WHERE l.clientId = fiscalYears.clientId AND l.start > fiscalYears.start)', [Number(x.key), client.id])
  }
  db.run('DELETE FROM exchangeImportItems WHERE importId = ?', [id])
  forgetChart(db, client.id)
}

export async function undoImport(db: Db, client: Client, id: number, userId: number | null): Promise<{ removed: number }> {
  const i = getImport(db, client.id, id)
  if (i.status !== 'done') throw new AppError('Dieser Import ist nicht gebucht.')
  const range = [client.id, `import:${id}:`, `import:${id};`]
  const locked = db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ? AND origin >= ? AND origin < ? AND journalNo IS NOT NULL', range) ?? 0
  if (locked) throw new AppError(`${count(locked, 'Buchung ist', 'Buchungen sind')} schon festgeschrieben. Der Import lässt sich nicht mehr zurücknehmen, nur stornieren.`)
  if (db.value('SELECT 1 FROM entries r JOIN entries e ON e.id = r.reversalOf WHERE e.clientId = ? AND e.origin >= ? AND e.origin < ? LIMIT 1', range)) throw new AppError('Zu einer dieser Buchungen gibt es eine Stornobuchung. Bitte diese zuerst löschen.')
  active.add(id)
  try {
    if (i.kind === 'documents') unlink(db, client, id, userId)
    const removed = await takeOut(db, client, id, userId)
    db.tx(() => {
      db.update('exchangeImports', id, { status: 'undone', done: 0, undoneAt: new Date().toISOString(), undoneBy: userId ?? undefined })
      writeAudit(db, userId, client.id, 'undoImport', 'exchangeImport', id, { file: i.name, removed })
    })
    return { removed }
  } finally {
    active.delete(id)
  }
}

/** Entries lose the files of a package before the files go. */
function unlink(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    for (const { key } of db.all<{ key: string }>("SELECT key FROM exchangeImportItems WHERE importId = ? AND entity = 'document'", [id])) {
      for (const e of db.all<EntryInput & { id: number; reversal: boolean }>('SELECT * FROM entries WHERE clientId = ? AND documentId = ? AND journalNo IS NULL', [client.id, Number(key)])) updateEntry(db, client.id, e.id, { ...e, reversal: Boolean(e.reversal), documentId: null }, userId)
    }
  })
}

/** After a crash in the middle of a large file: nothing of it stays. */
export async function recover(db: Db): Promise<void> {
  for (const row of db.all<{ id: number; clientId: number }>("SELECT id, clientId FROM exchangeImports WHERE status = 'running'")) {
    if (active.has(row.id)) continue
    const client = db.one<Client>('SELECT * FROM clients WHERE id = ?', [row.clientId])!
    await takeOut(db, client, row.id, null)
    db.update('exchangeImports', row.id, { status: 'failed', done: 0, error: 'Der Server wurde während des Einlesens beendet. Es ist nichts gebucht, bitte noch einmal starten.' })
  }
}

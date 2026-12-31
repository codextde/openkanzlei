import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, rmSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { getClient, loadUser } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import type { Client, User } from '../../src/server/module.ts'
import { checkPending } from '../../src/server/modules/cash/devices.ts'
import { storedPath } from '../../src/server/modules/files/service.ts'
import { openArchive } from '../../src/server/modules/system/importArchive.ts'
import { originsOf } from '../../src/server/modules/system/importOrigin.ts'
import { type ImportResult, readClient } from '../../src/server/modules/system/importRun.ts'
import { moveTables } from '../../src/server/modules/system/moveTables.ts'
import { clientTables, type ScopedTable } from '../../src/server/modules/system/scope.ts'
import { type FirmProfile, getSetting } from '../../src/server/modules/system/settings.ts'
import { world } from '../helpers.ts'
import { books, exported, numberedFirm, numbers, pages } from './moving.ts'

/** Every client of the demo firm loads its own export in the portal and takes it to a new firm; the old firm does nothing. */
setDefaultTimeout(400_000)
const areas = ['stammdaten', 'belege', 'rewe', 'bank', 'auftrag', 'lohn', 'steuern', 'abschluss']
type Row = Record<string, string | number | null>
let old: Db
let next: Db
let tableOf: (id: number) => string | undefined
let scoped: ScopedTable[]
const moved: { client: Client; result: ImportResult; files: Record<string, Uint8Array> }[] = []

beforeAll(async () => {
  ;({ db: old, tableOf } = await numberedFirm())
  next = (await world()).db
  scoped = await clientTables(old)
  const userId = old.insert('users', { email: 'alle.rechte@demo.example', name: 'Alle Rechte', kind: 'client', role: 'client', createdAt: '2026-01-01' })
  for (const { id, number } of old.all<Client>('SELECT id, number FROM clients ORDER BY number')) {
    old.insert('clientAccess', { userId, clientId: id, perms: JSON.stringify(Object.fromEntries(areas.map((a) => [a, 'read']))) })
    const client = getClient(old, id)
    const bytes = await exported(old, loadUser(old, userId)!, client)
    moved.push({ client, files: unzipSync(bytes), result: await readClient(next, openArchive([bytes]), { number, userId: 1, rehearse: false }) })
  }
  // The findings about a TSE are made again here from the original.
  await checkPending(next)
})
afterAll(() => [old, next].forEach((db) => rmSync(db.dir, { recursive: true, force: true })))

const rowsOf = (db: Db, t: ScopedTable, clientId: number) => db.all<Row>(`SELECT * FROM "${t.table}" WHERE ${t.where}`, { clientId })
const own = () => scoped.filter((t) => moveTables[t.table])

/** Rows that stay on purpose: drafts, internal messages, papers held back, and what hangs on them. */
const partly = ['documents', 'filings', 'vatReturns', 'taxReturns', 'taxFieldDocuments', 'closingVersions', 'closingPublications', 'estateCases', 'estateLater', 'landRemissions', 'portalMessages']
const same = (now: string, was: string) => now === was
const nobody = (now: string) => now === '0'
const keysOf = (text: string) => Object.keys(JSON.parse(text) as object)
/** Where a row may differ from the old one, and how. `was` is the old value as it stood. */
const mayDiffer: Record<string, (now: string, was: string, old: Row) => boolean> = {
  // Of a return only what was handed in; of the fields the client shares with the firm only its own part.
  'taxReturns.data': (now, _, r) => now === (r.filedData ?? '{}'), 'taxReturns.status': (now, _, r) => !r.filedAt && now === 'open', 'taxReturns.payable': (now, _, r) => !r.filedAt && now === 'null', 'taxReturns.total': (now, _, r) => !r.filedAt && now === 'null', 'taxReceipts.takenAt': (now) => now === 'null',
  'clients.settings': (now) => !keysOf(now).some((k) => /^(practice|documents|documentClient|portal|privacy|costing|liquidity|advisory|bwaScheme|eubp|exchange|audit|reportPackage)/.test(k)),
  'documents.data': (now) => !keysOf(now).some((k) => /^(reading|suggestion|handedOver|mail|confidential|matterId)$/.test(k)),
  // Whether a certificate was revoked has to be asked again.
  'tillFiles.revocation': (now) => now === 'null',
  // Nothing goes on by itself, and a payment is approved again.
  'documents.status': (now, was) => was === 'approval' && now === 'checked', 'subscriptions.active': nobody, 'bankPayments.status': (now, was) => was === 'approved' && now === 'open', 'bankPayments.approvedAt': (now) => now === 'null',
  'portalMessages.text': (now, was) => /^[\p{L}. ]+: /u.test(now) && now.endsWith(`: ${was}`),
  // Where the entry came from stays with the old firm.
  'entries.origin': (now, was) => now === `fremd:${was}` && /^(practice|legal:money|recurring|audit|costing):/.test(was),
  // Numbers on paper, in locked entries and in what was sent stay as they were.
  'entries.doc1': same, 'entries.text': same, 'documents.name': same, 'bankPayments.endToEndId': same, 'filings.xml': same,
  // A person where the table wants one: nobody, instead of somebody who was not there.
  ...Object.fromEntries(['publicBudgetChanges.requestedBy', 'publicReliefs.requestedBy', 'publicDays.closedBy', 'publicLevyRuns.createdBy', 'publicOrders.createdBy', 'publicPaymentRuns.createdBy', 'publicReservations.createdBy', 'publicPlans.createdBy', 'publicSeizures.createdBy', 'publicErrands.createdBy', 'publicRequests.createdBy', 'publicDisclosures.createdBy', 'publicSales.createdBy', 'publicMortgages.createdBy', 'publicArrests.createdBy', 'publicLandCases.createdBy', 'publicServices.createdBy', 'publicCourtFiles.createdBy'].map((place) => [place, nobody])),
}

test('every row that is the client\'s arrives with its values, and every number follows its row', () => {
  const apart = new Map<string, { n: number; example: string }>()
  const fewer = new Set<string>()
  for (const { client, result } of moved) {
    const { shift } = originsOf(next, result.id).at(-1)!
    const here = (table: string, id: number) => next.value(`SELECT 1 FROM "${table}" WHERE id = ?`, [id + (shift[table] ?? 0)]) !== null
    const follow = (text: string) => text.replace(numbers, (n) => {
      const table = tableOf(Number(n))
      return !table ? n : shift[table] !== undefined && here(table, Number(n)) ? String(Number(n) + shift[table]) : 'null'
    })
    for (const t of own()) {
      const columns = t.columns.filter((c) => moveTables[t.table]!.columns.includes(c))
      const text = (r: Row, change = (s: string) => s) => Object.fromEntries(columns.map((c) => [c, r[c] === null ? 'null' : change(String(r[c]))]))
      const [was, now] = [rowsOf(old, t, client.id), rowsOf(next, t, result.id)]
      if (now.length < was.length) fewer.add(t.table)
      expect([t.table, now.length <= was.length]).toEqual([t.table, true])
      if (!columns.includes('id')) {
        const before = new Set(was.map((r) => JSON.stringify(text(r, follow))))
        for (const r of now) if (!before.has(JSON.stringify(text(r)))) apart.set(t.table, { n: (apart.get(t.table)?.n ?? 0) + 1, example: JSON.stringify(text(r)).slice(0, 300) })
        continue
      }
      const byId = new Map(was.map((r) => [Number(r.id) + (shift[t.table] ?? 0), r]))
      for (const r of now) {
        const before = byId.get(Number(r.id))!
        const [wanted, found, raw] = [text(before, follow), text(r), text(before)]
        for (const c of columns) {
          const place = `${t.table}.${c}`
          if (found[c] === wanted[c] || mayDiffer[place]?.(found[c]!, raw[c]!, before)) continue
          apart.set(place, { n: (apart.get(place)?.n ?? 0) + 1, example: `${raw[c]} | ${found[c]}`.slice(0, 300) })
        }
      }
    }
  }
  expect(Object.fromEntries(apart)).toEqual({})
  expect([...fewer].filter((t) => !partly.includes(t))).toEqual([])
})

test('books: totals by account and year, trial balance, locked chain, open items', () => {
  for (const { client, result } of moved) expect(books(next, result.id)).toEqual(books(old, client.id))
  expect(next.all('PRAGMA foreign_key_check')).toEqual([])
  expect(next.value('SELECT COUNT(*) FROM entries WHERE journalNo IS NOT NULL')).toBeGreaterThan(3_000)
})

/** Files of a client; `held`: kept back by the firm. */
const papers = (db: Db, id: number) => db.all<{ sha: string; name: string; kind: string; held: number }>(
  `SELECT sha, name, kind, internal = 1 OR limited = 1 OR json_extract(data, '$.confidential') IS 1 AS held, EXISTS (SELECT 1 FROM portalShares s WHERE s.documentId = documents.id) AS shared FROM documents WHERE clientId = ? AND deletedAt IS NULL ORDER BY id`, [id])

test('documents byte by byte, and only those the client may have', () => {
  let arrived = 0
  for (const { client, result, files } of moved) {
    const here = papers(next, result.id).map((d) => d.name)
    for (const { sha } of papers(next, result.id)) (arrived++, expect(Buffer.compare(readFileSync(storedPath(next, sha)), readFileSync(storedPath(old, sha)))).toBe(0))
    const stayed = papers(old, client.id).filter((d) => !here.includes(d.name))
    // Drafts, letters and contracts of the firm that nobody has shared, and what is held back; never a voucher or an assessment.
    expect(stayed.filter((d) => !d.held && !/^(contract|letter|report|tax|other)$/.test(d.kind))).toEqual([])
    expect(here.filter((name) => papers(old, client.id).some((d) => d.name === name && d.held))).toEqual([])
    const zipped = Object.keys(files).filter((n) => n.startsWith('belege/')).length
    expect(zipped).toBe(here.length)
  }
  expect(arrived).toBeGreaterThan(100)
})

test('no text of the firm is anywhere in the file: notes, papers, times, checks, other clients', () => {
  const json = (value: string) => {
    try {
      return JSON.parse(value) as unknown
    } catch {
      return null
    }
  }
  const long = /[\p{L}]{3,}.*\s.*\s/u
  const texts = (value: unknown): string[] => (typeof value === 'string' ? (/^\s*[[{]"?/.test(value) && json(value) !== null ? texts(json(value)) : value.length > 14 && long.test(value) ? [value.trim()] : []) : value && typeof value === 'object' ? Object.values(value).flatMap(texts) : [])
  let checked = 0
  const firm = getSetting<FirmProfile>(old, 'firm', { name: '' }).name
  for (const { client, result, files } of moved) {
    const [mine, theirs] = [new Set<string>(), new Map<string, string>()]
    const given = new Set(papers(next, result.id).map((d) => d.sha))
    for (const t of scoped) for (const row of rowsOf(old, t, client.id)) for (const [column, value] of Object.entries(row)) {
      const place = `${t.table}.${column}`
      if (place === 'clients.settings') for (const [key, v] of Object.entries(JSON.parse(String(value)) as object)) for (const text of texts(v)) /^(payroll|hr|invoicing|vat|taxes|assets|closing|ebilanz|opos|bank|public)/.test(key) ? mine.add(text) : theirs.set(text, place)
      else {
        const goes = moveTables[t.table]?.columns.includes(column) && (t.table === 'documents' ? given.has(String(row.sha)) && column !== 'data' : place !== 'taxReturns.data')
        for (const text of texts(value)) goes ? mine.add(text) : theirs.set(text, place)
      }
    }
    const all = Object.entries(files).filter(([n]) => !n.startsWith('belege/')).map(([, bytes]) => strFromU8(bytes)).join('\n')
    const found = [...theirs].filter(([text]) => ![...mine].some((m) => m.includes(text)) && (all.includes(text) || all.includes(JSON.stringify(text).slice(1, -1))))
    checked += theirs.size
    // Whose export it is says the list of contents.
    expect(found.filter(([text]) => text !== firm)).toEqual([])
  }
  expect(checked).toBeGreaterThan(1_000)
})

test('the pages open in the new firm', async () => {
  const me = next.one<User>('SELECT * FROM users')!
  const boss = old.one<User>("SELECT * FROM users WHERE role = 'admin'")!
  for (const { client, result } of moved) {
    const [before, after] = [await pages(old, boss, client.id), await pages(next, me, result.id)]
    expect([client.name, Object.entries(before).filter(([page, answer]) => after[page] !== answer).map(([page, answer]) => `${page}: ${answer} → ${after[page]}`)]).toEqual([client.name, []])
  }
})

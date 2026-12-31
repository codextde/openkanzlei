import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, rmSync } from 'node:fs'
import { getClient } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import type { Client, User } from '../../src/server/module.ts'
import { checkPending } from '../../src/server/modules/cash/devices.ts'
import { storedPath } from '../../src/server/modules/files/service.ts'
import { openArchive } from '../../src/server/modules/system/importArchive.ts'
import { taken } from '../../src/server/modules/system/importRules.ts'
import { columnsOf } from '../../src/server/modules/system/importRows.ts'
import { type ImportResult, readClient } from '../../src/server/modules/system/importRun.ts'
import { clientTables, type ScopedTable } from '../../src/server/modules/system/scope.ts'
import { noJson, shapes } from '../../src/server/modules/system/shapes/index.ts'
import { unseal } from '../../src/server/secrets.ts'
import { world } from '../helpers.ts'
import { books, exported, numberedFirm, numbers, pages } from './moving.ts'

/** The whole demo firm moves to an empty installation. */
setDefaultTimeout(400_000)
let old: Db
let tableOf: (id: number) => string | undefined
let numbered: (table: string) => boolean
let next: Db
let boss: User
let scoped: ScopedTable[]
const moved: { client: Client; result: ImportResult }[] = []

beforeAll(async () => {
  ;({ db: old, tableOf, numbered } = await numberedFirm())
  boss = old.one<User>("SELECT * FROM users WHERE role = 'admin'")!
  next = (await world()).db
  scoped = (await clientTables(old)).filter((t) => taken.has(t.table))
  for (const { id, number } of old.all<Client>('SELECT id, number FROM clients ORDER BY number')) {
    const client = getClient(old, id)
    moved.push({ client, result: await readClient(next, openArchive([await exported(old, boss, client)]), { number, userId: 1, rehearse: false }) })
  }
  // The findings about a TSE are made again here from the original.
  await checkPending(next)
})
afterAll(() => [old, next].forEach((db) => rmSync(db.dir, { recursive: true, force: true })))

/** Old numbers → what must stand there now. */
function follower(oldId: number, newId: number): (text: string) => string {
  const shift = new Map<string, number>()
  for (const { table, where } of scoped) {
    if (!numbered(table)) continue
    const low = (db: Db, clientId: number) => db.value<number>(`SELECT MIN(id) FROM "${table}" WHERE ${where}`, { clientId })
    const [a, b] = [low(old, oldId), low(next, newId)]
    if (a !== null && b !== null) shift.set(table, b - a)
  }
  const shared = new Map(['documentTypes', 'engagementTypes', 'bwaSchemes'].flatMap((table) => old.all<{ id: number; name: string }>(`SELECT id, name FROM ${table}`).map((t) => [t.id, next.value<number>(`SELECT id FROM ${table} WHERE name = ?`, [t.name])])))
  return (text) =>
    text.replace(numbers, (n) => {
      const table = tableOf(Number(n))
      if (!table) return n
      // Another client of the old firm stays behind.
      if (table === 'clients' && Number(n) !== oldId) return 'null'
      return shared.has(Number(n)) ? String(shared.get(Number(n))) : shift.has(table) ? String(Number(n) + shift.get(table)!) : 'null'
    })
}

const saidBy = (now: string, was: string) => /^[\p{L}. ]+: /u.test(now) && now.endsWith(`: ${was}`)
const votedAs = (now: string, was: string) => now === `-${was}`
const votedBy = (now: string, was: string) => now.startsWith('Stimme von ') && (was === 'null' || now.endsWith(was))
/** Where a row may differ from the old one, and how. `was` is the old value as it stood. */
const mayDiffer: Record<string, (now: string, was: string) => boolean> = {
  // Nothing runs by itself after the move, and nobody is waited for.
  'approvalSteps.status': (now) => now === 'withdrawn', 'documents.status': (now, was) => was === 'approval' && now === 'checked', 'subscriptions.active': (now) => now === '0', 'documentRequests.nextAt': (now) => now === 'null',
  'hrOpenings.token': (now) => now === 'null', 'hrOpenings.publishedAt': (now) => now === 'null',
  // Whether a certificate was revoked has to be asked again.
  'tillFiles.revocation': (now) => now === 'null',
  'approvalSteps.people': (now) => now === '[]', 'clients.settings': (now) => now.includes('"people":[]'),
  'documentRuns.status': (now, was) => was === 'open' && now === 'cancelled', 'documentRunSteps.status': (now, was) => /^(waiting|open)$/.test(was) && now === 'cancelled', 'documentRunSteps.people': (now) => now === '[]', 'documentRunSteps.groups': (now) => now === '[]',
  'approvalVotes.userId': votedAs, 'approvalVotes.comment': votedBy, 'documentRunVotes.userId': votedAs, 'documentRunVotes.comment': votedBy,
  'documents.lockedAt': (now) => now === 'null', 'documents.lockNote': (now) => now === 'null',
  'documentMessages.text': saidBy, 'portalMessages.text': saidBy, 'entryNotes.text': saidBy,
  // Its rows stay with the old firm.
  'entries.origin': (now, was) => now === `fremd:${was}` && /^(practice|legal:money):/.test(was),
  // Numbers on paper, in locked entries and in what was sent stay as they were.
  'entries.doc1': (now, was) => now === was, 'entries.text': (now, was) => now === was && /, Lauf \d+$/.test(was), 'documents.name': (now, was) => now === was && now.startsWith('Nachweis-Freigabe-'), 'bankPayments.endToEndId': (now, was) => now === was, 'filings.xml': (now, was) => now === was,
  'hrApplicantFiles.body': (now, was) => unseal(next, now) === unseal(old, was),
  // The document was deleted before the move.
  'hrFileAccess.documentId': (now, was) => now === 'null' && old.value('SELECT 1 FROM documents WHERE id = ?', [Number(was)]) === null,
}

test('every value of every row arrives, and every number follows its row', () => {
  const apart = new Map<string, { n: number; example: string }>()
  for (const { client, result } of moved) {
    const follow = follower(client.id, result.id)
    for (const { table, where } of scoped) {
      const numbered = columnsOf(old, table).some((c) => c.name === 'id')
      const required = new Set(columnsOf(old, table).flatMap((c) => (c.required ? c.name : [])))
      const read = (db: Db, clientId: number) => db.all<Record<string, string | number | null>>(`SELECT * FROM "${table}" WHERE ${where}${numbered ? ' ORDER BY id' : ''}`, { clientId })
      const text = (row: Record<string, string | number | null>, change: (s: string) => string) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === null ? 'null' : change(String(v))]))
      const was = read(old, client.id).map((r) => text(r, (s) => s))
      const before = was.map((r) => text(r, follow))
      const after = read(next, result.id).map((r) => text(r, (s) => s))
      if (!numbered) for (const list of [before, after]) list.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      // The audit log arrives as one more document.
      if (table === 'documents') expect(after.pop()!.folder).toBe('Übernahme')
      expect([table, after.length]).toEqual([table, before.length])
      for (const [i, row] of before.entries()) for (const [column, value] of Object.entries(row)) {
        const now = after[i]![column]!
        const place = `${table}.${column}`
        if (now === value || (numbered && mayDiffer[place]?.(now, was[i]![column]!))) continue
        // A person where the table wants one: nobody, instead of somebody who was not there.
        if (required.has(column) && tableOf(Number(was[i]![column])) === 'users' && now === '0') continue
        const known = apart.get(place)
        apart.set(place, { n: (known?.n ?? 0) + 1, example: known?.example ?? `${firstDifference(value, now)}` })
      }
    }
  }
  expect(Object.fromEntries(apart)).toEqual({})
})

test('every JSON in the demo stands in a column with a shape', () => {
  const isJson = (v: string) => {
    try {
      return typeof JSON.parse(v) === 'object'
    } catch {
      return false
    }
  }
  const found = scoped.flatMap(({ table }) =>
    columnsOf(old, table)
      .filter((c) => c.type === 'TEXT' && !(`${table}.${c.name}` in shapes) && !noJson.has(`${table}.${c.name}`))
      .filter((c) => old.all<{ v: string }>(`SELECT "${c.name}" AS v FROM "${table}" WHERE "${c.name}" GLOB '[[{]*'`).some((r) => isJson(r.v)))
      .map((c) => `${table}.${c.name}`),
  )
  expect(found, 'Neue Spalte mit JSON: bitte in src/server/modules/system/shapes beschreiben').toEqual([])
})

test('books: totals by account and year, trial balance, locked chain, open items', () => {
  for (const { client, result } of moved) expect(books(next, result.id)).toEqual(books(old, client.id))
  expect(next.all('PRAGMA foreign_key_check')).toEqual([])
  expect(next.value('SELECT COUNT(*) FROM entries WHERE journalNo IS NOT NULL')).toBeGreaterThan(3_000)
})

test('documents byte by byte', () => {
  const files = (db: Db, id: number) => db.all<{ name: string; sha: string; size: number }>("SELECT name, sha, size FROM documents WHERE clientId = ? AND deletedAt IS NULL AND COALESCE(folder, '') <> 'Übernahme' ORDER BY id", [id])
  let n = 0
  for (const { client, result } of moved) {
    expect(files(next, result.id)).toEqual(files(old, client.id))
    for (const { sha } of files(old, client.id)) (n++, expect(Buffer.compare(readFileSync(storedPath(next, sha)), readFileSync(storedPath(old, sha)))).toBe(0))
  }
  expect(n).toBeGreaterThan(100)
})

test('every page of the richest client opens as it did before', async () => {
  const { client, result } = moved[0]!
  const before = await pages(old, boss, client.id)
  expect(await pages(next, next.one<User>('SELECT * FROM users')!, result.id)).toEqual(before)
  expect(Object.values(before).filter((x) => x === 'opens').length).toBeGreaterThan(150)
})

test('a second move: what the first one brought in, an export gives out and the next firm takes', async () => {
  const third = (await world()).db
  const me = next.one<User>('SELECT * FROM users')!
  for (const { client, result } of moved) {
    const { id } = await readClient(third, openArchive([await exported(next, me, getClient(next, result.id))]), { number: client.number, userId: 1, rehearse: false })
    expect(books(third, id)).toEqual(books(next, result.id))
  }
  expect(third.all('PRAGMA foreign_key_check')).toEqual([])
  rmSync(third.dir, { recursive: true, force: true })
})

/** Where two texts part, with a little around it. */
function firstDifference(a: string, b: string): string {
  const at = [...a].findIndex((c, i) => c !== b[i])
  return `${a.slice(Math.max(0, at - 80), at + 60)} | ${b.slice(Math.max(0, at - 80), at + 60)}`
}

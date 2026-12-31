import { beforeAll, expect, test } from 'bun:test'
import { migrate } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { modules } from '../../src/server/modules/index.ts'
import { isPerson, shared, taken } from '../../src/server/modules/system/importRules.ts'
import { columnsOf, targetOf } from '../../src/server/modules/system/importRows.ts'
import { stays } from '../../src/server/modules/system/moves.ts'
import { moveTables } from '../../src/server/modules/system/moveTables.ts'

let db: Db
beforeAll(() => {
  db = new Db(':memory:')
  migrate(db, modules)
})
const hint = 'bitte in src/server/modules/system/moveTables.ts aufnehmen, wenn es dem Mandanten gehört, sonst'
const all = () => Object.keys(moveTables)

/** Fields that stay with the old firm. Notes and people do so by their name. */
const internal = new Set(
  `clients.archived clients.siteId portalMessages.internal portalRequests.ref portalRequests.remindedAt approvals.remindedAt
  documents.internal documents.deletedAt documents.deleteReason documents.readState documents.readTries documents.typeId documents.engagementId documents.duplicateOf documents.lockedAt documents.lockNote documents.finalAt documents.hold documents.holdAt documents.limited documents.version taxReturns.groupParent
  bankPayments.approvedHash bankPayments.releaseRef bankPayments.fourEyes filings.envelope filings.error filings.hints filingAssessments.postId taxReturns.due hrAbsences.illness hrApplicants.joinerId hrOpenings.token hrOpenings.publishedAt hrOpenings.closedAt publicActivities.booksId`.split(/\s+/),
)

test('every table that can move is decided for the client\'s own export: it comes along, or it stays for a reason', () => {
  expect([...taken].filter((t) => !moveTables[t] && !stays[t]), `Neue Tabelle: ${hint} in moves.ts unter stays`).toEqual([])
  expect([...taken].filter((t) => moveTables[t] && stays[t])).toEqual([])
  const children = Object.values(shared).flatMap((s) => s.child?.table ?? [])
  expect([...all(), ...Object.keys(stays)].filter((t) => !taken.has(t) && !shared[t] && !children.includes(t))).toEqual([])
})

test('every field of these tables is decided', () => {
  const open = all().flatMap((t) => columnsOf(db, t).filter((c) => c.name !== 'clientId' && !moveTables[t]!.columns.includes(c.name) && !isPerson(c.name) && !/^notes?$/.test(c.name)).map((c) => `${t}.${c.name}`))
  expect(open.filter((place) => !internal.has(place)), `Neues Feld: ${hint} hier unter internal`).toEqual([])
  expect([...internal].filter((place) => !open.includes(place))).toEqual([])
  const unknown = all().flatMap((t) => moveTables[t]!.columns.filter((c) => !columnsOf(db, t).some((x) => x.name === c)).map((c) => `${t}.${c}`))
  expect(unknown).toEqual([])
})

test('notes go out only where the client reads or writes them itself', () => {
  expect(all().flatMap((t) => moveTables[t]!.columns.filter((c) => /^notes?$/.test(c)).map((c) => `${t}.${c}`)).sort()).toEqual(['portalShares.note', 'taxReceipts.note', 'tillReceipts.note'])
})

test('the other installation gets every field and every row it cannot do without', () => {
  const missing: string[] = []
  for (const table of all()) {
    const info = db.all<{ name: string; notnull: number; pk: number; dflt_value: string | null }>('SELECT * FROM pragma_table_info(?)', [table])
    for (const c of columnsOf(db, table)) {
      const { notnull, pk, dflt_value } = info.find((i) => i.name === c.name)!
      if (c.name === 'clientId' || !(notnull || pk)) continue
      if (dflt_value === null && !moveTables[table]!.columns.includes(c.name)) missing.push(`${table}.${c.name}`)
      const parent = targetOf(table, c)
      if (parent && parent !== 'users' && !moveTables[parent]) missing.push(`${table}.${c.name} → ${parent}`)
    }
  }
  expect(missing).toEqual([])
})

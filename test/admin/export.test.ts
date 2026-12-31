import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { type NewDocument, saveDocument } from '../../src/server/modules/files/service.ts'
import { seal } from '../../src/server/secrets.ts'
import { encrypted } from '../../src/server/modules/system/importRules.ts'
import { moveTables } from '../../src/server/modules/system/moveTables.ts'
import { outsideTables } from '../../src/server/modules/system/outsideTables.ts'
import { clientTables, type ScopedTable } from '../../src/server/modules/system/scope.ts'
import { type Actor, person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const rowId = 900_000
const areas = ['stammdaten', 'belege', 'rewe', 'bank', 'auftrag', 'lohn', 'steuern', 'abschluss'] as const
/** Rows a person outside may see, and a mail nobody has hidden; everything else is filled with "geheim:table.field". */
const visible: Record<string, Record<string, string | number>> = {
  portalThreads: { area: 'stammdaten' }, portalMessages: { internal: 0 }, portalRequests: { area: 'belege' }, portalShares: { area: 'belege' }, approvals: { area: 'steuern', status: 'approved' }, bankPayments: { purpose: 'supplier' },
  vatReturns: { status: 'filed' }, filings: { status: 'accepted', type: 'UStVA' }, clientMails: { private: 0 },
}

let w: World
let a: Client
let all: Actor
let books: Actor
let tables: ScopedTable[]

type Files = Record<string, Uint8Array>
const read = async (who: { fetch(path: string): Promise<Response> }): Promise<Files> => {
  const response = await who.fetch(`system/export/${a.id}`)
  expect(response.status).toBe(200)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}
const csvs = (files: Files) => Object.entries(files).filter(([n]) => n.startsWith('daten/')).map(([n, v]) => [n.slice(6, -4), strFromU8(v)] as const)
const secrets = (texts: string[]) => new Set(texts.flatMap((text) => [...text.matchAll(/geheim:(\w+\.\w+)/g)].map((m) => m[1]!)))
const markers = (files: Files) => secrets(csvs(files).map(([, text]) => text))
/** The part for another installation: tables and what is written in them. */
const lines = (files: Files) => Object.entries(files).filter(([n]) => /^einlesen\/.*\.jsonl$/.test(n)).map(([n, v]) => [n.slice(9, -6), strFromU8(v)] as const)
const file = (name: string, extra: Partial<NewDocument>) => saveDocument(w.db, { clientId: a.id, name, mime: 'application/pdf', bytes: new TextEncoder().encode(name), ...extra })

/** One row in every table with data of the client, whatever its module meant it for. */
function seedEverything() {
  const { db } = w
  db.run('PRAGMA foreign_keys = OFF')
  db.run('PRAGMA ignore_check_constraints = ON')
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger'")) db.run(`DROP TRIGGER "${name}"`)
  const scoped = new Set(tables.map((t) => t.table))
  const documentId = db.value<number>('SELECT MIN(id) FROM documents')!
  for (const { table } of tables) {
    if (table === 'clients' || table === 'documents') continue
    const parents = new Map(db.all<{ table: string; from: string }>(`PRAGMA foreign_key_list("${table}")`).map((k) => [k.from, k.table]))
    const row: Record<string, string | number> = {}
    for (const c of db.all<{ name: string; type: string; pk: number }>(`PRAGMA table_info("${table}")`)) {
      const parent = parents.get(c.name)
      if (c.name === 'clientId' || parent === 'clients') row[c.name] = a.id
      else if (c.name === 'userId' && table === 'notices') row[c.name] = all.id
      else if (parent === 'documents') row[c.name] = documentId
      else if (parent && scoped.has(parent)) row[c.name] = rowId
      else if (encrypted.has(`${table}.${c.name}`)) row[c.name] = seal(db, `geheim:${table}.${c.name}`)
      else row[c.name] = /INT|REAL|NUM/i.test(c.type) ? rowId : `geheim:${table}.${c.name}`
    }
    db.insert(table, { ...row, ...visible[table] })
  }
  db.run("UPDATE clients SET notes = 'geheim:clients.notes', settings = ? WHERE id = ?", [JSON.stringify({ fees: 'geheim:clients.settings' }), a.id])
}

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  all = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: Object.fromEntries(areas.map((x) => [x, 'read'])) }] })
  books = await person(w, { email: 'ben@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', rewe: 'read' } }] })
  // A module of tomorrow that nobody has thought about here.
  w.db.run('CREATE TABLE brandNew (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), opinion TEXT)')
  w.db.run('CREATE TABLE brandNewLines (id INTEGER PRIMARY KEY, brandNewId INTEGER NOT NULL REFERENCES brandNew(id), opinion TEXT)')
  w.db.run('ALTER TABLE partners ADD COLUMN opinion TEXT')
  tables = await clientTables(w.db)
  file('Eingangsrechnung.pdf', { kind: 'invoice_in' })
  file('Lohnjournal.pdf', { kind: 'payroll', source: 'payroll' })
  file('Ausweiskopie.pdf', { kind: 'contract', source: 'practice', data: { confidential: true } })
  file('Entwurf-Abschluss.pdf', { kind: 'report', source: 'closing' })
  file('Gutachten.pdf', { kind: 'report', source: 'advisory' })
  file('Schriftsatz.pdf', { kind: 'letter', source: 'legal', data: { confidential: true } })
  w.db.update('documents', file('Interner-Beleg.pdf', { kind: 'invoice_in' }), { internal: 1 })
  seedEverything()
})

test('people of the client get only named tables and fields, whatever the modules store', async () => {
  const files = await read(all)
  const names = csvs(files).map(([n]) => n).filter((n) => n !== 'personen')
  expect(names.filter((n) => !outsideTables[n])).toEqual([])
  const allowed = new Set(Object.entries(outsideTables).flatMap(([t, o]) => o.columns.split(' ').map((c) => `${t}.${c}`)))
  expect([...markers(files)].filter((m) => !allowed.has(m))).toEqual([])
  // The list is not empty by accident: the own books are there.
  expect(names).toEqual(expect.arrayContaining(['clients', 'documents', 'entries', 'postings', 'partners', 'bankTransactions', 'salesDocs', 'vatReturns', 'employees', 'portalMessages', 'approvals']))
})

test('what the firm works out for itself never goes out', async () => {
  const files = await read(all)
  const names = csvs(files).map(([n]) => n)
  const internal = [
    'businessPlans', 'liquidityItems', 'liquidityMoves', 'consolidationGroups', 'groupMembers', 'groupStocks', 'priceCalculations', 'costPlans', 'closingPapers', 'closingPoints', 'closingSteps', 'closingWork', 'closingNotes', 'advisoryCases', 'amlChecks', 'clientContacts', 'deadlines', 'firmTasks', 'workTimes', 'engagements', 'feeInvoices', 'postItems',
    'legalMatters', 'legalNotes', 'legalMoney', 'taxReturnLog', 'taxItems', 'taxScenarios', 'taxLosses', 'assistantChats', 'assistantMessages', 'assistantCalls', 'approvalSteps', 'approvalVotes', 'documentMessages', 'bookingMemory', 'bankEbics', 'bankRules', 'documentMailboxes', 'exchangeAuditors', 'exchangeControls', 'auditLog', 'webhookDeliveries', 'clientAccess', 'hrFileAccess', 'hrJoiners', 'payClaims', 'brandNew', 'brandNewLines',
  ]
  expect(internal.filter((t) => names.includes(t))).toEqual([])
  const seen = markers(files)
  for (const field of ['clients.notes', 'clients.settings', 'partners.notes', 'partners.opinion', 'taxAssessments.note', 'taxReturns.note', 'bankPayments.note', 'hrAbsences.illness', 'loans.notes', 'approvals.ref']) expect([field, seen.has(field)]).toEqual([field, false])
  expect(strFromU8(files['felder.csv']!)).not.toMatch(/brandNew|businessPlans|opinion|notes/)
})

test('the part for another firm holds the client\'s own fields and nothing else, in all tables there are', async () => {
  const files = await read(all)
  expect(lines(files).map(([t]) => t).filter((t) => !moveTables[t])).toEqual([])
  const allowed = new Set(Object.entries(moveTables).flatMap(([t, o]) => o.columns.map((c) => `${t}.${c}`)))
  const found = secrets([...lines(files).map(([, text]) => text), strFromU8(files['einlesen/inhalt.json']!)])
  expect([...found].filter((m) => !allowed.has(m))).toEqual([])
  expect([...found]).toEqual(expect.arrayContaining(['entries.hash', 'postings.account', 'partners.name', 'assets.name', 'payslips.data', 'shareholders.name', 'loans.lender', 'filings.xml', 'opItems.account']))
  for (const field of ['clients.notes', 'clients.settings', 'partners.notes', 'partners.opinion', 'taxReturns.note', 'taxAssessments.note', 'bankPayments.note', 'loans.notes', 'hrAbsences.illness', 'filings.envelope', 'bankTransactions.note', 'payClaims.notes']) expect([field, found.has(field)]).toEqual([field, false])
  // How much the firm has kept is not said either.
  expect(JSON.parse(strFromU8(files['einlesen/inhalt.json']!))).toMatchObject({ by: 'client', left: {}, limited: 0, without: [] })
})

test('drafts, letters and identity papers of the firm are not among the files', async () => {
  const names = (files: Files) => Object.keys(files).filter((n) => n.startsWith('belege/')).map((n) => n.replace(/^.*\/\d+-/, '')).sort()
  expect(names(await read(all))).toEqual(['Eingangsrechnung.pdf', 'Lohnjournal.pdf'])
  expect(csvs(await read(all)).find(([n]) => n === 'documents')![1]).not.toMatch(/Ausweiskopie|Entwurf|Gutachten|Schriftsatz|Interner/)
  expect(names(await read(books))).toEqual([])
})

test('every area needs its own right', async () => {
  const names = csvs(await read(books)).map(([n]) => n).filter((n) => n !== 'personen')
  expect([...new Set(names.map((n) => outsideTables[n]!.area))].sort()).toEqual(['rewe', 'stammdaten'])
  expect(names).not.toContain('approvals')
  const moving = lines(await read(books)).map(([t]) => t)
  expect([...new Set(moving.map((t) => moveTables[t]!.area))].sort()).toEqual(['rewe', 'stammdaten'])
  expect(JSON.parse(strFromU8((await read(books))['einlesen/inhalt.json']!)).without.sort()).toEqual(['abschluss', 'auftrag', 'bank', 'belege', 'lohn', 'steuern'])
  // Wages show up among the payments only with the payroll right.
  w.db.run("UPDATE bankPayments SET purpose = 'salary'")
  const bank = await person(w, { email: 'bea@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', bank: 'read' } }] })
  expect(csvs(await read(bank)).map(([n]) => n)).not.toContain('bankPayments')
  expect(lines(await read(bank)).find(([t]) => t === 'bankPayments')![1].split('\n')).toHaveLength(1)
  expect(csvs(await read(all)).map(([n]) => n)).toContain('bankPayments')
  // § 840 ZPO: a garnishment is paid to a stranger, and its text names the employee.
  const rows = async (purpose: string, ref: string | null) => {
    w.db.run('UPDATE bankPayments SET purpose = ?, ref = ?', [purpose, ref])
    return csvs(await read(bank)).some(([n]) => n === 'bankPayments')
  }
  expect(await rows('other', 'payroll:4:to:7:1')).toBe(false)
  expect(await rows('supplier', null)).toBe(true)
  // The wage tax of all together says nothing about one person.
  expect(await rows('tax', 'payroll:4:lst:2026-03')).toBe(true)
})

test('the firm still gets every table', async () => {
  const names = new Set(csvs(await read(w)).map(([n]) => n))
  expect(tables.map((t) => t.table).filter((t) => !names.has(t))).toEqual([])
  expect(names.has('brandNewLines')).toBe(true)
})

test('what is stored encrypted leaves readable only in the part for the import, and never to the client', async () => {
  const [firm, client] = [await read(w), await read(all)]
  for (const place of encrypted) {
    const [table] = place.split('.') as [string]
    expect(strFromU8(firm[`einlesen/${table}.jsonl`]!)).toContain(`geheim:${place}`)
    expect(csvs(firm).find(([n]) => n === table)![1]).toContain('(verschlüsselt)')
    expect(Object.values(client).some((f) => strFromU8(f).includes(`geheim:${place}`))).toBe(false)
  }
})

test('the list names only tables and fields that exist', () => {
  const columns = new Map(tables.map((t) => [t.table, t.columns]))
  expect(Object.entries(outsideTables).flatMap(([t, o]) => o.columns.split(' ').filter((c) => !columns.get(t)?.includes(c)).map((c) => `${t}.${c}`))).toEqual([])
})

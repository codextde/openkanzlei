import { beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrate } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { modules } from '../../src/server/modules/index.ts'
import { columns, emptied, encrypted, left, plain, refs, shared, taken, texts, unique } from '../../src/server/modules/system/importRules.ts'
import { columnsOf, targetOf } from '../../src/server/modules/system/importRows.ts'
import { clientTables } from '../../src/server/modules/system/scope.ts'

let db: Db
beforeAll(() => {
  db = new Db(':memory:')
  migrate(db, modules)
})

/** Tables with data of a client that importRules.ts says nothing about. */
const undecided = async (on: Db) => (await clientTables(on)).map((t) => t.table).filter((t) => !taken.has(t) && !(t in left))

const looksLikeReference = { INTEGER: /(Id|Ref|Of)$|^(ref|last|by)$|[a-z](By|User|Person)$/, TEXT: /(Ids|Ref)$|^(ref|people)$/, REAL: /$^/ }
/** Columns by whose name one would expect an id, and that no rule follows. */
const unfollowed = (on: Db) =>
  [...taken].flatMap((table) =>
    columnsOf(on, table)
      .filter((c) => looksLikeReference[c.type].test(c.name) && !targetOf(table, c))
      .map((c) => `${table}.${c.name}`)
      .filter((place) => !(place in columns) && !(place in texts) && !plain.has(place) && !(place.split('.')[1]! in refs)),
  )

test('every table with data of a client is decided: it comes along, or it stays for a reason', async () => {
  expect(await undecided(db), 'Neue Tabelle: bitte in src/server/modules/system/importRules.ts unter taken oder left aufnehmen').toEqual([])
  expect([...taken].filter((t) => t in left)).toEqual([])
})

test('a new table, a new reference and a new text with an id are noticed', async () => {
  const other = new Db(':memory:')
  migrate(other, modules)
  other.raw.run('CREATE TABLE brandNew (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL)')
  other.raw.run('CREATE TABLE brandNewLines (id INTEGER PRIMARY KEY, brandNewId INTEGER NOT NULL REFERENCES brandNew(id))')
  other.raw.run('ALTER TABLE partners ADD COLUMN mentorId INTEGER')
  other.raw.run('ALTER TABLE partners ADD COLUMN newRef TEXT')
  expect(await undecided(other)).toEqual(['brandNew', 'brandNewLines'])
  expect(unfollowed(other)).toEqual(['partners.mentorId', 'partners.newRef'])
})

test('the rules name only what exists', async () => {
  const known = new Map((await clientTables(db)).map((t) => [t.table, t.columns]))
  const all = new Set(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name))
  expect([...taken, ...Object.keys(left)].filter((t) => !known.has(t))).toEqual([])
  const places = [...Object.keys(columns), ...Object.keys(texts), ...plain, ...emptied, ...unique, ...encrypted].map((p) => p.split(':')[0]!)
  expect(places.filter((p) => !known.get(p.split('.')[0]!)?.includes(p.split('.')[1]!))).toEqual([])
  const targets = [...Object.values(refs), ...Object.values(columns).filter((r) => typeof r === 'string'), ...Object.values(texts).flat().flatMap((t) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)), ...Object.keys(shared)]
  expect([...new Set(targets)].filter((t) => !all.has(t))).toEqual([])
})

test('every column that looks like a reference is followed', () => {
  expect(unfollowed(db), 'Neue Spalte mit einem Verweis: bitte in src/server/modules/system/importRules.ts unter refs, columns, texts oder plain aufnehmen').toEqual([])
})

test('nothing that comes along needs a row that stays', () => {
  const needs = [...taken].flatMap((table) => columnsOf(db, table).filter((c) => c.required && c.parent && !taken.has(c.parent) && !(c.parent in shared)).map((c) => `${table}.${c.name} > ${c.parent}`))
  expect(needs).toEqual([])
})

test('what must be unique in the whole installation is made unique', () => {
  const alone = [...taken].flatMap((table) =>
    db.all<{ name: string; origin: string }>(`SELECT name, origin FROM pragma_index_list(?) WHERE "unique" = 1`, [table]).flatMap(({ name }) => {
      const names = db.all<{ name: string | null }>('SELECT name FROM pragma_index_info(?)', [name]).map((c) => c.name)
      const followed = columnsOf(db, table).filter((c) => targetOf(table, c)).map((c) => c.name)
      return names.some((n) => n && followed.includes(n)) ? [] : [`${table}.${names.join('+')}`]
    }),
  )
  expect(alone.filter((p) => !unique.includes(p) && !p.startsWith('clients.')).sort()).toEqual([])
})

test('every text made of a word and an id has a rule', () => {
  const folder = join(import.meta.dir, '../../src/server/modules')
  const found = new Set<string>()
  for (const file of readdirSync(folder, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts') || file.startsWith('system/import')) continue
    // Only where the text is stored: ref: `word:${id}`, origin: `word:${id}`.
    for (const [, word] of readFileSync(join(folder, file), 'utf8').matchAll(/\b(?:ref|releaseRef|origin|link)\s*[:=]\s*`([a-zA-Z/:]+)\$\{/g)) found.add(word!)
  }
  // Deadlines and letters of the firm itself; they belong to no client.
  for (const word of ['gwg:analysis:', 'gwg:safeguard:', 'quality:inspection:', 'qualification:']) found.delete(word)
  // A start without its colon or slash, such as the p of 'p{clients}/*', would let any word pass.
  const starts = Object.values(texts).flat().map((t) => t.split(/[{*]/)[0]!).filter((s) => /[:/]$/.test(s))
  expect([...found].filter((word) => !starts.some((s) => s && (word.startsWith(s) || s.startsWith(word)))).sort()).toEqual([])
})

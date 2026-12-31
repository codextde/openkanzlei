import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrate } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { modules } from '../../src/server/modules/index.ts'
import { shared, taken } from '../../src/server/modules/system/importRules.ts'
import { columnsOf } from '../../src/server/modules/system/importRows.ts'
import { noJson, shapes } from '../../src/server/modules/system/shapes/index.ts'

setDefaultTimeout(180_000)
const folder = join(import.meta.dir, '../../src/server/modules')
/** Names the program writes with JSON.stringify or reads with json(), JSON.parse(), stored() or readStored(). */
const names = new Set<string>()
/** Read as text nearly everywhere; a new column with JSON by such a name is found by its default or in the demo (importDemo.test.ts). */
const words = new Set(['answer', 'basis', 'body', 'key', 'notes', 'result', 'status', 'text'])
/** What an export may bring; the accounts of a chart of the firm come with it. */
const tables = [...taken, ...Object.keys(shared), 'ownChartAccounts']
let db: Db
beforeAll(() => {
  db = new Db(':memory:')
  migrate(db, modules)
  const written = /\b(\w+): (?:[\w.!]+(?:\([^()]*\))? (?:&&|\?\?) |[^,{}()\n]*\? )?JSON\.stringify\(/g
  const read = /(?:\bjson(?:<[^()\n]*?>)?|JSON\.parse|\breadStored\(\w+,|\bstored\((?:[^()]|\([^()]*\))*?,)\(?\s*(?:String\()?(?:\w+[!?]?\.)+(\w+)/g
  for (const file of readdirSync(folder, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts')) continue
    const code = readFileSync(join(folder, file), 'utf8')
    for (const way of [written, read]) for (const [, name] of code.matchAll(way)) if (!words.has(name!)) names.add(name!)
  }
})

/** Columns that hold JSON, by their default or by what the program does with the name, and that nobody has decided about. */
const undecided = (on: Db) =>
  tables.flatMap((table) =>
    columnsOf(on, table)
      .filter((c) => c.type === 'TEXT' && (/^[[{]/.test(c.empty ?? '') || names.has(c.name)))
      .map((c) => `${table}.${c.name}`)
      .filter((place) => !(place in shapes) && !noJson.has(place)),
  )

test('every column with JSON that is read in has a shape', () => {
  expect(undecided(db), 'Neue Spalte mit JSON: bitte in src/server/modules/system/shapes beschreiben, oder in index.ts unter noJson aufnehmen, wenn dort nur Text steht').toEqual([])
})

test('a new column with JSON is noticed, by its default and by its name', () => {
  const other = new Db(':memory:')
  migrate(other, modules)
  other.raw.run("ALTER TABLE partners ADD COLUMN brandNew TEXT NOT NULL DEFAULT '{}'")
  other.raw.run('ALTER TABLE partners ADD COLUMN settings TEXT')
  expect(undecided(other)).toEqual(['partners.brandNew', 'partners.settings'])
})

test('the shapes name only columns that exist and are read in', () => {
  const known = new Set(tables.flatMap((t) => columnsOf(db, t).map((c) => `${t}.${c.name}`)))
  expect([...Object.keys(shapes), ...noJson].filter((p) => !known.has(p))).toEqual([])
  expect([...noJson].filter((p) => p in shapes)).toEqual([])
})

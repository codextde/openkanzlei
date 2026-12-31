import { afterAll, beforeAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { runJob } from '../../src/server/jobs.ts'
import type { Client, Module } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'
import { noteAllDeadlines } from '../../src/server/modules/vat/overview.ts'
import { testClient, type World, world } from '../helpers.ts'

/** Two clients, the settings of the first one broken: no daily job may leave out the second one. */
setDefaultTimeout(180_000)
let w: World
let broken: Client
let fine: Client
const quiet = spyOn(console, 'error').mockImplementation(() => {})
const net = spyOn(globalThis, 'fetch').mockImplementation((async () => {
  throw new Error('no network in a test')
}) as unknown as typeof fetch)
beforeAll(async () => {
  w = await world()
  broken = testClient(w.db, { name: 'Kaputt GmbH' })
  fine = testClient(w.db, { name: 'Heil GmbH' })
  w.db.run("UPDATE clients SET settings = '{' WHERE id = ?", [broken.id])
})
afterAll(() => (quiet.mockRestore(), net.mockRestore(), rmSync(w.db.dir, { recursive: true, force: true })))
const deadlines = (id: number) => w.db.value<number>('SELECT COUNT(*) FROM deadlines WHERE clientId = ?', [id])

test('the VAT deadlines of the others are noted, and the administration hears of the one that is missing', () => {
  expect(() => noteAllDeadlines(w.db)).toThrow('Fristen der Umsatzsteuer: Ein Mandant fehlt')
  expect(deadlines(fine.id)).toBeGreaterThan(0)
  expect(deadlines(broken.id)).toBe(0)
  const notices = () => w.db.all<{ text: string; href: string }>("SELECT text, href FROM notices WHERE title = 'Fristen der Umsatzsteuer: Ein Mandant fehlt'")
  expect(notices()).toEqual([{ text: `Kaputt GmbH (${broken.number}): Nicht lesbar: Einstellungen von Kaputt GmbH (${broken.number}). Ohne diesen Eintrag geht es hier nicht weiter. Eine ältere Datensicherung kann ihn noch enthalten.`, href: '/verwaltung/status' }])
  // The job runs twice a day: the same again only after a week.
  expect(() => noteAllDeadlines(w.db)).toThrow()
  expect(notices()).toHaveLength(1)
})
test('no job at all ends at the broken client without a word about who it is', async () => {
  for (const [name, m] of Object.entries(modules as Record<string, Module>)) {
    for (const job of m.jobs ?? []) {
      const error = await runJob(w.db, { ...job, key: `job.${name}.${job.name}` })
      if (error) expect(`${name}.${job.name}: ${error}`).toContain(`Kaputt GmbH (${broken.number}): Nicht lesbar`)
    }
  }
})

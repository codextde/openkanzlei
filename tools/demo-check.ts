// bun run demo:check [YYYY-MM-DD …] [--every=days]: builds the demo as if it were each of these days and names the modules that fail.
// Without dates: the awkward days of the next twelve months and the next leap day; --every=7 takes one day a week for a year.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDays, today, year } from '../src/core/dates.ts'
import { migrate } from '../src/server/app.ts'
import { Db } from '../src/server/db.ts'
import { demoClient, seedDemo } from '../src/server/demo.ts'
import type { Module } from '../src/server/module.ts'
import { modules } from '../src/server/modules/index.ts'

/** Runs in a process of its own, whose clock tools/clock.ts has set. */
async function build(): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'data-demo-check-'))
  const db = new Db(dir)
  const failed: string[] = []
  // One module that fails does not hide the next one.
  const tolerant = (name: string, demo: Module['demo']): Module['demo'] =>
    demo && (async (db) => {
      try {
        await demo(db)
      } catch (error) {
        const { message, stack } = error as Error
        failed.push([`${name}: ${message}`, ...(stack ?? '').split('\n').filter((l) => l.includes('/src/server/modules/')).slice(0, 4).map((l) => `    ${l.trim()}`)].join('\n'))
      }
    })
  const each = Object.entries(modules as Record<string, Module>).map(([name, m]): [string, Module] => [name, { ...m, demo: tolerant(name, m.demo), demoLast: tolerant(name, m.demoLast) }])
  try {
    migrate(db, modules)
    await seedDemo(db, Object.fromEntries(each))
    if (!db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ? AND date > ?', [demoClient(db, 'brandt').id, addDays(today(), -75)])) failed.push('Die Tischlerei hat in den letzten 75 Tagen keine Buchungen, die Startseite wäre leer.')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return failed
}

if (process.env.NOW) {
  const failed = await build()
  for (const line of failed) console.log(line)
  process.exit(failed.length ? 1 : 0)
}

const args = process.argv.slice(2)
const every = Number(args.find((a) => a.startsWith('--every='))?.slice(8))
const next = year(today()) + 1
const leap = Math.ceil(next / 4) * 4
const days = args.filter((a) => !a.startsWith('--'))
if (every) for (let d = today(); d <= addDays(today(), 365); d = addDays(d, every)) days.push(d)
if (days.length === 0) days.push(`${next}-01-01`, `${next}-01-02`, `${next}-01-31`, `${next}-02-15`, `${next}-03-01`, `${next}-03-31`, `${next}-07-01`, `${next}-12-31`, `${leap}-02-29`)

let bad = 0
const work = async () => {
  for (let day = days.shift(); day; day = days.shift()) {
    const child = Bun.spawn(['bun', '--preload', './tools/clock.ts', import.meta.path], { cwd: join(import.meta.dir, '..'), env: { ...process.env, NOW: day }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code) bad++
    console.log(code ? `${day} fehlgeschlagen\n${(out + err).trim()}` : `${day} in Ordnung`)
  }
}
await Promise.all([work(), work(), work()])
if (bad) console.log(`${bad} Tage ohne fertige Demo.`)
process.exit(bad ? 1 : 0)

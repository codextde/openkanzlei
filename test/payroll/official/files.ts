/** Files for the official check programs, see docs/research/lohn.md 5.3. bun test/payroll/official/files.ts <new folder>
    Everything the demo could have sent, one file per office and month. The ITSG gives out product and version numbers after its test: made-up ones stand in here. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { addMonths, localTime, startOfMonth, today, year } from '../../../src/core/dates.ts'
import { withApproval } from '../../../src/core/payroll/transport/procedures.ts'
import { migrate } from '../../../src/server/app.ts'
import { Db } from '../../../src/server/db.ts'
import { seedDemo } from '../../../src/server/demo.ts'
import type { Client } from '../../../src/server/module.ts'
import type { FiscalYear } from '../../../src/server/modules/clients/index.ts'
import { modules } from '../../../src/server/modules/index.ts'
import { wagesFiles } from '../../../src/server/modules/payroll/eubp.ts'
import { booksFiles } from '../../../src/server/modules/payroll/eubpBooks.ts'
import { svGroups, svItems } from '../../../src/server/modules/payroll/svFiles.ts'

export const withNumbers = (text: string): string => withApproval(text, { product: '1234567', modification: '87654321' })

if (import.meta.main) {
  const out = resolve(process.argv[2]!)
  mkdirSync(out)
  const dir = mkdtempSync(join(tmpdir(), 'data-svcheck-'))
  const db = new Db(dir)
  migrate(db, modules)
  await seedDemo(db, modules)
  // Reported long ago in the demo: open again.
  db.run("UPDATE payNotices SET state = 'open', submittedAt = NULL")
  db.run("UPDATE payRequests SET state = 'open', submittedAt = NULL")
  db.run("UPDATE payPensionNotices SET state = 'open', submittedAt = NULL WHERE cancels IS NULL")
  db.run('UPDATE payStatements SET submittedAt = NULL')
  db.run('DELETE FROM payShortTimeClaims')
  const created = localTime()
  const months = Array.from({ length: 13 }, (_, i) => addMonths(startOfMonth(today()), i - 12).slice(0, 7))
  const seen = new Set<string>()
  const count: Record<string, number> = {}
  const save = (kind: string, name: string, text: string, own: unknown[]) => {
    count[kind] = (count[kind] ?? 0) + 1
    writeFileSync(join(out, `${kind}-${name}.txt`), Buffer.from(withNumbers(text), 'latin1'))
    for (const f of own) console.log(kind, name, JSON.stringify(f))
  }
  for (const client of db.all<Client>('SELECT * FROM clients WHERE id IN (SELECT DISTINCT clientId FROM payRuns)')) {
    for (const month of months) {
      const items = svItems(db, client, month, created).filter((i) => !seen.has(i.id) && seen.add(i.id))
      for (const i of items) if (i.gaps.length) console.log('gap', client.number, i.procedure, i.title, i.gaps.join('; '))
      svGroups(db, client, items, created).forEach((g, n) => save(g.procedure, `${client.number}-${month}-${n}`, g.text, g.findings))
    }
    const results = { wages: wagesFiles(db, client, `${year(today())}-01`, today().slice(0, 7)), books: booksFiles(db, client, db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? ORDER BY start DESC LIMIT 1', [client.id, today()])) }
    for (const [name, r] of Object.entries(results)) r.files.forEach((f, n) => save('eubp', `${client.number}-${name}-${n}`, f.text, f.findings))
  }
  db.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(JSON.stringify(count))
}

/** Files for the official check programs, see docs/research/lohn.md 5.3. bun test/payroll/official/files.ts <new folder>
    Everything the demo could have sent, one file per office and month. The ITSG gives out product and version numbers after its test: made-up ones stand in here. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { addMonths, localTime, startOfMonth, today, year } from '../../../src/core/dates.ts'
import { layoutOf, needsTest } from '../../../src/core/payroll/svRecords.ts'
import { migrate } from '../../../src/server/app.ts'
import { Db } from '../../../src/server/db.ts'
import { seedDemo } from '../../../src/server/demo.ts'
import type { Client } from '../../../src/server/module.ts'
import type { FiscalYear } from '../../../src/server/modules/clients/index.ts'
import { modules } from '../../../src/server/modules/index.ts'
import { saveClientSetting } from '../../../src/server/modules/clients/index.ts'
import { svFileSettings } from '../../../src/server/modules/payroll/settings.ts'
import { booksFile, wagesFiles } from '../../../src/server/modules/payroll/eubp.ts'
import { svGroups, svItems } from '../../../src/server/modules/payroll/svFiles.ts'

const numbers = (field: string) => (/^prod/.test(field) ? '1234567' : '87654321')
/** The numbers written into a finished file: at their positions, or behind the moment of creation. */
export function withNumbers(text: string): string {
  if (/Anforderung_eAU_AG|KugAntraege/.test(text)) return text.replace(/(<Kommunikationsdaten>)(?=[^]*KugAntraege)/, '$1<Prod_ID>1234567</Prod_ID><Mod_ID>87654321</Mod_ID>').replace(/(<(\w+:)Datum_Erstellung>[^<]*<\/\2Datum_Erstellung>)(?=\s*<\2Datensatz_ID>)/g, '$1<$2Prod_ID>1234567</$2Prod_ID><$2Mod_ID>87654321</$2Mod_ID>')
  if (text.startsWith('<')) return text.replace(/<((?:\w+:)?)Datum_Erstellung>([^<]*)<\/\1Datum_Erstellung>(?=\s*<\1(?:Datensatz_I|Abrechnungsprogramm))/g, (all, p: string) => `${all}<${p}Produkt_Identifier>1234567</${p}Produkt_Identifier><${p}Modifikations_Identifier>87654321</${p}Modifikations_Identifier>`)
  const mark = text.slice(4, 9).trim()
  return text.split('\n').map((line) => {
    let at = 0
    for (const f of layoutOf(line.slice(0, 4), mark) ?? []) {
      if (needsTest({ field: f.name.toUpperCase() })) line = line.slice(0, at) + numbers(f.name.toLowerCase()).padEnd(f.length).slice(0, f.length) + line.slice(at + f.length)
      at += f.length
    }
    return line
  }).join('\n')
}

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
  // The DVKA tells its number to those who apply; this one only has a right check digit.
  for (const c of db.all<Client>(`SELECT * FROM clients WHERE json_extract(settings, '$.svFiles') IS NOT NULL`)) saveClientSetting(db, c.id, 'svFiles', { ...svFileSettings(c), dvka: 'A1234564' })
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
    const results = { wages: wagesFiles(db, client, `${year(today())}-01`, today().slice(0, 7)), books: booksFile(db, client, db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? ORDER BY start DESC', [client.id, today()])[0]!) }
    for (const [name, r] of Object.entries(results)) r.files.forEach((f, n) => save('eubp', `${client.number}-${name}-${n}`, f.text, f.findings))
  }
  db.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(JSON.stringify(count))
}

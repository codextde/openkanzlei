// bun src/server/modules/system/restore.ts <archive> <empty folder>: brings back a backup. The password comes from BACKUP_PASSWORD or is asked for.
import { existsSync, readFileSync } from 'node:fs'
import { restore } from './backup.ts'

const [archive, dir] = process.argv.slice(2)
if (!archive || !dir) {
  console.error('Aufruf: bun src/server/modules/system/restore.ts <Sicherung.tar.gz.enc> <leerer Ordner>')
  process.exit(2)
}
const password = process.env.BACKUP_PASSWORD ?? prompt('Passwort der Sicherung:') ?? ''
const mac = existsSync(`${archive}.mac`) ? readFileSync(`${archive}.mac`, 'utf8').trim() : undefined
try {
  const report = await restore(archive, password, dir, mac)
  console.log(`Stand ${report.at}: ${report.tables} Tabellen, ${report.rows} Zeilen, ${report.documents} Belege.`)
  for (const problem of report.problems) console.error(`Problem: ${problem}`)
  console.log(report.ok ? `Alles geprüft. Start: DATA_DIR=${dir} bun run start` : 'Die Daten sind ausgepackt, aber nicht vollständig in Ordnung.')
  process.exit(report.ok ? 0 : 1)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

import { formatDate, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, areas } from '../../module.ts'
import { assessmentKinds } from '../taxes/states.ts'
import { type Cell, type Column, type Row, wrongRow } from './importRows.ts'
import { moveTables } from './moveTables.ts'
import { cutValue } from './moves.ts'
import type { Manifest } from './transfer.ts'

/** Exports made by the client itself: they hold only what is the client's, so nothing else is read from them. */

export function refuseForeign(manifest: Manifest): void {
  const table = Object.keys(manifest.tables).find((t) => !moveTables[t])
  if (table) throw new AppError(`Im Auszug steht die Tabelle „${table}“, die ein Mandant nicht mitnehmen kann. Es wird nichts eingelesen.`, 'file')
}

export const ownColumns = (table: string, columns: Column[]): Column[] => columns.filter((c) => c.name === 'clientId' || moveTables[table]?.columns.includes(c.name))

/** Settings and fields that a client cannot set are dropped, and a payment has to be approved here again. */
export function ownRow(table: string, row: Row, n: number): Row {
  const cut = (column: string, value: Cell) => {
    try {
      return cutValue(`${table}.${column}`, value)
    } catch {
      throw wrongRow(table, row, n, `ist „${column}“ unlesbar`)
    }
  }
  const next = Object.fromEntries(Object.entries(row).map(([column, value]) => [column, cut(column, value)]))
  return table === 'bankPayments' && next.status === 'approved' ? { ...next, status: 'open', approvedAt: null } : next
}

/** Deadlines stay with the old firm, but the periods for objections go on. */
function runningObjections(db: Db, clientId: number): string[] {
  const rows = db.all<{ kind: string; name: string; until: string }>(
    `SELECT 'tax' AS kind, kind || ' ' || year AS name, objectionEnd AS until FROM taxAssessments WHERE clientId = $id AND status = 'open' AND objectionEnd >= $day
     UNION ALL SELECT 'filing', f.title, a.objectionEnd FROM filingAssessments a JOIN filings f ON f.id = a.filingId WHERE a.clientId = $id AND a.status = 'open' AND a.objectionEnd >= $day
     UNION ALL SELECT 'land', 'Grundsteuer ' || p.name || ' ' || n.year, n.objectionEnd FROM landNotices n JOIN landProperties p ON p.id = n.propertyId WHERE p.clientId = $id AND n.status = 'open' AND n.objectionEnd >= $day
     ORDER BY until`,
    { id: clientId, day: today() },
  )
  return rows.map((r) => `${r.kind === 'tax' ? r.name.replace(/^\w+/, (k) => assessmentKinds[k as keyof typeof assessmentKinds] ?? k) : r.name} bis ${formatDate(r.until)}`)
}

/** What to know before the client is taken over from its own export. */
export function ownHints(db: Db, clientId: number, manifest: Manifest): string[] {
  const running = runningObjections(db, clientId)
  return [
    ...(manifest.without.length ? [`Die Person, die den Auszug geladen hat, durfte im Portal nicht alles lesen. Es fehlt: ${manifest.without.map((a) => areas[a]).join(', ')}.`] : []),
    'Von den Dokumenten sind die dabei, die der Mandant im Portal sehen darf, dazu Bescheide, abgegebene Meldungen und Verträge zu Darlehen, Leasing und Anlagen.',
    `Das Fristenbuch der bisherigen Kanzlei ist nicht dabei. ${running.length ? `Einspruchsfristen laufen für: ${running.join('; ')}. Bitte gleich eintragen.` : 'Bitte offene Fristen selbst eintragen.'}`,
  ]
}

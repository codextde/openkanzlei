import { formatDate } from '../../../core/dates.ts'
import { proofQuery, proofRecord, type ProofSource } from '../../../core/payroll/payProof.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import { proofReceiver } from '../../../core/payroll/svRulesProof.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { accountOfRow, contentOf, gapsOfRow, lastAnswer, proofRows, proofTitle, refreshProofs, type StoredProof } from './accidentLog.ts'
import type { SvItem } from './svFiles.ts'

/** Queries for the classes of a year and Lohnnachweise that are open: in December and by 16 February, after the end of the firm, a change of the carrier or an insolvency, and after corrections. */
export function proofItems(db: Db, client: Client, _month: string, x: SvFrame, id: (key: string, year: number) => string): SvItem[] {
  db.tx(() => refreshProofs(db, client))
  const rows = proofRows(db, client.id)
  const queryOf = (r: StoredProof) => rows.find((q) => q.kind === 'query' && q.cancels === null && q.year === r.year && q.office === r.office && q.firm === r.firm)
  return rows.filter((r) => r.state === 'open' || r.change !== null).reverse().map((r): SvItem => {
    const own = id(r.key, r.year)
    const before = r.cancels ? rows.find((o) => o.id === r.cancels)! : null
    const query = r.kind === 'query' ? (before ?? r) : queryOf(r)
    const source: ProofSource = {
      id: own, year: r.year, accident: { office: r.office, firm: r.firm, pin: accountOfRow(client, r)?.pin ?? '' }, process: id((query?.key ?? 'query').replace('query', 'process'), r.year), cancels: before !== null,
      // The withdrawal of a query repeats it: with the number that was known then.
      number: lastAnswer(rows, r, r.kind === 'query' && before ? r.year - 1 : r.year)?.number ?? null,
    }
    const content = r.kind === 'proof' ? contentOf(r) : null
    return {
      id: own, about: { what: 'accident', key: r.key, month: String(r.year), ...(before ? { of: id(before.key, r.year), cancels: true } : {}) }, receiver: proofReceiver, who: client.name, gaps: r.change === null ? gapsOfRow(client, r) : ['Ihre Entscheidung: Der Lohn hat sich nach der Abgabe geändert (Seite Jahreswechsel)'],
      procedure: content ? 'accidentProof' : 'accidentQuery', title: content && !before ? `${proofTitle(r)}, ${formatDate(content.from)} bis ${formatDate(content.to)}` : proofTitle(r),
      record: content ? proofRecord(x, { ...content, ...source }) : proofQuery(x, source),
    }
  })
}

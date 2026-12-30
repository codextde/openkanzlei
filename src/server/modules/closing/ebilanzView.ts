import { allowed, standards } from '../../../core/closing/ebilanz/model.ts'
import type { Position, StatementId } from '../../../core/closing/ebilanz/taxonomy.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { type Cents, formatCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, reportPdf } from '../../pdf.ts'
import type { FiscalYear } from '../clients/index.ts'
import { approvalRef, getFiling, isFiled } from '../elster/service.ts'
import { saveDocument } from '../files/service.ts'
import { requestApproval } from '../portal/service.ts'
import { type EbilanzReport, ebilanzOf, fileEbilanz } from './ebilanz.ts'
import { logClosing } from './store.ts'

export const statementNames: Partial<Record<StatementId, string>> = { bs: 'Bilanz', is: 'Gewinn- und Verlustrechnung', incomeUse: 'Ergebnisverwendung', fpl: 'Steuerliche Gewinnermittlung', fplgm: 'Steuerliche Gewinnermittlung der Mitunternehmerschaft', bvv: 'Betriebsvermögensvergleich', hbst: 'Überleitungsrechnung' }

export interface TreeRow {
  id: string
  label: string
  statement: StatementId
  depth: number
  /** null: required, but not derivable (NIL). */
  amount: Cents | null
  must: boolean
  sum: boolean
  accounts: { nr: string | null; name: string; amount: Cents }[]
}
/** Everything the report contains, as a tree in the order of the taxonomy. */
export function treeOf({ report, taxonomy }: EbilanzReport): TreeRow[] {
  const byId = new Map(taxonomy.positions.map((p) => [p.id, p]))
  const shown = new Set([...report.values.keys(), ...report.nil])
  const parents = new Set([...shown].map((id) => byId.get(id)?.parent))
  const depth = (p: Position): number => {
    const parent = p.parent ? byId.get(p.parent) : undefined
    return parent ? depth(parent) + (shown.has(parent.id) ? 1 : 0) : 0
  }
  const proofs = Map.groupBy(report.proofs, (p) => p.element)
  return taxonomy.positions.filter((p) => p.statement !== 'gcd' && shown.has(p.id)).map((p) => ({
    id: p.id, label: p.label, statement: p.statement, depth: depth(p), amount: report.values.get(p.id) ?? null, must: Boolean(p.must), sum: parents.has(p.id), accounts: (proofs.get(p.id) ?? []).map(({ nr, name, amount }) => ({ nr, name, amount })),
  }))
}

/** Positions an account may be put on by hand. */
export function targets({ report, taxonomy }: EbilanzReport, query: string): { id: string; label: string; path: string }[] {
  const byId = new Map(taxonomy.positions.map((p) => [p.id, p]))
  const usable = (p: Position) => (p.statement === 'bs' || p.statement === 'is') && p.type === 'monetary' && allowed(p, report.form, report.standard)
  const split = new Set(taxonomy.positions.filter((p) => p.calc && usable(p)).map((p) => p.parent))
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const path = (p: Position): string => {
    const names: string[] = []
    for (let up = p.parent ? byId.get(p.parent) : undefined; up; up = up.parent ? byId.get(up.parent) : undefined) names.unshift(up.label)
    return names.slice(-2).join(' › ')
  }
  return taxonomy.positions.filter((p) => p.calc && usable(p) && !split.has(p.id) && words.every((w) => `${p.label} ${p.id}`.toLowerCase().includes(w))).slice(0, 40).map((p) => ({ id: p.id, label: p.label, path: path(p) }))
}

export function ebilanzPdf(db: Db, client: Client, fy: FiscalYear, note: string, r = ebilanzOf(db, client, fy), title = `E-Bilanz ${fy.name}`): Promise<Uint8Array> {
  const groups = Map.groupBy(treeOf(r), (row) => row.statement)
  const { master: m } = r
  const facts: [string, string][] = [['Unternehmen', `${m.name}, ${m.legal.label}`], ...(m.partnership ? [['Gehört zu', `${m.partnership.name}, ${m.partnership.taxNumber}`] as [string, string]] : []), ['Anschrift', `${m.street} ${m.houseNo}, ${m.zip} ${m.city}`], ['Steuernummer', m.taxNumber], ['Finanzamt', m.taxOffice], ['Bilanzart', standards[r.standard]], ['Status', r.choices.final ? 'endgültig' : 'vorläufig'], ['Taxonomie', r.taxonomy.version]]
  const quiet = { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 1.2, paddingBottom: () => 1.2 }
  return reportPdf(db, client, {
    title, subtitle: note,
    content: [
      { table: { widths: [90, '*'], body: facts.map(([k, v]) => [{ text: k, style: 'muted' }, v]) }, layout: quiet, margin: [0, 0, 0, 10] },
      ...[...groups].map(([statement, rows]) => ({
        margin: [0, 0, 0, 12] as [number, number, number, number], layout: quiet, fontSize: 8,
        table: {
          headerRows: 1, dontBreakRows: true, widths: ['*', 80],
          body: [
            [{ text: statementNames[statement] ?? statement, bold: true, fontSize: 11, margin: [0, 6, 0, 3] as [number, number, number, number] }, { text: 'EUR', style: 'th', alignment: 'right' as const, margin: [0, 9, 0, 0] as [number, number, number, number] }],
            ...rows.flatMap((row) => [
              [{ text: row.label, bold: row.sum, margin: [Math.min(row.depth, 8) * 8, 0, 0, 0] as [number, number, number, number] }, row.amount === null ? { text: 'ohne Wert', alignment: 'right' as const, color: ink.muted } : moneyCell(row.amount, { bold: row.sum })],
              ...row.accounts.map((a) => [{ text: `${a.nr ?? ''} ${a.name}`.trim(), color: ink.muted, fontSize: 7, margin: [Math.min(row.depth, 8) * 8 + 10, 0, 0, 0] as [number, number, number, number] }, { text: formatCents(a.amount), alignment: 'right' as const, color: ink.muted, fontSize: 7 }]),
            ]),
          ],
        },
      })),
    ],
  })
}

/** Files the current figures and asks the client to release them (§ 87d Abs. 3 AO). */
export async function askForEbilanz(db: Db, client: Client, fy: FiscalYear, message: string | null, userId: number | null): Promise<number> {
  const bytes = await ebilanzPdf(db, client, fy, `Zur Freigabe, Stand ${formatDate(today())}, noch nicht übermittelt`)
  return db.tx(() => {
    const filingId = fileEbilanz(db, client, fy, userId)
    const filing = getFiling(db, client.id, filingId)
    if (isFiled(filing.status) || filing.status === 'sent') throw new AppError('Die E-Bilanz ist schon übermittelt.')
    const documentId = saveDocument(db, { clientId: client.id, name: `E-Bilanz ${fy.name} ${client.name}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: `E-Bilanz ${fy.name} (Entwurf)`, date: fy.end, source: 'closing', userId })
    const id = requestApproval(db, { clientId: client.id, ref: approvalRef(filingId), title: `E-Bilanz ${fy.name}`, message: message || filing.summary.map(([k, v]) => `${k}: ${v}`).join('\n'), documentId, area: 'abschluss', userId })
    logClosing(db, fy, userId, 'ebilanzAsked')
    return id
  })
}

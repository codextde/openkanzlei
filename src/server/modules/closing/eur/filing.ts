import { formatDate, today } from '../../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../../core/money.ts'
import { el, xml, type XmlNode } from '../../../../core/xml.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { approveFiling, fileByHand } from '../../elster/sending.ts'
import { type Filing, filings, isFiled, prepareFiling } from '../../elster/service.ts'
import { saveDocument } from '../../files/service.ts'
import { approvalFor, requestApproval } from '../../portal/service.ts'
import { type AnnexView, entriesXml } from '../../taxes/entries.ts'
import type { FormRow } from './form.ts'
import { type EurReturn, eurReturn } from './return.ts'

const periodOf = (fy: FiscalYear) => fy.end.slice(0, 4)
export const eurApprovalRef = (fy: FiscalYear) => `euer:${fy.id}`
/** The latest filing of the year. */
export const eurFiling = (db: Db, fy: FiscalYear): Filing | null => filings(db, fy.clientId, { type: 'EUER', period: periodOf(fy) })[0] ?? null

export const entryText = (r: FormRow): string => r.text ?? (r.amount === null ? '' : formatCents(r.amount))
/** What has to be typed in: sums too, because the form shows them. */
export const isFilled = (r: FormRow): boolean => Boolean(r.text || r.amount || r.kind === 'sum')

/** Filled lines only, for PDF, CSV and the record of the filing. */
export const filledAnnexes = (r: EurReturn): AnnexView[] =>
  r.annexes.map((a) => ({
    id: a.id, title: a.title,
    sections: a.sections.filter((s) => s.rows.some((row) => row.text || row.amount)).map((s) => ({
      title: s.title,
      rows: s.rows.filter(isFilled).map((row) => ({ label: row.note ? `${row.label} (${row.note})` : row.label, value: row.text ?? row.amount, text: entryText(row), at: { line: String(row.line ?? ''), kz: row.kz }, field: { id: row.id, label: row.label, type: row.text === undefined ? 'money' : 'text' } })),
    })),
  }))

/** The values in plain words. They cannot be sent: the official field codes come only with ERiC, for registered makers. */
function payload(client: Client, r: EurReturn): XmlNode {
  const views = filledAnnexes(r).map((v) => (/^(aveuer|avse|er)/.test(v.id) ? { ...v, sections: v.sections.map((s) => ({ ...s, rows: s.rows.map((row) => ({ ...row, label: `${s.title} ${row.label}` })) })) } : v))
  return el('Erklaerung', { art: `Anlage EÜR ${r.year}` }, el('Steuernummer', null, client.taxNumber), el('Zeitraum', null, r.year), entriesXml(views))
}

export interface EurFilingState {
  id: number
  status: Filing['status']
  sentAt: string | null
  ticket: string | null
  /** The books or entries have changed since. */
  changed: boolean
}
export function eurFilingState(db: Db, client: Client, fy: FiscalYear, r: EurReturn): EurFilingState | null {
  const filing = eurFiling(db, fy)
  return filing && { id: filing.id, status: filing.status, sentAt: filing.sentAt, ticket: filing.ticket, changed: filing.xml !== xml(payload(client, r)) }
}

export interface EurFiled {
  date: string
  ticket: string | null
  /** Somebody has read the hints. */
  confirmed: boolean
}
/** Notes that the return was typed into Mein ELSTER. The figures stay with the filing as they were handed in. */
export function recordEur(db: Db, client: Client, fy: FiscalYear, i: EurFiled, userId: number | null): number {
  return db.tx(() => {
    const r = eurReturn(db, client, fy)
    const errors = r.findings.filter((f) => f.level === 'error')
    if (errors.length) throw new AppError(errors.map((f) => f.text).join(' '))
    if (r.findings.length && !i.confirmed) throw new AppError('Bitte zuerst die Hinweise der Prüfung ansehen und bestätigen.', 'confirmed')
    if (i.date <= fy.end) throw new AppError(`Abgeben lässt sich die Erklärung erst nach dem ${formatDate(fy.end)}.`, 'date')
    const state = eurFilingState(db, client, fy, r)
    const before = state !== null && isFiled(state.status)
    if (before && !state.changed) throw new AppError('Diese Zahlen sind schon abgegeben.')
    const id = prepareFiling(db, {
      clientId: client.id, type: 'EUER', period: periodOf(fy), title: `Anlage EÜR ${r.year}`, version: r.formYear, payload: payload(client, r), corrected: before, userId,
      summary: [
        ['Betriebseinnahmen', formatEuro(r.income)], ['Betriebsausgaben', formatEuro(r.expenses)], ...(r.interest?.joint ? [['Hinzurechnung nach § 4 Abs. 4a EStG', formatEuro(r.interest.joint)] as [string, string]] : []),
        ['Steuerpflichtiger Gewinn', formatEuro(r.taxable)], ...r.partners.map(([label, amount]): [string, string] => [label, formatEuro(amount)]), ['Abgabeweg', 'Mein ELSTER, von Hand eingetragen'],
      ],
    })
    const approval = approvalFor(db, eurApprovalRef(fy))
    if (approval?.status === 'approved') approveFiling(db, client.id, id, `Freigegeben von ${approval.answeredBy}`, userId)
    fileByHand(db, client.id, id, { date: i.date, ticket: i.ticket }, userId)
    return id
  })
}

/** The whole return as a PDF to the client, who releases it in the portal. */
export function askForEur(db: Db, client: Client, fy: FiscalYear, bytes: Uint8Array, message: string | null, userId: number | null): number {
  const title = `Anlage EÜR ${periodOf(fy)}`
  const documentId = saveDocument(db, { clientId: client.id, name: `${title} ${client.name}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: `${title}, Entwurf zur Freigabe`, date: today(), source: 'closing', userId })
  return requestApproval(db, { clientId: client.id, ref: eurApprovalRef(fy), title, message: message ?? undefined, documentId, area: 'steuern', userId })
}

import type { Content, TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, formatMonth, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { attachable, type Claim } from '../../../core/payroll/attach.ts'
import { debtorDue, payoffMonth } from '../../../core/payroll/debtor.ts'
import { claimKinds, fullName } from '../../../core/payroll/record.ts'
import { sumLines } from '../../../core/payroll/slip.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { readDocument } from '../files/service.ts'
import { placeOf } from '../practice/place.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { Case, type ClaimRow, shared } from './compute.ts'
import { addEmployeeDocument, employee, employeeDocument } from './service.ts'

const line = (max = 120) => z.string().trim().max(max).nullable().default(null)
export const zStatement = z.object({
  address: z.object({ name: z.string().trim().min(1, 'Name fehlt').max(120), contact: line(), street: line(), zip: line(12), city: line(80) }),
  /** Month the attachable pay is shown for. */
  month: z.string().regex(/^\d{4}-\d\d$/),
  recognized: z.boolean(),
  /** Why the claim is not recognised, or only in part. */
  reason: line(600),
  /** Claims of other persons that are not in the payroll. */
  others: line(600),
  note: line(600),
})
export type StatementData = z.output<typeof zStatement>
interface Row {
  claimId: number
  state: 'open' | 'sent' | 'waived'
  data: string
  sentAt: string | null
  documentId: number | null
}
type OwnClaim = ClaimRow & { clientId: number }

/** Only garnishments ask for it; assignments and insolvency administrators do not. */
const asks = (kind: Claim['kind']) => kind === 'normal' || kind === 'support'
const ref = (clientId: number, claimId: number) => `debtor:${clientId}:${claimId}`

function claimOf(db: Db, clientId: number, claimId: number): OwnClaim {
  const claim = db.one<OwnClaim>('SELECT * FROM payClaims WHERE id = ? AND clientId = ?', [claimId, clientId])
  if (!claim) throw new AppError('Diese Pfändung gibt es nicht.', undefined, 404)
  if (!asks(claim.kind)) throw new AppError('Eine Erklärung nach § 840 ZPO gibt es nur zu einer Pfändung.')
  return claim
}
const rowOf = (db: Db, claimId: number) => db.one<Row>('SELECT claimId, state, data, sentAt, documentId FROM payDebtorStatements WHERE claimId = ?', [claimId])
const store = (db: Db, clientId: number, claimId: number, row: Partial<Row> & { sentBy?: number }) => {
  db.run('INSERT INTO payDebtorStatements (claimId, clientId) VALUES (?, ?) ON CONFLICT DO NOTHING', [claimId, clientId])
  db.run(`UPDATE payDebtorStatements SET ${Object.keys(row).map((k) => `${k} = $${k}`).join(', ')} WHERE claimId = $claimId`, { ...row, claimId })
}

/** Puts the day into the deadline book, after every change of the garnishment. */
export function planDebtorStatement(db: Db, clientId: number, claimId: number): void {
  const claim = db.one<OwnClaim>('SELECT * FROM payClaims WHERE id = ? AND clientId = ?', [claimId, clientId])
  if (!claim || !asks(claim.kind) || (rowOf(db, claimId)?.state ?? 'open') !== 'open') return finishDeadline(db, ref(clientId, claimId))
  const due = debtorDue(claim.served, placeOf(db, clientId))
  if (due >= today()) setDeadline(db, { clientId, kind: 'payroll', title: `Drittschuldnererklärung ${employee(db, clientId, claim.employeeId).lastName} an ${claim.creditor}`, due, ref: ref(clientId, claimId) })
}

export interface StatementRow {
  claimId: number
  due: string
  state: Row['state']
  sentAt: string | null
  documentId: number | null
}
export const debtorStatements = (db: Db, clientId: number, employeeId: number): StatementRow[] => {
  employee(db, clientId, employeeId)
  const place = placeOf(db, clientId)
  return db
    .all<{ id: number; kind: Claim['kind']; served: string } & Row>('SELECT c.id, c.kind, c.served, s.state, s.sentAt, s.documentId FROM payClaims c LEFT JOIN payDebtorStatements s ON s.claimId = c.id WHERE c.employeeId = ? ORDER BY c.served, c.id', [employeeId])
    .filter((c) => asks(c.kind))
    .map((c) => ({ claimId: c.id, due: debtorDue(c.served, place), state: c.state ?? 'open', sentAt: c.sentAt, documentId: c.documentId }))
}

const other = (c: Claim) => ({ creditor: c.creditor, kind: claimKinds[c.kind], reference: c.reference, served: c.served, open: c.open })
export interface DebtorFigures {
  month: string
  /** Attachable net pay by the net method, and what the table or the court leaves of it. */
  net: number
  limit: number
  /** Goes to creditors with an earlier rank, and what is left for this one. */
  before: number
  amount: number
  open: number | null
  end: string | null
  earlier: ReturnType<typeof other>[]
  assignments: ReturnType<typeof other>[]
}
function figuresOf(db: Db, client: Client, claim: OwnClaim, month: string): DebtorFigures {
  const person = new Case(shared(db, client), employee(db, client.id, claim.employeeId))
  const claims = person.claims(month).sort((a, b) => a.served.localeCompare(b.served) || a.id - b.id)
  const own = claims.find((c) => c.id === claim.id)
  if (!own) throw new AppError(`Im ${formatMonth(month)} läuft diese Pfändung nicht. Bitte einen anderen Monat wählen.`, 'month')
  const slip = person.slip(month)
  const net = slip.attachable ?? 0
  const ahead = claims.slice(0, claims.indexOf(own)).filter((c) => c.open !== 0)
  const paid = (ids: number[]) => sumLines(slip.lines, (l) => l.claimId !== undefined && ids.includes(l.claimId))
  return {
    month, net, limit: own.kind === 'support' && own.exempt !== null ? Math.max(0, net - own.exempt) : attachable(net, own.dependants, month),
    before: paid(ahead.map((c) => c.id)), amount: paid([own.id]), open: own.open,
    end: payoffMonth(claims.filter((c) => c.open !== 0), net, slip.payout + sumLines(slip.lines, (l) => l.claimId !== undefined), month, own.id),
    earlier: ahead.filter((c) => asks(c.kind)).map(other), assignments: claims.filter((c) => !asks(c.kind) && c.open !== 0).map(other),
  }
}

export function debtorStatement(db: Db, clientId: number, claimId: number, month: string | null) {
  const claim = claimOf(db, clientId, claimId)
  const client = getClient(db, clientId)
  const row = rowOf(db, claimId)
  const e = employee(db, clientId, claim.employeeId, '9999-12-31')
  const gone = e.end !== null && e.end < claim.served
  const stored = JSON.parse(row?.data ?? '{}') as Partial<StatementData>
  const data: StatementData = zStatement.parse({
    address: { name: claim.creditor }, month: claim.start.slice(0, 7), recognized: !gone, others: null, note: null,
    reason: gone ? `Das Arbeitsverhältnis ist seit dem ${formatDate(e.end)} beendet. Ansprüche auf Arbeitsentgelt bestehen nicht mehr.` : null, ...stored, ...(month && { month }),
  })
  return {
    claimId, employeeId: e.id, name: fullName(e), creditor: claim.creditor, reference: claim.reference, served: claim.served, due: debtorDue(claim.served, placeOf(db, clientId)), dependants: claim.dependants,
    state: row?.state ?? ('open' as const), sentAt: row?.sentAt ?? null, documentId: row?.documentId ?? null, data, figures: gone ? null : figuresOf(db, client, claim, data.month),
    gaps: [...(data.address.street && data.address.zip && data.address.city ? [] : ['Anschrift des Gläubigers']), ...(data.recognized || data.reason ? [] : ['Grund, warum die Forderung nicht anerkannt wird'])],
  }
}
export type DebtorStatement = ReturnType<typeof debtorStatement>

const requireOpen = (db: Db, clientId: number, claimId: number) => {
  claimOf(db, clientId, claimId)
  if (rowOf(db, claimId)?.state === 'sent') throw new AppError('Die Erklärung ist schon verschickt.')
}
export function saveDebtorStatement(db: Db, clientId: number, claimId: number, data: StatementData): void {
  requireOpen(db, clientId, claimId)
  store(db, clientId, claimId, { data: JSON.stringify(data) })
}
/** The creditor has not asked for it in the order (§ 840 Abs. 2 ZPO). */
export function waiveDebtorStatement(db: Db, clientId: number, claimId: number, waived: boolean): void {
  requireOpen(db, clientId, claimId)
  store(db, clientId, claimId, { state: waived ? 'waived' : 'open' })
  planDebtorStatement(db, clientId, claimId)
}
/** Sent by mistake, or it has to be corrected: the old letter stays in the file. */
export function reopenDebtorStatement(db: Db, clientId: number, claimId: number): void {
  claimOf(db, clientId, claimId)
  store(db, clientId, claimId, { state: 'open', sentAt: null, documentId: null })
  planDebtorStatement(db, clientId, claimId)
}
export async function sendDebtorStatement(db: Db, clientId: number, claimId: number, o: { date: string; userId: number }): Promise<void> {
  requireOpen(db, clientId, claimId)
  const s = debtorStatement(db, clientId, claimId, null)
  if (s.gaps.length) throw new AppError(`Es fehlt noch: ${s.gaps.join(', ')}.`)
  const bytes = await statementPdf(db, getClient(db, clientId), s, o.date)
  db.tx(() => {
    requireOpen(db, clientId, claimId)
    const documentId = addEmployeeDocument(db, clientId, { employeeId: s.employeeId, folder: 'Lohn', file: { name: fileName(s), mime: 'application/pdf', bytes, title: `Drittschuldnererklärung an ${s.creditor}`, date: o.date } })
    store(db, clientId, claimId, { state: 'sent', sentAt: o.date, sentBy: o.userId, documentId, data: JSON.stringify(s.data) })
    finishDeadline(db, ref(clientId, claimId), o.userId)
  })
}

const fileName = (s: DebtorStatement) => `Drittschuldnererklärung ${s.name} ${s.creditor}.pdf`.replace(/[/\\]/g, '-')
/** The letter that was sent, or the one that would go out today. */
export async function debtorFile(db: Db, clientId: number, claimId: number): Promise<{ name: string; bytes: Uint8Array }> {
  const s = debtorStatement(db, clientId, claimId, null)
  if (s.state === 'sent' && s.documentId) return { name: fileName(s), bytes: readDocument(db, employeeDocument(db, clientId, s.employeeId, s.documentId)) }
  return { name: fileName(s), bytes: await statementPdf(db, getClient(db, clientId), s, s.sentAt ?? today()) }
}

const listed = (list: DebtorFigures['earlier'], none: string): Content =>
  list.length
    ? {
        table: {
          headerRows: 1, widths: ['*', 90, 70, 74],
          body: [
            ['Gläubiger', 'Art, Aktenzeichen', 'Zugestellt am'].map((text): TableCell => ({ text, style: 'th' })).concat({ text: 'Offen', style: 'th', alignment: 'right' }),
            ...list.map((c): TableCell[] => [c.creditor, [c.kind, c.reference].filter(Boolean).join(', '), formatDate(c.served), c.open === null ? { text: 'laufend', alignment: 'right' } : moneyCell(c.open)]),
          ],
        },
        layout: plainTable, margin: [0, 2, 0, 0],
      }
    : { text: none }

function statementPdf(db: Db, client: Client, s: DebtorStatement, date: string): Promise<Uint8Array> {
  const f = s.figures
  const e = employee(db, client.id, s.employeeId, '9999-12-31')
  const head = (text: string): Content => ({ text, bold: true, margin: [0, 10, 0, 2] })
  const calc: [string, number][] = f ? [[`Pfändbares Nettoeinkommen im ${formatMonth(f.month)}`, f.net], [`Davon pfändbar bei ${s.dependants} Unterhaltspflichten`, f.limit], ['Davon an frühere Gläubiger', -f.before], ['Zahlung an Sie in diesem Monat', f.amount]] : []
  return letterPdf(db, {
    from: { name: client.name, street: client.street, zip: client.zip, city: client.city, email: client.email, phone: client.phone },
    to: s.data.address, date, subject: 'Erklärung als Drittschuldner (§ 840 ZPO)',
    facts: [...(s.reference ? [['Ihr Zeichen', s.reference] as [string, string]] : []), ['Zugestellt am', formatDate(s.served)]],
    content: [
      { text: 'Sehr geehrte Damen und Herren,', margin: [0, 0, 0, 6] },
      { text: `zur Pfändung des Arbeitsentgelts von ${s.name}${e.birthDate ? `, geboren am ${formatDate(e.birthDate)},` : ''} wegen der Forderung von ${s.creditor} erklären wir:` },
      head('1. Anerkennung der Forderung und Bereitschaft zur Zahlung'),
      { text: s.data.recognized ? 'Wir erkennen den gepfändeten Anspruch auf Arbeitsentgelt als begründet an. Wir zahlen den pfändbaren Teil an Sie, soweit er nicht Gläubigern mit früherem Rang zusteht.' : 'Wir erkennen die gepfändete Forderung nicht an und zahlen nicht.' },
      ...(s.data.reason ? [{ text: s.data.reason, margin: [0, 3, 0, 0] } as Content] : []),
      ...(s.data.recognized && f
        ? [
            { table: { widths: ['*', 80], body: calc.map(([k, v], i): TableCell[] => [{ text: k, bold: i === 3 }, moneyCell(v, { bold: i === 3 })]) }, layout: plainTable, margin: [0, 5, 0, 3] } as Content,
            { text: 'Das Nettoeinkommen ist nach § 850e ZPO berechnet, der pfändbare Teil nach § 850c ZPO oder nach dem Beschluss. Er wird jeden Monat neu berechnet und ändert sich mit dem Entgelt.', style: 'muted' } as Content,
            ...(f.end && f.open ? [{ text: `Bei gleichem Entgelt ist Ihre offene Forderung von ${formatEuro(f.open)} voraussichtlich im ${formatMonth(f.end)} bezahlt. Weitere Zinsen und Kosten sind nicht eingerechnet.`, margin: [0, 3, 0, 0] } as Content] : []),
          ]
        : []),
      head('2. Ansprüche anderer Personen an die Forderung'),
      ...(f?.assignments.length || !s.data.others ? [listed(f?.assignments ?? [], 'Uns sind keine Ansprüche anderer Personen bekannt.')] : []),
      ...(s.data.others ? [{ text: s.data.others, margin: [0, 3, 0, 0] } as Content] : []),
      head('3. Frühere Pfändungen'),
      listed(f?.earlier ?? [], 'Die Forderung ist nicht für andere Gläubiger gepfändet.'),
      { text: 'Die Nummern 4 und 5 des § 840 Abs. 1 ZPO betreffen Konten bei Kreditinstituten und treffen auf uns nicht zu.', margin: [0, 10, 0, 0] },
      ...(s.data.note ? [{ text: s.data.note, margin: [0, 6, 0, 0] } as Content] : []),
      { text: 'Diese Erklärung ist eine Auskunft und kein Schuldanerkenntnis.', margin: [0, 6, 0, 0] },
      { stack: [{ text: 'Mit freundlichen Grüßen' }, { text: client.name, margin: [0, 34, 0, 0] }], unbreakable: true, margin: [0, 14, 0, 0] },
    ],
  })
}

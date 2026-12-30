import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { assessedField, mentions, type Notice, readNotice, taxReturnKinds } from '../../../core/elster/notice.ts'
import { readNoticeLines } from '../../../core/elster/noticeLines.ts'
import { amountFields, readable, type ReadableLine } from '../../../core/elster/readable.ts'
import { type Delivery, nextWorkday, objectionDeadline } from '../../../core/tax/deadlines.ts'
import { formatEuro } from '../../../core/money.ts'
import { isPeriod, periodLabel } from '../../../core/vat/periods.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type User } from '../../module.ts'
import { extract } from '../documents/read/extract.ts'
import { layout } from '../documents/read/layout.ts'
import { getDocument, saveDocument } from '../files/service.ts'
import { placeOf } from '../practice/plan.ts'
import { createLetter } from '../practice/post.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { type Filing, isFiled } from './service.ts'

export interface AssessmentInput {
  /** Day of the assessment; read from the portal: the day it was put there (§ 122a Abs. 4 AO). */
  date: string
  delivery: Delivery
  received?: string | null
  /** Tax fixed by the office. */
  amount: number
  /** Only the fields where the office left the return: { Kz81: 125300 }. */
  lines: Record<string, number>
  documentId: number | null
  note: string | null
}
interface Row extends Omit<AssessmentInput, 'lines' | 'received'> {
  id: number
  clientId: number
  filingId: number
  received: string | null
  delivered: string
  objectionEnd: string
  declared: number
  lines: string
  postId: number | null
  status: 'open' | 'accepted'
}

/** Where the assessment of a filing is checked: beside the filing, with the tax returns, or nowhere. */
export const assessable = (type: string): 'here' | 'taxes' | null => (assessedField[type] ? 'here' : taxReturnKinds[type] ? 'taxes' : null)
const ref = (a: Pick<Row, 'id' | 'clientId'>) => `filingAssessment:${a.clientId}:${a.id}`
const linesOf = (f: Filing): ReadableLine[] => readable(f.type, f.version, f.xml)
export interface ComparedLine {
  key: string
  code: string
  label: string
  ours: number
  theirs: number
}
/** Every amount the form has room for beside the tax itself; what the filing leaves empty counts as zero, for the office may fill it. */
const comparable = (f: Filing): Map<string, Omit<ComparedLine, 'theirs'>> => {
  const filed = new Map(linesOf(f).flatMap((l) => (l.key && l.cents !== undefined ? [[l.key, l.cents]] : [])))
  return new Map(amountFields(f.type, f.version).filter((x) => x.key !== assessedField[f.type]).map(({ key, code, label }) => [key, { key, code, label, ours: filed.get(key) ?? 0 }]))
}
/** The amount the office either follows or changes. */
export const declaredAmount = (f: Filing): number | null => (assessedField[f.type] ? (linesOf(f).find((l) => l.key === assessedField[f.type])?.cents ?? f.amount ?? 0) : null)

/** "Umsatzsteuer 2026", "Umsatzsteuer November 2026": how the office names it. */
const subject = (f: Filing): [tax: string, period: string] => [f.type === 'LStA' ? 'Lohnsteuer' : f.type === 'UStSVA' ? 'Umsatzsteuer-Sondervorauszahlung' : 'Umsatzsteuer', isPeriod(f.period) ? periodLabel(f.period) : f.period]

function rowOf(db: Db, filing: Filing, id: number): Row {
  const row = db.one<Row>('SELECT * FROM filingAssessments WHERE id = ? AND filingId = ? AND clientId = ?', [id, filing.id, filing.clientId])
  if (!row) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
  return row
}

export function assessmentsOf(db: Db, filing: Filing) {
  const known = comparable(filing)
  return db
    .all<Row & { postStatus: string | null; postSent: string | null }>('SELECT a.*, p.status AS postStatus, p.sentAt AS postSent FROM filingAssessments a LEFT JOIN postItems p ON p.id = a.postId WHERE a.filingId = ? AND a.clientId = ? ORDER BY a.date DESC, a.id DESC', [filing.id, filing.clientId])
    .map(({ lines, postStatus, postSent, clientId: _, filingId: __, ...a }) => {
      const difference = a.amount - a.declared
      return {
        ...a, difference,
        lines: Object.entries(json<Record<string, number>>(lines, {})).map(([key, theirs]): ComparedLine => ({ ...(known.get(key) ?? { key, code: '', label: key, ours: 0 }), theirs })),
        // § 18 Abs. 4 Satz 2 UStG: one month after delivery. Wage tax is due at once, the assessment names the day.
        payUntil: difference > 0 && filing.type !== 'LStA' ? nextWorkday(addMonths(a.delivered, 1), placeOf(db, filing.clientId)) : null,
        objection: a.postId ? { postId: a.postId, sentAt: postStatus === 'done' ? postSent : null } : null,
      }
    })
}

/** Keeps what the office fixed and watches the time for an objection. The filing itself stays as it went out. */
export function saveAssessment(db: Db, filing: Filing, input: AssessmentInput, id: number | undefined, userId: number | null): number {
  const declared = declaredAmount(filing)
  if (declared === null) throw new AppError('Zu dieser Meldung gibt es keinen Bescheid.')
  if (!isFiled(filing.status)) throw new AppError('Diese Meldung ist noch nicht abgegeben.')
  if (input.date > today()) throw new AppError('Das Datum des Bescheids liegt in der Zukunft.', 'date')
  if (input.documentId) getDocument(db, filing.clientId, input.documentId)
  const known = comparable(filing)
  const lines = Object.fromEntries(Object.entries(input.lines).filter(([key, value]) => known.has(key) && known.get(key)!.ours !== value))
  const { delivered, end } = objectionDeadline(input.date, placeOf(db, filing.clientId), { delivery: input.delivery, received: input.received ?? undefined })
  const values = { ...input, received: input.received ?? null, lines: JSON.stringify(lines), delivered, objectionEnd: end, declared }
  if (id) {
    if (rowOf(db, filing, id).status === 'accepted') throw new AppError('Dieser Bescheid ist schon geprüft.')
    db.update('filingAssessments', id, values)
  } else id = db.insert('filingAssessments', { ...values, clientId: filing.clientId, filingId: filing.id, createdAt: new Date().toISOString(), createdBy: userId })
  setDeadline(db, { clientId: filing.clientId, kind: 'objection', title: `Einspruch gegen Bescheid ${filing.type === 'USt' ? subject(filing).join(' ') : filing.title}`, due: end, strict: true, ref: ref({ id, clientId: filing.clientId }) })
  return id
}

export function acceptAssessment(db: Db, filing: Filing, id: number, userId: number | null): void {
  const row = rowOf(db, filing, id)
  if (row.status === 'accepted') throw new AppError('Dieser Bescheid ist schon geprüft.')
  db.update('filingAssessments', id, { status: 'accepted' })
  finishDeadline(db, ref(row), userId)
}

/** The objection as a draft in the post, with the facts filled in. The deadline ends when the letter goes out. */
export function objectToAssessment(db: Db, filing: Filing, id: number, user: Pick<User, 'id' | 'name'>): number {
  const row = rowOf(db, filing, id)
  if (row.status === 'accepted') throw new AppError('Dieser Bescheid ist schon geprüft.')
  if (row.postId) return row.postId
  if (today() > row.objectionEnd) throw new AppError(`Die Einspruchsfrist ist am ${formatDate(row.objectionEnd)} abgelaufen. Möglich ist nur noch ein Antrag auf Wiedereinsetzung oder auf Änderung.`)
  const [tax, period] = subject(filing)
  const [a] = assessmentsOf(db, filing).filter((x) => x.id === id)
  const reasons = [`Festgesetzt sind ${formatEuro(row.amount)}, angemeldet haben wir ${formatEuro(row.declared)}.`, ...a!.lines.map((l) => `${l.label}: ${formatEuro(l.theirs)} statt ${formatEuro(l.ours)}.`)]
  return db.tx(() => {
    const deadlineId = db.value<number>('SELECT id FROM deadlines WHERE ref = ?', [ref(row)])
    const postId = createLetter(db, { clientId: filing.clientId, templateKey: 'einspruch', deadlineId, userId: user.id, userName: user.name, values: { 'bescheid.art': tax, 'bescheid.jahr': period, 'bescheid.datum': formatDate(row.date), 'bescheid.frist': formatDate(row.objectionEnd), betrag: formatEuro(Math.max(0, row.amount - row.declared)), grund: reasons.join('\n') } })
    db.update('filingAssessments', id, { postId })
    return postId
  })
}

export interface ReadNotice extends Notice {
  /** Whether the paper names the period of the filing. */
  fits: boolean | null
  /** Every amount found, also where the office follows the return. */
  lines: ComparedLine[]
  /** Rows with an amount that belong to no field. */
  unclear: string[]
}
/** Files the assessment, e.g. as downloaded from Mein ELSTER, and reads day, tax and the single amounts where it can. */
export async function storeAssessmentFile(db: Db, filing: Filing, file: { name: string; mime: string; bytes: Uint8Array }, userId: number | null): Promise<{ documentId: number; read: ReadNotice }> {
  if (file.mime !== 'application/pdf' && !file.mime.startsWith('image/')) throw new AppError('Bitte den Bescheid als PDF oder Bild hochladen.')
  const documentId = saveDocument(db, { clientId: filing.clientId, ...file, kind: 'assessment', status: 'filed', title: `Bescheid ${filing.title}`, date: today(), source: 'upload', data: { filing: filing.id }, userId })
  // The tax returns have a reader of their own.
  if (assessable(filing.type) !== 'here') return { documentId, read: { date: null, amount: null, interest: null, fits: null, lines: [], unclear: [] } }
  const text = await extract(file.bytes, file.mime).then(({ pages }) => layout(pages).rows.map((r) => r.text).join('\n')).catch(() => '')
  return { documentId, read: { ...readNotice(text), fits: mentions(text, filing.period), ...comparison(filing, text) } }
}

export function comparison(filing: Filing, text: string): Pick<ReadNotice, 'lines' | 'unclear'> {
  const known = comparable(filing)
  const { lines, unclear } = readNoticeLines(text, filing.type, amountFields(filing.type, filing.version))
  return { lines: Object.entries(lines).flatMap(([key, theirs]) => (known.has(key) ? [{ ...known.get(key)!, theirs }] : [])), unclear }
}

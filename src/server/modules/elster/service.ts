import { today } from '../../../core/dates.ts'
import type { ReturnHead, Sender } from '../../../core/elster/anmeldung.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { xml, type XmlNode } from '../../../core/xml.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { withdrawApproval } from '../portal/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

/** ELSTER data types we file. */
export type FilingType = 'UStVA' | 'UStDV' | 'UStSVA' | 'ZM' | 'LStA' | 'LStB' | 'USt' | 'EUER' | 'ESt' | 'KSt' | 'GewSt' | 'Feststellung' | 'EBilanz' | 'Sonstige'

export interface FilingInput {
  clientId: number
  type: FilingType
  /** "2026-11", "2026-Q4" or "2026". */
  period: string
  title: string
  /** The payload below <Nutzdaten>; the envelope with sender and tax office is added on sending. */
  payload: XmlNode
  /** Version of the data type, e.g. "2026" for UStVA_2026. */
  version: string
  /** Figures to show in the list: [['Zahllast', '1.234,00 €']]. */
  summary: [string, string][]
  /** Amount to pay (positive) or refund, in cents. */
  amount?: number | null
  /** Replaces an earlier filing of the same type and period. */
  corrected?: boolean
  userId?: number | null
}

export type FilingStatus = 'draft' | 'checked' | 'approved' | 'sent' | 'accepted' | 'failed' | 'manual'
export interface Filing extends Omit<FilingInput, 'payload' | 'summary' | 'userId'> {
  id: number
  xml: string
  summary: [string, string][]
  status: FilingStatus
  /** Transfer ticket of the tax administration. */
  ticket: string | null
  error: string | null
  createdAt: string
  sentAt: string | null
  /** Protocol PDF in the documents. */
  documentId: number | null
}

/** Filed for good: the tax office has it. */
export const isFiled = (status: FilingStatus): boolean => status === 'accepted' || status === 'manual'

export const approvalRef = (filingId: number) => `filing:${filingId}`

type FilingRow = Omit<Filing, 'summary' | 'corrected'> & { summary: string; corrected: number }
export const toFiling = (row: FilingRow): Filing => readRow('Übermittlung', row, (r) => ({ ...r, summary: json<[string, string][]>(r.summary, []), corrected: Boolean(r.corrected) }))
const columns = 'id, clientId, type, period, version, title, xml, summary, amount, corrected, status, ticket, error, createdAt, sentAt, documentId'

export function logFiling(db: Db, filingId: number, action: string, userId: number | null, detail: string | null = null): void {
  db.insert('filingLog', { filingId, at: new Date().toISOString(), userId, action, detail })
}

/** The firm hands the returns in; without its address the client does. */
export function senderOf(db: Db, client: Client): Sender {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const from = firm.name && firm.street && firm.zip && firm.city ? firm : client
  return { name: from.name, street: from.street ?? '', zip: from.zip ?? '', city: from.city ?? '' }
}
/** Head of a return for the builders in core/elster. What is missing stays empty and shows up when the filing is checked. */
export const returnHead = (db: Db, client: Client, period: string): ReturnHead => ({
  period, taxNumber: elsterTaxNumber(client.taxNumber, client.state, client.taxOffice) ?? '', sender: senderOf(db, client), created: today(),
})

const undated = (text: string) => text.replace(/<Erstellungsdatum>\d*<\/Erstellungsdatum>/, '')

/** Stores a return ready to check, approve and send. One draft per client, type and period: a new one replaces it. */
export function prepareFiling(db: Db, filing: FilingInput): number {
  return db.tx(() => {
    const key = [filing.clientId, filing.type, filing.period]
    if (db.value("SELECT id FROM filings WHERE clientId = ? AND type = ? AND period = ? AND status = 'sent'", key)) {
      throw new AppError('Die letzte Übermittlung für diesen Zeitraum ist noch ungeklärt. Bitte zuerst unter „Übermittlungen“ klären, ob sie angekommen ist.')
    }
    const row = {
      version: filing.version, title: filing.title, xml: xml(filing.payload), summary: JSON.stringify(filing.summary), amount: filing.amount ?? null, corrected: filing.corrected ?? false,
      status: 'draft', ticket: null, error: null, hints: '[]', envelope: null, answer: null, documentId: null,
    }
    const open = db.one<{ id: number; xml: string }>("SELECT id, xml FROM filings WHERE clientId = ? AND type = ? AND period = ? AND status IN ('draft','checked','approved','failed')", key)
    if (open) {
      // The same figures again, at most with a newer date: what was checked and approved stays so.
      if (undated(open.xml) === undated(row.xml)) return open.id
      withdrawApproval(db, approvalRef(open.id))
      db.update('filings', open.id, row)
      logFiling(db, open.id, 'replaced', filing.userId ?? null)
      return open.id
    }
    const id = db.insert('filings', { ...row, clientId: filing.clientId, type: filing.type, period: filing.period, createdAt: new Date().toISOString(), createdBy: filing.userId })
    logFiling(db, id, 'prepared', filing.userId ?? null)
    return id
  })
}

/** Filings of a client, the newest first. */
export function filings(db: Db, clientId: number, query: { type?: FilingType; period?: string } = {}): Filing[] {
  return db
    .all<FilingRow>(`SELECT ${columns} FROM filings WHERE clientId = $clientId AND ($type IS NULL OR type = $type) AND ($period IS NULL OR period = $period) ORDER BY period DESC, id DESC`, { clientId, type: query.type, period: query.period })
    .map(toFiling)
}

export function getFiling(db: Db, clientId: number, id: number): Filing {
  const row = db.one<FilingRow>(`SELECT ${columns} FROM filings WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diese Übermittlung gibt es nicht.', undefined, 404)
  return toFiling(row)
}

/** Throws a draft away. What went out stays. */
export function removeFiling(db: Db, clientId: number, id: number): void {
  const filing = getFiling(db, clientId, id)
  if (isFiled(filing.status) || filing.status === 'sent') throw new AppError('Diese Übermittlung bleibt als Nachweis erhalten.')
  withdrawApproval(db, approvalRef(id))
  db.remove('filings', id)
}

type Listener = (db: Db, filing: Filing) => void
export const filingSent: Listener[] = []
/** Called inside the transaction when a filing was sent, or marked as filed by hand. */
export const onFilingSent = (fn: Listener) => void filingSent.push(fn)

import type { IsoDate } from '../../../core/dates.ts'
import { formatDate, localDay, today } from '../../../core/dates.ts'
import { clearanceRecord, type ClearanceRhythm, clearanceRhythms, type ClearanceSource } from '../../../core/payroll/insurerRecords.ts'
import { insurerName, insurerRates, MINIJOB_CENTER, receivingOffice } from '../../../core/payroll/params.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { type DocumentRow, readDocument } from '../files/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { employees } from './service.ts'
import type { SvItem } from './svFiles.ts'
import { sentRecords } from './svSent.ts'

/** Unbedenklichkeitsbescheinigungen: proof of an insurer that the contributions are paid, once or regularly (§ 108b SGB IV). */

export interface Order {
  insurer: string
  rhythm: ClearanceRhythm
  start: IsoDate | null
  english: boolean
  createdAt: string
  /** Ended from now on, or withdrawn because it was wrong. */
  stop?: { how: 'revoke' | 'cancel'; at: string }
}
type State = 'open' | 'sent' | 'revoking' | 'revoked' | 'cancelling' | 'cancelled' | 'refused' | 'ended'
const ordersOf = (client: Client): Order[] => clientSetting<{ orders: Order[] }>(client, 'clearances', { orders: [] }).orders
const save = (db: Db, client: Client, orders: Order[]) => saveClientSetting(db, client.id, 'clearances', { orders })
const same = (o: Pick<Order, 'insurer' | 'createdAt'>) => (x: Pick<Order, 'insurer' | 'createdAt'>) => x.insurer === o.insurer && x.createdAt === o.createdAt

/** Orders with what became of them: sent, and answered. */
function standing(db: Db, client: Client): (Order & { state: State; sentAt: string | null; record: string | null })[] {
  const sent = sentRecords(db, client.id, 'clearance')
  const answers = new Map(db.all<{ reference: string; result: string }>("SELECT reference, json_extract(data, '$.result') AS result FROM payAnswers WHERE clientId = ? AND kind = 'clearance' AND reference IS NOT NULL AND NOT json_extract(data, '$.withdrawn') ORDER BY id", [client.id]).map((a) => [a.reference, a.result]))
  return ordersOf(client).map((o) => {
    const out = sent.filter((r) => r.about?.key === o.insurer && r.about.createdAt === o.createdAt)
    const [first, end] = [out.find((r) => !r.about!.of), out.find((r) => r.about!.of)]
    const answer = first && answers.get(first.id)
    const stopped = o.stop && (o.stop.how === 'revoke' ? (end ? 'revoked' : 'revoking') : end ? 'cancelled' : 'cancelling')
    return { ...o, state: stopped ?? (!first ? 'open' : answer === 'denied' ? 'refused' : answer === 'ended' ? 'ended' : 'sent'), sentAt: first?.sentAt ?? null, record: first?.id ?? null }
  })
}
const proofOf = (db: Db, clientId: number) => db.one<DocumentRow>("SELECT * FROM documents WHERE clientId = ? AND source = 'svProof' AND deletedAt IS NULL ORDER BY id DESC", [clientId])

export function clearancePage(db: Db, client: Client, sender: string) {
  const ids = [...new Set(employees(db, client.id, { who: 'employed' }).flatMap((e) => (e.personGroup === '109' ? MINIJOB_CENTER : e.insurer) || []))]
  const proof = sender ? proofOf(db, client.id) : null
  return {
    orders: standing(db, client).map(({ record: _, stop: __, sentAt, ...o }) => ({ ...o, name: insurerName(o.insurer), sentOn: localDay(sentAt) ?? null })).toReversed(),
    insurers: ids.map((id) => ({ id, name: insurerName(id) })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
    /** The firm asks for its client. */
    rhythms: clearanceRhythms, agent: sender !== '', proof: proof && { id: proof.id, name: proof.name },
  }
}
export function saveClearances(db: Db, client: Client, i: { insurers: string[]; rhythm: ClearanceRhythm; start: IsoDate | null; english: boolean }): void {
  if (i.rhythm !== '1' && !i.start) throw new AppError('Bitte den Beginn des Abonnements eintragen.', 'start')
  const now = standing(db, client)
  for (const insurer of i.insurers) {
    if (insurer !== MINIJOB_CENTER && !insurerRates(insurer, today())) throw new AppError('Diese Krankenkasse gibt es nicht.', 'insurers')
    if (now.some((o) => o.insurer === insurer && o.state === 'open')) throw new AppError(`${insurerName(insurer)}: Ein Antrag liegt schon bereit.`)
    if (i.rhythm !== '1' && now.some((o) => o.insurer === insurer && o.rhythm !== '1' && o.state === 'sent')) throw new AppError(`${insurerName(insurer)}: Ein Abonnement läuft schon. Bitte zuerst widerrufen.`)
  }
  const createdAt = new Date().toISOString()
  save(db, client, [...ordersOf(client), ...i.insurers.map((insurer) => ({ insurer, rhythm: i.rhythm, start: i.rhythm === '1' ? null : i.start, english: i.english, createdAt }))])
}
/** Takes an application back that is not out yet, or its end. */
export function removeClearance(db: Db, client: Client, key: Pick<Order, 'insurer' | 'createdAt'>): void {
  const order = standing(db, client).find(same(key))
  if (order?.state !== 'open' && order?.state !== 'revoking' && order?.state !== 'cancelling') throw new AppError('Dieser Antrag ist schon abgegeben.')
  save(db, client, ordersOf(client).flatMap((o) => (!same(key)(o) ? [o] : order.state === 'open' ? [] : [{ ...o, stop: undefined }])) as Order[])
}
export function stopClearance(db: Db, client: Client, key: Pick<Order, 'insurer' | 'createdAt'>, how: 'revoke' | 'cancel'): void {
  const order = standing(db, client).find(same(key))
  if (!order?.record || order.stop) throw new AppError('Dieser Antrag ist noch nicht abgegeben oder schon beendet.')
  if (how === 'revoke' && order.rhythm === '1') throw new AppError('Widerrufen lässt sich nur ein Abonnement.')
  save(db, client, ordersOf(client).map((o) => (same(key)(o) ? { ...o, stop: { how, at: new Date().toISOString() } } : o)))
}

export function clearanceItems(db: Db, client: Client, x: SvFrame, s: { contact: ClearanceSource['contact']; id: (...parts: string[]) => string }): SvItem[] {
  const open = standing(db, client).filter((o) => o.state === 'open' || o.state === 'revoking' || o.state === 'cancelling')
  if (!open.length) return []
  const own = { name: client.contact || s.contact.name, phone: client.phone || s.contact.phone, email: client.email || s.contact.email }
  const outside = x.sender !== x.company
  const proof = outside ? proofOf(db, client.id) : null
  const { name, street = null, zip = null, city = null } = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const agent = outside ? { firm: { name, street, zip, city }, contact: s.contact, proof: proof && Buffer.from(readDocument(db, proof)).toString('base64') } : null
  const gaps = (['name', 'phone', 'email'] as const).flatMap((k) => { const label = { name: 'Ansprechpartner', phone: 'Telefon', email: 'E-Mail' }[k]; return [...(own[k] ? [] : [`${label} in den Stammdaten des Mandanten`]), ...(outside && !s.contact[k] ? [`${label} der Kanzlei`] : [])] })
  return open.map((o): SvItem => {
    const id = s.id('clearance', o.insurer, o.createdAt, ...(o.stop ? [o.stop.how, o.stop.at] : []))
    const title = `Unbedenklichkeitsbescheinigung${o.stop ? (o.stop.how === 'revoke' ? ', Abonnement widerrufen' : ', Antrag stornieren') : o.rhythm === '1' ? '' : `, ${clearanceRhythms[o.rhythm].toLowerCase()} ab ${formatDate(o.start!)}`}`
    return {
      id, procedure: 'clearance', receiver: receivingOffice(o.insurer), who: insurerName(o.insurer), title, gaps, about: { what: 'clearance', key: o.insurer, createdAt: o.createdAt, ...(o.record ? { of: o.record, cancels: o.stop?.how === 'cancel' } : {}) },
      record: clearanceRecord(x, { id, insurer: o.insurer, rhythm: o.rhythm, start: o.start, english: o.english, contact: own, agent, ...(o.stop?.how === 'revoke' ? { revoke: true } : {}), ...(o.stop?.how === 'cancel' ? { cancels: o.record! } : {}) }),
    }
  })
}

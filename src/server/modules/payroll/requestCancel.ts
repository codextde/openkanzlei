import { today } from '../../../core/dates.ts'
import { cancelCauses } from '../../../core/payroll/cancelCauses.ts'
import type { RequestKindName } from '../../../core/payroll/requestKinds.ts'
import { moment } from '../../../core/payroll/svXml.ts'
import { fieldsOf, type XmlFields } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type SentRecord, sentElement, sentRecords } from './svSent.ts'

/** Withdrawing an application or a certificate that has gone out: a request of its own that goes out with the next file, with the data of the first one as they were sent. */

interface Row {
  id: number
  employeeId: number
  kind: RequestKindName
  start: string
  end: string
  data: string
  state: 'open' | 'submitted'
  createdAt: string
}
const rowOf = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>("SELECT * FROM payRequests WHERE id = ? AND clientId = ? AND kind <> 'pension'", [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  return row
}
/** The record of a request as it went out from here; null when somebody has entered it elsewhere. */
export function originalOf(db: Db, clientId: number, id: number): SentRecord | null {
  const row = rowOf(db, clientId, id)
  const number = db.value<number>('SELECT number FROM employees WHERE id = ?', [row.employeeId])
  return sentRecords(db, clientId, null).findLast(({ about: a }) => a?.what === 'request' && a.number === number && a.key === row.kind && a.start === row.start && a.createdAt === row.createdAt) ?? null
}
/** Id of the case an application belongs to: that of its first one. */
export const caseOf = (db: Db, clientId: number, id: number): string | null => {
  const sent = originalOf(db, clientId, id)
  const steer = sent && (sentElement(db, sent)?.children.find((c) => c.name === 'Steuerungsdaten') ?? null)
  return steer?.children.find((c) => c.name === 'Vorgangs_Id')?.text ?? sent?.id ?? null
}

/** The insurer has answered that it is not in charge (reason 67): such a certificate counts as not given and is not withdrawn. */
export const notInCharge = (db: Db, clientId: number, original: SentRecord | null): boolean =>
  original !== null && db.value("SELECT 1 FROM payAnswers WHERE clientId = ? AND kind = 'benefit' AND reference = ? AND json_extract(data, '$.reason') = '67'", [clientId, original.id]) !== null

/** `elsewhere`: withdrawn in the SV-Meldeportal, here it is only noted. */
export function cancelRequest(db: Db, client: Client, id: number, cause: string | null, userId: number | null, elsewhere = false): number {
  const row = rowOf(db, client.id, id)
  if (row.state !== 'submitted') throw new AppError('Diese Bescheinigung ist noch nicht abgegeben. Sie können sie ändern oder löschen.')
  if (db.value('SELECT 1 FROM payRequests WHERE cancels = ?', [id])) throw new AppError('Diese Bescheinigung ist schon storniert.')
  const original = originalOf(db, client.id, id)
  if (!original && !elsewhere) throw new AppError('Diese Bescheinigung ging nicht von hier hinaus. Bitte stornieren Sie sie dort, wo sie eingegeben wurde, zum Beispiel im SV-Meldeportal.')
  if (notInCharge(db, client.id, original)) throw new AppError('Die Krankenkasse ist nicht zuständig. Dann wird nicht storniert, sondern neu an die richtige gemeldet.')
  const causes = original && cancelCauses[row.kind]
  if (causes && !(cause && cause in causes)) throw new AppError('Bitte einen Grund für die Stornierung wählen.', 'cause')
  const { employeeId, kind, start, end, data } = row
  return db.insert('payRequests', { clientId: client.id, employeeId, kind, start, end, data, cancels: id, cause: causes ? cause : null, ...(original ? {} : { state: 'submitted', submittedAt: today(), submittedBy: userId }), createdAt: new Date().toISOString(), createdBy: userId })
}

/** The elements of the first record once more, with the marks of a cancellation. */
export function withdrawnRecord(db: Db, original: SentRecord, o: { id: string; created: string; cause: string | null }): XmlFields | null {
  const element = sentElement(db, original)
  if (!element) return null
  const fields = fieldsOf(element)
  const { Produkt_Identifier: _, Modifikations_Identifier: __, ...steer } = (fields.Steuerungsdaten as XmlFields[])[0]!
  return { [element.name]: { ...fields, Steuerungsdaten: { ...steer, Datum_Erstellung: moment(o.created), Datensatz_Id: o.id, Stornierung: { Stornokennzeichen: 'J', Stornogrund: o.cause, Datensatz_Id_Ursprungsmeldung: original.id } } } }
}

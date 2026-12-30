import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { placeOf } from '../practice/place.ts'
import { type ChargeKind, chargeKinds } from './kinds.ts'
import { calculate, type ChargeInput } from './report.ts'

export interface ChargeRow {
  id: number
  clientId: number
  kind: ChargeKind
  title: string
  input: string
  report: string
  amount: Cents | null
  /** As in the notice of the office; negative when it pays. */
  assessed: Cents | null
  assessedOn: string | null
  note: string | null
  updatedAt: string
}
export function getCharge(db: Db, clientId: number, id: number): ChargeRow {
  const row = db.one<ChargeRow>('SELECT * FROM charges WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Berechnung gibt es nicht.', undefined, 404)
  return row
}

export function saveCharge(db: Db, owner: Client, i: { id?: number; title: string; input: ChargeInput; assessed: Cents | null; assessedOn: string | null; note: string | null }, userId: number | null): number {
  const report = calculate(i.input, placeOf(db, owner.id))
  const now = new Date().toISOString()
  const values = { kind: i.input.kind, title: i.title || chargeKinds[i.input.kind].label, input: JSON.stringify(i.input), report: JSON.stringify(report), amount: report.amount, assessed: i.assessed, assessedOn: i.assessedOn, note: i.note, updatedAt: now }
  if (!i.id) return db.insert('charges', { ...values, clientId: owner.id, createdAt: now, createdBy: userId })
  getCharge(db, owner.id, i.id)
  db.update('charges', i.id, values)
  return i.id
}

import type { Cents } from '../money.ts'
import data from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { type AccidentSettings, head, type SvFrame } from './svBuild.ts'
import { proofReceiver } from './svRulesProof.ts'

/** Digital pay proof for the accident insurance (§ 165 Abs. 1 SGB VII, § 103 SGB IV), Verfahrensbeschreibung der DGUV, version 2.4. */

export interface ProofMonth {
  hours: number
  pay: Cents
}
/** One person in the year: pay up to the yearly limit and rounded to whole euros, hours rounded up (3.3.1). */
export function personProof(months: ProofMonth[], cap: Cents | null): ProofMonth {
  const pay = months.reduce((n, m) => n + m.pay, 0)
  const hours = months.reduce((n, m) => n + m.hours, 0)
  // Hours without insured pay do not count, and tiny rests of the addition do not make a new hour.
  return { pay: Math.round(Math.min(pay, cap ?? pay) / 100) * 100, hours: pay > 0 ? Math.ceil(Math.round(hours * 1000) / 1000) : 0 }
}

export interface ProofSource {
  year: number
  accident: AccidentSettings & { pin: string }
  /** The same for the query and the proof of a year. */
  process: string
  id: string
}
const firmOf = (x: SvFrame, s: ProofSource): FieldValues => ({
  mmfu: 'N', 'ds-id': s.id, 'vo-id': s.process, kennzst: 'N', mmueb: '1', unrs: s.accident.firm, bbnruv: s.accident.office, pin: s.accident.pin, jahr: String(s.year), bbnrlb: x.company, bbnras: x.sender,
})
/** Asks for the classes of the year; the answer is the ground for the proof. */
export const proofQuery = (x: SvFrame, s: ProofSource): DataRecord => {
  const { vernr, ...rest } = head(x, 'DSAS', proofReceiver)
  return { name: 'DSAS', values: { vf: 'UVSDD', ...rest, vernras: vernr, nevernr: '4', ...firmOf(x, s), afgrund: 'UV10' } }
}
export interface ProofRow {
  nr: string
  people: number
  hours: number
  pay: Cents
}
/** The proof itself. Carriers that do not charge by the pay get none (reason A09). */
export function proofRecord(x: SvFrame, s: ProofSource & { from: string; to: string; people: number; rows: ProofRow[] }): DataRecord {
  const { vernr, ...rest } = head(x, 'DSLN', proofReceiver)
  const byHead = data.accidentByHead.includes(s.accident.office)
  return {
    name: 'DSLN', values: {
      vf: 'UVELN', ...rest, vernrln: vernr, nevernr: '4', ...firmOf(x, s), lfdnr: '1', zrvon: s.from, zrbis: s.to, mdgrund: 'UV01', uvgrund: byHead ? 'A09' : '', anzvers: s.people,
      list: s.rows.map((r) => ({ bbnrgt: s.accident.office, gtst: r.nr, uvegsumm: byHead ? 0 : Math.round(r.pay / 100), arbstdsumm: r.hours, anzversgtst: r.people })),
    },
  }
}

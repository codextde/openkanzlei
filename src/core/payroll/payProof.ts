import type { IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import data from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { type AccidentSettings, head, type SvFrame } from './svBuild.ts'
import { day, num, text } from './svRules.ts'
import { proofReceiver } from './svRulesProof.ts'

/** Digital pay proof for the accident insurance (§ 165 Abs. 1 SGB VII, § 103 SGB IV), Verfahrensbeschreibung der DGUV, version 2.4. */

/** Why a proof goes out (Anlage 1); when several apply, the one with the lowest number. */
export const proofReasons = {
  UV01: 'Jahr abgerechnet',
  UV03: 'Wechsel der Unfallversicherung',
  UV05: 'Unternehmen beendet oder übergegangen',
  UV06: 'Wechsel des Lohnprogramms',
  UV07: 'Alle Beschäftigungen beendet',
  UV08: 'Insolvenz',
} as const
export type ProofReason = keyof typeof proofReasons

/** What the carrier charges by: pay, hours, heads; 4 to 6: nobody wants a proof. */
export const measures = { 1: 'Entgelt', 2: 'Arbeitsstunden', 3: 'Zahl der Versicherten', 4: 'Einwohnerzahl', 5: 'Privathaushalte', 6: 'ohne Meldepflicht' } as const
export type Measure = keyof typeof measures
/** Answer to the query (DSSD): the classes the firm has in a year, and how it is charged. */
export interface ProofData {
  /** Vorgangs-ID of the query. */
  process: string
  year: number
  office: string
  firm: string
  from: IsoDate | null
  until: IsoDate | null
  /** The firm no longer belongs to this carrier. */
  ended: boolean
  /** Laufende Nummer for all later records of this firm and sender. */
  number: number
  measure: Measure
  classes: { office: string; nr: string; name: string; from: IsoDate | null; until: IsoDate | null }[]
}
export function readProofData(v: FieldValues): ProofData | null {
  const measure = num(v, 'beitrag')
  if (!(measure in measures) || !text(v, 'vo-id').trim() || !num(v, 'jahr')) return null
  return {
    process: text(v, 'vo-id').trim(), year: num(v, 'jahr'), office: text(v, 'bbnruv').trim(), firm: text(v, 'unrs').trim(), from: day(v, 'unrsvon'), until: day(v, 'unrsbis'), ended: v['end-zust'] === 'J', number: num(v, 'lfdnr'), measure: measure as Measure,
    classes: ((v.list as FieldValues[] | undefined) ?? []).map((c) => ({ office: text(c, 'bbnrgt').trim(), nr: text(c, 'gtst').trim(), name: text(c, 'gtstname').trim(), from: day(c, 'gtstvon'), until: day(c, 'gtstbis') })),
  }
}

/** Fire brigades' funds and the farm insurance take no part, whoever charges by inhabitants neither. */
const fireFunds = new Set(['01627953', '09322747', '13385729', '18645029', '29214533', '98705576', '02347494'])
export const inProcedure = (office: string, measure: Measure | null = null): boolean => !data.accidentFarm.includes(office) && !fireFunds.has(office) && (measure === null || measure <= 3)
/** By hours or heads: without pay (reason A09). As long as the answer is missing, most public carriers count as such. */
export const byHeads = (office: string, measure: Measure | null): boolean => (measure === null ? data.accidentByHead.includes(office) : measure !== 1)

export interface ProofSource {
  year: number
  accident: AccidentSettings & { pin: string }
  /** The same for the query and the proof of a year. */
  process: string
  id: string
  /** Laufende Nummer from the last answer; none before the first. */
  number?: number | null
  /** Withdraws the record sent before. */
  cancels?: boolean
}
const firmOf = (x: SvFrame, s: ProofSource): FieldValues => ({
  mmfu: 'N', 'ds-id': s.id, 'vo-id': s.process, kennzst: s.cancels ? 'J' : 'N', mmueb: '1', unrs: s.accident.firm, bbnruv: s.accident.office, pin: s.accident.pin, jahr: String(s.year), bbnrlb: x.company, bbnras: x.sender,
})
/** Asks for the classes of the year; the answer is the ground for the proof. */
export const proofQuery = (x: SvFrame, s: ProofSource): DataRecord => {
  const { vernr, ...rest } = head(x, 'DSAS', proofReceiver)
  return { name: 'DSAS', values: { vf: 'UVSDD', ...rest, vernras: vernr, nevernr: '4', ...firmOf(x, s), ...(s.number ? { lfdnr: String(s.number) } : {}), afgrund: 'UV10' } }
}
export interface ProofRow {
  nr: string
  people: number
  hours: number
  pay: Cents
}
export interface ProofFigures {
  reason: ProofReason
  from: string
  to: string
  people: number
  /** `office`: whose Gefahrtarif it is, when it is not the carrier's own. */
  rows: (ProofRow & { office?: string })[]
  byHeads: boolean
}
/** The proof itself; a cancellation names the proof only. */
export function proofRecord(x: SvFrame, s: ProofSource & ProofFigures): DataRecord {
  const { vernr, ...rest } = head(x, 'DSLN', proofReceiver)
  return {
    name: 'DSLN', values: {
      vf: 'UVELN', ...rest, vernrln: vernr, nevernr: '4', ...firmOf(x, s), lfdnr: String(s.number || 1), mdgrund: s.reason, zrvon: s.from, zrbis: s.to,
      ...(s.cancels ? { uvgrund: '', anzvers: 0, list: [] } : {
        uvgrund: s.byHeads ? 'A09' : '', anzvers: s.people,
        list: s.rows.map((r) => ({ bbnrgt: r.office ?? s.accident.office, gtst: r.nr, uvegsumm: s.byHeads ? 0 : Math.round(r.pay / 100), arbstdsumm: r.hours, anzversgtst: r.people })),
      }),
    },
  }
}

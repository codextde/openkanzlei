import type { Facts } from '../../../core/closing/conditions.ts'
import { entityOf, fits } from '../../../core/closing/entity.ts'
import { lasting } from '../../../core/closing/notes.ts'
import type { TableKey, TableRow } from '../../../core/closing/noteTables.ts'
import type { SizeClass } from '../../../core/closing/size.ts'
import { monthsBetween } from '../../../core/dates.ts'
import { position } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear } from '../clients/index.ts'
import { cropDuty } from '../industry/farming/crops.ts'
import { getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'
import { accountOf, balancesAt, previousYear } from '../reports/data.ts'
import type { HgbStatement } from '../reports/service.ts'
import { recordsOf } from './records.ts'
import { partsOf, reportSettings } from './reportParts.ts'
import { closingData, saveClosingData } from './store.ts'

/** Answers and texts for the notes. A new year starts with what stays true from the year before; events and amounts are asked again. */
export interface NoteAnswers {
  flags: Record<string, boolean>
  values: Record<string, string>
  /** Filled in by hand; what is not here is proposed. */
  tables: Partial<Record<TableKey, TableRow[]>>
}
export function noteAnswers(db: Db, fy: FiscalYear): NoteAnswers {
  const none: NoteAnswers = { flags: {}, values: {}, tables: {} }
  const own = closingData<NoteAnswers | null>(db, fy, 'notes', null)
  if (own?.flags) return { ...none, ...own }
  const before = previousYear(db, fy)
  if (!before) return none
  const { flags, values } = noteAnswers(db, before)
  return { flags: lasting.flags(flags), values: lasting.values(values), tables: {} }
}
export const saveNoteAnswers = (db: Db, fy: FiscalYear, answers: NoteAnswers) => saveClosingData(db, fy, 'notes', answers)

/** Questions the books answer on their own. */
function bookedFlags(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeClass): Record<string, boolean> {
  const chart = getChart(db, client)
  const moved = [...balances(db, client.id, fy).values()].filter((b) => b.balance || b.debit || b.credit).map((b) => b.account)
  const list = [...new Set([...moved, ...balancesAt(db, client, fy, fy.end).opening.keys()])].map((nr) => accountOf(chart, nr))
  const has = (name: RegExp) => list.some((a) => name.test(a.name))
  const before = previousYear(db, fy)
  const short = (y: FiscalYear | null) => y !== null && monthsBetween(y.start, y.end) + 1 < 12
  return {
    // An AG has a supervisory board, a cooperative has one unless its statutes do without (§ 95 AktG, § 9 GenG).
    ...(['ag', 'eg'].includes(client.legalForm) ? { aufsichtsrat: true } : {}),
    eur: client.profitMethod === 'euer', ruecklagen_bewegt: position(s, 'passiva.A.III')?.amount !== position(s, 'passiva.A.III')?.previous,
    erstes_jahr: before === null, mit_anhang: partsOf(client, size, reportSettings(db, fy)).anhang.on,
    gkv: s.method === 'gkv', ukv: s.method === 'ukv', rumpfgeschaeftsjahr: short(fy) || short(before),
    gwg_sofort: has(/^Sofortabschreibung/), gwg_pool: has(/Sammelposten/), pauschalwertberichtigung: has(/^Pauschalwertberichtigung/), disagio_aktiviert: has(/^Damnum\/Disagio/),
    eigene_erzeugnisse: has(/^(Unfertige|Fertige) (Erzeugnisse|Leistungen)/), fremdwaehrung: has(/Währungs|Kursdifferenz/),
    anbauverzeichnis: cropDuty(db, client, fy) !== null, bargeschaeft: list.some((a) => a.cash), mitarbeiter: Boolean(position(s, 'guv.6')?.amount), vorraete: Boolean(position(s, 'aktiva.B.I')?.amount),
  }
}

export function factsOf(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeClass, values: Record<string, unknown> = {}, entity = entityOf(client)): { facts: Facts; flags: Record<string, boolean> } {
  const flags = { ...bookedFlags(db, client, fy, s, size), ...noteAnswers(db, fy).flags, ...recordsOf(db, fy).flags }
  const row = (id: string) => position(s, id)
  return {
    flags,
    facts: {
      pos: (id) => Boolean(row(id)?.amount || row(id)?.previous),
      value: (name) => Boolean(values[name] || values[`${name}_vj`]),
      flag: (name) => Boolean(flags[name]),
      legal: (name) => fits(entity, [name]),
      size: (name) => name === size,
    },
  }
}

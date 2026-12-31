import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { position } from '../../../core/reports/statements.ts'
import { type Energy, energyLaw, type Firm, type ReliefRow } from '../../../core/tax/reliefs/energy.ts'
import { aidKeys, aidQuestions, aidState, besideCapital, firmSizes, type FirmSize } from '../../../core/tax/reliefs/stateAid.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { fiscalYears } from '../clients/index.ts'
import { legalGroup } from '../reports/data.ts'
import { hgbStatement } from '../reports/service.ts'
import type { EnergyData } from './energy.ts'
import { type FormSection, section } from './form.ts'

const text = (max: number) => z.string().trim().max(max)
export const zFacts = z.object({
  identifier: text(40), branch: text(100), size: z.enum(Object.keys(firmSizes) as [FirmSize]).nullable(), fishery: z.boolean(), primary: z.boolean(),
  young: z.boolean(), covered: z.boolean(), answers: z.partialRecord(z.enum(aidKeys), z.boolean()),
})
export type Facts = z.output<typeof zFacts>

/** What describes the firm stays from year to year; the statements of the self-declaration are made anew each year. */
export function factsOf(db: Db, owner: Client, year: number, firm: Firm): Facts {
  const rows = db.all<{ year: number; facts: string }>("SELECT year, facts FROM energyYears WHERE clientId = ? AND year <= ? AND facts <> '{}' ORDER BY year DESC LIMIT 1", [owner.id, year])
  const known = rows[0] ? readRow(`Angaben zur Energiesteuer ${rows[0].year}`, rows[0], (r) => JSON.parse(r.facts) as Facts) : null
  if (known && rows[0]!.year === year) return known
  return { identifier: known?.identifier ?? owner.vatId ?? '', branch: known?.branch ?? '', size: known?.size ?? null, fishery: known?.fishery ?? false, primary: known?.primary ?? firm === 'farm', young: false, covered: false, answers: {} }
}

export interface Declaration {
  key: string
  kind: 'self' | 'refund' | 'notice'
  law: string
  year: number
  rows: ReliefRow[]
  amount: Cents
  due: string | null
}
export interface EnergySheet extends Declaration {
  title: string
  missing: string[]
  /** Why the relief has to be left alone. */
  stop: string[]
  sections: FormSection[]
}

export const quantity = (n: number, energy: Energy) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} ${energyLaw.energies[energy].unit}`
export const addressOf = (owner: Client) => [owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
const yesNo = (v: boolean | undefined) => (v === undefined ? 'noch offen' : v ? 'Ja' : 'Nein')

/** Capital and equity of the last balance sheet, for the question on lost capital. */
export function lastCapital(db: Db, owner: Client): { day: string; capital: Cents; equity: Cents; rest: Cents; lost: boolean } | null {
  if (legalGroup(owner) !== 'kapges') return null
  const fy = fiscalYears(db, owner.id).find((y) => y.end < today())
  if (!fy) return null
  const s = hgbStatement(db, owner.id, fy)
  const capital = position(s, 'passiva.A.I')?.amount ?? 0
  if (capital <= 0) return null
  const equity = (position(s, 'passiva.A')?.amount ?? 0) - (s.aktiva.find((n) => n.id === 'aktiva.F')?.amount ?? 0)
  return { day: fy.end, capital, equity, ...besideCapital({ capital, equity }) }
}

function selfDeclaration(db: Db, owner: Client, data: EnergyData): EnergySheet | null {
  const reliefs = data.reliefs.filter((r) => r.selfDeclaration)
  if (!reliefs.length) return null
  const { facts } = data
  const legal = legalGroup(owner)
  const state = aidState({ ...facts, legal })
  const capital = lastCapital(db, owner)
  const total = (id: string) => data.reliefs.filter((r) => r.id === id).reduce((n, r) => n + r.amount, 0)
  return {
    key: 'self', kind: 'self', law: `Vordruck ${energyLaw.selfDeclaration.form}`, title: energyLaw.selfDeclaration.title, year: data.year, rows: [], amount: 0, due: null, missing: state.missing, stop: state.reasons,
    sections: [
      section('Unternehmen', ['Name', owner.name], ['Anschrift', addressOf(owner)], ['Größe', facts.size && firmSizes[facts.size]], ['Jünger als drei Jahre', facts.young && 'Ja']),
      section('Beantragte Entlastungen', ...reliefs.map((r): [string, number] => [`${r.law}, ${data.year}`, total(r.id)])),
      section('Unternehmen in Schwierigkeiten und offene Rückforderungen', ...aidQuestions({ ...facts, legal }).map((q): [string, string] => [q.label, yesNo(facts.answers[q.key])]), ['Ein anderer muss alle Verluste übernehmen', facts.covered && 'Ja, die Schwierigkeiten zählen dann nicht']),
      ...(capital ? [section(`Nachweis aus der Bilanz zum ${formatDate(capital.day)}`, ['Gezeichnetes Kapital', capital.capital], ['Übriges Eigenkapital mit Gewinnen und Verlusten', capital.rest], ['Mehr als die Hälfte des Stammkapitals verloren', yesNo(capital.lost)])] : []),
      section('Ergebnis', ['Erklärung', state.missing.length ? 'Es fehlen noch Angaben' : state.reasons.length ? 'Ausschlussgrund liegt vor: keine Entlastung' : 'Kein Ausschlussgrund']),
    ],
  }
}

/** The sheets that go to customs beside the applications: form 1139 and the reports under the EnSTransV. */
export function energySheets(db: Db, owner: Client, data: EnergyData, declarations: Declaration[]): EnergySheet[] {
  const { facts } = data
  const missing = [!facts.identifier && 'Identifikator', !facts.branch && 'Wirtschaftszweig', !facts.size && 'Unternehmensgröße'].filter((m) => m !== false)
  const useName = (id: string) => energyLaw.uses.find((u) => u.id === id)!.label
  const reports = declarations.map((d): EnergySheet => ({
    ...d, missing, stop: [], title: d.kind === 'refund' ? `Erklärung nach § 5 EnSTransV für ${d.law}` : `Anzeige nach § 4 EnSTransV für ${d.law}`,
    sections: [
      section('Begünstigter', ['Name', owner.name], ['Anschrift', addressOf(owner)], ['Identifikator', facts.identifier || 'noch offen'], ['Wirtschaftszweig (WZ 2003)', facts.branch || 'noch offen'], ['Unternehmensgröße', facts.size ? firmSizes[facts.size] : 'noch offen'], ['Tätig in Fischerei oder Aquakultur', yesNo(facts.fishery)], ['Tätig in der landwirtschaftlichen Urerzeugung', yesNo(facts.primary)]),
      section('Begünstigung', ['Rechtsgrundlage', d.law], ['Kalenderjahr', String(d.year)], ...sumRows(d.rows).map((r): [string, string] => [`${energyLaw.energies[r.energy].label}, ${useName(r.use)}`, quantity(r.quantity, r.energy)]), [d.kind === 'refund' ? 'Ausgezahlte Entlastung' : 'Höhe der Begünstigung', d.amount]),
      section('Abgabe', ['Weg', 'Elektronisch an die Zollverwaltung (§ 7 EnSTransV)'], ['Spätestens am', formatDate(d.due)]),
    ],
  }))
  const own = selfDeclaration(db, owner, data)
  return own ? [own, ...reports] : reports
}
export const sheetNote = 'Zum Übertragen in das Formular der Zollverwaltung. Das Programm sendet nichts. Bitte prüfen Sie die Angaben mit dem Unternehmen, bevor es sie abgibt.'
const sumRows = (rows: ReliefRow[]): ReliefRow[] =>
  [...Map.groupBy(rows, (r) => `${r.energy}:${r.use}`).values()].map((list) => ({ ...list[0]!, quantity: Math.round(list.reduce((n, r) => n + r.quantity, 0) * 1000) / 1000 }))

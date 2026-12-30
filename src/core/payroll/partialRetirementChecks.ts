import law from '../../data/lohn/versorgung-altersteilzeit.json' with { type: 'json' }
import { addMonths, endOfMonth, formatDate, type IsoDate } from '../dates.ts'
import { formatEuro } from '../money.ts'
import type { Finding } from './checks.ts'
import { yearParams } from './params.ts'
import { retirementPhase } from './partialRetirement.ts'
import { pensionStart } from './partialRetirementKinds.ts'
import type { EmployeeRecord } from './record.ts'

const wholeMonths = (from: IsoDate, to: IsoDate) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7))
/** Longest protected credit without a guarantee: three times the monthly pay (§ 8a Abs. 1 AltTZG). */
export const needsSecurity = (p: { model: string; start: IsoDate; leave: IsoDate | null }) => p.model === 'block' && p.leave !== null && wholeMonths(p.start, p.leave) > law.sicherungAbMonatsentgelten

/** Missing or implausible data of an agreement on partial retirement. */
export function retirementFindings(e: EmployeeRecord, month: string): Finding[] {
  const p = e.partialRetirement
  if (!p) return []
  const list: Finding[] = []
  const stop = (text: string, field: Finding['field'] = 'partialRetirement') => void list.push({ level: 'stop', field, text })
  const hint = (text: string, field: Finding['field'] = 'partialRetirement') => void list.push({ level: 'hint', field, text })
  if (!p.start.endsWith('-01') || (p.leave && !p.leave.endsWith('-01')) || p.end !== endOfMonth(p.end)) stop('Altersteilzeit: Beginn und Freistellung liegen auf dem Ersten, das Ende auf dem Letzten eines Monats.')
  if (p.end <= p.start || (p.leave && (p.leave <= p.start || p.leave > p.end))) stop('Altersteilzeit: Beginn, Freistellung und Ende stehen nicht in der richtigen Reihenfolge.')
  if (p.model === 'block' && !p.leave) stop('Altersteilzeit: Für das Blockmodell fehlt der Beginn der Freistellung.')
  if (p.topUp < law.aufstockungMindest) stop(`Altersteilzeit: Die Aufstockung liegt unter ${law.aufstockungMindest} % (§ 3 Abs. 1 Nr. 1a AltTZG).`)
  if (p.pension < law.rentenbeitragMindest) stop(`Altersteilzeit: Die zusätzlichen Rentenbeiträge liegen unter ${law.rentenbeitragMindest} % des Regelarbeitsentgelts (§ 3 Abs. 1 Nr. 1b AltTZG).`)
  if (p.model === 'block' && p.leave && p.end > p.start) {
    const [work, leave] = [wholeMonths(p.start, p.leave), wholeMonths(p.leave, p.end) + 1]
    if (work !== leave) hint(`Altersteilzeit: Arbeitsphase (${work} Monate) und Freistellung (${leave} Monate) sind nicht gleich lang.`)
    if (work + leave > 36) hint('Altersteilzeit: Ein Blockmodell über mehr als drei Jahre braucht einen Tarifvertrag oder eine Regelung auf seiner Grundlage (§ 2 Abs. 2 Nr. 1 AltTZG).')
  }
  if (e.birthDate) {
    if (addMonths(e.birthDate, law.mindestalter * 12) > p.start) stop(`Altersteilzeit ist erst ab ${law.mindestalter} Jahren möglich (§ 2 Abs. 1 Nr. 1 AltTZG).`)
    const pension = pensionStart(e.birthDate)
    if (p.end >= pension) hint(`Altersteilzeit: Ab dem ${formatDate(pension)} ist die Regelaltersgrenze erreicht. Danach ist die Aufstockung nicht mehr steuerfrei (R 3.28 Abs. 2 LStR), das Programm rechnet sie bis zum vereinbarten Ende steuerfrei. Bitte das Ende prüfen.`)
  }
  const phase = retirementPhase(e, month)
  if (!phase) return list
  // Released from work there is no claim to Krankengeld any more: the reduced rate counts, for the subsidy to a private insurance as well (§ 243 SGB V).
  if (phase === 'leave' && e.privateSickPay && (e.contributionGroup[0] === '9' || (e.contributionGroup[0] === '0' && (e.privateHealth || e.voluntary?.selfPays)))) hint('Altersteilzeit: In der Freistellung gibt es kein Krankengeld mehr, der Zuschuss zur Krankenversicherung folgt dem ermäßigten Beitragssatz. Bitte „Mit Anspruch auf Krankengeld“ ausschalten.', 'privateSickPay')
  if (phase === 'leave' && e.contributionGroup[0] === '1') hint('Altersteilzeit: In der Freistellung gibt es kein Krankengeld mehr. Bitte an erster Stelle der Beitragsgruppen 3 eintragen (ermäßigter Beitragssatz, § 243 SGB V).', 'contributionGroup')
  const monthly = Math.round((e.payKind === 'hourly' ? (p.hours * 13 * e.salary) / 3 : e.salary) / 2)
  const least = yearParams(Math.min(2027, Math.max(2025, Number(month.slice(0, 4))))).minijob.grenzeMonat
  if (monthly && monthly <= least) stop(`Altersteilzeit: Das halbe Entgelt von ${formatEuro(monthly)} liegt nicht über der Minijob-Grenze von ${formatEuro(least)} (§ 2 Abs. 1 Nr. 2 AltTZG).`)

  if (needsSecurity(p)) {
    if (!p.security) hint('Das Wertguthaben ist nicht gegen Insolvenz gesichert. Die Sicherung ist mit der ersten Gutschrift Pflicht (§ 8a Abs. 1 AltTZG).')
    else if (!p.shown || addMonths(p.shown, 6) < `${month}-01`) hint('Der Nachweis über die Insolvenzsicherung ist fällig: mit der ersten Gutschrift und danach alle sechs Monate in Textform (§ 8a Abs. 3 AltTZG).')
  }
  if (e.end && e.end < p.end && e.end <= endOfMonth(`${month}-01`)) hint(`Die Altersteilzeit endet vor dem vereinbarten ${formatDate(p.end)}. Das restliche Wertguthaben gehört ausgezahlt (Störfall).`, 'end')
  return list
}

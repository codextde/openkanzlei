import { type Cents, formatEuro, sum } from '../../money.ts'
import { type Master, missingMaster } from './master.ts'
import { allowed, type Ebilanz } from './model.ts'
import type { Taxonomy } from './taxonomy.ts'

export interface Finding {
  /** error: the report is wrong or would be refused. hint: a person should look at it. */
  level: 'error' | 'hint'
  text: string
  accounts?: string[]
  /** Master data field to fill in. */
  field?: string
  /** Position the finding belongs to. */
  element?: string
}

/** Checks before sending; the numbers follow the technical guide of the tax administration. */
export function checkEbilanz(e: Ebilanz, m: Master, taxonomy: Taxonomy): Finding[] {
  const out: Finding[] = []
  const error = (text: string, more: Partial<Finding> = {}) => void out.push({ level: 'error', text, ...more })
  const hint = (text: string, more: Partial<Finding> = {}) => void out.push({ level: 'hint', text, ...more })
  const byId = new Map(taxonomy.positions.filter((p) => p.statement !== 'gcd').map((p) => [p.id, p]))
  const label = (id: string) => byId.get(id)?.label ?? id
  const value = (id: string): Cents => e.values.get(id) ?? 0

  for (const missing of missingMaster(m, e.form)) out.push({ level: m.final ? 'error' : 'hint', ...missing })
  if (e.form === 'KSt' && m.partners.length && Math.abs(sum(m.partners.map((p) => p.numerator / p.denominator)) - 1) > 0.0001) hint('Die Anteile ergeben zusammen nicht 100 %.', { field: 'partners' })

  const homeless = e.placements.filter((p) => !p.element && p.amount !== 0)
  if (homeless.length) error(`Ohne Position in der Taxonomie: ${homeless.map((p) => `${p.nr} ${p.name}`).join(', ')}.`, { accounts: homeless.map((p) => p.nr) })
  const wide = e.placements.filter((p) => p.source === 'wide' && p.amount !== 0)
  if (wide.length) hint('Nur grob zugeordnet, bitte prüfen.', { accounts: wide.map((p) => p.nr) })

  for (const id of e.values.keys()) {
    const p = byId.get(id)
    const accounts = e.placements.filter((a) => a.element === id).map((a) => a.nr)
    if (!p) error(`Die Position ${id} gibt es in der Taxonomie ${taxonomy.version} nicht.`, { accounts, element: id })
    else if (!allowed(p, e.form, e.standard, e.special)) error(`„${label(id)}“ ist ${e.form === 'MU' || p.forms.includes(e.form) ? (e.standard === 'HGBM' ? 'in der Handelsbilanz' : 'in der Steuerbilanz') : 'für diese Rechtsform'} nicht zulässig.`, { accounts, element: id })
  }

  const children = new Map<string, Cents>()
  const parents = new Set<string>()
  for (const [id, amount] of e.values) {
    const p = byId.get(id)
    if (!p?.calc || !p.parent) continue
    parents.add(p.parent)
    children.set(p.parent, (children.get(p.parent) ?? 0) + p.calc * amount)
  }
  for (const id of parents) if (children.get(id) !== value(id)) error(`Die Summe „${label(id)}“ stimmt nicht: ${formatEuro(value(id))} statt ${formatEuro(children.get(id)!)}.`, { element: id })
  const divisible = new Set([...byId.values()].filter((p) => p.calc && allowed(p, e.form, e.standard, e.special)).map((p) => p.parent))
  for (const [id, amount] of e.values) if (byId.get(id)?.must === 'sum' && amount !== 0 && !parents.has(id) && divisible.has(id)) error(`„${label(id)}“ braucht mindestens eine Unterposition.`, { element: id, accounts: e.placements.filter((a) => a.element === id).map((a) => a.nr) })

  if (value('bs.ass') !== value('bs.eqLiab')) error(`Aktiva und Passiva stimmen nicht überein: ${formatEuro(value('bs.ass'))} gegen ${formatEuro(value('bs.eqLiab'))}.`)
  if (value('is.netIncome') !== e.profit) error(`Der Jahresüberschuss der GuV (${formatEuro(value('is.netIncome'))}) weicht vom Ergebnis der Buchführung ab (${formatEuro(e.profit)}).`)
  if (value('BVV.profitLoss') !== value('is.netIncome')) error(`Der Betriebsvermögensvergleich ergibt ${formatEuro(value('BVV.profitLoss'))}, die GuV ${formatEuro(value('is.netIncome'))}. Bitte Vorjahreskapital, Entnahmen und Einlagen prüfen.`)
  if (e.parts.includes('EV')) {
    const shown = value(e.form === 'PG' ? 'bs.eqLiab.equity.profitLossPartnershipsHGBs264c' : 'bs.eqLiab.equity.profitLoss')
    if (shown !== value('incomeUse.gainLoss')) error(`Der Bilanzgewinn (${formatEuro(shown)}) weicht von der Ergebnisverwendung ab (${formatEuro(value('incomeUse.gainLoss'))}).`)
    if (value('bs.eqLiab.equity.retainedEarnings') || value('bs.eqLiab.equity.netIncome')) error('Neben dem Bilanzgewinn stehen noch Gewinnvortrag oder Jahresüberschuss in der Bilanz. Bitte den Vortrag in die Ergebnisverwendung umbuchen.')
  }

  const proofs = new Map<string, Cents>()
  for (const p of e.proofs) proofs.set(p.element, (proofs.get(p.element) ?? 0) + p.amount)
  for (const [id, amount] of proofs) if (amount !== value(id)) error(`Der Kontennachweis zu „${label(id)}“ ergibt ${formatEuro(amount)}, die Position ${formatEuro(value(id))}.`, { element: id })

  if (e.form === 'PG') {
    if (e.partners.length === 0) error('Die Kapitalkontenentwicklung fehlt. Bitte die Gesellschafter mit ihren Konten erfassen.', { field: 'partners' })
    const shares = sum(e.partners.map((p) => p.share))
    if (e.partners.length && shares !== e.profit) error(`Die Ergebnisanteile der Gesellschafter (${formatEuro(shares)}) ergeben nicht das Jahresergebnis (${formatEuro(e.profit)}).`, { field: 'partners' })
    const closing = sum(e.partners.map((p) => p.opening + p.deposits - p.withdrawals + p.transfers + p.share))
    if (e.partners.length && closing !== value('BVV.profitLoss.assetsCurrentYear')) error(`Die Kapitalkonten der Gesellschafter (${formatEuro(closing)}) ergeben nicht das Eigenkapital (${formatEuro(value('BVV.profitLoss.assetsCurrentYear'))}).`, { field: 'partners' })
  }
  if (e.form !== 'KSt') {
    const nonDeductible = ['entertainment.nonDeductible', 'gifts.nondeductible'].some((id) => value(`is.netIncome.regular.operatingTC.otherCost.limitedDeductible.${id}`))
    if (nonDeductible && !value('fpl.additions.nonDeductableExpEStG4_5EStG4_7')) error('Es sind nicht abzugsfähige Betriebsausgaben gebucht, aber in der steuerlichen Gewinnermittlung nicht hinzugerechnet.')
    if (value('is.netIncome.tax') > 0 && !value('fpl.additions.tradeTaxEStG4_5b') && !value('fpl.additions.otherPersonalTax')) error('Es sind Ertragsteuern gebucht, aber in der steuerlichen Gewinnermittlung nicht hinzugerechnet.')
  }
  if (!m.final) hint('Der Bericht ist als vorläufig gekennzeichnet. Nur ein endgültiger Bericht erfüllt die Abgabepflicht.')
  return out.sort((a, b) => Number(a.level === 'hint') - Number(b.level === 'hint'))
}

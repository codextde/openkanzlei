import type { Cents } from '../../money.ts'
import { mulDiv, type State } from '../est.ts'
import { areaBase, soilValue } from './area.ts'
import { farmValue } from './farm.ts'
import { federalValue } from './federal.ts'
import { euro, federalRate, number, permille, T } from './tables.ts'
import { splitBase } from './procedure.ts'
import { type Assessment, type Facts, type Group, isHousing, type Line, modelOf } from './types.ts'

const pct = (share: number): number => Math.min(100, Math.max(0, share))
/** Reductions of the rate in 1/1,000,000: § 15 Abs. 2 to 5 GrStG and § 40 Abs. 3 to 7 LGrStG add up. */
function reductions(facts: Facts, bw: boolean): { rate: number; lines: Line[] } {
  const rules = bw ? T.bw : T.reductions
  const lines: Line[] = []
  let rate = 0
  const add = (label: string, percent: number, share: number) => {
    if (!share) return
    rate += Math.round(percent * share * 100)
    lines.push({ label: share === 100 ? label : `${label}, ${number(share)} % der Fläche`, value: `– ${number((percent * share) / 100)} %` })
  }
  if (bw && facts.living) add('Überwiegend Wohnen', T.bw.housing, 100)
  if (bw || isHousing(facts.kind)) {
    const social = pct(facts.social)
    add('Wohnraumförderung', rules.social, social)
    add('Wohnungsgesellschaft oder Genossenschaft', rules.company, Math.min(pct(facts.company), 100 - social))
  }
  if (facts.kind !== 'vacant') add('Baudenkmal', rules.monument, pct(facts.monument))
  return { rate, lines }
}

/** Value and Messbetrag of a property for one tax year from 2025. */
export function assess(state: State, facts: Facts, year: number): Assessment {
  const model = modelOf(state)
  const notes: string[] = []
  const shares = (facts.shares ?? []).length > 1 ? facts.shares! : null
  const whole = !shares && facts.split >= 100
  const part = (full: Cents): Cents => (shares ? splitBase(full, shares)[0]! : facts.split >= 100 ? full : mulDiv(full, Math.round(facts.split * 100), 10_000))
  const shareLine = (full: Cents): Line[] => whole ? [] : shares
    ? splitBase(full, shares).map((cents, i) => ({ label: `Anteil ${shares[i]!.place || (i ? 'der anderen Gemeinde' : 'dieser Gemeinde')}, ${number(shares[i]!.size)} ${facts.kind === 'farm' ? '€ Reinertrag' : 'm²'} (§ 22 GrStG)`, value: euro(cents), strong: i === 0 }))
    : [{ label: `Anteil dieser Gemeinde ${number(facts.split)} % (§ 22 GrStG)`, value: euro(part(full)), strong: true }]

  if (facts.kind !== 'farm' && model !== 'bund' && model !== 'bw') {
    const r = areaBase(state, model, facts, year)
    if ((model === 'he' || model === 'ni') && !facts.average) notes.push('Der durchschnittliche Bodenrichtwert der Gemeinde fehlt. Bis dahin rechnet das Programm mit dem Faktor 1,00.')
    const groups = whole ? r.groups : r.groups.map((g, i) => (i === 2 ? { ...g, lines: [...g.lines, ...shareLine(r.base)] } : g))
    return { model, value: r.value, valueLabel: 'Äquivalenzbeträge', fullBase: r.base, base: part(r.base), landBase: r.landBase, groups, notes }
  }

  const bw = model === 'bw'
  const found = facts.kind === 'farm' ? farmValue(facts.farm!) : bw ? soilValue(facts) : federalValue(state, facts)
  const { rate, source } = facts.kind === 'farm' ? { rate: T.farmRate.value, source: bw ? '§ 40 Abs. 1 LGrStG' : '§ 14 GrStG' } : bw ? { rate: T.bw.value, source: T.bw.source } : federalRate(state, facts.kind, year)
  const less = facts.kind === 'farm' ? { rate: 0, lines: [] } : reductions(facts, bw)
  const full = mulDiv(found.value, rate * (1_000_000 - less.rate), 100_000 * 1_000_000)
  const group: Group = {
    title: 'Steuermessbetrag', law: source,
    lines: [{ label: 'Messzahl', value: permille(rate) }, ...less.lines, { label: `${euro(found.value)} × ${number((rate * (1_000_000 - less.rate)) / 100_000_000)} ‰`, value: euro(full), strong: true }, ...shareLine(full)],
  }
  return { model, value: found.value, valueLabel: 'Grundsteuerwert', fullBase: full, base: part(full), landBase: null, groups: [...found.groups, group], notes: [...notes, ...found.notes] }
}

/** Yearly tax; three states cut the cent (Art. 1 Abs. 1 BayGrStG, § 1 Abs. 1 HmbGrStG, § 2 Abs. 1 NGrStG). */
export function yearlyTax(state: State, base: Cents, rate: number): Cents {
  const model = modelOf(state)
  return mulDiv(base, Math.round(rate * 100), 10_000, model === 'by' || model === 'hh' || model === 'ni' ? 'down' : 'near')
}

/** A new value is only determined above a limit of 15,000 euro (§ 222 Abs. 1 BewG, § 16 Abs. 1 LGrStG); the states that count areas have no limit. */
export function newValueNeeded(before: Assessment, after: Assessment): boolean {
  if (before.model === 'bund' || before.model === 'bw') return Math.abs((after.value ?? 0) - (before.value ?? 0)) > 1_500_000
  return after.base !== before.base || after.value !== before.value
}

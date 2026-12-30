import { type IsoDate, year as yearOf } from '../dates.ts'
import { type Cents, percentOf, round, sum } from '../money.ts'
import { ageAt } from './capital.ts'

export const assetKinds = { cash: 'Konten und Tagesgeld', securities: 'Wertpapiere', home: 'Selbst genutzte Immobilie', rented: 'Vermietete Immobilie', business: 'Unternehmen, Beteiligung', insurance: 'Lebens- und Rentenversicherung', movables: 'Fahrzeuge, Kunst, Schmuck', other: 'Sonstiges' } as const
export type AssetKind = keyof typeof assetKinds
export const insuranceKinds = { liability: 'Privathaftpflicht', disability: 'Berufsunfähigkeit', life: 'Risikoleben', home: 'Wohngebäude', household: 'Hausrat', legal: 'Rechtsschutz', health: 'Krankenversicherung', accident: 'Unfall', other: 'Sonstige' } as const
export type InsuranceKind = keyof typeof insuranceKinds

export interface WealthInput {
  /** Balance date. */
  date: IsoDate
  persons: { name: string; birthDate: IsoDate | null }[]
  assets: { label: string; kind: AssetKind; owner: string; value: Cents }[]
  debts: { label: string; owner: string; rest: Cents; /** Percent. */ rate: number; monthly: Cents }[]
  income: { label: string; monthly: Cents }[]
  expenses: { label: string; group: ExpenseGroup; monthly: Cents }[]
  insurance: { label: string; kind: InsuranceKind; person: string; sum: Cents; premiumYear: Cents }[]
  pensions: { label: string; person: string; /** In today's money. */ monthly: Cents; fromAge: number; /** Deduction for tax and health insurance, percent. */ deduction: number; /** Yearly rise, percent. */ rise: number }[]
  goal: { retireAge: number; untilAge: number; /** Net need per month in today's money. */ need: Cents; inflation: number; returnBefore: number; returnAfter: number; /** Saved per month for old age. */ saving: Cents; savingRise: number; /** Kinds of assets that may be used up. */ use: AssetKind[] }
}
export const expenseGroups = { living: 'Haushalt', home: 'Wohnen', mobility: 'Mobilität', children: 'Kinder', leisure: 'Freizeit und Urlaub', insurance: 'Versicherungen', taxes: 'Steuern', other: 'Sonstiges' } as const
export type ExpenseGroup = keyof typeof expenseGroups

export interface WealthResult {
  assets: Cents
  debts: Cents
  net: Cents
  /** Per kind and per owner, largest first. */
  byKind: { label: string; value: Cents }[]
  byOwner: { label: string; value: Cents }[]
  budget: { income: Cents; expenses: Cents; payments: Cents; premiums: Cents; left: Cents; groups: { label: string; value: Cents }[] }
  retirement: {
    age: number
    startYear: number
    /** Monthly amounts at the start of retirement. */
    need: Cents
    pensions: Cents
    gap: Cents
    /** Capital at the start, and what the gap takes until the end. */
    capital: Cents
    required: Cents
    shortfall: Cents
    /** Extra saving per month from now on that closes the shortfall. */
    extraSaving: Cents
    /** Age when the capital is used up; null: it lasts. */
    lastsUntil: number | null
    path: { year: number; age: number; capital: Cents }[]
  } | null
  checks: { ok: boolean; text: string }[]
}

const group = <T>(rows: T[], label: (row: T) => string, value: (row: T) => Cents) => {
  const map = new Map<string, Cents>()
  for (const r of rows) map.set(label(r), (map.get(label(r)) ?? 0) + value(r))
  return [...map].map(([l, v]) => ({ label: l, value: v })).filter((x) => x.value !== 0).sort((a, b) => b.value - a.value)
}

function retirement(w: WealthInput): WealthResult['retirement'] {
  const oldest = w.persons.find((p) => p.birthDate)
  if (!oldest) return null
  const g = w.goal
  const age = ageAt(oldest.birthDate!, w.date)
  const years = Math.max(0, g.retireAge - age)
  const grow = (amount: number, percent: number, n: number) => amount * (1 + percent / 100) ** n
  const ages = w.persons.map((p) => (p.birthDate ? ageAt(p.birthDate, w.date) : age))
  /** Net pensions in the year `n` from today; each starts with the age of its person. */
  const pensionsIn = (n: number) =>
    sum(w.pensions.map((p) => {
      const at = w.persons.findIndex((x) => x.name === p.person)
      return (at < 0 ? age : ages[at]!) + n >= p.fromAge ? round(grow(p.monthly - percentOf(p.monthly, p.deduction), p.rise, n)) : 0
    }))
  const gapIn = (n: number) => round(grow(g.need, g.inflation, n)) - pensionsIn(n)
  let capital = sum(w.assets.filter((a) => g.use.includes(a.kind)).map((a) => a.value))
  const path = [{ year: yearOf(w.date), age, capital }]
  const paid = (n: number) => 12 * round(grow(g.saving, g.savingRise, n))
  for (let n = 0; n < years; n++) {
    capital = round(grow(capital, g.returnBefore, 1) + paid(n) * (1 + g.returnBefore / 200))
    path.push({ year: yearOf(w.date) + n + 1, age: age + n + 1, capital })
  }
  const start = capital
  const end = Math.max(g.untilAge, g.retireAge)
  let required = 0
  for (let n = years; age + n < end; n++) required += Math.max(0, 12 * gapIn(n)) / (1 + g.returnAfter / 100) ** (n - years + 0.5)
  let lastsUntil: number | null = null
  for (let n = years; age + n < end; n++) {
    capital = round(grow(capital, g.returnAfter, 1) - 12 * Math.max(0, gapIn(n)) * (1 + g.returnAfter / 200))
    if (capital < 0 && lastsUntil === null) lastsUntil = age + n
    path.push({ year: yearOf(w.date) + n + 1, age: age + n + 1, capital: Math.max(0, capital) })
    capital = Math.max(0, capital)
  }
  const shortfall = Math.max(0, round(required) - start)
  let one = 0
  for (let n = 0; n < years; n++) one = grow(one, g.returnBefore, 1) + 12 * grow(1, g.savingRise, n) * (1 + g.returnBefore / 200)
  return { age, startYear: yearOf(w.date) + years, need: round(grow(g.need, g.inflation, years)), pensions: pensionsIn(years), gap: Math.max(0, gapIn(years)), capital: start, required: round(required), shortfall, extraSaving: shortfall && one ? round(shortfall / one) : 0, lastsUntil, path }
}

/** Private balance sheet, budget and retirement plan of a household. */
export function assessWealth(w: WealthInput): WealthResult {
  const assets = sum(w.assets.map((a) => a.value))
  const debts = sum(w.debts.map((d) => d.rest))
  const income = sum(w.income.map((x) => x.monthly))
  const expenses = sum(w.expenses.map((x) => x.monthly))
  const payments = sum(w.debts.map((d) => d.monthly))
  const premiums = round(sum(w.insurance.map((x) => x.premiumYear)) / 12)
  const left = income - expenses - payments - premiums
  const has = (kind: InsuranceKind) => w.insurance.filter((x) => x.kind === kind)
  const life = sum(has('life').map((x) => x.sum))
  const cash = sum(w.assets.filter((a) => a.kind === 'cash').map((a) => a.value))
  const checks: WealthResult['checks'] = []
  if (expenses) checks.push({ ok: cash >= 3 * expenses, text: cash >= 3 * expenses ? 'Die Rücklage auf Konten deckt mindestens drei Monatsausgaben.' : 'Die Rücklage auf Konten liegt unter drei Monatsausgaben.' })
  checks.push({ ok: has('liability').length > 0, text: has('liability').length ? 'Eine Privathaftpflicht ist da.' : 'Eine Privathaftpflicht fehlt in der Übersicht.' })
  if (income) checks.push({ ok: has('disability').length > 0, text: has('disability').length ? `Berufsunfähigkeit ist mit ${(sum(has('disability').map((x) => x.sum)) / 100).toLocaleString('de-DE')} € im Monat abgesichert.` : 'Berufsunfähigkeit ist nicht abgesichert.' })
  if (debts) checks.push({ ok: life >= debts, text: life >= debts ? 'Risikolebensversicherungen decken die Schulden.' : 'Risikolebensversicherungen decken die Schulden nicht.' })
  checks.push({ ok: left >= 0, text: left >= 0 ? 'Die Einnahmen decken Ausgaben, Raten und Beiträge.' : 'Die Ausgaben sind höher als die Einnahmen.' })
  return {
    assets, debts, net: assets - debts,
    byKind: group(w.assets, (a) => assetKinds[a.kind], (a) => a.value),
    byOwner: group([...w.assets.map((a) => ({ owner: a.owner, value: a.value })), ...w.debts.map((d) => ({ owner: d.owner, value: -d.rest }))], (x) => x.owner || 'Gemeinsam', (x) => x.value),
    budget: { income, expenses, payments, premiums, left, groups: group(w.expenses, (e) => expenseGroups[e.group], (e) => e.monthly) },
    retirement: retirement(w), checks,
  }
}

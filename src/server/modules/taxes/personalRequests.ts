import { year as yearOf } from '../../../core/dates.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { computeEst, type EstInput, type EstPerson, type EstYear, saverAllowance, tariffFree } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { estInputs, estReader, hasSpouse, isEstYear } from './est.ts'
import type { Outcome } from './figures.ts'
import { estForm } from './forms/est.ts'
import type { RequestKey } from './forms/requests.ts'
import { type Data, groupKey, only, type Person, Reader, type Suggestions } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { Filler, nameParts, putAddress } from './registrationData.ts'
import { snapshot } from './snapshot.ts'
import { lossAt, type ReturnRow } from './store.ts'

const people: Person[] = ['A', 'B']
type Add = (level: Hint['level'], topic: string, text: string) => void

const lastEst = (db: Db, clientId: number, year: number): ReturnRow | null => db.one<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND kind = 'est' AND year <= ? ORDER BY year DESC LIMIT 1", [clientId, year])
/** Lists of the income tax return that also belong into the wage tax application. */
const lists = ['commute', 'donation', 'child', 'careFor', 'support'] as const
const singles = ['costs', 'special', 'education', 'disability'] as const

/** Entries a new application starts with: what the last income tax return says about every year. */
export function firstEntries(db: Db, c: Client, key: RequestKey, year: number): Data {
  const row = lastEst(db, c.id, year)
  if (!row || (key !== 'wageRelief' && key !== 'nv')) return {}
  const all = snapshot(estReader(db, c, row.year, row))
  const wanted = key === 'nv' ? ['child'] : lists.flatMap((id) => [id, `${id}:A`, `${id}:B`])
  const fields = key === 'nv' ? ['firstName', 'birthDate'] : null
  return Object.fromEntries(wanted.filter((k) => all[k]).map((k) => [k, all[k]!.map((i) => (fields ? { id: i.id, values: Object.fromEntries(Object.entries(i.values).filter(([f]) => fields.includes(f))) } : i))]))
}

/** Names, wages and costs from the last income tax return, otherwise from the master data. */
export function personalData(db: Db, c: Client, key: 'wageRelief' | 'nv' | 'taxClass', year: number): Suggestions {
  const f = new Filler()
  const row = lastEst(db, c.id, year)
  if (row) {
    const r = estReader(db, c, row.year, row)
    const source = `Einkommensteuer ${row.year}`
    const put = (group: string, field: string, value: Cents) => value !== 0 && f.one(group, field, value, source)
    for (const p of people) {
      const person = r.one('person', p)
      for (const field of ['firstName', 'lastName', 'birthDate', 'taxId', ...(key === 'nv' ? ['occupation'] : [])]) f.one(`person:${p}`, field, person.value(field), source)
      if (key === 'nv') continue
      put(`income:${p}`, 'gross', sum(r.list('job', p).map((j) => j.money('gross'))) + sum(r.list('civil', p).map((x) => x.money('amount'))))
      put(`income:${p}`, 'pension', sum(r.list('civil', p).map((x) => x.money('amount'))))
    }
    f.one('couple', 'married', r.one('couple').value('married'), source)
    if (key === 'nv' && isEstYear(row.year)) estInputs(r, c, row.year, 'joint')[0]!.persons.forEach((person, i) => expectedFrom(person, `expected:${people[i]!}`, put))
    if (key === 'nv') for (const p of people) f.one(`expected:${p}`, 'pensionStart', r.list('pension', p).find((x) => (x.text('kind') || 'statutory') === 'statutory')?.value('start'), source)
    if (key === 'wageRelief') for (const id of singles) {
      const group = r.one(id, id === 'special' ? undefined : 'A').group
      for (const p of group.perPerson ? people : [undefined]) for (const field of group.fields) f.one(groupKey(group, p), field.id, r.one(id, p).value(field.id), source)
    }
    if (key === 'nv') {
      f.one('before', 'assessed', true, source)
      f.one('before', 'taxNumber', c.taxNumber)
    }
  }
  const name = nameParts(c.contact ?? c.name)
  f.one('person:A', 'firstName', name.firstName)
  f.one('person:A', 'lastName', name.lastName)
  f.one('person:A', 'taxId', c.taxId)
  putAddress(f, 'person:A', c)
  if (key === 'nv') f.one('person:A', 'phone', c.phone)
  return f.suggestions
}
function expectedFrom(p: EstPerson, group: string, put: (group: string, field: string, value: Cents) => unknown): void {
  put(group, 'farm', p.farming ?? 0)
  put(group, 'trade', sum((p.business ?? []).map((b) => b.profit)))
  put(group, 'free', sum(p.selfEmployed ?? []))
  put(group, 'wages', p.employment?.wages ?? 0)
  put(group, 'civil', sum((p.employment?.civilPensions ?? []).map((x) => x.amount)))
  put(group, 'dividends', p.capital?.other ?? 0)
  put(group, 'gains', p.capital?.shares ?? 0)
  put(group, 'rent', sum((p.rental ?? []).map((x) => x.income - x.expenses)))
  put(group, 'pension', sum((p.pensions ?? []).filter((x) => x.startYear < 2058).map((x) => x.amount)))
  put(group, 'company', sum((p.pensions ?? []).filter((x) => x.startYear >= 2058).map((x) => x.amount)))
  put(group, 'annuity', sum((p.annuities ?? []).map((x) => x.amount)))
}

const view = (headline: Outcome['headline']): Outcome => ({ steps: [], warnings: [], total: null, payable: null, lossForward: 0, headline })

// ---------------------------------------------------------------------------------------------------------------------
// § 39a EStG

/** § 39a Abs. 2 Satz 4 EStG */
export const wageReliefLimit: Cents = 600_00
/**
 * The allowance is what the entries take off the income beside the wages alone. For the limit, illness counts in full,
 * and lump sums for disability as well as household bills do not count at all.
 */
export function wageRelief(r: Reader, c: Client, year: EstYear): { counted: Cents; allowance: Cents } | null {
  const data = snapshot(r)
  const wages: Data = Object.fromEntries(people.flatMap((p) => {
    const income = r.one('income', p)
    const [gross, pension] = [income.money('gross'), income.money('pension')]
    return gross ? [[`job:${p}`, [{ id: only, values: { gross: gross - pension } }]], ...(pension ? [[`civil:${p}`, [{ id: only, values: { amount: pension } }]]] : [])] : []
  }))
  if (!Object.keys(wages).length) return null
  const run = (entries: Data) => computeEst(estInputs(new Reader(estForm, { ...wages, ...entries }), c, year, 'joint')[0]!)
  const names = pick(data, ['person:A', 'person:B'])
  const base = run(names)
  const less = (entries: Data) => base.income - run({ ...names, ...entries }).income
  const children = (fields: string[]): Data => (data.child ? { child: data.child.map((x) => ({ id: x.id, values: Object.fromEntries(Object.entries(x.values).filter(([f]) => ['birthDate', 'share', ...fields].includes(f))) })) } : {})
  const of = (...ids: string[]) => pick(data, ids.flatMap((id) => [id, `${id}:A`, `${id}:B`]))

  const special = less({ ...of('special', 'donation', 'education'), ...children(['childcare', 'schoolFees']) })
  const lumpSum = -(base.steps.find((s) => s.law === '§ 10c EStG')?.amount ?? 0)
  const counted = less(of('commute', 'costs')) + (special > 0 ? special + lumpSum : 0) + less({ ...of('support', 'careFor'), ...children(['alone', 'training']) }) + sum(r.list('burden').map((b) => b.money('amount') - b.money('refunded')))
  const full = run(pick(data, Object.keys(data).filter((k) => !/^(income|simple|losses)/.test(k))))
  return { counted, allowance: base.income - full.income + 4 * (full.credits.household + full.credits.energy) + r.one('losses').money('amount') }
}
const pick = (data: Data, keys: string[]): Data => Object.fromEntries(keys.filter((k) => data[k]).map((k) => [k, data[k]!]))

export function wageReliefOutcome(r: Reader, c: Client, year: number): Outcome | null {
  const result = isEstYear(year) ? wageRelief(r, c, year) : null
  return result && view([{ label: 'Zählt für die Grenze von 600 €', amount: result.counted }, { label: 'Freibetrag im Jahr, geschätzt', amount: result.allowance }])
}
export function wageReliefHints(r: Reader, outcome: Outcome | null, add: Add): void {
  if (people.some((p) => r.one('simple', p).flag('same') || r.one('simple', p).has('less'))) return
  if (!outcome) return add('wrong', 'person', 'Der erwartete Jahresarbeitslohn fehlt. Ohne ihn lässt sich der Freibetrag nicht schätzen.')
  const always = people.some((p) => r.one('disability', p).filled || r.one('disability', p).has('degree') || r.one('disability', p).flag('helpless') || r.one('disability', p).flag('survivor')) || r.list('household').some((h) => h.filled) || r.one('losses').filled
  if (outcome.headline[0]!.amount > wageReliefLimit) return
  if (!always) add('wrong', 'arbeit', 'Der Antrag ist erst möglich, wenn die Ausgaben zusammen mehr als 600 € betragen (§ 39a Abs. 2 Satz 4 EStG). Werbungskosten zählen dabei nur über 1.230 €.')
  else add('check', 'arbeit', 'Werbungskosten, Sonderausgaben und Krankheitskosten liegen zusammen nicht über 600 € und zählen deshalb nicht. Pauschbetrag für Behinderung, Haushalt und Verluste gehen auch so.')
}

// ---------------------------------------------------------------------------------------------------------------------
// § 44a EStG

function expectedPerson(r: Reader, p: Person): EstPerson {
  const e = r.one('expected', p)
  const birthDate = r.one('person', p).date('birthDate')
  const start = (field: string) => (e.has(field) ? yearOf(e.date(field)!) : 2005)
  const full = e.money('company') + e.money('recurring')
  const works = e.money('wages') || e.money('civil')
  return {
    birthDate, farming: e.money('farm') || undefined, business: e.money('trade') ? [{ profit: e.money('trade') }] : undefined, selfEmployed: e.money('free') ? [e.money('free')] : undefined,
    employment: works ? { wages: e.money('wages'), expenses: e.money('wageCosts'), civilPensions: e.money('civil') ? [{ amount: e.money('civil'), startYear: start('civilStart') }] : [], civilPensionExpenses: e.money('civilCosts') } : undefined,
    capital: { other: e.money('dividends') + e.money('funds'), shares: e.money('gains') }, rental: e.money('rent') ? [{ income: e.money('rent'), expenses: 0 }] : undefined,
    pensions: [...(e.money('pension') ? [{ amount: e.money('pension'), startYear: start('pensionStart') }] : []), ...(full ? [{ amount: full, startYear: 2058, taxFree: 0 }] : [])],
    annuities: e.money('annuity') ? [{ amount: e.money('annuity'), ageAtStart: birthDate && e.has('annuityStart') ? ageOn(birthDate, e.date('annuityStart')!) : 65 }] : undefined,
  }
}
/** No tax may be due even when the interest is taxed with the tariff (§ 44a Abs. 1 Satz 4 EStG). */
export function nvOutcome(r: Reader, year: number): Outcome | null {
  if (!isEstYear(year) || !people.some((p) => r.one('expected', p).filled)) return null
  const persons = (hasSpouse(r) ? [expectedPerson(r, 'A'), expectedPerson(r, 'B')] : [expectedPerson(r, 'A')]) as EstInput['persons']
  const result = computeEst({ year, persons, deductions: { other: r.one('more').money('deductions') }, capitalMode: 'tariff' })
  return view([{ label: 'Zu versteuerndes Einkommen', amount: result.taxableIncome }, { label: 'Grundfreibetrag', amount: tariffFree(year) * persons.length }, { label: 'Einkommensteuer', amount: result.tariffTax }])
}
export function nvHints(db: Db, c: Client, r: Reader, year: number, outcome: Outcome | null, add: Add): void {
  if (!outcome) return add('wrong', 'einkommen', 'Das erwartete Einkommen fehlt. Ohne diese Angaben erteilt das Finanzamt keine Bescheinigung.')
  const capital = sum(people.map((p) => r.one('expected', p)).flatMap((e) => [e.money('dividends'), e.money('gains'), e.money('funds')]))
  const free = saverAllowance[hasSpouse(r) ? 'joint' : 'single']
  if (outcome.headline[2]!.amount > 0) add('wrong', 'einkommen', `Das erwartete Einkommen liegt über dem Grundfreibetrag von ${formatEuro(outcome.headline[1]!.amount)}. Das Finanzamt wird die Bescheinigung voraussichtlich ablehnen.`)
  if (capital <= free) add('check', 'einkommen', `Bis ${formatEuro(free)} Kapitalerträge im Jahr genügt ein Freistellungsauftrag bei der Bank.`)
  if (lossAt(db, c.id, 'est', year - 1)?.amount) add('check', 'einkommen', 'Zum Vorjahr besteht ein Verlustvortrag. Wird er abgezogen, erteilt das Finanzamt keine Bescheinigung.')
}

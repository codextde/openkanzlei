import { type Cents, formatCents, sum } from '../../../core/money.ts'
import { computeEst, estParams, type EstYear, mulDiv, reasonableBurden } from '../../../core/tax/est.ts'
import type { Client } from '../../module.ts'
import { limits } from './limits.ts'
import { type EstOutcome, estInputs, estOutcome, hasSpouse, spouseAbroad } from './est.ts'
import type { Reader } from './forms/types.ts'

export interface Choice {
  id: string
  title: string
  /** What was compared and what it means. */
  text: string
  options: { label: string; amount: Cents; used: boolean }[]
  /** Saved by the better option, or possible when it is not chosen yet. */
  advantage: Cents
  /** The better option is already in the return. */
  done: boolean
  /** One click that takes the better option. */
  apply?: { path: string; value: string }
}
const euro = (cents: Cents) => `${formatCents(cents).replace(/,00$/, '')}\u00a0€`

/** The comparisons a tax office does not make by itself, or makes silently. Amounts are income tax, surcharge and church tax. */
export function optimise(r: Reader, client: Client, year: EstYear, now: EstOutcome, today: string): Choice[] {
  const list: Choice[] = []
  const compare = (id: string, title: string, text: string, options: Choice['options'], apply?: Choice['apply']) => {
    const [best, ...rest] = [...options].sort((a, b) => a.amount - b.amount)
    const done = options.find((o) => o.used)!.amount === best!.amount
    const reference = done ? rest[0]! : options.find((o) => o.used)!
    list.push({ id, title, text, options, advantage: reference.amount - best!.amount, done, apply: done ? undefined : apply })
  }

  if (hasSpouse(r) && !spouseAbroad(r)) {
    const other = estOutcome(r, client, year, { assessment: now.joint ? 'single' : 'joint' })
    const [joint, single] = now.joint ? [now, other] : [other, now]
    compare('assessment', 'Veranlagung', 'Zusammen gilt der Splittingtarif. Einzeln lohnt sich meist nur bei Lohnersatz, Verlusten oder einer Abfindung einer Person.',
      [{ label: 'Zusammen', amount: joint.total, used: now.joint }, { label: 'Einzeln', amount: single.total, used: !now.joint }], { path: 'couple/1/assessment', value: now.joint ? 'single' : 'joint' })
  }

  const inputs = estInputs(r, client, year)
  if (inputs.some((i) => i.persons.some((p) => p.capital?.other || p.capital?.shares))) {
    const flat = estOutcome(r, client, year, { adjust: (i) => ({ ...i, capitalMode: 'flat' }) }).total
    const tariff = estOutcome(r, client, year, { adjust: (i) => ({ ...i, capitalMode: 'tariff' }) }).total
    compare('capital', 'Kapitalerträge', 'Abgeltungsteuer von 25 % oder persönlicher Steuersatz. Der Antrag steht in der Anlage KAP und wird automatisch gestellt, wenn er sich lohnt.',
      [{ label: '25 % Abgeltungsteuer', amount: flat, used: now.results[0]!.capitalMode === 'flat' }, { label: 'Persönlicher Steuersatz', amount: tariff, used: now.results[0]!.capitalMode === 'tariff' }])
  }

  if (inputs.some((i) => i.children?.length)) {
    const count = sum(now.results.map((x) => x.childAllowanceFor.length))
    const added = sum(now.results.map((x) => x.childBenefitAdded))
    const without = estOutcome(r, client, year, { adjust: (i) => ({ ...i, children: i.children?.map((c) => ({ ...c, benefit: Number.MAX_SAFE_INTEGER })) }) })
    const benefitOnly = sum(without.results.map((x) => x.incomeTax))
    const taken = sum(now.results.map((x) => x.incomeTax))
    list.push({
      id: 'children', title: 'Kindergeld oder Kinderfreibetrag', advantage: Math.max(0, benefitOnly - taken), done: true,
      text: count ? `Für ${count} ${count === 1 ? 'Kind' : 'Kinder'} ist der Freibetrag günstiger.${added ? ` Das Kindergeld von ${euro(added)} wird verrechnet.` : ' Kindergeld ist keins zu verrechnen.'}` : 'Das Kindergeld ist günstiger. Der Freibetrag mindert trotzdem Solidaritätszuschlag und Kirchensteuer.',
      options: [{ label: 'Nur Kindergeld', amount: benefitOnly, used: count === 0 }, ...(count ? [{ label: 'Freibetrag, Kindergeld verrechnet', amount: taken, used: true }] : [])],
    })
  }

  inputs.forEach((input) => input.persons.forEach((person, index) => {
    const job = person.employment
    if (!job?.wages) return
    const p = estParams(year)
    const steps = computeEst({ ...input, persons: [person] }).steps
    const line = steps.find((s) => s.law === '§ 9 EStG' || s.law.startsWith('§ 9a Satz 1 Nr. 1 Buchst. a'))
    const actual = line?.law === '§ 9 EStG' ? -line.amount : 0
    list.push({
      id: `work${index}`, title: `Ausgaben für den Beruf, ${person.name}`, done: true, advantage: Math.max(0, actual - p.employeeLumpSum),
      text: actual ? `Die eingetragenen Ausgaben liegen ${euro(actual - p.employeeLumpSum)} über dem Pauschbetrag und mindern das Einkommen.` : `Es gilt der Pauschbetrag. Erst Ausgaben über ${euro(p.employeeLumpSum)} wirken sich aus.`,
      options: [{ label: 'Pauschbetrag', amount: p.employeeLumpSum, used: !actual }, ...(actual ? [{ label: 'Tatsächliche Ausgaben', amount: actual, used: true }] : [])],
    })
  }))

  const extraordinary = inputs.some((i) => i.persons.some((p) => p.employment?.extraordinary || p.business?.some((b) => b.saleGain || b.saleLater)))
  if (extraordinary) {
    const without = estOutcome(r, client, year, { adjust: (i) => ({ ...i, persons: i.persons.map((p) => ({ ...p, employment: p.employment && { ...p.employment, wages: (p.employment.wages ?? 0) + (p.employment.extraordinary ?? 0), extraordinary: 0 }, business: p.business?.map((b) => ({ ...b, saleTariff: 'none' as const })) })) as typeof i.persons }) }).total
    compare('fifth', 'Abfindung und Verkaufsgewinn', 'Die Tarifermäßigung nach § 34 EStG verteilt das zusammengeballte Einkommen rechnerisch auf fünf Jahre. Seit 2025 gibt es sie bei Abfindungen nur noch über die Steuererklärung.',
      [{ label: 'Voller Tarif', amount: without, used: false }, { label: 'Mit Ermäßigung', amount: now.total, used: true }])
  }

  if (now.riester.deducted || r.list('job', 'A').length) {
    const contribution = sum(['A', 'B'].map((p) => r.one('riester', p as 'A' | 'B').money('contribution')))
    if (contribution) list.push({ id: 'riester', title: 'Riester-Beiträge', done: true, advantage: now.riester.advantage, text: now.riester.deducted ? `Der Abzug von ${euro(now.riester.deducted)} bringt mehr als die Zulage allein.` : 'Die Zulage ist günstiger als der Abzug. Der Abzug bleibt ohne Wirkung.', options: [] })
  }

  const general = sum(inputs.map((i) => i.burdens?.general ?? 0))
  if (general > 0) {
    const limit = sum(now.results.map((x, i) => reasonableBurden(x.totalIncome, now.joint, inputs[i]!.children?.length ?? 0)))
    if (general < limit) list.push({ id: 'burden', title: 'Krankheitskosten', done: true, advantage: 0, text: `${euro(general)} liegen unter der zumutbaren Belastung von ${euro(limit)}. Weitere ${euro(limit - general)} im selben Jahr wären nötig, damit etwas zählt.`, options: [] })
  }

  if (today <= `${year}-12-31`) {
    const rule = estParams(year).craftsmen
    const left = mulDiv(rule.max, 100, rule.percent) - sum(inputs.map((i) => i.credits?.craftsmen ?? 0))
    if (left > 0) list.push({ id: 'craftsmen', title: 'Handwerker noch in diesem Jahr', done: false, advantage: mulDiv(left, rule.percent, 100), text: `Bis zum 31. Dezember bezahlte Rechnungen bringen noch bis zu ${euro(mulDiv(left, rule.percent, 100))}, für ${euro(left)} Lohnanteil. Es zählt der Tag der Überweisung.`, options: [] })
  }

  for (const input of inputs) {
    for (const person of input.persons) {
      const profit = sum((person.business ?? []).map((b) => b.profit)) + sum(person.selfEmployed ?? [])
      const rate = now.results[0]!.marginalRate
      if (profit > 0 && profit <= limits.investmentProfit) {
        list.push({ id: `investment${person.name}`, title: `Investitionsabzugsbetrag, ${person.name}`, done: false, advantage: 0, text: `Der Gewinn liegt unter 200.000 €. Für Maschinen, Autos oder Computer, die in den nächsten drei Jahren gekauft werden, lässt sich die Hälfte des Preises schon jetzt abziehen. Je 10.000 € Abzug sind das rund ${euro(Math.round(rate * 1_000_000))} weniger Steuer (§ 7g EStG).`, options: [] })
      }
      if (profit > 0 && rate >= 0.42) {
        const p = estParams(year)
        list.push({ id: `retained${person.name}`, title: `Gewinn im Betrieb lassen, ${person.name}`, done: false, advantage: 0, text: `Nicht entnommener Gewinn kostet auf Antrag zunächst ${(p.retainedProfitRate / 100).toLocaleString('de-DE')} % statt ${Math.round(rate * 100)} %. Bei der späteren Entnahme kommen 25 % dazu, deshalb lohnt es sich nur, wenn das Geld viele Jahre im Betrieb bleibt (§ 34a EStG).`, options: [] })
      }
    }
  }
  return list
}

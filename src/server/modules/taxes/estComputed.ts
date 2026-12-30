import { year as yearOf } from '../../../core/dates.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import type { Cents } from '../../../core/money.ts'
import { advanceAmount, baseInterestOf } from '../../../core/tax/est/funds.ts'
import { borderWages, francRate } from '../../../core/tax/est/abroad.ts'
import { monumentDeduction } from '../../../core/tax/est/home.ts'
import { yearlyReduction } from '../../../core/tax/est/pensions.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import { type FarmYear, farmProfitOf, farmYears, type FlatFarm, flatFarmProfit, type SpecialUse } from '../../../core/tax/farming.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { borderJob, jobsAbroad, purchaseMonth, saleGain, timberParts } from './estAnnexes.ts'
import { estForm } from './forms/est.ts'
import { type Data, type Entry, type Person, Reader, type Suggestions } from './forms/types.ts'
import { dataOf, findReturn } from './store.ts'

const people: Person[] = ['A', 'B']
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} %`

export function flatFarmOf(e: Entry, uses: Entry[]): FlatFarm {
  return {
    hectares: e.number('hectares'), livestock: e.number('livestock'), forest: e.number('forest'), timber: e.money('timber'), standingTimber: e.money('standing'), replanting: e.money('replanting'),
    specialGains: e.money('specialGains'), sideReceipts: e.money('side'), rents: e.money('rents'), capital: e.money('interest'),
    specialUses: uses.filter((u) => u.has('kind')).map((u) => ({ kind: u.text('kind') as SpecialUse, quantity: u.number('quantity') })),
  }
}
export const isFlat = (e: Entry): boolean => (e.text('method') || 'flat') === 'flat'

/** Results of the annexes that the law lets us calculate; each can be replaced by hand. The list fills up while it is read. */
export function computedValues(db: Db, client: Client, year: number, data: Data, list: Suggestions): void {
  const r = new Reader(estForm, data, list)
  const put = (e: Entry, field: string, value: Cents, source: string) => void (value !== 0 && (list[e.path(field)] = { value, source }))
  /** What stood in the same entry last year. */
  let before: Reader | undefined
  const lastYear = (group: string, p: Person, id: string): Entry | undefined => {
    if (!before) {
      const row = findReturn(db, client.id, year - 1, 'est')
      const old = row ? dataOf(row) : {}
      before = new Reader(estForm, old)
      for (const person of people) farms(before, person, (e, field, value, source) => void (before!.suggestions[e.path(field)] = { value, source }))
    }
    return before.list(group, p).find((e) => e.id === id)
  }

  for (const p of people) {
    const birthDate = r.one('person', p).date('birthDate')
    for (const e of r.list('abroad', p)) {
      const job = r.list('job', p).find((j) => j.name && j.name.trim().toLowerCase() === e.name.trim().toLowerCase())
      if (job) put(e, 'gross', job.money('gross'), 'Lohnsteuerbescheinigung')
    }
    for (const job of jobsAbroad(r.list('abroad', p))) job.entries.forEach((e, i) => put(e, 'exempt', job.exempt[i]!, job.days ? `${e.number('daysAbroad').toLocaleString('de-DE')} von ${job.days.toLocaleString('de-DE')} Arbeitstagen` : 'Direkt zugeordnet'))
    for (const e of r.list('border', p)) {
      if ((e.text('country') || 'CH') === 'CH' && e.text('currency') === 'CHF') put(e, 'rate', (francRate(year) ?? 0) / 100, `Jahresdurchschnitt ${year}`)
      put(e, 'taxable', borderWages(borderJob(e, year).work).wages, 'Bruttolohn ohne steuerfreie, mit weiteren Bezügen')
    }
    const interest = baseInterestOf(year - 1)
    for (const e of r.list('fund', p)) {
      const old = lastYear('fund', p, e.id)
      if (old) {
        put(e, 'first', old.money('last'), 'Wert am Ende laut Erklärung des Vorjahres')
        put(e, 'paidBefore', old.money('distributions'), 'Erklärung des Vorjahres')
      }
      if (interest === null || !e.money('first') || !e.money('last')) continue
      put(e, 'advance', advanceAmount({ first: e.money('first'), last: e.money('last'), distributions: e.money('paidBefore'), bought: purchaseMonth(e, year - 1) }, year - 1), `70 % des Basiszinses ${year - 1} von ${percent(interest / 100)}`)
    }
    for (const e of r.list('fundSale', p)) put(e, 'gain', saleGain(e), 'Preis abzüglich Kaufpreis, Kosten und Vorabpauschalen')
    farms(r, p, put, (e) => lastYear('farm', p, e.id))
    for (const e of r.list('otherRental', p)) put(e, 'result', e.money('income') - e.money('costs'), 'Einnahmen abzüglich Ausgaben')
    for (const e of r.list('timber', p)) {
      const { half, quarter } = timberParts(e)
      put(e, 'half', half, 'Nach Festmetern geteilt')
      put(e, 'quarter', quarter, 'Über dem Nutzungssatz')
    }
    const h = r.one('housing', p)
    if ((h.text('kind') || 'yearly') === 'yearly' && h.has('start') && birthDate && yearOf(h.date('start')!) <= year && ageOn(birthDate, `${year}-01-01`) < 85) put(h, 'reduction', yearlyReduction(h.money('account'), ageOn(birthDate, h.date('start')!)), 'Kontostand, verteilt bis zum 85. Geburtstag')
  }
  for (const e of r.list('monument')) {
    if (!e.has('completed') || e.flag('empty')) continue
    const own = mulDiv(e.money('cost') - e.money('grants'), Math.round((e.has('share') ? e.number('share') : 100) * 100), 10_000)
    put(e, 'deduction', monumentDeduction({ cost: own, completed: e.number('completed'), old: e.flag('old') }, year), `${e.flag('old') ? 10 : 9} % der Kosten, ${year - e.number('completed') + 1}. von zehn Jahren`)
  }
}

function farms(r: Reader, p: Person, put: (e: Entry, field: string, value: Cents, source: string) => void, before: (e: Entry) => Entry | undefined = () => undefined): void {
  let uses = r.list('farmUse', p)
  for (const e of r.list('farm', p)) {
    const old = before(e)
    const cycle = (e.text('year') || 'july') as FarmYear
    const share = () => farmProfitOf(e.money('ending'), e.money('beginning'), cycle)
    // The books know the fiscal years, short ones too; only a figure somebody typed is split anew.
    if (e.has('client') && (r.suggestions[e.path('ending')] || r.suggestions[e.path('beginning')])) {
      if (isFlat(e)) uses = []
      const typed = (field: string) => e.has(field) && e.sourceOf(field) === null
      if (typed('ending') || typed('year')) put(e, 'endingShare', share().ending, `${farmYears[cycle] - 1} von 12 Monaten`)
      if (typed('beginning') || typed('year')) put(e, 'beginningShare', share().beginning, `${13 - farmYears[cycle]} von 12 Monaten`)
      continue
    }
    if (isFlat(e)) {
      const farm = flatFarmOf(e, uses)
      uses = []
      put(e, 'beginning', flatFarmProfit(farm).profit, 'Durchschnittssätze nach § 13a EStG')
      // Without last year's return only land and animals say something about the year before.
      if (!old?.money('beginning')) put(e, 'ending', flatFarmProfit({ hectares: farm.hectares, livestock: farm.livestock, specialUses: farm.specialUses }).profit, 'Fläche und Tiere wie im neuen Wirtschaftsjahr')
    }
    if (old?.money('beginning')) put(e, 'ending', old.money('beginning'), 'Erklärung des Vorjahres')
    put(e, 'endingShare', share().ending, `${farmYears[cycle] - 1} von 12 Monaten`)
    put(e, 'beginningShare', share().beginning, `${13 - farmYears[cycle]} von 12 Monaten`)
  }
}

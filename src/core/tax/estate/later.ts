import { addMonths, formatDate, type IsoDate } from '../../dates.ts'
import { type Cents, formatEuro } from '../../money.ts'
import { payrollRule } from '../../advisory/businessRelief.ts'
import { nextWorkday, type Place } from '../deadlines.ts'
import { assessEstate, type EstateResult } from './assess.ts'
import { nameOf } from './pieces.ts'
import type { Estate, Later } from './types.ts'

export interface LaterView extends Later {
  title: string
  law: string
  /** Day the notice is due; null: at once or no duty. */
  due: IsoDate | null
  /** Why nothing changes, empty when it counts. */
  effect: string
}
export interface Review {
  events: LaterView[]
  people: { id: string; before: Cents; after: Cents; more: Cents }[]
  result: EstateResult
}

/** Tax before and after what happened, and when it has to be reported (§ 13a Abs. 7, 9, § 28a Abs. 5 ErbStG, § 153 Abs. 2 AO). */
export function reviewOf(e: Estate, later: Later[], place: Place): Review {
  const before = assessEstate(e)
  const result = assessEstate(e, undefined, later)
  const events = later.map((l): LaterView => {
    const own = before.acquirers.find((a) => a.id === l.who)
    const unit = own?.pieces.filter((p) => p.business).findIndex((p) => p.asset === l.asset) ?? -1
    const keep = own?.relief.keep[unit] ?? 0
    const input = own?.pieces.filter((p) => p.business)[unit]?.business?.input
    const asset = e.assets.find((a) => a.id === l.asset)
    const name = asset ? nameOf(e, asset) : ''
    const until = (years: number) => (l.date >= addMonths(e.date, 12 * years) ? `Die Frist von ${years} Jahren war am ${formatDate(addMonths(e.date, 12 * years))} zu Ende.` : '')
    const month = nextWorkday(addMonths(l.date, 1), place)
    const need = own?.relief.need
    const none = 'Für dieses Vermögen ist keine Verschonung angesetzt.'
    switch (l.kind) {
      case 'sale':
        return { ...l, title: `${name}: ${l.percent} % verkauft oder aufgegeben`, law: need ? '§ 28a Abs. 4 Nr. 2, Abs. 5 ErbStG' : '§ 13a Abs. 6, 7 ErbStG', due: month, effect: !keep ? none : until(keep) || (l.reinvested ? 'Der Erlös ist innerhalb von sechs Monaten wieder angelegt. Das ist trotzdem anzuzeigen (§ 13a Abs. 6 Satz 3, 4 ErbStG).' : '') }
      case 'withdrawal':
        return { ...l, title: `${name}: ${formatEuro(l.amount)} zu viel entnommen`, law: '§ 13a Abs. 6 Nr. 3, Abs. 7 ErbStG', due: month, effect: !keep ? none : until(keep) }
      case 'payroll': {
        const least = input && keep ? payrollRule(need ? { ...input, option: 'full' } : input).minimum : 0
        return { ...l, title: `${name}: Lohnsumme ${formatEuro(l.amount)} statt ${formatEuro(least)}`, law: need ? '§ 28a Abs. 4 Nr. 1, Abs. 5 ErbStG' : '§ 13a Abs. 3, 7 ErbStG', due: keep ? nextWorkday(addMonths(e.date, 12 * keep + 6), place) : null, effect: !keep ? none : l.amount >= least ? 'Die Mindestlohnsumme ist erreicht.' : '' }
      }
      case 'family':
        return { ...l, title: `${name}: Regeln für den Vorwegabschlag beendet`, law: '§ 13a Abs. 9 Satz 5, 6 ErbStG', due: month, effect: input?.familyPercent ? until(20) : 'Es ist kein Vorwegabschlag angesetzt.' }
      case 'limit':
        return { ...l, title: `Weiteres begünstigtes Vermögen, ${formatEuro(l.amount)}`, law: '§ 13a Abs. 1 Satz 3, § 13c Abs. 2 ErbStG', due: null, effect: until(10) }
      case 'acquired':
        return { ...l, title: `Weiteres Vermögen, netto ${formatEuro(l.amount)}`, law: '§ 28a Abs. 4 Nr. 3, Abs. 5 ErbStG', due: month, effect: need ? until(10) : 'Es ist kein Erlass nach § 28a ErbStG beantragt.' }
      case 'home':
        return { ...l, title: `${name}: Selbstnutzung beendet`, law: '§ 13 Abs. 1 Nr. 4b, 4c ErbStG, § 153 Abs. 2 AO', due: null, effect: until(10) }
      case 'heritage':
        return { ...l, title: `${name}: verkauft oder Voraussetzungen entfallen`, law: '§ 13 Abs. 1 Nr. 2 ErbStG, § 153 Abs. 2 AO', due: null, effect: until(10) }
    }
  })
  const people = before.acquirers.map((a, n) => ({ id: a.id, before: a.due, after: result.acquirers[n]!.due, more: result.acquirers[n]!.due - a.due }))
  return { events, people, result }
}

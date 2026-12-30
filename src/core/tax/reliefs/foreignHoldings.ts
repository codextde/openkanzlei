import type { IsoDate } from '../../dates.ts'
import { euCountries } from '../../einvoice/ids.ts'
import { type Cents, sum } from '../../money.ts'

/** § 138 Abs. 2 Satz 1 Nr. 1 to 4 AO. */
export const foreignKinds = { business: 'Betrieb oder Betriebsstätte', partnership: 'Personengesellschaft', corporation: 'Kapitalgesellschaft oder andere Körperschaft', control: 'Beherrschender Einfluss auf eine Drittstaat-Gesellschaft' } as const
export const foreignEvents = { start: 'Gründung oder Erwerb', change: 'Veränderung', end: 'Aufgabe oder Veräußerung' } as const

export interface ForeignItem {
  id: string
  kind: keyof typeof foreignKinds
  event: keyof typeof foreignEvents
  date: IsoDate | null
  name: string
  legalForm: string
  street: string
  zip: string
  city: string
  country: string
  taxNumber: string
  activity: string
  /** Percent of capital or assets held directly, and through others. */
  share: number
  indirect: number
  /** Both together before the event. */
  before: number
  cost: Cents
  /** Shares traded at a recognised exchange (Satz 2). */
  listed: boolean
}
export interface ForeignReport {
  items: ForeignItem[]
  /** Cost of holdings of earlier years that are still there. */
  other: Cents
}
export const emptyForeignItem = (id: string): ForeignItem => ({ id, kind: 'corporation', event: 'start', date: null, name: '', legalForm: '', street: '', zip: '', city: '', country: '', taxNumber: '', activity: '', share: 0, indirect: 0, before: 0, cost: 0, listed: false })
export const emptyForeign = (): ForeignReport => ({ items: [], other: 0 })

const near = ['DE', ...euCountries, 'CH', 'IS', 'LI', 'NO']
/** Which entries have to be reported, and why. */
export function foreignState(r: ForeignReport): { item: ForeignItem; report: boolean; why: string }[] {
  const held = (x: ForeignItem) => Math.max(x.share + x.indirect, x.event === 'start' ? 0 : x.before)
  const free = (x: ForeignItem) => x.listed && held(x) < 1
  const cost = r.other + sum(r.items.filter((x) => x.kind === 'corporation' && !free(x)).map((x) => x.cost))
  return r.items.map((item) => {
    const say = (report: boolean, why: string) => ({ item, report, why })
    if (item.kind === 'business') return say(true, 'Betriebe und Betriebsstätten im Ausland sind immer mitzuteilen.')
    if (item.kind === 'partnership') return say(true, 'Bei Personengesellschaften sind Erwerb, Aufgabe und Veränderung immer mitzuteilen.')
    if (item.kind === 'control') return near.includes(item.country) ? say(false, 'Der Staat gehört zur EU oder EFTA und ist kein Drittstaat.') : say(true, 'Der erste beherrschende oder bestimmende Einfluss ist mitzuteilen.')
    if (free(item)) return say(false, 'Börsengehandelte Anteile unter 1 % sind ausgenommen.')
    if (held(item) >= 10) return say(true, 'Die Beteiligung erreicht 10 %.')
    return cost > 150_000_00 ? say(true, 'Alle Beteiligungen zusammen haben mehr als 150.000 € gekostet.') : say(false, 'Unter 10 % und höchstens 150.000 € Anschaffungskosten.')
  })
}
export function foreignProblems(r: ForeignReport): string[] {
  return foreignState(r).filter((x) => x.report).flatMap(({ item: x }) => {
    const missing = [!x.name && 'Name', !x.date && 'Tag', !x.country && 'Staat', !x.city && 'Ort', !x.activity && 'Art der wirtschaftlichen Tätigkeit'].filter(Boolean)
    return missing.length ? [`${x.name || 'Ohne Namen'}: ${missing.join(', ')}`] : []
  })
}

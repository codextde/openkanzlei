import table from '../../../data/industry/developer.json' with { type: 'json' }
import { allocate, type Cents, percentOf, round, sum } from '../../money.ts'
import { rateAt } from '../rates.ts'
import type { Rate } from '../types.ts'

export const developerRates = table as Rate[]
export const devRate = (key: string, date: string): number => rateAt(developerRates, key, date)

/** Trades of § 3 Abs. 2 Satz 2 Nr. 2 MaBV in the order of the ordinance. */
export const trades = {
  shell: 'Rohbau mit Zimmererarbeiten', roof: 'Dachflächen und Dachrinnen', heating: 'Rohinstallation Heizung', sanitary: 'Rohinstallation Sanitär', electric: 'Rohinstallation Elektro', windows: 'Fenster mit Verglasung',
  plaster: 'Innenputz', screed: 'Estrich', tiles: 'Fliesen im Sanitärbereich', ready: 'Bezugsfertigkeit', facade: 'Fassade', done: 'Vollständige Fertigstellung',
} as const
export type Trade = keyof typeof trades
export type Part = 'start' | Trade
export const partNames: Record<Part, string> = { start: 'Beginn der Erdarbeiten', ...trades }
export const partKeys = Object.keys(partNames) as Part[]

export interface Contract {
  /** Vertragssumme. */
  price: Cents
  /** Erbbaurecht instead of the land: first instalment 20 instead of 30 percent. */
  leasehold: boolean
  /** Trades that do not occur here; their share goes to the others. */
  missing: Trade[]
}

/** Share of every part in the price, to the cent. */
export function shares(c: Contract, date: string): Map<Part, Cents> {
  const present = (Object.keys(trades) as Trade[]).filter((t) => !c.missing.includes(t))
  const start = percentOf(c.price, devRate(c.leasehold ? 'lease' : 'land', date))
  const parts = allocate(c.price - start, present.map((t) => devRate(t, date)))
  return new Map<Part, Cents>([['start', start], ...present.map((t, i): [Part, Cents] => [t, parts[i]!])])
}

/** Usual cut into seven instalments along the course of building. */
const usual: Part[][] = [['start'], ['shell'], ['roof', 'heating', 'sanitary', 'electric'], ['windows'], ['plaster', 'screed'], ['tiles', 'ready'], ['facade', 'done']]
export const usualPlan = (missing: Trade[]): Part[][] => usual.map((s) => s.filter((p) => !missing.includes(p as Trade))).filter((s) => s.length > 0)

/** null: the plan keeps to § 3 Abs. 2 MaBV. */
export function planProblem(stages: Part[][], missing: Trade[], date: string): string | null {
  const max = devRate('stages', date)
  const list = stages.flat()
  const need = partKeys.filter((p) => !missing.includes(p as Trade))
  if (stages.some((s) => s.length === 0)) return 'Jede Rate braucht mindestens einen Bauabschnitt.'
  if (stages.length > max) return `Mehr als ${max} Raten sind nicht erlaubt (§ 3 Abs. 2 MaBV).`
  const twice = list.find((p, i) => list.indexOf(p) !== i)
  if (twice) return `„${partNames[twice]}“ steht in zwei Raten.`
  const extra = list.find((p) => !need.includes(p))
  if (extra) return `„${partNames[extra]}“ kommt bei diesem Bauvorhaben nicht vor.`
  const open = need.find((p) => !list.includes(p))
  return open ? `„${partNames[open]}“ fehlt im Plan.` : null
}

/** Change of the contract after it was signed, such as special wishes of the buyer. */
export interface Extra { date: string; text: string; amount: Cents }
export const extraOn = (extras: Extra[], day: string): Cents => sum(extras.filter((e) => e.date <= day).map((e) => e.amount))

export interface Stage {
  parts: Part[]
  /** Percent of the price. */
  percent: number
  amount: Cents
  /** Its share in the whole price, as § 3 Abs. 2 MaBV counts. */
  target: Cents
  /** Kept back by the buyer as security, § 650m Abs. 2 BGB. */
  kept: Cents
  /** Last of its parts to be finished; null while one is missing. */
  reachedOn: string | null
}
/**
 * Instalments with their amounts. The security comes off the next ones until it is complete.
 * `billed`: what was asked for already stays. The next instalment makes up for what a higher price adds to the earlier ones.
 */
export function stagesOf(c: Contract, plan: Part[][], o: { security: Cents; progress: Partial<Record<Part, string>>; date: string; extra?: Cents; billed?: (Pick<Stage, 'amount' | 'kept'> | null)[] }): Stage[] {
  const price = c.price + (o.extra ?? 0)
  const parts = shares({ ...c, price }, o.date)
  const targets = plan.map((stage) => sum(stage.map((p) => parts.get(p) ?? 0)))
  let open = Math.max(0, o.security - sum((o.billed ?? []).map((b) => b?.kept ?? 0)))
  let behind = sum((o.billed ?? []).map((b, i) => (b ? targets[i]! - b.amount : 0)))
  return plan.map((stage, i) => {
    const target = targets[i]!
    const before = o.billed?.[i]
    const amount = before?.amount ?? Math.max(0, target + behind)
    const kept = before?.kept ?? Math.min(open, amount)
    if (!before) {
      behind += target - amount
      open -= kept
    }
    const days = stage.map((p) => o.progress[p])
    return { parts: stage, percent: price ? round((target * 100) / price, 2) : 0, amount, target, kept, reachedOn: days.every((d) => d) ? days.toSorted().at(-1)! : null }
  })
}
/** § 650m Abs. 2 BGB, only for consumers: 5 % of the price, and 5 % of what is added once that is more than 10 %. */
export const securityFor = (price: Cents, consumer: boolean, date: string, extra: Cents = 0): Cents =>
  consumer ? percentOf(price, devRate('security', date)) + (extra > percentOf(price, devRate('securityStep', date)) ? percentOf(extra, devRate('security', date)) : 0) : 0

/** What has to be there before the first payment, § 3 Abs. 1 MaBV. */
export const conditions = {
  notaryOn: 'Mitteilung des Notars, dass der Vertrag wirksam ist und die Genehmigungen vorliegen', noticeOn: 'Auflassungsvormerkung im Grundbuch', releaseOn: 'Freistellung von den Grundpfandrechten der Bank', permitOn: 'Baugenehmigung',
} as const
export type Condition = keyof typeof conditions

/** What the developer may have received on a day. With a security for all payments (§ 7 MaBV) the course of building does not matter. */
export function receivable(i: { stages: Stage[]; price: Cents; dates: Record<Condition, string | null>; guaranteed: boolean; day: string }): { amount: Cents; missing: Condition[] } {
  const missing = (Object.keys(conditions) as Condition[]).filter((k) => !i.dates[k] || i.dates[k]! > i.day)
  if (i.guaranteed) return { amount: i.price, missing: [] }
  if (missing.length) return { amount: 0, missing }
  const reached = i.stages.filter((s) => s.reachedOn !== null && s.reachedOn <= i.day)
  // Whoever kept money back as security owes it once everything is finished.
  const finished = i.stages.every((s) => s.reachedOn !== null && s.reachedOn <= i.day)
  return { amount: sum(reached.map((s) => s.target - (finished ? 0 : s.kept))), missing }
}

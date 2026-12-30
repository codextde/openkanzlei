import { addDays, addMonths, formatDate, formatMonth, type IsoDate, today } from '../dates.ts'
import { type Cents, formatEuro, round, sum } from '../money.ts'

export interface Amount {
  label: string
  amount: Cents
}
export interface CrisisInput {
  date: IsoDate
  /** Legal person, or partnership without a natural person who is liable (§ 15a, § 19 InsO). */
  limited: boolean
  /** Decides when the shareholders must meet. */
  form: 'gmbh' | 'ug' | 'ag' | 'other'
  /** Bank and cash on the day. */
  funds: Amount[]
  /** Part of agreed credit lines not drawn yet. */
  creditFree: Cents
  /** Due and called in on the day; deferred debts stay out. */
  due: Amount[]
  /** Within the next 21 days. */
  soonIn: Amount[]
  soonOut: Amount[]
  weeks: { in: Cents; out: Cents }[]
  /** Up to 24, from the month after the day on. */
  months: { in: Cents; out: Cents; financing: Cents }[]
  goingConcern: 'yes' | 'no' | 'open'
  reasons: string
  assets: { label: string; book: Cents; /** null: not valued yet, the book value counts. */ liquidation: Cents | null }[]
  debts: { label: string; amount: Cents; /** Subordinated loan of a shareholder (§ 19 Abs. 2 S. 2 InsO). */ subordinated: boolean }[]
  capital: Cents
  equity: Cents
}
export const emptyCrisis = (date = today()): CrisisInput => ({ date, limited: false, form: 'gmbh', funds: [], creditFree: 0, due: [], soonIn: [], soonOut: [], weeks: [], months: [], goingConcern: 'open', reasons: '', assets: [], debts: [], capital: 0, equity: 0 })

/** able: covered on the day. delay: covered within three weeks. small: gap under 10 %. unable: 10 % or more. */
export type LiquidityState = 'able' | 'delay' | 'small' | 'unable'
export interface Crisis {
  liquidity: { state: LiquidityState; at: Cents; due: Cents; gapDay: Cents; soonIn: Cents; soonOut: Cents; gap: Cents; percent: number }
  weeks: { from: IsoDate; to: IsoDate; in: Cents; out: Cents; closing: Cents; room: Cents }[]
  months: { month: string; in: Cents; out: Cents; financing: Cents; closing: Cents; room: Cents }[]
  /** First month whose payments are not covered, even with the credit line. */
  threatened: { month: string; gap: Cents } | null
  debt: { state: 'none' | 'open' | 'concern' | 'covered' | 'over'; assets: Cents; debts: Cents; gap: Cents; unvalued: number }
  /** Law under which the shareholders must be called together now. */
  meeting: string | null
  /** Last day for the application to the insolvency court (§ 15a Abs. 1 InsO), counted from the day of the check. */
  applyUntil: IsoDate | null
}

export function assessCrisis(i: CrisisInput): Crisis {
  const total = (list: Amount[]) => sum(list.map((x) => x.amount))
  const at = total(i.funds) + i.creditFree
  const [due, soonIn, soonOut] = [total(i.due), total(i.soonIn), total(i.soonOut)]
  const gapDay = due - at
  const gap = due + soonOut - at - soonIn
  const percent = gap > 0 ? round((gap / (due + soonOut)) * 100, 2) : 0
  const state: LiquidityState = gapDay <= 0 && gap <= 0 ? 'able' : gap <= 0 ? 'delay' : percent < 10 ? 'small' : 'unable'

  let closing = total(i.funds)
  const weeks = i.weeks.map((w, n) => {
    closing += w.in - w.out
    return { ...w, from: addDays(i.date, n * 7 + (n ? 1 : 0)), to: addDays(i.date, (n + 1) * 7), closing, room: closing + i.creditFree }
  })
  closing = total(i.funds)
  const months = i.months.map((m, n) => {
    closing += m.in - m.out + m.financing
    return { ...m, month: addMonths(`${i.date.slice(0, 7)}-01`, n + 1).slice(0, 7), closing, room: closing + i.creditFree }
  })
  const short = months.find((m) => m.room < 0)

  const assets = sum(i.assets.map((a) => a.liquidation ?? a.book))
  const debts = sum(i.debts.filter((d) => !d.subordinated).map((d) => d.amount))
  const over: Crisis['debt']['state'] = !i.limited ? 'none' : i.goingConcern === 'yes' ? 'concern' : i.goingConcern === 'open' ? 'open' : debts > assets ? 'over' : 'covered'
  return {
    liquidity: { state, at, due, gapDay, soonIn, soonOut, gap, percent }, weeks, months, threatened: short ? { month: short.month, gap: -short.room } : null,
    debt: { state: over, assets, debts, gap: debts - assets, unvalued: i.assets.filter((a) => a.liquidation === null).length },
    meeting: i.form === 'ug' ? (short ? '§ 5a Abs. 4 GmbHG' : null) : i.form !== 'other' && i.capital > 0 && i.equity * 2 < i.capital ? (i.form === 'ag' ? '§ 92 Abs. 1 AktG' : '§ 49 Abs. 3 GmbHG') : null,
    applyUntil: !i.limited ? null : state === 'unable' ? addDays(i.date, 21) : over === 'over' ? addDays(i.date, 42) : null,
  }
}

export const liquidityWords: Record<LiquidityState, { title: string; text: string }> = {
  able: { title: 'Zahlungsfähig', text: 'Die flüssigen Mittel decken alles, was fällig ist und in den nächsten drei Wochen fällig wird.' },
  delay: { title: 'Zahlungsstockung', text: 'Am Stichtag fehlt Geld, innerhalb von drei Wochen schließt sich die Lücke. Das ist noch keine Zahlungsunfähigkeit.' },
  small: { title: 'Lücke unter 10 %', text: 'Die Lücke bleibt nach drei Wochen, liegt aber unter 10 % der fälligen Verbindlichkeiten. In der Regel ist das noch keine Zahlungsunfähigkeit, es sei denn, die Lücke wächst absehbar auf 10 % oder mehr.' },
  unable: { title: 'Zahlungsunfähig', text: 'Nach drei Wochen fehlen mindestens 10 % der fälligen Verbindlichkeiten. In der Regel ist das Zahlungsunfähigkeit nach § 17 InsO, wenn sich die Lücke nicht mit an Sicherheit grenzender Wahrscheinlichkeit bald schließt.' },
}
export const meetingText = (i: Pick<CrisisInput, 'form'>, law: string): string => `Die Versammlung der ${i.form === 'ag' ? 'Aktionäre' : 'Gesellschafter'} ist unverzüglich einzuberufen, weil ${i.form === 'ug' ? 'die Zahlungsunfähigkeit droht' : 'die Hälfte des Kapitals verloren ist'} (${law}).`
/** What the check found, one line each; the reasons of the letter. */
export function crisisFindings(i: CrisisInput, c: Crisis): string[] {
  const list: string[] = []
  const l = c.liquidity
  if (l.state === 'unable') list.push(`Zahlungsunfähigkeit (§ 17 InsO): Innerhalb von drei Wochen nach dem ${formatDate(i.date)} fehlen ${formatEuro(l.gap)}. Das sind ${l.percent.toLocaleString('de-DE')} % der fälligen Verbindlichkeiten.`)
  if (l.state === 'small') list.push(`Liquiditätslücke: Innerhalb von drei Wochen nach dem ${formatDate(i.date)} fehlen ${formatEuro(l.gap)}, das sind ${l.percent.toLocaleString('de-DE')} % der fälligen Verbindlichkeiten. Wächst die Lücke auf 10 %, liegt in der Regel Zahlungsunfähigkeit vor (§ 17 InsO).`)
  if (c.threatened) list.push(`Drohende Zahlungsunfähigkeit (§ 18 InsO): Nach der Planung reichen die Mittel im ${formatMonth(c.threatened.month)} nicht mehr; es fehlen dann ${formatEuro(c.threatened.gap)}.`)
  if (c.debt.state === 'over') list.push(`Überschuldung (§ 19 InsO): Eine Fortführung über die nächsten zwölf Monate ist nicht überwiegend wahrscheinlich, und das Vermögen zu Liquidationswerten deckt die Verbindlichkeiten nicht. Es fehlen ${formatEuro(c.debt.gap)}.`)
  if (c.meeting && i.form !== 'ug') list.push(`Verlust der Hälfte des Kapitals (${c.meeting}): Das Eigenkapital beträgt ${formatEuro(i.equity)} bei ${formatEuro(i.capital)} gezeichnetem Kapital.`)
  return list
}

/** First draft of the notice; read and changed before it goes out. */
export function crisisLetter(i: CrisisInput, c: Crisis, f: { salutation: string; company: string; year: string }): string {
  const findings = crisisFindings(i, c)
  const duties: string[] = []
  if (i.limited) {
    if (c.liquidity.state === 'unable' || c.debt.state === 'over') duties.push('Bei Zahlungsunfähigkeit müssen Sie den Insolvenzantrag ohne schuldhaftes Zögern stellen, spätestens nach drei Wochen, bei Überschuldung spätestens nach sechs Wochen (§ 15a InsO). Diese Fristen sind Höchstfristen; sie dürfen nur für ernsthafte Sanierungsversuche genutzt werden.', 'Ab dem Eintritt der Insolvenzreife dürfen Sie nur noch Zahlungen leisten, die mit der Sorgfalt eines ordentlichen Geschäftsleiters vereinbar sind. Für andere Zahlungen haften Sie persönlich (§ 15b InsO).', 'Ein verspäteter oder unterlassener Antrag ist strafbar (§ 15a Abs. 4 und 5 InsO).')
    else duties.push('Tritt Zahlungsunfähigkeit oder Überschuldung ein, müssen Sie ohne schuldhaftes Zögern einen Insolvenzantrag stellen, spätestens nach drei beziehungsweise sechs Wochen (§ 15a InsO), und dürfen grundsätzlich keine Zahlungen mehr leisten (§ 15b InsO).')
    duties.push('Als Geschäftsleitung müssen Sie Entwicklungen, die den Fortbestand gefährden, fortlaufend beobachten und gegensteuern (§ 1 StaRUG).')
  } else duties.push('Eine Pflicht zum Insolvenzantrag trifft Sie als Einzelperson oder persönlich haftende Gesellschafter nicht. Ein eigener Antrag kann trotzdem sinnvoll sein, auch wegen der Restschuldbefreiung (§§ 13, 18, 286 InsO).')
  if (c.meeting) duties.push(meetingText(i, c.meeting))
  return [
    `${f.salutation},`,
    `bei den Arbeiten am Jahresabschluss ${f.year} von ${f.company} sind uns Anhaltspunkte aufgefallen, die auf einen Insolvenzgrund hindeuten können. Darauf müssen wir Sie nach § 102 StaRUG hinweisen.`,
    findings.length ? `Unsere Feststellungen zum ${formatDate(i.date)}:\n${findings.map((x) => `- ${x}`).join('\n')}` : 'Die Einzelheiten besprechen wir gern mit Ihnen.',
    `Daran knüpfen sich diese Pflichten:\n${duties.map((x) => `- ${x}`).join('\n')}`,
    'Diese Einschätzung beruht auf den Zahlen, die uns vorliegen. Sie ersetzt keine Prüfung der Insolvenzreife. Bitte lassen Sie diese sofort durch einen im Insolvenzrecht erfahrenen Berater vornehmen, und sprechen Sie uns auf einen kurzfristigen Termin an.',
    'Bitte bestätigen Sie uns den Erhalt dieses Schreibens.',
  ].join('\n\n')
}

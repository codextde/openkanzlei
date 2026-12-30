import { formatMonth } from '../dates.ts'
import { type Cents, formatWhole, round, sum } from '../money.ts'
import { type Bwa, type BwaAccount, type BwaRow, bwaRow } from './bwa.ts'

export interface Point {
  tone: 'good' | 'bad' | 'warn' | 'plain'
  text: string
}
export interface Explanation {
  /** Says as well when entries of the month are still missing. */
  title: string
  points: Point[]
}

const euro = (n: Cents) => `${formatWhole(Math.abs(n))} €`
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`
const costRows = ['material', 'personal', 'raum', 'betr_steuern', 'versicherung', 'besondere', 'kfz', 'werbung_reise', 'warenabgabe', 'abschreibung', 'reparatur', 'sonstige', 'zinsaufwand', 'neutr_aufwand']
const incomeRows = ['bestand', 'eigenleistungen', 'sonst_erloese', 'zinsertrag', 'neutr_ertrag']

type Key = 'month' | 'cumulated'
const old = { month: 'previousMonth', cumulated: 'previousCumulated' } as const

/** What changed most against last year, and through which account. Plain rules, no guessing. */
export function explainBwa(b: Bwa, key: Key = 'month'): Explanation {
  const change = (r: Pick<BwaRow, Key | 'previousMonth' | 'previousCumulated'>) => r[key] - r[old[key]]
  const biggest = (r: BwaRow): BwaAccount | undefined => {
    const all = [...r.accounts].sort((x, y) => Math.abs(change(y)) - Math.abs(change(x)))
    return all.find((a) => Math.sign(change(a)) === Math.sign(change(r)))
  }
  const [year, month] = [b.month.slice(0, 4), formatMonth(b.month)]
  const lastYear = String(Number(year) - 1)
  const when = key === 'month' ? `Im ${month}` : `Von ${formatMonth(b.months[0]!)} bis ${month}`
  const result = bwaRow(b, 'vorl_ergebnis')
  const output = bwaRow(b, 'gesamtleistung')
  const turnover = bwaRow(b, 'umsatz')
  const compared = b.rows.some((r) => r.accounts.some((a) => a[old[key]] !== 0))
  const points: Point[] = []

  const { gaps, incomplete } = missing(b)
  const before = result[old[key]]
  const lastResult = compared ? ` (${lastYear}: ${before >= 0 ? 'Gewinn' : 'Verlust'} ${euro(before)})` : ''
  const versus = !compared || before < 0 ? lastResult : change(result) === 0 ? `, so viel wie ${lastYear}` : `, ${euro(change(result))} ${change(result) > 0 ? 'mehr' : 'weniger'} als ${lastYear}`
  // An unfinished month beside a finished one says nothing.
  const [soFar, end] = incomplete ? ['bisher ', `, ${key === 'month' ? 'der Monat' : month} ist noch nicht vollständig gebucht`] : ['', result[key] >= 0 ? versus : lastResult]
  const title = result[key] >= 0 ? `${when} blieben ${soFar}${euro(result[key])} übrig${end}.` : `${when} entstand ${soFar}ein Verlust von ${euro(result[key])}${end}.`

  if (compared && change(turnover) !== 0) {
    const more = change(turnover) > 0
    const rate = turnover[old[key]] > 0 ? ` um ${percent(round((Math.abs(change(turnover)) / turnover[old[key]]) * 100, 1))}` : ''
    const top = biggest(turnover)
    points.push({ tone: more ? 'good' : 'bad', text: `Der Umsatz ist${rate} ${more ? 'gestiegen' : 'gesunken'}, auf ${euro(turnover[key])}.${top && turnover.accounts.length > 1 ? ` Den Ausschlag gibt „${brief(top.name)}“ (${signed(change(top))}).` : ''}` })
  }
  const goods = bwaRow(b, 'material')
  if (compared && output[key] > 0 && output[old[key]] > 0 && goods[key] > 0 && goods[old[key]] > 0) {
    const [now, before] = [(goods[key] / output[key]) * 100, (goods[old[key]] / output[old[key]]) * 100]
    if (Math.abs(now - before) >= 1) points.push({ tone: now > before ? 'bad' : 'good', text: `Von 100 € Leistung gehen ${round(now)} € in Material und Waren, ${lastYear} waren es ${round(before)} €.` })
  }

  const limit = Math.max(10_000, Math.abs(output[key]) * 0.01)
  const booked = (r: BwaRow) => r.accounts.some((a) => a[key] !== 0)
  const movers = [...costRows, ...incomeRows].map((id) => bwaRow(b, id)).filter((r) => r.id !== 'material' && !gaps.some((g) => g.row === r.id) && (booked(r) || !incomplete) && Math.abs(change(r)) >= limit)
  if (compared) {
    for (const r of movers.sort((x, y) => Math.abs(change(y)) - Math.abs(change(x))).slice(0, 4)) {
      const more = change(r) > 0
      const top = biggest(r)
      if (!booked(r)) points.push({ tone: 'plain', text: `${r.label}: nichts gebucht, ${lastYear} waren es ${euro(r[old[key]])}.` })
      else points.push({ tone: more === r.cost ? 'bad' : r.cost && incomplete ? 'plain' : 'good', text: `${r.label}: ${euro(change(r))} ${more ? 'mehr' : 'weniger'}${top ? `, vor allem durch „${brief(top.name)}“ (${signed(change(top))})` : ''}.` })
    }
  }
  points.push(...gaps.map((g) => g.point))
  return { title, points }
}

/** "Abschreibungen auf Sachanlagen (ohne AfA auf …)" -> "Abschreibungen auf Sachanlagen" */
const brief = (name: string) => name.replace(/\s*\(.*$/, '').replace(/ (nach )?§ .*$/, '')
const signed = (n: Cents) => `${n > 0 ? '+' : '−'}${euro(n)}`

/** Costs that come every month, or came in this month last year, but are not booked this time make the result look too good. */
function missing(b: Bwa): { gaps: { row: string; point: Point }[]; incomplete: boolean } {
  const index = b.months.indexOf(b.month)
  const gaps: { row: string; point: Point }[] = []
  const warn = (row: string, text: string) => void gaps.push({ row, point: { tone: 'warn', text } })
  const absent = ['personal', 'raum', 'versicherung', 'kfz', 'abschreibung'].map((id) => bwaRow(b, id)).filter((r) => {
    const earlier = index > 0 ? r.months.slice(0, index) : r.previousMonths
    return r.month === 0 && earlier.length > 0 && earlier.filter((v) => v > 0).length >= Math.max(2, earlier.length * 0.7)
  })
  for (const r of absent) {
    const earlier = (index > 0 ? r.months.slice(0, index) : r.previousMonths).filter((v) => v > 0)
    warn(r.id, `${r.label} fehlen in diesem Monat, sonst sind es im Schnitt ${euro(sum(earlier) / earlier.length)}. Das Ergebnis ist um diesen Betrag zu gut.`)
  }
  const staff = bwaRow(b, 'personal')
  if (!absent.includes(staff) && staff.cumulated === 0 && staff.previousCumulated > 0) warn('personal', `Personalkosten sind in diesem Jahr noch nicht gebucht. Im Vorjahr waren es bis hierher ${euro(staff.previousCumulated)}.`)
  const wear = bwaRow(b, 'abschreibung')
  const lastYear = sum(wear.previousMonths)
  const due = wear.month === 0 && wear.previousMonth > 0
  if (absent.includes(wear)) return { gaps, incomplete: true }
  if (wear.cumulated === 0 && lastYear > 0) warn('abschreibung', `Abschreibungen sind noch nicht gebucht. Im ganzen Vorjahr waren es ${euro(lastYear)}.`)
  else if (due) warn('abschreibung', `${wear.label} fehlen in diesem Monat, vor einem Jahr waren es ${euro(wear.previousMonth)}. Das Ergebnis ist noch zu gut.`)
  return { gaps, incomplete: absent.length > 0 || due }
}

import { formatMonth } from '../dates.ts'
import { type Cents, formatEuro } from '../money.ts'
import { yearParams } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import { type Slip, sumLines, voluntaryLine } from './slip.ts'
import { rateInt, share } from './svMath.ts'

type Person = Pick<EmployeeRecord, 'contributionGroup' | 'privateHealth' | 'privateCare' | 'privateSickPay' | 'voluntary'>

/**
 * One-time pay reaches back below the ceilings of the earlier months of the year (§ 23a Abs. 3 SGB IV), and with it the subsidy to a private or voluntary insurance (§ 257 SGB V, § 61 SGB XI).
 * Says what could still be due for them, at most; `earlier` are the slips of the year before this one, `supplement` the additional rate of the insurer.
 */
export function laterSubsidy(e: Person, slip: Slip, earlier: Slip[], supplement: number): string | null {
  const voluntary = e.contributionGroup[0] === '9' || Boolean(e.voluntary?.selfPays)
  if ((!e.privateHealth && !voluntary) || e.voluntary?.subsidy === 'ceiling' || !slip.sv.once.total) return null
  const { grenzen, sv } = yearParams(Number(slip.month.slice(0, 4)))
  const left = slip.sv.once.total - Math.max(0, grenzen.kvMonat - slip.sv.regular)
  if (left <= 0) return null
  const months = new Set<string>()
  /** Up to the most the firm bears for a month, on pay up to the ceiling, and all months together on what is left of the one-time pay. */
  const open = (percent: number, premium: Cents, paid: (s: Slip) => Cents): Cents => {
    const half = rateInt(percent / 2)
    const most = (s: Slip) => (voluntary ? share(grenzen.kvMonat, half) : Math.min(Math.floor((premium * Math.min(30, s.days.sv)) / 60), share(grenzen.kvMonat, half)))
    const sum = earlier.reduce((n, s) => {
      const amount = s.days.sv ? Math.max(0, Math.min(most(s) - paid(s), share(Math.max(0, grenzen.kvMonat - s.sv.regular), half))) : 0
      if (amount) months.add(s.month)
      return n + amount
    }, 0)
    return Math.min(sum, share(left, half))
  }
  const borne = (s: Slip, care: boolean) => s.sv.lines.filter((l) => voluntaryLine(l) && (l.branch === 'pv') === care).reduce((n, l) => n + l.arbeitgeber, 0)
  const health = open((e.privateSickPay ? sv.kv.allgemein : sv.kv.ermaessigt) + (voluntary ? supplement : sv.kv.zusatzbeitragDurchschnitt), e.privateHealth, (s) => s.subsidy.kv + borne(s, false))
  const care = open(sv.pv.satz, e.privateCare, (s) => s.subsidy.pv + borne(s, true))
  const amount = health + care - [...earlier, slip].reduce((n, s) => n + sumLines(s.lines, (l) => l.nr === '9012'), 0)
  if (amount <= 0) return null
  const list = [...months].sort().map(formatMonth)
  return `Die Einmalzahlung kann auch für ${list.length > 1 ? `${list[0]} bis ${list.at(-1)}` : list[0]} einen höheren Zuschuss zur Kranken- und Pflegeversicherung bringen, weil der laufende Lohn unter der Beitragsbemessungsgrenze lag (§ 257 SGB V): höchstens ${formatEuro(amount)}. Nachzahlen können Sie ihn mit der Lohnart 9012.`
}

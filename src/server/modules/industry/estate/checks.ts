import { addDays, formatDate, formatMonth, today, year } from '../../../../core/dates.ts'
import { estateRate } from '../../../../core/industry/estate/rates.ts'
import { termsAt } from '../../../../core/industry/estate/lease.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { arrears, rentRoll } from './dues.ts'
import { plans } from './house.ts'
import { leasesOf, metersOf, objects } from './objects.ts'
import { pendingStatements } from './statements.ts'

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} und ${list.length - 3} weitere` : list.join(', '))

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const day = today() > fy.end ? fy.end : today()
  const month = day.slice(0, 7)
  const found: Check[] = []
  const add = (id: string, tone: Check['tone'], title: string, text: string, tab: string) => void found.push({ id: `estate-${id}`, tone, title, text, tab })
  const all = objects(db, c.id)

  const late = arrears(db, c, day)
  const notice = late.filter((a) => a.state === 'notice')
  if (notice.length) add('notice', 'bad', 'Rückstand von zwei Monatsmieten', `${names(notice.map((a) => `${a.partner} ${formatEuro(a.open)}`))}. Ab diesem Betrag können Sie fristlos kündigen, bis der Mieter zahlt (§ 543 Abs. 2 Nr. 3 b BGB).`, 'mieten')
  const rest = late.filter((a) => a.state === 'open')
  if (rest.length) add('arrears', 'warn', 'Mieten sind offen', `${names(rest.map((a) => a.partner))}, zusammen ${formatEuro(sum(rest.map((a) => a.open)))}.`, 'mieten')

  const missing = rentRoll(db, c, month).filter((r) => r.leaseId !== null && r.open === null && r.total > 0)
  if (missing.length) add('dues', 'warn', `${formatMonth(month)} ist noch nicht gebucht`, `Für ${missing.length} Verträge fehlt die Forderung, zusammen ${formatEuro(sum(missing.map((r) => r.total)))}.`, 'mieten')

  for (const o of all.filter((o) => o.kind === 'house')) {
    for (const p of pendingStatements(db, c.id, o, day)) {
      if (p.deadline < day) add(`late-${o.id}`, 'bad', `Abrechnung ${year(p.to)} ist zu spät`, `${o.name}: Seit dem ${formatDate(p.deadline)} können Sie nichts mehr nachfordern. Guthaben stehen den Mietern weiter zu (§ 556 Abs. 3 BGB).`, 'abrechnung')
      else if (p.deadline <= addDays(day, 120)) add(`due-${o.id}`, 'warn', `Betriebskosten ${year(p.to)} abrechnen`, `${o.name}: Die Abrechnung muss bis zum ${formatDate(p.deadline)} bei den Mietern sein.`, 'abrechnung')
    }
    const leases = leasesOf(db, c.id, o.id)
    const high = leases.filter((l) => l.deposit > (termsAt(l.terms, l.start.slice(0, 7))?.rent ?? l.terms[0]?.rent ?? 0) * estateRate('depositRents', day))
    if (high.length) add(`deposit-${o.id}`, 'warn', 'Kaution ist zu hoch', `${names(high.map((l) => l.partner))}: Erlaubt sind höchstens drei Kaltmieten (§ 551 Abs. 1 BGB).`, 'objekte')
    const meters = metersOf(db, c.id, o.id)
    const unread = leases.filter((l) => l.end && l.end >= fy.start && l.end <= day && meters.some((m) => m.unitId === l.unitId && !m.readings.some((r) => Math.abs(Date.parse(r.date) - Date.parse(l.end!)) <= 31 * 86_400_000)))
    if (unread.length) add(`reading-${o.id}`, 'warn', 'Zwischenablesung fehlt', `${names(unread.map((l) => l.partner))} in ${o.name}: Beim Auszug sind die Zähler abzulesen (§ 9b HeizkostenV).`, 'zaehler')
  }
  for (const o of all.filter((o) => o.kind === 'weg')) {
    if (day.slice(5) >= '10-01' && !plans(db, c.id, o.id).some((p) => p.year === year(day) + 1)) add(`plan-${o.id}`, 'warn', `Wirtschaftsplan ${year(day) + 1} fehlt`, `${o.name}: Der Verwalter stellt ihn für jedes Kalenderjahr auf (§ 28 Abs. 1 WEG).`, 'plan')
  }
  if (!found.length) add('fine', 'good', 'Alles in Ordnung', 'Mieten, Abrechnungen und Zähler sind auf dem Stand.', 'objekte')
  return found
}

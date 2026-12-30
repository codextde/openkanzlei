import { addMonths, endOfMonth } from '../dates.ts'
import { type Cents, formatEuro } from '../money.ts'
import type { Finding } from './checks.ts'
import { isMini } from './jobs.ts'
import { yearParams } from './params.ts'
import { monthHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

/** A Minijob may pass its limit in two months of twelve, up to twice of it (§ 8 Abs. 1b SGB IV). `months`: contributable pay up to this month. */
export function minijobHints(months: { month: string; pay: Cents }[], limitOf: (month: string) => Cents): string[] {
  const now = months.at(-1)!
  const limit = limitOf(now.month)
  if (now.pay <= limit) return []
  const from = addMonths(`${now.month}-01`, -11).slice(0, 7)
  const over = months.filter((m) => m.month >= from && m.pay > limitOf(m.month))
  const year = months.filter((m) => m.month.slice(0, 4) === now.month.slice(0, 4)).reduce((n, m) => n + m.pay, 0)
  return [
    ...(now.pay > 2 * limit ? [`${formatEuro(now.pay)} sind mehr als das Doppelte der Minijob-Grenze von ${formatEuro(limit)}. Bitte prüfen, ob es noch ein Minijob ist (§ 8 Abs. 1b SGB IV).`] : []),
    ...(over.length > 2 ? [`Die Minijob-Grenze ist in ${over.length} Monaten von zwölf überschritten. Unvorhersehbar darf das nur zweimal sein (§ 8 Abs. 1b SGB IV). Bitte prüfen, ob es noch ein Minijob ist.`] : []),
    ...(year > 14 * limit ? [`Im Kalenderjahr sind es ${formatEuro(year)}, mehr als das Vierzehnfache der Minijob-Grenze. Bitte prüfen, ob es noch ein Minijob ist (§ 8 SGB IV).`] : []),
  ]
}

/** What several jobs of one person lead to. */
export function jobFindings(e: EmployeeRecord, month: string): Finding[] {
  const jobs = (e.jobs ?? []).filter((j) => j.start <= endOfMonth(`${month}-01`) && (!j.end || j.end >= `${month}-01`))
  const list: Finding[] = []
  const hint = (text: string) => void list.push({ level: 'hint', field: 'jobs', text })
  if (e.otherJobs && !(e.jobs ?? []).length && e.personGroup !== '') hint('Für die weitere Beschäftigung fehlt das Entgelt. Bis dahin rechnet das Programm ohne Übergangsbereich, und im Minijob mit der Mindestbemessungsgrundlage von 175 €.')
  if (!jobs.length) return list
  const p = yearParams(Math.min(2027, Math.max(2025, Number(month.slice(0, 4)))))
  const pay = e.payKind === 'hourly' ? Math.round(monthHours(e) * e.salary) : e.salary
  const sum = (group: typeof jobs) => group.reduce((n, j) => n + j.pay, 0)
  const minis = jobs.filter(isMini)
  const insured = jobs.filter((j) => !isMini(j) && j.contributionGroup !== '0000')
  if (e.kind === 'minijob') {
    const total = pay + sum(minis)
    if (minis.length && total > p.minijob.grenzeMonat) list.push({ level: 'stop', field: 'jobs', text: `Mehrere Minijobs zählen zusammen: ${formatEuro(total)} liegen über der Grenze von ${formatEuro(p.minijob.grenzeMonat)} (§ 8 Abs. 2 SGB IV). Alle sind dann voll versicherungspflichtig.` })
    if (minis.length && insured.length) hint('Neben einer Hauptbeschäftigung bleibt nur der zuerst begonnene Minijob versicherungsfrei (§ 8 Abs. 2 SGB IV).')
    return list
  }
  if (e.contributionGroup === '1111' && insured.length && (pay + sum(insured)) * 12 > p.grenzen.jaeg) hint(`Mit allen Beschäftigungen liegt das Jahresentgelt über ${formatEuro(p.grenzen.jaeg)}. Bitte prüfen, ob die Krankenversicherung freiwillig ist (Gruppe 9111 oder 0110).`)
  const pension = minis.filter((j) => j.contributionGroup.startsWith('61'))
  if (pension.length && pay + sum(insured) + sum(pension) > p.grenzen.rvAlvMonat) hint(`Mit dem Minijob liegt das Entgelt über der Grenze der Rentenversicherung von ${formatEuro(p.grenzen.rvAlvMonat)}. Zu viel gezahlte Beiträge gibt es nur auf Antrag bei Krankenkasse und Minijob-Zentrale zurück.`)
  return list
}

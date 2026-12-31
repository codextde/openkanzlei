import { daysInMonth, endOfMonth, formatDate, formatMonth } from '../../../core/dates.ts'
import { type Cents, round } from '../../../core/money.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { type BonusMonth, capacityPercent, familySupplement, isCandidate, lawVersion, needsRegion, newOfficial, type Official, type OfficialLaw, officialParts, officialPlace, type YearlyBonus } from '../../../core/payroll/official.ts'
import { officialLaw } from '../../../core/payroll/officialData.ts'
import { bonusMonth, type OfficialMonth } from '../../../core/payroll/officialLines.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import { fullHours, type Tariff } from '../../../core/payroll/tariff.ts'
import type { TariffMonth } from '../../../core/payroll/tariffLines.ts'
import { recordAt } from './service.ts'
import type { TariffInput } from './tariffMonth.ts'

const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const shareOf = (t: Tariff, e: EmployeeRecord, day: string, state: string) => weekHours(e) / (fullHours(t, e.tariff!, day, e.workState ?? state) || weekHours(e) || 1)
const sum = (list: { amount: Cents }[]) => list.reduce((n, x) => n + x.amount, 0)

/** What the law adds to the basic pay of a civil servant in a month. Without one of our laws only the levy is left. */
export function officialMonth(i: TariffInput, e: EmployeeRecord, t: Tariff | null): TariffMonth {
  const first = `${i.month}-01`
  const last = endOfMonth(first)
  const law = e.tariff ? officialLaw(e.tariff.table) : undefined
  const o = e.official ?? newOfficial()
  const warnings: string[] = []
  const allowances: TariffMonth['allowances'] = []
  let share = 1
  if (law && t && e.tariff) {
    const v = lawVersion(law, i.level ?? last)
    const place = e.tariff
    share = shareOf(t, e, i.level ?? last, i.client.state)
    if (!v) warnings.push(`Für ${formatMonth(i.month)} ist in „${law.name}“ keine Tabelle hinterlegt. Gerechnet ist nur mit dem eingetragenen Grundgehalt.`)
    else lawHints({ law, v, o, e, month: i.month, share }, warnings)
    // The family supplement counts for the whole month in which its conditions are met on one day (§ 41 BBesG and the laws of the states).
    const begin = recordAt(i.history, e.start > first ? e.start : first).official ?? o
    const worth = (x: Official) => (v ? Object.values(familySupplement(law, v, x, place)).reduce((n, a) => n + a, 0) : 0)
    const family = worth(begin) > worth(o) ? begin : o
    for (const { from } of i.segments) {
      const then = recordAt(i.history, from)
      if (then.tariff?.table !== law.id) continue
      const own = { ...(then.official ?? o), partner: family.partner, children: family.children, before: family.before, uncut: family.uncut, region: begin.region ?? family.region }
      for (const p of officialParts(law, own, then.tariff, i.level ?? from, shareOf(t, then, i.level ?? from, i.client.state))) {
        const known = allowances.find((x) => x.nr === p.nr && x.name === p.name)
        if (known) known.segments.find((s) => s.from === from)!.salary += p.amount
        else allowances.push({ nr: p.nr, name: p.name, segments: i.segments.map((s) => ({ from: s.from, salary: s.from === from ? p.amount : 0 })) })
      }
    }
  }
  if (e.end && e.end >= first && e.end <= last && e.endReason !== 'retirement' && e.endReason !== 'death') {
    warnings.push(`Austritt am ${formatDate(e.end)}: Ohne Anspruch auf Versorgung ist in der gesetzlichen Rentenversicherung nachzuversichern. Die Beiträge trägt der Dienstherr allein (§ 8 Abs. 2, §§ 181 bis 186 SGB VI). Das Programm berechnet sie nicht, bitte bei der Rentenversicherung oder der Versorgungskasse melden.`)
  }
  const bonus = law?.bonus
  const full = t && e.tariff ? fullHours(t, e.tariff, last, e.workState ?? i.client.state) : null
  return {
    label: law && e.tariff ? `${law.name}, ${officialPlace(e.tariff.group, e.tariff.step)}${full && full !== weekHours(e) ? `, ${hours(weekHours(e))} von ${hours(full)} Stunden` : ''}` : t && e.tariff ? `${t.name}, Gruppe ${e.tariff.group}` : 'Besoldung nach Vertrag',
    ...(e.tariff ? { grade: officialPlace(e.tariff.group, e.tariff.step).replace('Besoldungsgruppe ', '') } : {}),
    calendar: true, allowances, yearly: null, yearlyUsual: 0, funds: [], first: true,
    vwl: law ? round(((e.tariff && isCandidate(e.tariff.group) && law.savingsCandidates) || (law.savings ?? 0)) * Math.min(1, share)) : 0,
    official: {
      official: o, group: e.tariff?.group ?? '', share,
      monthly: bonus?.kind === 'monthly' ? bonus : null,
      yearly: bonus?.kind === 'yearly' && isDue(bonus, i.month, e) ? { rule: bonus, before: bonus.percent ? monthsBefore(i, law!, t!, warnings) : [] } : null,
      levy: levyOf(i, o),
    },
    warnings,
  }
}

/** In its month; a share of the year's pay also with the last pay (Art. 87 Abs. 2 BayBesG). */
const isDue = (b: YearlyBonus, month: string, e: EmployeeRecord) => Number(month.slice(5)) === b.month || Boolean(b.percent && e.end?.startsWith(month))

function levyOf(i: TariffInput, o: Official): OfficialMonth['levy'] {
  const s = i.settings.officials
  const percent = [...s.rates].sort((a, b) => a.from.localeCompare(b.from)).findLast((r) => r.from <= i.month)?.percent ?? 0
  return percent || o.levy ? { percent, amount: o.levy, payee: { name: s.fundName || 'Versorgungskasse', iban: s.fundIban || null, bic: null, reference: s.fundMember || null, pooled: true } } : null
}

function lawHints(x: { law: OfficialLaw; v: NonNullable<ReturnType<typeof lawVersion>>; o: Official; e: EmployeeRecord; month: string; share: number }, warnings: string[]): void {
  const { law, v, o, e, month } = x
  const before = law.versions[law.versions.indexOf(v) - 1]
  const starts = v.from.startsWith(month)
  if (needsRegion(v) && !o.region) warnings.push(`Die ${law.regions} der Wohnung fehlt. Gerechnet ist der Familienzuschlag mit Stufe I.`)
  if (starts && v.pending) warnings.push(`Die Besoldung ab ${formatDate(v.from)} steht unter Vorbehalt: ${law.notes[0]}`)
  const forPartner = (list: typeof v | undefined) => list?.family.some((r) => r.part === 'partner')
  if (starts && o.partner !== 'none' && forPartner(before) && !forPartner(v)) warnings.push('Der Zuschlag für Verheiratete ist jetzt Teil des Grundgehalts. Bitte prüfen, ob eine Ausgleichszulage zusteht, und sie als laufenden Bezug eintragen (Lohnart 1477).')
  const old = before?.hours ?? law.hours
  if (v.hours && v.hours !== old && weekHours(e) === old && !e.tariff?.hours) warnings.push(`Seit ${formatDate(v.from)} hat eine volle Stelle ${hours(v.hours)} Wochenstunden. Eingetragen sind ${hours(old)}: Das zählt als Teilzeit. Bitte die Wochenstunden prüfen.`)
  if (o.capacity && capacityPercent(law, 0) === null) warnings.push('Den Zuschlag bei begrenzter Dienstfähigkeit rechnet das Programm für dieses Land nicht. Bitte als laufenden Bezug eintragen (Lohnart 1475).')
}

/** The months of the year before this one, from the payslips or, where there are none, from the table. */
function monthsBefore(i: TariffInput, law: OfficialLaw, t: Tariff, warnings: string[]): BonusMonth[] {
  const result: BonusMonth[] = []
  const estimated: string[] = []
  for (let n = 1; n < Number(i.month.slice(5)); n++) {
    const m = `${i.month.slice(0, 5)}${String(n).padStart(2, '0')}`
    const day = endOfMonth(`${m}-01`)
    const e = recordAt(i.history, day)
    if (e.kind !== 'official' || !e.tariff || e.start > day || (e.end && e.end < `${m}-01`)) continue
    const o = e.official ?? newOfficial()
    const days = daysInMonth(Number(m.slice(0, 4)), n)
    const paid = monthDays(e, m, i.absences).paidDates.size
    if (!paid) continue
    const share = shareOf(t, e, day, i.client.state)
    const facts = { group: e.tariff.group, children: o.children, whole: paid === days, share }
    const slip = i.known.get(m)?.slip
    if (slip) result.push(bonusMonth(slip.lines, facts))
    else {
      const parts = officialParts(law, o, e.tariff, day, share)
      const family = sum(parts.filter((p) => p.nr === '1470' || p.nr === '1471'))
      estimated.push(formatMonth(m))
      result.push({ ...facts, pay: round(((e.salary + sum(parts) - family) * paid) / days), family: round((family * paid) / days) })
    }
  }
  if (estimated.length) warnings.push(`Jährliche Sonderzahlung: ${estimated.join(', ')} sind hier nicht abgerechnet. Gerechnet ist für diese Monate mit der Tabelle.`)
  return result
}

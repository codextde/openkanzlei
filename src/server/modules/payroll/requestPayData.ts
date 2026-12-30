import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch, type SvBranch } from '../../../core/payroll/sv.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { monthsOf, monthTables, type Part, type SheetInput, yes } from './requestParts.ts'

/** Pay data of single months (§ 108a SGB IV): the figures of the pay slip in the order of the data set, regular and one-time apart. */
export function payData(i: SheetInput): Part {
  const { months, gaps } = monthsOf(i)
  const slips = new Map(months.map((m) => [m, i.person.known.get(m)!.slip] as const))
  // What the contributions would be without the one-time pay; the rest belongs to it.
  const steady = new Map(months.map((m) => [m, slips.get(m)!.sv.once.total ? i.person.slip(m, 0, { lines: (l) => l.sv !== 'einmal' }) : slips.get(m)!] as const))
  const share = (s: Slip, branches: SvBranch[]): Cents => s.sv.lines.reduce((n, l) => (branches.includes(l.branch) ? n + l.arbeitnehmer : n), 0)
  const row = (label: string, pick: (s: Slip, m: string) => string): [string, (m: string) => string] => [label, (m) => pick(slips.get(m)!, m)]
  const money = (label: string, pick: (s: Slip, m: string) => Cents) => row(label, (s, m) => euro(pick(s, m)))
  const parts = (label: string, branches: SvBranch[]) => [
    money(`${label} laufend, Anteil Mitarbeiter`, (_, m) => share(steady.get(m)!, branches)),
    money(`${label} einmalig, Anteil Mitarbeiter`, (s, m) => share(s, branches) - share(steady.get(m)!, branches)),
  ]
  const apart = [...slips.values()].some((s) => s.sv.once.alv !== undefined)
  const all = [
    row('Beginn', (s) => formatDate(s.days.from)), row('Personengruppe', (_, m) => i.person.record(m).personGroup), row('Beitragsgruppe', (_, m) => i.person.record(m).contributionGroup), row('Zuschlag für Kinderlose', (s) => yes(s.sv.childless)), row('Übergangsbereich', (s) => yes(s.sv.midijob)),
    row('Einzugsstelle', (s) => (s.sv.insurer ? insurerName(s.sv.insurer) : '')), row('Steuerklasse', (s) => String(s.person.taxClass ?? '')), row('Faktor', (s) => (s.person.factor ? String(s.person.factor).replace('.', ',') : '')), row('Kinderfreibeträge', (s) => String(s.person.childAllowance).replace('.', ',')), row('Kirchensteuerabzug', (s) => yes(s.person.church)),
    money('Freibetrag im Monat', (_, m) => i.person.record(m).allowance - i.person.record(m).addition), row('Steuertage', (s) => String(s.days.tax)), row('SV-Tage', (s) => String(s.days.sv)),
    money('Gesamtbrutto', (s) => s.gross), money('Steuerbrutto laufend', (s) => s.taxable.regular), money('Steuerbrutto einmalig', (s) => s.taxable.once), money('SV-Brutto laufend', (s) => s.sv.regular), money('SV-Brutto einmalig', (s) => s.sv.once.total),
    ...[2, 15, 20, 25, 30].map((rate) => money(`Pauschal mit ${rate} % versteuert`, (s) => sumLines(s.lines, (l) => l.tax === `pauschal${rate}`))),
    money('Lohnsteuer laufend', (s) => s.tax.regular.wage - s.tax.settled.wage), money('Lohnsteuer einmalig', (s) => s.tax.once.wage), money('Solidaritätszuschlag laufend', (s) => s.tax.regular.soli - s.tax.settled.soli), money('Solidaritätszuschlag einmalig', (s) => s.tax.once.soli), money('Kirchensteuer laufend', (s) => s.tax.regular.church - s.tax.settled.church), money('Kirchensteuer einmalig', (s) => s.tax.once.church),
    money('Beitragspflichtig KV laufend', (s) => s.sv.counted.kv - (s.sv.marchRule ? 0 : s.sv.once.kv)), money('Beitragspflichtig KV einmalig', (s) => s.sv.once.kv), money('Beitragspflichtig RV und AV laufend', (s) => s.sv.counted.rvAlv - (s.sv.marchRule ? 0 : s.sv.once.rvAlv)), money(`Beitragspflichtig ${apart ? 'RV' : 'RV und AV'} einmalig`, (s) => s.sv.once.rvAlv), ...(apart ? [money('Beitragspflichtig AV einmalig', (s) => inBranch(s.sv.once, 'alv'))] : []),
    ...parts('Krankenversicherung', ['kv', 'kvZusatz']), ...parts('Rentenversicherung', ['rv']), ...parts('Arbeitslosenversicherung', ['alv']), ...parts('Pflegeversicherung', ['pv']),
    money('Netto', (s) => s.net), money('Zuschuss zur privaten Krankenversicherung', (s) => s.subsidy.kv), money('Zuschuss zur privaten Pflegeversicherung', (s) => s.subsidy.pv), money('Zuschuss zum Versorgungswerk', (s) => s.subsidy.fund), money('Auszahlung', (s) => s.payout),
  ]
  // Rows that are empty in every month say nothing.
  const said = all.filter(([, cell]) => months.some((m) => !['', euro(0)].includes(cell(m))))
  return { until: 'Zeitnah nach der Anforderung', fields: [], tables: monthTables(months, said), gaps }
}

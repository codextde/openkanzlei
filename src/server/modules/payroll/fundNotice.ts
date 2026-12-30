import { addDays, daysInMonth, endOfMonth, type IsoDate, today } from '../../../core/dates.ts'
import { type Cents, round } from '../../../core/money.ts'
import { type FundDay, fundNoticeFile, type FundPay, fundPeriods, type FundPerson, type FundSection, fundSections, leavingReason } from '../../../core/payroll/fundNotice.ts'
import { type MonthAbsence, sickEnds } from '../../../core/payroll/month.ts'
import { unpaidAbsences } from '../../../core/payroll/kinds.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { payLimit, pensionable } from '../../../core/payroll/tariffFund.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { Case, shared } from './compute.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { absences, employees } from './service.ts'
import { payrollSettings } from './settings.ts'
import { goesOn } from './sickTopUp.ts'

export interface FundNoticeSettings {
  /** From the admission of the fund. */
  admission: string
  version: string
  /** Number of the next file. */
  file: number
  /** Number of a person at the fund, by employee. */
  numbers: Record<string, string>
}
const settingsOf = (c: Client) => clientSetting<FundNoticeSettings>(c, 'payroll.fundNotice', { admission: '', version: '', file: 1, numbers: {} })
export const saveFundNotice = (db: Db, clientId: number, s: FundNoticeSettings): void => saveClientSetting(db, clientId, 'payroll.fundNotice', s)

/** Money for the pension fund, not for the Seemannskasse or a fund for sick pay. */
const toFund = (l: PayLine): boolean => Boolean(l.payee?.pooled) && !['8016', '5170', '5180'].includes(l.nr)
/** What the slip of a month brought the fund. */
function fundPay(s: Slip, month: string): FundPay {
  const lines = s.person.kind === 'official' ? [] : s.lines.filter(toFund)
  const of = (nr: RegExp, free?: boolean) => sumLines(lines, (l) => nr.test(l.nr) && (free === undefined || (l.tax === 'frei') === free))
  const pay = lines.length ? pensionable(s.lines, month) : 0
  const limit = of(/^5142$/) ? payLimit('levy', month, s.lines.some((l) => l.nr === '1450')) : null
  return {
    pay, levyFree: of(/^5140$/, true), levyTaxed: of(/^5140$/, false), levyOwn: of(/^5141$/),
    capital: of(/^5130$/, true), capitalTaxed: of(/^5130$/, false), own: of(/^510[01]$/, true), ownTaxed: of(/^510[01]$/, false), restructuring: of(/^1460$/),
    above: limit === null ? 0 : Math.max(0, pay - limit), aboveFree: of(/^5142$/, true), aboveTaxed: of(/^5142$/, false),
  }
}

/** What a day was to the fund. Days with a claim to the Krankengeldzuschuss have pay. */
function dayState(e: EmployeeRecord, list: MonthAbsence[], topped: Map<string, number>): (d: IsoDate) => FundDay {
  const ends = sickEnds(e, list)
  return (d) => {
    if (d < e.start || (e.end && d > e.end)) return 'paid'
    const hit = list.filter((a) => a.start <= d && a.end >= d)
    const a = hit.find((x) => unpaidAbsences.includes(x.kind)) ?? hit.find((x) => x.kind === 'sick')
    if (a?.kind === 'maternity' || a?.kind === 'parental') return a.kind
    if (a?.kind !== 'sick') return a ? 'none' : 'paid'
    const unpaid = ends.get(a.id)!
    if (d < unpaid) return 'paid'
    const first = `${d.slice(0, 7)}-01`
    const from = unpaid > first ? unpaid : first
    return d < addDays(from, topped.get(d.slice(0, 7)) ?? 0) ? 'paid' : 'none'
  }
}

export interface FundNoticeRow extends FundPerson {
  id: number
  number: number
  label: string
  missing: string | null
}
export function fundNotice(db: Db, c: Client, year: number): { rows: FundNoticeRow[]; settings: FundNoticeSettings } {
  const settings = settingsOf(c)
  const system = payrollSettings(c).publicPay.fund === 'own' ? 'own' : 'vbl'
  const slips = effective(db, c.id, `${year}-01`, `${year}-12`)
  const all = shared(db, c)
  const rows = employees(db, c.id, { who: 'all', date: `${year}-12-31` }).flatMap((e): FundNoticeRow[] => {
    const own = slips.get(e.id)
    if (!own || ![...own.values()].some((s) => s.person.kind !== 'official' && s.lines.some(toFund))) return []
    const months = new Map([...own].map(([m, s]) => [m, fundPay(s, m)]))
    const list = absences(db, c.id, { employeeId: e.id })
    const topped = new Map([...own].map(([m, s]) => [m, s.lines.find((l) => l.nr === '6030' && l.funded !== undefined)?.quantity ?? 0]))
    const [first, last] = [`${year}-01-01`, `${year}-12-31`]
    // Months before the first slip here belong to the program used until then.
    const begun = [...own.keys()].sort()[0]!
    const from = [e.start, first, `${begun}-01`].sort().at(-1)!
    const settled = endOfMonth(`${[...own.keys()].sort().at(-1)!}-01`)
    const to = [e.end ?? last, last, settled].sort()[0]!
    const person = new Case(all, e)
    const fictive = (a: IsoDate, b: IsoDate): Cents => {
      let sum = 0
      for (let d = a; d <= b; d = addDays(endOfMonth(d), 1)) {
        const month = d.slice(0, 7)
        const total = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))
        const until = b < endOfMonth(d) ? b : endOfMonth(d)
        const gross = sumLines(person.slip(month, 0, { full: true, agreed: true, paid: () => true, lines: goesOn }).lines, goesOn)
        sum += round((gross * (Number(until.slice(8)) - Number(d.slice(8)) + 1)) / total)
      }
      return sum
    }
    const children = (d: IsoDate) => e.children.filter((k) => k.birthDate <= d && `${Number(k.birthDate.slice(0, 4)) + 3}${k.birthDate.slice(4)}` > d).length
    const sections: FundSection[] = fundSections({ periods: fundPeriods(from, to, dayState(e, list, topped)), months, fictive, children, system })
    const insured = settings.numbers[e.id] ?? ''
    return [{ id: e.id, number: e.number, label: nameOf(e), insured, name: { firstName: e.firstName, lastName: e.lastName }, sections, left: e.end && e.end < last ? { on: e.end, reason: leavingReason(e.endReason) } : null, missing: insured ? null : 'Versicherungsnummer der Kasse' }]
  })
  return { rows, settings }
}

/** The file for the fund; every file has the next number, without a gap (section 4.1). */
export function fundNoticeText(db: Db, c: Client, year: number): string {
  const { rows, settings } = fundNotice(db, c, year)
  const { fundMember } = payrollSettings(c).publicPay
  const missing = [...(settings.admission ? [] : ['die Zulassungsnummer']), ...(settings.version ? [] : ['die Versionsnummer']), ...(fundMember ? [] : ['die Kontonummer der Kasse in den Lohn-Einstellungen']), ...rows.filter((r) => r.missing).map((r) => `die Versicherungsnummer von ${r.label}`)]
  if (!rows.length) throw new AppError(`Für ${year} ist noch nichts abgerechnet.`)
  if (missing.length) throw new AppError(`Für die Meldedatei fehlt noch: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` und ${missing.length - 5} weitere` : ''}.`)
  if (fundMember.replace(/\D/g, '').length > 7) throw new AppError('Die Kontonummer der Kasse hat höchstens 7 Ziffern. Bitte in den Lohn-Einstellungen unter Tarif berichtigen.')
  const long = rows.find((r) => r.insured.replace(/\s/g, '').length > 12)
  if (long) throw new AppError(`Die Versicherungsnummer von ${long.label} hat mehr als 12 Stellen.`)
  const p = payrollSettings(c)
  return fundNoticeFile({ name: c.name, street: c.street ?? '', city: `${c.zip ?? ''} ${c.city ?? ''}`.trim(), contact: p.contact || (c.contact ?? ''), phone: p.phone || (c.phone ?? ''), account: fundMember, admission: settings.admission, version: settings.version, file: settings.file, created: today() }, rows)
}

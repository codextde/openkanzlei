import { addDays, daysInMonth, endOfMonth, type IsoDate, today } from '../../../core/dates.ts'
import { type Cents, round } from '../../../core/money.ts'
import { type FundDay, fundNoticeFile, type FundPay, fundPeriods, type FundPerson, fundSections, leavingReason } from '../../../core/payroll/fundNotice.ts'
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
import { fundFor, fundTitle, linesTo } from './pensionFunds.ts'
import { nameOf } from './run.ts'
import { absences, type Change, changes, employees, recordAt } from './service.ts'
import { payrollSettings, type PensionFund } from './settings.ts'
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
/** By fund: each has given its own numbers. */
type Stored = Record<string, FundNoticeSettings>
const stored = (c: Client) => clientSetting<Stored>(c, 'payroll.fundNotice', {})
export const saveFundNotice = (db: Db, c: Client, fund: string, s: FundNoticeSettings): void => saveClientSetting(db, c.id, 'payroll.fundNotice', { ...stored(c), [fund]: s })

/** What the slip of a month brought the fund. */
function fundPay(s: Slip, month: string, lines: PayLine[]): FundPay {
  const of = (nr: RegExp, free?: boolean) => sumLines(lines, (l) => nr.test(l.nr) && (free === undefined || (l.tax === 'frei') === free))
  const part = lines[0]?.payee?.fund
  const pay = part ? part.pay : lines.length ? pensionable(s.lines, month) : 0
  const limit = !part && of(/^5142$/) ? payLimit('levy', month, s.lines.some((l) => l.nr === '1450')) : null
  return {
    pay, levyFree: of(/^5140$/, true), levyTaxed: of(/^5140$/, false), levyOwn: of(/^5141$/),
    capital: of(/^5130$/, true), capitalTaxed: of(/^5130$/, false), own: of(/^510[01]$/, true), ownTaxed: of(/^510[01]$/, false), restructuring: of(/^1460$/),
    above: part ? part.above : limit === null ? 0 : Math.max(0, pay - limit), aboveFree: of(/^5142$/, true), aboveTaxed: of(/^5142$/, false),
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
  key: string
  id: number
  number: number
  label: string
  missing: string | null
}
/** Why the insurance with a fund ends while the job goes on: another account, another Abrechnungsverband of the VBL, or another fund. */
const changeReason = (from: PensionFund, to: PensionFund): string => (from.kind === to.kind && fundTitle(from) === fundTitle(to) ? '20' : from.kind !== 'own' && to.kind !== 'own' ? '28' : '29')

export function requireFund(c: Client, id: string): PensionFund {
  const fund = payrollSettings(c).publicPay.funds.find((f) => f.id === id)
  if (!fund) throw new AppError('Diese Zusatzversorgungskasse gibt es bei diesem Mandanten nicht.', 'fund', 404)
  return fund
}
export function fundNotice(db: Db, c: Client, year: number, fundId: string): { fund: string; rows: FundNoticeRow[]; settings: FundNoticeSettings } {
  const fund = requireFund(c, fundId)
  const settings = { admission: '', version: '', file: 1, numbers: {}, ...stored(c)[fund.id] }
  const { publicPay } = payrollSettings(c)
  const usual = publicPay.funds[0]!.id
  const system = fund.kind === 'own' ? 'own' : 'vbl'
  const slips = effective(db, c.id, `${year}-01`, `${year}-12`)
  const all = shared(db, c)
  const rows = employees(db, c.id, { who: 'all', date: `${year}-12-31` }).flatMap((e): FundNoticeRow[] => {
    const own = slips.get(e.id)
    const months = new Map([...(own ?? [])].flatMap(([m, s]) => { const lines = linesTo(s, fund.id, usual); return lines.length ? [[m, fundPay(s, m, lines)] as const] : [] }))
    if (!own || !months.size) return []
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
    const insured = settings.numbers[e.id] ?? ''
    const over = e.end && e.end <= last ? { on: e.end, reason: leavingReason(e.endReason) } : null
    return timesWith({ list: changes(db, e.id), funds: publicPay.funds, id: fund.id, slips: own, from, to }).flatMap((time, n): FundNoticeRow[] => {
      const paid = [...months].filter(([m]) => m >= time.from.slice(0, 7) && m <= time.to.slice(0, 7))
      for (const [m] of paid) months.delete(m)
      const sections = fundSections({ periods: fundPeriods(time.from, time.to, dayState(e, list, topped)), months: new Map(paid), fictive, children, system })
      const left = time.next ? { on: time.to, reason: changeReason(fund, time.next) } : time.ended ? { on: time.to, reason: '29' } : over
      return paid.length ? [{ key: `${e.id}:${n}`, id: e.id, number: e.number, label: nameOf(e), insured, name: { firstName: e.firstName, lastName: e.lastName }, sections, left, missing: insured ? null : 'Versicherungsnummer der Kasse' }] : []
    })
  })
  return { fund: fund.id, rows, settings }
}

/** `ended`: the insurance ended while the job goes on, for no fund (Anlage 1, 29) or for the next one. */
interface FundTime {
  from: IsoDate
  to: IsoDate
  next: PensionFund | null
  ended: boolean
}
interface FundTimes {
  list: Change[]
  funds: PensionFund[]
  id: string
  slips: Map<string, Slip>
  from: IsoDate
  to: IsoDate
}
/** Runs of days with one fund, and the fund that follows. The slips say whose a month was, the master data divide one with two funds and tell of the months to come. */
function timesWith({ list, funds, id, slips, from, to }: FundTimes): FundTime[] {
  const steps = list.map((x) => ({ from: x.validFrom, key: fundFor({ funds }, recordAt(list, x.validFrom).tariff)?.id ?? null }))
  const planned = (d: IsoDate) => (steps.findLast((s) => s.from <= d) ?? steps[0])?.key ?? null
  const paid = new Map([...slips].map(([m, s]) => [m, funds.filter((f) => linesTo(s, f.id, funds[0]!.id).length).map((f) => f.id)]))
  const keyOn = (d: IsoDate): string | null => {
    const [keys, key] = [paid.get(d.slice(0, 7)) ?? [], planned(d)]
    if (keys.length !== 1) return key
    // The one fund of the month, unless the insurance began or ended inside it.
    const begun = [`${d.slice(0, 7)}-01`, ...steps.map((s) => s.from).filter((x) => x.startsWith(d.slice(0, 7)))]
    return key === null && begun.some((x) => planned(x) === keys[0]) ? null : keys[0]!
  }
  const result: FundTime[] = []
  // One day more: a change on the first of January ends the insurance on the last day of the year.
  for (let d = from; d <= addDays(to, 1); d = addDays(d, 1)) {
    const key = keyOn(d)
    const run = result.at(-1)?.to === addDays(d, -1) ? result.at(-1) : undefined
    if (key !== id) { if (run && !run.ended) Object.assign(run, { ended: true, next: funds.find((f) => f.id === key) ?? null }) }
    else if (d > to) break
    else if (run && !run.ended) run.to = d
    else result.push({ from: d, to: d, next: null, ended: false })
  }
  return result
}

/** The file for the fund; every file has the next number, without a gap (section 4.1). */
export function fundNoticeText(db: Db, c: Client, year: number, fundId: string): string {
  const { rows, settings } = fundNotice(db, c, year, fundId)
  const { member } = requireFund(c, fundId)
  const missing = [...(settings.admission ? [] : ['die Zulassungsnummer']), ...(settings.version ? [] : ['die Versionsnummer']), ...(member ? [] : ['die Kontonummer der Kasse in den Lohn-Einstellungen']), ...rows.filter((r) => r.missing).map((r) => `die Versicherungsnummer von ${r.label}`)]
  if (!rows.length) throw new AppError(`Für ${year} ist noch nichts abgerechnet.`)
  if (missing.length) throw new AppError(`Für die Meldedatei fehlt noch: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` und ${missing.length - 5} weitere` : ''}.`)
  if (member.replace(/\D/g, '').length > 7) throw new AppError('Die Kontonummer der Kasse hat höchstens 7 Ziffern. Bitte in den Lohn-Einstellungen unter Tarif berichtigen.')
  const long = rows.find((r) => r.insured.replace(/\s/g, '').length > 12)
  if (long) throw new AppError(`Die Versicherungsnummer von ${long.label} hat mehr als 12 Stellen.`)
  const p = payrollSettings(c)
  return fundNoticeFile({ name: c.name, street: c.street ?? '', city: `${c.zip ?? ''} ${c.city ?? ''}`.trim(), contact: p.contact || (c.contact ?? ''), phone: p.phone || (c.phone ?? ''), account: member, admission: settings.admission, version: settings.version, file: settings.file, created: today() }, rows)
}

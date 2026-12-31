import { splitStreet } from '../bank/sepa.ts'
import { endOfMonth, isDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import type { NoticeDraft } from './deuev.ts'
import { yearParams } from './params.ts'
import { fundOf, isMemberNumber, memberNumber, type ProfessionalFund } from './professionalFunds.ts'
import type { EmployeeRecord } from './record.ts'
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { type Slip, svParts } from './slip.ts'
import { isShortTime } from './wagetypes.ts'
import { type Firm, head, nameBlock, noticeRecord, type NoticeSource, office, sexOf, siteOf, type SvFrame } from './svBuild.ts'
import { nameLines } from './svRecords.ts'
import type { RuleCase } from './svRules.ts'

/** Files for the professional pension schemes: copies of the notices and the pay of every month (§ 28a Abs. 10 and 11 SGB IV; Gemeinsame Grundsätze § 28b SGB IV, 2.6 and Anlage 5; ABV-Rundschreiben Meldeverfahren). */

/** Reasons that do not concern a scheme (ABV-Rundschreiben, 3.7.1). */
const others = new Set(['17', '20', '37', '57', '58', '92'])
/** Registrations may go out before the scheme has given a number. */
const early = new Set(['10', '11', '12', '13', '40'])
export const schemeWants = (fund: ProfessionalFund, reason: string): boolean => !fund.off && !others.has(reason) && !fund.without?.includes(reason)

/** What a month says to the scheme: as if the pension insurance were due (ABV-Rundschreiben, 4.3.2). */
export interface SchemeMonth {
  days: number
  /** Regular and one-time pay, not cut at the ceiling. */
  regular: Cents
  once: Cents
  /** Part of the one-time pay below the ceiling. */
  counted: Cents
  /** Whole contribution, both shares. */
  due: Cents
  /** The regular pay is only assumed: short-time work without an hour of work, or Krankengeld in partial retirement. */
  assumed?: boolean
}
/** One-time pay of January to March that counts for the December before stands there (§ 23a Abs. 4 SGB IV). */
export function schemeMonth(month: string, slip: Slip | null, later: Slip[]): SchemeMonth {
  const { sv, grenzen } = yearParams(Number(month.slice(0, 4)))
  const whole = (base: Cents) => 2 * round((base * sv.rv.allgemein) / 200)
  const sum: SchemeMonth = { days: 0, regular: 0, once: 0, counted: 0, due: 0 }
  const add = (x: Partial<Omit<SchemeMonth, 'assumed'>>, base: Cents) => {
    for (const [k, n] of Object.entries(x)) sum[k as keyof typeof x] += n
    sum.due += whole(base)
  }
  const own = slip ? svParts(slip).filter((p) => p.personGroup && p.contributionGroup[1] === '0') : []
  for (const p of own) {
    if (p.scheme) {
      const { regular, once, counted, due } = p.scheme
      add({ days: p.days, regular, once, counted, due }, 0)
      continue
    }
    const alv = p.lines.filter((l) => l.branch === 'alv' && !l.credit && l.year === Number(month.slice(0, 4))).reduce((n, l) => n + l.basis, 0)
    // In the Übergangsbereich one-time pay is part of the reduced pay.
    const insured = /^[12]$/.test(p.contributionGroup[2]!)
    if (p.midijob && insured) add({ days: p.days, regular: alv }, alv)
    else {
      const once = p.marchRule ? 0 : p.once.total
      const counted = p.marchRule ? 0 : p.once.rvAlv
      // The unemployment insurance has the same ceiling and shares it among several jobs already (§ 22 Abs. 2 SGB IV); only assumed pay of earlier months uses up the one-time pay here alone.
      add({ days: p.days, regular: p.regular, once, counted }, insured ? alv - (p.marchRule ? 0 : (p.once.alv ?? counted) - counted) : Math.min(p.regular, round((grenzen.rvAlvMonat * p.days) / 30)) + counted)
    }
  }
  for (const p of later.flatMap((s) => svParts(s)).filter((x) => x.marchRule)) add({ once: p.once.total, counted: p.once.rvAlv }, p.once.rvAlv)
  return own.some((p) => p.scheme) && own.every((p) => p.scheme && p.scheme.regular === p.scheme.lost + p.scheme.extra) ? { ...sum, assumed: true } : sum
}
/** Months from before the program knew what the scheme counts, and a credit that is paid out at once (ABV-Rundschreiben, 4.3.2.7). */
export function schemeGap(s: Slip): string | null {
  if (s.partialRetirement?.paidOut) return 'Altersteilzeit, Störfall: Diesen Monat bitte dem Versorgungswerk selbst melden'
  const why = s.partialRetirement ? 'Altersteilzeit' : s.lines.some((l) => isShortTime(l.nr)) ? 'Kurzarbeit' : null
  return why && !svParts(s).some((p) => p.scheme) ? `${why}: Diesen Monat bitte neu abrechnen oder dem Versorgungswerk selbst melden` : null
}

const numberFor = (fund: ProfessionalFund, e: EmployeeRecord): string => memberNumber(e) || fund.dummy
/** What is missing for the scheme; `reason`: of a notice, none for the monthly pay. */
export function schemeGaps(e: EmployeeRecord, reason: string | null): string[] {
  const fund = fundOf(e.pensionFundOffice)
  if (!fund) return ['Versorgungswerk (Mitarbeiter, Sozialversicherung)']
  const own = memberNumber(e)
  if (own ? !isMemberNumber(fund, own) : reason !== null && !early.has(reason)) return [own ? `Mitgliedsnummer passt nicht zum Versorgungswerk: Vor der letzten Ziffer steht darin die ${fund.nr}` : 'Mitgliedsnummer beim Versorgungswerk']
  return []
}

/** Copy of a notice for the scheme. `pay`: of people without any branch, whose notice to the insurer has none. */
export function schemeNotice(x: SvFrame, n: NoticeSource, pay: number | null): DataRecord {
  const fund = fundOf(n.record.pensionFundOffice)
  const number = fund ? numberFor(fund, n.record) : ''
  // With a number that only stands for one the person has to be named in full.
  const copy = noticeRecord(x, { ...n, record: number.startsWith('?') ? { ...n.record, svNumber: null } : n.record })
  const { DBKS: _sea, DBST: _tax, ...values } = copy.values
  const [at] = (values.DBME ?? []) as FieldValues[]
  const group = String(at?.bygr ?? '')
  return {
    name: copy.name, values: {
      ...values, epnr: fund?.id, bbnrkk: fund?.id, 'az-kk': number, vsnr: n.record.svNumber,
      ...(at ? { DBME: [{ ...at, bygr: `${group[0]}0${group.slice(2)}`, egrb: 0, ...(pay !== null && at.zren ? { wg: 'E', eg: pay } : {}) }] } : {}),
    },
  }
}

export interface SchemePaySource {
  id: string
  record: EmployeeRecord
  number: number
  /** YYYY-MM the pay belongs to. */
  month: string
  pay: SchemeMonth
  firm: Firm
}
/** Pay of a month as a whole; a later one for the same month takes its place (Grundmeldung). */
export function schemePay(x: SvFrame, s: SchemePaySource): DataRecord {
  const { record: e, pay: p } = s
  const fund = fundOf(e.pensionFundOffice)
  const [na1, na2, na3] = nameLines(s.firm.name)
  const { street, number } = splitStreet(s.firm.street ?? '')
  const made = x.created.slice(0, 7)
  return {
    name: 'DSBE', values: {
      vf: 'BVBEI', ...head(x, 'DSBE', fund?.id ?? ''), 'ds-id': s.id, na1, na2, na3, str: street, hnr: number, plz: s.firm.zip, ort: s.firm.city, 'az-vu': String(s.number), bbnrvu: siteOf(x, e), bbnras: office(x), bbnrbv: fund?.id, mnrbv: fund ? numberFor(fund, e) : '',
      abmo: s.month.replace('-', ''), vemo: (s.month > made ? s.month : made).replace('-', ''), mevo: 'G', svtg: p.days, lga: p.regular, lgaf: p.assumed ? 1 : 0, ega: p.once, egab: p.counted, bz: '0', pb: p.due,
      DBMI: [{ kean: String(s.number), ...nameBlock(e), ge: sexOf(e), gbdt: e.birthDate }],
    },
  }
}
/** Pay of a notice from its months, for people without any branch (ABV-Rundschreiben, 3.9.1). */
export const schemeNoticePay = (d: NoticeDraft, slips: Map<string, Slip>): number | null => {
  if (d.contributionGroup !== '0000' || !d.end) return null
  const months = [...slips].filter(([m]) => `${m}-01` <= d.end! && endOfMonth(`${m}-01`) >= d.start)
  const sum = months.reduce((n, [m, s]) => { const p = schemeMonth(m, s, []); return n + Math.min(p.regular, yearParams(Number(m.slice(0, 4))).grenzen.rvAlvMonat) + p.counted }, 0)
  return Math.floor(sum / 100 + 0.5)
}

const digits = (v: FieldValues, name: string) => Number(v[name] || 0)
/** Rules of the DSBE no single field shows (ABV-Rundschreiben, Anlage 2). */
export function schemePayRules({ v, say }: RuleCase): void {
  const text = (name: string) => String(v[name] ?? '')
  if (text('vernr') !== '05') say('VERNRDS', 'DSBE042', 'muss „05“ sein')
  const fund = fundOf(text('bbnrbv'))
  if (text('epnr') !== text('bbnrbv')) say('BBNRBV', 'DSBE176', 'muss dem Empfänger entsprechen')
  else if (!fund || fund.off) say('BBNRBV', 'DSBE176', fund ? 'nimmt an diesem Verfahren nicht teil' : 'ist kein Versorgungswerk')
  if (fund && !isMemberNumber(fund, text('mnrbv'))) say('MNRBV', 'DSBE182', `passt nicht zum Versorgungswerk (${fund.name})`)
  const day = (name: string) => `${text(name).slice(0, 4)}-${text(name).slice(4)}-01`
  if (!isDate(day('abmo'))) say('ABMO', 'DSBE191', 'ist kein Monat')
  else if (day('abmo') > day('vemo') || Number(text('vemo').slice(0, 4)) - Number(text('abmo').slice(0, 4)) > 10) say('ABMO', 'DSBE192', 'liegt nach dem Verarbeitungsmonat oder mehr als zehn Jahre zurück')
  if (!isDate(day('vemo'))) say('VEMO', 'DSBE200', 'ist kein Monat')
  if (digits(v, 'svtg') > Number(endOfMonth(day('abmo')).slice(8)) && digits(v, 'svtg') > 30) say('SVTG', 'DSBE230', 'nennt mehr Tage, als der Monat hat')
  if (digits(v, 'egab') > digits(v, 'ega')) say('EGAB', 'DSBE274', 'ist höher als die Einmalzahlung')
  const [days, regular, counted, due] = ['svtg', 'lga', 'egab', 'pb'].map((f) => digits(v, f))
  const assumed = text('lgaf') === '1'
  if (!due && ((regular && (days || assumed)) || counted)) say('PB', 'DSBE295', 'fehlt')
  if (due && !counted && !((days || assumed) && regular)) say('PB', 'DSBE296', 'passt nicht zu Tagen und Entgelt')
  if (!/^[GK]$/.test(text('mevo'))) say('MEVO', 'DSBE210', 'muss „G“ oder „K“ sein')
  if (!/^[0-5]$/.test(text('bz'))) say('BZ', 'DSBE275', 'hat einen unzulässigen Wert')
}

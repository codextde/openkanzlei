import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import { hypoTax, keepsHypoTax } from './hypoTax.ts'
import { checkMinimumWage } from './minimumWage.ts'
import { abroadHow, allExempt, type ForeignCover, insuredPay, noExempt, splitPay, taxableRest } from './abroad.ts'
import type { AbroadMonth } from './abroadDays.ts'
import { type Claim, exemptBonus, shareClaims } from './attach.ts'
import { CAP } from './commuter.ts'
import { PAID_ABROAD } from './inbound.ts'
import { type OtherJobs, shareOnce, splitJobs } from './jobs.ts'
import type { MonthDays } from './month.ts'
import { pensionContributions, pensionDuty, pensionForTax, pensionPay, pensionSupplement } from './pension.ts'
import { type Deductions, netMonth } from './netPay.ts'
import { insurerRates, type InsurerRates, yearParams } from './params.ts'
import { type RetirementMonth, retirementMonth, retirementSecurity } from './partialRetirement.ts'
import { type ClaimKind } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { KEPT_UNTIL, seaGroup, seaPay, type SeaMonth } from './sea.ts'
import { creditOf, creditSecurity, creditWarnings, hasCredit, type CreditMonth } from './timeCredit.ts'
import { ceilingTimes, insuredIn, isConversion, inGross, type PayLine, type PensionPay, type RetirementPay, type Slip, slipTax, sumLines, type SvLineYear, wasInsured, type YearState } from './slip.ts'
import { type Branch, type ByBranch, byBranch, einmalzahlung, inBranch, pvMerkmale, svBeitraege, type SvInput, svParams, type SvYear } from './sv.ts'
import { cut, flatTax, type InsuranceForTax, wageTax, yearlyTax } from './tax.ts'
import { standardWageType } from './wagetypes.ts'

export interface Loan {
  id: number
  text: string
  /** Monthly instalment and what is still owed. */
  rate: Cents
  open: Cents
}
/** What the rules of December apply to: its contribution group and the insurer that collected then, and the figures of that year. */
export interface LastYear extends Pick<EmployeeRecord, 'personGroup' | 'contributionGroup' | 'insurer'> {
  state: YearState
  /** Months of that year are not in the program and not entered either. */
  missing: boolean
}

export interface CalcInput {
  month: string
  employee: EmployeeRecord
  days: MonthDays
  lines: PayLine[]
  /** Lost pay of short-time work, 80 percent. */
  fictive: Cents
  /** State of the workplace. */
  state: string
  insurer: InsurerRates | null
  /** Contribution rate for U1; null when the employer is too large or the job too short. */
  u1: number | null
  insolvency: boolean
  /** Insured jobs with other employers in this month. */
  jobs?: OtherJobs | null
  /** Ordinary contributions also in the Übergangsbereich, as certificates want them. */
  ordinary?: boolean
  year: YearState
  /** The previous year with this employer, for the Märzklausel; null without employment then. */
  lastYear: LastYear | null
  /** Regular taxable pay and contributable pay of a normal month, with a twelfth of the yearly one-time pay for the latter. */
  usualTaxable: Cents
  usualPay: Cents
  /** Months of the year after this one in which the job goes on. */
  monthsLeft: number
  claims: Claim[]
  loans: Loan[]
  /** Pay for an earlier year, taxed now: its contributions are in the corrected month. */
  lateTaxable: Cents
  /** December: tax kept back since January, when the employer settles the year (§ 42b EStG). */
  settle: { wage: Cents; soli: Cents; church: Cents } | null
  /** Hours the basic pay does not cover: short-time work, and leave a building fund pays. */
  offHours?: number
  /** Minimum wage of the trade, above the general one. */
  tradeMinimum?: { cents: Cents; text: string } | null
  /** Earlier months of partial retirement, for a credit that is paid out. */
  retirementBefore?: { month: string; pay: RetirementPay }[]
  /** Earlier months of a Wertguthaben. */
  creditBefore?: CreditMonth[]
  /** Earlier months at sea with the same employer. */
  seaBefore?: SeaMonth[]
  /** Work abroad: what splits the pay for the wage tax, and days insured abroad. */
  abroad?: AbroadMonth | null
  foreign?: ForeignCover | null
  /** People living or employed abroad: all pay is exempt here, or the tax stops at 4.5 percent. */
  special?: { tax: 'exempt'; reason: 'commuter' | 'inbound'; country: string } | { tax: 'cap' } | null
  /** Set by calculate() itself. */
  retirement?: RetirementMonth
  warnings: string[]
}

const flatRates: Record<string, number> = { pauschal15: 15, pauschal20: 20, pauschal25: 25, pauschal30: 30 }
const claimTypes: Record<ClaimKind, string> = { normal: '8130', insolvency: '8130', assignment: '8131', support: '8132' }

interface Statutory {
  gross: Cents
  taxable: Slip['taxable']
  tax: Slip['tax']
  sv: Slip['sv']
  subsidy: Slip['subsidy']
  net: Cents
  how: Slip['how']
  sea: ReturnType<typeof seaPay>
  /** Partial retirement: room below the ceilings. */
  room?: RetirementPay['room'] | undefined
  /** One-time pay by the end of March beyond the ceiling of this year. */
  march?: Cents | undefined
  split?: ReturnType<typeof splitPay> | null
}

function insuranceForTax(i: CalcInput, childless: boolean, children: number, subsidy: Cents): InsuranceForTax {
  const e = i.employee
  const [, rv, alv] = e.contributionGroup
  const cover = e.kind === 'companyPension' ? (e.pension?.cover ?? 'compulsory') : null
  // BMF 14.08.2025: no part for pension and unemployment insurance (Rn. 11, 22), a typical one for voluntary members (Rn. 14), otherwise the premiums (Rn. 20).
  const official = e.kind === 'official' ? (e.official?.health === 'voluntary' ? 'statutory' : e.privateHealth + e.privateCare > 0 ? 'private' : 'none') : null
  if (i.foreign && !i.foreign.insured) return { pension: i.foreign.pension, unemployment: false, health: 'none', supplement: 0, childless, discounts: 0, premium: 0, subsidy: 0 }
  return {
    // Employees after the Regelaltersgrenze pay no pension and unemployment contributions of their own (groups 3 and 2).
    pension: rv === '1' || e.pensionFund > 0,
    unemployment: alv === '1',
    health: official ?? (e.privateHealth > 0 || cover === 'private' ? 'private' : e.personGroup === '109' || e.personGroup === '110' ? 'none' : 'statutory'),
    supplement: cover === 'compulsory' ? pensionSupplement(e.insurer, i.month) : i.insurer?.supplement ?? yearParams(Number(i.month.slice(0, 4))).sv.kv.zusatzbeitragDurchschnitt,
    childless, discounts: Math.max(0, Math.min(4, children - 1)) as 0 | 1 | 2 | 3 | 4,
    premium: e.privateHealth + e.privateCare, subsidy,
  }
}

const noSv = (insurer: string | null): Slip['sv'] => ({ insurer, regular: 0, once: { kv: 0, pv: 0, rvAlv: 0, total: 0 }, counted: { kv: 0, pv: 0, rvAlv: 0 }, midijob: false, lowPay: false, marchRule: false, childless: false, children: 0, lines: [], employee: 0, employer: 0, levies: 0, flatTax: 0 })
const branchNames = { kv: 'Krankenversicherung', kvZusatz: 'Zusatzbeitrag', pv: 'Pflegeversicherung', rv: 'Rentenversicherung', alv: 'Arbeitslosenversicherung', u1: 'Umlage U1', u2: 'Umlage U2', insolvenzgeld: 'Insolvenzgeldumlage', pauschsteuer: 'Pauschsteuer' } as const
export { branchNames }

/** Known from the list of jobs, or only ticked. */
const hasOtherJobs = (i: CalcInput) => i.employee.otherJobs || Boolean(i.jobs?.list.length)

function socialSecurity(i: CalcInput, regular: Cents, once: Cents): Pick<Statutory, 'sv' | 'subsidy' | 'how' | 'room' | 'march'> {
  const e = i.employee
  const year = Number(i.month.slice(0, 4)) as SvYear
  const none = { kv: 0, pv: 0, fund: 0 }
  if (e.kind === 'official') {
    const { kinderlos, kinder } = pvMerkmale(i.month, e.birthDate ?? '1980-01-01', e.parent, e.children.map((c) => c.birthDate))
    return { sv: { ...noSv(null), childless: kinderlos, children: kinder }, subsidy: { ...none, kv: i.lines.length ? (e.official?.aid ?? 0) : 0 }, how: { sv: ['Beamte sind versicherungsfrei: keine Beiträge (§ 5 Abs. 1 Nr. 1 SGB VI, § 6 Abs. 1 Nr. 2 SGB V, § 27 Abs. 1 Nr. 1 SGB III)'] } }
  }
  if (e.personGroup === '') return { sv: noSv(null), subsidy: none, how: { sv: [i.foreign ? 'Im Ausland versichert: keine Beiträge zur deutschen Sozialversicherung' : 'Nicht sozialversicherungspflichtig'] } }
  const params = svParams(year)
  const features = pvMerkmale(i.month, e.birthDate ?? '1980-01-01', e.parent, e.children.map((c) => c.birthDate))
  const mini = e.personGroup === '109'
  const [kv] = e.contributionGroup
  const split = i.jobs && !mini && e.contributionGroup !== '0000' ? splitJobs(i.jobs, regular + i.fictive, i.days.svDays, params) : null
  const limits = split?.params ?? params
  const counted = { kv: Math.min(regular, round((limits.bbgKvJahr * i.days.svDays) / 360)), pv: Math.min(regular, round((limits.bbgPvJahr * i.days.svDays) / 360)), rvAlv: Math.min(regular, round((limits.bbgRvAlvJahr * i.days.svDays) / 360)) }
  const elsewhere = split ? { kv: split.kv.elsewhere, pv: split.pv.elsewhere, rvAlv: split.rvAlv.elsewhere } : null
  const how: Slip['how'] = split ? { ...(split.how.kv.length ? { kv: [...split.how.kv], pv: [...split.how.kv] } : {}), ...(split.how.rv.length ? { rv: [...split.how.rv], alv: [...split.how.rv] } : {}) } : {}

  let oncePart = byBranch(() => once)
  let marchRule = false
  let march = 0
  const last = year > 2025 ? i.lastYear : null
  if (once > 0 && !mini) {
    const stand = (y: YearState, group: string, here?: { days: number; pay: ByBranch }) => {
      const { days, pay } = ceilingTimes(y, group)
      const more = (x: ByBranch | null | undefined, k: Branch) => (x ? inBranch(x, k) : 0)
      return { svTage: byBranch((k) => inBranch(days, k) + (here?.days ?? 0)), entgelt: byBranch((k) => inBranch(pay, k) + more(y.elsewhere, k) + (here ? inBranch(here.pay, k) + more(elsewhere, k) : 0)) }
    }
    const own = stand(i.year, e.contributionGroup, { days: i.days.svDays, pay: counted })
    const before = own.entgelt
    const result = einmalzahlung({
      betrag: once, monat: Number(i.month.slice(5)), kvPflichtig: kv === '1' || kv === '3', rvPflichtig: insuredIn(e.contributionGroup).rvAlv || !insuredIn(e.contributionGroup).alv,
      jahr: { params, ...own },
      ...(last && wasInsured(last.state) ? { vorjahr: { params: svParams((year - 1) as SvYear), ...stand(last.state, last.contributionGroup) } } : {}),
    })
    if (last && result.exceeds) march = once
    oncePart = result.beitragspflichtig
    const answer = i.jobs?.answer
    if (answer && !result.maerzklausel && elsewhere) {
      const shares = (k: 'kv' | 'pv' | 'rvAlv', reported: Cents | null) => {
        const room = Math.max(0, result.bbg[k] - before[k])
        const own = reported ?? shareOnce(once, answer.otherOnce, room)
        elsewhere[k] += Math.min(answer.otherOnce, Math.max(0, room - own))
        return own
      }
      const unemployment = answer.onceRv ?? shareOnce(once, answer.otherOnce, Math.max(0, inBranch(result.bbg, 'alv') - inBranch(before, 'alv')))
      const parts = { kv: shares('kv', answer.onceKv), pv: shares('pv', answer.onceKv), rvAlv: shares('rvAlv', answer.onceRv), alv: unemployment }
      oncePart = byBranch((k) => parts[k])
    }
    marchRule = result.maerzklausel
    how.once = marchRule
      ? [`Märzklausel (§ 23a Abs. 4 SGB IV): ${formatEuro(once)} passen nicht mehr unter die anteilige Grenze und zählen zum Dezember des Vorjahres`, `Beitragsgruppe im Dezember ${year - 1}: ${last!.contributionGroup}. Beitragspflichtig KV/PV ${formatEuro(oncePart.kv)}, ${pensionText(oncePart)}`]
      : [`Einmalzahlung ${formatEuro(once)}: anteilige Grenzen bis ${i.month.slice(5)}/${year} KV ${formatEuro(result.bbg.kv)}, RV ${formatEuro(result.bbg.rvAlv)}`, `Beitragspflichtig KV/PV ${formatEuro(oncePart.kv)}, ${pensionText(oncePart)}`]
  }

  const levied = e.kind !== 'intern'
  const allJobs = i.usualPay + (split?.regular ?? 0)
  const zone = !i.ordinary && e.personGroup !== '103' && allJobs > params.geringfuegigkeitsgrenze && allJobs <= params.midijobObergrenze
  // With several jobs the formulas take the pay of all, and each job its proportion.
  const month = split?.regular && i.days.svDays ? round((regular * 30) / i.days.svDays) + split.regular : 0
  const premium = split ? split.kv.base / Math.max(1, split.kv.base + split.kv.elsewhere) : 1
  const group = e.personGroup === '102' && regular <= params.geringverdiener && regular > 0 ? '121' : e.personGroup
  const common = {
    personengruppe: group, beitragsgruppe: e.contributionGroup, kinderlos: features.kinderlos, kinder: features.kinder, sachsen: i.state === 'SN',
    ...(levied && i.u1 !== null ? { u1: i.u1 } : {}), ...(levied && i.insurer ? { u2: i.insurer.u2 } : {}), insolvenzgeldumlage: levied && i.insolvency,
  } satisfies Partial<SvInput>
  const current = svBeitraege({
    ...common, params: limits, svTage: i.days.svDays, laufend: regular, einmal: marchRule ? 0 : oncePart, uebergangsbereich: zone,
    ...(month ? { teilmonat: { monatsentgelt: month, zaehler: regular + (marchRule ? 0 : oncePart.rvAlv), nenner: month + (marchRule ? 0 : oncePart.rvAlv) } } : {}),
    zusatzbeitrag: i.insurer?.supplement ?? params.kvZusatzDurchschnitt,
    pauschsteuer: mini && e.taxMode === 'flat2', mindestbeitragRv: !hasOtherJobs(i),
    ...(e.privateHealth > 0 ? { pkv: { kv: round(e.privateHealth * premium), pv: round(e.privateCare * premium), krankengeld: e.privateSickPay } } : {}),
    ...(e.pensionFund > 0 ? { versorgungswerk: e.pensionFund } : {}),
  })
  let lines: SvLineYear[] = current.zeilen.map((z) => ({ ...z, year }))
  if (marchRule && last) {
    const moved = last.insurer && last.insurer !== i.insurer?.id ? insurerRates(last.insurer, `${year - 1}-12-31`) : null
    if (moved) how.once!.push(`Die Beiträge stehen im Beitragsnachweis für ${moved.name}, die Krankenkasse im Dezember (§ 28i SGB IV)`)
    const old = svParams((year - 1) as SvYear)
    const insurer = last.insurer ?? i.insurer?.id
    const supplement = insurer ? insurerRates(insurer, `${year - 1}-12-31`)?.supplement : undefined
    const then = pvMerkmale(`${year - 1}-12`, e.birthDate ?? '1980-01-01', e.parent, e.children.map((c) => c.birthDate))
    const before = svBeitraege({ ...common, personengruppe: last.personGroup, beitragsgruppe: last.contributionGroup, kinderlos: then.kinderlos, kinder: then.kinder, params: old, svTage: 0, laufend: 0, einmal: oncePart, zusatzbeitrag: supplement ?? old.kvZusatzDurchschnitt })
    lines.push(...before.zeilen.map((z) => ({ ...z, year: year - 1, ...(moved ? { insurer: moved.id } : {}) })))
  }
  if (i.fictive > 0) lines.push(...fictiveLines(i, limits, counted, year))
  const secure = i.retirement ? retirementSecurity : hasCredit(i) ? creditSecurity : null
  const retirement = secure?.(i, lines, { params, common: { ...common, zusatzbeitrag: i.insurer?.supplement ?? params.kvZusatzDurchschnitt }, regular, once: marchRule ? 0 : once, counted: { kv: counted.kv + (marchRule ? 0 : oncePart.kv), pv: counted.pv, rvAlv: counted.rvAlv + (marchRule ? 0 : oncePart.rvAlv) } })
  if (retirement) lines = retirement.lines

  for (const z of lines) {
    if (z.arbeitnehmer === 0 && z.arbeitgeber === 0) continue
    const base = z.basis === z.basisArbeitnehmer ? formatEuro(z.basis) : `${formatEuro(z.basis)} (Mitarbeiter ${formatEuro(z.basisArbeitnehmer)})`
    ;(how[z.branch] ??= []).push(`Beitragspflichtig ${base}${z.year === year ? '' : ` im Vorjahr ${z.year}`}: Mitarbeiter ${formatEuro(z.arbeitnehmer)}, Arbeitgeber ${formatEuro(z.arbeitgeber)}`)
  }
  if (how.kvZusatz && i.insurer) how.kvZusatz.push(`Satz ${year}, ${i.insurer.name}: ${String(i.insurer.supplement).replace('.', ',')} %, je zur Hälfte`)
  if (how.pv) how.pv.push(features.kinderlos ? 'Mit Zuschlag für Kinderlose' : features.kinder > 1 ? `Mit Abschlag für ${features.kinder} Kinder unter 25` : 'Ohne Zuschlag: Elterneigenschaft oder unter 23 Jahre')
  for (const [key, text] of Object.entries(retirement?.how ?? {})) (how[key] ??= []).push(...text)
  if (how.rv && current.uebergangsbereich) how.rv.push(`Übergangsbereich bis ${formatEuro(params.midijobObergrenze)}: verminderte Beiträge des Mitarbeiters (§ 20 Abs. 2a SGB IV)`)

  const total = (pick: (z: SvLineYear) => Cents, test: (z: SvLineYear) => boolean) => lines.reduce((n, z) => (test(z) ? n + pick(z) : n), 0)
  const levy = (z: SvLineYear) => z.branch === 'u1' || z.branch === 'u2' || z.branch === 'insolvenzgeld'
  return {
    sv: {
      insurer: i.insurer?.id ?? e.insurer, regular, once: { ...oncePart, total: once },
      counted: marchRule ? counted : byBranch((k) => inBranch(counted, k) + inBranch(oncePart, k)),
      ...(elsewhere ? { elsewhere } : {}),
      midijob: current.uebergangsbereich, lowPay: current.geringverdiener, marchRule, childless: features.kinderlos, children: features.kinder, lines,
      employee: total((z) => z.arbeitnehmer, () => true),
      employer: total((z) => z.arbeitgeber, (z) => !levy(z) && z.branch !== 'pauschsteuer'),
      levies: total((z) => z.gesamt, levy),
      flatTax: total((z) => z.gesamt, (z) => z.branch === 'pauschsteuer'),
    },
    subsidy: { kv: current.zuschuss.kv, pv: current.zuschuss.pv, fund: current.zuschuss.versorgungswerk },
    how, room: retirement?.room, march,
  }
}

const pensionText = (x: ByBranch) => (x.alv === undefined ? `RV/ALV ${formatEuro(x.rvAlv)}` : `RV ${formatEuro(x.rvAlv)}, ALV ${formatEuro(x.alv)}`)
/** What has to be known or checked before a one-time payment goes to the year before. */
function marchHints(last: LastYear, charged: boolean, once: Cents, year: number): string[] {
  if (last.missing) return [`Die Einmalzahlung von ${formatEuro(once)} übersteigt die anteilige Beitragsbemessungsgrenze ${year} und zählt damit zum Dezember ${year - 1} (§ 23a Abs. 4 SGB IV). Die Werte von ${year - 1} fehlen, die Beiträge stimmen noch nicht. Bitte beim Mitarbeiter unter „Mehr“, „Vortrag aus anderem Lohnprogramm“ für ${year - 1} eintragen.`]
  return charged && last.personGroup === '109' ? [`Die Einmalzahlung zählt zum Dezember ${year - 1}. Damals war es ein Minijob: Bitte die Beiträge prüfen.`] : []
}

/** Contributions the payer of a company pension keeps back for the insurer. */
function pensionSecurity(i: CalcInput, parts: PensionPay[]): ReturnType<typeof socialSecurity> {
  const e = i.employee
  const cover = e.pension?.cover ?? 'compulsory'
  const features = pvMerkmale(i.month, e.birthDate ?? '1950-01-01', e.parent, e.children.map((c) => c.birthDate))
  const paid = parts.map((p) => ({ ref: p.ref, amount: p.amount + p.once, answer: e.pension?.list.find((x) => x.ref === p.ref)?.answer ?? null }))
  const r = pensionContributions({ month: i.month, parts: paid, cover, insurer: e.insurer, childless: features.kinderlos, children: features.kinder, days: i.days.svDays })
  const employee = r.lines.reduce((n, l) => n + l.arbeitnehmer, 0)
  const own = cover === 'private' ? 'Privat versichert: keine Beiträge auf die Betriebsrente' : paid.every((p) => pensionDuty(cover, p.answer) === 'none') ? 'Die Krankenkasse holt die Beiträge selbst: Es wird nichts einbehalten (§ 256 Abs. 1 SGB V)' : null
  return {
    sv: { ...noSv(e.insurer), regular: paid.reduce((n, p) => n + p.amount, 0), counted: { ...r.counted, rvAlv: 0 }, childless: features.kinderlos, children: features.kinder, lines: r.lines, employee },
    subsidy: { kv: 0, pv: 0, fund: 0 }, how: own ? { sv: [own] } : r.how,
  }
}

/** Short-time work: the employer alone bears health, care and pension contributions from 80 percent of the lost pay. */
function fictiveLines(i: CalcInput, params: ReturnType<typeof svParams>, counted: Slip['sv']['counted'], year: number): SvLineYear[] {
  const [kv, rv, , pv] = i.employee.contributionGroup as unknown as string[]
  const room = (yearly: Cents, used: Cents) => Math.max(0, Math.min(i.fictive, round((yearly * i.days.svDays) / 360) - used))
  const own = (branch: SvLineYear['branch'], gruppe: string, basis: Cents, rate: number): SvLineYear[] => {
    const amount = 2 * percentOf(basis, rate / 2)
    return amount ? [{ year, branch, gruppe, basis, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount }] : []
  }
  return [
    ...(kv === '1' || kv === '9' ? [...own('kv', `${kv}000`, room(params.bbgKvJahr, counted.kv), params.kvAllgemein), ...own('kvZusatz', kv === '9' ? 'ZBF' : 'ZBP', room(params.bbgKvJahr, counted.kv), i.insurer?.supplement ?? params.kvZusatzDurchschnitt)] : []),
    ...(pv === '1' ? own('pv', '0001', room(params.bbgPvJahr, counted.pv), params.pv) : []),
    ...(rv === '1' ? own('rv', '0100', room(params.bbgRvAlvJahr, counted.rvAlv), params.rv) : []),
  ]
}

/** Commuters from Switzerland: at most 4.5 percent of the taxable pay, and the relief goes to the solidarity surcharge first (§ 5 SolzG). */
function limited(cap: boolean, base: Cents, t: ReturnType<typeof wageTax>): ReturnType<typeof wageTax> {
  const most = cut(base, CAP)
  const full = [t.regular, t.once].reduce((n, x) => n + x.wage + x.soli + x.church, 0)
  if (!cap || full <= most) return t
  let left = most
  const take = (n: Cents) => {
    const part = Math.min(n, left)
    left -= part
    return part
  }
  const wages = [take(t.regular.wage), take(t.once.wage)]
  const solis = [take(t.regular.soli), take(t.once.soli)]
  return {
    ...t, regular: { wage: wages[0]!, soli: solis[0]!, church: 0 }, once: { wage: wages[1]!, soli: solis[1]!, church: 0 }, churches: [], howChurch: [],
    how: [...t.how, `Grenzgänger aus der Schweiz: höchstens ${String(CAP).replace('.', ',')} % von ${formatEuro(base)} = ${formatEuro(most)} statt ${formatEuro(full)} (Art. 15a DBA Schweiz)`],
  }
}

/** From the pay lines to the net pay. */
function statutory(i: CalcInput, lines: PayLine[]): Statutory {
  const e = i.employee
  const year = Number(i.month.slice(0, 4))
  const counts = (l: PayLine) => l.kind === 'earning' || l.kind === 'benefit'
  const gross = sumLines(lines, inGross)
  const converted = (test: (l: PayLine) => boolean) => sumLines(lines, (l) => isConversion(l) && test(l))
  const employerPart = (test: (l: PayLine) => boolean) => sumLines(lines, (l) => l.kind === 'employer' && ['5130', '5140', '5142'].includes(l.nr) && test(l))

  let regular = sumLines(lines, (l) => counts(l) && l.tax === 'laufend') - converted((l) => l.tax !== 'laufend') + employerPart((l) => l.tax === 'laufend')
  let once = sumLines(lines, (l) => counts(l) && l.tax === 'sonstig') + Math.max(0, i.lateTaxable)
  regular += Math.min(0, i.lateTaxable)
  if (regular < 0) [regular, once] = [0, Math.max(0, once + regular)]
  let svRegular = sumLines(lines, (l) => counts(l) && (l.sv === 'laufend' || l.sv === 'pauschal')) - converted((l) => l.sv === 'frei') + employerPart((l) => l.sv === 'laufend')
  let svOnce = sumLines(lines, (l) => counts(l) && l.sv === 'einmal')
  if (svRegular < 0) [svRegular, svOnce] = [0, Math.max(0, svOnce + svRegular)]
  if (i.foreign) svRegular = insuredPay(i.foreign, lines, svRegular)
  const sea = seaPay(e, { month: i.month, days: i.days, lines, before: i.seaBefore ?? [] })
  if (sea) [svRegular, svOnce] = [sea.sea.base, 0]

  const pensions = e.kind === 'companyPension' ? pensionPay(e, i.month, lines) : null
  const { sv, subsidy, how, room, march }: Pick<Statutory, 'sv' | 'subsidy' | 'how' | 'room' | 'march'> = pensions ? pensionSecurity(i, pensions) : socialSecurity(sea ? { ...i, usualPay: sea.sea.average } : i, svRegular, svOnce)
  if (sea) how.sv = [...sea.how, ...(how.sv ?? [])]
  const flat: Slip['tax']['flat'] = []
  const addFlat = (nr: string, rate: number, base: Cents) => {
    if (base > 0) flat.push({ nr, rate, base, ...flatTax(base, rate, i.state), passedOn: false })
  }
  const exempt = i.special?.tax === 'exempt' ? i.special : null
  const cap = i.special?.tax === 'cap'
  for (const l of lines) if (flatRates[l.tax] && !exempt) addFlat(l.nr, flatRates[l.tax]!, l.amount)

  let free = 0
  const flatMode = e.taxMode !== 'elstam' && !exempt
  const split = exempt ? { regular: 0, once: 0, days: 0, pay: allExempt(exempt.reason, exempt.country, { regular, once }) } : i.abroad && !flatMode ? splitPay(i.abroad, lines, { regular, once, late: i.lateTaxable, calendar: i.days.taxDays ?? 30 }) : null
  if (split) ({ regular, once } = split)
  if (flatMode) {
    if (e.taxMode !== 'flat2') addFlat(e.taxMode === 'flat20' ? '1052' : '1060', e.taxMode === 'flat20' ? 20 : 25, regular + once)
    how.wage = [e.taxMode === 'flat2' ? 'Einheitliche Pauschsteuer von 2 % an die Minijob-Zentrale (§ 40a Abs. 2 EStG)' : `Pauschal mit ${e.taxMode === 'flat20' ? 20 : 25} % versteuert (§ 40a EStG), der Arbeitgeber trägt die Steuer`]
    regular = once = 0
  } else if (e.activePension) {
    const limit = (yearParams(year).aktivrente as { steuerfreiMonat?: number }).steuerfreiMonat ?? 0
    free = Math.min(limit, regular + once)
    const fromRegular = Math.min(free, regular)
    regular -= fromRegular
    once -= free - fromRegular
    if (free) how.free = [`Aktivrente (§ 3 Nr. 21 EStG): ${formatEuro(free)} im Monat steuerfrei, höchstens ${formatEuro(limit)}`]
  }
  const zero = () => ({ wage: 0, soli: 0, church: 0 })
  const pension = pensions ? pensionForTax(pensions, { regular, once, before: i.year.pension ?? { amount: 0, months: 0 }, monthsLeft: i.monthsLeft, usual: i.usualTaxable }) : undefined
  const insurance = insuranceForTax(i, sv.childless, sv.children, subsidy.kv + subsidy.pv)
  const asked = { year, days: split?.days ?? i.days.taxDays, regular, once, employee: e, state: i.state, yearly: i.year.taxRegular + i.year.taxOnce + regular + taxableRest(i.abroad, i.usualTaxable * i.monthsLeft), insurance, pension }
  const tax = flatMode
    ? { regular: zero(), once: zero(), churches: [], how: how.wage!, howChurch: [] }
    : split?.days === 0
      ? { regular: zero(), once: zero(), churches: [], how: ['Kein steuerpflichtiger Lohn in diesem Monat'], howChurch: [] }
      : limited(cap, regular + once, wageTax(asked))
  if (cap) flat.splice(0, flat.length, ...flat.map((f) => (f.rate > CAP ? { ...f, rate: CAP, wage: cut(f.base, CAP), soli: 0, church: 0 } : f)))
  const settled = zero()
  if (i.settle && !flatMode) {
    const wages = i.year.taxRegular + i.year.taxOnce + regular + once
    const due = yearlyTax({ year, employee: e, state: i.state, insurance, yearlyWage: wages, pension: pension && { ...pension, yearly: pension.yearly + pension.once } })
    for (const k of ['wage', 'soli', 'church'] as const) settled[k] = Math.max(0, i.settle[k] + tax.regular[k] + tax.once[k] - due[k])
    how.settled = [`Jahresarbeitslohn ${formatEuro(wages)}: Jahreslohnsteuer ${formatEuro(due.wage)}`, `Einbehalten ${formatEuro(i.settle.wage + tax.regular.wage + tax.once.wage)}, zurück gehen ${formatEuro(settled.wage)} Lohnsteuer, ${formatEuro(settled.soli)} Solidaritätszuschlag und ${formatEuro(settled.church)} Kirchensteuer (§ 42b EStG)`]
  }
  if (sea && e.sea?.taxKept && !flatMode) {
    if (i.month > KEPT_UNTIL) sea.warnings.push('Den Einbehalt der Lohnsteuer durch den Reeder regelt das Gesetz nur für Löhne bis Mai 2027 (§ 52 Abs. 40a EStG). Das Programm führt die Lohnsteuer seitdem ganz ab.')
    else {
      // Classes V and VI count as class I (§ 41a Abs. 4 Satz 6 EStG).
      const base = (e.taxClass ?? 6) < 5 || split?.days === 0 ? tax : wageTax({ ...asked, employee: { ...e, taxClass: 1, factor: null } })
      sea.sea.taxKept = base.regular.wage + base.once.wage - settled.wage
    }
  }
  how.wage = split?.pay ? [...abroadHow(split.pay), ...tax.how] : tax.how
  if (sea?.sea.taxKept) how.wage = [...how.wage, `Davon behält der Reeder ${formatEuro(sea.sea.taxKept)} ein (§ 41a Abs. 4 EStG)`]
  if (tax.howChurch.length) how.church = tax.howChurch
  if (i.lateTaxable) how.wage.push(`Darin ${formatEuro(i.lateTaxable)} Nachzahlung für das Vorjahr, versteuert im Monat der Zahlung (R 39b.2 LStR)`)
  const taxes = { regular: tax.regular, once: tax.once, churches: tax.churches, flat, settled }
  return { sea, gross, taxable: { regular, once, free }, tax: taxes, sv, subsidy, how, room, march, split, net: gross - slipTax({ tax: taxes }) - ownContributions(sv) }
}

/** Contributions of voluntary members are paid for them after the net pay (§ 1 Abs. 2 Nr. 5 EBV). */
const voluntary = (z: SvLineYear) => z.gruppe === '9000' || z.gruppe === 'ZBF'
const ownContributions = (sv: Slip['sv']) => (sv.lines.some(voluntary) ? sv.lines.filter((z) => !voluntary(z) && z.branch !== 'pv').reduce((n, z) => n + z.arbeitnehmer, 0) : sv.employee)

const deductions = (s: Statutory): Deductions => ({ tax: slipTax(s), social: ownContributions(s.sv) })

/** Net pay for the insurers (§ 23c Abs. 1 SGB IV): less taxes, contributions and what the employee bears of a private, voluntary or professional scheme. */
export function certifiedNet(e: EmployeeRecord, s: Slip): Cents {
  const own = (e.privateHealth ? e.privateHealth + e.privateCare - s.subsidy.kv - s.subsidy.pv : 0) + (e.pensionFund ? e.pensionFund - s.subsidy.fund : 0)
  return s.net - (s.sv.employee - ownContributions(s.sv)) - sumLines(s.lines, isConversion) - own
}

const calc = (nr: string, amount: Cents, how: string[], extra: Partial<PayLine> = {}): PayLine => {
  const w = standardWageType(nr)
  return { nr, name: w.name, kind: w.kind, tax: 'frei', sv: 'frei', unit: 'amount', quantity: null, rate: null, percent: 100, amount, attach: w.pfaendbar, minWage: false, lstb: w.lstb, accounts: w.accounts, cost: null, text: null, how, ...extra }
}

/** Pay that counts for a garnishment, by the net method of the BAG (17.04.2013, 10 AZR 59/12). */
function attachableNet(i: CalcInput): Cents {
  let bonus = exemptBonus(i.month)
  const rest = i.lines.flatMap((l) => {
    if (l.kind !== 'earning' && l.kind !== 'benefit') return [l]
    if (l.nr === '2000') {
      const exempt = Math.min(bonus, l.amount)
      bonus -= exempt
      return [{ ...l, amount: l.amount - exempt }]
    }
    return l.attach === 'nein' ? [] : l.attach === 'halb' ? [{ ...l, amount: l.amount - Math.floor(l.amount / 2) }] : [l]
  })
  const s = statutory(i, rest)
  const e = i.employee
  const privateNet = s.subsidy.kv + s.subsidy.pv - (e.privateHealth + e.privateCare)
  const unpaidShare = s.sv.employee - ownContributions(s.sv)
  return Math.max(0, s.net - unpaidShare - sumLines(rest, isConversion) - sumLines(rest, (l) => l.nr === '5141') + sumLines(rest, (l) => l.kind === 'net' && !inGross(l) && l.attach === 'voll') + (e.privateHealth ? privateNet : 0))
}

/** One employee, one month: from the pay lines to the payout, with everything the employer owes. */
export function calculate(input: CalcInput): Slip {
  const retirement = retirementMonth(input, (x) => statutory(x, x.lines).net)
  const saves = !retirement && hasCredit(input)
  const i = retirement?.input ?? (saves && input.lines.some((l) => l.nr === '6062') ? { ...input, u1: null } : null) ?? netMonth(input, (x) => deductions(statutory(x, x.lines))) ?? input
  const e = i.employee
  const s = statutory(i, i.lines)
  const warnings = [...i.warnings, ...(saves ? creditWarnings(i) : [])]
  if (s.march && i.lastYear) warnings.push(...marchHints(i.lastYear, s.sv.marchRule, s.march, Number(i.month.slice(0, 4))))
  const extra: PayLine[] = []
  if (s.split?.pay && keepsHypoTax(e, i.month)) {
    const hypo = hypoTax(statutory({ ...i, abroad: null }, i.lines).tax, s.tax, s.split.pay)
    s.split.pay = hypo.exempt
    if (hypo.amount) extra.push(calc('8017', hypo.amount, ['Steuer auf den ganzen Lohn wie in Deutschland, weniger die hier einbehaltene Steuer', 'Kein Arbeitslohn: mindert den steuerfreien Teil (BMF 12.12.2023, Rn. 321)']))
  }
  if (s.sea) {
    warnings.push(...s.sea.warnings)
    const { fund, own, firm } = s.sea.sea
    const payee = { name: 'Seemannskasse, Knappschaft-Bahn-See', iban: null, bic: null, reference: null, pooled: true as const }
    for (const [nr, amount] of [['8016', own], ['5170', firm]] as const) if (amount) extra.push(calc(nr, amount, [`Aus ${formatEuro(fund)} (§ 137b SGB VI)`], { payee }))
  }
  if (s.sv.lines.some(voluntary)) {
    const part = (pick: (z: SvLineYear) => Cents) => s.sv.lines.filter((z) => voluntary(z) || z.branch === 'pv').reduce((n, z) => n + pick(z), 0)
    extra.push(calc('9020', part((z) => z.arbeitgeber), ['Hälfte des Beitrags, steuerfrei (§ 257 Abs. 1 SGB V)']), calc('8020', part((z) => z.gesamt), ['Ganzer Beitrag, der Arbeitgeber zahlt ihn an die Krankenkasse']))
  }
  if (e.kind === 'official' && s.subsidy.kv) extra.push(calc('9035', s.subsidy.kv, ['Zuschuss des Dienstherrn statt der individuellen Beihilfe, steuerfrei (§ 3 Nr. 62 EStG)'], { lstb: e.official?.health === 'voluntary' ? '24a' : '24b' }))
  else if (s.subsidy.kv) extra.push(calc('9010', s.subsidy.kv, ['Hälfte der Prämie, höchstens der halbe Höchstbeitrag der gesetzlichen Kassen (§ 257 Abs. 2a SGB V)']))
  if (s.subsidy.pv) extra.push(calc('9011', s.subsidy.pv, ['Hälfte der Prämie, höchstens der halbe Beitrag zur sozialen Pflegeversicherung (§ 61 Abs. 2 SGB XI)']))
  if (s.subsidy.fund) extra.push(calc('9030', s.subsidy.fund, ['Hälfte des Beitrags zum Versorgungswerk, höchstens wie in der Rentenversicherung (§ 172a SGB VI)']))
  if (i.lines.some((l) => l.nr === '6001') && e.construction?.staff === 'worker') {
    const lost = s.sv.lines.filter((z) => /^(kv|kvZusatz|pv|rv)$/.test(z.branch) && z.basisArbeitnehmer === 0 && z.arbeitnehmer === 0).reduce((n, z) => n + z.arbeitgeber, 0)
    if (lost) extra.push(calc('5230', -lost, ['Beiträge auf 80 % des ausgefallenen Lohns, die Agentur für Arbeit erstattet sie (§ 102 Abs. 4 SGB III)']))
  }
  const benefits = sumLines(i.lines, (l) => l.kind === 'benefit')
  if (benefits) extra.push(calc('8140', benefits, [i.lines.some((l) => PAID_ABROAD.includes(l.nr)) ? 'Vom Arbeitgeber im Ausland gezahlt oder als Sachbezug gewährt: im Brutto enthalten, aber hier nicht ausgezahlt' : 'Sachbezüge sind im Brutto enthalten, werden aber nicht ausgezahlt']))
  const lines = [...i.lines, ...extra]
  const parts = e.kind === 'companyPension' ? pensionPay(e, i.month, i.lines) : null
  const cover = e.pension?.cover ?? 'compulsory'
  const fixed = s.net + sumLines(lines, (l) => l.kind === 'net' && !inGross(l)) - sumLines(lines, (l) => l.kind === 'deduction')
  let payout = fixed

  let attach: Cents | null = null
  if (i.claims.length) {
    attach = attachableNet(i)
    for (const { claim, amount, how } of shareClaims(attach, Math.max(0, payout), i.claims, i.month, formatEuro)) {
      lines.push(calc(claimTypes[claim.kind], amount, how, { claimId: claim.id, text: claim.creditor, payee: { name: claim.creditor, iban: claim.iban, bic: claim.bic, reference: claim.reference } }))
      payout -= amount
    }
  }
  for (const loan of i.loans) {
    const amount = Math.min(loan.rate, loan.open, Math.max(0, payout))
    if (amount <= 0) continue
    lines.push(calc('8121', amount, [`Rate für „${loan.text}“, danach offen ${formatEuro(loan.open - amount)}`], { loanId: loan.id, text: loan.text }))
    payout -= amount
  }

  const flatTotal = s.tax.flat.reduce((n, f) => n + f.wage + f.soli + f.church, 0)
  const cash = sumLines(lines, (l) => l.kind === 'earning' || (l.kind === 'net' && !/^(153[01]|600[012]|81\d\d|90[123]\d)$/.test(l.nr)) || l.kind === 'employer')
  const cost = cash + s.subsidy.kv + s.subsidy.pv + s.subsidy.fund + s.sv.employer + s.sv.levies + s.sv.flatTax + flatTotal - sumLines(lines, (l) => l.nr === '8017')
  if (payout < 0) warnings.push(`Der Auszahlungsbetrag ist negativ (${formatEuro(payout)}). Der Rest bleibt als Forderung an den Mitarbeiter stehen.`)
  checkMinimumWage(i, warnings)

  const { firstName, lastName, title, street, zip, city, country, birthDate, start, end, kind, svNumber, taxIdNumber, taxMode, taxClass, factor, childAllowance, church, spouseChurch, allowance, addition, insurer, contributionGroup, parent, otherJobs, iban, bic, accountHolder, payBy, costs, mainJob } = e
  const d = i.days
  return {
    month: i.month,
    person: { firstName, lastName, title, street, zip, city, country, birthDate, start, end, kind, svNumber, taxIdNumber, taxMode, taxClass, factor, childAllowance, church, spouseChurch, allowance, addition, insurer, personGroup: seaGroup(e), contributionGroup, parent, otherJobs, iban, bic, accountHolder, payBy, costs, mainJob },
    days: { from: d.from, to: d.to, tax: s.split?.days ?? d.taxDays ?? 30, sv: d.svDays, workdays: d.workdays, paidWorkdays: d.paidWorkdays, hours: d.hours, paidHours: d.paidHours, vacation: d.vacation, sick: d.sick.workdays, sickCalendar: d.sick.calendar, gapU: d.gapU, notes: d.notes },
    lines: lines.sort((a, b) => a.nr.localeCompare(b.nr)), gross: s.gross, taxable: s.taxable, tax: s.tax, sv: s.sv, net: s.net, subsidy: s.subsidy, payout, cost, attachable: attach, warnings, how: s.how,
    ...(s.split?.pay || i.foreign ? { abroad: { ...(s.split?.pay ?? noExempt), ...(e.inbound && i.foreign ? { reason: 'inbound' as const, countries: [e.inbound.country] } : {}), foreign: i.foreign ? 1 - i.foreign.insured / Math.max(1, i.foreign.total) : 0 } } : {}),
    ...(retirement && s.room ? { partialRetirement: { ...retirement.pay, room: s.room } } : {}),
    ...(s.sea ? { sea: s.sea.sea } : {}),
    ...(saves && s.room ? { timeCredit: { ...creditOf(i, s.room, svParams(Number(i.month.slice(0, 4)) as SvYear)), pay: s.sv.regular + s.sv.once.total } } : {}),
    ...(parts ? { pension: { parts, reported: Boolean(e.insurer) && parts.some((p) => pensionDuty(cover, e.pension?.list.find((x) => x.ref === p.ref)?.answer ?? null) !== 'none') } } : {}),
  }
}

import { endOfMonth } from '../dates.ts'
import type { Cents } from '../money.ts'
import { type AccidentAccount, accidentPay, accountOn, countsForAccident, inAccidentInsurance } from './accident.ts'
import { roleOf } from './construction.ts'
import { type ConstructionSettings, fundData } from './constructionRates.ts'
import type { EubpValues } from './eubpFormat.ts'
import { type AbsenceKind, absenceKinds, type EmploymentKind } from './kinds.ts'
import type { MonthAbsence } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import { inGross, isConversion, type PayLine, type Slip, type SvLineYear, type SvPart, svParts, taxedByFeatures, taxOf } from './slip.ts'
import { nationality } from './survey.ts'
import { countryMark, statusMark } from './svBuild.ts'
import { isCredit } from './timeCredit.ts'
import { inBranch, type SvBranch } from './sv.ts'
import { isShortTime, standardWageType } from './wagetypes.ts'

/** Payslips and master data as the records DSLA and DSAN of the euBP want them (Anlage 1, 3.5.0). Amounts in cents. */

/** Zero means: nothing to report. */
const some = (n: Cents): Cents | null => n || null
const yes = (on: boolean): 'J' | 'N' => (on ? 'J' : 'N')
const sum = <T>(list: T[], pick: (x: T) => number): number => list.reduce((n, x) => n + pick(x), 0)
const branches = { kv: ['kv'], extra: ['kvZusatz'], pv: ['pv'], rv: ['rv'], av: ['alv'], u1: ['u1'], u2: ['u2'], inso: ['insolvenzgeld'], all: ['kv', 'kvZusatz', 'pv', 'rv', 'alv', 'u1', 'u2', 'insolvenzgeld'] } satisfies Record<string, SvBranch[]>

/** Contributions on pay that was not earned: short-time work, and the extra pension base of partial retirement. */
const fictive = (l: SvLineYear) => Boolean(l.alone) && ['kv', 'kvZusatz', 'pv', 'rv'].includes(l.branch)

/** Contributions are worked out on regular and one-time pay together; the record wants them apart. One-time pay takes the rest, so the sum stays. */
function apart(s: Slip, p: SvPart & { lines: SvLineYear[] }) {
  const lines = p.lines.filter((l) => !fictive(l))
  const shareOfOnce = (l: SvLineYear): number => {
    if (l.credit || l.year < Number(s.month.slice(0, 4))) return 1
    if (l.branch === 'u1' || l.branch === 'u2' || l.branch === 'pauschsteuer' || p.marchRule) return 0
    const { once } = p
    if (p.midijob) return once.total ? once.total / (p.regular + once.total) : 0
    const part = l.branch === 'kv' || l.branch === 'kvZusatz' ? once.kv : l.branch === 'pv' ? once.pv : inBranch(once, l.branch === 'alv' ? 'alv' : 'rvAlv')
    return l.basis ? Math.min(1, part / l.basis) : 0
  }
  return (names: SvBranch[], pick: (l: SvLineYear) => Cents): { regular: Cents; once: Cents } => {
    const found = lines.filter((l) => names.includes(l.branch))
    const once = sum(found, (l) => Math.round(pick(l) * shareOfOnce(l)))
    return { regular: sum(found, pick) - once, once }
  }
}

const flatTax = (l: PayLine): string =>
  l.tax === 'pauschal30' ? '1' : /^10[56]/.test(l.nr) ? '4' : l.tax === 'pauschal20' ? '5' : l.tax === 'pauschal2' ? '4' : l.tax === 'pauschal15' || l.tax === 'pauschal25' ? '3' : ''

/** One pay line. Employer costs outside the gross pay are Infolohnarten, everything behind the gross pay an addition or a deduction. */
function lineValues(line: PayLine, insured: boolean, elstam: boolean): EubpValues {
  const l: PayLine = insured ? line : { ...line, sv: 'frei' }
  const gross = inGross(l)
  const info = l.kind === 'employer'
  const amount = l.kind === 'deduction' ? -l.amount : l.amount
  const free = isConversion(l) ? { tax: l.tax !== 'laufend' ? amount : 0, sv: l.sv === 'frei' ? amount : 0 } : null
  const added = info && ['5130', '5140', '5142'].includes(l.nr) ? { tax: l.tax === 'laufend' ? amount : 0, sv: l.sv === 'laufend' ? amount : 0 } : null
  const counts = gross && l.kind !== 'net'
  // Only what was taxed by the person's own features (Anlage 5, 4.8.4.51.14).
  const own = elstam && (l.tax === 'laufend' || l.tax === 'sonstig')
  return {
    la: l.nr, name: l.text && !l.claimId && !l.loanId ? `${l.name}, ${l.text}` : l.name, kennzherkunft: standardWageType(l.nr) ? '1' : '2', kennzverw: info ? '3' : '1', kennzbruttonetto: gross || info ? '0' : '1',
    ...(gross ? {
      kennzsv: { laufend: '1', pauschal: '1', einmal: '2', frei: '0' }[l.sv], kennzuv: insured && countsForAccident(l) && !isCredit(l.nr) ? '1' : '0', kennzsteuer: l.tax === 'frei' ? '0' : l.tax === 'sonstig' ? '2' : '1',
      kennzstpfl: l.tax === 'frei' ? '' : elstam && (l.tax === 'laufend' || l.tax === 'sonstig') ? '1' : '2', kennzpauschsteuer: flatTax(l) || (!elstam && l.tax !== 'frei' ? '4' : ''),
    } : {}),
    bezmenge: l.quantity ? Math.round(l.quantity * 100) : null, faktor: l.rate ? l.rate * 100 : null, zuschlag: l.percent !== 100 && l.percent > 0 ? Math.round(l.percent * 100) : null,
    labtrgges: amount, labtrgst: free?.tax ?? added?.tax ?? (counts && own ? amount : 0), labtrgsv: free?.sv ?? added?.sv ?? (counts && l.sv !== 'frei' ? amount : 0),
  }
}

/** Pay of a Minijob or a short-term job with a flat tax, beside other pay when the job changed inside the month. */
const flatJob = /^10(50|52|60)$/
/** All pay lines. What is free of tax or contributions for the person and not for the kind of pay stands in lines of its own, so the lines add up to the gross amounts. */
function payLines(s: Slip): EubpValues[] {
  const elstam = taxedByFeatures(s)
  const lines = s.lines.map((l) => lineValues(l, s.person.personGroup !== '', elstam && !flatJob.test(l.nr)))
  const over = (field: string, target: Cents) => sum(lines, (l) => l[field] as number) - target
  const free = (la: string, name: string, labtrgst: Cents, labtrgsv: Cents): EubpValues[] => (labtrgst || labtrgsv ? [{ la, name, kennzherkunft: '1', kennzverw: '1', kennzbruttonetto: '1', labtrgges: 0, labtrgst: -labtrgst, labtrgsv: -labtrgsv }] : [])
  const untaxed = elstam ? over('labtrgst', s.taxable.regular + s.taxable.once) : 0
  return [
    ...lines,
    ...free('STEUER', s.abroad ? 'Steuerfrei nach DBA oder Auslandstätigkeitserlass' : s.taxable.free ? 'Steuerfrei als Aktivrente (§ 3 Nr. 21 EStG)' : 'Unterschied zum Steuerbrutto, z. B. Nachzahlung für das Vorjahr', untaxed, 0),
    ...free('SV', 'Ohne deutsche Sozialversicherung', 0, s.person.personGroup === '' || !s.abroad?.foreign ? 0 : over('labtrgsv', s.sv.regular + s.sv.once.total)),
  ]
}

/** Room for contributions and a credit that began before the first month of the files. */
export interface Carried {
  credit: Cents
  health: Cents
  unemployment: Cents
  pension: Cents
}
export interface SlipContext {
  /** Month it was paid with. */
  payMonth: string
  correction: boolean
  calculatedAt: string
  /** Who collects, and the rates in percent, for each period of the month. */
  rates: (p: SvPart) => { insurer: string | null; extra: number | null; u1: number | null }
  saxony: boolean
  absences: MonthAbsence[]
  unpaidDays: number
  /** Paid hours of sickness and leave. */
  away: { sick: number; leave: number }
  /** Days of leave in the year up to the month before, and what was left of this and of earlier years; null: not kept here. */
  leave: { taken: number; unpaid: number | null; rest: number | null; last: number | null }
  /** Freibetrag of the whole year, as the ELStAM name it. */
  allowance: Cents
  /** Credit of partial retirement after this month. */
  credit: Cents
  /** The same for a Wertguthaben, with the room and the employer's share so far. */
  saved?: (Carried & { employer: Cents }) | null
  /** Only with the first month of the files. */
  carried?: { retirement: Carried | null; timeCredit: Carried | null }
}

const hundred = (n: number | null): number | null => (n ? Math.round(n * 100) : null)
/** Hours that fit together: paid hours are time worked with holidays and leave, sickness and overtime (Anlage 5, 4.8.4.47). */
function hoursOf(s: Slip, away: SlipContext['away']): EubpValues {
  const of = (nr: RegExp) => sum(s.lines.filter((l) => nr.test(l.nr) && l.unit === 'hour'), (l) => l.quantity ?? 0)
  const lost = sum(s.lines.filter((l) => isShortTime(l.nr)), (l) => l.quantity ?? 0)
  const entered = of(/^(1010|105\d|106\d)$/)
  // The holiday pay of the building fund stands beside the hours, other leave is in them.
  const total = entered ? entered + of(/^108[0-4]$/) + (s.lines.some((l) => l.nr === '1500') ? away.leave : 0) : Math.max(0, s.days.paidHours - lost)
  const sick = Math.min(total, of(/^1080$/) || away.sick)
  const overtime = of(/^11/)
  return { bezstd: hundred(total + overtime), zeitlohnstd: hundred(total - sick), austd: hundred(sick), uestd: hundred(overtime) }
}

/** One entry for a month, or one for each of its periods; what belongs to the whole month stands in the last (Anlage 5, 4.8.4.9). */
export function slipValues(s: Slip, x: SlipContext): EubpValues[] {
  const parts = svParts(s)
  const [yearOf, monthOf] = s.month.split('-').map(Number) as [number, number]
  const elstam = taxedByFeatures(s)
  return parts.map((p, i) => {
    const part = apart(s, p)
    const own = (l: SvLineYear) => l.arbeitnehmer
    const firm = (l: SvLineYear) => l.arbeitgeber
    const base = (l: SvLineYear) => l.basis
    const [kv, extra, pv, rv, av, inso] = (['kv', 'extra', 'pv', 'rv', 'av', 'inso'] as const).map((k) => ({ base: part(branches[k], base), firm: part(branches[k], firm), own: part(branches[k], own) })) as Array<Record<'base' | 'firm' | 'own', { regular: Cents; once: Cents }>> as [Share, Share, Share, Share, Share, Share]
    const u1 = part(branches.u1, base).regular
    const levy = u1 || part(branches.u2, base).regular
    const group = [...p.contributionGroup].map(Number)
    const rates = x.rates(p)
    const children = Math.min(5, s.sv.children)
    const midi = p.midijob ? p.lines.find((l) => l.branch === 'rv' && l.year === yearOf) : undefined
    return {
      kj: yearOf, km: monthOf, tagvon: Number(p.from.slice(8)), tagbis: Number(p.to.slice(8)), kjin: Number(x.payMonth.slice(0, 4)), kmin: Number(x.payMonth.slice(5)), kennzart: x.correction ? 'K' : 'E', abrechdat: x.calculatedAt, abrnr: parts.length > 1 ? i + 1 : 0,
      kennzmk: yes(p.marchRule), svtg: p.days,
      kennzpvz: yes(s.sv.childless), 'kinder-unter-25': !s.sv.childless && children > 1 && s.month >= '2023-07' ? children : 0, kennzpvs: yes(x.saxony),
      persgr: p.personGroup, bygrkv: group[0], bygrrv: group[1], bygrav: group[2], bygrpv: group[3], zbpsatz: group[0]! >= 1 && group[0]! <= 5 && rates.extra !== null ? Math.round(rates.extra * 100) : null, bbnrezu: rates.insurer,
      bbnrkkum: levy ? rates.insurer : null, umlsatz: u1 && rates.u1 ? Math.round(rates.u1 * 100) : null, wg: 'EUR',
      stkl: elstam ? s.person.taxClass : null, kistpf: yes(s.person.church !== null), kifrbtrg: elstam && s.person.childAllowance ? Math.round(s.person.childAllowance * 10) : null, egstfrbtrg: some(x.allowance), stfrbtrgmtl: some(s.person.allowance), hinzubtrg: some(s.person.addition),
      svbrutto: some(p.regular), kvbrutto: some(kv.base.regular), rvbrutto: some(rv.base.regular), avbrutto: some(av.base.regular), pvbrutto: some(pv.base.regular), umbrutto: some(levy), insobrutto: some(inso.base.regular),
      kvbyag: some(kv.firm.regular), kvbyagzusatz: some(extra.firm.regular), kvbyan: some(kv.own.regular), kvbyanzusatz: some(extra.own.regular), rvbyag: some(rv.firm.regular), rvbyan: some(rv.own.regular), avbyag: some(av.firm.regular), avbyan: some(av.own.regular), pvbyag: some(pv.firm.regular), pvbyan: some(pv.own.regular),
      u1byag: some(part(branches.u1, firm).regular), u2byag: some(part(branches.u2, firm).regular), insobyag: some(inso.firm.regular),
      svbruttoega: some(p.once.total), kvbruttoega: some(kv.base.once), rvbruttoega: some(rv.base.once), avbruttoega: some(av.base.once), pvbruttoega: some(pv.base.once), insobruttoega: some(inso.base.once),
      kvbyagega: some(kv.firm.once), kvbyagegazusatz: some(extra.firm.once), kvbyanega: some(kv.own.once), kvbyanegazusatz: some(extra.own.once), rvbyagega: some(rv.firm.once), rvbyanega: some(rv.own.once), avbyagega: some(av.firm.once), avbyanega: some(av.own.once), pvbyagega: some(pv.firm.once), pvbyanega: some(pv.own.once), insobyagega: some(inso.firm.once),
      bbgruanbueb: midi ? midi.basisArbeitnehmer : null,
      ...(i === parts.length - 1 ? monthValues(s, x) : { uvbrutto: 0, gesbrutto: 0, netto: 0, zahlbtrg: 0 }),
    }
  })
}
/** Tax, pay and time of the whole month. */
function monthValues(s: Slip, x: SlipContext): EubpValues {
  const tax = taxOf(s)
  return {
    sttg: s.days.tax, pauschsteuergb: some(s.sv.flatTax), gesbrutto: s.gross, steuerbrutto: some(s.taxable.regular), stbruttoega: some(s.taxable.once), uvbrutto: accidentPay(s),
    lohnsteuer: some(tax.wage - s.tax.once.wage), soli: some(tax.soli - s.tax.once.soli), kirchenst: some(tax.church - s.tax.once.church), lohnsteuerega: some(s.tax.once.wage), soliega: some(s.tax.once.soli), kirchenstega: some(s.tax.once.church),
    urlgenom: hundred(x.leave.taken), urlunbez: hundred(x.leave.unpaid), urlrest: x.leave.rest === null ? null : Math.round(x.leave.rest * 100), urlrestvj: x.leave.last === null ? null : Math.round(x.leave.last * 100),
    netto: s.net, zahlbtrg: s.payout, fehl: some(x.unpaidDays), au: some(s.days.sickCalendar), ...hoursOf(s, x.away),
    anla: payLines(s), dbfz: absenceBlock(s, x.absences), dbkg: shortTimeBlock(s), dbat: retirementBlock(s, x.credit), dbwg: creditBlock(s, x.saved), dbs4: seaBlock(s), dbvz: carriedBlock(x.carried?.retirement), dbvw: carriedBlock(x.carried?.timeCredit),
  }
}
/** What was saved up to the month before the files begin (Anlage 5, 4.8.4.54 and 4.8.4.56). */
function carriedBlock(c: Carried | null | undefined): EubpValues[] {
  if (!c) return []
  const [kv, rv, av] = [c.health, c.pension, c.unemployment].map((room) => Math.max(0, room)) as [Cents, Cents, Cents]
  const due = (room: Cents) => Math.min(c.credit, room)
  return [{ kvsvluft: kv, rvsvluft: rv, avsvluft: av, pvsvluft: kv, kvabgegrsvluftsum: due(kv), rvabgegrsvluftsum: due(rv), avabgegrsvluftsum: due(av), pvabgegrsvluftsum: due(kv) }]
}
type Share = Record<'base' | 'firm' | 'own', { regular: Cents; once: Cents }>

function absenceBlock(s: Slip, absences: MonthAbsence[]): EubpValues[] {
  const [first, last] = [`${s.month}-01`, endOfMonth(`${s.month}-01`)]
  const here = absences.filter((a) => a.start <= last && a.end >= first)
  return here.length ? [{ anfz: here.map((a) => ({ fzkennz: a.kind, fzname: absenceKinds[a.kind as AbsenceKind], tagvon: a.start > first ? Number(a.start.slice(8)) : 1, tagbis: Number((a.end < last ? a.end : last).slice(8)) })) }] : []
}

function shortTimeBlock(s: Slip): EubpValues[] {
  const lines = s.lines.filter((l) => isShortTime(l.nr))
  if (!lines.length) return []
  const of = (branch: SvBranch, pick: (l: SvLineYear) => Cents) => sum(svParts(s).flatMap((p) => p.lines).filter((l) => l.branch === branch && fictive(l)), pick)
  const total = (l: SvLineYear) => l.gesamt
  return [{
    kennzkug: lines.some((l) => l.nr === '6001') ? '1' : '0', sollstd: Math.round(s.days.hours * 100), ausfstd: Math.round(sum(lines, (l) => l.quantity ?? 0) * 100),
    fiktivaegkv: some(of('kv', (l) => l.basis)), fiktivaegrv: some(of('rv', (l) => l.basis)), fiktivaegpv: some(of('pv', (l) => l.basis)), fiktivkvby: of('kv', total), fiktivrvby: of('rv', total), fiktivpvby: of('pv', total), fiktivkvbyzusatz: some(of('kvZusatz', total)),
  }]
}

function retirementBlock(s: Slip, credit: Cents): EubpValues[] {
  const r = s.partialRetirement
  if (!r) return []
  return [{
    atzmodell: '0', asbtrg: r.topUp + r.taxed, bypfleinrv: r.extraBase, bypfleinrvbyag: r.extraBase ? sum(svParts(s).flatMap((p) => p.lines).filter((l) => l.branch === 'rv' && fictive(l)), (l) => l.arbeitgeber) : 0, eg: r.paidOut, sum: some(credit),
    regelaeg: r.regular, kvsvluft: r.room.health, rvsvluft: r.room.pension, avsvluft: r.room.unemployment, pvsvluft: r.room.health,
  }]
}

/** Summenfelder-Modell: each month its room, and what of the credit would be contributable. */
function creditBlock(s: Slip, saved: SlipContext['saved']): EubpValues[] {
  const t = s.timeCredit
  if (!t || !saved) return []
  const due = (room: Cents) => some(Math.min(saved.credit, room))
  return [{
    wgmodell: '0', sumges: saved.credit, kvpflaegsum: due(saved.health), rvpflaegsum: due(saved.pension), avpflaegsum: due(saved.unemployment), pvpflaegsum: due(saved.health),
    kvsvluft: t.room.health, rvsvluft: t.room.pension, avsvluft: t.room.unemployment, pvsvluft: t.room.health, gsvagsum: saved.employer, gsvagsumo: 0, gsvagsumw: 0,
  }]
}

/** Seemannskasse; one-time pay is part of the average pay. */
function seaBlock(s: Slip): EubpValues[] {
  const x = s.sea
  if (!x) return []
  return [{ waehrg: '0', smkheuermtl: x.pay, smkagbruttomtl: x.firm ? x.fund : 0, smkanbruttomtl: x.own ? x.fund : 0, smkbyagmtl: x.firm, smkbyanmtl: x.own, egasmkagbrutto: 0, egasmkanbrutto: 0, egasmkbyag: 0, egasmkbyan: 0 }]
}

const pensioners: EmploymentKind[] = ['pensioner', 'earlyPensioner']
export interface PersonContext {
  from: string
  changedAt: string
  state: string
  /** Regular pay in the Übergangsbereich, and the trainee's pay below the Geringverdienergrenze. */
  midijob: boolean
  lowPay: boolean
  fund: string | null
  building: ConstructionSettings['fund']
  accident: { accounts: AccidentAccount[]; member: string }
  /** Average pay at sea. */
  average?: Cents | null
}
/** Building work in the main trade (§ 1 Abs. 2 BaubetrV): hours and leave are named with the pay. */
export const isBuildingWorker = (e: EmployeeRecord, fund: ConstructionSettings['fund']): boolean => fund === 'bau' && roleOf(e) === 'worker'
const eastern = ['BB', 'BE', 'MV', 'SN', 'ST', 'TH']

/** Gefahrtarifstellen with the carrier; from 2009 on there is at least one (Anlage 5, 4.7.4.28). */
function hazards(e: EmployeeRecord, x: PersonContext): EubpValues[] {
  const { accounts, member } = x.accident
  const account = accounts[accountOn(accounts, e, x.from)]
  if (!inAccidentInsurance(e) || !(account?.office || account?.firm || member || e.hazardClass)) return []
  // Records of earlier versions do not have the list.
  const more = e.hazardShares ?? []
  return [{ nr: e.hazardClass, percent: 100 - sum(more, (h) => h.percent) }, ...more].filter((h) => h.percent > 0).map((h) => ({ bbnruv: account?.office || null, unrs: account?.firm || member, gtst: h.nr, gtstsatz: h.percent }))
}
const buildingFund = (e: EmployeeRecord, fund: ConstructionSettings['fund']) => {
  const role = roleOf(e)
  if (fund === 'none' || !role || role === 'open') return { mark: '0', name: null }
  if (fund === 'bau') return { mark: '2', name: fundData(fund).name }
  const pays = Object.values(fundData(fund).saetze).flat().some((r) => r && ('5202' in r.arbeiter || '5202' in r.angestellte))
  return pays ? { mark: '3', name: fundData(fund).name } : { mark: '0', name: null }
}

/** Master data from one day on. */
export function personValues(e: EmployeeRecord, x: PersonContext): EubpValues {
  const retired = e.partialRetirement
  const pension = e.tariff && x.fund ? { mark: '1', name: x.fund } : buildingFund(e, x.building)
  return {
    gltab: x.from, aenddat: x.changedAt, eintr: e.start, austr: e.end, name: e.lastName, gbname: e.birthName, voname: e.firstName, ge: { m: 'M', w: 'W', d: 'D', x: 'X' }[e.sex], ldkz: countryMark(e.country), plz: e.zip, ort: e.city, str: e.street,
    gbdt: e.birthDate, gbort: e.birthPlace, sasc: nationality(e.nationality), kennzrk: x.from >= '2025-01-01' ? '' : eastern.includes(e.workState ?? x.state) ? 'O' : 'W', iban: e.iban, bic: e.bic, tt: e.jobTitle, ttsc: e.activityKey,
    kennzgv: yes(x.lowPay), kennzmf: yes(e.otherJobs), kennzmfb: 'N', kennzsta: statusMark(e), bbnrkk: e.privateHealth ? null : e.insurer, gesbyprivkv: some(e.privateHealth), gesbyprivpv: some(e.privateCare),
    kennzzva: pension.mark, zva: pension.name, kennzbau: yes(isBuildingWorker(e, x.building)), azwoech: Math.round(sum(e.week, (h) => h) * 100), kennzgle: yes(x.midijob),
    kennzverzrvpgb: e.personGroup === '109' ? yes(e.contributionGroup[1] === '5') : '', kennzwg: yes(e.timeCredit !== null), kennzelt: yes(e.parent || e.children.length > 0), kennzkg: 'N', kennzvbe: 'N', kennzrbz: yes(pensioners.includes(e.kind)),
    kennzatz: retired ? (retired.model === 'block' ? 1 : 2) : 0, kennzatzalt: 'N', atzbg: retired?.start, atzen: retired?.end, fpbeg: retired?.leave,
    wgsbg: e.timeCredit?.start, wgsen: e.timeCredit?.end, wgsfpbeg: e.timeCredit?.leave, toddat: e.endReason === 'death' ? e.end : null,
    dbs3: e.sea ? [{ berufsgr: e.sea.job, versart: e.sea.insurance, fzgr: e.sea.ship, pat: e.sea.licence, kennzsmk: { none: '0', both: '1', employer: '2' }[e.sea.fund], dheuerkennz: e.sea.key, dheuer: x.average ?? 0 }] : [],
    angtst: hazards(e, x),
  }
}

import { endOfMonth } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { EubpValues } from './eubpFormat.ts'
import { type AbsenceKind, absenceKinds, type EmploymentKind } from './kinds.ts'
import type { MonthAbsence } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import { accidentPay, inGross, isConversion, type PayLine, type Slip, type SvLineYear, taxOf } from './slip.ts'
import { nationality } from './survey.ts'
import { countryMark } from './svBuild.ts'
import { isCredit } from './timeCredit.ts'
import { inBranch, type SvBranch } from './sv.ts'
import { standardWageType } from './wagetypes.ts'

/** Payslips and master data as the records DSLA and DSAN of the euBP want them (Anlage 1, 3.5.0). Amounts in cents. */

/** Zero means: nothing to report. */
const some = (n: Cents): Cents | null => n || null
const yes = (on: boolean): 'J' | 'N' => (on ? 'J' : 'N')
const sum = <T>(list: T[], pick: (x: T) => number): number => list.reduce((n, x) => n + pick(x), 0)
const branches = { kv: ['kv'], extra: ['kvZusatz'], pv: ['pv'], rv: ['rv'], av: ['alv'], u1: ['u1'], u2: ['u2'], inso: ['insolvenzgeld'], all: ['kv', 'kvZusatz', 'pv', 'rv', 'alv', 'u1', 'u2', 'insolvenzgeld'] } satisfies Record<string, SvBranch[]>

/** Contributions on pay that was not earned: short-time work, and the extra pension base of partial retirement. */
const fictive = (l: SvLineYear) => l.basisArbeitnehmer === 0 && l.arbeitnehmer === 0 && l.basis > 0 && ['kv', 'kvZusatz', 'pv', 'rv'].includes(l.branch)

/** Contributions are worked out on regular and one-time pay together; the record wants them apart. One-time pay takes the rest, so the sum stays. */
function apart(s: Slip) {
  const lines = s.sv.lines.filter((l) => !fictive(l))
  const shareOfOnce = (l: SvLineYear): number => {
    if (l.credit || l.year < Number(s.month.slice(0, 4))) return 1
    if (l.branch === 'u1' || l.branch === 'u2' || l.branch === 'pauschsteuer' || s.sv.marchRule) return 0
    const { once } = s.sv
    if (s.sv.midijob) return once.total ? once.total / (s.sv.regular + once.total) : 0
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
  return {
    la: l.nr, name: l.text && !l.claimId && !l.loanId ? `${l.name}, ${l.text}` : l.name, kennzherkunft: standardWageType(l.nr) ? '1' : '2', kennzverw: info ? '3' : '1', kennzbruttonetto: gross || info ? '0' : '1',
    ...(gross ? {
      kennzsv: { laufend: '1', pauschal: '1', einmal: '2', frei: '0' }[l.sv], kennzuv: l.sv === 'frei' || isCredit(l.nr) ? '0' : '1', kennzsteuer: l.tax === 'frei' ? '0' : l.tax === 'sonstig' ? '2' : '1',
      kennzstpfl: l.tax === 'frei' ? '' : elstam && (l.tax === 'laufend' || l.tax === 'sonstig') ? '1' : '2', kennzpauschsteuer: flatTax(l) || (!elstam && l.tax !== 'frei' ? '4' : ''),
    } : {}),
    bezmenge: l.quantity ? Math.round(l.quantity * 100) : null, faktor: l.rate ? l.rate * 100 : null, zuschlag: l.percent !== 100 && l.percent > 0 ? Math.round(l.percent * 100) : null,
    labtrgges: amount, labtrgst: free?.tax ?? added?.tax ?? (counts && l.tax !== 'frei' ? amount : 0), labtrgsv: free?.sv ?? added?.sv ?? (counts && l.sv !== 'frei' ? amount : 0),
  }
}

/** All pay lines. What is free of tax or contributions for the person and not for the kind of pay stands in lines of its own, so the lines add up to the gross amounts. */
function payLines(s: Slip): EubpValues[] {
  const elstam = s.person.taxMode === 'elstam'
  const lines = s.lines.map((l) => lineValues(l, s.person.personGroup !== '', elstam))
  const over = (field: string, target: Cents, test: (l: EubpValues) => boolean = () => true) => sum(lines.filter(test), (l) => l[field] as number) - target
  const free = (la: string, name: string, labtrgst: Cents, labtrgsv: Cents): EubpValues[] => (labtrgst || labtrgsv ? [{ la, name, kennzherkunft: '1', kennzverw: '1', kennzbruttonetto: '1', labtrgges: 0, labtrgst: -labtrgst, labtrgsv: -labtrgsv }] : [])
  const untaxed = elstam ? over('labtrgst', s.taxable.regular + s.taxable.once, (l) => l.kennzstpfl !== '2') : 0
  return [
    ...lines,
    ...free('STEUER', s.abroad ? 'Steuerfrei nach DBA oder Auslandstätigkeitserlass' : s.taxable.free ? 'Steuerfrei als Aktivrente (§ 3 Nr. 21 EStG)' : 'Unterschied zum Steuerbrutto, z. B. Nachzahlung für das Vorjahr', untaxed, 0),
    ...free('SV', 'Ohne deutsche Sozialversicherung', 0, s.person.personGroup === '' || !s.abroad?.foreign ? 0 : over('labtrgsv', s.sv.regular + s.sv.once.total)),
  ]
}

export interface SlipContext {
  /** Month it was paid with. */
  payMonth: string
  correction: boolean
  calculatedAt: string
  /** Rates of the insurer in percent. */
  extraRate: number | null
  u1Rate: number | null
  saxony: boolean
  hourly: boolean
  absences: MonthAbsence[]
  unpaidDays: number
  /** Leave taken in the year up to and with this month. */
  leaveTaken: number
  /** Credit of partial retirement after this month. */
  credit: Cents
  /** The same for a Wertguthaben, with the room and the employer's share so far. */
  saved?: { credit: Cents; health: Cents; unemployment: Cents; pension: Cents; employer: Cents } | null
  insurer: string | null
}

export function slipValues(s: Slip, x: SlipContext): EubpValues {
  const part = apart(s)
  const own = (l: SvLineYear) => l.arbeitnehmer
  const firm = (l: SvLineYear) => l.arbeitgeber
  const base = (l: SvLineYear) => l.basis
  const [kv, extra, pv, rv, av, inso] = (['kv', 'extra', 'pv', 'rv', 'av', 'inso'] as const).map((k) => ({ base: part(branches[k], base), firm: part(branches[k], firm), own: part(branches[k], own) })) as Array<Record<'base' | 'firm' | 'own', { regular: Cents; once: Cents }>> as [Share, Share, Share, Share, Share, Share]
  const u1 = part(branches.u1, base).regular
  const levy = u1 || part(branches.u2, base).regular
  const [yearOf, monthOf] = s.month.split('-').map(Number) as [number, number]
  const group = [...s.person.contributionGroup].map(Number)
  const tax = taxOf(s)
  const elstam = s.person.taxMode === 'elstam'
  const has = (prefix: RegExp) => s.lines.filter((l) => prefix.test(l.nr))
  const overtime = sum(has(/^11/).filter((l) => l.unit === 'hour'), (l) => l.quantity ?? 0)
  const children = Math.min(5, s.sv.children)
  const midi = s.sv.midijob ? s.sv.lines.find((l) => l.branch === 'rv' && l.year === yearOf) : undefined
  return {
    kj: yearOf, km: monthOf, tagvon: Number(s.days.from.slice(8)), tagbis: Number(s.days.to.slice(8)), kjin: Number(x.payMonth.slice(0, 4)), kmin: Number(x.payMonth.slice(5)), kennzart: x.correction ? 'K' : 'E', abrechdat: x.calculatedAt, abrnr: 0,
    kennzmk: yes(s.sv.marchRule), svtg: s.days.sv, sttg: s.days.tax,
    kennzpvz: yes(s.sv.childless), 'kinder-unter-25': !s.sv.childless && children > 1 && s.month >= '2023-07' ? children : 0, kennzpvs: yes(x.saxony),
    persgr: s.person.personGroup, bygrkv: group[0], bygrrv: group[1], bygrav: group[2], bygrpv: group[3], zbpsatz: group[0]! >= 1 && group[0]! <= 5 && x.extraRate !== null ? Math.round(x.extraRate * 100) : null, bbnrezu: x.insurer,
    bbnrkkum: levy ? x.insurer : null, umlsatz: u1 && x.u1Rate ? Math.round(x.u1Rate * 100) : null, wg: 'EUR', pauschsteuergb: some(s.sv.flatTax),
    stkl: elstam ? s.person.taxClass : null, kistpf: yes(s.person.church !== null), kifrbtrg: elstam && s.person.childAllowance ? Math.round(s.person.childAllowance * 10) : null, egstfrbtrg: some(s.person.allowance * 12), stfrbtrgmtl: some(s.person.allowance), hinzubtrg: some(s.person.addition),
    gesbrutto: s.gross, svbrutto: some(s.sv.regular), steuerbrutto: some(s.taxable.regular), kvbrutto: some(kv.base.regular), rvbrutto: some(rv.base.regular), avbrutto: some(av.base.regular), pvbrutto: some(pv.base.regular), umbrutto: some(levy), insobrutto: some(inso.base.regular), uvbrutto: accidentPay(s),
    lohnsteuer: some(tax.wage - s.tax.once.wage), soli: some(tax.soli - s.tax.once.soli), kirchenst: some(tax.church - s.tax.once.church),
    kvbyag: some(kv.firm.regular), kvbyagzusatz: some(extra.firm.regular), kvbyan: some(kv.own.regular), kvbyanzusatz: some(extra.own.regular), rvbyag: some(rv.firm.regular), rvbyan: some(rv.own.regular), avbyag: some(av.firm.regular), avbyan: some(av.own.regular), pvbyag: some(pv.firm.regular), pvbyan: some(pv.own.regular),
    u1byag: some(part(branches.u1, firm).regular), u2byag: some(part(branches.u2, firm).regular), insobyag: some(inso.firm.regular),
    svbruttoega: some(s.sv.once.total), stbruttoega: some(s.taxable.once), lohnsteuerega: some(s.tax.once.wage), soliega: some(s.tax.once.soli), kirchenstega: some(s.tax.once.church),
    kvbruttoega: some(kv.base.once), rvbruttoega: some(rv.base.once), avbruttoega: some(av.base.once), pvbruttoega: some(pv.base.once), insobruttoega: some(inso.base.once),
    kvbyagega: some(kv.firm.once), kvbyagegazusatz: some(extra.firm.once), kvbyanega: some(kv.own.once), kvbyanegazusatz: some(extra.own.once), rvbyagega: some(rv.firm.once), rvbyanega: some(rv.own.once), avbyagega: some(av.firm.once), avbyanega: some(av.own.once), pvbyagega: some(pv.firm.once), pvbyanega: some(pv.own.once), insobyagega: some(inso.firm.once),
    bbgruanbueb: midi ? midi.basisArbeitnehmer : null, urlgenom: x.leaveTaken ? Math.round(x.leaveTaken * 100) : null,
    netto: s.net, zahlbtrg: s.payout, fehl: some(x.unpaidDays), au: some(s.days.sickCalendar), bezstd: some(Math.round(s.days.paidHours * 100)), zeitlohnstd: x.hourly ? some(Math.round(s.days.paidHours * 100)) : null, uestd: some(Math.round(overtime * 100)),
    anla: payLines(s), dbfz: absenceBlock(s, x.absences), dbkg: shortTimeBlock(s), dbat: retirementBlock(s, x.credit), dbwg: creditBlock(s, x.saved), dbs4: seaBlock(s),
  }
}
type Share = Record<'base' | 'firm' | 'own', { regular: Cents; once: Cents }>

function absenceBlock(s: Slip, absences: MonthAbsence[]): EubpValues[] {
  const [first, last] = [`${s.month}-01`, endOfMonth(`${s.month}-01`)]
  const here = absences.filter((a) => a.start <= last && a.end >= first)
  return here.length ? [{ anfz: here.map((a) => ({ fzkennz: a.kind, fzname: absenceKinds[a.kind as AbsenceKind], tagvon: a.start > first ? Number(a.start.slice(8)) : 1, tagbis: Number((a.end < last ? a.end : last).slice(8)) })) }] : []
}

function shortTimeBlock(s: Slip): EubpValues[] {
  const lines = s.lines.filter((l) => /^600[012]$/.test(l.nr))
  if (!lines.length) return []
  const of = (branch: SvBranch, pick: (l: SvLineYear) => Cents) => sum(s.sv.lines.filter((l) => l.branch === branch && fictive(l)), pick)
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
    atzmodell: '0', asbtrg: r.topUp + r.taxed, bypfleinrv: r.extraBase, bypfleinrvbyag: r.extraBase ? sum(s.sv.lines.filter((l) => l.branch === 'rv' && fictive(l)), (l) => l.arbeitgeber) : 0, eg: r.paidOut, sum: some(credit),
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
  accident: { member: string }
  /** Average pay at sea. */
  average?: Cents | null
}
const eastern = ['BB', 'BE', 'MV', 'SN', 'ST', 'TH']

/** Master data from one day on. */
export function personValues(e: EmployeeRecord, x: PersonContext): EubpValues {
  const retired = e.partialRetirement
  return {
    gltab: x.from, aenddat: x.changedAt, eintr: e.start, austr: e.end, name: e.lastName, gbname: e.birthName, voname: e.firstName, ge: { m: 'M', w: 'W', d: 'D', x: 'X' }[e.sex], ldkz: countryMark(e.country), plz: e.zip, ort: e.city, str: e.street,
    gbdt: e.birthDate, gbort: e.birthPlace, sasc: nationality(e.nationality), kennzrk: x.from >= '2025-01-01' ? '' : eastern.includes(e.workState ?? x.state) ? 'O' : 'W', iban: e.iban, bic: e.bic, tt: e.jobTitle, ttsc: e.activityKey,
    kennzgv: yes(x.lowPay), kennzmf: yes(e.otherJobs), kennzmfb: 'N', kennzsta: e.kind === 'director' || e.kind === 'owner' ? '2' : '', bbnrkk: e.privateHealth ? null : e.insurer, gesbyprivkv: some(e.privateHealth), gesbyprivpv: some(e.privateCare),
    kennzzva: e.tariff && x.fund ? '1' : e.construction && e.construction.staff !== 'none' ? '2' : '0', zva: e.tariff ? x.fund : null, kennzbau: yes(e.construction !== null && e.construction.staff !== 'none'), azwoech: Math.round(sum(e.week, (h) => h) * 100), kennzgle: yes(x.midijob),
    kennzverzrvpgb: e.personGroup === '109' ? yes(e.contributionGroup[1] === '5') : '', kennzwg: yes(e.timeCredit !== null), kennzelt: yes(e.parent || e.children.length > 0), kennzkg: 'N', kennzvbe: 'N', kennzrbz: yes(pensioners.includes(e.kind)),
    kennzatz: retired ? (retired.model === 'block' ? 1 : 2) : 0, kennzatzalt: 'N', atzbg: retired?.start, atzen: retired?.end, fpbeg: retired?.leave,
    dbs3: e.sea ? [{ berufsgr: e.sea.job, versart: e.sea.insurance, fzgr: e.sea.ship, pat: e.sea.licence, kennzsmk: { none: '0', both: '1', employer: '2' }[e.sea.fund], dheuerkennz: e.sea.key, dheuer: x.average ?? 0 }] : [],
    angtst: e.hazardClass ? [{ unrs: x.accident.member, gtst: e.hazardClass, gtstsatz: 100 }] : [],
  }
}

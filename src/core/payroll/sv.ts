/**
 * Social security contributions of one pay period (calendar month) for one employment.
 *
 * Legal basis: §§ 14, 20, 22, 23a SGB IV; §§ 223, 241-243, 249, 249b, 257 SGB V; §§ 55, 58, 59, 59a, 61 SGB XI;
 * §§ 157, 163, 168, 172, 172a SGB VI; §§ 341, 346, 358, 360 SGB III; § 7 AAG; §§ 1, 2 BVV (order of rounding).
 * Midijob: joint circular "Beschäftigungen im Übergangsbereich" of 20.12.2022. Minijob: Geringfügigkeits-Richtlinien 2026.
 * Child discounts: GKV-Spitzenverband, "Grundsätzliche Hinweise" of 31.03.2025.
 *
 * Rounding (§ 2 BVV): half rate times base, rounded half up to the cent, then doubled. Unequal shares are rounded one
 * by one and added. The Zusatzbeitrag is a contribution of its own. Nothing else is rounded in between.
 *
 * Not covered, and refused or left to the caller: Knappschaft pension insurance, agricultural health insurance,
 * contributions on lost pay during Kurzarbeit, Altersteilzeit top-ups, several employments of one person (§ 22 Abs. 2 SGB IV).
 */
import data from '../../data/lohn/params.json' with { type: 'json' }
import type { Cents } from '../money.ts'
import { privateSubsidy, type SubsidyBase, subsidyRate, type Voluntary, voluntaryLine } from './subsidy.ts'
import { divide, rateInt, ratio, share } from './svMath.ts'

export type SvYear = 2025 | 2026 | 2027

/** Rates are percent numbers (14.6), amounts are cents. */
export interface SvParams {
  kvAllgemein: number
  kvErmaessigt: number
  kvZusatzDurchschnitt: number
  pv: number
  pvKinderlos: number
  pvAbschlagJeKind: number
  rv: number
  alv: number
  insolvenzgeldumlage: number
  bbgKvJahr: Cents
  bbgPvJahr: Cents
  bbgRvAlvJahr: Cents
  /** Only when the unemployment insurance has another ceiling than the pension insurance. */
  bbgAlvJahr?: Cents
  geringfuegigkeitsgrenze: Cents
  midijobObergrenze: Cents
  faktorF: number
  geringverdiener: Cents
  minijobMindestbemessungRv: Cents
  minijob: { kv: number; rv: number; pauschsteuer: number }
  haushalt: { kv: number; rv: number; pauschsteuer: number }
}

export interface SvParamsOptions {
  /** 2027 only: long-term care values of the law before the Pflegeneuordnungsgesetz (0.6 and 6,075 EUR), see params.json. */
  pvVorherigesRecht?: boolean
}

export function svParams(year: SvYear, options: SvParamsOptions = {}): SvParams {
  const y = data.jahre[String(year) as keyof typeof data.jahre]
  if (!y) throw new RangeError(`No social security parameters for ${year}`)
  const alt = options.pvVorherigesRecht && 'vorherigesRecht' in y.sv.pv ? y.sv.pv.vorherigesRecht : null
  return {
    kvAllgemein: y.sv.kv.allgemein,
    kvErmaessigt: y.sv.kv.ermaessigt,
    kvZusatzDurchschnitt: y.sv.kv.zusatzbeitragDurchschnitt,
    pv: y.sv.pv.satz,
    pvKinderlos: alt ? alt.zuschlagKinderlos : y.sv.pv.zuschlagKinderlos,
    pvAbschlagJeKind: y.sv.pv.abschlagJeKind,
    rv: y.sv.rv.allgemein,
    alv: y.sv.alv,
    insolvenzgeldumlage: y.sv.insolvenzgeldumlage,
    bbgKvJahr: y.grenzen.kvJahr,
    bbgPvJahr: alt ? alt.bbgMonat * 12 : y.grenzen.pvJahr,
    bbgRvAlvJahr: y.grenzen.rvAlvJahr,
    geringfuegigkeitsgrenze: y.minijob.grenzeMonat,
    midijobObergrenze: y.midijob.obergrenze,
    faktorF: y.midijob.faktorF,
    geringverdiener: y.grenzen.geringverdiener,
    minijobMindestbemessungRv: y.minijob.mindestbemessungRv,
    minijob: y.minijob.gewerblich,
    haushalt: y.minijob.privathaushalt,
  }
}

/** Pro-rata ceiling for a number of SV days (360 per year, § 223 Abs. 3 SGB V, § 341 Abs. 4 SGB III). */
export const anteiligeBbg = (bbgJahr: Cents, svTage: number): Cents => ratio(bbgJahr, svTage, 360)

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** SV days of an employment within one month: 30 for a full month, otherwise calendar days (§ 1 Abs. 2 BVV). */
export function svTage(year: number, month: number, vonTag = 1, bisTag = 31): number {
  const last = lastDay(year, month)
  const to = Math.min(bisTag, last)
  if (vonTag <= 1 && to === last) return 30
  return Math.max(0, to - vonTag + 1)
}

// ── Übergangsbereich (§ 20 Abs. 2a SGB IV) ─────────────────────────────────────────────────────────────────────────

/** Contributable income of the whole contribution (first formula). Up to the Geringfügigkeitsgrenze: F × AE. */
export function midijobGesamt(ae: Cents, p: SvParams): Cents {
  const f = BigInt(Math.round(p.faktorF * 10_000))
  const g = BigInt(p.geringfuegigkeitsgrenze)
  const o = BigInt(p.midijobObergrenze)
  const e = BigInt(ae)
  if (e <= g) return divide(f * e, 10_000n)
  // F·G + (O/(O−G) − G/(O−G)·F)·(AE−G) on one common denominator, so that only the result is rounded
  return divide(f * g * (o - g) + (o * 10_000n - g * f) * (e - g), 10_000n * (o - g))
}

/** Contributable income for the employee's share (second formula). Zero up to the Geringfügigkeitsgrenze. */
export function midijobArbeitnehmer(ae: Cents, p: SvParams): Cents {
  const g = BigInt(p.geringfuegigkeitsgrenze)
  const o = BigInt(p.midijobObergrenze)
  const e = BigInt(ae)
  return e <= g ? 0 : divide(o * (e - g), o - g)
}

// ── Pflegeversicherung: childless surcharge and child discounts ────────────────────────────────────────────────────

/** Month index (year × 12 + month) in which a year of life is completed: the day before the birthday, § 187 Abs. 2 BGB. */
function completed(birth: string, years: number): number {
  const [y = 0, m = 0, d = 0] = birth.split('-').map(Number)
  const index = (y + years) * 12 + (m - 1)
  return d === 1 ? index - 1 : index
}

export interface PvMerkmale {
  kinderlos: boolean
  /** children under 25, at most 5 count */
  kinder: number
}

/**
 * @param month "YYYY-MM"
 * @param elternschaft true when parenthood is proven, also for grown-up or deceased children (lifelong effect)
 * @param kinder birth dates of all proven children
 */
export function pvMerkmale(month: string, geburt: string, elternschaft: boolean, kinder: readonly string[] = []): PvMerkmale {
  const [y = 0, m = 0] = month.split('-').map(Number)
  const now = y * 12 + (m - 1)
  const isParent = elternschaft || kinder.length > 0
  return {
    kinderlos: !isParent && geburt >= '1940-01-01' && now > completed(geburt, 23),
    kinder: Math.min(5, kinder.filter((k) => now >= monthOf(k) && now <= completed(k, 25)).length),
  }
}
const monthOf = (date: string): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1

// ── Einmalig gezahltes Arbeitsentgelt (§ 23a SGB IV) ───────────────────────────────────────────────────────────────

export type Branch = 'kv' | 'pv' | 'rvAlv' | 'alv'
/** Days or cents by branch. `rvAlv` is the pension insurance; `alv` stands there only when the unemployment insurance has another figure. */
export interface ByBranch {
  kv: number
  pv: number
  rvAlv: number
  alv?: number
}
export const inBranch = (x: ByBranch, k: Branch): number => (k === 'alv' ? (x.alv ?? x.rvAlv) : x[k])
export function byBranch(of: (k: Branch) => number): ByBranch {
  const [rvAlv, alv] = [of('rvAlv'), of('alv')]
  return { kv: of('kv'), pv: of('pv'), rvAlv, ...(alv === rvAlv ? {} : { alv }) }
}
export interface JahresStand {
  params: SvParams
  /** SV days with this employer from 1 January up to the end of the period the payment belongs to; no contribution-free times. Apart by branch when they differ. */
  svTage: number | ByBranch
  /** Contributable pay for those days: regular pay including the current month, plus earlier one-time pay */
  entgelt: { kv: Cents; pv?: Cents; rvAlv: Cents; alv?: Cents }
}

export interface EinmalzahlungInput {
  betrag: Cents
  /** Month of payment, 1 to 12 */
  monat: number
  /** true for KV groups 1 and 3 (compulsory member of the GKV); otherwise the pension ceiling decides about the Märzklausel */
  kvPflichtig: boolean
  /** false: only unemployment insurance is left to decide */
  rvPflichtig?: boolean
  jahr: JahresStand
  /** The whole previous year with the same employer; leave out when there was no employment */
  vorjahr?: JahresStand
}

export interface EinmalzahlungResult {
  /** true: belongs to the last pay period of the previous year, with that year's rates and ceilings; report with reason 54 */
  maerzklausel: boolean
  /** Paid by the end of March and more than the ceiling of this year has room for: the previous year decides. */
  exceeds: boolean
  beitragspflichtig: ByBranch
  /** Pro-rata ceilings used */
  bbg: ByBranch
}

export function einmalzahlung(input: EinmalzahlungInput): EinmalzahlungResult {
  const { betrag, monat, kvPflichtig, rvPflichtig = true, jahr, vorjahr } = input
  if (betrag < 0) throw new RangeError('One-time pay must not be negative')
  const daysOf = ({ svTage: n }: JahresStand): ByBranch => (typeof n === 'number' ? byBranch(() => n) : n)
  const room = (stand: JahresStand) => {
    const { bbgKvJahr, bbgPvJahr, bbgRvAlvJahr } = stand.params
    const yearly = { kv: bbgKvJahr, pv: bbgPvJahr, rvAlv: bbgRvAlvJahr, alv: bbgRvAlvJahr }
    const paid = { ...stand.entgelt, pv: stand.entgelt.pv ?? stand.entgelt.kv }
    const bbg = byBranch((k) => anteiligeBbg(yearly[k], inBranch(daysOf(stand), k)))
    return { bbg, free: byBranch((k) => Math.max(0, inBranch(bbg, k) - inBranch(paid, k))) }
  }
  const current = room(jahr)
  const decisive = inBranch(current.free, kvPflichtig ? 'kv' : rvPflichtig ? 'rvAlv' : 'alv')
  // § 23a Abs. 4: paid 1 January to 31 March and more than the pro-rata ceiling of the current year has room for
  const exceeds = monat <= 3 && betrag > decisive
  const maerzklausel = exceeds && vorjahr !== undefined && Math.max(...Object.values(daysOf(vorjahr))) > 0
  const { bbg, free } = maerzklausel ? room(vorjahr) : current
  return {
    maerzklausel, exceeds,
    beitragspflichtig: byBranch((k) => Math.min(betrag, inBranch(free, k))),
    bbg,
  }
}

// ── one pay period ─────────────────────────────────────────────────────────────────────────────────────────────────

interface Fraction {
  monatsentgelt: Cents
  zaehler: number
  nenner: number
  umlage?: { zaehler: number; nenner: number }
  /** One-time pay of the other jobs in the month: the formulas take it with that of this job. */
  einmal?: number
}
export interface SvInput {
  params: SvParams
  /** Personengruppenschlüssel, e.g. "101", "102" (trainee), "109" (Minijob), "110" (short-term), "121", "123" */
  personengruppe: string
  /** Beitragsgruppenschlüssel KV-RV-ALV-PV, e.g. "1111", "3111", "9111", "0110", "6500" */
  beitragsgruppe: string
  /** 0 to 30, see svTage() */
  svTage: number
  /** Contributable regular pay of the period, not cut to a ceiling */
  laufend: Cents
  /** One-time pay: the result of einmalzahlung().beitragspflichtig, or one amount when the ceilings are far away */
  einmal?: Cents | ByBranch
  /** Full Zusatzbeitragssatz of the insurer in percent; required for KV groups 1, 3 and 9 (trainees up to 325 EUR use the average) */
  zusatzbeitrag?: number
  /** Childless surcharge applies, see pvMerkmale() */
  kinderlos?: boolean
  /** Children under 25 that count for the discount */
  kinder?: number
  /** Place of work in Saxony */
  sachsen?: boolean
  /** The regular monthly pay (yearly average with expected one-time pay) is above the Geringfügigkeitsgrenze and at most 2,000 EUR */
  uebergangsbereich?: boolean
  /** Partial month in the Übergangsbereich with an agreed other divisor than calendar days/30, or several jobs: full monthly pay and the fraction paid; `umlage`: that of the regular pay alone */
  teilmonat?: Fraction
  /** Several jobs: the unemployment insurance adds others than the rest. */
  arbeitslos?: { uebergangsbereich: boolean; teilmonat?: Fraction }
  /** One-time pay after the end of the job: regular pay and SV days of the last period, which it is added to in the Übergangsbereich. */
  davor?: { entgelt: Cents; tage: number }
  /** Levy rates in percent; leave out when the employer does not take part */
  u1?: number
  u2?: number
  /** Paid out of a time account like one-time pay: U1 and U2 count it too. */
  zeitguthaben?: Cents
  /** false for public employers that cannot become insolvent (§ 358 Abs. 1 SGB III); private households never pay it */
  insolvenzgeldumlage?: boolean
  /** Minijob in a private household (personengruppe 209/210) */
  privathaushalt?: boolean
  /** Minijob: employer pays the uniform 2 % tax; 'regular': one-time pay is taxed otherwise */
  pauschsteuer?: boolean | 'regular'
  /** Minijob: false when the minimum pension base (175 EUR) must not be applied because another compulsory pension insurance exists */
  mindestbeitragRv?: boolean
  /** Minijob: pay from other Minijobs with pension insurance, they share the minimum base; and the days it counts for when not all SV days. */
  minijobAnderswo?: Cents
  mindestTage?: number
  /** Privately insured employees: monthly premiums that count for the subsidy (§ 257 Abs. 2a SGB V, § 61 Abs. 2 SGB XI). */
  pkv?: { kv: Cents; pv: Cents; krankengeld: boolean }
  /** KV group 9, or group 0 when the member pays the insurer himself and gets the subsidy with the pay. */
  freiwillig?: Voluntary
  /** Lost pay of short-time work that counts for the subsidies. */
  fiktiv?: Cents
  /** Contribution to a professional pension scheme (§ 172a SGB VI) */
  versorgungswerk?: Cents
}

export type SvBranch = 'kv' | 'kvZusatz' | 'pv' | 'rv' | 'alv' | 'u1' | 'u2' | 'insolvenzgeld' | 'pauschsteuer'

export interface SvLine {
  branch: SvBranch
  /** Position in the Beitragsnachweis: contribution group (0002 is reported under 0001), or ZBP/ZBF (Zusatzbeitrag), 9000/PVF (voluntary members), U1, U2, St */
  gruppe: string
  /** Contributable income of the whole contribution */
  basis: Cents
  /** Contributable income of the employee's share; differs only in the Übergangsbereich */
  basisArbeitnehmer: Cents
  arbeitnehmer: Cents
  arbeitgeber: Cents
  gesamt: Cents
}

export interface SvResult {
  uebergangsbereich: boolean
  geringverdiener: boolean
  zeilen: SvLine[]
  /** Employee's share, deducted from the pay */
  arbeitnehmer: Cents
  /** Employer's share of the Gesamtsozialversicherungsbeitrag, without levies and the 2 % tax */
  arbeitgeber: Cents
  /** U1, U2 and Insolvenzgeldumlage */
  umlagen: Cents
  pauschsteuer: Cents
  /** Everything that goes to the Einzugsstelle */
  einzugsstelle: Cents
  /**
   * Tax-free subsidies the employer pays to the employee: private or professional schemes, or voluntary members who pay themselves.
   * For voluntary members (KV group 9) the subsidy is the employer's share in `zeilen`.
   */
  zuschuss: { kv: Cents; pv: Cents; versorgungswerk: Cents }
}

/** Groups with the general rules. All others (e.g. 107, 108, 111, 122, 143) have rules of their own and are refused. */
const SUPPORTED = new Set(['101', '102', '103', '105', '106', '109', '110', '119', '120', '121', '123', '190', '209', '210'])
/** Groups at sea follow the rules of those on land; only the pay that counts differs. */
const LAND: Record<string, string> = { 140: '101', 141: '102', 142: '103', 144: '121', 149: '119', 150: '120' }
/** Trainees never use the Übergangsbereich (§ 20 Abs. 2a last sentence SGB IV), volunteers have § 20 Abs. 3 Nr. 2. */
const NO_MIDIJOB = new Set(['102', '105', '110', '121', '123', '190', '210'])
const MINIJOB = new Set(['109', '209'])
const SHORT_TERM = new Set(['110', '210'])

export function svBeitraege(input: SvInput): SvResult {
  const { params: p, laufend, svTage: days } = input
  const pg = LAND[input.personengruppe] ?? input.personengruppe
  const [kv, rv, alv, pv] = groups(input.beitragsgruppe)
  if (!SUPPORTED.has(pg)) throw new RangeError(`Personengruppe ${pg} is not supported`)
  if (!Number.isInteger(laufend) || laufend < 0) throw new RangeError('laufend must be a non-negative amount in cents')
  if (!Number.isInteger(days) || days < 0 || days > 30) throw new RangeError('svTage must be 0 to 30')
  const once = typeof input.einmal === 'object' ? input.einmal : byBranch(() => (input.einmal as Cents | undefined) ?? 0)

  if (MINIJOB.has(pg) || (kv === '6' && pg !== '101') || rv === '5') return minijob(input, kv, rv, alv, pv, once.rvAlv)
  if (SHORT_TERM.has(pg) && input.beitragsgruppe !== '0000') throw new RangeError('Short-term employment is free of contributions: group 0000')

  const cap = (bbg: Cents) => Math.min(laufend, anteiligeBbg(bbg, days))
  const caps = { kv: cap(p.bbgKvJahr), pv: cap(p.bbgPvJahr), rv: cap(p.bbgRvAlvJahr) }
  const normal = { kv: caps.kv + once.kv, pv: caps.pv + once.pv, rv: caps.rv + once.rvAlv, alv: cap(p.bbgAlvJahr ?? p.bbgRvAlvJahr) + inBranch(once, 'alv') }

  // Übergangsbereich: the formulas work on the pay of a full month, the result is cut to the partial month
  const zone = (applies: boolean, teil: Fraction | undefined, extra: Cents): { be: Cents; an: Cents; umlage: Cents } | null => {
    if (!applies || NO_MIDIJOB.has(pg) || (days === 0 && extra === 0)) return null
    // One-time pay in a month without SV days follows the formulas on its own, after the end of the job together with the last pay.
    const last = !teil && !days && input.davor?.tage ? input.davor : null
    const [n, d] = teil ? [teil.zaehler, teil.nenner] : days || last ? [days || last!.tage, 30] : [1, 1]
    const full = teil ? teil.monatsentgelt : days ? ratio(laufend, 30, days) : last ? ratio(last.entgelt, 30, last.tage) : 0
    const ae = full + extra + (teil?.einmal ?? 0)
    if (ae > p.midijobObergrenze) return null
    const part = (amount: Cents, x = n, y = d) => (x === y ? amount : ratio(amount, x, y))
    const paid = last ? { be: part(midijobGesamt(full, p)), an: part(midijobArbeitnehmer(full, p)) } : { be: 0, an: 0 }
    return { be: part(midijobGesamt(ae, p)) - paid.be, an: part(midijobArbeitnehmer(ae, p)) - paid.an, umlage: last ? 0 : part(midijobGesamt(full, p), teil?.umlage?.zaehler, teil?.umlage?.nenner) }
  }
  const midi = zone(input.uebergangsbereich === true, input.teilmonat, once.rvAlv)
  const midiAlv = input.arbeitslos ? zone(input.arbeitslos.uebergangsbereich, input.arbeitslos.teilmonat, inBranch(once, 'alv')) : midi

  // Geringverdiener (§ 20 Abs. 3 SGB IV): the employer bears everything; from one-time pay above the limit, both share
  const lowLimit = ratio(p.geringverdiener, days, 30)
  const low = pg === '123' || (pg === '121' && laufend <= lowLimit)
  const lowBase = (base: Cents) => (pg === '123' ? base : Math.min(base, lowLimit))

  const lines: SvLine[] = []
  const zoneOf = midi
  /** Contribution shared half and half, or borne by the employer alone. */
  const equal = (branch: SvBranch, gruppe: string, base: Cents, fullRate: number, employerHalfOnly = false, midi = zoneOf) => {
    const half = rateInt(fullRate / 2)
    if (midi) {
      const total = 2 * share(midi.be, half)
      if (employerHalfOnly) return push(lines, branch, gruppe, midi.be, midi.be, 0, share(midi.be, half))
      const an = share(midi.an, half)
      return push(lines, branch, gruppe, midi.be, midi.an, an, total - an)
    }
    if (employerHalfOnly) return push(lines, branch, gruppe, base, base, 0, share(base, half))
    if (low) {
      const alone = lowBase(base)
      const both = share(base - alone, half)
      return push(lines, branch, gruppe, base, base, both, 2 * share(alone, half) + both)
    }
    const each = share(base, half)
    push(lines, branch, gruppe, base, base, each, each)
  }

  const full = input.freiwillig?.base ?? { kv: anteiligeBbg(p.bbgKvJahr, days), pv: anteiligeBbg(p.bbgPvJahr, days) }
  const fictive = Math.max(0, input.fiktiv ?? 0)
  const pay = midi ? { kv: laufend + once.kv, pv: laufend + once.pv } : normal
  /** Short-time work: the lost pay counts up to what is left below the ceiling. */
  const subsidised = (k: 'kv' | 'pv', byCeiling = false): SubsidyBase => (byCeiling && !fictive ? { pay: full[k], fictive: 0 } : { pay: pay[k], fictive: Math.min(fictive, Math.max(0, full[k] - caps[k])) })
  const own = input.freiwillig
  // Somebody who pays the health insurer pays it for the care insurance too, whether the group says 0110 or 0111.
  const paysCare = Boolean(own) && kv === '0'
  const fixed = own?.amounts
  const typed = (branch: SvBranch, gruppe: string, basis: Cents, gesamt: Cents, arbeitgeber: Cents) => void lines.push({ branch, gruppe, basis, basisArbeitnehmer: basis, arbeitnehmer: gesamt - arbeitgeber, arbeitgeber, gesamt })
  if (kv === '4') {
    // Family members on a farm: the fund bills the farmer directly.
  } else if (kv === '5') equal('kv', '1000', normal.kv, p.kvAllgemein, true)
  // The flat rate follows the pay of this job, without the ceiling several jobs share (§ 249b SGB V).
  else if (kv === '6') push(lines, 'kv', '6000', laufend + once.kv, laufend + once.kv, 0, share(laufend + once.kv, rateInt(p.minijob.kv)))
  else if (kv === '9' && fixed) typed('kv', '9000', full.kv, fixed.kv, fixed.firmKv)
  else if (kv === '9') {
    if (input.zusatzbeitrag === undefined) throw new RangeError('zusatzbeitrag is required for this contribution group')
    const rate = own?.reduced ? p.kvErmaessigt : p.kvAllgemein
    // One-time pay raises the part of the employer at most to half of the month.
    const base = subsidised('kv', own?.byCeiling)
    const most = { ...base, pay: Math.min(base.pay, full.kv) }
    const line = (branch: SvBranch, gruppe: string, percent: number) => lines.push(voluntaryLine(branch, gruppe, full.kv, { all: rateInt(percent), employer: rateInt(percent / 2), whole: rateInt(percent) }, most))
    line('kv', '9000', rate)
    line('kvZusatz', 'ZBF', input.zusatzbeitrag)
  } else if (kv !== '0') {
    equal('kv', `${kv}000`, normal.kv, kv === '3' ? p.kvErmaessigt : p.kvAllgemein)
    // § 242 Abs. 3 SGB V: average rate for Geringverdiener
    const zusatz = low ? p.kvZusatzDurchschnitt : input.zusatzbeitrag
    if (zusatz === undefined) throw new RangeError('zusatzbeitrag is required for this contribution group')
    equal('kvZusatz', 'ZBP', normal.kv, zusatz)
  }
  if (rv !== '0') equal('rv', `0${rv}00`, normal.rv, p.rv, rv === '3')
  if (alv !== '0') equal('alv', `00${alv}0`, normal.alv, p.alv, alv === '2', midiAlv)
  if (kv === '9' && pv !== '0' && fixed) typed('pv', 'PVF', full.pv, fixed.pv, fixed.firmPv)
  else if (kv === '9' && pv !== '0') {
    const { an, ag, zuschlag, abschlag } = careRates(input, kv, pv)
    const base = subsidised('pv', own?.byCeiling)
    lines.push(voluntaryLine('pv', 'PVF', full.pv, { all: an + ag + zuschlag - abschlag, employer: ag, whole: pv === '2' ? 0 : rateInt(p.pv) }, { ...base, pay: Math.min(base.pay, full.pv) }))
  } else if (pv !== '0' && kv !== '4' && !paysCare) lines.push(pflege(input, kv, pv, normal.pv, midi, low ? lowBase(normal.pv) : null))

  // Levies: U1/U2 from regular pay only, Insolvenzgeldumlage also from one-time pay; ceiling of the pension insurance
  const levyBase = (midi ? midi.umlage : caps.rv) + (input.zeitguthaben ?? 0)
  const insoBase = midi ? midi.be : normal.rv
  levies(lines, input, levyBase, insoBase)

  const health = subsidyRate(p, input.pkv ? input.pkv.krankengeld : !own?.reduced, input.pkv ? p.kvZusatzDurchschnitt : (input.zusatzbeitrag ?? p.kvZusatzDurchschnitt))
  const care = { half: rateInt(pvEmployer(p, input.sachsen)), full: rateInt(p.pv) }
  const selfPaid = (k: 'kv' | 'pv', rate: { half: number; full: number }) => {
    const base = subsidised(k, own!.byCeiling)
    return share(Math.min(base.pay, full[k]), rate.half) + share(base.fictive, rate.full)
  }
  return result(lines, midi !== null, low, {
    kv: kv !== '0' ? 0 : input.pkv ? privateSubsidy(input.pkv.kv, subsidised('kv'), health.half, health.full) : own ? (fixed?.firmKv ?? selfPaid('kv', health)) : 0,
    pv: pv !== '0' && !paysCare ? 0 : input.pkv ? privateSubsidy(input.pkv.pv, subsidised('pv'), care.half, care.full) : own ? (fixed?.firmPv ?? selfPaid('pv', care)) : 0,
    versorgungswerk: input.versorgungswerk && rv === '0' ? Math.min(Math.floor(input.versorgungswerk / 2), share(midi ? midi.be : normal.rv, rateInt(p.rv / 2))) : 0,
  })
}

/** Saxony: the employees bear one percentage point alone (§ 58 Abs. 3 SGB XI). */
const pvEmployer = (p: SvParams, sachsen?: boolean): number => (sachsen ? (p.pv - 1) / 2 : p.pv / 2)

/** Rates of the care insurance for both sides, with the surcharge or the discount of the employee. */
function careRates(input: SvInput, kv: string, pv: string) {
  const p = input.params
  const kinder = Math.min(5, input.kinder ?? 0)
  if (input.kinderlos && kinder > 0) throw new RangeError('kinderlos and kinder exclude each other')
  const full = rateInt(p.pv)
  const extra = input.sachsen ? rateInt(1) : 0
  // group 2: half rate for persons entitled to Beihilfe (§ 55 Abs. 1 Satz 3 SGB XI); Saxony then 0.5 points alone
  const divisor = pv === '2' ? 4 : 2
  let ag = (full - extra) / divisor
  let an = ag + extra / (divisor / 2)
  // voluntary members with Beihilfe have no claim to a subsidy (§ 61 Abs. 7 SGB XI)
  if (pv === '2' && kv === '9') [an, ag] = [an + ag, 0]
  return { an, ag, zuschlag: input.kinderlos ? rateInt(p.pvKinderlos) : 0, abschlag: kinder > 1 ? rateInt(p.pvAbschlagJeKind) * (kinder - 1) : 0 }
}

function pflege(input: SvInput, kv: string, pv: string, base: Cents, midi: { be: Cents; an: Cents } | null, alone: Cents | null): SvLine {
  const { an, ag, zuschlag, abschlag } = careRates(input, kv, pv)
  const line = (basis: Cents, basisArbeitnehmer: Cents, arbeitnehmer: Cents, arbeitgeber: Cents): SvLine => ({
    branch: 'pv', gruppe: '0001', basis, basisArbeitnehmer, arbeitnehmer, arbeitgeber, gesamt: arbeitnehmer + arbeitgeber,
  })

  if (midi) {
    // surcharge from the whole base, discount from the employee's base, each rounded on its own (§ 2 Abs. 2 BVV)
    const total = 2 * share(midi.be, (an + ag) / 2)
    const own = ag === 0 ? total : share(midi.an, an)
    return line(midi.be, midi.an, own + share(midi.be, zuschlag) - share(midi.an, abschlag), total - own)
  }
  if (alone !== null) {
    // Third parties bear the contribution: no discount (§ 59a Satz 2 SGB XI); the employer also bears the surcharge
    const rest = base - alone
    const employer = 2 * share(alone, (an + ag) / 2) + share(alone, zuschlag)
    return line(base, base, share(rest, an + zuschlag - abschlag), employer + share(rest, ag))
  }
  // one step: the employee's rate includes the surcharge or the discount (§ 2 Abs. 1 Satz 4 BVV)
  return line(base, base, share(base, an + zuschlag - abschlag), share(base, ag))
}

function minijob(input: SvInput, kv: string, rv: string, alv: string, pv: string, once: Cents): SvResult {
  const { params: p, svTage: days } = input
  if (alv !== '0' || pv !== '0' || !['0', '6'].includes(kv) || !['0', '1', '5'].includes(rv)) {
    throw new RangeError(`Group ${input.beitragsgruppe} is not possible for a Minijob`)
  }
  const rates = input.privathaushalt ? p.haushalt : p.minijob
  const ae = input.laufend + once
  const lines: SvLine[] = []
  if (kv === '6') push(lines, 'kv', '6000', ae, ae, 0, share(ae, rateInt(rates.kv)))
  if (rv === '5') push(lines, 'rv', '0500', ae, ae, 0, share(ae, rateInt(rates.rv)))
  if (rv === '1' && ae > 0) {
    // § 163 Abs. 8 SGB VI, § 2 Abs. 1 Satz 5 BVV: the employee pays the difference up to the full contribution
    const all = ratio(p.minijobMindestbemessungRv, input.mindestTage ?? days, 30)
    const other = input.minijobAnderswo ?? 0
    const min = input.mindestbeitragRv === false || ae + other >= all ? 0 : ratio(all, ae, ae + other)
    const ag = share(ae, rateInt(rates.rv))
    if (ae < min) push(lines, 'rv', '0100', min, min, share(min, rateInt(p.rv)) - ag, ag)
    else push(lines, 'rv', '0100', ae, ae, share(ae, rateInt(p.rv) - rateInt(rates.rv)), ag)
  }
  levies(lines, input, input.laufend + (input.zeitguthaben ?? 0), ae)
  // the 2 % tax needs pension contributions of the employer (§ 40a Abs. 2 EStG); otherwise 20 % or the individual tax applies
  const taxed = input.pauschsteuer === 'regular' ? input.laufend : ae
  if (input.pauschsteuer && rv !== '0') push(lines, 'pauschsteuer', 'St', taxed, taxed, 0, share(taxed, rateInt(rates.pauschsteuer)))
  return result(lines, false, false, { kv: 0, pv: 0, versorgungswerk: 0 })
}

function levies(lines: SvLine[], input: SvInput, regular: Cents, all: Cents): void {
  if (input.u1) push(lines, 'u1', 'U1', regular, regular, 0, share(regular, rateInt(input.u1)))
  if (input.u2) push(lines, 'u2', 'U2', regular, regular, 0, share(regular, rateInt(input.u2)))
  if (input.insolvenzgeldumlage !== false && !input.privathaushalt) {
    push(lines, 'insolvenzgeld', '0050', all, all, 0, share(all, rateInt(input.params.insolvenzgeldumlage)))
  }
}

function push(lines: SvLine[], branch: SvBranch, gruppe: string, basis: Cents, basisArbeitnehmer: Cents, arbeitnehmer: Cents, arbeitgeber: Cents): void {
  lines.push({ branch, gruppe, basis, basisArbeitnehmer, arbeitnehmer, arbeitgeber, gesamt: arbeitnehmer + arbeitgeber })
}

const LEVIES = new Set<SvBranch>(['u1', 'u2', 'insolvenzgeld'])

function result(zeilen: SvLine[], uebergangsbereich: boolean, geringverdiener: boolean, zuschuss: SvResult['zuschuss']): SvResult {
  const r: SvResult = { uebergangsbereich, geringverdiener, zeilen, arbeitnehmer: 0, arbeitgeber: 0, umlagen: 0, pauschsteuer: 0, einzugsstelle: 0, zuschuss }
  for (const line of zeilen) {
    r.einzugsstelle += line.gesamt
    if (LEVIES.has(line.branch)) r.umlagen += line.gesamt
    else if (line.branch === 'pauschsteuer') r.pauschsteuer += line.gesamt
    else {
      r.arbeitnehmer += line.arbeitnehmer
      r.arbeitgeber += line.arbeitgeber
    }
  }
  return r
}

/** Order of the key: health, pension, unemployment, long-term care. */
function groups(key: string): [kv: string, rv: string, alv: string, pv: string] {
  const match = /^([0134569])([0135])([012])([012])$/.exec(key)
  if (!match) throw new RangeError(`Beitragsgruppenschlüssel ${key} is unknown or not supported`)
  return [match[1]!, match[2]!, match[3]!, match[4]!]
}

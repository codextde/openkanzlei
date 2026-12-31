import type { Mandate } from '../../../core/payroll/employerAccount.ts'
import type { FirmData, FirmNotice, PostAddress } from '../../../core/payroll/firmNotice.ts'
import { z } from 'zod'
import { addDays } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import caps from '../../../data/lohn/jav.json' with { type: 'json' }
import type { AccidentAccount } from '../../../core/payroll/accident.ts'
import { isCompanyNumber, isFirmNumber } from '../../../core/payroll/checks.ts'
import { noConstruction } from '../../../core/payroll/constructionRates.ts'
import { insurerRates, type InsurerRates, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import { type Canteen, canteenModes, type EmployeeRecord } from '../../../core/payroll/record.ts'
import type { RefundWay } from '../../../core/payroll/aag.ts'
import { accidentOffices } from '../../../core/payroll/svBuild.ts'
import { standardWageTypes, type WageType } from '../../../core/payroll/wagetypes.ts'
import type { Db } from '../../db.ts'
import { type Client, zDate, zMonth } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { zConstructionSettings } from './constructionSettings.ts'

const zRate = z.number().min(0).max(100)
/** A pension fund of the public service: the VBL with its published rates, or another one with the rates of its statutes. */
export const zPensionFund = z.object({
  id: z.string().regex(/^[a-z0-9]{1,12}$/), kind: z.enum(['vbl-west', 'vbl-ost', 'own']), name: z.string().trim().max(80), member: z.string().trim().max(40), iban: z.string().trim().max(34),
  /** Time the client pays into it. */
  from: zDate.nullable(), until: zDate.nullable(),
  /** Rates of another fund in percent, with the month they apply from: levy, funded contribution, Sanierungsgeld. */
  rates: z.array(z.object({ from: z.string().regex(/^\d{4}-\d\d$/, 'Monat prüfen'), levy: zRate, levyOwn: zRate, capital: zRate, capitalOwn: zRate, restructuring: zRate })).max(40),
  /** Levy the employer taxes at 20 percent, at most, per month. */
  flatMonth: z.number().int().min(0).max(146_00),
})
export type PensionFund = z.output<typeof zPensionFund>
/** Day: of the opening or the refusal; of the transfer; the last one of the business; the last one paid with this program. */
export const firmEvents = { insolvency: 'Insolvenz eröffnet oder mangels Masse abgewiesen', transfer: 'Betrieb an einen neuen Inhaber übergegangen', closed: 'Betrieb eingestellt', program: 'Lohnabrechnung an ein anderes Programm abgegeben' } as const
export type FirmEvent = keyof typeof firmEvents
/** What decides about the amounts of a month. After a change closed months keep the values of then. */
const zDated = z.object({
  /** Continued pay insurance U1: only up to 30 employees. */
  u1: z.boolean(),
  /** Chosen refund in percent per insurer, or for a pool of insurers under its number; the general rate when missing. */
  u1Refund: z.record(z.string(), z.number()),
  insolvency: z.boolean(),
  /** Only people released from work after an insolvency are paid here, under a Betriebsnummer of their own: no insolvency levy, and a mark on the statements. */
  releasedOnly: z.boolean().default(false),
  /** A fund of the trade takes the place of the levies of the insurers (§ 12 AAG); rates in percent. */
  levyFund: z.object({ name: z.string().trim().min(1, 'Bitte die Ausgleichskasse nennen').max(80), member: z.string().trim().max(40), iban: z.string().trim().max(34), u1: zRate, u2: zRate }).nullable().default(null),
  /** Insurer that takes U1 and U2 for members of the agricultural fund, which takes none. */
  levyInsurer: z.string().regex(/^(\d{8})?$/).default(''),
  /** How a monthly pay is cut for days without pay. */
  partial: z.enum(['workdays', 'calendar', 'thirty']),
  /** Meals at work, wage type 3040. */
  canteen: z.object({ mode: z.enum(Object.keys(canteenModes) as [Canteen['mode']]), price: z.number().int().min(0), cost: z.number().int().min(0), withheld: z.boolean(), drinks: z.boolean() }),
})
export type DatedSettings = z.output<typeof zDated>
export const datedFields = Object.keys(zDated.shape) as (keyof DatedSettings)[]
export const datedOf = (s: DatedSettings): DatedSettings => Object.fromEntries(datedFields.map((k) => [k, s[k]])) as DatedSettings
export const zSettings = z.object({
  ...zDated.shape,
  /** Values up to a month, when they changed later. */
  before: z.array(z.object({ until: zMonth, values: zDated })).max(300).default([]),
  /** Betriebsnummer from the Bundesagentur, eight digits. */
  companyNumber: z.string().trim().regex(/^(\d{8})?$/, 'Die Betriebsnummer hat acht Ziffern'),
  /** Establishments with a Betriebsnummer of their own; the contributions are shown under `companyNumber` (Hauptbetriebsnummer). */
  sites: z.array(z.object({ number: z.string().trim().refine(isCompanyNumber, 'Die Betriebsnummer der Betriebsstätte stimmt nicht'), name: z.string().trim().min(1, 'Bitte die Betriebsstätte benennen').max(90), street: z.string().trim().max(42), zip: z.string().trim().max(10), city: z.string().trim().max(34) })).max(50).default([]),
  /** Zahlstellennummer from the ITSG, for company pensions (§ 202 Abs. 3 SGB V). */
  payerNumber: z.string().trim().regex(/^(10[678]\d{5})?$/, 'Die Zahlstellennummer hat acht Ziffern und beginnt mit 106, 107 oder 108').default(''),
  /** Earlier numbers with the last day they held, after a merger of payers. */
  payerBefore: z.array(z.object({ number: z.string().length(8), until: z.iso.date() })).max(20).optional(),
  contact: z.string().trim().max(80),
  phone: z.string().trim().max(40),
  taxRhythm: z.enum(['month', 'quarter', 'year']),
  /** Payday: last bank day of the month, or a day of the following month. */
  payDay: z.number().int().min(0).max(28),
  /** previous: contributions are first reported as in the month before (§ 23 Abs. 1 Satz 3 SGB IV). */
  contributions: z.enum(['actual', 'previous']),
  /** Post locked runs into the ledger. */
  booking: z.boolean(),
  /** Lohnsteuer-Jahresausgleich in December; auto: from ten people on, as the law says. */
  yearSettlement: z.enum(['auto', 'always', 'never']),
  /** Pay around the tables of the public service. */
  publicPay: z.object({
    /** Jahressonderzahlung by itself; `care`: hospitals and care homes (§ 52a BT-B). */
    yearly: z.boolean(), care: z.boolean(),
    /** The first one is the usual one: who has no other is insured there. */
    funds: z.array(zPensionFund).max(12),
  }),
  /** Pension association that provides for the civil servants: levy in percent of the pay a pension is worked out from. */
  officials: z.object({
    fundName: z.string().trim().max(80), fundMember: z.string().trim().max(40), fundIban: z.string().trim().max(34),
    rates: z.array(z.object({ from: z.string().regex(/^\d{4}-\d\d$/, 'Monat prüfen'), percent: zRate })).max(40),
  }).default({ fundName: '', fundMember: '', fundIban: '', rates: [] }),
  /** Trade with Sofortmeldung (§ 28a Abs. 4 SGB IV): building, catering, transport, cleaning and others. */
  instantReport: z.boolean(),
  /** First month of the payroll in this program; earlier events are not reported from here. */
  since: z.string().regex(/^(\d{4}-\d\d)?$/),
  /** Bank accounts of the health insurers; debit: they collect the money themselves. */
  insurers: z.record(z.string(), z.object({ iban: z.string().trim().max(34), debit: z.boolean() })),
  /** Bank account of the tax office, when wage tax is transferred. */
  taxAccount: z.object({ iban: z.string().trim().max(34), debit: z.boolean() }),
  /** Fund of a building trade, and the trade for the minimum wage. */
  construction: zConstructionSettings.default(noConstruction),
  /** Berufsgenossenschaft. */
  bg: z.object({ name: z.string().trim().max(80), member: z.string().trim().max(24), pin: z.string().trim().max(10), classes: z.array(z.object({ nr: z.string().trim().min(1).max(12), name: z.string().trim().max(80), rate: z.number().min(0) })).max(30),
    /** Höchstjahresarbeitsverdienst from the statutes, by the year it begins. */
    caps: z.array(z.object({ year: z.int().min(2000).max(2100), amount: z.int().min(0) })).max(20).optional(),
    /** Time the firm belongs to this carrier under this number. */
    from: zDate.nullable().optional(), until: zDate.nullable().optional(),
    /** Carriers before, and more of them or further Unternehmensnummern at the same time. */
    others: z.array(z.object({
      name: z.string().trim().max(80), office: z.string().trim().refine((v) => v in accidentOffices, 'Diese Unfallversicherung gibt es nicht'), firm: z.string().trim().refine(isFirmNumber, 'Die Unternehmensnummer hat fünfzehn Ziffern, die Prüfziffer muss stimmen'), pin: z.string().trim().max(10),
      from: zDate.nullable(), until: zDate.nullable(), classes: z.array(z.object({ nr: z.string().trim().min(1).max(12), name: z.string().trim().max(80), rate: z.number().min(0) })).max(30),
    }).refine((a) => !a.from || !a.until || a.from <= a.until, 'Das Ende liegt vor dem Beginn')).max(20).optional() }),
  /** What ends or changes the payroll as a whole, and has reports of its own. */
  events: z.array(z.object({ kind: z.enum(Object.keys(firmEvents) as [FirmEvent]), day: zDate })).max(20).default([]),
})
export type PayrollSettings = z.output<typeof zSettings>

const fallback: PayrollSettings = {
  companyNumber: '', sites: [], payerNumber: '', contact: '', phone: '', taxRhythm: 'month', u1: true, u1Refund: {}, insolvency: true, releasedOnly: false, levyInsurer: '', levyFund: null, before: [], partial: 'workdays', payDay: 0, contributions: 'actual', booking: true, yearSettlement: 'auto', canteen: { mode: 'open', price: 0, cost: 0, withheld: true, drinks: true }, instantReport: false, publicPay: { yearly: true, care: false, funds: [] }, officials: { fundName: '', fundMember: '', fundIban: '', rates: [] }, since: '', insurers: {}, taxAccount: { iban: '', debit: false },
  bg: { name: '', member: '', pin: '', classes: [] },
  events: [],
  construction: noConstruction,
}
/** The settings as they were in a month. */
export function settingsAt(s: PayrollSettings, month: string): PayrollSettings {
  const then = s.before.filter((b) => b.until >= month).sort((a, b) => a.until.localeCompare(b.until))[0]
  return then ? { ...s, ...then.values } : s
}
/** Municipalities take no part in U1 (§ 11 Abs. 1 Nr. 1 AAG) and the insolvency levy (§ 358 Abs. 1 SGB III). */
export const payrollSettings = (client: Client): PayrollSettings => clientSetting(client, 'payroll', client.legalForm === 'kommune' ? { ...fallback, u1: false, insolvency: false } : fallback)

export interface OwnWageType {
  nr: string
  /** Empty: the standard one. */
  data: string
  hidden: number
  history: string | null
}
/** What a wage type was up to a month; `data` as in the row. */
export type WageTypeHistory = { until: string; data: string }[]
/** The catalogue of a client: the standard one with its own additions and changes, today or as it was in a month. */
export function wageTypes(db: Db, clientId: number, month?: string): Map<string, WageType> {
  const all = new Map(standardWageTypes.map((w) => [w.nr, w]))
  for (const row of db.all<OwnWageType>('SELECT nr, data, hidden, history FROM wageTypes WHERE clientId = ?', [clientId])) {
    const then = month && row.history ? (JSON.parse(row.history) as WageTypeHistory).filter((h) => h.until >= month).sort((a, b) => a.until.localeCompare(b.until))[0] : undefined
    const data = then ? then.data : row.data
    if (data) all.set(row.nr, { ...(JSON.parse(data) as WageType), nr: row.nr, own: true })
  }
  return new Map([...all].sort(([a], [b]) => a.localeCompare(b)))
}

/** Minijobs and short jobs are reported to the Minijob-Zentrale, whatever the insurer. */
export const payTo = (e: Pick<EmployeeRecord, 'personGroup' | 'insurer'>): string | null => (e.personGroup === '109' || e.personGroup === '110' ? MINIJOB_CENTER : e.insurer)

/** Who takes the levies of a person: the insurer, or for members of the agricultural fund the one the firm has chosen. */
export function levyOffice(s: Pick<DatedSettings, 'levyInsurer'>, e: Pick<EmployeeRecord, 'personGroup' | 'insurer'>, month: string): InsurerRates | null {
  const own = ratesFor(e, month)
  return own?.farm ? insurerRates(s.levyInsurer || null, `${month}-01`) : own
}
/** The refund a firm has chosen for the U1 of an insurer. */
const chosenRefund = (s: Pick<DatedSettings, 'u1Refund'>, k: InsurerRates): number | undefined => s.u1Refund[k.pool ?? k.id] ?? s.u1Refund[k.id]
/** The U1 rate paid to an insurer; `s` as of the month, see `settingsAt`. A fund of the trade takes its place. */
export function levyRates(s: PayrollSettings, insurer: InsurerRates | null): { satz: number; erstattung: number } | null {
  if (!s.u1 || s.levyFund?.u1 || !insurer?.u1.length) return null
  return insurer.u1.find((r) => r.erstattung === chosenRefund(s, insurer)) ?? insurer.u1[0]!
}
/** Chosen refunds that an insurer does not offer, or that differ inside a pool. */
export function refundProblems(s: PayrollSettings, insurers: InsurerRates[]): string[] {
  if (!s.u1 || s.levyFund?.u1) return []
  const percents = (k: InsurerRates) => k.u1.map((r) => r.erstattung).sort((a, b) => a - b).map((n) => `${n.toLocaleString('de-DE')} %`).join(', ')
  const lost = insurers.flatMap((k) => {
    const chosen = chosenRefund(s, k)
    return chosen === undefined || k.u1.some((r) => r.erstattung === chosen) ? [] : [`${k.name} bietet in der Umlage U1 keine Erstattung von ${chosen.toLocaleString('de-DE')} % an (zur Wahl: ${percents(k) || 'keine'}). Bitte unter „Lohn-Einstellungen“ neu wählen.`]
  })
  const pool = insurers.filter((k) => k.pool && s.u1Refund[k.pool] === undefined)
  const apart = new Set(pool.map((k) => s.u1Refund[k.id])).size > 1
  return [...lost, ...(apart ? [`${pool.map((k) => k.name).join(' und ')} erstatten gemeinsam über den BKK-Landesverband Mitte. Für sie gilt ein Satz der Umlage U1, eingetragen sind verschiedene. Bitte unter „Lohn-Einstellungen“ wählen.`] : [])]
}
/** Zahlstellennummer on a day. */
export const payerAt = (s: PayrollSettings, day: string): string => [...(s.payerBefore ?? [])].sort((a, b) => a.until.localeCompare(b.until)).find((p) => day <= p.until)?.number ?? s.payerNumber
/** The yearly limit of the accident insurance: from the list of the DGUV, for other years what is entered; null: not known. The statutes may set more than twice the Bezugsgröße (§ 85 Abs. 2 SGB VII). */
export const accidentCap = (s: Pick<PayrollSettings, 'bg'>, year: number, office: string): Cents | null => {
  const official = (caps.years as Record<string, Record<string, number>>)[year]?.[office]
  return official ? official * 100 : ([...(s.bg.caps ?? [])].filter((c) => c.year <= year).sort((a, b) => b.year - a.year)[0]?.amount ?? null)
}
/** Every account with a carrier of the accident insurance, the usual one first. */
export function accidentAccounts(client: Client): AccidentAccount[] {
  const { bg, events } = payrollSettings(client)
  const { office, firm } = svFileSettings(client).accident
  const own: AccidentAccount = { name: bg.name, office: office.trim(), firm, pin: bg.pin, from: bg.from ?? null, until: bg.until ?? null, classes: bg.classes }
  const others = bg.others ?? []
  const day = events.filter((e) => e.kind === 'insolvency').map((e) => e.day).sort()[0]
  if (!day || (own.until && own.until < day)) return [own, ...others]
  // After an insolvency the firm goes on under a new Unternehmensnummer; as long as it is not entered, the place stays open.
  const next = others.some((a) => (a.from ?? '') <= day && (a.until ?? '9999-12-31') >= day) ? [] : [{ ...own, firm: '', pin: '', from: day, until: null }]
  return [{ ...own, until: addDays(day, -1) }, ...others, ...next]
}
export const ratesFor = (e: Pick<EmployeeRecord, 'personGroup' | 'insurer'>, month: string): InsurerRates | null => insurerRates(payTo(e), `${month}-01`)

/** What the files for the social security bodies need beside the data of the payroll. */
export interface SvFileSettings {
  /** Data of the firm to send to the Bundesagentur, while there is something to send. */
  firm: Pick<FirmNotice, 'reason' | 'date' | 'answers' | 'confirmed'> | null
  /** Legal form and Wirtschaftsunterklasse, see FirmNotice. */
  form: string
  branch: string
  /** Another address for letters. */
  post: PostAddress | null
  /** The insurers that may debit the contributions. */
  mandates: Mandate[]
  /** What the Bundesagentur knows from another program, by Betriebsnummer. */
  known: Record<string, FirmData>
  accident: { office: string; firm: string; institution: string }
  /** Where refunds go; without a choice to the account, and without one onto the contribution account. */
  bank: { iban: string; bic: string; holder: string; way?: RefundWay | undefined }
  /** Day from which new data of the firm hold, for the Bundesagentur and the accounts with the insurers. */
  payerChange: string | null
}
export function svFileSettings(client: Client): SvFileSettings {
  const s: SvFileSettings = clientSetting(client, 'svFiles', { firm: null, form: '', branch: '', post: null, mandates: [], known: {}, accident: { office: '', firm: '', institution: '' }, bank: { iban: '', bic: '', holder: '' }, payerChange: null })
  // Legal form and branch used to be part of the notice.
  const { form = '', branch = '' } = (s.firm ?? {}) as Partial<FirmNotice>
  return { ...s, form: s.form || form, branch: s.branch || branch }
}

import type { FirmNotice } from '../../../core/payroll/svXml.ts'
import { z } from 'zod'
import type { Cents } from '../../../core/money.ts'
import { noConstruction } from '../../../core/payroll/constructionRates.ts'
import { insurerRates, type InsurerRates, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import { type Canteen, canteenModes, type EmployeeRecord } from '../../../core/payroll/record.ts'
import { standardWageTypes, type WageType } from '../../../core/payroll/wagetypes.ts'
import type { Db } from '../../db.ts'
import { type Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { zConstructionSettings } from './constructionSettings.ts'

const zRate = z.number().min(0).max(100)
export const zSettings = z.object({
  /** Betriebsnummer from the Bundesagentur, eight digits. */
  companyNumber: z.string().trim().regex(/^(\d{8})?$/, 'Die Betriebsnummer hat acht Ziffern'),
  /** Zahlstellennummer from the ITSG, for company pensions (§ 202 Abs. 3 SGB V). */
  payerNumber: z.string().trim().regex(/^(10[678]\d{5})?$/, 'Die Zahlstellennummer hat acht Ziffern und beginnt mit 106, 107 oder 108').default(''),
  contact: z.string().trim().max(80),
  phone: z.string().trim().max(40),
  taxRhythm: z.enum(['month', 'quarter', 'year']),
  /** Continued pay insurance U1: only up to 30 employees. */
  u1: z.boolean(),
  /** Chosen refund in percent per insurer; the general rate when missing. */
  u1Refund: z.record(z.string(), z.number()),
  insolvency: z.boolean(),
  /** How a monthly pay is cut for days without pay. */
  partial: z.enum(['workdays', 'calendar', 'thirty']),
  /** Payday: last bank day of the month, or a day of the following month. */
  payDay: z.number().int().min(0).max(28),
  /** previous: contributions are first reported as in the month before (§ 23 Abs. 1 Satz 3 SGB IV). */
  contributions: z.enum(['actual', 'previous']),
  /** Post locked runs into the ledger. */
  booking: z.boolean(),
  /** Lohnsteuer-Jahresausgleich in December; auto: from ten people on, as the law says. */
  yearSettlement: z.enum(['auto', 'always', 'never']),
  /** Meals at work, wage type 3040. */
  canteen: z.object({ mode: z.enum(Object.keys(canteenModes) as [Canteen['mode']]), price: z.number().int().min(0), cost: z.number().int().min(0), withheld: z.boolean(), drinks: z.boolean() }),
  /** Pay around the tables of the public service. */
  publicPay: z.object({
    /** Jahressonderzahlung by itself; `care`: hospitals and care homes (§ 52a BT-B). */
    yearly: z.boolean(), care: z.boolean(),
    fund: z.enum(['none', 'vbl-west', 'vbl-ost', 'own']), fundName: z.string().trim().max(80), fundMember: z.string().trim().max(40), fundIban: z.string().trim().max(34),
    /** Rates of another fund in percent, with the month they apply from. */
    rates: z.array(z.object({ from: z.string().regex(/^\d{4}-\d\d$/, 'Monat prüfen'), levy: zRate, levyOwn: zRate, capital: zRate, capitalOwn: zRate, restructuring: zRate })).max(40),
    /** Levy the employer taxes at 20 percent, at most, per month. */
    flatMonth: z.number().int().min(0).max(146_00),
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
    caps: z.array(z.object({ year: z.int().min(2000).max(2100), amount: z.int().min(0) })).max(20).optional() }),
})
export type PayrollSettings = z.output<typeof zSettings>

const fallback: PayrollSettings = {
  companyNumber: '', payerNumber: '', contact: '', phone: '', taxRhythm: 'month', u1: true, u1Refund: {}, insolvency: true, partial: 'workdays', payDay: 0, contributions: 'actual', booking: true, yearSettlement: 'auto', canteen: { mode: 'open', price: 0, cost: 0, withheld: true, drinks: true }, instantReport: false, publicPay: { yearly: true, care: false, fund: 'none', fundName: '', fundMember: '', fundIban: '', rates: [], flatMonth: 89_48 }, officials: { fundName: '', fundMember: '', fundIban: '', rates: [] }, since: '', insurers: {}, taxAccount: { iban: '', debit: false },
  bg: { name: '', member: '', pin: '', classes: [] },
  construction: noConstruction,
}
/** Municipalities take no part in U1 (§ 11 Abs. 1 Nr. 1 AAG) and the insolvency levy (§ 358 Abs. 1 SGB III). */
export const payrollSettings = (client: Client): PayrollSettings => clientSetting(client, 'payroll', client.legalForm === 'kommune' ? { ...fallback, u1: false, insolvency: false } : fallback)

export interface OwnWageType {
  nr: string
  data: string
  hidden: number
}
/** The catalogue of a client: the standard one with its own additions and changes. */
export function wageTypes(db: Db, clientId: number): Map<string, WageType> {
  const all = new Map(standardWageTypes.map((w) => [w.nr, w]))
  for (const row of db.all<OwnWageType>('SELECT nr, data, hidden FROM wageTypes WHERE clientId = ?', [clientId])) all.set(row.nr, { ...(JSON.parse(row.data) as WageType), nr: row.nr, own: true })
  return new Map([...all].sort(([a], [b]) => a.localeCompare(b)))
}

/** Minijobs and short jobs are reported to the Minijob-Zentrale, whatever the insurer. */
export const payTo = (e: Pick<EmployeeRecord, 'personGroup' | 'insurer'>): string | null => (e.personGroup === '109' || e.personGroup === '110' ? MINIJOB_CENTER : e.insurer)

export function levyRates(s: PayrollSettings, insurer: InsurerRates | null): { satz: number; erstattung: number } | null {
  if (!s.u1 || !insurer?.u1.length) return null
  return insurer.u1.find((r) => r.erstattung === s.u1Refund[insurer.id]) ?? insurer.u1[0]!
}
/** The statutes may set more than twice the Bezugsgröße (§ 85 Abs. 2 SGB VII); null: not entered. */
export const accidentCap = (s: PayrollSettings, year: number): Cents | null => [...(s.bg.caps ?? [])].filter((c) => c.year <= year).sort((a, b) => b.year - a.year)[0]?.amount ?? null
export const ratesFor = (e: Pick<EmployeeRecord, 'personGroup' | 'insurer'>, month: string): InsurerRates | null => insurerRates(payTo(e), `${month}-01`)

/** What the files for the social security bodies need beside the data of the payroll. */
export interface SvFileSettings {
  /** Data of the firm to send to the Bundesagentur, while there is something to send. */
  firm: FirmNotice | null
  /** Absendernummer of the DVKA for exception agreements; it is not in any published list. */
  dvka: string
  accident: { office: string; firm: string; institution: string }
  /** Where refunds go; without an account they are credited to the contribution account. */
  bank: { iban: string; bic: string; holder: string }
  /** Day from which new data of the payer hold, for the change of its accounts with the insurers. */
  payerChange: string | null
}
export const svFileSettings = (client: Client): SvFileSettings => clientSetting(client, 'svFiles', { firm: null, dvka: '', accident: { office: '', firm: '', institution: '' }, bank: { iban: '', bic: '', holder: '' }, payerChange: null })

import { addDays, addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { editionOf, type FeeClient, type Figures, type PlannedService, defaultServices, valueOf } from '../../../core/practice/fee.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { getSetting } from '../system/settings.ts'
import { standingOf } from '../taxes/bodyTax.ts'
import { formIn, taxedAs } from '../taxes/formChange.ts'
import { averageRates, ownIncome, paysTradeTax } from '../taxes/incomeKind.ts'
import { gewstForYear } from '../taxes/service.ts'
import { mustAssess } from '../taxes/soleFest.ts'
import type { EngagementRow } from './engagements.ts'

export interface FeeSettings {
  pattern: string
  creditPattern: string
  termDays: number
  /** The firm as its own client: invoices are booked there. */
  ownClientId: number | null
  /** Tax rate of the firm; 0 for small businesses (§ 19 UStG). */
  vatRate: number
  intro: string
  closing: string
  creditorId: string
  /** Interest from the second reminder on. */
  interest: boolean
}
export const feeSettings = (db: Db): FeeSettings => ({
  pattern: '{JJJJ}-{NNNN}', creditPattern: 'K{JJJJ}-{NNNN}', termDays: 14, ownClientId: null, vatRate: 19, interest: false, creditorId: '',
  intro: 'für unsere Tätigkeit erlauben wir uns zu berechnen:', closing: 'Vielen Dank für Ihr Vertrauen.', ...getSetting<Partial<FeeSettings>>(db, 'practice.fees', {}),
})

/** How one client is billed. */
export interface ClientFees {
  payment: 'transfer' | 'debit'
  mandateRef: string
  mandateDate: string | null
  termDays: number | null
  /** E-mail for invoices, when not the general one. */
  email: string
  format: 'pdf' | 'zugferd' | 'xrechnung'
  /** Leitweg-ID or the client's reference. */
  reference: string
  dunningBlocked: boolean
  /** Private person: five points of interest instead of nine. */
  consumer: boolean
}
export const clientFees = (c: Client): ClientFees =>
  clientSetting<ClientFees>(c, 'practice.fees', { payment: 'transfer', mandateRef: '', mandateDate: null, termDays: null, email: '', format: c.legalForm === 'privat' ? 'pdf' : 'zugferd', reference: '', dunningBlocked: false, consumer: c.legalForm === 'privat' })

/** The duties of a client in one year as the tax module decides them. */
export function feeClient(db: Db, client: Client, year: number): FeeClient {
  const then = formIn(db, client, year)
  const c = taxedAs(db, client, year)
  const duties = taxDuties[c.legalForm]
  // § 25 Abs. 1 Nr. 3 Satz 2 GewStDV: clubs, foundations and exempt companies file only for a business that earned more than 5,000 euros.
  const earned = () => (gewstForYear(db, c.id, year) ?? gewstForYear(db, c.id, year - 1))?.tradeIncome ?? 0
  return {
    legalForm: then.legalForm, profitMethod: c.profitMethod, vatMethod: c.vatMethod, tradeTaxRate: c.tradeTaxRate, option: duties.income === 'kst' && taxDuties[then.legalForm].income === 'fest',
    income: ownIncome(db, c)?.kind ?? null, tradeTax: duties.trade === 'business' || (duties.income === 'kst' && standingOf(db, c, year).status === 'charity') ? earned() > 500_000 : paysTradeTax(db, c), flat: averageRates(db, c), assessed: mustAssess(db, c),
  }
}

export const servicesOf = (db: Db, e: Pick<EngagementRow, 'kind' | 'year'> & { services: string }, c: Client): PlannedService[] => {
  const own = readRow(`Leistungen eines Auftrags ${e.year}`, e, (r) => json<PlannedService[]>(r.services, []))
  return own.length ? own : defaultServices(e.kind, feeClient(db, c, e.year))
}

/** Day that decides the version of the StBVV: the order itself, or the first day of the work when nobody entered it. */
export const orderedOf = (e: Pick<EngagementRow, 'ordered' | 'start' | 'year'>): string => e.ordered ?? e.start ?? `${e.year}-01-01`
/** Gegenstandswert of a fee: as agreed, otherwise from the figures of the client. */
export const autoValue = (service: string, f: Figures, ordered: string, month?: string | null): number | null => valueOf(service, f, editionOf(ordered, month))

/** Months of a monthly engagement up to a month, that no invoice has yet. */
export function openMonths(db: Db, e: EngagementRow, until: string): string[] {
  const billed = new Set(db.all<{ period: string }>("SELECT l.period FROM feeLines l JOIN feeInvoices i ON i.id = l.invoiceId WHERE l.engagementId = ? AND l.period IS NOT NULL AND i.kind = 'invoice' AND i.cancelledBy IS NULL", [e.id]).map((r) => r.period))
  const months: string[] = []
  const last = [until, (e.due ?? `${e.year}-12-31`).slice(0, 7)].sort()[0]!
  for (let m = `${(e.start ?? `${e.year}-01-01`).slice(0, 7)}-01`; m.slice(0, 7) <= last; m = addMonths(m, 1)) if (!billed.has(m.slice(0, 7))) months.push(m.slice(0, 7))
  return months
}

export const isBilled = (db: Db, engagementId: number, service: string | null = null): boolean => db.value("SELECT l.id FROM feeLines l JOIN feeInvoices i ON i.id = l.invoiceId WHERE l.engagementId = $e AND l.kind IN ('stbvv','flat') AND ($s IS NULL OR l.service = $s) AND i.kind = 'invoice' AND i.cancelledBy IS NULL LIMIT 1", { e: engagementId, s: service }) !== null
/**
 * SQL condition: billable time in `w` with its engagement in `e` that no invoice covers yet. Hours are marked one by one; a fee covers
 * the work of its whole engagement, a monthly fee what was done until the end of the following month.
 */
export const wipSql = `w.billable = 1 AND w.invoiceId IS NULL AND (e.id IS NULL OR e.billing = 'hours' OR (e.billing <> 'none' AND NOT EXISTS (
  SELECT 1 FROM feeLines l JOIN feeInvoices i ON i.id = l.invoiceId WHERE l.engagementId = e.id AND l.kind IN ('stbvv','flat') AND i.kind = 'invoice' AND i.cancelledBy IS NULL
  AND (l.period IS NULL OR substr(date(l.period || '-01', '+1 month'), 1, 7) >= substr(w.date, 1, 7)))))`
export const lastMonth = (): string => addDays(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
export const monthSpan = (months: string[]): [string, string] => [`${months[0]}-01`, endOfMonth(`${months.at(-1)}-01`)]

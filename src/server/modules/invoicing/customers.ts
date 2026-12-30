import { z } from 'zod'
import { compactNumber, isIban, isVatId } from '../../../core/checks.ts'
import { type TaxCase, taxCases } from '../../../core/einvoice/sales.ts'
import { isEmail } from '../../../core/einvoice/ids.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, zCents, zId } from '../../module.ts'
import { type Partner, savePartner } from '../ledger/service.ts'
import { creditLimits, setCreditLimit } from '../opos/service.ts'
import type { Means } from './docs.ts'
import type { Language, OutputFormat } from './settings.ts'

export interface Delivery {
  name?: string
  street?: string
  zip?: string
  city?: string
}
export interface Customer extends Pick<Partner, 'id' | 'account' | 'name' | 'contact' | 'street' | 'zip' | 'city' | 'country' | 'email' | 'phone' | 'vatId' | 'customerNumber' | 'termDays' | 'discountDays' | 'discountPercent' | 'iban' | 'bic' | 'mandateRef' | 'mandateDate' | 'notes'> {
  priceListId: number | null
  /** Discount on every invoice; the one of the partner is the cash discount. */
  rebate: number | null
  language: Language | null
  format: OutputFormat | null
  buyerReference: string | null
  taxCase: TaxCase | null
  paymentMeans: Means | null
  delivery: Delivery
  /** Net turnover of the last twelve months. */
  turnover: number
  creditLimit: number | null
  /** What the customer owes now; only known for customers with a credit limit. */
  owes: number | null
}
const short = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zCustomer = z.object({
  name: z.string().trim().min(1, 'Der Name fehlt').max(120), contact: short(120), street: short(120), zip: short(12), city: short(80), country: z.string().length(2).default('DE'), email: short(120), phone: short(40), vatId: short(20),
  customerNumber: short(40), termDays: z.number().int().min(0).max(365).nullable().default(null), discountDays: z.number().int().min(0).max(365).nullable().default(null), discountPercent: z.number().min(0).max(50).nullable().default(null),
  iban: short(40), bic: short(11), mandateRef: short(35), mandateDate: z.string().nullable().default(null), notes: short(4000),
  priceListId: zId.nullable().default(null), rebate: z.number().min(0).max(100).nullable().default(null), language: z.enum(['de', 'en']).nullable().default(null), format: z.enum(['zugferd', 'xrechnung', 'pdf']).nullable().default(null),
  buyerReference: short(100), taxCase: z.enum(Object.keys(taxCases) as [TaxCase]).nullable().default(null), paymentMeans: z.enum(['transfer', 'debit', 'cash', 'card', 'online', 'none']).nullable().default(null),
  delivery: z.object({ name: z.string().max(120), street: z.string().max(120), zip: z.string().max(12), city: z.string().max(80) }).partial().default({}),
  /** Left as it is when missing. */
  creditLimit: zCents.nonnegative().nullable().optional(),
})
export type CustomerInput = z.infer<typeof zCustomer>

export function customers(db: Db, clientId: number, since: string): Customer[] {
  const limits = creditLimits(db, clientId)
  return db.all<Omit<Customer, 'delivery' | 'creditLimit' | 'owes'> & { delivery: string | null }>(
    `SELECT p.id, p.account, p.name, p.contact, p.street, p.zip, p.city, p.country, p.email, p.phone, p.vatId, p.customerNumber, p.termDays, p.discountDays, p.discountPercent, p.iban, p.bic, p.mandateRef, p.mandateDate, p.notes,
       c.priceListId, c.discountPercent AS rebate, c.language, c.format, c.buyerReference, c.taxCase, c.paymentMeans, c.delivery,
       COALESCE((SELECT SUM(CASE d.kind WHEN 'credit' THEN -d.netEuro ELSE d.netEuro END) FROM salesDocs d WHERE d.partnerId = p.id AND d.kind IN ('invoice','final','credit','cancel') AND d.status IN ('final','cancelled') AND d.date >= ?), 0) AS turnover
     FROM partners p LEFT JOIN salesCustomers c ON c.partnerId = p.id WHERE p.clientId = ? AND p.kind = 'customer' ORDER BY p.name COLLATE NOCASE`, [since, clientId],
  ).map((row) => ({ ...row, delivery: json<Delivery>(row.delivery, {}), creditLimit: limits.get(row.account)?.limit ?? null, owes: limits.get(row.account)?.open ?? null }))
}

export function saveCustomer(db: Db, client: Client, input: CustomerInput, id?: number): number {
  if (id && !db.value("SELECT id FROM partners WHERE id = ? AND clientId = ? AND kind = 'customer'", [id, client.id])) throw new AppError('Diesen Kunden gibt es nicht.')
  const { priceListId, rebate, language, format, buyerReference, taxCase, paymentMeans, delivery, creditLimit, ...partner } = input
  if (partner.email && !isEmail(partner.email)) throw new AppError('Die E-Mail-Adresse stimmt nicht.', 'email')
  if (partner.iban && !isIban(partner.iban)) throw new AppError('Die IBAN stimmt nicht.', 'iban')
  if (partner.vatId && /^[A-Z]{2}/i.test(partner.vatId) && !isVatId(partner.vatId) && !/^CH/i.test(partner.vatId)) throw new AppError('Die USt-IdNr. stimmt nicht.', 'vatId')
  if (priceListId && !db.value('SELECT id FROM priceLists WHERE id = ? AND clientId = ?', [priceListId, client.id])) throw new AppError('Diese Preisliste gibt es nicht.', 'priceListId')
  const partnerId = savePartner(db, client, { ...partner, iban: partner.iban && compactNumber(partner.iban), vatId: partner.vatId && compactNumber(partner.vatId), kind: 'customer' }, id)
  db.run('DELETE FROM salesCustomers WHERE partnerId = ?', [partnerId])
  db.insert('salesCustomers', { partnerId, clientId: client.id, priceListId, discountPercent: rebate, language, format, buyerReference, taxCase, paymentMeans, delivery: JSON.stringify(delivery) })
  if (creditLimit !== undefined) setCreditLimit(db, client.id, db.value<string>('SELECT account FROM partners WHERE id = ?', [partnerId])!, creditLimit)
  return partnerId
}

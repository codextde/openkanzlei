import { z } from 'zod'
import { discountRate, type ProvisionYear, provisionYear, termInYears } from '../../../../core/closing/provisions.ts'
import { addDays } from '../../../../core/dates.ts'
import type { Cents } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, zCents, zDate } from '../../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../../clients/index.ts'
import { type AccountKey, closingAccount } from './accounts.ts'
import { balanceWithout, type Draft, type Helper } from './frame.ts'

/**
 * What a kind of provision usually looks like. Keeping records is a duty that is being met from the first day, so there is
 * no term to discount for tax (§ 6 Abs. 1 Nr. 3a Buchst. e Satz 2 EStG, OFD Niedersachsen 05.10.2015, S 2137-106).
 */
export const provisionKinds: Record<string, { label: string; account: AccountKey; expense: AccountKey; yearly: boolean; taxRule: 'same' | 'discount' | 'none' }> = {
  accounts: { label: 'Abschluss und Steuererklärungen', account: 'provisionAccounts', expense: 'accountsCost', yearly: true, taxRule: 'same' },
  holidays: { label: 'Urlaub und Überstunden', account: 'provisionHolidays', expense: 'staffCost', yearly: true, taxRule: 'same' },
  staff: { label: 'Tantiemen und Personalkosten', account: 'provisionStaff', expense: 'staffCost', yearly: true, taxRule: 'same' },
  archive: { label: 'Aufbewahrung von Unterlagen', account: 'provisionArchive', expense: 'otherCost', yearly: false, taxRule: 'same' },
  warranty: { label: 'Gewährleistung', account: 'provisionWarranty', expense: 'warrantyCost', yearly: false, taxRule: 'same' },
  lawsuit: { label: 'Prozesskosten', account: 'provisionOther', expense: 'legalCost', yearly: false, taxRule: 'same' },
  onerous: { label: 'Drohende Verluste aus schwebenden Geschäften', account: 'provisionOther', expense: 'otherCost', yearly: false, taxRule: 'none' },
  invoices: { label: 'Ausstehende Rechnungen', account: 'provisionOther', expense: 'otherCost', yearly: true, taxRule: 'same' },
  other: { label: 'Sonstige', account: 'provisionOther', expense: 'otherCost', yearly: false, taxRule: 'same' },
}

const zAccount = z.string().regex(/^\d{4,8}$/, 'Konto fehlt')
export const zProvision = z.object({
  name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120), kind: z.enum(Object.keys(provisionKinds) as [string, ...string[]]), account: zAccount, expenseAccount: zAccount,
  yearly: z.boolean(), taxRule: z.enum(['same', 'discount', 'none']), note: z.string().trim().max(500).nullable().default(null),
})
export const zProvisionYear = z.object({
  opening: zCents.nonnegative().default(0), used: zCents.nonnegative().default(0), usedBooked: z.boolean().default(false), need: zCents.nonnegative(), due: zDate.nullable().default(null), rate: z.number().min(0).max(15).nullable().default(null), note: z.string().trim().max(500).nullable().default(null),
})
type YearInput = z.output<typeof zProvisionYear>

export interface ProvisionLine extends z.output<typeof zProvision>, ProvisionYear {
  id: number
  input: YearInput
  /** Rate the Bundesbank publishes for the term, when the provision is discounted. */
  suggestedRate: number | null
  openingTax: Cents
}

const yearRow = (db: Db, id: number, fy: FiscalYear | null) => {
  const row = fy && db.one<Omit<YearInput, 'usedBooked'> & { usedBooked: number }>('SELECT * FROM closingProvisionYears WHERE provisionId = ? AND fiscalYearId = ?', [id, fy.id])
  return row ? { ...row, usedBooked: Boolean(row.usedBooked) } : null
}

/** Schedule of provisions of a year; the opening amount is what last year ended with. */
export function provisionLines(db: Db, fy: FiscalYear): ProvisionLine[] {
  const before = fiscalYearAt(db, fy.clientId, addDays(fy.start, -1))
  const list = db.all<Omit<z.output<typeof zProvision>, 'yearly'> & { id: number; yearly: number }>('SELECT * FROM closingProvisions WHERE clientId = ? ORDER BY account, id', [fy.clientId])
  const last = new Map(before && db.value('SELECT 1 FROM closingProvisionYears y JOIN closingProvisions p ON p.id = y.provisionId WHERE p.clientId = ? AND y.fiscalYearId = ? LIMIT 1', [fy.clientId, before.id]) ? provisionLines(db, before).map((l) => [l.id, l]) : [])
  return list.flatMap((p) => {
    const row = yearRow(db, p.id, fy)
    const previous = last.get(p.id)
    if (!row && !previous?.closing) return []
    const input: YearInput = row ?? { opening: 0, used: 0, usedBooked: false, need: previous!.input.need, due: previous!.input.due, rate: null, note: null }
    const opening = previous ? previous.closing : input.opening
    const provision = { ...p, yearly: Boolean(p.yearly) }
    const result = provisionYear({ start: addDays(fy.start, -1), end: fy.end, opening, used: input.used, need: input.need, due: input.due, rate: input.rate, previous: previous ? { need: previous.input.need, rate: previous.rate, due: previous.input.due } : null, yearly: provision.yearly, tax: provision.taxRule })
    if (!row && !result.opening && !result.closing) return []
    const years = input.due ? termInYears(fy.end, input.due) : 0
    return [{ ...provision, ...result, input: { ...input, opening }, suggestedRate: years > 1 ? discountRate(fy.end, years).rate : null, openingTax: previous?.tax ?? opening }]
  })
}

export function saveProvision(db: Db, fy: FiscalYear, input: z.output<typeof zProvision>, year: YearInput, id?: number): number {
  return db.tx(() => {
    if (id && !db.value('SELECT id FROM closingProvisions WHERE id = ? AND clientId = ?', [id, fy.clientId])) throw new AppError('Diese Rückstellung gibt es nicht.')
    if (id) db.update('closingProvisions', id, input)
    const provisionId = id ?? db.insert('closingProvisions', { ...input, clientId: fy.clientId })
    db.run('DELETE FROM closingProvisionYears WHERE provisionId = ? AND fiscalYearId = ?', [provisionId, fy.id])
    db.insert('closingProvisionYears', { ...year, provisionId, fiscalYearId: fy.id })
    return provisionId
  })
}

export const provisionHelper: Helper<Record<string, never>> = {
  title: 'Rückstellungen', law: '§§ 249, 253 HGB', applies: (c) => c.profitMethod === 'bilanz', input: z.object({}),
  plan(s) {
    const lines = provisionLines(s.db, s.fy)
    const released = closingAccount(s.client, s.chart, 'provisionReleased')
    const interest = closingAccount(s.client, s.chart, 'provisionInterest')
    const discount = closingAccount(s.client, s.chart, 'provisionDiscount')
    const drafts = lines.flatMap((l): Draft[] => {
      const entry = (key: string, debit: string, credit: string, amount: Cents, text: string, book?: 'tax'): Draft => ({ key: `${l.id}:${key}`, debit, credit, amount, text: `${text} ${l.name}`, book })
      return [
        entry('used', l.account, l.expenseAccount, l.input.usedBooked ? 0 : l.used, 'Verbrauch'),
        entry('released', l.account, released, l.released, 'Auflösung'),
        entry('added', l.expenseAccount, l.account, l.added, 'Zuführung'),
        entry('interest', interest, l.account, l.interest, 'Aufzinsung'),
        entry('discount', l.account, discount, l.discount, 'Abzinsung'),
        entry('tax', l.expenseAccount, l.account, l.tax - l.closing - (l.openingTax - l.opening), 'Steuerlicher Wert', 'tax'),
      ]
    })
    const notes: string[] = []
    const accounts = new Set(lines.map((l) => l.account))
    for (const nr of accounts) {
      const planned = lines.filter((l) => l.account === nr).reduce((total, l) => total + l.opening - (l.input.usedBooked ? l.used : 0), 0)
      const other = -balanceWithout(s, 'provisions', nr)
      if (other !== planned) notes.push(`Auf Konto ${nr} stehen ohne die Abschlussbuchungen andere Beträge als im Rückstellungsspiegel. Bitte Anfangsbestand und Verbrauch prüfen.`)
    }
    return { steps: [], drafts, notes }
  },
}

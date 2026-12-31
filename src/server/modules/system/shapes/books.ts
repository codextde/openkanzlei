import { z } from 'zod'
import type { PropertyInput } from '../../../../core/assets/priceSplit.ts'
import { revisions } from '../../../../core/closing/ebilanz/master.ts'
import type { Abroad } from '../../../../core/bank/abroad.ts'
import type { CarTerms } from '../../../../core/closing/partnerCar.ts'
import { type ChartProps, kindNames } from '../../../../core/ledger/chartTable.ts'
import type { Account } from '../../../../core/ledger/types.ts'
import { columnKinds, type CustomDefinition } from '../../../../core/reports/custom.ts'
import { slideKinds, type SlidePlan } from '../../../../core/reports/talk.ts'
import { defaultLimits, type Finding } from '../../../../core/reports/warnings.ts'
import { type VatCode, vatRules } from '../../../../core/vat/codes.ts'
import { zTerms } from '../../assets/leases.ts'
import { zLoanTerms } from '../../assets/loans.ts'
import { type Asset, type AssetEventRow, bookNames, zPlans } from '../../assets/types.ts'
import type { TransactionRow } from '../../bank/proposals.ts'
import type { PaymentItem } from '../../bank/service.ts'
import type { LineTemplate } from '../../booking/recurring.ts'
import type { YearChoices } from '../../closing/ebilanz.ts'
import type { NoteAnswers } from '../../closing/facts.ts'
import type { PublicityFacts } from '../../closing/publicity.ts'
import type { Declaration } from '../../closing/records.ts'
import { partNames, type ReportSettings } from '../../closing/reportParts.ts'
import type { TermInput } from '../../closing/schedules.ts'
import type { SizeInput } from '../../closing/size.ts'
import { type DocData, paymentStates } from '../../documents/store.ts'
import { type DocumentType, fieldKinds } from '../../documents/types.ts'
import type { Problem } from '../../elster/problems.ts'
import { documentKinds } from '../../files/service.ts'
import { zScheme } from '../../reports/schemes.ts'
import type { OssFigures } from '../../vat/oss.ts'
import type { ZmFigures } from '../../vat/zm.ts'
import { any, by, cents, day, ids, is, keysOf, num, text, words, yes, type Shapes } from './shape.ts'

const source = z.enum(['client', 'text', 'sum', 'xml', 'person', 'ocr', 'ai', 'master'])
const found = <T extends z.ZodType>(value: T) => z.object({ value, sure: num, from: source, place: z.object({ page: num, box: z.tuple([num, num, num, num]) }).optional(), before: value.nullable().optional() }).optional()
const cells = z.array(z.record(text, z.union([text, num]).nullable())).optional()

/** The books: accounts, documents, bank, assets, VAT, the year-end and reports. */
export const books = {
  'ownChartAccounts.props': is<ChartProps>()(z.object({
    eur: text.optional(), hgb: text.optional(), cash: yes.optional(), asset: yes.optional(), bank: yes.optional(), bwa: text.optional(), hgbAlt: text.optional(), openItem: yes.optional(),
    kind: keysOf(kindNames).optional(), auto: keysOf(vatRules).nullable().optional(),
  })),
  'documentTypes.fields': is<DocumentType['fields']>()(z.array(z.object({ key: text, label: text, type: keysOf(fieldKinds), required: yes, options: z.array(text) }))),
  'bwaSchemes.definition': zScheme,
  'accountOverrides.props': is<Partial<Omit<Account, 'auto'>> & { auto?: VatCode | null }>()(z.object({
    asset: yes.optional(), bwa: text.optional(), hgb: text.optional(), gewst: text.optional(), nonDeductible: num.optional(), ustva: text.optional(), ustvaInfo: text.optional(), hgbAlt: text.optional(),
    hgbLegal: z.record(text, text).optional(), eur: text.optional(), openItem: yes.optional(), rlz: text.optional(), bank: yes.optional(), cash: yes.optional(), afa: text.optional(), nr: text.optional(),
    name: text.optional(), kind: z.enum(['asset', 'liability', 'equity', 'tax_in', 'tax_out', 'expense', 'stat', 'revenue', 'carry', 'customer', 'supplier']).optional(), own: yes.optional(), like: text.optional(),
    does: z.array(text).optional(), filled: yes.optional(), partnerId: num.optional(), auto: keysOf(vatRules).nullable().optional(),
  })),
  'documents.data': is<DocData>()(z.object({
    reading: z.object({
      source: z.enum(['none', 'text', 'xml', 'ocr', 'ai']), kind: keysOf(documentKinds), unclear: z.enum(['issuer', 'credit']).optional(), credit: yes, partnerId: num.nullable(),
      fields: z.object({
        partner: found(text), street: found(text), zip: found(text), city: found(text), country: found(text), vatId: found(text), taxNumber: found(text), iban: found(text), bic: found(text),
        buyer: found(text), buyerVatId: found(text), number: found(text), date: found(text), serviceDate: found(text), serviceEnd: found(text), dueDate: found(text), net: found(num), tax: found(num),
        gross: found(num), currency: found(text), orderNumber: found(text), customerNumber: found(text), email: found(text),
      }),
      taxes: z.array(z.object({ category: text, rate: num, net: cents, tax: cents })), lines: z.array(z.object({ text: text, net: cents, category: text, rate: num })),
      skonto: z.object({ days: num, percent: num }).nullable(), paid: z.enum(['cash', 'debit', 'card']).nullable(), messages: z.array(z.object({ level: z.enum(['error', 'warning']), text: text, law: text.optional() })),
      pages: num, profile: text.optional(),
    }).optional(),
    autoKind: yes.optional(), mail: z.object({ from: text, subject: text, date: text }).optional(), error: text.optional(),
    payment: z.object({ state: keysOf(paymentStates), date: text.nullable(), by: z.enum(['client', 'firm']) }).optional(),
    suggestion: z.object({ accounts: z.array(text), note: text.nullable(), by: num.nullable(), at: text }).optional(), handedOver: z.object({ by: num.nullable(), at: text }).optional(), touched: yes.optional(),
  })),
  'bookingTemplates.entry': is<Partial<LineTemplate>>()(z.object({
    vatId: text.nullable().optional(), country: text.nullable().optional(), amount: cents.optional(), currency: text.nullable().optional(), text: text.nullable().optional(), serviceDate: text.nullable().optional(),
    dueDate: text.nullable().optional(), fxAmount: cents.nullable().optional(), fxRate: num.nullable().optional(), side: z.enum(['S', 'H']).optional(), account: text.optional(), contra: text.optional(),
    taxKey: text.nullable().optional(), doc1: text.nullable().optional(), doc2: text.nullable().optional(), discount: cents.nullable().optional(), cost1: text.nullable().optional(), cost2: text.nullable().optional(),
    quantity: num.nullable().optional(), vatRate: num.nullable().optional(), vatBase: cents.nullable().optional(), book: z.enum(['hgb', 'tax', 'all', 'calc']).optional(),
    phase: z.enum(['open', 'run', 'close']).optional(),
  })),
  'recurring.entry': is<LineTemplate>()(z.object({
    vatId: text.nullable().optional(), country: text.nullable().optional(), amount: cents, currency: text.nullable().optional(), text: text.nullable().optional(), serviceDate: text.nullable().optional(),
    dueDate: text.nullable().optional(), fxAmount: cents.nullable().optional(), fxRate: num.nullable().optional(), side: z.enum(['S', 'H']), account: text, contra: text, taxKey: text.nullable().optional(),
    doc1: text.nullable().optional(), doc2: text.nullable().optional(), discount: cents.nullable().optional(), cost1: text.nullable().optional(), cost2: text.nullable().optional(), quantity: num.nullable().optional(),
    vatRate: num.nullable().optional(), vatBase: cents.nullable().optional(), book: z.enum(['hgb', 'tax', 'all', 'calc']).optional(), phase: z.enum(['open', 'run', 'close']).optional(),
  })),
  'recurring.amounts': z.record(text, cents),
  'recurring.skipped': words,
  'approvalSteps.people': ids,
  'documentRunSteps.people': ids,
  'documentRunSteps.groups': ids,
  'bankPayments.items': is<PaymentItem[]>()(z.array(z.object({ entryId: num, amount: num, discount: num, doc1: text.nullable(), fx: num.optional() }))),
  'bankPayments.abroad': is<Abroad>()(z.object({ charges: z.enum(['SHA', 'OUR', 'BEN']), street: text, zip: text, city: text, country: text, bank: z.object({ name: text, city: text, country: text }).nullable() })),
  'bankTransactions.parts': is<TransactionRow['parts']>()(z.array(z.object({ amount: cents, name: text.nullable(), iban: text.nullable(), text: text, endToEndId: text.nullable() }))),
  'assetEvents.data': is<AssetEventRow['data']>()(z.object({
    from: text.optional(), to: text.optional(), value: cents.optional(), books: z.array(keysOf(bookNames)).optional(), free: yes.optional(), monthsLeft: num.optional(), component: text.optional(),
    before: z.object({ cost1: text.nullable().optional(), cost2: text.nullable().optional(), location: text.nullable().optional() }).optional(),
    after: z.object({ cost1: text.nullable().optional(), cost2: text.nullable().optional(), location: text.nullable().optional() }).optional(), childId: num.optional(), net: cents.optional(), reserveId: num.optional(),
    copyOf: num.optional(),
  })),
  'assetEvents.entryIds': ids,
  'assetGrants.entryIds': ids,
  'assetPriceSplits.input': is<PropertyInput>()(z.object({
    method: z.enum(['cost', 'comparison', 'income']), price: cents, contract: day, built: num, area: num, land: z.array(z.object({ area: num, value: cents })), share: z.tuple([num, num]), totalLife: num,
    remainingLife: num.nullable(), comparison: z.object({ perMetre: cents, extras: cents }).nullable(),
    income: z.object({ rent: cents, units: num, condominium: yes, business: yes, garages: num, interest: num }).nullable(),
    cost: z.object({ perMetre: cents, conversion: num, outdoor: num, index: num, regional: num, market: num, extras: cents }).nullable(),
  })),
  'assetReserveUses.entryIds': ids,
  'assetReserves.entryIds': ids,
  'assets.costSplit': is<Asset['costSplit']>()(z.array(z.object({ cost1: text, share: num }))),
  'assets.plans': zPlans,
  'leases.terms': zTerms,
  'loans.terms': zLoanTerms,
  'reportChecks.findings': is<Finding[]>()(z.array(z.object({ kind: keysOf(defaultLimits), text: text, forClient: text }))),
  'reportTalks.slides': is<SlidePlan[] | null>()(z.array(z.object({
    id: text, kind: keysOf(slideKinds), hidden: yes, title: text, text: text, note: text, measures: z.array(z.object({ what: text, who: text, until: text.nullable() })).optional(),
  })).nullable()),
  'reportTemplates.definition': is<CustomDefinition>()(z.object({
    rows: z.array(z.object({
      id: text, kind: z.enum(['sum', 'accounts', 'percent', 'heading']), label: text, ranges: text.optional(), side: z.enum(['S', 'H']).optional(),
      parts: z.array(z.object({ row: text, sign: z.literal([1, -1]) })).optional(), of: z.tuple([text, text]).optional(),
    })),
    columns: z.array(z.object({ id: text, kind: keysOf(columnKinds), label: text.optional(), cost1: text.nullable().optional(), cost2: text.nullable().optional() })),
  })),
  'vatIdChecks.matches': z.record(text, text),
  'vatIdChecks.answer': any,
  'vatReturns.figures': by('kind', {
    oss: is<OssFigures>()(z.object({
      lines: z.array(z.object({ country: text, rate: num, service: yes, net: cents, tax: cents })), corrections: z.array(z.object({ period: text, country: text, before: cents, after: cents })),
    })),
    zm: is<ZmFigures>()(z.object({ lines: z.array(z.object({ vatId: text, kind: z.enum(['L', 'S', 'D']), amount: cents })) })),
  }, z.record(text, num)),
  'vatReturns.options': z.record(text, any),
  'filingAssessments.lines': z.record(text, num),
  'filings.hints': is<Problem[]>()(z.array(z.object({ level: z.enum(['hint', 'error']), text: text }))),
  'filings.summary': z.array(z.tuple([text, text])),
  'closingVersions.balances': z.record(text, cents),
  'closingWork.input': z.record(text, any),
  'closings.data': z.object({
    notes: is<NoteAnswers>()(z.object({
      flags: z.record(text, yes), values: z.record(text, text),
      tables: z.object({
        aktivierte_zinsen: cells, anteilsbesitz: cells, aussergewoehnliche_posten: cells, derivate: cells, haftungsverhaeltnisse: cells,
        latente_steuern: cells, mitarbeiter_gruppen: cells, nahestehende: cells, periodenfremde_posten: cells,
      }),
    })).optional(),
    report: is<ReportSettings>()(z.object({
      method: z.enum(['gkv', 'ukv']), gross: yes, full: yes, assurance: z.enum(['none', 'without', 'plausibility', 'comprehensive']),
      parts: z.partialRecord(keysOf(partNames), yes),
    })).partial().optional(),
    liabilities: is<TermInput>()(z.record(text, z.object({ from1To5: cents, over5: cents, secured: cents, security: text }))).optional(),
    size: is<SizeInput>()(z.object({ employees: num.nullable(), listed: yes, holding: yes, chosen: z.enum(['kleinst', 'klein', 'mittel', 'gross']).nullable() })).partial().optional(),
    ebilanz: is<YearChoices>()(z.object({
      standard: z.enum(['HAOE', 'HGBM', 'AO']).nullable(), final: yes, revision: keysOf(revisions), corrections: z.array(z.object({ element: text, amount: cents })), version: z.enum(['6.9', '6.10']).nullable(),
    })).partial().optional(),
    declaration: is<Partial<Declaration>>()(z.object({ signedOn: text.optional(), signedBy: text.optional(), documentId: num.nullable().optional() })).partial().optional(),
    publicity: is<PublicityFacts>()(z.object({
      employees: num.nullable(), excise: cents, revenueExcise: cents, takeover: yes, covered: yes.nullable(), listed: yes, exempt: yes, winding: yes, shortIncome: yes, oneEquity: yes, declaredOn: text.nullable(),
    })).optional(),
  }),
  'shareholders.privateAccounts': words,
  'partnerAssets.car': is<CarTerms[]>()(z.array(z.object({
    from: day, drive: z.enum(['normal', 'electric', 'hybrid']), listPrice: cents, commuteKm: num, commuteDays: num.nullable(), logbook: z.object({ total: num, private: num, commute: num }).nullable(),
  }))),
} satisfies Shapes

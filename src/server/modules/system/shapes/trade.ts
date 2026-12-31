import { z } from 'zod'
import { checkNames } from '../../../../core/audit/checks.ts'
import type { Layer } from '../../../../core/audit/sampling.ts'
import type { Pieces, Split } from '../../../../core/cash/lines.ts'
import { caseTypes, paymentTypes } from '../../../../core/cash/report.ts'
import type { Party } from '../../../../core/einvoice/types.ts'
import type { Answers, Facts } from '../../../../core/exchange/procedureDoc.ts'
import { type Extra, type Part, partNames, type Trade, trades } from '../../../../core/industry/developer/plan.ts'
import { costKeys } from '../../../../core/industry/estate/costs.ts'
import { houses } from '../../../../core/industry/health/kinds.ts'
import type { SplitInput } from '../../../../core/industry/hotel/split.ts'
import type { SphereShares } from '../../../../core/industry/nonprofit/spheres.ts'
import { rowTypes, type Settlement, type SettlementRow } from '../../../../core/industry/retail/types.ts'
import type { FeeInput } from '../../../../core/public/feeCalculation.ts'
import type { CheckResult } from '../../audit/analysis.ts'
import type { Plan, Ticks } from '../../audit/file.ts'
import type { Opinion } from '../../audit/opinion.ts'
import type { SourceAccount } from '../../audit/sources.ts'
import type { Book } from '../../cash/books.ts'
import type { Comparison } from '../../cash/devices.ts'
import type { ReportRow } from '../../cash/reports.ts'
import type { ArchivedClosing, ArchivedReceipt } from '../../cash/service.ts'
import { zPosting } from '../../exchange/connect/proposals.ts'
import type { Note } from '../../exchange/exportDatev.ts'
import type { ExportFile } from '../../exchange/exports.ts'
import type { ImportOptions, ImportRow } from '../../exchange/importFile.ts'
import { taken as addressFields } from '../../exchange/importMaster.ts'
import type { MoveState } from '../../exchange/move.ts'
import type { ChurchSettings } from '../../industry/church/settings.ts'
import type { ValuationRow } from '../../industry/construction/valuation.ts'
import type { Settings } from '../../industry/construction/withholding.ts'
import type { Site } from '../../industry/developer/sites.ts'
import type { StockRow, StockSettings } from '../../industry/developer/stock.ts'
import type { PlanRow } from '../../industry/estate/house.ts'
import type { Computed, StatementData } from '../../industry/estate/statements.ts'
import { zManual } from '../../industry/farming/profit.ts'
import type { FarmSettings } from '../../industry/farming/settings.ts'
import type { HealthSettings } from '../../industry/health/settings.ts'
import type { HotelSettings } from '../../industry/hotel/settings.ts'
import type { NonprofitSettings } from '../../industry/nonprofit/settings.ts'
import type { RetailSettings } from '../../industry/retail/settings.ts'
import type { Delivery } from '../../invoicing/customers.ts'
import { type Advance, zDoc } from '../../invoicing/docs.ts'
import { zClaim as zArrestClaim, zTarget } from '../../public/arrests.ts'
import type { Draft } from '../../public/assess.ts'
import { zIdentity } from '../../public/courtFiles.ts'
import type { DayAccount } from '../../public/days.ts'
import { zOffice } from '../../public/disclosures.ts'
import { zRates } from '../../public/enforcement.ts'
import { zReport } from '../../public/errands.ts'
import { zFrame, zParts } from '../../public/frames.ts'
import { zClaim as zSaleClaim, zPlot as zSalePlot } from '../../public/landCases.ts'
import { landLevy, type ObjectData } from '../../public/levies.ts'
import { zClaim as zMortgageClaim, zPlot as zMortgagePlot } from '../../public/mortgages.ts'
import { zLine as zNoticeLine } from '../../public/noticePdf.ts'
import type { Line } from '../../public/paymentRuns.ts'
import { zPlan as zReliefPlan } from '../../public/reliefs.ts'
import { zRow as zRequested } from '../../public/requests.ts'
import { zDeclaration, zHolder } from '../../public/seizures.ts'
import { zReceiver } from '../../public/services.ts'
import { any, by, cents, day, ids, is, keysOf, num, sha, text, words, yes, type Shapes } from './shape.ts'

const zCheckResult = z.object({ key: keysOf(checkNames), looked: num, unit: text })

/** Trades, towns, sales, cash desks, exchange with other programs and audits. */
export const trade = {
  'buildValuations.rows': is<ValuationRow[]>()(z.array(z.object({
    nr: text, name: text, orderValue: num, estimate: num, revenue: num, material: num, wages: num, other: num, overhead: cents, production: cents, sold: cents, loss: cents, writeDown: cents, value: cents,
    provision: cents,
  }))),
  'buildValuations.entryIds': ids,
  'devSites.missing': is<Trade[]>()(z.array(keysOf(trades))),
  'devSites.progress': is<Site['progress']>()(z.object({
    shell: text.optional(), roof: text.optional(), heating: text.optional(), sanitary: text.optional(), electric: text.optional(), windows: text.optional(), plaster: text.optional(), screed: text.optional(),
    tiles: text.optional(), ready: text.optional(), facade: text.optional(), done: text.optional(), start: text.optional(),
  })),
  'devStages.parts': is<Part[]>()(z.array(keysOf(partNames))),
  'devUnits.extras': is<Extra[]>()(z.array(z.object({ date: text, text: text, amount: cents }))),
  'devUnits.earlierDocIds': ids,
  'devValuations.rows': is<StockRow[]>()(z.array(z.object({
    unitId: num, site: text, unit: text, sold: yes, handedOver: yes, finished: yes, price: num, land: num, building: num, overhead: num, production: num, loss: num, writeDown: num, value: num, provision: num, later: num,
    claim: num,
  }))),
  'devValuations.entryIds': ids,
  'farmAverages.manual': zManual.partial(),
  'healthDays.days': z.array(num),
  'healthPrescriptions.entryIds': ids,
  'hotelSplits.input': is<SplitInput>()(z.union([
    z.object({ date: text, kind: z.literal('takings'), food: cents, away: cents, drinks: cents, newYearsEve: yes.optional() }),
    z.object({ date: text, kind: z.literal('inclusive'), gross: cents, share: num.nullable().optional() }), z.object({ date: text, kind: z.literal('breakfast'), gross: cents, share: num.nullable().optional() }),
    z.object({ date: text, kind: z.literal('package'), gross: cents, meals: cents, share: num.nullable().optional() }),
  ])),
  'hotelSplits.entryIds': ids,
  'industryPacks.settings': by('pack', {
    nonprofit: is<NonprofitSettings>()(z.object({
      purposes: text, notice: z.object({ taxNumber: text, kind: z.enum(['anlage', 'freistellung', 'satzung']), date: text, office: text, period: text.nullable() }).nullable(), statutes: text.nullable(), sports: yes,
      optOut: num.nullable(), flatAds: yes, feesDeductible: yes, released: num, freeBefore: z.array(z.object({ year: num, amount: num })), registerId: text.nullable(), signer: text.nullable(), unsigned: yes,
    })).partial(),
    church: is<ChurchSettings>()(z.object({
      body: z.enum(['stiftung', 'verbrauch', 'kirche']).nullable(), foundedOn: text.nullable(), until: num.nullable(), shiftsExcluded: yes, goal: z.enum(['nominal', 'real']), index: z.record(text, num),
    })).partial(),
    health: is<HealthSettings>()(z.object({
      house: keysOf(houses).nullable(), small: yes, turnoverBefore: num.nullable(), shareBy: z.enum(['percent', 'income']), care: z.enum(['ambulant', 'teil', 'voll', 'kurz']), places: num.nullable(), staff: num.nullable(),
      careTurnoverBefore: num.nullable(), otherGivers: z.array(text), splits: z.record(text, z.tuple([num, num, num, num]).optional()), weights: z.array(num),
    })).partial(),
    hotel: is<HotelSettings>()(z.object({
      scope: z.enum(['hotel', 'restaurant']), rooms: num, seats: num, trade: text.nullable(), own: z.enum(['cafe', 'cold', 'warm']),
      cityTax: z.object({ mode: z.enum(['none', 'house', 'guest']), name: text, perNight: num }),
      accounts: z.object({ away: text, lodging: text, food7: text, food19: text, drinks: text, breakfast7: text, breakfast19: text, service: text }).nullable(),
      goods: z.object({ food: z.array(text), drinks: z.array(text) }).nullable(),
    })).partial(),
    farming: is<FarmSettings>()(z.object({
      vat: z.enum(['flat', 'regular']), optionYear: num.nullable(), consumers: num, inputTax: z.record(text, num), fieldStock: z.enum(['waived', 'valued']), books: yes, optedOut: yes,
    })).partial(),
    retail: is<RetailSettings>()(z.object({
      rate: z.literal([7, 19]), oss: yes.nullable(), transit: text.nullable(),
      accounts: z.object({
        tax: text.nullable(), other: text.nullable(), small: text.nullable(), sale19: text.nullable(), sale7: text.nullable(), oss: text.nullable(), export: text.nullable(), deemed: text.nullable(),
        feeVat: text.nullable(), fee: text.nullable(), shippingVat: text.nullable(), shipping: text.nullable(), adsVat: text.nullable(), ads: text.nullable(), payment: text.nullable(), paymentReverse: text.nullable(),
        reserve: text.nullable(),
      }).nullable(),
      clearing: z.object({ amazon: text, ebay: text, paypal: text, shopify: text }).nullable(),
      groups: z.array(z.object({ id: text, name: text, revenue: z.array(text), goods: z.array(text), stock: text.nullable(), category: text.nullable() })).nullable(),
      feeRules: z.array(z.object({ platform: z.enum(['amazon', 'ebay', 'paypal', 'shopify']), kind: z.enum(['fee', 'shipping', 'ads', 'payment']), from: text, tax: z.enum(['reverse', 'shown', 'free']) })),
      trade: text.nullable(),
    })).partial(),
    developer: is<StockSettings>()(z.object({ overhead: num, interest: yes })).partial(),
    construction: is<Settings>()(z.object({ rentOnly: yes })).partial(),
    estate: z.object({}),
  }),
  'retailSettlements.rows': is<SettlementRow[]>()(z.array(z.object({
    type: keysOf(rowTypes), date: text, amount: cents, label: text, order: text.nullable(), ref: text.nullable(), country: text.nullable(), rate: num.nullable(), marketTax: yes,
  }))),
  'retailSettlements.payouts': is<Settlement['payouts']>()(z.array(z.object({ date: text, amount: cents, ref: text.nullable().optional(), kind: z.enum(['collected', 'exchange']).optional(), euro: cents.optional() }))),
  'retailSettlements.entryIds': ids,
  'estateDues.entryIds': z.record(text, num),
  'estatePlans.lines': is<PlanRow['lines']>()(z.array(z.object({ text: text, amount: num, key: keysOf(costKeys), unitId: num.nullable() }))),
  'estateStatements.data': is<StatementData>()(z.object({
    lines: z.array(z.object({ id: text, kind: num.nullable(), text: text, amount: cents, key: keysOf(costKeys), unitId: num.nullable(), services: cents, craftsmen: cents })),
    co2: z.object({ kg: num, cost: num }).nullable(), advances: z.record(text, num), reserve: z.object({ opening: num, interest: num, spent: num }), assets: z.array(z.object({ text: text, amount: num })),
  })),
  'estateStatements.result': is<Computed>()(z.object({
    settled: z.object({
      occupancies: z.array(z.object({ leaseId: num.nullable(), persons: num, unitId: num, from: text, to: text })),
      lines: z.array(z.object({
        shares: z.array(cents), parts: z.array(num), estimated: z.array(num), noInterim: z.array(num), areaOnly: yes, landlordCut: cents, id: text, kind: num.nullable(), text: text, amount: cents, key: keysOf(costKeys),
        unitId: num.nullable(), services: cents, craftsmen: cents,
      })),
      sums: z.array(z.object({ total: cents, services: cents, craftsmen: cents })), total: cents, landlord: cents,
      co2: z.object({ perArea: num, percent: num, landlord: cents, tenants: cents, kg: num, cost: cents }).nullable(),
    }),
    parties: z.array(z.object({
      leaseId: num.nullable(), partnerId: num.nullable(), account: text.nullable(), partner: text.nullable(), unitId: num, unit: text, from: text, to: text, shares: z.array(num), total: num, services: num,
      craftsmen: num, advances: num, claimed: num, balance: num, next: num,
    })),
    deadline: text, reserve: z.object({ opening: num, due: num, paid: num, interest: num, spent: num, closing: num, missing: num }).nullable(),
  })),
  'estateStatements.entryIds': z.union([ids, z.record(text, num)]),
  'npKeys.shares': is<SphereShares>()(z.object({ ideell: num.optional(), vermoegen: num.optional(), zweck: num.optional(), geschaeft: num.optional() })),
  'publicActivities.products': words,
  'publicActivities.accounts': words,
  'publicActivities.mapping': z.record(text, text),
  'publicArrestActs.holder': zTarget,
  'publicArrests.court': zOffice,
  'publicArrests.claims': z.array(zArrestClaim),
  'publicBudgets.rates': z.record(text, num),
  'publicDays.accounts': is<DayAccount[]>()(z.array(z.object({ account: text, name: text, opening: num, in: num, out: num, closing: num, actual: num.nullable() }))),
  'publicDisclosures.office': zOffice,
  'publicDisclosures.identity': zIdentity,
  'publicErrands.report': zReport,
  'publicFeeCalcs.data': is<FeeInput>()(z.object({
    years: num, costs: z.array(z.object({ label: text, amount: cents })), income: z.array(z.object({ label: text, amount: cents })), depreciation: cents, capital: cents, foreignCapital: cents, interestRate: num,
    publicShare: num, carried: cents, tariffs: z.array(z.object({ key: text, label: text, unit: text, quantity: num, weight: num, fixed: cents.nullable() })),
  })),
  'publicFrames.data': zFrame,
  'publicFrames.parts': zParts,
  'publicLandCases.court': zOffice,
  'publicLandCases.plots': z.array(zSalePlot),
  'publicLandCases.claims': z.array(zSaleClaim),
  'publicLevyRuns.data': is<Draft[]>()(z.array(z.object({
    reference: text, partnerId: num, kind: z.enum(['final', 'change', 'annual']),
    lines: z.array(z.object({
      objectId: num, levy: text, kind: z.enum(['interest', 'main']), label: text, detail: text, account: text, product: text, before: num, amount: num, dues: z.array(z.object({ date: day, amount: cents })),
      law: text.nullable(), vat: z.enum(['UST19', 'UST7', 'SF']).optional(),
    })),
    total: num,
  }))),
  'publicMortgages.office': zOffice,
  'publicMortgages.plots': z.array(zMortgagePlot),
  'publicMortgages.claims': z.array(zMortgageClaim),
  'publicNotices.lines': z.object({ lines: z.array(zNoticeLine), remedy: text }),
  'publicObjects.data': is<ObjectData>()(z.object({
    type: keysOf(landLevy).optional(), file: text.optional(), yearly: yes.optional(), items: z.array(z.object({ tariff: text, quantity: num })).optional(), detail: text.optional(),
  })),
  'publicPaymentRuns.lines': is<Line[]>()(z.array(z.object({ itemId: num, amount: num }))),
  'publicPlans.rates': zRates,
  'publicPools.products': words,
  'publicPools.accounts': words,
  'publicReliefs.items': ids,
  'publicReliefs.plan': zReliefPlan,
  'publicReminders.items': z.array(z.object({ id: num, text, due: day, open: cents })),
  'publicRequests.claims': by('direction', { in: z.array(zRequested), out: z.object({ reason: text, items: ids }) }),
  'publicSeizures.holder': zHolder,
  'publicSeizures.declaration': z.object(zDeclaration),
  'publicServices.receiver': zReceiver,
  'publicTexts.text': (row) => (String(row.key).startsWith('loan:') ? z.object({ five: cents, more: cents }) : null),
  'salesCustomers.delivery': is<Delivery>()(z.object({ name: text.optional(), street: text.optional(), zip: text.optional(), city: text.optional() })),
  'salesDocs.buyer': is<Partial<Party>>()(z.object({
    name: text.optional(), contact: text.nullable().optional(), street: text.nullable().optional(), extra: text.nullable().optional(), zip: text.nullable().optional(), city: text.nullable().optional(),
    country: text.nullable().optional(), vatId: text.nullable().optional(), taxNumber: text.nullable().optional(), registerId: text.nullable().optional(), phone: text.nullable().optional(),
    email: text.nullable().optional(),
  })),
  'salesDocs.advances': is<Advance[]>()(z.array(z.object({ docId: num, number: text, date: text, gross: num, taxes: z.array(z.object({ rate: num, basis: num, amount: num })) }))),
  'salesDocs.entryIds': ids,
  'subscriptions.template': zDoc,
  'cashBooks.mapping': is<Book['mapping']>()(z.record(text, z.object({ account: text.nullable(), taxKey: text.nullable() }))),
  'cashCounts.pieces': is<Pieces>()(z.record(text, num)),
  'cashEntries.splits': is<Split[]>()(z.array(z.object({ account: text.nullable(), taxKey: text.nullable(), amount: cents, text: text.optional() }))),
  'cashEntries.entryIds': ids,
  'cashReports.cases': is<ReportRow['cases']>()(z.array(z.object({ type: keysOf(caseTypes), name: text.nullable(), key: num.nullable(), rate: num, gross: cents, net: cents, tax: cents }))),
  'cashReports.payments': is<ReportRow['payments']>()(z.array(z.object({ type: keysOf(paymentTypes), name: text, amount: cents }))),
  'tillClosings.cases': is<ArchivedClosing['cases']>()(z.array(z.object({ type: keysOf(caseTypes), name: text.nullable(), key: num.nullable(), rate: num, gross: cents, net: cents, tax: cents }))),
  'tillClosings.payments': is<ArchivedClosing['payments']>()(z.array(z.object({ type: text, name: text, amount: num }))),
  'tillClosings.problems': is<ArchivedClosing['problems']>()(z.array(text)),
  'tillFiles.problems': words,
  'tillFiles.device': any,
  'tillFiles.signatures': any,
  'tillFiles.revocation': any,
  'tillReceipts.taxes': is<ArchivedReceipt['taxes']>()(z.array(z.object({ key: num, rate: num, gross: cents, net: cents, tax: cents }))),
  'tillReceipts.payments': is<ArchivedReceipt['payments']>()(z.array(z.object({ type: text, name: text, amount: num }))),
  'tillUnits.compared': is<Comparison>()(z.object({
    finished: num, matched: num, noReceipt: z.object({ count: num, rows: z.array(z.object({ number: num, end: text, gross: num.nullable() })) }),
    noTransaction: z.object({ count: num, rows: z.array(z.object({ receiptId: num, number: text, tseNumber: num })) }),
    different: z.object({ count: num, rows: z.array(z.object({ receiptId: num, number: text, tseNumber: num, what: text })) }), others: z.array(z.object({ name: text, count: num })),
  })),
  'exchangeControls.rows': z.array(z.tuple([text, text, num])),
  'exchangeExports.files': is<(ExportFile & { ids?: number[] })[]>()(z.array(z.object({
    name: text, title: text.optional(), about: text.optional(), rows: num, total: num.optional(), bytes: num.optional(), category: num.optional(), ids: z.array(num).optional(),
  }))),
  'exchangeExports.notes': is<Note[]>()(z.array(z.object({ level: z.enum(['warn', 'bad', 'plain']), text: text, entryIds: z.array(num).optional() }))),
  'exchangeExports.options': z.object({ from: text, to: text }).partial(),
  'exchangeImportItems.before': z.partialRecord(z.enum(['name', ...addressFields]), z.union([text, num]).nullable()),
  'exchangeImports.info': is<ImportRow['info']>()(z.object({
    header: z.object({
      chart: text, accountLength: num, kind: num, title: text, from: text.nullable(), to: text.nullable(), client: num, locked: yes, yearStart: text, consultant: num, sign: text, version: num,
    }).optional(),
    rows: num.optional(), columns: z.array(text).optional(), examples: z.array(z.array(text)).optional(), files: num.optional(), why: text.optional(),
    gobd: z.object({ index: sha, url: text, name: text, supplier: text, own: yes, from: text.nullable(), to: text.nullable() }).optional(),
    list: z.object({ sha, name: text, gobd: z.object({ index: sha, url: text, name: text, supplier: text, own: yes, from: text.nullable(), to: text.nullable() }).optional(), sheet: text.optional() }).optional(),
    sheet: text.optional(),
  })),
  'exchangeImports.options': is<Partial<ImportOptions>>()(z.object({
    accounts: z.record(text, z.object({ map: text.optional(), like: text.optional(), name: text.optional() })).optional(), keys: z.record(text, text).optional(), leaveOut: z.array(num).optional(),
    skipDuplicates: yes.optional(), commit: yes.optional(), mapping: z.record(text, num.optional()).nullable().optional(), layout: z.enum(['lines', 'pairs']).nullable().optional(), overwrite: yes.optional(),
    purpose: z.enum(['opening', 'turnover', 'control']).optional(), date: text.nullable().optional(),
  })),
  'exchangeImports.result': z.record(text, any),
  'exchangeMappings.mapping': z.record(text, num),
  'exchangeMoves.state': is<Partial<MoveState>>()(z.object({
    source: z.enum(['other', 'datev', 'gobd']).optional(), firstYear: text.nullable().optional(), skipped: z.array(text).optional(), oldFirm: z.object({ name: text, street: text, zip: text, city: text }).optional(),
    finishedAt: text.nullable().optional(),
  })),
  'exchangeSent.data': (row) => (row.entity === 'entry' ? z.array(z.union([text, num, z.null()])) : null),
  'exchangeProposals.data': zPosting,
  'procedureDocs.answers': is<Answers>()(z.record(text, text)),
  'procedureDocs.facts': is<Facts>()(z.object({
    company: z.object({ name: text, legalForm: text, address: text, taxNumber: text.nullable(), vatId: text.nullable(), industry: text.nullable(), contact: text.nullable() }),
    firm: z.object({ name: text, address: text }), books: z.object({ chart: text, accountLength: num, profit: text, vat: text, vatPeriod: text, years: z.array(text), costCenters: num }), origins: z.array(text),
    lockDays: num.nullable(), documents: z.object({ ways: z.array(text), mailbox: text.nullable(), approvals: yes }), invoices: z.object({ number: text.nullable(), format: text }).nullable(),
    cash: z.array(z.object({ account: text, name: text })), bank: z.array(z.object({ name: text, iban: text.nullable() })), payroll: num, assets: yes,
    people: z.array(z.object({ name: text, side: z.enum(['client', 'firm']), rights: text })), security: z.object({ twoFactor: text, backup: text.nullable() }), program: text,
  })),
  'procedureDocs.changes': words,
  'auditFiles.plan': is<Plan>()(z.object({
    purpose: z.enum(['internal', 'plausibility', 'voluntary', 'statutory']), lead: text, reviewer: text, start: text.nullable(), until: text.nullable(), business: text, baseReason: text, conclusion: text,
    cooperative: z.object({ further: yes, loans: yes, last: z.enum(['none', 'full', 'simple']), complete: yes, withAccounts: yes, noBoard: yes }).optional(),
    association: z.object({
      association: text, from: day, until: day, purpose: z.enum(['met', 'not']), how: text, management: z.enum(['good', 'remarks']), managementText: text, facilities: z.enum(['good', 'remarks']), facilitiesText: text,
      assets: z.enum(['good', 'remarks']), assetsText: text, accounts: z.enum(['good', 'remarks']), accountsText: text, doubts: yes, doubtsText: text, place: text,
    }).optional(),
    base: z.enum(['assets', 'revenue', 'equity', 'profit']), percent: num, performancePercent: num, trivialPercent: num,
  })),
  'auditFiles.checklist': is<Ticks>()(z.record(text, z.object({ done: yes, note: text.optional(), by: text.optional(), at: text.optional() }))),
  'auditFiles.opinion': is<Omit<Opinion, 'exhausted'> & { exhausted?: boolean }>()(z.object({
    kind: z.enum(['unqualified', 'qualified', 'adverse', 'disclaimer']), report: yes, reason: text,
    foundation: z.union([z.literal(false), z.object({ capital: z.enum(['kept', 'lost']), use: z.enum(['met', 'not']), reason: text })]).nullable().optional(), concern: text, emphasis: text, exhausted: yes.optional(), place: text,
  })),
  'auditFindings.entryIds': ids,
  'auditRequests.accounts': z.array(z.object({ account: text, theirs: num.nullable() })),
  'auditRuns.checks': is<CheckResult[]>()(z.array(zCheckResult)),
  'auditSamples.layers': is<Layer[]>()(z.array(z.object({ from: num, to: num.nullable(), count: num, total: num, size: num, all: yes }))),
  'auditSources.accounts': is<Record<string, SourceAccount>>()(z.record(text, z.object({
    name: text, kind: z.enum(['customer', 'supplier', 'revenue', 'asset', 'liability', 'equity', 'expense', 'tax_in', 'tax_out', 'carry', 'stat']).optional(), cash: yes.optional(), bank: yes.optional(),
  }))),
  'auditSources.checks': is<CheckResult[]>()(z.array(zCheckResult)),
  'auditSourceFindings.entryIds': ids,
} satisfies Shapes

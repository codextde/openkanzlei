import { z } from 'zod'
import { sectors } from '../../../../core/advisory/subsidies.ts'
import { firmReasons } from '../../../../core/payroll/firmReasons.ts'
import { type PlanOptions, returnTypes } from '../../../../core/practice/plan.ts'
import type { WarningLimits } from '../../../../core/reports/warnings.ts'
import { legalForms } from '../../../module.ts'
import type { Stored } from '../../advisory/subsidies.ts'
import type { AssetSettings } from '../../assets/store.ts'
import type { AnalysisSettings } from '../../audit/analysis.ts'
import type { BankSettings } from '../../bank/settings.ts'
import type { TillDutySettings } from '../../cash/duty.ts'
import type { CostSettings } from '../../costing/lines.ts'
import type { LiquiditySettings } from '../../costing/liquidity.ts'
import type { DocumentSettings } from '../../documents/approvals.ts'
import { depths } from '../../documents/clientWork.ts'
import type { ExchangeSettings } from '../../exchange/settings.ts'
import { fileFolders } from '../../hr/files.ts'
import type { Setting } from '../../hr/retention.ts'
import { zHrSettings } from '../../hr/settings.ts'
import { zSettings as zInvoicing } from '../../invoicing/settings.ts'
import type { MarginSettings } from '../../margin/goodsTax.ts'
import type { OposSettings } from '../../opos/settings.ts'
import type { Order } from '../../payroll/clearance.ts'
import type { EubpSettings } from '../../payroll/eubp.ts'
import type { FundNoticeSettings } from '../../payroll/fundNotice.ts'
import type { PayGapSettings } from '../../payroll/payGap.ts'
import { type SvFileSettings, zSettings as zPayroll } from '../../payroll/settings.ts'
import type { SurveySettings } from '../../payroll/survey.ts'
import type { CrmSettings } from '../../practice/crm.ts'
import type { ClientFees } from '../../practice/feeData.ts'
import type { defaultPackage } from '../../reports/package.ts'
import { reportKinds } from '../../reports/print.ts'
import type { FunctionRules } from '../../reports/service.ts'
import type { Payees } from '../../taxes/account.ts'
import type { FormerForm } from '../../taxes/formChange.ts'
import type { Settings } from '../../taxes/incomeKind.ts'
import type { VatSettings } from '../../vat/service.ts'
import { cents, day, is, keysOf, num, sha, text, yes, type Shapes } from './shape.ts'

const zPayee = z.object({ name: text, iban: text, bic: text })
const zDeclared = z.object({ from: num, until: num.nullable() })
const zOssRegistration = z.object({ number: text, from: day, until: day.nullable(), intermediary: text.nullable() })
const zDunningLevel = z.object({ title: text, text: text, days: num, payWithin: num, fee: num, interest: yes })
const zOwnBook = z.object({ name: text, method: z.enum(['main', 'linear', 'declining']), rate: num.nullable(), life: z.enum(['percent', 'years', 'main']), value: num.nullable() }).optional()

/** Options of the modules for one client, by the key they are stored under. What is missing gets its usual value when it is read. */
const options: Record<string, z.ZodObject | z.ZodRecord> = {
  'advisory.subsidies': is<{ profile: Stored | null }>()(z.object({
    profile: z.object({ balance: cents.nullable(), sectors: z.array(keysOf(sectors)), employees: num.nullable(), turnover: cents.nullable(), founded: num.nullable() }).nullable(),
  })),
  assets: is<AssetSettings>()(z.object({
    lowValueGone: yes, firstNumber: num, ifrs: yes, ifrsTaxRate: num,
    own: z.object({ own1: zOwnBook, own2: zOwnBook }),
  })),
  assistant: is<{ active: boolean }>()(z.object({ active: yes })),
  audit: is<AnalysisSettings>()(z.object({ floor: num, limits: z.array(z.object({ amount: num, label: text })), trade: text.nullable(), production: num })),
  bank: is<BankSettings>()(z.object({ fourEyes: yes, booking: z.enum(['statement', 'transit']), collective: yes })),
  bwaScheme: z.object({ key: text }),
  clearances: is<{ orders: Order[] }>()(z.object({
    orders: z.array(z.object({ insurer: text, rhythm: z.enum(['1', '2', '3', '4']), start: day.nullable(), english: yes, createdAt: text, stop: z.object({ how: z.enum(['revoke', 'cancel']), at: text }).optional() })),
  })),
  closing: z.object({ autoCarry: yes, keepVatAccounts: yes }),
  'closing.publicityEarlier': z.object({ dates: z.literal([0, 1, 2]) }),
  costing: is<CostSettings>()(z.object({ wages: z.array(text), interest: yes, rates: z.object({ material: num, production: num, admin: num, sales: num }) })),
  documentClient: z.object({ depth: z.enum(depths) }),
  documents: is<DocumentSettings>()(z.object({ active: yes, required: yes, auto: yes, steps: z.array(z.object({ name: text, from: cents, needed: z.literal([2, 1]), people: z.array(num) })) })),
  ebilanz: z.object({ business: text, houseNo: text, businessId: text, option1a: yes, income: text }),
  elster: z.object({ approval: yes }),
  eubp: is<EubpSettings>()(z.object({
    sender: text, senderNumber: text, contact: z.object({ sex: z.enum(['M', 'W']), name: text, phone: text, email: text }),
    questions: z.object({ wageTaxAudit: yes, family: yes, credits: z.literal([2, 1, 3]).optional() }).nullable(), electronic: yes.nullable(), resultMail: text, reason: z.literal([2, 1, 3]).nullable(),
    announced: day.nullable(), from: day.nullable(), to: day.nullable(), changed: day.nullable(),
  })),
  exchange: is<ExchangeSettings>()(z.object({ consultant: num.nullable(), clientNumber: num.nullable(), lock: z.enum(['here', 'open']), vatTransfers: yes })),
  hr: zHrSettings,
  hrApplicants: z.object({ months: num }),
  hrPlan: z.object({ hours: num.nullable() }),
  hrRetention: is<Setting>()(z.object({
    rules: z.partialRecord(z.enum(fileFolders), z.object({ from: z.enum(['date', 'leaving']), years: num })),
    audit: z.object({ on: day, until: day }).nullable(),
  })),
  invoicing: zInvoicing.extend({ logo: z.object({ sha, mime: text }).nullable() }),
  liquidity: is<LiquiditySettings>()(z.object({ creditLine: num, minimum: num, delay: num, discount: yes, plan: yes })),
  opos: is<OposSettings>()(z.object({
    termDays: num, levels: z.tuple([zDunningLevel, zDunningLevel, zDunningLevel]), interestFrom: z.enum(['due', 'law']), flatFeeLevel: num, minAmount: num, generalPercent: num,
  })),
  payroll: zPayroll,
  'payroll.fundNotice': is<Record<string, FundNoticeSettings>>()(z.record(text, z.object({ admission: text, version: text, file: num, numbers: z.record(text, text) }))),
  'payroll.payGap': is<PayGapSettings>()(z.object({ groups: z.record(text, text), fullWeek: num.nullable(), criteria: text.nullable() })),
  'payroll.survey': is<SurveySettings>()(z.object({ unit: text, agreement: num.nullable() })),
  payrollProgram: z.object({ version: text, at: text }),
  portal: z.object({ approvers: num, seats: num }),
  'practice.crm': is<CrmSettings>()(z.object({ tags: z.array(text), salutation: z.enum(['herr', 'frau']).nullable(), leadId: num.nullable() })),
  'practice.fees': is<ClientFees>()(z.object({
    payment: z.enum(['transfer', 'debit']), mandateRef: text, mandateDate: text.nullable(), termDays: num.nullable(), email: text, format: z.enum(['pdf', 'zugferd', 'xrechnung']), reference: text, dunningBlocked: yes,
    consumer: yes,
  })),
  'practice.plan': is<PlanOptions>()(z.object({
    wageTax: z.enum(['month', 'none', 'quarter', 'year']), ecSales: z.enum(['month', 'none', 'quarter']), incomeTax: yes, corporateTax: yes, tradeTax: yes, returns: z.array(keysOf(returnTypes)),
    accounts: z.enum(['none', 'small', 'large', 'publicity']), farming: yes, local: z.array(z.enum(['assumption', 'corpusChristi', 'augsburg'])),
  })),
  privacy: z.object({ hold: text }),
  reportGroup: z.object({ id: num }),
  reportPackage: is<ReturnType<typeof defaultPackage>>()(z.object({
    items: z.array(z.object({
      kind: keysOf(reportKinds),
      options: z.object({
        month: text.nullable().optional(), to: text.optional(), method: z.enum(['gkv', 'ukv']).optional(), size: z.enum(['gross', 'kleinst', 'klein', 'mittel']).optional(), grossResult: yes.optional(),
        book: z.enum(['hgb', 'tax', 'calc']).optional(), proof: yes.optional(), people: yes.optional(), withoutClosing: yes.optional(), cost1: text.optional(), templateId: num.optional(), scheme: text.optional(),
        charts: yes.optional(),
      }).optional(),
    })),
    explain: yes, charts: yes, mailTo: text,
  })),
  reportWarnings: is<{ active: boolean; toClient: boolean; limits: WarningLimits | null }>()(z.object({
    active: yes, toClient: yes, limits: z.object({ reach: num.nullable(), plan: num.nullable(), equity: num.nullable(), overdue: num.nullable(), vat: num.nullable(), cash: yes }).nullable(),
  })),
  retention: z.object({ longVouchers: yes }),
  svFiles: is<SvFileSettings>()(z.object({
    firm: z.object({ date: day.nullable(), reason: keysOf(firmReasons), answers: text.nullable().optional(), confirmed: z.array(text).optional() }).nullable(), form: text, branch: text,
    post: z.object({ name: text, street: text, box: text, zip: text, city: text, country: text }).nullable(), mandates: z.array(z.object({ insurer: text, creditor: text, iban: text, from: day, payer: yes.optional() })),
    known: z.record(text, z.record(text, text)), accident: z.object({ office: text, firm: text, institution: text }),
    bank: z.object({ iban: text, bic: text, holder: text, way: z.enum(['transfer', 'credit', 'offset']).optional() }), payerChange: text.nullable(),
  })),
  margin: is<MarginSettings>()(z.object({ total: z.record(text, yes), declared: z.object({ art: zDeclared.optional(), collector: zDeclared.optional() }) })),
  taxCollect: z.object({ on: yes }),
  tillDuty: is<TillDutySettings>()(z.object({ released: day.nullable() })),
  'taxes.forms': is<{ list: FormerForm[] | null }>()(z.object({ list: z.array(z.object({ legalForm: keysOf(legalForms), until: day })).nullable() })),
  'taxes.income': is<Settings>()(z.object({ kind: z.enum(['rent', 'trade', 'free', 'farm', 'capital']).nullable(), homeOffice: text.nullable() })),
  'taxes.payees': is<Partial<Payees> & { cityTown?: string | null }>()(z.object({
    office: zPayee.optional(), city: zPayee.optional(), towns: z.record(text, zPayee).optional(),
    cityTown: text.nullable().optional(),
  })),
  ukv: is<FunctionRules>()(z.object({ rows: z.record(text, text), cost1: z.record(text, text) })),
  vat: is<VatSettings>()(z.object({
    pay: z.enum(['mandate', 'transfer']), until: z.record(text, z.enum(['month', 'quarter', 'year'])), zm: z.enum(['month', 'quarter']), zmServicesLast: yes, share: z.record(text, num),
    idCheck: z.enum(['firm', 'month', 'quarter', 'year', 'off']), oss: z.object({ eu: zOssRegistration, import: zOssRegistration, nonEu: zOssRegistration }).partial().optional(), noOss: yes.optional(),
  })),
}

export const settings = {
  'clients.settings': z.object({ ...Object.fromEntries(Object.entries(options).map(([key, shape]) => [key, (shape instanceof z.ZodObject ? shape.partial() : shape).optional()])), payrollImport: z.record(text, text).optional() }),
} satisfies Shapes

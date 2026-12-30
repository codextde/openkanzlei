import type { LegalForm } from '../../server/module.ts'

/** Kind of income the books of a sole owner or a partnership lead to (§ 2 Abs. 1 EStG). */
export type OwnKind = 'trade' | 'free' | 'farm' | 'rent' | 'capital'

/** What the law asks of each legal form. Read on 2026-12-29 at gesetze-im-internet.de. */
export interface TaxDuties {
  /** The yearly return on the profit: income tax, Feststellung for the partners, or corporation tax. */
  income: 'est' | 'fest' | 'kst' | null
  /** Kinds of income its owners can have from it, the usual one first; empty where the entity itself is taxed. */
  kinds: readonly OwnKind[]
  /** always: by its legal form (§ 2 Abs. 2 GewStG, § 15 Abs. 3 Nr. 2 EStG). business: only for its commercial business (§ 2 Abs. 3 GewStG). rate: when it runs a trade, and then it has a Hebesatz. */
  trade: 'always' | 'business' | 'rate' | 'never'
  /** Allowance of § 11 Abs. 1 Satz 3 GewStG. */
  allowance: 'person' | 'partnership' | 'corporation' | 'association' | null
  /** § 24 KStG: not for bodies whose payments are dividends (§ 20 Abs. 1 Nr. 1 EStG). */
  bodyAllowance: boolean
  /** § 8 Abs. 2 KStG: all income is from trade. Others have rent, interest and a side without income. */
  allTrade: boolean
  /** Tax withheld from what goes to the owners, percent and law. */
  payout: { percent: 25 | 15; law: string } | null
  /** The owners can leave profits in the business at a lower rate (§ 34a EStG), given a balance sheet. */
  retained: boolean
  /** May ask to be taxed like a corporation (§ 1a KStG). */
  option: boolean
}

const anyKind = ['trade', 'free', 'farm', 'rent', 'capital'] as const
const person: TaxDuties = { income: 'est', kinds: anyKind, trade: 'rate', allowance: 'person', bodyAllowance: false, allTrade: false, payout: null, retained: true, option: false }
const partnership: TaxDuties = { ...person, income: 'fest', allowance: 'partnership', option: true }
const company: TaxDuties = { income: 'kst', kinds: [], trade: 'always', allowance: 'corporation', bodyAllowance: false, allTrade: true, payout: { percent: 25, law: '§ 20 Abs. 1 Nr. 1, § 43 Abs. 1 Satz 1 Nr. 1, § 43a Abs. 1 Satz 1 Nr. 1 EStG' }, retained: false, option: false }
const body: TaxDuties = { ...company, trade: 'business', allowance: 'association', bodyAllowance: true, allTrade: false, payout: { percent: 25, law: '§ 20 Abs. 1 Nr. 9, § 43 Abs. 1 Satz 1 Nr. 7a, § 43a Abs. 1 Satz 1 Nr. 1 EStG' } }
const none: TaxDuties = { income: null, kinds: [], trade: 'never', allowance: null, bodyAllowance: false, allTrade: false, payout: null, retained: false, option: false }

export const taxDuties: Record<LegalForm, TaxDuties> = {
  einzelunternehmen: person,
  freiberufler: { ...person, kinds: ['free'], trade: 'never', allowance: null },
  privat: { ...person, kinds: [], trade: 'never', allowance: null, retained: false },
  gbr: partnership, ohg: partnership, kg: partnership,
  gmbh_co_kg: { ...partnership, trade: 'always' },
  // Only free professions may join (§ 1 PartGG).
  partg: { ...partnership, kinds: ['free'], trade: 'never', allowance: null },
  gmbh: company, ug: company, ag: company, eg: company,
  verein: body, stiftung: body,
  // Trade tax only when it aims at profit (§ 2 Abs. 1 GewStDV).
  bga: { ...body, trade: 'rate', payout: { percent: 15, law: '§ 20 Abs. 1 Nr. 10 Buchst. b, § 43 Abs. 1 Satz 1 Nr. 7c, § 43a Abs. 1 Satz 1 Nr. 2 EStG' } },
  // Each of its businesses is a client of its own (§ 1 Abs. 1 Nr. 6, § 4 KStG).
  kommune: none,
}

/** Whether a client files a trade tax return: farms, free professions and whoever only manages property do not (§ 2 Abs. 1 GewStG, § 15 Abs. 2 EStG). */
export const owesTradeTax = (form: LegalForm, multiplier: number | null, kind?: OwnKind): boolean => {
  const { trade, kinds } = taxDuties[form]
  if (kinds.length && (kind ?? kinds[0]) !== 'trade') return false
  return trade === 'always' || trade === 'business' || (trade === 'rate' && multiplier !== null)
}

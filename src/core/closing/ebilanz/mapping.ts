import map from '../../../data/ebilanz/hgb-map.json' with { type: 'json' }
import ruleFile from '../../../data/ebilanz/rules.json' with { type: 'json' }
import type { ReportAccount } from '../../reports/statements.ts'
import type { TaxForm, TaxonomyVersion } from './taxonomy.ts'

interface HgbEntry {
  hgb: string
  element: string
  postTo?: string
  byLegalForm?: Partial<Record<TaxForm, string>>
}
interface Rule {
  hgb: string
  /** Regular expression on the account name. */
  name?: string
  exclude?: string
  vat?: string
  kind?: string
  /** Only reductions of revenue. */
  less?: boolean
  /** Position exists only from this version on. */
  since?: TaxonomyVersion
  to: string
  byForm?: Partial<Record<TaxForm, string>>
}
const byHgb = new Map((map.map as HgbEntry[]).map((m) => [m.hgb, m]))
const full = (id: string) => id.replace(/^\$\w/, (key) => (ruleFile.prefixes as Record<string, string>)[key] ?? key)
const rules = new Map<string, Rule[]>()
for (const rule of ruleFile.rules as Rule[]) rules.set(rule.hgb, [...(rules.get(rule.hgb) ?? []), rule])

/** "wide" when only the HGB position decided and no finer rule fits. */
export interface Mapped {
  element: string
  wide: boolean
}

const reductions = /Skont|Boni|Bonus|Rabatt|Erlösschmälerung|Preisnachl/

/** Taxonomy position of an account that stands in this HGB position. */
export function mapAccount(account: Pick<ReportAccount, 'name' | 'auto' | 'kind'>, hgb: string, form: TaxForm, version: TaxonomyVersion): Mapped | null {
  for (const rule of rules.get(hgb) ?? []) {
    if (rule.since === '6.10' && version === '6.9') continue
    if (rule.less && !reductions.test(account.name)) continue
    if (rule.name && !new RegExp(rule.name).test(account.name)) continue
    if (rule.exclude && new RegExp(rule.exclude).test(account.name)) continue
    if (rule.vat && !new RegExp(`^(${rule.vat})$`).test(account.auto ?? '')) continue
    if (rule.kind && !new RegExp(`^(${rule.kind})$`).test(account.kind)) continue
    return { element: full(rule.byForm?.[form] ?? rule.to), wide: false }
  }
  const entry = byHgb.get(hgb)
  if (!entry) return null
  const element = entry.byLegalForm?.[form] ?? entry.postTo ?? entry.element
  return { element, wide: element !== entry.element }
}
export const hgbElement = (hgb: string, form: TaxForm): string | null => {
  const entry = byHgb.get(hgb)
  return entry ? (entry.byLegalForm?.[form] ?? entry.element) : null
}

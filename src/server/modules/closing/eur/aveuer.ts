import { year } from '../../../../core/dates.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { addAmounts, loadTracks, movementsOf, noAmounts } from '../../assets/spiegel.ts'
import { calendarOf } from '../../assets/store.ts'
import { accountAt, methodOf, type Track } from '../../assets/valuation.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { type Chart, getChart } from '../../ledger/chart.ts'
import { type FormAnnex, type FormSection, forms, type RawGroup, yearsIn } from './form.ts'

export const electricLabel = 'Mindestens ein Elektro- oder extern aufladbares Hybridelektrofahrzeug vorhanden'
type Amounts = Record<'cost' | 'opening' | 'additions' | 'special' | 'written' | 'disposals' | 'closing', Cents>
const nothing = (): Amounts => ({ cost: 0, opening: 0, additions: 0, special: 0, written: 0, disposals: 0, closing: 0 })

/** Group of the form an asset belongs to; a pool goes by its age in years. */
function groupOf(t: Track, chart: Chart, fy: FiscalYear, age: number): string {
  const { asset } = t
  const account = chart.get(accountAt(asset, fy.end, true))
  const { name = '', hgb = '', afa = '' } = account ?? {}
  const depreciable = methodOf(asset, 'tax') !== 'none' || Boolean(afa)
  if (methodOf(asset, 'tax') === 'pool') return `pool${age}`
  if (/Arbeitszimmer/.test(name)) return /^Grundstück/.test(name) ? 'studyLand' : 'studyBuilding'
  if (hgb === 'aktiva.A.II.1') return /^Grundstücksgleiche Rechte/.test(name) ? 'rights' : depreciable ? 'building' : 'land'
  if (hgb.startsWith('aktiva.A.I.')) return 'intangible'
  if (hgb.startsWith('aktiva.A.III')) return /Kapitalgesellschaft|GmbH|Teileinkünfteverfahren/.test(name) && !/^Ausleihungen/.test(name) ? 'shares' : 'financial'
  if (/4832|6222/.test(afa)) return 'car'
  return /^Büro/.test(name) ? 'office' : 'other'
}

export const groupSections = (groups: RawGroup[], prefix: string, forYear: string, amountOf: (group: string, field: string) => Cents): FormSection[] =>
  groups.map((g) => ({
    title: yearsIn(g.title, forYear),
    rows: g.rows.map((r) => ({ id: `${prefix}.${r.kz}`, line: r.line, kz: r.kz, label: r.label, sign: r.sign, amount: r.sum ? sum(r.sum.map(([group, field]) => amountOf(group!, field!))) : amountOf(g.id, r.field!), ...(r.sum ? { kind: 'sum' as const } : {}) })),
  }))

/** The register of fixed assets on the lines of the annex AVEÜR. Assets written off at once stand in the annex EÜR alone (§ 6 Abs. 2 EStG). */
export function assetAnnex(db: Db, client: Client, fy: FiscalYear, electric: boolean | null): { annex: FormAnnex; amount: (kz: string) => Cents; disposals: Cents } {
  const chart = getChart(db, client)
  const calendar = calendarOf(db, client.id)
  const groups = new Map<string, Amounts>()
  let charged = false
  for (const t of loadTracks(db, client.id, 'tax')) {
    const method = methodOf(t.asset, 'tax')
    if (method === 'immediate') continue
    const total = [...movementsOf(t, fy.start, fy.end).values()].reduce((a, b) => addAmounts(a, b), noAmounts())
    if (!total.costOpening && !total.costAdditions) continue
    const key = groupOf(t, chart, fy, calendar.at(fy.start).index - calendar.at(t.asset.acquired).index)
    const into = groups.get(key) ?? groups.set(key, nothing()).get(key)!
    const written = total.depreciationYear - total.special - total.writeUps
    into.cost += total.costOpening
    into.opening += total.previousBookValue
    into.additions += total.costAdditions
    into.special += total.special
    into.written += written
    into.disposals += total.previousBookValue + total.costAdditions - total.special - written - total.bookValue
    into.closing += total.bookValue
    charged ||= method === 'electricCar'
  }
  const amountOf = (group: string, field: string) => groups.get(group)?.[field as keyof Amounts] ?? 0
  const sections = groupSections(forms.aveuer, 'av', String(year(fy.end)), amountOf)
  sections[forms.aveuer.findIndex((g) => g.id === 'car')]!.rows.push({ id: 'av.407', line: 47, kz: '407', label: electricLabel, amount: null, text: groups.has('car') ? ((electric ?? charged) ? 'Ja' : 'Nein') : '' })
  return {
    annex: { id: 'aveuer', title: 'Anlage AVEÜR', sections },
    amount: (kz) => sections.flatMap((s) => s.rows).find((r) => r.kz === kz)?.amount ?? 0,
    disposals: sum([...groups.values()].map((g) => g.disposals)),
  }
}

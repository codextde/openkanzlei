import { formatDate, month as monthOf, today, year as yearOf } from '../../../core/dates.ts'
import { costAccounts } from '../../../core/industry/farming/accounts.ts'
import { type Cents, formatCents, sum } from '../../../core/money.ts'
import { type FarmYear, farmYears } from '../../../core/tax/farming.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { herdView } from '../industry/farming/herds.ts'
import { areaDay, landSums, parcelsOf } from '../industry/farming/land.ts'
import { profitView } from '../industry/farming/profit.ts'
import { packAccount } from '../industry/store.ts'
import type { BookFigures, BookValue, FinancingKind } from './books.ts'
import { ownIncome, salesOf } from './incomeKind.ts'
import { profitWithMembers } from './taxGroup.ts'

/** The farm of a client in one calendar year, as the farming pack has it (§ 4a Abs. 2 Nr. 1 EStG). */
export interface FarmBooks {
  method: 'flat' | 'cash' | 'books'
  /** The whole books are the farm, so that a forecast of them is one of the farm. */
  whole: boolean
  cycle: FarmYear
  /** Profit of the fiscal years, and what of it falls into the calendar year. */
  ending: Cents
  endingShare: Cents
  beginning: Cents
  beginningShare: Cents
  /** Without the gains of selling the farm. */
  current: Cents
  /** § 14 EStG, in full in the year they arose. */
  gains: Cents
  source: string
  /** Land and animals for the annex of § 13a EStG. */
  flat: { hectares: number; livestock: number; forest: number } | null
  hints: string[]
}

const cycleOf = (fy: FiscalYear): FarmYear => (Object.keys(farmYears) as FarmYear[]).find((k) => farmYears[k] === monthOf(fy.start)) ?? 'july'

const inYear = (db: Db, c: Client, year: number): FiscalYear[] => fiscalYears(db, c.id).filter((fy) => yearOf(fy.start) <= year && yearOf(fy.end) >= year).reverse()

export function farmBooks(db: Db, c: Client, year: number): FarmBooks | null {
  const own = ownIncome(db, c)
  if (own?.kind !== 'farm' && !own?.farmBeside) return null
  const years = inYear(db, c, year)
  const last = years.at(-1)
  if (!last) return null
  const view = profitView(db, c, last)
  const share = view.shares.find((s) => s.year === year)
  if (!share || years.every((fy) => view.years.find((y) => y.id === fy.id)?.profit == null)) return null
  const profitOf = (fy: { start: string; end: string }) => (view.years.find((y) => y.start === fy.start)?.profit ?? 0) - sum(view.gains.filter((g) => g.date >= fy.start && g.date <= fy.end).map((g) => g.amount))
  const [ending, beginning] = [share.parts.filter((p) => yearOf(p.start) < year), share.parts.filter((p) => yearOf(p.start) === year)]
  const land = landSums(parcelsOf(db, c.id), areaDay(last))
  const hints: string[] = []
  if (!share.complete) hints.push(`${c.name}: Für ${year} fehlt ein Wirtschaftsjahr. Der Gewinn zählt nach Monaten aus zwei Wirtschaftsjahren (§ 4a Abs. 2 Nr. 1 EStG).`)
  else if (last.end > today()) hints.push(`${c.name}: Das Wirtschaftsjahr ${last.name} läuft bis zum ${formatDate(last.end)}. Sein Anteil am Jahr ${year} ist bis dahin vorläufig.`)
  if (view.method === 'average' && !view.average.allowed) hints.push(`${c.name}: Durchschnittssätze nach § 13a EStG gehen nicht: ${view.average.conditions.filter((x) => !x.ok).map((x) => `${x.label}, ${x.text}`).join('; ')}.`)
  if (view.method === 'books' && view.average.allowed) hints.push(`${c.name}: Die Voraussetzungen des § 13a EStG sind erfüllt. Ohne Antrag gelten Durchschnittssätze; eine andere Gewinnermittlung braucht einen Antrag für vier Wirtschaftsjahre (§ 13a Abs. 2 EStG).`)
  if (view.method === 'average' && (Object.keys(land.special).length || view.manual.fishing || view.manual.bees || view.manual.sheep)) hints.push(`${c.name}: Die Sondernutzungen sind im Gewinn enthalten. Für die Anlage 13a gehören Art und Umfang unter „Sondernutzungen“.`)
  const herds = herdView(db, c, last).result
  if (herds.over > 0) hints.push(`${c.name}: Der Tierbestand liegt über der Grenze nach der Fläche (§ 13 Abs. 1 Nr. 1 EStG). Der Zweig darüber ist ein Gewerbe.`)
  const { farm, other } = salesOf(db, c)
  if (view.method === 'books' && (other > 5_150_000 || other * 3 > farm + other)) hints.push(`${c.name}: Für ${formatCents(other)} € wurde außerhalb der Landwirtschaft verkauft. Handel über einem Drittel des Umsatzes oder über 51.500 € ist ein Gewerbe (R 15.5 EStR); dann in der Branche „Nur Konten der Landwirtschaft“ wählen.`)
  return {
    method: view.method === 'average' ? 'flat' : c.profitMethod === 'euer' ? 'cash' : 'books', whole: view.method === 'books', cycle: cycleOf(last),
    ending: sum(ending.map(profitOf)), endingShare: sum(ending.map((p) => p.amount)), beginning: sum(beginning.map(profitOf)), beginningShare: sum(beginning.map((p) => p.amount)),
    current: share.current, gains: share.gains, source: `Branche Landwirtschaft, ${years.map((y) => y.name).join(' und ')}`,
    flat: view.method === 'average' ? { hectares: land.plain, livestock: herds.units, forest: land.forest } : null,
    hints,
  }
}

/** Result of the farm inside the books of a trade; 0 when the books hold one business. */
export const farmPartOf = (db: Db, c: Client, years: FiscalYear[]): Cents => (ownIncome(db, c)?.farmBeside ? sum(years.map((fy) => profitView(db, c, fy).alone)) : 0)

/** Profit of the trade or profession of a client, without a farm in the same books. */
export function ownProfit(db: Db, c: Client, year: number, years: FiscalYear[]): ReturnType<typeof profitWithMembers> {
  const all = profitWithMembers(db, c, year, years)
  const farm = all && farmPartOf(db, c, years)
  return all && farm ? { ...all, profit: all.profit - farm, source: `${all.source} ohne die Konten der Landwirtschaft` } : all
}

/** The books without the costs of the farm, for what the trade tax adds back. */
export function withoutFarm(db: Db, c: Client, f: BookFigures): BookFigures {
  if (!ownIncome(db, c)?.farmBeside) return f
  const farm = new Set(costAccounts.map((a) => packAccount(c, a.nr)))
  const strip = (v: BookValue): BookValue => {
    const accounts = v.accounts.filter((a) => !farm.has(a.nr))
    return { amount: sum(accounts.map((a) => a.amount)), accounts }
  }
  return { ...f, financing: Object.fromEntries(Object.entries(f.financing).map(([k, v]) => [k, strip(v)])) as Record<FinancingKind, BookValue> }
}

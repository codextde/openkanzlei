import skr03 from '../../../data/skr03.json' with { type: 'json' }
import skr04 from '../../../data/skr04.json' with { type: 'json' }
import { chartVatCode, type VatCode } from '../../../core/vat/codes.ts'
import type { Account, ChartName } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'

type RawAccount = Omit<Account, 'auto'> & { auto?: string }
const load = (rows: unknown) => new Map((rows as RawAccount[]).map((a) => [a.nr, { ...a, auto: chartVatCode(a.auto, a.ustva) }]))
const standard: Record<ChartName, Map<string, Account>> = { skr03: load(skr03), skr04: load(skr04) }

export const standardChart = (chart: ChartName): Account[] => [...standard[chart].values()]

/** Accounts of one client: the standard chart or one of the firm, their own accounts, their customers and suppliers. */
export class Chart {
  /** Numbers in the program are written for this chart; `std` finds them in the chart of the firm. */
  readonly name: ChartName
  readonly length: number
  /** Chart of the firm the client works with. */
  readonly own: { id: number; name: string } | null
  #digits = 4
  #accounts = new Map<string, Account>()
  /** Standard number to the account that does its work, only where the chart is none of the standard ones. */
  #doing: Map<string, string> | null = null

  constructor(db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>) {
    this.name = client.chart
    this.length = client.accountLength
    const own = db.one<{ id: number; name: string; length: number }>('SELECT o.id, o.name, o.length FROM clientCharts c JOIN ownCharts o ON o.id = c.chartId WHERE c.clientId = ? AND o.base = ? AND o.length <= ?', [client.id, client.chart, client.accountLength])
    this.own = own ? { id: own.id, name: own.name } : null
    if (own) this.#fill(own.length, db.all('SELECT nr, name, "like", main, props FROM ownChartAccounts WHERE chartId = ? ORDER BY nr', [own.id]))
    else for (const a of standard[client.chart].values()) this.#accounts.set(this.pad(a.nr), { ...a, nr: this.pad(a.nr), like: a.nr })
    for (const row of db.all<{ nr: string; name: string; basedOn: string | null; props: string; hidden: number }>('SELECT * FROM accountOverrides WHERE clientId = ? ORDER BY rowid', [client.id])) {
      if (row.hidden) {
        this.#accounts.delete(row.nr)
        continue
      }
      const { auto, ...props } = json<Partial<Omit<Account, 'auto'>> & { auto?: VatCode | null }>(row.props, {})
      // An account that names its kind stands on its own; one of the user without a pattern takes the nearest number.
      const base = !row.basedOn && props.kind ? undefined : (this.#accounts.get(row.basedOn ?? row.nr) ?? this.#nearest(row.nr))
      for (const nr of props.does ?? []) (this.#doing ??= new Map()).set(nr, row.nr)
      if (base || props.kind) this.#accounts.set(row.nr, { ...base, ...props, auto: auto === undefined ? base?.auto : (auto ?? undefined), nr: row.nr, name: row.name, own: true, filled: undefined } as Account)
    }
    for (const p of db.all<{ id: number; account: string; name: string; kind: 'customer' | 'supplier' }>('SELECT id, account, name, kind FROM partners WHERE clientId = ?', [client.id])) {
      this.#accounts.set(p.account, { nr: p.account, name: p.name, kind: p.kind, openItem: true, partnerId: p.id, ...this.#collective(p.kind) })
    }
  }

  /** Accounts of the firm; what the program needs and they do not name joins under its standard number, if that is free. */
  #fill(digits: number, rows: ChartRow[]) {
    this.#digits = digits
    this.#doing = new Map()
    const rank = new Map<string, number>()
    for (const row of rows) {
      const account = rowAccount(this.name, row)
      if (!account) continue
      const nr = this.pad(row.nr)
      this.#accounts.set(nr, { ...account, nr })
      const now = row.main ? 3 : row.like === row.nr ? 2 : 1
      if (!row.like || (rank.get(row.like) ?? 0) >= now) continue
      rank.set(row.like, now)
      this.#doing.set(row.like, nr)
    }
    for (const a of standard[this.name].values()) {
      const nr = a.nr.padEnd(this.length, '0')
      if (this.#doing.has(a.nr) || this.#accounts.has(nr)) continue
      this.#accounts.set(nr, { ...a, nr, like: a.nr, filled: true })
      this.#doing.set(a.nr, nr)
    }
  }

  /** Where the sum of all customers or suppliers shows up in the balance sheet. */
  #collective(kind: 'customer' | 'supplier') {
    const { hgb, hgbAlt } = this.#accounts.get(this.std(this.collectiveAccount(kind))) ?? {}
    return { hgb, hgbAlt }
  }

  collectiveAccount(kind: 'customer' | 'supplier'): string {
    return kind === 'customer' ? (this.name === 'skr03' ? '1400' : '1200') : this.name === 'skr03' ? '1600' : '3300'
  }

  #nearest(nr: string): Account | undefined {
    for (let i = nr.length - 1; i > 0; i--) {
      const hit = this.#accounts.get(nr.slice(0, i).padEnd(nr.length, '0'))
      if (hit) return hit
    }
    return undefined
  }

  /** A typed number: "8400" -> "840000" when the client keeps six digits. */
  pad = (nr: string): string => (nr.length === this.#digits ? nr.padEnd(this.length, '0') : nr)
  /** Account that does the work of a four-digit number of SKR03 or SKR04; "1776?" when the firm uses that number for something else. */
  std = (nr: string): string => {
    if (nr.length !== 4 || !this.#doing) return this.pad(nr)
    const free = nr.padEnd(this.length, '0')
    const there = this.#accounts.get(free)
    // Numbers outside the standard charts are accounts that a pack or the cash book has added itself.
    return this.#doing.get(nr) ?? (!there || (there.own && !standard[this.name].has(nr)) ? free : `${nr}?`)
  }
  /** What is missing behind a number like "1776?". */
  gap = (nr: string): string | null => {
    if (!nr.endsWith('?')) return null
    const wanted = nr.slice(0, -1)
    if (!this.own) return `Für „${standard[this.name].get(wanted)?.name ?? 'diesen Vorgang'}“ gibt es in diesem Kontenrahmen kein Konto.`
    return `Im Kontenrahmen „${this.own.name}“ fehlt ein Konto für „${standard[this.name].get(wanted)?.name ?? 'diesen Vorgang'}“ (${this.name.toUpperCase()} ${wanted}). Bitte unter Konten, Kontenrahmen zuordnen.`
  }
  get = (nr: string): Account | undefined => this.#accounts.get(nr) ?? this.#accounts.get(this.pad(nr))
  all = (): Account[] => [...this.#accounts.values()].sort((a, b) => a.nr.length - b.nr.length || a.nr.localeCompare(b.nr))
  isPersonal = (nr: string): boolean => nr.length === this.length + 1
  /** First digit 1-6 is a customer, 7-9 a supplier. */
  personalKind = (nr: string): 'customer' | 'supplier' => (Number(nr[0]) >= 7 ? 'supplier' : 'customer')
}

export interface ChartRow {
  nr: string
  name: string
  /** Four-digit account of the base chart whose work it does. */
  like: string | null
  /** Takes the postings of the program when several accounts do the same work. */
  main: number
  props: string
}

/** An account of a chart of the firm with everything it takes from its pattern; null while nothing says what it is. */
export function rowAccount(base: ChartName, row: Pick<ChartRow, 'nr' | 'name' | 'like' | 'props'>): Account | null {
  const pattern = row.like ? standard[base].get(row.like) : undefined
  const { auto, ...props } = json<Partial<Omit<Account, 'auto'>> & { auto?: VatCode | null }>(row.props, {})
  if (!pattern && !props.kind) return null
  return { ...pattern, ...props, auto: auto === undefined ? pattern?.auto : (auto ?? undefined), nr: row.nr, name: row.name, like: row.like ?? '' } as Account
}

const cache = new WeakMap<Db, Map<number, Chart>>()

export function getChart(db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>): Chart {
  let charts = cache.get(db)
  if (!charts) cache.set(db, (charts = new Map()))
  let chart = charts.get(client.id)
  if (!chart) charts.set(client.id, (chart = new Chart(db, client)))
  return chart
}

/** Call after changing accountOverrides or partners. */
export const forgetChart = (db: Db, clientId: number): void => void cache.get(db)?.delete(clientId)

/** Says for which chart something with account numbers was made: "skr03", or "own:7" for a chart of the firm. */
export const chartKey = (db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>): string => {
  const { own } = getChart(db, client)
  return own ? `own:${own.id}` : client.chart
}

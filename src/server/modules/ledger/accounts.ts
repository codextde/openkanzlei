import { type Account, type AccountKind, type ChartName, type EntryInput, LedgerError } from '../../../core/ledger/types.ts'
import { chartVatCode, type VatCode } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { forgetChart, getChart, standardChart } from './chart.ts'

/** What reports, VAT and returns read from an account. */
export type AccountFunctions = Partial<Omit<Account, 'nr' | 'name' | 'auto' | 'own' | 'like' | 'partnerId'>> & {
  /** Automatic VAT; null switches the one of `like` off. */
  auto?: VatCode | null
}
export interface ExtraAccount extends AccountFunctions {
  /** Four digits are filled up to the account length of the client. */
  nr: string
  name: string
  /** Account that gives everything not said here; without it `kind` is needed. */
  like?: string
}

const kinds: AccountKind[] = ['asset', 'liability', 'equity', 'revenue', 'expense', 'tax_in', 'tax_out', 'carry', 'stat']
const everything = (['skr03', 'skr04'] as ChartName[]).flatMap(standardChart)
const known = (read: (a: Account) => (string | undefined)[]) => new Set(everything.flatMap(read).filter((v): v is string => Boolean(v)))
/** Every value the reports can place. */
export const places = { hgb: known((a) => [a.hgb, a.hgbAlt]), bwa: known((a) => [a.bwa]), eur: known((a) => [a.eur]) }
const placeNames = { hgb: 'Position in Bilanz und GuV', hgbAlt: 'Position in Bilanz und GuV', bwa: 'Zeile der BWA', eur: 'Zeile der Anlage EÜR' }

/** Checks the functions of an account and gives them as they are stored. */
export function checkFunctions(nr: string, { auto, ...rest }: AccountFunctions): AccountFunctions {
  if (rest.kind && !kinds.includes(rest.kind)) throw new AppError(`Konto ${nr}: Die Kontenart „${rest.kind}“ gibt es nicht.`, 'kind')
  const code = auto ? chartVatCode(auto, rest.ustva) : undefined
  if (auto && !code) throw new AppError(`Konto ${nr}: Die Steuer „${auto}“ gibt es nicht.`, 'auto')
  for (const field of ['hgb', 'hgbAlt', 'bwa', 'eur'] as const) {
    if (rest[field] && !places[field === 'hgbAlt' ? 'hgb' : field].has(rest[field])) throw new AppError(`Konto ${nr}: ${placeNames[field]} „${rest[field]}“ gibt es nicht.`, field)
  }
  return { ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined && value !== '')), ...(auto === null ? { auto } : code && { auto: code }) }
}

/**
 * Adds ledger accounts to the chart of one client, for industry packs and imports. `source` names who brings them ("pack:hotel");
 * calling again with the same source updates them. Accounts of the user, and tax and kind of accounts with postings, stay as they are.
 */
export function registerAccounts(db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>, accounts: ExtraAccount[], options: { source: string }): { added: string[]; kept: { nr: string; reason: string }[] } {
  return db.tx(() => {
    const chart = getChart(db, client)
    const added = new Map<string, Account>()
    const kept: { nr: string; reason: string }[] = []
    for (const { nr: typed, name, like, ...functions } of accounts) {
      const nr = chart.pad(typed)
      if (!/^\d+$/.test(nr) || nr.length !== chart.length) throw new AppError(`Konto ${typed}: Sachkonten haben hier ${chart.length} Stellen.`, 'nr')
      if (!name.trim()) throw new AppError(`Konto ${nr}: Die Bezeichnung fehlt.`, 'name')
      // Packs name standard accounts; in a chart of the firm these can have another number.
      const base = like ? (added.get(chart.pad(like)) ?? (chart.own ? chart.get(chart.std(like)) : undefined) ?? chart.get(like)) : undefined
      if (like && !base) throw new AppError(`Konto ${nr}: Das Konto ${like}, von dem es die Eigenschaften nimmt, gibt es nicht.`, 'like')
      if (!base && !functions.kind) throw new AppError(`Konto ${nr}: Es fehlt ein Konto, von dem die Eigenschaften kommen, oder die Kontenart.`, 'like')
      const props = checkFunctions(nr, functions)

      const row = db.one<{ name: string; source: string | null }>('SELECT name, source FROM accountOverrides WHERE clientId = ? AND nr = ? AND hidden = 0', [client.id, nr])
      if (row && row.source !== options.source) {
        kept.push({ nr, reason: `Das Konto gibt es schon als „${row.name}“.` })
        continue
      }
      if (chart.own && !row && chart.get(nr) && !chart.get(nr)!.filled) {
        kept.push({ nr, reason: `Die Nummer gehört im Kontenrahmen „${chart.own.name}“ zu „${chart.get(nr)!.name}“.` })
        continue
      }
      const next = { ...base, ...props, auto: props.auto === null ? undefined : (props.auto ?? base?.auto), nr, name } as Account
      const now = chart.get(nr)
      if (now && (now.kind !== next.kind || now.auto !== next.auto) && isUsed(db, client.id, nr)) {
        kept.push({ nr, reason: 'Auf dem Konto ist gebucht, Art und Steuer bleiben.' })
        continue
      }
      db.run('INSERT INTO accountOverrides (clientId, nr, name, basedOn, props, source) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, basedOn = excluded.basedOn, props = excluded.props, source = excluded.source, hidden = 0', [client.id, nr, name.trim().slice(0, 80), base?.nr ?? null, JSON.stringify(props), options.source])
      added.set(nr, next)
    }
    forgetChart(db, client.id)
    return { added: [...added.keys()], kept }
  })
}

/** Takes the accounts of one source out again; those with postings stay. */
export function unregisterAccounts(db: Db, client: Pick<Client, 'id'>, source: string): { removed: string[]; kept: string[] } {
  return db.tx(() => {
    const all = db.all<{ nr: string }>('SELECT nr FROM accountOverrides WHERE clientId = ? AND source = ? ORDER BY nr', [client.id, source]).map((a) => a.nr)
    const kept = all.filter((nr) => isUsed(db, client.id, nr))
    const removed = all.filter((nr) => !kept.includes(nr))
    for (const nr of removed) db.run('DELETE FROM accountOverrides WHERE clientId = ? AND nr = ? AND source = ?', [client.id, nr, source])
    forgetChart(db, client.id)
    return { removed, kept }
  })
}

/** The accounts people see and choose from: what the program adds to a chart of the firm shows up once it is booked. */
export function visibleAccounts(db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>): Account[] {
  const chart = getChart(db, client)
  if (!chart.own) return chart.all()
  const used = new Set(db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ?', [client.id]).map((r) => r.account))
  return chart.all().filter((a) => !a.filled || used.has(a.nr))
}

/** Stops a typed number that is no account of the chart of the firm. */
export function checkTyped(db: Db, client: Pick<Client, 'id' | 'chart' | 'accountLength'>, entry: Pick<EntryInput, 'account' | 'contra'>): void {
  const chart = getChart(db, client)
  if (!chart.own) return
  for (const field of ['account', 'contra'] as const) {
    const a = chart.get(entry[field])
    if (a?.filled && !isUsed(db, client.id, a.nr)) throw new LedgerError(`Konto ${entry[field]} gibt es im Kontenrahmen „${chart.own.name}“ nicht.`, field)
  }
}

export const isUsed = (db: Db, clientId: number, nr: string): boolean => db.value('SELECT 1 FROM postings WHERE clientId = ? AND account = ? LIMIT 1', [clientId, nr]) !== null

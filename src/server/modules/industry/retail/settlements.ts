import { addDays, addMonths, formatDate } from '../../../../core/dates.ts'
import { type FeeKind, feeFactOf, feeKinds, type FeeTax, feeTaxOn, taxesOf, taxOnInvoice } from '../../../../core/industry/retail/feeTax.ts'
import { convert, proposal, type ProposalLine } from '../../../../core/industry/retail/proposal.ts'
import { payoutNames, type Platform, platforms, rowTypes, type Settlement, type SettlementRow } from '../../../../core/industry/retail/types.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import { isVatCode, vatRules } from '../../../../core/vat/codes.ts'
import { inSpan, ossCountry, waiverSince } from '../../../../core/vat/oss.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { readRow, readRows } from '../../../rows.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { euRegistration, thresholdWaiver, vatSettings } from '../../vat/service.ts'
import { type Shop, shopOf } from './settings.ts'

interface Stored {
  id: number
  platform: Platform
  payoutId: string
  date: string
  start: string
  end: string
  currency: string
  total: number
  amount: number
  documentId: number | null
  entryIds: string
}
export interface SettlementHead extends Omit<Stored, 'entryIds'> {
  status: 'open' | 'booked'
  /** What the platform paid but its lines do not explain. */
  difference: number
}
export interface Line extends ProposalLine {
  taxKey: string | null
}
export interface BookLine {
  key: string
  account: string | null
  taxKey: string | null
  country: string | null
  vatRate: number | null
  amount: number
}

const columns = 'id, platform, payoutId, date, start, end, currency, total, amount, documentId, entryIds'
/** Entries of a settlement that are still there and not reversed. */
const liveEntries = (db: Db, clientId: number, ids: number[]): number[] =>
  ids.filter((id) => db.value('SELECT 1 FROM entries e WHERE id = ? AND clientId = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [id, clientId]))
const head = (db: Db, clientId: number, { entryIds, ...s }: Stored): SettlementHead => ({ ...s, status: liveEntries(db, clientId, json<number[]>(entryIds, [])).length ? 'booked' : 'open', difference: s.total - s.amount })

export const settlementsOf = (db: Db, clientId: number, fy: FiscalYear): SettlementHead[] =>
  readRows('Abrechnung', db.all<Stored>(`SELECT ${columns} FROM retailSettlements WHERE clientId = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC`, [clientId, fy.start, fy.end]), (s) => head(db, clientId, s))

function stored(db: Db, clientId: number, id: number): Stored & { settlement: Settlement } {
  const row = db.one<Stored & { rows: string; payouts: string }>('SELECT * FROM retailSettlements WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
  return readRow('Abrechnung', row, () => ({ ...row, settlement: { platform: row.platform, payoutId: row.payoutId, date: row.date, from: row.start, to: row.end, currency: row.currency, total: row.total, rows: json(row.rows, []), payouts: json(row.payouts, []) } }))
}

export const euSale = (r: SettlementRow): boolean => (r.type === 'sale' || r.type === 'refund') && !r.marketTax && Boolean(r.country && r.country !== 'DE' && ossCountry(r.country))
/** Sales on which the registration for the One-Stop-Shop gives up the threshold (§ 3f Satz 4 UStG); what goes back follows its sale. `unsure`: money back for a sale the program does not know. */
export function waivedSales(db: Db, client: Client): { waived: (r: SettlementRow) => boolean; unsure: (r: SettlementRow) => boolean } {
  const waiver = thresholdWaiver(db, client)
  let sold: Map<string, string> | undefined
  const soldOn = (order: string) =>
    (sold ??= new Map(db.all<{ rows: string }>('SELECT rows FROM retailSettlements WHERE clientId = ? ORDER BY start DESC', [client.id])
      .flatMap((s) => json<SettlementRow[]>(s.rows, [])).filter((r) => r.type === 'sale' && r.order).map((r) => [r.order!, r.date]))).get(order)
  // Goods come back within months, so a year after the registration began or ended the day of the refund is enough.
  const near = (day: string) => waiver !== null && [waiver.from, waiver.until && addDays(waiver.until, 1)].some((d) => d && day >= d && day < addMonths(d, 12))
  return {
    waived: (r) => waiver !== null && inSpan(waiver, (r.type === 'refund' && r.order && soldOn(r.order)) || r.date),
    unsure: (r) => r.type === 'refund' && near(r.date) && !(r.order && soldOn(r.order)),
  }
}
/** Nobody has said whether the client is registered for the One-Stop-Shop, and from 2027 the tax of these sales hangs on it (§ 3f Satz 4 UStG). */
const asksRegistration = (db: Db, client: Client, shop: Shop, rows: SettlementRow[]): boolean =>
  (client.vatMethod === 'none' || shop.oss === false) && !vatSettings(client).noOss && euRegistration(db, client) === null && rows.some((r) => r.type === 'sale' && euSale(r) && r.date >= waiverSince)

function linesOf(db: Db, client: Client, shop: Shop, s: Settlement): Line[] {
  const chart = getChart(db, client)
  return proposal(s, { rate: shop.rate, oss: shop.oss ?? true, ...waivedSales(db, client), small: client.vatMethod === 'none', feeRules: shop.feeRules, accounts: shop.accounts }).map((l) => {
    const needsKey = l.vatRate !== null && (l.vatRate === 7 || l.vatRate === 19) && client.vatMethod !== 'none' && l.account && !chart.get(l.account)?.auto
    return { ...l, taxKey: needsKey ? (l.vatRate === 7 ? '2' : '3') : null }
  })
}
/** Invoice of the marketplace for the time of a settlement, if it is among the documents and says how it is taxed. */
function invoiceFor(db: Db, clientId: number, s: Settlement): { documentId: number; name: string; date: string; tax: FeeTax } | null {
  const rows = db.all<{ id: number; name: string; date: string; text: string }>(
    `SELECT id, COALESCE(number, title, name) AS name, date, text FROM documents WHERE clientId = $clientId AND deletedAt IS NULL AND limited = 0 AND kind IN ('invoice_in', 'receipt', 'other') AND text IS NOT NULL AND date BETWEEN $from AND $to
       AND (partnerName LIKE $who OR title LIKE $who OR name LIKE $who) ORDER BY date DESC, id DESC LIMIT 20`, { clientId, from: s.from, to: addDays(s.to, 35), who: `%${s.platform}%` })
  for (const { id, text, ...r } of rows) {
    const tax = taxOnInvoice(text)
    if (tax) return { ...r, documentId: id, tax }
  }
  return null
}
export interface FeeQuestion {
  kind: FeeKind
  tax: FeeTax
  /** The day this holds from, for this settlement or an earlier one. */
  from: string
  confirmed: boolean
  options: FeeTax[]
}
/** How the fees of a settlement are taxed, why, and whether somebody has to look at the invoice. */
function feesOf(db: Db, client: Client, shop: Shop, s: Settlement) {
  const kinds = feeKinds.filter((k) => s.rows.some((r) => r.type === k))
  const list = kinds.map((kind): FeeQuestion => ({ kind, ...feeTaxOn(s.platform, kind, s.to, shop.feeRules), options: taxesOf(kind) }))
  const facts = [...new Set(kinds.map((k) => feeFactOf(s.platform, k)).filter((f) => f !== undefined))]
  const ask = list.some((f) => !f.confirmed && !feeFactOf(s.platform, f.kind)?.sure)
  return { list, ask, facts: facts.map(({ text, source, checked }) => ({ text, source, checked })), invoice: ask ? invoiceFor(db, client.id, s) : null }
}
/** What the platform itself gave for the foreign money: units for one euro. */
function exchangeRate(s: Settlement): number | null {
  const known = s.currency === 'EUR' ? [] : s.payouts.filter((p) => p.euro)
  const euro = sum(known.map((p) => p.euro!))
  return euro ? Math.round((sum(known.map((p) => p.amount)) / euro) * 1e5) / 1e5 : null
}

export function settlementDetail(db: Db, client: Client, id: number) {
  const row = stored(db, client.id, id)
  const shop = shopOf(db, client)
  const chart = getChart(db, client)
  const s = row.settlement
  const lines = linesOf(db, client, shop, s)
  const { waived } = waivedSales(db, client)
  const entries = liveEntries(db, client.id, readRow('Abrechnung', row, () => json<number[]>(row.entryIds, []))).map((entryId) => getEntry(db, client.id, entryId))
  const clearing = shop.clearing[row.platform]
  const { settlement: _, entryIds: __, ...plain } = row
  return {
    ...head(db, client.id, { ...plain, entryIds: row.entryIds }), payouts: s.payouts.map(({ date, amount, kind }) => ({ date, amount, name: payoutNames[kind ?? 'payout'] })), rate: exchangeRate(s), lines, clearing, transit: shop.transit,
    names: Object.fromEntries([clearing, shop.transit, ...lines.flatMap((l) => (l.check === 'small' ? [shop.accounts.oss ?? '', shop.accounts.small ?? ''] : (l.account ?? '')))].filter(Boolean).map((nr) => [nr, chart.get(nr)?.name ?? ''])),
    fees: feesOf(db, client, shop, s),
    /** Sales to other EU countries, and nobody has said yet where they are taxed. */
    askEu: shop.oss === null && client.vatMethod !== 'none' && s.rows.some((r) => euSale(r) && !waived(r)),
    askOss: asksRegistration(db, client, shop, s.rows),
    entries: entries.map((e) => ({ id: e.id, date: e.date, text: e.text, amount: e.amount, account: e.account, contra: e.contra, side: e.side, locked: e.journalNo !== null })),
  }
}

const label = (platform: Platform, l: ProposalLine): string => [platforms[platform], rowTypes[l.type], l.country, l.vatRate ? `${l.vatRate} %` : null].filter(Boolean).join(' ').slice(0, 60)

/** Books a settlement on its clearing account, which runs to zero with the payout. Lines may be split or moved, their sum stays. */
export function bookSettlement(db: Db, client: Client, i: { id: number; lines: BookLine[]; fxRate: number | null }, userId: number | null): number[] {
  return db.tx(() => {
    const row = stored(db, client.id, i.id)
    if (liveEntries(db, client.id, json<number[]>(row.entryIds, [])).length) throw new AppError('Diese Abrechnung ist schon gebucht.')
    const shop = shopOf(db, client)
    const chart = getChart(db, client)
    const s = row.settlement
    if (asksRegistration(db, client, shop, s.rows)) throw new AppError('Bitte zuerst angeben, ob der Mandant zum One-Stop-Shop angemeldet ist. Davon hängt ab 2027 ab, in welchem Land seine Verkäufe versteuert werden (§ 3f UStG).')
    const foreign = s.currency !== 'EUR'
    if (foreign && !i.fxRate) throw new AppError(`Die Abrechnung lautet auf ${s.currency}. Bitte den Umrechnungskurs angeben.`, 'fxRate')
    const proposed = new Map(linesOf(db, client, shop, s).map((l) => [l.key, l]))
    for (const l of proposed.values()) {
      const given = sum(i.lines.filter((x) => x.key === l.key).map((x) => x.amount))
      if (given !== l.amount) throw new AppError(`„${label(s.platform, l)}“ muss zusammen ${formatEuro(l.amount).replace('€', s.currency === 'EUR' ? '€' : s.currency)} ergeben.`, 'amount')
    }
    const lines = i.lines.filter((l) => l.amount !== 0)
    const checked = lines.map((l) => {
      const from = proposed.get(l.key)
      if (!from) throw new AppError('Die Abrechnung hat sich geändert. Bitte neu öffnen.')
      if (!l.account) throw new AppError(`Bitte ein Konto für „${label(s.platform, from)}“ wählen.`, 'account')
      const account = chart.get(l.account)
      if (!account) throw new AppError(`Das Konto ${l.account} gibt es nicht.`, 'account')
      const oss = account.auto === 'OSS'
      if (oss && !(l.country && ossCountry(l.country) && l.vatRate)) throw new AppError(`Für „${label(s.platform, from)}“ fehlen Land oder Steuersatz.`, 'country')
      const own = account.auto && isVatCode(account.auto) && vatRules[account.auto].direction === 'out' && !oss && !l.taxKey ? vatRules[account.auto].rate : null
      if (own && l.vatRate && own !== l.vatRate && client.vatMethod !== 'none') throw new AppError(`Das Konto ${account.nr} rechnet mit ${own} %, die Zeile „${label(s.platform, from)}“ steht auf ${l.vatRate} %.`, 'account')
      return { ...l, account: account.nr, from, oss }
    })
    const clearing = shop.clearing[s.platform]
    const amounts = foreign ? convert(checked.map((l) => l.amount), i.fxRate!) : checked.map((l) => l.amount)
    const paid = foreign ? s.payouts.map((p) => p.euro ?? Math.round(p.amount / i.fxRate!)) : s.payouts.map((p) => p.amount)
    const money = (amount: number, original: number) => ({ amount: Math.abs(amount), side: 'S' as const, ...(foreign ? { currency: s.currency, fxAmount: Math.abs(original), fxRate: i.fxRate } : {}) })
    const common = { doc1: s.payoutId.slice(0, 36), documentId: row.documentId, origin: `retail:${s.platform}:${s.payoutId}` }
    const entries: EntryInput[] = [
      ...checked.map((l, n) => ({
        ...common, ...money(amounts[n]!, l.amount), date: l.from.date, account: l.amount > 0 ? clearing : l.account, contra: l.amount > 0 ? l.account : clearing, taxKey: l.taxKey || null,
        ...(l.oss ? { country: ossCountry(l.country!)!.code, vatRate: l.vatRate } : {}), text: label(s.platform, { ...l.from, country: l.country, vatRate: l.vatRate }),
      })),
      ...s.payouts.map((p, n) => ({ ...common, ...money(paid[n]!, p.amount), date: p.date, account: p.amount > 0 ? shop.transit : clearing, contra: p.amount > 0 ? clearing : shop.transit, text: `${platforms[s.platform]} ${payoutNames[p.kind ?? 'payout']} ${formatDate(p.date)}` })),
    ].filter((e) => e.amount > 0)
    if (entries.length === 0) throw new AppError('Es gibt nichts zu buchen.')
    const ids = post(db, client.id, entries, { userId, origin: 'import' })
    db.update('retailSettlements', row.id, { entryIds: JSON.stringify(ids), bookedAt: new Date().toISOString(), bookedBy: userId })
    return ids
  })
}

export function undoSettlement(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    const row = stored(db, client.id, id)
    for (const entryId of liveEntries(db, client.id, json<number[]>(row.entryIds, []))) {
      if (getEntry(db, client.id, entryId).journalNo === null) deleteEntry(db, client.id, entryId, userId)
      else reverseEntry(db, client.id, entryId, { userId, text: `Storno ${platforms[row.platform]} ${row.payoutId}`.slice(0, 60) })
    }
    db.update('retailSettlements', id, { entryIds: '[]', bookedAt: null, bookedBy: null })
  })
}

export function removeSettlement(db: Db, client: Client, id: number): void {
  const row = stored(db, client.id, id)
  if (liveEntries(db, client.id, json<number[]>(row.entryIds, [])).length) throw new AppError('Diese Abrechnung ist gebucht. Bitte zuerst die Buchungen zurücknehmen.')
  db.remove('retailSettlements', id)
}

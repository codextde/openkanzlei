import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYearsOf, isPartnership } from './books.ts'
import { gewstFigures, suggest } from './corporate.ts'
import type { Outcome } from './figures.ts'
import { formIn, originalOf, taxedAs } from './formChange.ts'
import { festForm, festFormFor } from './forms/fest.ts'
import { type Data, Reader, type Suggestions, withAutomatic } from './forms/types.ts'
import { paysTradeTax } from './incomeKind.ts'
import { festFromBooks, limitedFromBooks, partnersFromAccounts } from './partnerItems.ts'
import { type Allocation, allocatePartners, type LimitedAccount } from './partners.ts'
import { firstOwner, isSole, soleAssessment, soleReader } from './soleFest.ts'
import { dataOf, findReturn, isDone, type ReturnRow } from './store.ts'

export interface FestFigures {
  reader: Reader
  result: Allocation
}

function festReader(db: Db, client: Client, year: number, row: ReturnRow | null, more: (data: Data) => { entries: Record<string, string[]>; suggestions: Suggestions }): Reader {
  if (row && isDone(row) && row.filedData) return new Reader(festForm, JSON.parse(row.filedData) as Data)
  const data = row ? dataOf(row) : partnersFromAccounts(db, client, year)
  const [books, rest] = [festFromBooks(db, client, year), more(data)]
  return new Reader(festForm, withAutomatic(data, { ...books.entries, ...rest.entries }), { ...books.suggestions, ...rest.suggestions })
}

/** Where the accounts of the limited partners stood at the end of the year before. */
function accountsBefore(db: Db, client: Client, year: number): { accounts: Map<string, LimitedAccount>; assessed: boolean } | null {
  const row = findReturn(db, client.id, year, 'fest')
  if (!row && !fiscalYearsOf(db, client.id, year).length) return null
  const assessed = Boolean(row && isDone(row))
  const partners = (assessed ? json<Outcome | null>(row!.filedResult, null)?.partners : null) ?? festFigures(db, client, year, row).result.partners
  return { accounts: new Map(partners.flatMap((p) => (p.limited ? [[p.id, p.limited] as const] : []))), assessed }
}

/** Feststellung with the trade tax amounts the partners need for § 35 EStG and the accounts of § 15a EStG. */
export function festFigures(db: Db, owner: Client, year: number, row: ReturnRow | null = findReturn(db, owner.id, year, 'fest')): FestFigures {
  const client = formIn(db, owner, year)
  if (isSole(client)) {
    const data = row ? dataOf(row) : firstOwner(client)
    const reader = row && isDone(row) && row.filedData ? new Reader(festFormFor(JSON.parse(row.filedData) as Data), JSON.parse(row.filedData) as Data) : soleReader(db, client, year, data)
    return { reader, result: soleAssessment(reader) }
  }
  let before: ReturnType<typeof accountsBefore> = null
  const reader = festReader(db, client, year, row, (data) => {
    const trade: Suggestions = {}
    if (paysTradeTax(db, client)) {
      const { result } = gewstFigures(db, client, year)
      suggest(trade, 'trade', 'base', result.base, `Gewerbesteuer ${year}`)
      suggest(trade, 'trade', 'paid', result.tax, `Gewerbesteuer ${year}`)
    }
    // A corporation has no such accounts, and they do not pass on (§ 4 Abs. 2 Satz 2 UmwStG).
    before = isPartnership(taxedAs(db, originalOf(client), year - 1)) ? accountsBefore(db, originalOf(client), year - 1) : null
    const limited = limitedFromBooks(db, client, year, data, before)
    return { entries: limited.entries, suggestions: { ...trade, ...limited.suggestions } }
  })
  const result = allocatePartners(reader)
  for (const p of result.partners) {
    if (!p.limited) continue
    const entry = reader.list('limited').find((e) => e.text('partner') === p.id)!
    const typed = entry.item.values.deductedBefore
    const earlier = typeof typed === 'number' ? [{ year: year - 1, amount: typed }] : ((before as ReturnType<typeof accountsBefore>)?.accounts.get(p.id)?.history ?? [])
    p.limited.history = [...earlier.filter((h) => h.year >= year - 10), { year, amount: p.limited.deducted }]
  }
  return { reader, result }
}

/** Shares of the common profit, for the trade tax return: § 15a EStG does not touch it. */
export const allocateYear = (db: Db, client: Client, year: number): Allocation =>
  allocatePartners(festReader(db, client, year, findReturn(db, client.id, year, 'fest'), () => ({ entries: {}, suggestions: {} })))

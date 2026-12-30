import { addDays, makeDate, today, year } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYears } from '../../demo.ts'
import { type Batch, commitBatch, post } from '../ledger/service.ts'
import { recordEur } from './eur/filing.ts'
import { ownerKey, saveEurInput } from './eur/input.ts'
import { eurReturn } from './eur/return.ts'

const euro = (amount: number) => Math.round(amount * 100)

/** Interest of the year before, and its Anlage EÜR typed into Mein ELSTER. */
export function demoEur(db: Db, userId: number): void {
  const owners = [
    { key: 'linde', bank: '1800', interest: [['7310', 712.5, 'Zinsen Betriebsmittelkredit']], carried: [16_400, 171_600, 38_200], day: 14 },
    { key: 'weber', bank: '1200', interest: [['2126', 1_180, 'Zinsen Praxisdarlehen'], ['2118', 164.3, 'Zinsen Kontokorrent']], carried: [-212_500, 684_000, 0], day: 8 },
  ] as const
  for (const { key, bank, interest, carried: [overdrawing, withdrawals, deposits], day } of owners) {
    const client = demoClient(db, key)
    const fy = demoYears(db, key)[1]!
    const y = year(fy.end)
    const quarters = [`${y}-03-31`, `${y}-06-30`, `${y}-09-30`, `${y}-12-31`]
    post(db, client.id, quarters.flatMap((date) => interest.map(([account, amount, text]) => ({ date, amount: euro(amount), side: 'H' as const, account: bank, contra: account, text }))), { userId })
    for (const batch of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND fiscalYearId = ? AND status = 'open' ORDER BY start, id", [client.id, fy.id])) commitBatch(db, client.id, batch.id, userId)
    saveEurInput(db, client, fy, { people: { [ownerKey]: { carried: { overdrawing: euro(overdrawing), withdrawals: euro(withdrawals), deposits: euro(deposits) } } } }, userId)
    // The form of a year to come may not be known yet.
    if (eurReturn(db, client, fy).findings.some((f) => f.level === 'error')) continue
    const date = [makeDate(y + 1, 5, day), addDays(today(), -8)].sort()[0]!
    const id = recordEur(db, client, fy, { date, ticket: `et${date.replaceAll('-', '')}000${client.number}`, confirmed: true }, userId)
    db.update('filings', id, { createdAt: `${date}T09:20:00.000Z` })
    db.run('UPDATE filingLog SET at = ? WHERE filingId = ?', [`${date}T09:35:00.000Z`, id])
  }
}

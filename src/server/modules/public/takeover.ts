import { z } from 'zod'
import { splitCsv } from '../../../core/bank/csv.ts'
import { addDays, isDate, year } from '../../../core/dates.ts'
import { parseCents } from '../../../core/money.ts'
import { AppError } from '../../module.ts'
import { savePartner } from '../ledger/service.ts'
import { isA, under } from '../../../core/public/accounts.ts'
import { body, type Books, requireAccount, requireProduct } from './base.ts'
import { payableFor, receivableFor } from './items.ts'
import { requireYear } from './statements.ts'

const iso = (text: string): string => {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text)
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : text
}

/**
 * Open items of the program used before: "Kassenzeichen;Name;Text;Betrag;Fällig am;Konto;Produkt". Their sum is already
 * in the opening balance, so nothing is booked; the closing compares both.
 */
export function takeOver(b: Books, firstYear: number, text: string): number {
  const fy = requireYear(b, firstYear)
  if (b.db.value('SELECT 1 FROM publicItems WHERE clientId = ? LIMIT 1', [b.clientId])) throw new AppError('Es gibt schon Posten. Übernehmen lässt sich der alte Bestand nur am Anfang.')
  const rows = splitCsv(text, text.includes(';') ? ';' : ',').filter((r) => r.length >= 7 && parseCents(r[3]!.trim()) !== null)
  if (!rows.length) throw new AppError('Die Datei braucht sieben Spalten: Kassenzeichen, Name, Text, Betrag, Fällig am, Konto, Produkt.')
  const people = new Map(b.db.all<{ id: number; name: string }>('SELECT id, name FROM partners WHERE clientId = ?', [b.clientId]).map((p) => [p.name.toLowerCase(), p.id]))
  const date = addDays(fy.start, -1)
  b.db.tx(() => {
    for (const cells of rows) {
      const [reference, name, reason, sum, due, nr, product] = cells.map((c) => c.trim()) as [string, string, string, string, string, string, string]
      if (!reference || name.length < 2) throw new AppError(`Zeile „${cells.join(' ')}“: Kassenzeichen oder Name fehlt.`)
      const day = iso(due)
      if (!isDate(day)) throw new AppError(`${name}: Das Datum „${due}“ stimmt nicht.`)
      const account = requireAccount(b, nr, ['income', 'expense', 'asset', 'liability'])
      requireProduct(b, product)
      const direction = isA(b.profile, 'expense', account) || under(b.profile.owed, account) ? 'out' : 'in'
      if (!people.has(name.toLowerCase())) people.set(name.toLowerCase(), savePartner(b.db, b.client, { name: name.slice(0, 120), kind: direction === 'in' ? 'customer' : 'supplier' }))
      b.db.insert('publicItems', { clientId: b.clientId, direction, kind: 'main', reference: reference.replace(/[.\s]/g, ''), partnerId: people.get(name.toLowerCase())!, text: (reason || 'Übernommener Posten').slice(0, 200), amount: parseCents(sum)!, date, due: day, originalDue: day, account, counter: direction === 'in' ? receivableFor(b, account) : payableFor(b, account), product, year: year(day) })
    }
  })
  return rows.length
}

export const takeOverApi = {
  takeOver: body('bank:commit', { year: z.number().int(), text: z.string().min(10).max(5_000_000) }, (c, i) => {
    const count = takeOver(c, i.year, i.text)
    c.audit('import', 'publicItem', null, { year: i.year, count })
    return { count }
  }),
}

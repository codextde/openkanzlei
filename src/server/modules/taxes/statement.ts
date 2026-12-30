import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { client, zCents, zDate } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { addPayment, dues, saveAmount, zPeriod } from './account.ts'
import { type TaxName, taxNames } from './states.ts'

const zLine = z.object({
  tax: z.enum(Object.keys(taxNames) as [TaxName, ...TaxName[]]), kind: z.enum(['assessment', 'interest', 'fee']), period: zPeriod, due: zDate,
  amount: zCents, paid: zCents, paidOn: zDate.nullable(),
})
type Line = z.infer<typeof zLine>

/** Where a line of the statement belongs. A quarter of the income, corporation or trade tax is a prepayment. */
function placeOfLine(l: Line) {
  const year = Number(l.period.slice(0, 4))
  const quarter = l.kind === 'assessment' && (l.tax === 'est' || l.tax === 'kst' || l.tax === 'gewst') ? Number(l.period.match(/Q(\d)/)?.[1] ?? 0) || null : null
  return { year, quarter, kind: quarter ? ('prepayment' as const) : l.kind, period: quarter || l.period.length === 4 ? null : l.period }
}

export const statementApi = {
  /** The tax office's own statement, line by line: what is missing here is added, what differs becomes a line of its own. */
  saveStatement: client('steuern:write', { date: zDate, lines: z.array(zLine).min(1, 'Bitte mindestens eine Zeile ausfüllen').max(200) }, (c, i) => {
    requireStaff(c.user)
    const done = { added: 0, same: 0, changed: 0, payments: 0 }
    c.db.tx(() => {
      for (const line of i.lines) {
        const place = placeOfLine(line)
        const rows = () => dues(c.db, c.clientId).filter((d) => d.tax === line.tax && d.year === place.year && d.kind === place.kind && d.quarter === place.quarter && d.period === place.period).reverse()
        const known = rows()
        const difference = line.amount - sum(known.map((d) => d.amount))
        const note = known.length ? `Abweichung laut Kontoauszug vom ${formatDate(i.date)}` : null
        if (difference === 0 && known.length) done.same++
        else if (difference !== 0) {
          if (place.quarter && known[0]) c.db.update('taxDues', known[0].id, { main: known[0].main + difference, note })
          else if (place.quarter) c.db.insert('taxDues', { clientId: c.clientId, tax: line.tax, ...place, due: line.due, main: difference, createdAt: new Date().toISOString() })
          else saveAmount(c.db, c.clientId, { tax: line.tax, year: place.year, period: place.period, kind: line.kind, due: line.due, main: difference, note })
          done[known.length ? 'changed' : 'added']++
        }
        const now = rows()
        let rest = line.paid - sum(now.map((d) => d.paid))
        if (!line.paid || !rest) continue
        done.payments++
        for (const [n, d] of now.entries()) {
          const part = n === now.length - 1 ? rest : Math.sign(rest) * Math.min(Math.abs(rest), Math.sign(d.open) === Math.sign(rest) ? Math.abs(d.open) : 0)
          if (part) addPayment(c.db, c.client, d.id, { date: line.paidOn ?? line.due, amount: part, note: `Kontoauszug vom ${formatDate(i.date)}` }, c.user.id)
          rest -= part
        }
      }
    })
    c.audit('statement', 'taxAccount', c.clientId, i)
    return done
  }),
}

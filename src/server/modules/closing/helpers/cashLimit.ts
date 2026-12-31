import { z } from 'zod'
import { formatEuro, sum } from '../../../../core/money.ts'
import { isOpen, type Over, overCashLimit } from '../../cash/limit.ts'
import { refusedCosts, type RefusedPart } from '../../cash/limitCosts.ts'
import { fiscalYear } from '../../clients/index.ts'
import { accountOf } from '../../reports/data.ts'
import { closingAccount } from './accounts.ts'
import { balanceWithout, bookedDrafts, type Draft, type Helper, type HelperScope } from './frame.ts'

const zCashLimit = z.object({ share: z.enum(['whole', 'excess']).default('whole') })
export type CashLimitInput = z.output<typeof zCashLimit>

const nameOf = (o: Over) => [...new Set(o.payments.map((p) => [p.name, p.doc].filter(Boolean).join(', ')))].slice(0, 2).join('; ')

/** One entry per account and book, never more than there is on the account: credit notes and corrections may have taken it off again. */
function draftsOf(s: HelperScope, refused: string, parts: RefusedPart[]): Draft[] {
  // Under the cash basis the invoice may stand in another year than the payment.
  const accrual = s.client.profitMethod === 'bilanz'
  const meals = bookedDrafts(s.db, s.fy, 'entertainment')
  return [...new Set(parts.map((p) => p.account))].sort().flatMap((account) => {
    // What the 30 % for business meals took from the account belongs to the whole that is refused here.
    let left = accrual ? Math.max(0, balanceWithout(s, 'cashLimit', account, 'tax') + sum(meals.filter((b) => b.credit === account).map((b) => b.amount))) : Infinity
    return (['all', 'tax'] as const).map((book) => {
      const amount = Math.min(left, sum(parts.filter((p) => p.account === account && p.book === book).map((p) => p.amount)))
      left -= amount
      return { key: book === 'all' ? account : `${account}:tax`, debit: refused, credit: account, amount, book, text: 'Bar über 10.000 €, nicht abziehbar' }
    })
  })
}

/** Costs paid in cash above the limit of Regulation (EU) 2024/1624 move to the costs that are not deductible. */
export const cashLimitHelper: Helper<CashLimitInput> = {
  title: 'Barzahlungen über 10.000 €', law: '§ 4 Abs. 5 Satz 1 Nr. 14 EStG', applies: () => true, input: zCashLimit,
  plan(s, { share }) {
    const refused = closingAccount(s.client, s.chart, 'otherRefused')
    const cases = overCashLimit(s.db, s.client).filter((o) => o.way === 'out').map((over) => ({ over, ...refusedCosts(s.db, s.client, over, share) }))
      .map((c) => ({ ...c, parts: c.parts.filter((p) => p.fiscalYearId === s.fy.id), elsewhere: c.parts.filter((p) => p.fiscalYearId !== s.fy.id).map((p) => p.fiscalYearId), paidNow: c.over.payments.some((p) => p.date >= s.fy.start && p.date <= s.fy.end) }))
      .filter((c) => c.parts.length || c.paidNow)
    const parts = cases.flatMap((c) => c.parts)
    const drafts = draftsOf(s, refused, parts)
    const now = cases.filter((c) => c.paidNow && isOpen(c.over))
    const [open, waiting, assets] = [sum(now.map((c) => c.open)), sum(now.map((c) => c.waiting)), [...new Set(now.flatMap((c) => c.assets))]]
    const years = [...new Set(now.flatMap((c) => c.elsewhere))].map((id) => fiscalYear(s.db, s.client.id, id).name)
    const goods = s.client.profitMethod === 'bilanz' && parts.some((p) => accountOf(s.chart, p.account).hgb?.startsWith('guv.5'))
    return {
      steps: cases.map((c) => ({ label: nameOf(c.over), text: `bar bezahlt ${formatEuro(c.over.total)}`, amount: sum(c.parts.map((p) => p.amount)) })),
      drafts,
      notes: [
        ...(assets.length ? [`Bar gekauft und noch nicht im Anlagenverzeichnis: ${assets.join(', ')}. Dort ist jedes Jahr die Abschreibung nicht abziehbar. Bitte zuerst die Anlage erfassen und abschreiben.`] : []),
        ...(waiting ? [`${formatEuro(waiting)} stehen erst im Kassenbuch. Sie zählen hier, sobald der Tag abgeschlossen und gebucht ist.`] : []),
        ...(years.length ? [`Der Aufwand zu einer Barzahlung dieses Jahres steht in ${years.join(' und ')}. Buchen Sie ihn dort um. Ist das Jahr schon abgeschlossen, gehört er in die berichtigte Steuererklärung.`] : []),
        ...(goods ? ['Der Wareneinsatz sinkt um diesen Betrag. In der Gewinn- und Verlustrechnung steht er danach bei den sonstigen betrieblichen Aufwendungen.'] : []),
      ],
      ...(open ? { missing: `Zu Barzahlungen über ${formatEuro(open)} fehlt die Rechnung in der Buchführung` } : {}),
    }
  },
}

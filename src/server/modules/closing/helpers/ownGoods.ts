import { z } from 'zod'
import { eaterShare, flatRateYears, goodsTaken, trades, type Trade } from '../../../../core/closing/ownGoods.ts'
import { endOfMonth, formatMonth, year } from '../../../../core/dates.ts'
import { type Cents, round, sum } from '../../../../core/money.ts'
import { corporations, zDate } from '../../../module.ts'
import { type AccountKey, closingAccount } from './accounts.ts'
import { balanceWithout, type Draft, type Helper, type Step } from './frame.ts'

const zGoods = z.object({
  trade: z.enum(Object.keys(trades) as [Trade, ...Trade[]]).nullable().default(null),
  people: z.array(z.object({ name: z.string().trim().min(2, 'Name fehlt').max(80), birth: zDate.nullable().default(null) })).max(20).default([]),
  /** One entry a month instead of one at the end of the year. */
  monthly: z.boolean().default(false),
})
const rates = [{ field: 'reduced', percent: 7, account: 'goodsReduced' }, { field: 'full', percent: 19, account: 'goodsFull' }] as const satisfies { field: 'reduced' | 'full'; percent: number; account: AccountKey }[]

/** Food and drinks for the owner's household at the amounts the ministry publishes. */
export const ownGoods: Helper<z.output<typeof zGoods>> = {
  title: 'Sachentnahmen', law: '§ 6 Abs. 1 Nr. 4 EStG, § 148 AO', applies: (c) => !corporations.includes(c.legalForm) && c.legalForm !== 'privat' && c.legalForm !== 'freiberufler' && c.legalForm !== 'partg', input: zGoods,
  plan(s, { trade, people, monthly }) {
    if (!trade || !people.length) return { steps: [], drafts: [], notes: [] }
    const months = goodsTaken(trade, people, s.fy.start, s.fy.end)
    const name = String(year(s.fy.end))
    if (!months) return { steps: [], drafts: [], notes: [], missing: `Pauschbeträge gibt es hier für ${flatRateYears[0]} bis ${flatRateYears.at(-1)}, nicht für alle Monate von ${s.fy.name}` }
    const vat = s.client.vatMethod !== 'none'
    const privateAccount = closingAccount(s.client, s.chart, 'privateUse')
    const count = sum(people.map((p) => eaterShare(p.birth, s.fy.end)))
    const steps: Step[] = [{ label: `${trades[trade]}, ${count.toLocaleString('de-DE')} ${count === 1 ? 'Person' : 'Personen'}`, strong: true }]
    const drafts: Draft[] = []
    const add = (key: string, account: AccountKey, percent: number, amounts: Cents[], label: string) => {
      const nr = closingAccount(s.client, s.chart, account)
      const total = sum(amounts)
      const booked = -balanceWithout(s, 'ownGoods', nr) || 0
      steps.push({ label, amount: total }, ...(booked ? [{ label: `auf Konto ${nr} schon gebucht`, amount: -booked }] : []))
      const draft = (id: string, net: Cents, text: string, date?: string): Draft => ({ key: id, debit: privateAccount, credit: nr, amount: net + (vat ? round((net * percent) / 100) : 0), vat, text, date })
      if (!monthly) return void drafts.push(draft(key, total - booked, `Sachentnahmen ${name}${vat ? ` ${percent} %` : ''}`))
      // What was booked by hand covers the first months.
      let rest = booked
      amounts.forEach((amount, i) => {
        const covered = Math.min(rest, amount)
        rest -= covered
        const { month } = months[i]!
        drafts.push(draft(`${key}:${month.slice(0, 7)}`, amount - covered, `Sachentnahmen ${formatMonth(month)}`, endOfMonth(month)))
      })
    }
    if (vat) for (const r of rates) add(r.field, r.account, r.percent, months.map((m) => m[r.field]), `${r.percent === 7 ? 'Ermäßigter' : 'Voller'} Steuersatz, ohne Umsatzsteuer`)
    else add('free', 'goodsFree', 0, months.map((m) => m.reduced + m.full), 'Jahreswert')
    return { steps, drafts, notes: ['Die Werte gelten für Essen und Getränke. Tabak, Kleidung und anderes werden einzeln aufgezeichnet und gebucht, am besten auf einem eigenen Konto. Bei gemischten Betrieben zählt der höhere Wert.'] }
  },
}

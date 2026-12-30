import { z } from 'zod'
import { type InterestScale, interestScale, type InterestTerms } from '../../../../core/closing/accountInterest.ts'
import { entityOf } from '../../../../core/closing/entity.ts'
import { formatEuro } from '../../../../core/money.ts'
import { corporations } from '../../../module.ts'
import { closingAccount } from './accounts.ts'
import { type Draft, type Helper, type HelperScope, type Step, yearBalances } from './frame.ts'

const zPercent = z.number().min(0, 'Der Zinssatz kann nicht negativ sein.').max(30, 'Bitte den Zinssatz prüfen.')
const zAccounts = z.object({
  accounts: z.array(z.object({ account: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'), debit: zPercent.default(0), credit: zPercent.default(0), count: z.enum(['30/360', 'act/365']).default('30/360') })).max(30).default([]),
})
export type InterestInput = z.output<typeof zAccounts>

export interface AccountScale extends InterestScale {
  account: string
  name: string
  rates: InterestTerms
}
export function accountScales(s: HelperScope, { accounts }: InterestInput): AccountScale[] {
  const known = accounts.length ? yearBalances(s) : new Map<string, { opening: number }>()
  return accounts.map((a) => {
    const movements = s.db.all<{ date: string; amount: number }>(
      `SELECT e.date, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN entries o ON o.id = e.reversalOf
       WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.account = ? AND p.book IN ('all', 'hgb') AND p.phase <> 'open' AND COALESCE(e.origin, o.origin, '') NOT LIKE 'closing:accountInterest:%' GROUP BY e.date ORDER BY e.date`,
      [s.client.id, s.fy.id, a.account])
    return { account: a.account, name: s.chart.get(a.account)?.name ?? a.account, rates: a, ...interestScale(known.get(a.account)?.opening ?? 0, movements, s.fy.start, s.fy.end, a) }
  })
}

/** Interest on current accounts of partners and shareholders, by the balance of every day. */
export const accountInterest: Helper<InterestInput> = {
  title: 'Verzinsung von Verrechnungskonten', law: '§§ 352, 355 HGB', applies: (c) => c.profitMethod === 'bilanz' && Boolean(entityOf(c).owners), input: zAccounts,
  plan(s, input) {
    const scales = accountScales(s, input)
    const a = (key: Parameters<typeof closingAccount>[2]) => closingAccount(s.client, s.chart, key)
    const company = corporations.includes(s.client.legalForm)
    const steps = scales.flatMap((x): Step[] => [
      { label: `${x.account} ${x.name}`, strong: true }, ...(x.debit ? [{ label: `Zinsen auf die Schuld, ${x.rates.debit.toLocaleString('de-DE')} %`, amount: x.debit }] : []), ...(x.credit ? [{ label: `Zinsen auf das Guthaben, ${x.rates.credit.toLocaleString('de-DE')} %`, amount: -x.credit }] : []),
    ])
    const drafts = scales.flatMap((x): Draft[] => [
      { key: `${x.account}:debit`, debit: x.account, credit: a('interestIncome'), amount: x.debit, text: `Zinsen ${s.fy.name} Konto ${x.account}` },
      { key: `${x.account}:credit`, debit: a('interestPartner'), credit: x.account, amount: x.credit, text: `Zinsen ${s.fy.name} Konto ${x.account}` },
    ])
    const [owed, paid] = [scales.some((x) => x.debit), scales.some((x) => x.credit)]
    const notes = [
      ...(company && owed ? ['Der Zinssatz muss üblich sein. Zu wenig Zins ist eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG).'] : []),
      ...(!company && paid ? [`Zinsen an einen Mitunternehmer von zusammen ${formatEuro(scales.reduce((n, x) => n + x.credit, 0))} sind seine Sonderbetriebseinnahmen. Bitte in der Sonderbilanz buchen.`] : []),
    ]
    return { steps, drafts, notes }
  },
}

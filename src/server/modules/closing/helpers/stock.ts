import { z } from 'zod'
import { zCents } from '../../../module.ts'
import { type AccountKey, closingAccount } from './accounts.ts'
import { balanceWithout, type Draft, type Helper, type Step } from './frame.ts'

const kinds = { raw: 'Roh-, Hilfs- und Betriebsstoffe', goods: 'Waren', unfinished: 'Unfertige Erzeugnisse', unfinishedService: 'Unfertige Leistungen', finished: 'Fertige Erzeugnisse' } as const
type Kind = keyof typeof kinds

const zStock = z.object({
  counts: z.array(z.object({ kind: z.enum(Object.keys(kinds) as [Kind, ...Kind[]]), value: zCents.nonnegative(), note: z.string().trim().max(200).default('') })).max(20).default([]),
})
export const stockKinds: Record<string, string> = kinds

/** Stock on the last day as counted; the change goes through the P&L (§ 240 Abs. 2, § 253 Abs. 4 HGB). */
export const inventory: Helper<z.output<typeof zStock>> = {
  title: 'Bestandsveränderung', law: '§ 240 Abs. 2, § 253 Abs. 4 HGB', applies: (c) => c.profitMethod === 'bilanz', input: zStock,
  plan(s, { counts }) {
    const steps: Step[] = []
    const drafts: Draft[] = []
    for (const kind of Object.keys(kinds) as Kind[]) {
      const [stock, change] = [closingAccount(s.client, s.chart, `${kind}Stock` as AccountKey), closingAccount(s.client, s.chart, `${kind}Change` as AccountKey)]
      const before = balanceWithout(s, 'inventory', stock)
      const own = counts.filter((c) => c.kind === kind)
      if (!own.length && !before) continue
      const counted = own.reduce((total, c) => total + c.value, 0)
      steps.push({ label: `${kinds[kind]}: Buchwert vorher`, amount: before }, { label: `${kinds[kind]}: Bestand laut Inventur`, amount: own.length ? counted : undefined, text: own.length ? undefined : 'nicht eingegeben' })
      if (own.length) drafts.push({ key: kind, debit: stock, credit: change, amount: counted - before, text: `Bestandsveränderung ${kinds[kind]}` })
    }
    return { steps, drafts, notes: [] }
  },
}

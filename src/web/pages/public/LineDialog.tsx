import { useState } from 'react'
import { under } from '~/core/public/accounts.ts'
import { api } from '../../api.ts'
import { AccountInput, Field, Fields, MoneyInput, TextInput } from '../../kit/index.ts'
import type { PlanLine } from './BudgetPlan.tsx'
import { FormDialog, MeasureInput, ProductInput, type TownScope } from './shared.tsx'

/** One line of the budget. An empty amount in every year takes the line out. */
export function LineDialog({ scope: { clientId, year, info }, budgetId, supplement, line, onClose }: { scope: TownScope; budgetId: number; supplement: boolean; line: Partial<PlanLine>; onClose: () => void }) {
  const [form, setForm] = useState({ product: '', account: '', measure: '', amount: null as number | null, plan1: 0, plan2: 0, plan3: 0, commit1: 0, commit2: 0, commit3: 0, note: '', ...line, ...(line.note === null ? { note: '' } : {}) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveLines.useMutation({ success: 'Ansatz gespeichert', onSuccess: onClose })
  const invest = under(info.invest.out, form.account)
  const money = (key: 'plan1' | 'plan2' | 'plan3' | 'commit1' | 'commit2' | 'commit3', label: string) => <Field label={label}><MoneyInput value={form[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  const submit = () => {
    const { product, account, measure, amount, plan1, plan2, plan3, commit1, commit2, commit3, note } = form
    save.mutate({ clientId, budgetId, lines: [{ product, account, measure, amount: amount ?? 0, plan1, plan2, plan3, commit1: invest ? commit1 : 0, commit2: invest ? commit2 : 0, commit3: invest ? commit3 : 0, note: note || null }] })
  }
  return (
    <FormDialog title={line.id ? 'Ansatz ändern' : 'Ansatz eintragen'} action="Speichern" busy={save.isPending} disabled={!form.product || !form.account} onClose={onClose} onSubmit={submit}>
      <Fields>
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Konto" hint="Erträge 4, Aufwendungen 5, Investitionen 68 und 78, Kredite 69 und 79"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
      </Fields>
      {under([...info.invest.in, ...info.invest.out], form.account) && <Field label="Maßnahme" hint="Investitionsmaßnahmen legen Sie unter Investitionen an."><MeasureInput info={info} value={form.measure} onChange={(measure) => set({ measure })} /></Field>}
      <Field label={supplement ? 'Änderung gegenüber dem bisherigen Ansatz' : `Ansatz ${year}`} hint={supplement ? 'Weniger mit einem Minus davor' : undefined}><MoneyInput autoFocus value={form.amount} onChange={(amount) => set({ amount })} /></Field>
      <Fields columns={3}>{money('plan1', `Planung ${year + 1}`)}{money('plan2', `Planung ${year + 2}`)}{money('plan3', `Planung ${year + 3}`)}</Fields>
      {invest && <Fields columns={3}>{money('commit1', `Verpflichtung ${year + 1}`)}{money('commit2', `Verpflichtung ${year + 2}`)}{money('commit3', `Verpflichtung ${year + 3}`)}</Fields>}
      <Field label="Erläuterung"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
    </FormDialog>
  )
}

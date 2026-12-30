import { useState } from 'react'
import { addDays, addMonths, formatDate } from '~/core/dates.ts'
import { allocate, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Callout, DateInput, Field, Fields, NumberInput, Select, Switch, TextArea } from '../../kit/index.ts'
import { FormDialog, type TownScope } from './shared.tsx'

type Item = Out<'public', 'account'>['items'][number]
type Kind = Out<'public', 'reliefs'>[number]['kind']
const kinds: Record<Kind, string> = { deferral: 'Stundung', suspension: 'Befristete Niederschlagung', writeoff: 'Unbefristete Niederschlagung', waiver: 'Erlass' }
const meaning: Record<Kind, string> = {
  deferral: 'Der Anspruch bleibt, die Zahlung wird verschoben. Gemahnt wird solange nicht.',
  suspension: 'Interner Schritt: Die Forderung bleibt bestehen, wird aber vorerst nicht weiter verfolgt.',
  writeoff: 'Interner Schritt: Die Forderung wird ausgebucht, der Anspruch bleibt bis zur Verjährung.',
  waiver: 'Der Anspruch erlischt. Die Person bekommt einen Bescheid.',
}

export function ReliefDialog({ scope: { clientId, day, info }, items, onClose }: { scope: TownScope; items: Item[]; onClose: () => void }) {
  const amount = items.reduce((n, i) => n + i.open, 0)
  const [form, setForm] = useState({ kind: 'deferral' as Kind, first: addMonths(day, 1) as string | null, count: 3 as number | null, withInterest: true, reason: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const ask = api.public.requestRelief.useMutation({ success: 'Antrag gestellt. Jetzt entscheidet eine zweite Person.', onSuccess: onClose })
  const count = Math.max(1, Math.min(60, form.count ?? 1))
  const plan = form.kind === 'deferral' && form.first ? allocate(amount, Array<number>(count).fill(1)).map((part, k) => ({ date: addMonths(form.first!, k), amount: part })) : []
  return (
    <FormDialog title="Stunden oder erlassen" hint={`${items.length} ${items.length === 1 ? 'Posten' : 'Posten zusammen'}, ${formatEuro(amount)}`} action="Beantragen" busy={ask.isPending} disabled={form.reason.trim().length < 10 || (form.kind === 'deferral' && !form.first)} onClose={onClose} onSubmit={() => ask.mutate({ clientId, kind: form.kind, itemIds: items.map((i) => i.id), date: day, plan, withInterest: form.withInterest, reason: form.reason })}>
      <Field label="Art" hint={meaning[form.kind]}><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? 'deferral' })} options={kinds} /></Field>
      {form.kind === 'deferral' && (
        <>
          <Fields>
            <Field label="Raten"><NumberInput digits={0} value={form.count} onChange={(n) => set({ count: n })} /></Field>
            <Field label="Erste Rate am"><DateInput min={addDays(day, 1)} value={form.first} onChange={(first) => set({ first })} /></Field>
          </Fields>
          <Switch checked={form.withInterest} onChange={(withInterest) => set({ withInterest })} label="Stundungszinsen" hint={!info.deferral ? 'Nur für Grund- und Gewerbesteuer: 0,5 % für jeden vollen Monat, §§ 234 und 238 AO' : info.deferral.aboveBase === null ? '0,5 % für jeden vollen Monat, §§ 234 und 238 AO' : `Grund- und Gewerbesteuer 0,5 % für jeden vollen Monat (§ 238 AO), sonst ${info.deferral.aboveBase} Punkte über dem Basiszinssatz im Jahr (${info.deferral.law})`} />
          {plan.length > 0 && <Callout>{plan.length === 1 ? `Alles am ${formatDate(plan[0]!.date)}.` : `${plan.length} Raten zu ${formatEuro(plan[0]!.amount)}, die letzte am ${formatDate(plan.at(-1)!.date)}.`}</Callout>}
        </>
      )}
      <Field label="Begründung"><TextArea rows={3} value={form.reason} onChange={(reason) => set({ reason })} placeholder={form.kind === 'deferral' ? 'Warum wäre die Zahlung jetzt eine erhebliche Härte?' : 'Was wurde geprüft?'} /></Field>
    </FormDialog>
  )
}

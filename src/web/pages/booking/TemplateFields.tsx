import type { Out } from '../../api.ts'
import { AccountInput, CostInput, Field, Fields, MoneyInput, Segmented, TaxKeyInput, TextInput } from '../../kit/index.ts'

type Stored = Out<'booking', 'recurring'>[number]['entry']
/** The part of an entry that templates and recurring entries keep. */
export interface LineDraft {
  amount: number | null
  side: 'S' | 'H'
  account: string
  contra: string
  taxKey: string
  doc1: string
  text: string
  cost1: string
  cost2: string
}
export const readDraft = (e: Partial<Stored>): LineDraft => ({ amount: e.amount ?? null, side: e.side ?? 'H', account: e.account ?? '', contra: e.contra ?? '', taxKey: e.taxKey ?? '', doc1: e.doc1 ?? '', text: e.text ?? '', cost1: e.cost1 ?? '', cost2: e.cost2 ?? '' })
export const writeDraft = (d: LineDraft) => ({ side: d.side, taxKey: d.taxKey || null, doc1: d.doc1.trim() || null, text: d.text.trim() || null, cost1: d.cost1 || null, cost2: d.cost2 || null })

export function TemplateFields({ value, onChange, hint, optional }: { value: LineDraft; onChange: (change: Partial<LineDraft>) => void; hint?: string; /** Templates may leave everything open. */ optional?: boolean }) {
  return (
    <Fields>
      <Field label={optional ? 'Umsatz (kann leer bleiben)' : 'Umsatz'}>
        <div className="flex gap-2"><MoneyInput value={value.amount} onChange={(amount) => onChange({ amount })} /><Segmented label="Seite des Kontos" value={value.side} onChange={(side) => onChange({ side })} items={[{ value: 'S', label: 'Soll' }, { value: 'H', label: 'Haben' }]} /></div>
      </Field>
      <Field label="Steuerschlüssel"><TaxKeyInput value={value.taxKey} onChange={(taxKey) => onChange({ taxKey })} /></Field>
      <Field label="Konto" hint="Meist die Bank"><AccountInput value={value.account} onChange={(account) => onChange({ account })} /></Field>
      <Field label="Gegenkonto"><AccountInput value={value.contra} onChange={(contra) => onChange({ contra })} /></Field>
      <Field label="Buchungstext" hint={hint}><TextInput maxLength={60} value={value.text} onChange={(text) => onChange({ text })} /></Field>
      <Field label="Belegfeld 1"><TextInput maxLength={36} value={value.doc1} onChange={(doc1) => onChange({ doc1 })} /></Field>
      <Field label="Kost1"><CostInput dimension={1} value={value.cost1} onChange={(cost1) => onChange({ cost1 })} /></Field>
      <Field label="Kost2"><CostInput dimension={2} value={value.cost2} onChange={(cost2) => onChange({ cost2 })} /></Field>
    </Fields>
  )
}

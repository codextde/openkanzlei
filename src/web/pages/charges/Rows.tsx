import { Plus, X } from 'lucide-react'
import { Button, DateInput, Field, MoneyInput } from '../../kit/index.ts'

export interface Paid {
  date: string | null
  amount: number | null
}
/** Dates with amounts: payments or instalments. */
export function PaidRows({ title, hint, rows, onChange, least = 0, add }: { title: string; hint?: string; rows: Paid[]; onChange: (rows: Paid[]) => void; least?: number; add: string }) {
  const set = (index: number, change: Partial<Paid>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...change } : r)))
  return (
    <fieldset className="grid gap-2 min-w-0">
      <legend className="font-medium mb-1">{title}</legend>
      {hint && <p className="text-sm text-muted">{hint}</p>}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_34px] gap-2 items-end max-w-96">
          <Field label="Datum"><DateInput value={r.date} onChange={(date) => set(i, { date })} /></Field>
          <Field label="Betrag"><MoneyInput value={r.amount} onChange={(amount) => set(i, { amount })} /></Field>
          <Button look="quiet" icon={X} aria-label="Zeile entfernen" disabled={rows.length <= least} onClick={() => onChange(rows.filter((_, n) => n !== i))} />
        </div>
      ))}
      <div><Button size="sm" icon={Plus} onClick={() => onChange([...rows, { date: null, amount: null }])}>{add}</Button></div>
    </fieldset>
  )
}

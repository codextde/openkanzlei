import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api.ts'
import { Button, Card, Checkbox, DateInput, Field, Form, Select, TextInput } from '../../kit/index.ts'
import { useSave } from './HelperForms.tsx'
import { useYear } from './parts.tsx'

interface Input {
  trade: string | null
  people: { name: string; birth: string | null }[]
  monthly: boolean
}

/** Food and drinks the household takes from the shop, at the yearly amounts of the ministry. */
export function OwnGoods({ input }: { input: Input }) {
  const { key, may, year } = useYear()
  const { data: trades } = api.closing.trades.use(key)
  const { save, busy } = useSave('ownGoods')
  const [form, setForm] = useState(input)
  const set = (index: number, change: Partial<Input['people'][number]>) => setForm({ ...form, people: form.people.map((p, i) => (i === index ? { ...p, ...change } : p)) })
  return (
    <Card title="Haushalt des Unternehmers">
      <Form onSubmit={() => save({ ...form, people: form.people.filter((p) => p.name.trim()) })} className="grid gap-3">
        <Field label="Gewerbezweig" className="max-w-md"><Select disabled={!may} value={form.trade ?? ''} onChange={(trade) => setForm({ ...form, trade: trade || null })} options={[{ value: '', label: 'Keine Lebensmittel' }, ...Object.entries(trades ?? {}).map(([value, label]) => ({ value, label }))]} /></Field>
        {form.trade && (
          <>
            {form.people.map((p, i) => (
              <div key={i} className="grid gap-2 grid-cols-[1fr_140px_auto] items-end max-w-md">
                <Field label={i ? '' : 'Person'}><TextInput aria-label="Person" disabled={!may} value={p.name} onChange={(name) => set(i, { name })} /></Field>
                <Field label={i ? '' : 'Geboren, nur Kinder'}><DateInput aria-label="Geboren" disabled={!may} reference={year.start} value={p.birth} onChange={(birth) => set(i, { birth })} /></Field>
                {may && <Button icon={X} look="quiet" aria-label="Person entfernen" onClick={() => setForm({ ...form, people: form.people.filter((_, n) => n !== i) })} />}
              </div>
            ))}
            <Checkbox disabled={!may} checked={form.monthly} onChange={(monthly) => setForm({ ...form, monthly })} label="Für jeden Monat einzeln buchen" />
          </>
        )}
        {may && (
          <div className="flex flex-wrap gap-2">
            {form.trade && <Button icon={Plus} onClick={() => setForm({ ...form, people: [...form.people, { name: '', birth: null }] })}>Person</Button>}
            <Button type="submit" busy={busy}>Neu berechnen</Button>
          </div>
        )}
      </Form>
    </Card>
  )
}

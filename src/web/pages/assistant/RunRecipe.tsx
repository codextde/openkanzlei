import { FileText, X } from 'lucide-react'
import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import type { Out } from '../../api.ts'
import { usePeriod } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Form, Select, TextArea, TextInput } from '../../kit/index.ts'
import { titleOf } from '../documents/parts.tsx'
import { PickDocument, useDocument } from './PickDocument.tsx'
import type { Recipe } from './Recipes.tsx'
import { sentTo } from './sentTo.ts'

/** Asks for the fields and starts. Month and year come from the bar on top. */
export function RunRecipe({ recipe, state, onRun, onClose }: { recipe: Recipe; state: Out<'assistant', 'state'>; onRun: (values: Record<string, string>) => void; onClose: () => void }) {
  const period = usePeriod()
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(recipe.fields.filter((f) => f.kind === 'month').map((f) => [f.label, period.month ?? ''])))
  const [picking, setPicking] = useState<string | null>(null)
  const documentField = recipe.fields.find((f) => f.kind === 'document')
  const doc = useDocument(Number(documentField && values[documentField.label]) || null)
  const set = (label: string, value: string) => setValues({ ...values, [label]: value })
  const missing = recipe.fields.some((f) => f.required && !values[f.label]?.trim())
  if (picking) return <PickDocument onClose={() => setPicking(null)} onPick={(id) => (set(picking, String(id)), setPicking(null))} />
  return (
    <Dialog open onClose={onClose} title={recipe.name} hint={recipe.description || undefined} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="run" disabled={missing}>Starten</Button></>}>
      <Form id="run" className="flex flex-col gap-4" onSubmit={() => !missing && onRun(values)}>
        {recipe.fields.map((f) => (
          <Field key={f.label} label={f.label} hint={f.required ? undefined : 'Kann leer bleiben.'}>
            {f.kind === 'long' ? <TextArea rows={5} value={values[f.label]} onChange={(v) => set(f.label, v)} />
            : f.kind === 'choice' ? <Select value={values[f.label] ?? ''} empty="Bitte wählen" options={f.options.map((o) => ({ value: o, label: o }))} onChange={(v) => set(f.label, v)} />
            : f.kind === 'date' ? <DateInput value={values[f.label] || null} onChange={(v) => set(f.label, v ?? '')} />
            : f.kind === 'month' ? <Select value={values[f.label] ?? ''} empty="Bitte wählen" options={period.months.map((m) => ({ value: m, label: formatMonth(m) }))} onChange={(v) => set(f.label, v)} />
            : f.kind === 'document' ? (
              <span className="flex items-center gap-2 min-w-0">
                <Button icon={FileText} onClick={() => setPicking(f.label)}>{values[f.label] ? 'Anderes wählen' : 'Dokument wählen'}</Button>
                {values[f.label] && <><span className="truncate">{doc ? (doc.title ?? titleOf(doc)) : 'Dokument'}</span><Button size="sm" look="quiet" icon={X} aria-label="Dokument entfernen" onClick={() => set(f.label, '')} /></>}
              </span>
            ) : <TextInput value={values[f.label]} onChange={(v) => set(f.label, v)} />}
          </Field>
        ))}
        <p className="text-sm text-muted">{sentTo(state, 'Anweisung, Angaben und Nachgesehenes')}</p>
      </Form>
    </Dialog>
  )
}

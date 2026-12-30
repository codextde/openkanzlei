import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api.ts'
import { Button, Checkbox, Field, Form, Select, Sheet, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { type Recipe, sourceNames } from './Recipes.tsx'

type RecipeField = Recipe['fields'][number]
const kinds: Record<RecipeField['kind'], string> = { text: 'Kurzer Text', long: 'Langer Text', choice: 'Auswahl', date: 'Datum', month: 'Monat', document: 'Dokument' }

export function RecipeForm({ recipe, onClose }: { recipe: Partial<Recipe>; onClose: () => void }) {
  const [form, setForm] = useState({ name: recipe.name ?? '', description: recipe.description ?? '', prompt: recipe.prompt ?? '', fields: recipe.fields ?? [], sources: recipe.sources ?? (['figures', 'documents'] as Recipe['sources']), letter: recipe.letter ?? false, shared: recipe.shared ?? false })
  const [error, setError] = useState<{ field?: string; text: string }>()
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(undefined))
  const save = api.assistant.saveRecipe.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const change = (n: number, part: Partial<RecipeField>) => set({ fields: form.fields.map((f, i) => (i === n ? { ...f, ...part } : f)) })
  const problem = (field: string) => error?.field === field && error.text
  return (
    <Sheet open size="lg" onClose={onClose} title={recipe.id ? 'Assistent bearbeiten' : 'Assistent anlegen'} hint="Eine Anweisung in Ihren Worten. Der Mandant, bei dem Sie ihn starten, ist immer bekannt." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="recipe" busy={save.isPending}>Speichern</Button></>}>
      <Form id="recipe" className="flex flex-col gap-4" onSubmit={() => save.mutate({ id: recipe.id, ...form })}>
        <Field label="Name" error={problem('name')}><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Monatsbrief zur BWA" /></Field>
        <Field label="Wofür" hint="Eine Zeile für die Liste, kann leer bleiben."><TextInput value={form.description} onChange={(description) => set({ description })} /></Field>
        <Field label="Anweisung" error={problem('prompt')} hint="Sagen Sie, was entstehen soll, für wen, wie lang und in welchem Ton. Ein Feld setzen Sie mit {Name des Feldes} in den Text; alle anderen Felder stehen darunter.">
          <TextArea rows={9} value={form.prompt} onChange={(prompt) => set({ prompt })} placeholder={'Erklären Sie dem Mandanten die BWA für {Monat} in höchstens acht Sätzen, ohne Fachbegriffe. Nennen Sie die drei größten Veränderungen zum Vorjahr mit Betrag und wahrscheinlichem Grund.'} />
        </Field>
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">Felder beim Start</h3>
          {form.fields.map((f, n) => (
            <div key={n} className="rounded-lg border border-line p-3 grid gap-2 sm:grid-cols-[1fr_150px_auto] items-center">
              <TextInput aria-label="Name des Feldes" placeholder="Name des Feldes" value={f.label} onChange={(label) => change(n, { label })} />
              <Select aria-label="Art" value={f.kind} options={kinds} onChange={(kind) => change(n, { kind: kind as RecipeField['kind'] })} />
              <Button look="quiet" icon={Trash2} aria-label={`Feld ${f.label} entfernen`} onClick={() => set({ fields: form.fields.filter((_, i) => i !== n) })} />
              {f.kind === 'choice' && <div className="sm:col-span-3"><TextInput aria-label="Möglichkeiten" placeholder="Möglichkeiten, getrennt durch Semikolon" value={f.options.join(';')} onChange={(text) => change(n, { options: text.split(';') })} /></div>}
              <div className="sm:col-span-3"><Checkbox checked={f.required} onChange={(required) => change(n, { required })} label="Muss ausgefüllt sein" /></div>
            </div>
          ))}
          {problem('fields') && <p className="text-bad text-sm">{problem('fields')}</p>}
          <div><Button size="sm" icon={Plus} disabled={form.fields.length >= 10} onClick={() => set({ fields: [...form.fields, { label: '', kind: 'text', options: [], required: true }] })}>Feld hinzufügen</Button></div>
        </section>
        <section>
          <h3 className="font-semibold mb-1">Darf nachsehen in</h3>
          {(Object.keys(sourceNames) as Recipe['sources']).map((s) => <Checkbox key={s} checked={form.sources.includes(s)} onChange={(on) => set({ sources: on ? [...form.sources, s] : form.sources.filter((x) => x !== s) })} label={sourceNames[s]} />)}
          <p className="text-sm text-muted mt-1">Wer ihn startet, bekommt nur zu sehen, was die eigenen Rechte erlauben.</p>
        </section>
        <Switch checked={form.letter} onChange={(letter) => set({ letter })} label="Das Ergebnis ist ein Brief" hint="Mit Betreff, Anrede und Gruß, bereit für die Seite „Briefe“." />
        <Switch checked={form.shared} onChange={(shared) => set({ shared })} label="Für die ganze Kanzlei" hint="Kollegen können ihn starten und kopieren. Ändern können nur Sie und die Kanzleileitung." />
        {error && !['name', 'prompt', 'fields'].includes(error.field ?? '') && <p className="text-bad">{error.text}</p>}
      </Form>
    </Sheet>
  )
}

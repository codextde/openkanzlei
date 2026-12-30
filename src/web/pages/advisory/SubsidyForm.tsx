import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { emptyProgramme, type Programme, sectors, type SubsidyKind, subsidyKinds } from '~/core/advisory/subsidies.ts'
import { states } from '~/core/advisory/calc/types.ts'
import { today } from '~/core/dates.ts'
import { api, type ApiError } from '../../api.ts'
import { Button, confirm, DateInput, Details, Field, Fields, Form, MoneyInput, NumberInput, Select, Sheet, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { Picks } from './Subsidies.tsx'

const euro = (n: number) => n * 1_000_000_00
/** EU definition of small and medium-sized firms; it stands in most programmes. */
const sme = { maxEmployees: 249, maxTurnover: euro(50), maxBalance: euro(43) }

export function EditProgramme({ programme, onClose }: { programme: (Programme & { id: number }) | null; onClose: () => void }) {
  const [form, setForm] = useState<Programme>(() => (programme ? { ...programme } : emptyProgramme(today())))
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<Programme>) => setForm({ ...form, ...change })
  const save = api.advisory.saveProgramme.useMutation({ success: 'Programm gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const remove = api.advisory.removeProgramme.useMutation({ success: 'Programm gelöscht', onSuccess: onClose })
  const wrong = (field: keyof Programme) => (error?.field === field ? error.message : undefined)
  const text = (key: 'name' | 'provider' | 'link' | 'amount', label: string, more: { hint?: string; placeholder?: string } = {}) => <Field label={label} hint={more.hint} error={wrong(key)}><TextInput value={form[key]} placeholder={more.placeholder} onChange={(v) => set({ [key]: v })} /></Field>
  return (
    <Sheet open size="lg" onClose={onClose} title={programme ? 'Programm ändern' : 'Programm eintragen'} hint="Gilt für alle Mandanten der Kanzlei" footer={(
      <>
        {programme && <Button look="quiet" icon={Trash2} className="mr-auto" onClick={async () => (await confirm({ title: `„${programme.name}“ löschen?`, text: 'Das Programm verschwindet bei allen Mandanten.', action: 'Löschen' })) && remove.mutate({ id: programme.id })}>Löschen</Button>}
        <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="programme" busy={save.isPending} disabled={form.name.trim().length < 3 || form.provider.trim().length < 2 || !form.link.trim()}>Speichern</Button>
      </>
    )}>
      <Form id="programme" className="grid gap-5" onSubmit={() => (setError(null), save.mutate({ id: programme?.id, ...form }))}>
        {text('name', 'Name des Programms')}
        <Fields>
          {text('provider', 'Wer fördert', { placeholder: 'Zum Beispiel: KfW' })}
          <Field label="Art"><Select<SubsidyKind> value={form.kind} onChange={(kind) => set({ kind })} options={subsidyKinds} /></Field>
        </Fields>
        {text('link', 'Internetadresse', { hint: 'Die Seite des Fördergebers, auf der die Bedingungen stehen' })}
        {text('amount', 'Höhe', { placeholder: 'Zum Beispiel: 50 %, höchstens 1.750 €' })}
        <Field label="Bedingungen" hint="Das Wichtigste in eigenen Worten"><TextArea rows={4} value={form.conditions} onChange={(conditions) => set({ conditions })} /></Field>
        <Fields>
          <Field label="Antragsfrist" hint="leer: laufend"><DateInput value={form.deadline} onChange={(deadline) => set({ deadline })} /></Field>
          <Field label="Bedingungen geprüft am" error={wrong('checkedOn')}><DateInput value={form.checkedOn} onChange={(d) => d && set({ checkedOn: d })} /></Field>
        </Fields>
        <Switch checked={form.beforeStart} onChange={(beforeStart) => set({ beforeStart })} label="Antrag vor Beginn des Vorhabens" />
        <section className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Größe</h3><Button size="sm" onClick={() => set(sme)}>Kleine und mittlere Unternehmen der EU</Button></div>
          <Fields>
            <Field label="Beschäftigte höchstens"><NumberInput digits={0} value={form.maxEmployees} onChange={(maxEmployees) => set({ maxEmployees })} /></Field>
            <Field label="Jahre seit der Gründung höchstens"><NumberInput digits={0} value={form.maxAge} onChange={(maxAge) => set({ maxAge })} /></Field>
            <Field label="Umsatz höchstens"><MoneyInput value={form.maxTurnover} onChange={(maxTurnover) => set({ maxTurnover })} /></Field>
            <Field label="oder Bilanzsumme höchstens"><MoneyInput value={form.maxBalance} onChange={(maxBalance) => set({ maxBalance })} /></Field>
          </Fields>
        </section>
        <Details label={form.sectors.length ? `Branchen: ${form.sectors.map((s) => sectors[s]).join(', ')}` : 'Für alle Branchen'}><Picks options={sectors} value={form.sectors} onChange={(list) => set({ sectors: list })} /></Details>
        <Details label={form.states.length ? `Länder: ${form.states.map((s) => states[s]).join(', ')}` : 'In allen Bundesländern'}><Picks options={states} value={form.states} onChange={(list) => set({ states: list })} /></Details>
      </Form>
    </Sheet>
  )
}

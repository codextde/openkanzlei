import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { api, type ApiError, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, Combobox, DateInput, Dialog, DropZone, Field, Fields, Form, MoneyInput, NumberInput, TextInput, toast } from '../../kit/index.ts'
import { receiptTypes } from './ExpenseDialog.tsx'

/** One training for one or many people; a day in the future is a plan. */
export function TrainingDialog({ course: given = '', employeeIds = [], data, onClose }: { course?: string; employeeIds?: number[]; data: Pick<Out<'hr', 'trainings'>, 'courses' | 'presets'>; onClose: () => void }) {
  const client = useClient()
  const staff = api.hr.staff.use({ clientId: client.id })
  const [course, setCourse] = useState(given)
  const [day, setDay] = useState<string | null>(today())
  const [ids, setIds] = useState<Set<number>>(new Set(employeeIds))
  const [provider, setProvider] = useState('')
  const [cost, setCost] = useState<number | null>(null)
  const [months, setMonths] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const add = api.hr.addTraining.useMutation({ success: day && day > today() ? 'Geplant' : 'Eingetragen', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const known = [...data.courses, ...data.presets].find((c) => c.name === course)
  const people = staff.data ?? []
  const ready = course.trim().length >= 3 && day !== null && ids.size > 0
  const toggle = (id: number, on: boolean) => setIds((s) => new Set(on ? [...s, id] : [...s].filter((x) => x !== id)))
  const save = async () => {
    if (!ready) return
    setError(null)
    setBusy(true)
    try {
      const [first] = ids
      const documentId = file && ids.size === 1 ? (await upload<{ id: number }>(`/hr/file/${client.id}/${first}`, [file], { folder: 'Zeugnisse und Schulungen', title: `Zertifikat ${course}`, visible: '1' })).id : null
      add.mutate({ clientId: client.id, course, months: known ? null : months || null, employeeIds: [...ids], day, provider: provider || null, cost: cost ?? 0, note: note || null, documentId })
    } catch (e) {
      toast((e as Error).message, 'bad')
    }
    setBusy(false)
  }
  return (
    <Dialog open size="lg" title="Schulung eintragen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="training" disabled={!ready} busy={busy || add.isPending}>{day && day > today() ? 'Planen' : 'Eintragen'}</Button></>}>
      <Form id="training" onSubmit={save} className="grid grid-cols-1 gap-4">
        <Fields>
          <Field label="Kurs" hint={known?.basis ?? 'Neuer Kurs: Namen einfach eintippen.'}><Combobox value={course} onChange={setCourse} free options={[...data.courses, ...data.presets].map((c) => ({ value: c.name, label: c.name }))} aria-label="Kurs" /></Field>
          <Field label="Tag" hint="Ein Tag in der Zukunft wird als Termin gespeichert."><DateInput value={day} onChange={setDay} /></Field>
          <Field label="Durchgeführt von"><TextInput value={provider} onChange={setProvider} placeholder="Fachkraft für Arbeitssicherheit" /></Field>
          <Field label="Kosten je Person"><MoneyInput value={cost} onChange={setCost} /></Field>
          {!known && <Field label="Wiederholen nach Monaten" hint="Leer lassen, wenn einmal genügt."><NumberInput digits={0} value={months} onChange={setMonths} /></Field>}
        </Fields>
        <Field label="Inhalt"><TextInput value={note} onChange={setNote} placeholder="Maschinen, Lärm, Holzstaub, Erste Hilfe" /></Field>
        <fieldset>
          <legend className="flex w-full items-center justify-between gap-3 mb-1.5"><span className="text-sm text-muted">Wer nimmt teil?</span><Button look="quiet" size="sm" onClick={() => setIds(new Set(ids.size === people.length ? [] : people.map((e) => e.id)))}>{ids.size === people.length ? 'Niemand' : 'Alle'}</Button></legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 max-h-56 overflow-y-auto border border-line rounded-md px-3 py-2">{people.map((e) => <Checkbox key={e.id} checked={ids.has(e.id)} onChange={(on) => toggle(e.id, on)} label={e.name} />)}</div>
        </fieldset>
        {ids.size === 1 && (day ?? '') <= today() && <DropZone compact multiple={false} accept={receiptTypes} onFiles={(f) => setFile(f[0] ?? null)}>{file ? file.name : 'Zertifikat in die Personalakte legen (freiwillig)'}</DropZone>}
        {error && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}

import { useState } from 'react'
import { type PoaLimit, poaLimits, type PoaValues } from '~/core/practice/poa.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Details, Dialog, Empty, Field, Fields, Form, Segmented, Select, Spinner, Switch, TextInput } from '../../kit/index.ts'

/** The official form of the tax administration, filled in from the client's data. */
export function PoaDialog({ clientId, onClose }: { clientId: number; onClose: () => void }) {
  const { data } = api.practice.poaForm.use({ clientId })
  return data ? <Poa clientId={clientId} data={data} onClose={onClose} /> : <Dialog open onClose={onClose} title="Amtliche Vollmacht"><Spinner /></Dialog>
}

type Span = 'all' | 'from' | 'only'
function Poa({ clientId, data, onClose }: { clientId: number; data: Out<'practice', 'poaForm'>; onClose: () => void }) {
  const [form, setForm] = useState<PoaValues>(data.people[0]!)
  const [span, setSpan] = useState<Span>('all')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<PoaValues>) => (setForm({ ...form, ...change }), setError(null))
  const create = api.practice.createPoa.useMutation({
    success: 'Die Vollmacht liegt als Entwurf in der Akte.', onError: (e) => (setError(e), true),
    onSuccess: ({ id }) => (window.open(fileUrl(`practice/papers/paper/${id}`)), onClose()),
  })
  const wrong = (field: string) => error?.field === field && error.message
  const natural = form.person === 'natural'
  const limited = form.without.some((k) => k !== 'objection' && k !== 'court' && k !== 'penal') || span !== 'all'
  const send = () => create.mutate({ clientId, ...form, from: span === 'from' ? form.from : null, only: span === 'only' ? form.only : null, data: limited || form.data !== 'full' ? form.data : 'limited' })
  return (
    <Dialog open size="lg" onClose={onClose} title="Amtliche Vollmacht" hint="Vollmacht zur Vertretung in Steuersachen, Formular des Bundesfinanzministeriums vom 27.03.2025. Bitte ausdrucken und unterschreiben lassen, dann die unterschriebene Fassung hochladen."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="poa" busy={create.isPending}>Vollmacht erstellen</Button></>}>
      <Form id="poa" className="grid gap-4" onSubmit={send}>
        {error && !['name', 'lastName', 'taxId', 'birthDate'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        {data.people.length > 1 && <Field label="Wer unterschreibt?" hint="Ehegatten brauchen je eine eigene Vollmacht."><Segmented label="Wer unterschreibt?" value={form.who} onChange={(who) => set({ ...data.people.find((p) => p.who === who)! })} items={data.people.map((p) => ({ value: p.who, label: `${p.firstName} ${p.lastName}` }))} /></Field>}
        {natural ? (
          <Fields columns={3}>
            <Field label="Vorname"><TextInput value={form.firstName} onChange={(firstName) => set({ firstName })} /></Field>
            <Field label="Nachname" error={wrong('lastName')}><TextInput value={form.lastName} onChange={(lastName) => set({ lastName })} /></Field>
            <Field label="Titel"><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
            <Field label="Geburtsdatum" error={wrong('birthDate')}><DateInput value={form.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field>
            <Field label="Identifikationsnummer" error={wrong('taxId')}><TextInput value={form.taxId ?? ''} onChange={(taxId) => set({ taxId: taxId || null })} /></Field>
            <Field label="Ort"><TextInput value={form.place} onChange={(place) => set({ place })} /></Field>
          </Fields>
        ) : (
          <Fields columns={3}>
            <Field label="Name" error={wrong('name')}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
            <Field label="Wirtschafts-Identifikationsnummer" hint="Darf fehlen"><TextInput value={form.taxId ?? ''} onChange={(taxId) => set({ taxId: taxId || null })} /></Field>
            <Field label="Ort"><TextInput value={form.place} onChange={(place) => set({ place })} /></Field>
          </Fields>
        )}
        <div className="grid gap-1">
          <Switch checked={form.notices} onChange={(notices) => set({ notices })} label="Bescheide kommen an die Kanzlei" hint="Zeile 17: Entgegennahme von Steuerbescheiden und sonstigen Verwaltungsakten" />
          <Switch checked={form.reminders} onChange={(reminders) => set({ reminders })} label="Mahnungen kommen an die Kanzlei" hint="Zeile 19: auch Vollstreckungsankündigungen" />
          <Switch checked={form.sub} onChange={(sub) => set({ sub })} label="Untervollmachten sind erlaubt" hint="Zeile 14" />
        </div>
        <Details label="Umfang einschränken" open={form.without.length > 0}>
          <div className="grid gap-4">
            <Field label="Gilt nicht für"><div className="grid sm:grid-cols-2 gap-x-6">{(Object.entries(poaLimits) as [PoaLimit, string][]).map(([key, label]) => <Checkbox key={key} label={label} checked={form.without.includes(key)} onChange={(on) => set({ without: on ? [...form.without, key] : form.without.filter((k) => k !== key) })} />)}</div></Field>
            <Fields>
              <Field label="Jahre"><Select value={span} onChange={setSpan} options={{ all: 'Alle Jahre', from: 'Nicht vor einem Jahr', only: 'Nur für bestimmte Jahre' }} /></Field>
              {span === 'from' && <Field label="Nicht vor"><TextInput value={form.from ?? ''} placeholder="2025" onChange={(from) => set({ from: from || null })} /></Field>}
              {span === 'only' && <Field label="Nur für"><TextInput value={form.only ?? ''} placeholder="2025, 2026" onChange={(only) => set({ only: only || null })} /></Field>}
              <Field label="Daten beim Finanzamt abrufen" hint="Zeilen 29 bis 39"><Select value={form.data} onChange={(data) => set({ data })} options={{ limited: 'Soweit die Vollmacht reicht', ...(limited ? { full: 'Ohne Einschränkung' } : {}), none: 'Nicht erlaubt' }} /></Field>
            </Fields>
            <Checkbox label="Vollmachten an andere bleiben bestehen (Zeile 28)" checked={form.keepOthers} onChange={(keepOthers) => set({ keepOthers })} />
          </div>
        </Details>
        <p className="text-sm text-muted">Bevollmächtigt wird: {data.firm || 'Der Name der Kanzlei fehlt in der Verwaltung.'}</p>
      </Form>
    </Dialog>
  )
}

/** The people behind signed powers of attorney, as a file for the database of the chambers. */
export function PoaImportDialog({ onClose, onClient }: { onClose: () => void; onClient: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const { data } = api.practice.poaImport.use({})
  const [saved, setSaved] = useState(false)
  const mark = api.practice.markPoa.useMutation({ success: 'Als eingetragen vermerkt.', onSuccess: onClose })
  const count = data?.ready.length ?? 0
  return (
    <Dialog open onClose={onClose} title="Import für die Vollmachtsdatenbank" hint="Datei nach der Schnittstelle 2.1 der Bundessteuerberaterkammer. Sie legt die Vollmachtgeber an. Datum und Umfang tragen Sie danach in der Datenbank ein."
      footer={<><Button onClick={onClose}>Schließen</Button>{mayWrite && saved && <Button busy={mark.isPending} onClick={() => mark.mutate({ ids: data!.ready.map((r) => r.id) })}>Als eingetragen vermerken</Button>}{count > 0 && <Button look={saved ? 'plain' : 'primary'} href={fileUrl('practice/poa-import.txt')} onClick={() => setSaved(true)}>Datei laden</Button>}</>}>
      {!data ? <Spinner /> : count + data.missing.length === 0 ? <Empty title="Nichts zu übertragen">Hier stehen unterschriebene Vollmachten, die noch nicht als eingetragen vermerkt sind.</Empty> : (
        <div className="grid gap-4">
          {count > 0 && <div><p className="font-medium mb-1">{count === 1 ? '1 Vollmacht ist vollständig' : `${count} Vollmachten sind vollständig`}</p><ul className="text-muted">{data.ready.map((r) => <li key={r.id}>{r.name}</li>)}</ul></div>}
          {data.missing.length > 0 && <div><p className="font-medium mb-1">Hier fehlen Angaben</p><ul className="grid gap-1">{data.missing.map((r) => <li key={r.id} className="flex flex-wrap justify-between gap-x-4"><button type="button" className="text-left text-accent" onClick={() => onClient(r.clientId)}>{r.name}</button><span className="text-muted">{r.fields.join(', ')}</span></li>)}</ul></div>}
        </div>
      )}
    </Dialog>
  )
}

import { useState } from 'react'
import { matterAreas, type MatterArea, sides } from '~/core/legal/labels.ts'
import { api, type ApiError } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Field, Fields, Form, MoneyInput, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import { ClientInput, StaffSelect } from '../practice/parts.tsx'
import { Conflicts } from './Conflicts.tsx'

export function NewMatter({ onClose, onDone, clientId: initial = null }: { onClose: () => void; onDone: (id: number) => void; clientId?: number | null }) {
  const me = useMe()
  const clients = api.clients.list.use()
  const [clientId, setClientId] = useState<number | null>(initial)
  const [form, setForm] = useState({ title: '', area: 'civil' as MatterArea, side: 'claimant' as keyof typeof sides, value: null as number | null, court: '', courtRef: '', userId: me.id as number | null, opponent: '', street: '', zip: '', city: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const [note, setNote] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const number = api.legal.nextMatterNumber.use()
  const add = api.legal.addMatter.useMutation({ success: 'Akte angelegt', onSuccess: (r) => onDone(r.id), onError: (e) => (setError(e), Boolean(e.field)) })
  const client = clients.data?.find((c) => c.id === clientId)
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  const save = () => {
    if (!clientId) return
    const { opponent, street, zip, city, court, courtRef, ...rest } = form
    add.mutate({ clientId, ...rest, court: court || null, courtRef: courtRef || null, conflictNote: note || undefined, parties: opponent.trim() ? [{ role: 'opponent', name: opponent, street: street || null, zip: zip || null, city: city || null }] : [] })
  }
  return (
    <Sheet open size="lg" onClose={onClose} title="Akte anlegen" hint={number.data && `Bekommt das Zeichen ${number.data}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="matter" busy={add.isPending} disabled={!clientId || !form.title.trim()}>Anlegen</Button></>}>
      <Form id="matter" onSubmit={save} className="grid gap-5">
        <Fields>
          <div className="sm:col-span-2"><Field label="Mandant" hint={<>Noch nicht dabei? <a className="text-accent" href="/mandanten/neu">Mandant aufnehmen</a></>}><ClientInput value={clientId} onChange={setClientId} /></Field></div>
          <div className="sm:col-span-2"><Field label="Sache" error={wrong('title')}><TextInput value={form.title} onChange={(title) => set({ title })} placeholder="z. B. Werklohn Umbau" /></Field></div>
          <Field label="Rechtsgebiet"><Select value={form.area} onChange={(area) => set({ area })} options={matterAreas} /></Field>
          <Field label="Unser Mandant ist"><Select value={form.side} onChange={(side) => set({ side })} options={sides} /></Field>
          <Field label="Gegenstandswert"><MoneyInput value={form.value} onChange={(value) => set({ value })} /></Field>
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
        </Fields>
        <Fields>
          <div className="sm:col-span-2"><Field label="Gegner"><TextInput value={form.opponent} onChange={(opponent) => set({ opponent })} /></Field></div>
          <Field label="Straße"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field>
          <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-3"><Field label="PLZ"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field></div>
          <Field label="Gericht"><TextInput value={form.court} onChange={(court) => set({ court })} placeholder="falls schon anhängig" /></Field>
          <Field label="Aktenzeichen"><TextInput value={form.courtRef} onChange={(courtRef) => set({ courtRef })} /></Field>
        </Fields>
        {(client || form.opponent.trim().length > 2) && (
          <section>
            <h3 className="font-semibold mb-2">Kollisionsprüfung</h3>
            <Conflicts clientId={clientId ?? undefined} names={[...(client ? [{ name: client.name, side: 'client' as const }] : []), { name: form.opponent, side: 'opponent' as const }]} />
            <div className="mt-3"><Field label="Ergebnis der Prüfung" hint="Nötig, wenn ein Name auf der anderen Seite steht (§ 43a Abs. 4 BRAO)" error={wrong('conflictNote')}><TextArea rows={2} value={note} onChange={setNote} /></Field></div>
          </section>
        )}
      </Form>
    </Sheet>
  )
}

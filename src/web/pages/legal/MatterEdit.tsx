import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { covers, matterAreas, type PartyRole, partyRoles, sides } from '~/core/legal/labels.ts'
import { states } from '~/core/advisory/calc/types.ts'
import { api, type ApiError } from '../../api.ts'
import { Button, Callout, confirm, Field, Fields, Form, MoneyInput, Select, Sheet, TextArea, TextInput, toast } from '../../kit/index.ts'
import { StaffSelect } from '../practice/parts.tsx'
import { Conflicts } from './Conflicts.tsx'
import type { MatterData } from './Matter.tsx'

export function EditMatter({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const { title, area, side, value, court, courtRef, state, userId, summary, insurer, insurerNumber, cover, inputTax } = matter
  const [form, setForm] = useState({ title, area, side, value, court, courtRef, state, userId, summary, insurer, insurerNumber, cover, inputTax })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveMatter.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const text = (v: string) => v || null
  return (
    <Sheet open size="lg" onClose={onClose} title={`Akte ${matter.number}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="edit" busy={save.isPending}>Speichern</Button></>}>
      <Form id="edit" onSubmit={() => save.mutate({ id: matter.id, ...form })} className="grid gap-5">
        <Fields>
          <div className="sm:col-span-2"><Field label="Sache" error={error?.field === 'title' ? error.message : undefined}><TextInput value={form.title} onChange={(v) => set({ title: v })} /></Field></div>
          <Field label="Rechtsgebiet"><Select value={form.area} onChange={(v) => set({ area: v })} options={matterAreas} /></Field>
          <Field label="Unser Mandant ist"><Select value={form.side} onChange={(v) => set({ side: v })} options={sides} /></Field>
          <Field label="Gegenstandswert"><MoneyInput value={form.value} onChange={(v) => set({ value: v })} /></Field>
          <Field label="Vorsteuer aus den Kosten" hint="Steht in Mahnantrag und Vollstreckungsauftrag. Nein auch bei privaten oder steuerfreien Sachen"><Select value={form.inputTax === null ? 'default' : form.inputTax ? 'yes' : 'no'} onChange={(v) => set({ inputTax: v === 'default' ? null : v === 'yes' ? 1 : 0 })} options={{ default: `nach Stammdaten und Büchern: ${matter.deductsByDefault ? 'ja' : 'nein'}`, yes: 'ja, der Mandant zieht sie ab', no: 'nein, die Gegenseite schuldet sie mit' }} /></Field>
          {form.inputTax === null && matter.inputTaxDoubt && <div className="sm:col-span-2"><Callout tone="warn" title="Vorsteuer bitte festlegen">{matter.inputTaxDoubt}</Callout></div>}
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(v) => set({ userId: v })} /></Field>
          <div className="sm:col-span-2"><Field label="Worum es geht"><TextArea rows={5} value={form.summary} onChange={(v) => set({ summary: text(v) })} /></Field></div>
        </Fields>
        <Fields>
          <Field label="Gericht"><TextInput value={form.court} onChange={(v) => set({ court: text(v) })} /></Field>
          <Field label="Aktenzeichen des Gerichts"><TextInput value={form.courtRef} onChange={(v) => set({ courtRef: text(v) })} /></Field>
          <Field label="Land des Gerichts" hint="Seine Feiertage verschieben das Ende der Fristen"><Select value={form.state} onChange={(v) => set({ state: v })} options={states} /></Field>
        </Fields>
        <Fields>
          <Field label="Rechtsschutzversicherung"><TextInput value={form.insurer} onChange={(v) => set({ insurer: text(v) })} /></Field>
          <Field label="Versicherungs- oder Schadennummer"><TextInput value={form.insurerNumber} onChange={(v) => set({ insurerNumber: text(v) })} /></Field>
          <Field label="Deckung"><Select value={form.cover} onChange={(v) => set({ cover: v })} options={covers} /></Field>
        </Fields>
      </Form>
    </Sheet>
  )
}

const blank = { role: 'opponent' as PartyRole, name: '', represented: null as string | null, street: null as string | null, zip: null as string | null, city: null as string | null, email: null as string | null, phone: null as string | null, ref: null as string | null, note: null as string | null }

export function PartySheet({ matterId, party, onClose }: { matterId: number; party: MatterData['parties'][number] | null; onClose: () => void }) {
  const [form, setForm] = useState(() => (party ? (Object.fromEntries(Object.keys(blank).map((k) => [k, party[k as keyof typeof blank]])) as typeof blank) : blank))
  const [error, setError] = useState<ApiError | null>(null)
  const set = (key: keyof typeof blank) => (v: string) => setForm({ ...form, [key]: v || (key === 'name' ? '' : null) })
  const save = api.legal.saveParty.useMutation({
    onSuccess: (r) => {
      toast(r.conflicts.length ? `Gespeichert. Mögliche Kollision: ${r.conflicts.map((c) => c.name ?? c.as).join(', ')}` : 'Gespeichert', r.conflicts.length ? 'bad' : 'plain')
      onClose()
    },
    onError: (e) => (setError(e), Boolean(e.field)),
  })
  const remove = api.legal.removeParty.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const row = (key: keyof typeof blank, label: string, hint?: string) => <Field label={label} hint={hint}><TextInput value={form[key]} onChange={set(key)} /></Field>
  return (
    <Sheet open onClose={onClose} title={party ? party.name : 'Beteiligter'} footer={<>{party && <Button look="danger" icon={Trash2} className="mr-auto" onClick={async () => (await confirm({ title: `${party.name} entfernen?`, action: 'Entfernen', danger: true })) && remove.mutate({ id: party.id })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="party" busy={save.isPending} disabled={!form.name.trim()}>Speichern</Button></>}>
      <Form id="party" onSubmit={() => save.mutate({ id: party?.id, matterId, ...form })} className="grid gap-4">
        <Fields>
          <Field label="Rolle"><Select value={form.role} onChange={(role) => setForm({ ...form, role })} options={partyRoles} /></Field>
          <Field label="Name" error={error?.field === 'name' ? error.message : undefined}><TextInput value={form.name} onChange={set('name')} /></Field>
          {row('represented', 'Vertreten durch', 'z. B. Geschäftsführer')}
          {row('ref', 'Zeichen')}
          {row('street', 'Straße')}
          <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-3">{row('zip', 'PLZ')}{row('city', 'Ort')}</div>
          {row('phone', 'Telefon')}
          {row('email', 'E-Mail')}
        </Fields>
        <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={set('note')} /></Field>
        {form.role === 'opponent' && form.name !== party?.name && <Conflicts matterId={matterId} names={[{ name: form.name, side: 'opponent' }]} />}
      </Form>
    </Sheet>
  )
}

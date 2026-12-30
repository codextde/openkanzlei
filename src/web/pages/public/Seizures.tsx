import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Field, Fields, Menu, MoneyInput, Select, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import type { Case } from './Enforcement.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Seizure = Out<'public', 'seizures'>[number]
type Kind = Seizure['kind']
const seizureKinds: Record<Kind, string> = { bank: 'Konto', wage: 'Arbeitseinkommen', other: 'Andere Forderung' }
export function Seizures({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId, day } = scope
  const { data } = api.public.seizures.use({ clientId, reference })
  const [asked, setAsked] = useState<{ kind: 'served' | 'answer' | 'lift'; seizure: Seizure } | null>(null)
  if (!data?.length) return null
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  const state = (s: Seizure) => s.liftedOn ? <Badge>Aufgehoben {formatDate(s.liftedOn)}</Badge> : !s.open ? <Badge tone="good">Gezahlt, bitte aufheben</Badge> : !s.servedOn ? <Badge tone="warn">Zustellung fehlt</Badge> : s.answerBy ? <Badge tone={s.answerBy < day ? 'bad' : 'warn'}>Antwort bis {formatDate(s.answerBy)}</Badge> : <Badge tone={s.declaration!.accepted ? 'good' : 'bad'}>{s.declaration!.accepted ? 'Anerkannt' : 'Nicht anerkannt'}</Badge>
  return (
    <Card title="Pfändungen" flush>
      <Table<Seizure>
        rows={data} rowKey={(s) => s.id} height={320}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 }, { key: 'holder', label: 'Bei', value: (s) => s.holder.name, render: (s) => <span className="block py-1">{s.holder.name}<span className="block text-sm text-muted">{seizureKinds[s.kind]} von {s.name}</span></span> },
          { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'state', label: 'Stand', sortable: false, render: state },
          { key: 'x', label: '', sortable: false, width: 60, render: (s) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Verfügung ${s.nr} bearbeiten`} {...props}>…</Button>} items={[
            { label: 'Verfügung ansehen', onSelect: () => open(s.documentId) }, { label: 'Mitteilung an die Person', onSelect: () => open(s.copyId) }, s.liftId !== null && { label: 'Aufhebung ansehen', onSelect: () => open(s.liftId) },
            may && !s.liftedOn && { label: 'Zustellung eintragen', onSelect: () => setAsked({ kind: 'served', seizure: s }) }, may && !s.liftedOn && s.servedOn !== null && { label: 'Antwort eintragen', onSelect: () => setAsked({ kind: 'answer', seizure: s }) }, may && !s.liftedOn && { label: 'Aufheben', onSelect: () => setAsked({ kind: 'lift', seizure: s }) },
          ]} /> },
        ]}
      />
      {asked && <SeizureDialog clientId={clientId} day={day} {...asked} onClose={() => setAsked(null)} />}
    </Card>
  )
}

function SeizureDialog({ clientId, day, kind, seizure: s, onClose }: { clientId: number; day: string; kind: 'served' | 'answer' | 'lift'; seizure: Seizure; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const [accepted, setAccepted] = useState(true)
  const [amount, setAmount] = useState<number | null>(s.amount)
  const [text, setText] = useState(kind === 'lift' && !s.open ? 'Die Forderung ist gezahlt.' : '')
  const done = { onSuccess: onClose }
  const serve = api.public.serveSeizure.useMutation({ success: (r) => `Antwort erwartet bis ${formatDate(r.answerBy)}`, ...done })
  const declare = api.public.declareSeizure.useMutation({ success: 'Antwort eingetragen', ...done })
  const lift = api.public.liftSeizure.useMutation({ success: 'Pfändung aufgehoben, das Schreiben liegt bereit', ...done })
  const id = s.id
  if (kind === 'served') return (
    <FormDialog size="sm" title="Zustellung" hint={s.holder.name} action="Eintragen" busy={serve.isPending} disabled={!date} onClose={onClose} onSubmit={() => serve.mutate({ clientId, id, servedOn: date! })}>
      <Field label="Zugestellt am" hint="Tag auf der Zustellungsurkunde. Ab dann wirkt die Pfändung, und es laufen zwei Wochen für die Antwort."><DateInput min={s.date} value={date} onChange={setDate} /></Field>
    </FormDialog>
  )
  if (kind === 'answer') return (
    <FormDialog title="Antwort" hint={s.holder.name} action="Eintragen" busy={declare.isPending} disabled={!date} onClose={onClose} onSubmit={() => declare.mutate({ clientId, id, date: date!, accepted, amount: accepted ? amount : null, note: text })}>
      <Fields><Field label="Eingegangen am"><DateInput min={s.servedOn ?? s.date} value={date} onChange={setDate} /></Field>{accepted && <Field label="Wird gezahlt"><MoneyInput value={amount} onChange={setAmount} /></Field>}</Fields>
      <Switch checked={accepted} onChange={setAccepted} label="Die Forderung wird anerkannt" />
      <Field label="Weitere Angaben" hint="Vorrangige Pfändungen, Ansprüche anderer, Pfändungsschutzkonto"><TextArea rows={3} value={text} onChange={setText} /></Field>
    </FormDialog>
  )
  return (
    <FormDialog size="sm" title={`Pfändung ${s.nr} aufheben`} hint={s.holder.name} action="Aufheben" busy={lift.isPending} disabled={!date || text.trim().length < 3} onClose={onClose} onSubmit={() => lift.mutate({ clientId, id, date: date!, reason: text })}>
      <Field label="Am"><DateInput min={s.date} value={date} onChange={setDate} /></Field>
      <Field label="Grund"><TextInput value={text} onChange={setText} /></Field>
    </FormDialog>
  )
}

const holders: Record<Kind, string> = { bank: 'Bank', wage: 'Arbeitgeber', other: 'Wer zahlen soll' }
export function SeizeDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found: Case; onClose: () => void }) {
  const [form, setForm] = useState({ kind: 'bank' as Kind, name: '', street: '', zip: '', city: '', subject: '', expense: null as number | null, fee: undefined as number | null | undefined })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data: numbers } = api.public.caseNumbers.use({ clientId, reference: found.reference, date: day })
  const seize = api.public.seize.useMutation({ success: (r) => `Verfügung ${r.nr} und Mitteilung geschrieben`, onSuccess: onClose })
  const fee = form.fee === undefined ? (numbers?.seizure ?? null) : form.fee
  const { name, street, zip, city } = form
  return (
    <FormDialog
      title="Forderung pfänden" hint={`${found.name}, ${formatEuro(numbers?.open ?? found.sums.total)} offen`} action="Verfügung schreiben" busy={seize.isPending} disabled={!numbers || !name || !street || !zip || !city} onClose={onClose}
      onSubmit={() => seize.mutate({ clientId, reference: found.reference, kind: form.kind, date: day, holder: { name, street, zip, city }, subject: form.subject, fee: fee ?? 0, expense: form.expense ?? 0 })}
    >
      <Field label="Gepfändet wird"><Select value={form.kind} onChange={(kind) => set({ kind })} options={{ bank: 'Guthaben bei einer Bank', wage: 'Arbeitseinkommen beim Arbeitgeber', other: 'Eine andere Forderung' }} /></Field>
      <Fields><Field label={holders[form.kind]}><TextInput value={name} onChange={(v) => set({ name: v })} /></Field><Field label="Straße"><TextInput value={street} onChange={(v) => set({ street: v })} /></Field><Field label="Postleitzahl"><TextInput value={zip} onChange={(v) => set({ zip: v })} /></Field><Field label="Ort"><TextInput value={city} onChange={(v) => set({ city: v })} /></Field></Fields>
      {form.kind === 'other' ? <Field label="Anspruch" hint="Zum Beispiel: Miete für die Wohnung Am Bach 3, monatlich"><TextArea rows={2} value={form.subject} onChange={(subject) => set({ subject })} /></Field> : <Field label={form.kind === 'bank' ? 'IBAN' : 'Personalnummer'} hint={form.kind === 'bank' ? 'Leer: alle Konten bei dieser Bank' : 'Falls bekannt'}><TextInput value={form.subject} onChange={(subject) => set({ subject })} /></Field>}
      <Fields><Field label="Gebühr" hint={numbers?.costLaw || undefined}><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field><Field label="Auslagen" hint="Zum Beispiel für die Zustellung"><MoneyInput value={form.expense} onChange={(expense) => set({ expense })} /></Field></Fields>
      <Callout>Beide Schreiben lassen Sie förmlich zustellen, zuerst das an {form.kind === 'bank' ? 'die Bank' : form.kind === 'wage' ? 'den Arbeitgeber' : 'den Dritten'}.</Callout>
    </FormDialog>
  )
}

import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Field, Fields, Menu, MoneyInput, Select, Table, TextInput } from '../../kit/index.ts'
import type { Case } from './Enforcement.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Mortgage = Out<'public', 'mortgages'>[number]
const state = (m: Mortgage) => m.clearedOn ? <Badge>Löschung bewilligt</Badge> : m.refusedOn ? <Badge tone="bad">Abgelehnt</Badge> : !m.enteredOn ? <Badge tone="warn">Beantragt</Badge> : m.open ? <Badge tone="accent">Eingetragen, {m.entry}</Badge> : <Badge tone="good">Gezahlt, Löschung bewilligen</Badge>
/** Claims secured on the land of the debtor. */
export function Mortgages({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId, day } = scope
  const { data } = api.public.mortgages.use({ clientId, reference })
  const [asked, setAsked] = useState<{ step: 'answer' | 'clear'; m: Mortgage } | null>(null)
  if (!data?.length) return null
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  return (
    <Card title="Sicherungshypotheken" flush>
      <Table<Mortgage>
        rows={data} rowKey={(m) => m.id} height={320}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 }, { key: 'name', label: 'Person', render: (m) => <span className="block py-1">{m.name}<span className="block text-sm text-muted">{m.plots.map((p) => `${p.register}, Blatt ${p.sheet}`).join('; ')}{m.note ? `: ${m.note}` : ''}</span></span> },
          { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'amount', label: 'Betrag', type: 'money', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: state },
          { key: 'x', label: '', sortable: false, width: 60, render: (m) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Hypothek ${m.nr} bearbeiten`} {...props}>…</Button>} items={[
            { label: 'Ersuchen ansehen', onSelect: () => open(m.documentId) }, { label: 'Mitteilung an die Person', onSelect: () => open(m.copyId) }, m.clearedId !== null && { label: 'Löschungsbewilligung ansehen', onSelect: () => open(m.clearedId) },
            may && !m.enteredOn && !m.refusedOn && { label: 'Antwort des Grundbuchamts eintragen', onSelect: () => setAsked({ step: 'answer', m }) }, may && m.enteredOn !== null && !m.clearedOn && !m.open && { label: 'Löschung bewilligen', onSelect: () => setAsked({ step: 'clear', m }) },
          ]} /> },
        ]}
      />
      {asked?.step === 'answer' && <AnswerDialog clientId={clientId} day={day} m={asked.m} onClose={() => setAsked(null)} />}
      {asked?.step === 'clear' && <ClearDialog clientId={clientId} day={day} m={asked.m} onClose={() => setAsked(null)} />}
    </Card>
  )
}

function AnswerDialog({ clientId, day, m, onClose }: { clientId: number; day: string; m: Mortgage; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const [result, setResult] = useState<'entered' | 'refused'>('entered')
  const [entry, setEntry] = useState('')
  const answer = api.public.answerMortgage.useMutation({ success: 'Antwort eingetragen', onSuccess: onClose })
  const entered = result === 'entered'
  return (
    <FormDialog size="sm" title="Antwort des Grundbuchamts" hint={m.name} action="Eintragen" busy={answer.isPending} disabled={!date || !entry.trim()} onClose={onClose} onSubmit={() => answer.mutate({ clientId, id: m.id, date: date!, entered, entry })}>
      <Field label="Ergebnis"><Select value={result} onChange={(v) => setResult(v ?? result)} options={{ entered: 'Eingetragen', refused: 'Abgelehnt' }} /></Field>
      <Field label={entered ? 'Eingetragen am' : 'Abgelehnt am'}><DateInput min={m.date} value={date} onChange={setDate} /></Field>
      <Field label={entered ? 'Laufende Nummer in Abteilung III' : 'Grund'}><TextInput value={entry} onChange={setEntry} placeholder={entered ? 'Nr. 3' : undefined} /></Field>
    </FormDialog>
  )
}
function ClearDialog({ clientId, day, m, onClose }: { clientId: number; day: string; m: Mortgage; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const clear = api.public.clearMortgage.useMutation({ success: 'Löschungsbewilligung liegt bereit', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Löschung bewilligen" hint={`${m.name}, ${formatEuro(m.amount)}`} action="Bewilligen" busy={clear.isPending} disabled={!date} onClose={onClose} onSubmit={() => clear.mutate({ clientId, id: m.id, date: date! })}>
      <Field label="Am" hint="Die Bewilligung braucht Unterschrift und Siegel. Den Antrag beim Grundbuchamt stellt die Person selbst."><DateInput min={m.enteredOn ?? m.date} value={date} onChange={setDate} /></Field>
    </FormDialog>
  )
}

const plot = { register: '', sheet: '', number: '', parcel: '', amount: null as number | null }
export function MortgageDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found: Case; onClose: () => void }) {
  const { data: terms } = api.public.mortgageTerms.use({ clientId, reference: found.reference, date: day })
  const [form, setForm] = useState({ name: 'Amtsgericht, Grundbuchamt', street: '', zip: '', city: '', plots: [plot], burden: undefined as boolean | undefined, confirmed: false, fee: undefined as number | null | undefined })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const request = api.public.requestMortgage.useMutation({ success: (r) => `Ersuchen ${r.nr} und Mitteilung geschrieben`, onSuccess: onClose })
  const total = terms?.open ?? found.sums.total
  // The first plot carries what the others leave.
  const rest = total - form.plots.slice(1).reduce((n, p) => n + (p.amount ?? 0), 0)
  const fee = form.fee === undefined ? (terms?.fee ?? null) : form.fee
  const burden = form.burden ?? terms?.land ?? false
  const change = (k: number, c: Partial<typeof plot>) => set({ plots: form.plots.map((p, n) => (n === k ? { ...p, ...c } : p)) })
  const small = terms && terms.open - terms.interest <= 750_00
  return (
    <FormDialog size="lg" title="Hypothek eintragen lassen" hint={`${found.name}, ${formatEuro(total)} offen`} action="Ersuchen schreiben" busy={request.isPending} disabled={!terms || Boolean(small) || !form.confirmed || !form.city || form.plots.some((p, k) => !p.register || !p.sheet || (k > 0 && !p.amount))} onClose={onClose}
      onSubmit={() => request.mutate({ clientId, reference: found.reference, date: day, office: { name: form.name, street: form.street, zip: form.zip, city: form.city }, plots: form.plots.map((p, k) => ({ ...p, amount: k ? p.amount! : rest })), burden, confirmed: form.confirmed, fee: fee ?? 0 })}>
      {small && <Callout tone="warn">Eine Sicherungshypothek gibt es nur für mehr als 750 € ohne Zinsen (§ 866 Abs. 3 der Zivilprozessordnung).</Callout>}
      <Fields><Field label="Grundbuchamt"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field><Field label="Straße"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field><Field label="Postleitzahl"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field></Fields>
      {form.plots.map((p, k) => (
        <div key={k} className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <Fields><Field label="Grundbuch von"><TextInput value={p.register} onChange={(register) => change(k, { register })} /></Field><Field label="Blatt"><TextInput value={p.sheet} onChange={(sheet) => change(k, { sheet })} /></Field><Field label="Nummer im Bestandsverzeichnis"><TextInput value={p.number} onChange={(number) => change(k, { number })} /></Field><Field label="Flur und Flurstück"><TextInput value={p.parcel} onChange={(parcel) => change(k, { parcel })} /></Field></Fields>
          <Fields><Field label="Betrag auf diesem Grundstück" hint={k || form.plots.length === 1 ? undefined : 'Was die anderen Grundstücke übrig lassen'}><MoneyInput value={k ? p.amount : rest} disabled={!k} onChange={(amount) => change(k, { amount })} /></Field></Fields>
          {k > 0 && <div><Button size="sm" look="quiet" onClick={() => set({ plots: form.plots.filter((_, n) => n !== k) })}>Entfernen</Button></div>}
        </div>
      ))}
      <div><Button size="sm" icon={Plus} onClick={() => set({ plots: [...form.plots, plot] })}>Weiteres Grundstück</Button></div>
      <Field label="Gebühr" hint={terms?.feeLaw || undefined}><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field>
      <Checkbox checked={burden} onChange={(v) => set({ burden: v })} label="Öffentliche Last auf diesem Grundstück, zum Beispiel Grundsteuer oder Beiträge" />
      {burden && <Callout>Solche Forderungen haben in der Zwangsversteigerung schon Vorrang. Die Hypothek wird deshalb nur für den Fall beantragt, dass dieser Vorrang wegfällt.</Callout>}
      <Checkbox checked={form.confirmed} onChange={(confirmed) => set({ confirmed })} label="Die Forderung ist vollstreckbar: Bescheid bekannt gegeben, fällig, gemahnt und nicht ausgesetzt" />
    </FormDialog>
  )
}

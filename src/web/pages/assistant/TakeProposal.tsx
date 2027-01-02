import { useState } from 'react'
import { formatDate, localDay } from '~/core/dates.ts'
import { type HearingKind, hearingKinds } from '~/core/legal/labels.ts'
import { computePeriod, periodEnd, periodRule } from '~/core/legal/periods.ts'
import { nextWorkday } from '~/core/tax/deadlines.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, Select, Switch, TextInput } from '../../kit/index.ts'
import type { MatterData } from '../legal/Matter.tsx'
import { StaffSelect } from '../practice/parts.tsx'

export type Proposal = Out<'assistant', 'matterDeadlines'>['proposals'][number]

/** A proposal with everything open to correction. Only this enters it into the deadline book. */
export function TakeProposal({ matter, proposal: p, onClose, onDone }: { matter: MatterData; proposal: Proposal; onClose: () => void; onDone: () => void }) {
  const me = useMe()
  const [title, setTitle] = useState(p.title)
  const [event, setEvent] = useState<string | null>(p.event)
  const [due, setDue] = useState<string | null>(p.due)
  const [strict, setStrict] = useState(true)
  const [userId, setUserId] = useState<number | null>(matter.userId ?? me.id)
  const [kind, setKind] = useState<HearingKind>(p.kind ?? 'hearing')
  const [day, setDay] = useState<string | null>(localDay(p.at) ?? null)
  const [clock, setClock] = useState(p.at?.slice(11) ?? '')
  const [place, setPlace] = useState(matter.court ?? '')
  const [error, setError] = useState('')
  const done = { success: p.type === 'hearing' ? 'Termin eingetragen' : 'Frist steht im Fristenbuch', onSuccess: onDone, onError: (e: ApiError) => (setError(e.message), true) }
  const byLaw = api.legal.addPeriod.useMutation(done)
  const bySet = api.legal.addDate.useMutation(done)
  const hearing = api.legal.saveHearing.useMutation(done)
  const rule = p.rule ? periodRule(p.rule) : undefined
  const last = p.type === 'rule' ? (event && rule ? computePeriod(rule, event, matter.state).due : null) : p.type === 'span' ? (event && p.span ? nextWorkday(periodEnd(event, p.span.count, p.span.unit), matter.state) : null) : due
  const ready = p.type === 'hearing' ? day && /^\d{1,2}:\d\d$/.test(clock) : last && title.trim().length > 1
  const save = () => {
    if (!ready) return
    if (p.type === 'hearing') hearing.mutate({ matterId: matter.id, at: `${day}T${clock.padStart(5, '0')}`, kind, place: place.trim() || null, userId, note: null })
    else if (p.type === 'rule') byLaw.mutate({ matterId: matter.id, rule: p.rule!, event: event!, linked: true, userId })
    else bySet.mutate({ matterId: matter.id, title: title.trim(), due: last!, strict, userId })
  }
  return (
    <Dialog open onClose={onClose} title={p.type === 'hearing' ? 'Termin eintragen' : 'Frist eintragen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="proposal" disabled={!ready} busy={byLaw.isPending || bySet.isPending || hearing.isPending}>Eintragen</Button></>}>
      <Form id="proposal" onSubmit={save} className="grid gap-4">
        <blockquote className="rounded-md bg-sunken px-3.5 py-3 text-sm">„{p.quote}“<span className="block text-muted mt-1">{p.documentName}</span></blockquote>
        {p.type === 'hearing' ? (
          <Fields>
            <Field label="Art"><Select value={kind} options={hearingKinds} onChange={(k) => setKind(k as HearingKind)} /></Field>
            <Field label="Ort"><TextInput value={place} onChange={setPlace} /></Field>
            <Field label="Tag"><DateInput value={day} onChange={setDay} /></Field>
            <Field label="Uhrzeit"><TextInput inputMode="numeric" value={clock} onChange={setClock} placeholder="10:30" /></Field>
          </Fields>
        ) : p.type === 'rule' ? <p className="font-medium">{rule?.label} <span className="font-normal text-muted">({rule?.law})</span></p> : <Field label="Was ist zu tun?"><TextInput value={title} onChange={setTitle} /></Field>}
        <Fields>
          {(p.type === 'rule' || p.type === 'span') && <Field label={rule?.start ?? 'Beginn, meist die Zustellung'} hint="Tag aus dem Empfangsbekenntnis oder von der Zustellungsurkunde"><DateInput value={event} onChange={setEvent} /></Field>}
          {p.type === 'date' && <Field label="Ablauf"><DateInput value={due} onChange={setDue} /></Field>}
          <Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field>
        </Fields>
        {(p.type === 'rule' || p.type === 'span') && last && <p className="rounded-md bg-sunken px-3.5 py-3 flex justify-between gap-4"><span>Letzter Tag</span><span className="font-semibold">{formatDate(last)}</span></p>}
        {(p.type === 'date' || p.type === 'span') && <Switch checked={strict} onChange={setStrict} label="Mit zweiter Prüfung" hint="Eine andere Person bestätigt, dass die Frist gewahrt ist" />}
        {error && <p className="text-bad">{error}</p>}
      </Form>
    </Dialog>
  )
}

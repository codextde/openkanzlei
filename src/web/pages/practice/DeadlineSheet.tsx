import { useState } from 'react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { type DeadlineKind, deadlineKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, DateInput, Dialog, Facts, Field, Fields, Form, Menu, Select, Sheet, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { DeadlineState } from './Deadlines.tsx'
import { ClientInput, Heading, History, StaffSelect } from './parts.tsx'
import { useLocation } from 'wouter'

type Detail = Out<'practice', 'deadline'>
const actions: Record<string, string> = {
  created: 'Eingetragen', moved: 'Verlegt', changed: 'Geändert', assigned: 'Zugewiesen', done: 'Erledigt', checked: 'Zweite Prüfung', reopened: 'Wieder geöffnet', struck: 'Gestrichen',
  extensionRequested: 'Verlängerung beantragt', extensionGranted: 'Verlängerung bewilligt', extensionRejected: 'Verlängerung abgelehnt',
}
const describe = (entry: Detail['log'][number]) => {
  const data = entry.data ? (JSON.parse(entry.data) as { from?: string; to?: string; until?: string; due?: string; standIn?: string }) : {}
  const standIn = data.standIn ? `, in Vertretung für ${data.standIn}` : ''
  if (data.from && data.to && data.from !== data.to) return `${actions[entry.action]}: ${formatDate(data.from)} auf ${formatDate(data.to)}${standIn}`
  return `${actions[entry.action] ?? entry.action}${data.until ? ` bis ${formatDate(data.until)}` : entry.action === 'created' && data.due ? ` mit Frist ${formatDate(data.due)}` : ''}${standIn}`
}

export function DeadlineSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = api.practice.deadline.use({ id })
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [dialog, setDialog] = useState<'edit' | 'strike' | 'reopen' | 'extend' | 'answer' | 'alone' | null>(null)
  const complete = api.practice.completeDeadlines.useMutation({ success: (o) => (o.waiting ? 'Erledigt. Eine andere Person prüft noch nach.' : 'Frist erledigt.') })
  const check = api.practice.checkDeadline.useMutation({ success: 'Zweite Prüfung abgezeichnet.', onSuccess: () => setDialog(null) })
  if (!data) return <Sheet open onClose={onClose} title={error ? 'Frist' : 'Lädt'}>{error ? error.message : <Spinner />}</Sheet>
  const { row } = data
  const close = () => setDialog(null)
  return (
    <>
      <Sheet open onClose={onClose} title={row.title} hint={row.clientName ?? 'Kanzlei'}
        footer={mayWrite && <>
          {row.status === 'open' && <Menu trigger={(p) => <Button {...p}>Weitere Schritte</Button>} items={[{ label: 'Ändern oder verlegen', onSelect: () => setDialog('edit') }, row.clientId !== null && row.kind !== 'objection' && row.extensionState !== 'requested' && { label: 'Verlängerung beantragen', onSelect: () => setDialog('extend') }, { label: 'Streichen', danger: true, onSelect: () => setDialog('strike') }]} />}
          {row.status === 'open' && <Button look="primary" busy={complete.isPending} onClick={() => complete.mutate({ ids: [row.id] })}>Erledigt</Button>}
          {row.status !== 'open' && <Button onClick={() => setDialog('reopen')}>Wieder öffnen</Button>}
          {row.status === 'check' && <Button look="primary" busy={check.isPending} onClick={() => (data.alone ? setDialog('alone') : check.mutate({ id: row.id }))}>Zweite Prüfung abzeichnen</Button>}
        </>}>
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2"><DeadlineState row={row} />{Boolean(row.strict) && <Badge>Ausschlussfrist</Badge>}</div>
          {row.status === 'check' && <Callout title="Erledigt, aber noch nicht geprüft">{row.doneName ? `${row.doneName} hat diese Ausschlussfrist erledigt.` : 'Diese Ausschlussfrist ist erledigt.'} Eine andere Person sieht nach und zeichnet ab.</Callout>}
          {row.extensionState === 'requested' && <Callout title={`Verlängerung bis ${formatDate(row.extensionUntil)} beantragt`} actions={mayWrite && row.status === 'open' && <Button size="sm" onClick={() => setDialog('answer')}>Antwort eintragen</Button>}>Die Frist gilt weiter, bis das Finanzamt zustimmt.{row.extensionPostId && <> <button type="button" className="text-accent font-medium" onClick={() => navigate(`/post?ansicht=ausgang&id=${row.extensionPostId}`)}>Schreiben ansehen</button></>}</Callout>}
          <Facts items={[['Frist', formatDate(row.due)], ['Vorfrist', formatDate(row.notice)], ['Art', deadlineKinds[row.kind]], ['Zuständig', row.userName ?? 'niemand'], ['Beginn', formatDate(row.received)], ['Erledigt', row.doneAt && `${formatDate(row.doneAt.slice(0, 10))}${row.doneName ? `, ${row.doneName}` : ''}`], ['Zweite Prüfung', row.checkedAt && `${formatDate(row.checkedAt.slice(0, 10))}, ${row.checkName}`]]} />
          {row.note && <p className="text-muted whitespace-pre-wrap">{row.note}</p>}
          {row.postId && <div><Button size="sm" onClick={() => navigate(`/post?ansicht=eingang&id=${row.postId}`)}>Schreiben dazu ansehen</Button></div>}
        </div>
        <Heading>Verlauf</Heading>
        <History entries={data.log.map((l) => ({ id: l.id, at: l.at, name: l.name, text: describe(l), note: l.reason }))} />
      </Sheet>
      {dialog === 'edit' && <DeadlineForm row={row} onClose={close} />}
      {dialog === 'extend' && <ExtendDialog row={row} onClose={close} />}
      {dialog === 'answer' && <AnswerDialog row={row} onClose={close} />}
      {dialog === 'strike' && <ReasonDialog id={row.id} kind="strike" onClose={close} />}
      {dialog === 'reopen' && <ReasonDialog id={row.id} kind="reopen" onClose={close} />}
      {dialog === 'alone' && <AloneDialog busy={check.isPending} onClose={close} onDone={(reason) => check.mutate({ id: row.id, reason })} />}
    </>
  )
}

function AloneDialog({ busy, onClose, onDone }: { busy: boolean; onClose: () => void; onDone: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  return (
    <Dialog open size="sm" onClose={onClose} title="Zweite Prüfung" hint="Sie arbeiten allein. Halten Sie fest, wie Sie geprüft haben." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="alone" look="primary" busy={busy}>Abzeichnen</Button></>}>
      <Form id="alone" onSubmit={() => onDone(reason)}><Field label="Geprüft durch"><TextInput autoFocus value={reason} onChange={setReason} placeholder="Übertragungsprotokoll angesehen" /></Field></Form>
    </Dialog>
  )
}

function ReasonDialog({ id, kind, onClose }: { id: number; kind: 'strike' | 'reopen'; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const options = { onSuccess: onClose, onError: (e: Error) => (setError(e.message), true) }
  const strike = api.practice.strikeDeadlines.useMutation({ ...options, success: 'Frist gestrichen.' })
  const reopen = api.practice.reopenDeadline.useMutation({ ...options, success: 'Frist ist wieder offen.' })
  const words = kind === 'strike' ? { title: 'Frist streichen', hint: 'Sie bleibt mit Grund im Buch sichtbar.', action: 'Streichen' } : { title: 'Frist wieder öffnen', hint: 'Der bisherige Verlauf bleibt erhalten.', action: 'Wieder öffnen' }
  const send = () => (reason.trim().length < 3 ? setError('Bitte einen Grund nennen.') : kind === 'strike' ? strike.mutate({ ids: [id], reason }) : reopen.mutate({ id, reason }))
  return (
    <Dialog open size="sm" onClose={onClose} title={words.title} hint={words.hint} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="reason" look={kind === 'strike' ? 'danger' : 'primary'} busy={strike.isPending || reopen.isPending}>{words.action}</Button></>}>
      <Form id="reason" onSubmit={send}><Field label="Grund" error={error}><TextInput autoFocus value={reason} onChange={(v) => (setReason(v), setError(''))} /></Field></Form>
    </Dialog>
  )
}

function ExtendDialog({ row, onClose }: { row: Detail['row']; onClose: () => void }) {
  const [, navigate] = useLocation()
  const [until, setUntil] = useState<string | null>(addMonths(row.due, 2))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const day = api.practice.workday.use(until ? { clientId: row.clientId, date: until } : false)
  const save = api.practice.requestExtension.useMutation({ success: 'Antrag liegt als Entwurf im Postausgang.', onSuccess: (o) => navigate(`/post?ansicht=ausgang&id=${o.postId}`), onError: (e) => (setError(e), true) })
  return (
    <Dialog open onClose={onClose} title="Verlängerung beantragen" hint={`${row.title}, bisher ${formatDate(row.due)}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="extend" look="primary" busy={save.isPending}>Schreiben erstellen</Button></>}>
      <Form id="extend" className="grid gap-3.5" onSubmit={() => (until ? save.mutate({ id: row.id, until, reason }) : setError({ field: 'until', message: 'Bitte den neuen Termin nennen.' }))}>
        <Field label="Neuer Termin" error={error?.field === 'until' && error.message} hint={day.data && until && day.data.due !== until ? `Kein Arbeitstag, der nächste ist der ${formatDate(day.data.due)}.` : undefined}><DateInput autoFocus value={until} onChange={(d) => (setUntil(d), setError(null))} /></Field>
        <Field label="Begründung für das Finanzamt" error={error && error.field !== 'until' && error.message}><TextArea rows={3} value={reason} onChange={(v) => (setReason(v), setError(null))} placeholder="Der Mandant hat die Bescheinigung der Bank noch nicht erhalten." /></Field>
      </Form>
    </Dialog>
  )
}

function AnswerDialog({ row, onClose }: { row: Detail['row']; onClose: () => void }) {
  const [until, setUntil] = useState<string | null>(row.extensionUntil)
  const answer = api.practice.answerExtension.useMutation({ success: (_, i) => (i.granted ? 'Frist verlängert.' : 'Ablehnung eingetragen.'), onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Antwort des Finanzamts" footer={<><Button busy={answer.isPending} onClick={() => answer.mutate({ id: row.id, granted: false })}>Abgelehnt</Button><Button look="primary" busy={answer.isPending} onClick={() => answer.mutate({ id: row.id, granted: true, until: until ?? undefined })}>Bewilligt</Button></>}>
      <Field label="Bewilligt bis"><DateInput value={until} onChange={setUntil} /></Field>
    </Dialog>
  )
}

export function DeadlineForm({ row, clientId = null, onClose }: { row?: Detail['row']; clientId?: number | null; onClose: () => void }) {
  const [form, setForm] = useState({
    clientId: row ? row.clientId : clientId, kind: (row?.kind ?? 'other') as DeadlineKind, title: row?.title ?? '', received: row?.received ?? null, due: row?.due ?? null, notice: row?.notice ?? null, strict: Boolean(row?.strict), userId: row?.userId ?? null, note: row?.note ?? '', reason: '',
  })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveDeadline.useMutation({ success: row ? 'Frist geändert.' : 'Frist eingetragen.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const day = api.practice.workday.use(form.due ? { clientId: form.clientId, date: form.due } : false)
  const shift = day.data && form.due && day.data.due !== form.due ? day.data.due : null
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    if (!form.due) return setError({ field: 'due', message: 'Wann läuft die Frist ab?' })
    save.mutate({ ...form, id: row?.id, due: form.due, notice: form.notice ?? undefined, reason: form.reason || undefined, note: form.note || null })
  }
  return (
    <Dialog open onClose={onClose} title={row ? 'Frist ändern' : 'Frist eintragen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="deadline" look="primary" busy={save.isPending}>{row ? 'Ändern' : 'Eintragen'}</Button></>}>
      <Form id="deadline" onSubmit={submit} className="grid gap-3.5">
        {error && !['title', 'due', 'reason', 'notice'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Wofür" error={wrong('title')}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} placeholder="Stellungnahme zur Anhörung" /></Field>
        <Fields>
          <Field label="Mandant"><ClientInput value={form.clientId} onChange={(id) => set({ clientId: id })} none="Kanzlei" /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind, strict: kind === 'objection' || kind === 'court' ? true : form.strict })} options={Object.entries(deadlineKinds).map(([value, label]) => ({ value: value as DeadlineKind, label }))} /></Field>
          <Field label="Beginn, z. B. Zugang"><DateInput value={form.received} onChange={(received) => set({ received })} /></Field>
          <Field label="Frist" error={wrong('due')} hint={shift && <>Kein Arbeitstag. <button type="button" className="text-accent font-medium" onClick={() => set({ due: shift, notice: null })}>Auf den {formatDate(shift)} legen</button></>}><DateInput value={form.due} onChange={(due) => set({ due, notice: null })} /></Field>
          <Field label="Vorfrist" error={wrong('notice')} hint={form.notice ? undefined : 'Wird aus der Art berechnet.'}><DateInput value={form.notice} reference={form.due ?? today()} onChange={(notice) => set({ notice })} /></Field>
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
        </Fields>
        <Switch checked={form.strict} onChange={(strict) => set({ strict })} label="Ausschlussfrist" hint="Lässt sich nicht verlängern. Eine zweite Person prüft, ob sie erledigt ist." />
        <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        {row && <Field label="Grund der Änderung" error={wrong('reason')} hint="Steht im Verlauf der Frist."><TextInput value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
      </Form>
    </Dialog>
  )
}

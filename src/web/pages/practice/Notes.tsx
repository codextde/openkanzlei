import { useState } from 'react'
import { BellRing, MessagesSquare, Plus, Trash2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { noteKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, SearchInput, Select, Spacer, Switch, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { MailDialog } from './MailDialog.tsx'
import { ClientInput, ClientName, Due, PersonFilter, StaffSelect, usePerson } from './parts.tsx'

export type Note = Out<'practice', 'notes'>[number]

/** Talks with all clients, newest first. */
export function Notes() {
  const mayWrite = useCan('kanzlei:write')
  const person = usePerson('notes')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<Note | 'new' | null>(null)
  const { data } = api.practice.notes.use({ search: search || undefined, userId: person.userId, open })
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Betreff, Text, Name" />
        <PersonFilter {...person} />
        <Checkbox label="Nur mit offener Wiedervorlage" checked={open} onChange={setOpen} />
        <Spacer />
        {mayWrite && <Button icon={Plus} onClick={() => setDialog('new')}>Notiz</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(n) => n.id} onRow={setDialog} height="calc(100dvh - 260px)"
          empty={<Empty icon={MessagesSquare} title={search || open ? 'Keine Notiz passt zur Auswahl' : 'Noch keine Gesprächsnotizen'} action={!search && !open && mayWrite && <Button onClick={() => setDialog('new')}>Erste Notiz schreiben</Button>}>{search || open ? undefined : 'Halten Sie Telefonate und Besprechungen fest. Mit einer Wiedervorlage wird daraus eine Aufgabe.'}</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 105 }, { key: 'kind', label: 'Art', width: 130, wide: true, render: (n) => noteKinds[n.kind], className: 'text-muted' },
            { key: 'subject', label: 'Betreff', render: (n) => <><span className="block truncate max-w-[min(48ch,52vw)]">{n.subject}</span><span className="md:hidden block text-sm text-muted truncate max-w-[52vw] pb-1">{n.clientName}</span></> },
            { key: 'clientNumber', label: 'Mandant', wide: true, render: (n) => <span className="block max-w-[28ch] truncate"><ClientName name={n.clientName} number={n.clientNumber} /></span> },
            { key: 'userName', label: 'Von', wide: true, className: 'whitespace-nowrap' }, { key: 'followUp', label: 'Wiedervorlage', width: 130, wide: true, render: (n) => n.followUp && <Due date={n.followUp} done={Boolean(n.followDone)} /> },
          ]} />
      </Card>
      {dialog && <NoteDialog note={dialog === 'new' ? undefined : dialog} onClose={() => setDialog(null)} />}
    </>
  )
}

export function NoteDialog({ note: n, clientId, onClose }: { note?: Note; clientId?: number; onClose: () => void }) {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write') && (!n || n.createdBy === me.id || me.chief)
  const [client, setClient] = useState(n?.clientId ?? clientId ?? null)
  const [form, setForm] = useState({ date: (n?.date ?? today()) as string | null, kind: n?.kind ?? ('call' as keyof typeof noteKinds), person: n?.person ?? '', subject: n?.subject ?? '', text: n?.text ?? '' })
  const [again, setAgain] = useState(Boolean(n?.followUp))
  const [due, setDue] = useState<string | null>(n?.followUp ?? addDays(today(), 7))
  const [userId, setUserId] = useState<number | null>(me.id)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveNote.useMutation({ success: 'Notiz gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeNote.useMutation({ success: 'Notiz gelöscht.', onSuccess: onClose })
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    if (!client) return setError({ field: 'clientId', message: 'Bitte den Mandanten wählen.' })
    if (!form.date) return setError({ field: 'date', message: 'Datum fehlt.' })
    save.mutate({ id: n?.id, clientId: client, ...form, date: form.date, followUp: again && due && !n?.followDone ? { due, userId } : null })
  }
  return (
    <Dialog open size="lg" onClose={onClose} title={n ? 'Gesprächsnotiz' : 'Neue Gesprächsnotiz'} hint={n && [n.clientName, n.userName, n.changedAt && `geändert am ${formatDate(n.changedAt.slice(0, 10))}`].filter(Boolean).join(', ')} footer={mayWrite ? <>{n && <Button look="quiet" className="mr-auto" icon={Trash2} aria-label="Notiz löschen" onClick={async () => (await confirm({ title: 'Notiz löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id: n.id })} />}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="note" look="primary" busy={save.isPending}>Speichern</Button></> : <Button onClick={onClose}>Schließen</Button>}>
      <Form id="note" className="grid gap-3.5" onSubmit={submit}>
        {error && !['clientId', 'date', 'subject', 'due'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Worum ging es?" error={wrong('subject')}><TextInput autoFocus value={form.subject} onChange={(subject) => set({ subject })} /></Field>
        <Fields columns={3}>
          {!clientId && !n && <Field label="Mandant" error={wrong('clientId')}><ClientInput value={client} onChange={(id) => (setClient(id), setError(null))} /></Field>}
          <Field label="Mit wem?"><TextInput value={form.person} onChange={(person) => set({ person })} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={noteKinds} /></Field>
          <Field label="Datum" error={wrong('date')}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        </Fields>
        <Field label="Notiz"><TextArea rows={7} value={form.text} onChange={(text) => set({ text })} /></Field>
        {n?.followDone ? <p className="text-muted">Wiedervorlage am {formatDate(n.followUp)} erledigt.</p> : <Switch checked={again} onChange={setAgain} disabled={Boolean(n?.followUp)} label="Wiedervorlage" hint="Erscheint als Aufgabe." />}
        {again && !n?.followDone && <Fields><Field label="Am" error={wrong('due')}><DateInput value={due} onChange={setDue} /></Field><Field label="Wer"><StaffSelect value={userId} onChange={setUserId} /></Field></Fields>}
      </Form>
    </Dialog>
  )
}

const sources = { post: 'Post', mailing: 'Rundschreiben', invoice: 'Rechnung', mail: 'E-Mail' } as const
/** One list for a client: what we noted, and what went out and came in. */
export function ClientHistory({ clientId, onLeave }: { clientId: number; onLeave: (href: string) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const notes = api.practice.notes.use({ clientId })
  const other = api.practice.clientHistory.use({ clientId })
  const [dialog, setDialog] = useState<Note | 'new' | null>(null)
  const [mail, setMail] = useState<number | null>(null)
  const rows = [...(notes.data ?? []).map((n) => ({ key: `n${n.id}`, date: n.date, title: n.subject, label: noteKinds[n.kind] as string, detail: [n.person, n.text].filter(Boolean).join(': '), open: () => setDialog(n), due: n.followUp && !n.followDone ? n.followUp : null })), ...(other.data ?? []).map((o) => ({ key: `${o.source}${o.id}`, date: o.date, title: o.title, label: o.private ? 'E-Mail, privat' : (sources[o.source] as string), detail: o.detail ?? '', open: () => (o.href ? onLeave(o.href) : o.source === 'mail' && setMail(o.id)), due: null }))].sort((x, y) => y.date.localeCompare(x.date))
  return (
    <>
      {mayWrite && <Button icon={Plus} onClick={() => setDialog('new')}>Notiz schreiben</Button>}
      {notes.data && other.data && rows.length === 0 && <p className="text-muted py-3">Telefonate, Besprechungen, Post, E-Mails und Rundschreiben stehen hier in einer Reihe. Ihr Postfach verbinden Sie unter „Mein Zugang“.</p>}
      <ol className="mt-2">
        {rows.slice(0, 200).map((r) => (
          <li key={r.key}><button type="button" onClick={r.open} className="grid grid-cols-[84px_minmax(0,1fr)_auto] gap-3 w-full text-left py-2.5 border-b border-line hover:bg-hover">
            <span className="text-sm text-muted pt-0.5">{formatDate(r.date)}</span>
            <span className="min-w-0"><span className="block truncate">{r.title}</span>{r.detail && <span className="block text-sm text-muted line-clamp-2">{r.detail}</span>}{r.due && <span className="flex items-center gap-1.5 text-sm text-muted"><BellRing size={13} /><Due date={r.due} /></span>}</span>
            <span><Badge>{r.label}</Badge></span>
          </button></li>
        ))}
      </ol>
      {dialog && <NoteDialog note={dialog === 'new' ? undefined : dialog} clientId={clientId} onClose={() => setDialog(null)} />}
      {mail && <MailDialog id={mail} onLeave={onLeave} onClose={() => setMail(null)} />}
    </>
  )
}

import { useState } from 'react'
import { FolderInput } from 'lucide-react'
import { useLocation } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Menu, Progress, SearchInput, Segmented, Select, Sheet, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { Actions, ClientInput, ClientName, Due, EngagementSelect, Heading, StaffSelect } from './parts.tsx'

type Row = Out<'practice', 'requests'>['rows'][number]
const every = [{ value: 0, label: 'Nicht erinnern' }, { value: 3, label: 'Alle 3 Tage' }, { value: 7, label: 'Jede Woche' }, { value: 14, label: 'Alle 2 Wochen' }]

export function Requests() {
  const [state, setState] = useState<'open' | 'all'>('open')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const { data } = api.practice.requests.use({ state })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.rows.filter((r) => words.every((w) => `${r.title} ${r.clientName} ${r.clientNumber}`.toLowerCase().includes(w)))
  const current = data?.rows.find((r) => r.id === open)
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Anlass" />
        <Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} height="calc(100dvh - 270px)"
          empty={<Empty icon={FolderInput} title="Es fehlen keine Unterlagen">Listen Sie auf, was der Mandant noch schicken soll. Erinnerungen gehen von selbst hinaus, höchstens drei.</Empty>}
          columns={[
            { key: 'clientNumber', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(32ch,42vw)]"><ClientName name={r.clientName} number={r.clientNumber} /></span> },
            { key: 'title', label: 'Wofür', wide: true },
            { key: 'items', label: 'Da', width: 150, value: (r) => r.items.filter((i) => i.receivedAt).length / r.items.length, render: (r) => <Arrived row={r} /> },
            { key: 'due', label: 'Bis', width: 105, render: (r) => <Due date={r.due} done={r.status !== 'open'} /> },
            { key: 'userName', label: 'Zuständig', wide: true, className: 'text-muted' },
            { key: 'sentAt', label: '', sortable: false, wide: true, className: 'text-right', render: (r) => (r.status === 'complete' ? <Badge tone="good">Vollständig</Badge> : r.status === 'void' ? <Badge>Beendet</Badge> : r.reminders ? <Badge tone="warn">{r.reminders === 1 ? 'Einmal' : `${r.reminders}-mal`} erinnert</Badge> : r.sentAt ? <Badge tone="accent">Angefordert</Badge> : <Badge>Noch nicht verschickt</Badge>) },
          ]} />
      </Card>
      {current && data && <RequestSheet row={current} mailReady={data.mailReady} onClose={() => setOpen(null)} />}
    </>
  )
}
const Arrived = ({ row }: { row: Row }) => {
  const done = row.items.filter((i) => i.receivedAt).length
  return <span className="flex items-center gap-2"><span className="whitespace-nowrap">{done} von {row.items.length}</span><span className="w-14 max-md:hidden"><Progress value={done / row.items.length} tone={done === row.items.length ? 'good' : 'accent'} /></span></span>
}

function RequestSheet({ row, mailReady, onClose }: { row: Row; mailReady: boolean; onClose: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [dialog, setDialog] = useState<'edit' | 'mail' | null>(null)
  const receive = api.practice.receiveItem.useMutation({ onSuccess: (o) => o.complete && onClose(), success: (o, i) => (o.complete ? 'Alles da. Die Anforderung ist abgeschlossen.' : i.received ? 'Eingegangen.' : 'Fehlt wieder.') })
  const close = api.practice.closeRequest.useMutation({ success: 'Anforderung beendet.', onSuccess: onClose })
  const letter = api.practice.letterRequest.useMutation({ onSuccess: (o) => navigate(`/post?ansicht=ausgang&id=${o.postId}`) })
  const open = row.status === 'open'
  return (
    <>
      <Sheet open onClose={onClose} title={row.title} hint={row.clientName}
        footer={mayWrite && open && <Actions>
          <Menu trigger={(p) => <Button {...p}>Weitere Schritte</Button>} items={[{ label: 'Ändern', onSelect: () => setDialog('edit') }, { label: 'Beenden, Rest kommt nicht mehr', danger: true, onSelect: async () => (await confirm({ title: 'Anforderung beenden?', text: 'Es gehen keine Erinnerungen mehr hinaus.', action: 'Beenden', danger: true })) && close.mutate({ id: row.id }) }]} />
          <Button busy={letter.isPending} onClick={() => letter.mutate({ id: row.id })}>{row.sentAt ? 'Erinnerung als Brief' : 'Als Brief'}</Button>
          <Button look="primary" onClick={() => setDialog('mail')}>{row.sentAt ? 'Per E-Mail erinnern' : 'Per E-Mail anfordern'}</Button>
        </Actions>}>
        <Facts items={[['Bis', formatDate(row.due)], ['Zuständig', row.userName ?? 'niemand'], ['Angefordert', row.sentAt ? formatDate(row.sentAt.slice(0, 10)) : 'noch nicht'], ['Erinnert', row.reminders ? `${row.reminders}-mal, zuletzt ${formatDate(row.remindedAt?.slice(0, 10))}` : null], ['Nächste Erinnerung', open && row.sentAt && row.reminders < 3 ? formatDate(row.nextAt) : null]]} />
        <Heading>Unterlagen</Heading>
        <ul>{row.items.map((i) => <li key={i.id} className="border-b border-line last:border-0 py-0.5 flex items-center justify-between gap-3"><Checkbox label={i.title} disabled={!mayWrite || row.status === 'void'} checked={Boolean(i.receivedAt)} onChange={(received) => receive.mutate({ id: i.id, received })} />{i.receivedAt && <span className="text-sm text-muted whitespace-nowrap">{formatDate(i.receivedAt.slice(0, 10))}</span>}</li>)}</ul>
      </Sheet>
      {dialog === 'edit' && <RequestForm row={row} onClose={() => setDialog(null)} />}
      {dialog === 'mail' && <MailRequest row={row} ready={mailReady} onClose={() => setDialog(null)} />}
    </>
  )
}

function MailRequest({ row, ready, onClose }: { row: Row; ready: boolean; onClose: () => void }) {
  const [to, setTo] = useState(row.email ?? '')
  const [error, setError] = useState('')
  const send = api.practice.mailRequest.useMutation({ success: 'E-Mail verschickt.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title={row.sentAt ? 'Per E-Mail erinnern' : 'Per E-Mail anfordern'} hint="Der Text kommt aus der Vorlage, die Liste nennt nur, was noch fehlt." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="request-mail" look="primary" disabled={!ready} busy={send.isPending}>Senden</Button></>}>
      <Form id="request-mail" className="grid gap-3.5" onSubmit={() => send.mutate({ id: row.id, to })}>
        {!ready && <Callout tone="warn">Es ist noch kein Postausgang eingerichtet. Das geht in der Verwaltung unter E-Mail. Als Brief lässt sich die Liste jetzt schon verschicken.</Callout>}
        <Field label="An" error={error}><TextInput autoFocus type="email" value={to} onChange={(v) => (setTo(v), setError(''))} /></Field>
      </Form>
    </Dialog>
  )
}

export function RequestForm({ row, clientId = null, onClose }: { row?: Row; clientId?: number | null; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = useState({ clientId: row?.clientId ?? clientId, engagementId: row?.engagementId ?? null, title: row?.title ?? '', due: (row?.due ?? addDays(today(), 14)) as string | null, every: row?.every ?? 7, userId: row ? row.userId : me.id, items: row?.items.map((i) => i.title).join('\n') ?? '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveRequest.useMutation({ success: row ? 'Geändert.' : 'Angelegt. Jetzt per E-Mail oder Brief anfordern.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    if (!form.clientId) return setError({ field: 'clientId', message: 'Bitte einen Mandanten wählen.' })
    if (!form.due) return setError({ field: 'due', message: 'Bis wann sollen sie da sein?' })
    save.mutate({ ...form, id: row?.id, clientId: form.clientId, due: form.due, items: form.items.split('\n').map((l) => l.trim().replace(/^[-•]\s*/, '')).filter(Boolean) })
  }
  return (
    <Dialog open onClose={onClose} title={row ? 'Anforderung ändern' : 'Unterlagen anfordern'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="request" look="primary" busy={save.isPending}>{row ? 'Ändern' : 'Anlegen'}</Button></>}>
      <Form id="request" className="grid gap-3.5" onSubmit={submit}>
        {error && !['clientId', 'title', 'due', 'items'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Mandant" error={wrong('clientId')}><ClientInput disabled={Boolean(row)} value={form.clientId} onChange={(id) => set({ clientId: id, engagementId: null })} /></Field>
          <Field label="Auftrag"><EngagementSelect clientId={form.clientId} value={form.engagementId} onChange={(engagementId) => set({ engagementId })} /></Field>
        </Fields>
        <Field label="Wofür" error={wrong('title')}><TextInput value={form.title} onChange={(title) => set({ title })} placeholder="Jahresabschluss 2025" /></Field>
        <Field label="Was fehlt" error={wrong('items')} hint="Eine Unterlage je Zeile"><TextArea rows={6} value={form.items} onChange={(items) => set({ items })} placeholder={'Inventur zum 31.12.\nSaldenbestätigung der Bank\nDarlehensverträge'} /></Field>
        <Fields columns={3}>
          <Field label="Bis" error={wrong('due')}><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
          <Field label="Erinnern"><Select value={form.every} onChange={(v) => set({ every: v })} options={every.some((e) => e.value === form.every) ? every : [...every, { value: form.every, label: `Alle ${form.every} Tage` }]} /></Field>
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

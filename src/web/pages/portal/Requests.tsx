import { useState } from 'react'
import { Check, CircleHelp, FileText, Inbox, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Fields, Page, Segmented, Select, Spinner, TextArea, toast } from '../../kit/index.ts'
import { Attach, type Attached, Due, FileLink, when } from './parts.tsx'

type Request = Out<'portal', 'requests'>['rows'][number]

/** Questions and missing documents. The client answers here, the firm asks and ticks off. */
export default function Requests() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [asking, setAsking] = useState(false)
  const data = api.portal.requests.use({ clientId: client.id })
  if (!data.data) return <Spinner />
  const { rows, missing } = data.data
  const open = rows.filter((r) => r.status === 'open')
  const answered = rows.filter((r) => r.status === 'answered')
  const done = rows.filter((r) => r.status === 'done')
  const lists = Map.groupBy(missing, (m) => m.list)
  const nothing = open.length + answered.length + missing.length === 0
  return (
    <Page title={staff ? 'Fragen und Unterlagen' : 'Fragen'} narrow hint={staff ? 'Was wir vom Mandanten brauchen' : 'Was wir für Ihre Buchhaltung und Ihre Steuern noch brauchen'}
      actions={staff && <Button look="primary" icon={Plus} onClick={() => setAsking(true)}>Mandant fragen</Button>}>
      {nothing && <Card><Empty icon={CircleHelp} title="Nichts offen">{staff ? 'Stellen Sie Fragen oder fordern Sie Unterlagen an. Der Mandant antwortet im Portal und wird vor dem Termin erinnert.' : 'Wenn wir etwas brauchen, steht es hier.'}</Empty></Card>}
      {staff && answered.length > 0 && <h2 className="font-semibold mt-1">Beantwortet, bitte ansehen</h2>}
      {staff && answered.map((r) => <Row key={r.id} r={r} staff />)}
      {staff && answered.length > 0 && open.length > 0 && <h2 className="font-semibold mt-1">Wartet auf den Mandanten</h2>}
      {open.map((r) => <Row key={r.id} r={r} staff={staff} />)}
      {[...lists].map(([list, items]) => (
        <Card key={list} title={list} actions={<Due date={items[0]!.due} />}>
          <ul className="grid gap-1">
            {items.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 min-h-9">
                <span className={m.receivedAt ? 'text-muted' : ''}>{m.title}</span>
                {m.receivedAt ? <Badge tone="good">erhalten {when(m.receivedAt)}</Badge> : !staff && <Deliver id={m.id} />}
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {!staff && answered.length > 0 && <h2 className="font-semibold mt-1">Von Ihnen beantwortet</h2>}
      {!staff && answered.map((r) => <Row key={r.id} r={r} staff={false} />)}
      {done.length > 0 && <Card title="Erledigt"><ul className="grid gap-1.5">{done.slice(0, 50).map((r) => <li key={r.id} className="flex justify-between gap-4"><span className="truncate text-muted">{r.title}</span><span className="text-sm text-faint whitespace-nowrap">{when(r.answeredAt ?? r.createdAt)}</span></li>)}</ul></Card>}
      {asking && <Ask onClose={() => setAsking(false)} />}
    </Page>
  )
}

const places: Record<Request['files'][number]['status'], string> = { new: 'im Eingang', checked: 'im Eingang', approved: 'im Eingang', rejected: 'im Eingang', approval: 'in Freigabe', booked: 'gebucht', filed: 'abgelegt' }
const outcome = (f: { tied: number; filed: number; waiting: number }): string | undefined =>
  f.tied ? 'Erledigt. Der Beleg ist mit der Buchung verbunden.' : f.waiting ? 'Erledigt. Der Beleg wartet im Eingang auf die Buchung.' : f.filed ? 'Erledigt. Abgelegt unter „Dokumente“' : undefined

function Row({ r, staff }: { r: Request; staff: boolean }) {
  const set = api.portal.setRequest.useMutation({ onSuccess: (files) => {
    const text = files && outcome(files)
    if (text) toast(text)
  } })
  const [again, setAgain] = useState<string | null>(null)
  const [, go] = useLocation()
  const waiting = r.files.find((f) => places[f.status] === places.new)
  const ids = { clientId: r.clientId, id: r.id }
  return (
    <Card>
      <div className="flex items-start gap-3">
        {r.kind === 'question' ? <CircleHelp size={18} className="text-muted mt-0.5 shrink-0" /> : <FileText size={18} className="text-muted mt-0.5 shrink-0" />}
        <div className="min-w-0 flex-1 grid gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-medium">{r.title}</span>{r.status === 'open' && <Due date={r.due} />}</div>
          {r.text && <p className="text-muted whitespace-pre-wrap">{r.text}</p>}
          {r.status === 'answered' && (
            <div className="rounded-lg bg-sunken px-3.5 py-2.5 grid gap-2">
              <div className="text-xs text-faint">{r.answeredByName}, {when(r.answeredAt, true)}</div>
              {r.answer && <p className="whitespace-pre-wrap">{r.answer}</p>}
              {r.files.length > 0 && <div className="flex flex-wrap gap-2">{r.files.map((f) => <FileLink key={f.documentId} clientId={r.clientId} id={f.documentId} name={f.name} note={staff ? places[f.status] : undefined} />)}</div>}
            </div>
          )}
          {!staff && r.status === 'open' && <Answer r={r} />}
          {staff && again === null && (
            <div className="flex flex-wrap gap-2">
              {r.status === 'answered' && <Button size="sm" icon={Check} onClick={() => set.mutate({ ...ids, status: 'done' })}>Erledigt</Button>}
              {r.status === 'answered' && waiting && <Button size="sm" icon={Inbox} onClick={() => go(`/belege/${waiting.documentId}`)}>Im Eingang öffnen</Button>}
              {r.status === 'answered' && <Button size="sm" icon={RotateCcw} onClick={() => setAgain('')}>Nachfragen</Button>}
              {r.status === 'open' && <Button size="sm" look="quiet" icon={Trash2} onClick={() => set.mutate({ ...ids, status: 'withdrawn' })}>Zurücknehmen</Button>}
            </div>
          )}
          {again !== null && (
            <div className="grid gap-2">
              <TextArea autoFocus rows={2} placeholder="Was fehlt noch?" value={again} onChange={setAgain} />
              <div className="flex gap-2"><Button size="sm" look="primary" disabled={!again.trim()} onClick={() => (set.mutate({ ...ids, status: 'open', text: again }), setAgain(null))}>Noch einmal fragen</Button><Button size="sm" look="quiet" onClick={() => setAgain(null)}>Abbrechen</Button></div>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

function Answer({ r }: { r: Request }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attached[]>([])
  const answer = api.portal.answer.useMutation({ success: 'Danke, wir haben Ihre Antwort' })
  return (
    <div className="grid gap-2">
      <TextArea aria-label="Antwort" rows={2} placeholder={r.kind === 'question' ? 'Ihre Antwort' : 'Bemerkung (freiwillig)'} value={text} onChange={setText} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Attach clientId={r.clientId} files={files} onChange={setFiles} label={r.kind === 'document' ? 'Unterlage hochladen' : 'Datei anhängen'} />
        <Button busy={answer.isPending} disabled={!text.trim() && files.length === 0} onClick={() => answer.mutate({ clientId: r.clientId, id: r.id, answer: text || undefined, documentIds: files.map((f) => f.id) })}>Absenden</Button>
      </div>
    </div>
  )
}

function Deliver({ id }: { id: number }) {
  const client = useClient()
  const deliver = api.portal.deliverItem.useMutation({ success: 'Danke, die Unterlage ist angekommen' })
  return <Attach clientId={client.id} files={[]} label="Hochladen" onChange={(files) => files.length > 0 && deliver.mutate({ clientId: client.id, id, documentIds: files.map((f) => f.id) })} />
}

function Ask({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const areas = api.portal.areas.use({ clientId: client.id })
  const [kind, setKind] = useState<Request['kind']>('question')
  const [lines, setLines] = useState('')
  const [text, setText] = useState('')
  const [area, setArea] = useState<Request['area']>('belege')
  const [due, setDue] = useState<string | null>(null)
  const [error, setError] = useState<string>()
  const ask = api.portal.ask.useMutation({ success: (r) => (r.ids.length === 1 ? 'Der Mandant wurde benachrichtigt' : `${r.ids.length} Punkte an den Mandanten geschickt`), onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const titles = lines.split('\n').map((l) => l.trim()).filter(Boolean)
  return (
    <Dialog open title="Mandant fragen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={ask.isPending} disabled={titles.length === 0} onClick={() => (setError(undefined), ask.mutate({ clientId: client.id, kind, area, titles, text: text || undefined, due }))}>{titles.length > 1 ? `${titles.length} Punkte abschicken` : 'Abschicken'}</Button></>}>
      <div className="grid gap-3.5">
        <Segmented value={kind} onChange={setKind} items={[{ value: 'question', label: 'Frage' }, { value: 'document', label: 'Unterlage' }]} />
        <Field label={kind === 'question' ? 'Frage' : 'Welche Unterlage fehlt?'} hint="Mehrere auf einmal: jede in eine eigene Zeile." error={error}><TextArea autoFocus rows={4} value={lines} onChange={setLines} placeholder={kind === 'question' ? 'Wofür war die Zahlung von 480 € am 12.11.?' : 'Kontoauszug November\nRechnung Müller vom 12.11.'} /></Field>
        <Field label="Erklärung dazu (freiwillig)"><TextArea rows={2} value={text} onChange={setText} /></Field>
        <Fields>
          <Field label="Bereich"><Select value={area} onChange={setArea} options={areas.data ?? []} /></Field>
          <Field label="Bitte bis" hint="Drei Tage vorher erinnern wir."><DateInput value={due} onChange={setDue} /></Field>
        </Fields>
      </div>
    </Dialog>
  )
}

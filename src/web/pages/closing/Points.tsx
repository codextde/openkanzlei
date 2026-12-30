import { MessageCircleQuestion, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, cx, DateInput, Dialog, Empty, Field, Form, Segmented, Select, TextArea, TextInput } from '../../kit/index.ts'
import { SavedText, Tick, useYear } from './parts.tsx'

type Overview = Out<'closing', 'overview'>
type Point = Overview['points'][number]

/** Questions that keep the accounts from being finished; one click passes them on to the client. */
export function Points({ points, staff, position }: { points: Point[]; staff: Overview['staff']; position: string | null }) {
  const { key, mayWork } = useYear()
  const [title, setTitle] = useState('')
  const [asking, setAsking] = useState<Point | null>(null)
  const add = api.closing.savePoint.useMutation({ onSuccess: () => setTitle('') })
  const list = (
    <>
      {mayWork && (
        <Form onSubmit={() => title.trim() && add.mutate({ ...key, position, title, userId: null })} className="flex gap-2 p-3">
          <TextInput aria-label="Neuer Punkt" placeholder="Was ist noch zu klären?" value={title} onChange={setTitle} /><Button type="submit" icon={Plus} busy={add.isPending} disabled={!title.trim()}>Hinzufügen</Button>
        </Form>
      )}
      {points.length === 0 ? position === null && <Empty title="Kein offener Punkt">Notieren Sie hier, was vor dem Abschluss noch geklärt werden muss.</Empty>
        : <ul className={cx(mayWork && 'border-t border-line')}>{points.map((p) => <PointRow key={p.id} point={p} staff={staff} onAsk={() => setAsking(p)} />)}</ul>}
    </>
  )
  return <>{position === null ? <Card flush>{list}</Card> : <div className="border border-line rounded-lg">{list}</div>}{asking && <Ask point={asking} onClose={() => setAsking(null)} />}</>
}

function PointRow({ point: p, staff, onAsk }: { point: Point; staff: Overview['staff']; onAsk: () => void }) {
  const { key, mayWork } = useYear()
  const save = api.closing.savePoint.useMutation()
  const close = api.closing.closePoint.useMutation()
  const remove = api.closing.removePoint.useMutation()
  const done = p.status === 'done'
  return (
    <li className="px-4 py-2.5 border-b border-line last:border-0 grid gap-1.5">
      <div className="flex max-md:flex-wrap items-center gap-x-3 gap-y-1">
        <Tick state={done ? 'done' : 'open'} label={done ? 'Wieder öffnen' : 'Geklärt'} onClick={mayWork ? () => close.mutate({ ...key, id: p.id, answer: p.answer ?? p.reply, done: !done }) : undefined} />
        <span className={cx('min-w-0 flex-1 basis-48', done && 'text-muted')}>{p.title}</span>
        {p.request === 'open' && <Badge tone="accent">beim Mandanten</Badge>}{p.request === 'answered' && <Badge tone="good">beantwortet</Badge>}
        {mayWork && !done && <>
          <Select aria-label="Zuständig" className="w-40! h-7! max-md:hidden" value={p.userId ?? 0} onChange={(id) => save.mutate({ ...key, id: p.id, position: p.position, title: p.title, userId: id || null })} options={[{ value: 0, label: 'Zuständig' }, ...staff.map((s) => ({ value: s.id, label: s.name }))]} />
          <Button size="sm" look="quiet" icon={MessageCircleQuestion} onClick={onAsk}>Mandant fragen</Button>
        </>}
        {mayWork && done && <Button size="sm" look="quiet" onClick={async () => { if (await confirm({ title: 'Punkt löschen?', text: p.title, action: 'Löschen', danger: true })) remove.mutate({ ...key, id: p.id }) }}>Löschen</Button>}
      </div>
      {p.reply && <p className="pl-[30px]">Antwort des Mandanten: {p.reply}</p>}
      <div className="pl-[30px]">{mayWork && !done ? <SavedText aria-label="Ergebnis" placeholder="Ergebnis" className="h-7!" value={p.answer ?? ''} onSave={(answer) => close.mutate({ ...key, id: p.id, answer, done: false })} /> : p.answer && <p className="text-muted">{p.answer}</p>}</div>
    </li>
  )
}

function Ask({ point, onClose }: { point: Point; onClose: () => void }) {
  const { key } = useYear()
  const [form, setForm] = useState<{ kind: 'question' | 'document'; text: string; due: string | null }>({ kind: 'question', text: '', due: addDays(today(), 14) })
  const ask = api.closing.askPoint.useMutation({ success: 'Die Frage steht jetzt beim Mandanten.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Mandant fragen" hint={point.title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="ask" busy={ask.isPending}>Senden</Button></>}>
      <Form id="ask" onSubmit={() => ask.mutate({ ...key, id: point.id, ...form })} className="grid gap-3">
        <div><Segmented label="Art" value={form.kind} onChange={(kind) => setForm({ ...form, kind })} items={[{ value: 'question', label: 'Frage' }, { value: 'document', label: 'Unterlage anfordern' }]} /></div>
        <Field label="Text" hint="Der Mandant sieht den Punkt und diesen Text im Portal."><TextArea rows={4} value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
        <Field label="Antwort bis" className="max-w-44"><DateInput value={form.due} onChange={(due) => setForm({ ...form, due })} /></Field>
      </Form>
    </Dialog>
  )
}

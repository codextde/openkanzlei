import { useState } from 'react'
import { BookOpenCheck, FileText, Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Fields, Form, Sheet, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Actions, Heading, useParam } from './parts.tsx'

type Data = Out<'practice', 'manual'>
type Chapter = Data['chapters'][number]
type Version = NonNullable<Chapter['current']>
const parts = { office: 'Kanzlei', audit: 'Abschlussprüfung' } as const

/** The rules of the firm in chapters; the procedures below them say how step by step. */
export function Manual({ onProcedure }: { onProcedure: (key: string) => void }) {
  const me = useMe()
  const { data } = api.practice.manual.use()
  const [open, setOpen] = useParam('kapitel')
  const [dialog, setDialog] = useState<'start' | 'new' | null>(null)
  const approve = api.practice.approveChapters.useMutation({ success: 'Freigegeben. Alle bekommen eine Mitteilung zum Lesen.' })
  if (!data) return <Spinner />
  const chapters = data.chapters.filter((c) => !c.retired)
  const ready = chapters.filter((c) => c.draft && c.draft.blanks.length === 0)
  const mine = chapters.filter((c) => c.mine)
  const current = chapters.find((c) => c.key === open)
  if (chapters.length === 0) return (
    <Card title="Handbuch">
      <Empty icon={BookOpenCheck} title="Noch kein Handbuch" action={me.chief && <Button look="primary" onClick={() => setDialog('start')}>Handbuch beginnen</Button>}>{me.chief ? 'Sie beginnen mit dreizehn Kapiteln als Entwurf, passen sie an Ihre Kanzlei an und geben sie frei. Danach bestätigen alle, dass sie sie gelesen haben.' : 'Die Leitung der Kanzlei hat noch kein Kapitel freigegeben.'}</Empty>
      {dialog === 'start' && <StartDialog audit={false} onClose={() => setDialog(null)} />}
    </Card>
  )
  return (
    <>
      {mine.length > 0 && <Callout title={mine.length === 1 ? 'Ein Kapitel ist neu für Sie' : `${mine.length} Kapitel sind neu für Sie`} actions={<Button size="sm" onClick={() => setOpen(mine[0]!.key)}>Lesen</Button>}>{mine.slice(0, 4).map((c) => c.current!.title).join(', ')}{mine.length > 4 && ' und weitere'}</Callout>}
      <Card flush title="Handbuch" actions={<>
        {chapters.some((c) => c.current) && <Button size="sm" icon={FileText} href={fileUrl('/practice/manual')}>PDF</Button>}
        {me.chief && !data.settings.audit && <Button size="sm" look="quiet" className="max-md:hidden" onClick={() => setDialog('start')}>Teil Abschlussprüfung</Button>}
        {me.chief && ready.length > 1 && <Button size="sm" className="max-md:hidden" busy={approve.isPending} onClick={async () => (await confirm({ title: `${ready.length} Kapitel freigeben?`, text: 'Sie gelten ab sofort. Alle in der Kanzlei werden gebeten, sie zu lesen.', action: 'Freigeben' })) && approve.mutate({ ids: ready.map((c) => c.draft!.id) })}>Alle freigeben</Button>}
        {me.chief && <Button size="sm" icon={Plus} onClick={() => setDialog('new')}>Kapitel</Button>}
      </>}>
        <Table rows={chapters} rowKey={(c) => c.key} onRow={(c) => setOpen(c.key)} columns={[
          { key: 'title', label: 'Kapitel', sortable: false, render: (c) => <span className="block truncate max-w-[min(56ch,50vw)]">{(c.current ?? c.draft)!.title}</span> },
          ...(data.settings.audit ? [{ key: 'part', label: 'Teil', wide: true, width: 160, className: 'text-muted', value: (c: Chapter) => parts[c.part] }] : []),
          { key: 'version', label: 'Fassung', wide: true, width: 190, sortable: false, className: 'text-muted', render: (c) => c.current && `${c.current.version} vom ${formatDate(c.current.approvedAt?.slice(0, 10))}` },
          { key: 'read', label: 'Gelesen', wide: true, width: 110, value: (c) => (c.current ? data.people - c.unread.length : -1), render: (c) => c.current && <span title={c.unread.length ? `Fehlt: ${c.unread.join(', ')}` : undefined} className={c.unread.length ? 'text-warn' : 'text-muted'}>{data.people - c.unread.length} von {data.people}</span> },
          { key: 'state', label: 'Stand', width: 140, sortable: false, render: (c) => (c.draft ? <Badge tone={c.draft.blanks.length ? 'warn' : 'accent'}>{c.draft.blanks.length ? 'Auszufüllen' : c.current ? 'Neuer Entwurf' : 'Entwurf'}</Badge> : c.mine ? <Badge tone="warn">Bitte lesen</Badge> : <Badge tone="good">Gilt</Badge>) },
        ]} />
      </Card>
      {current && <ChapterSheet key={current.key} chapter={current} procedures={data.procedures} next={mine.find((c) => c.key !== current.key)?.key ?? null} onNext={setOpen} onProcedure={onProcedure} />}
      {dialog === 'start' && <StartDialog audit onClose={() => setDialog(null)} />}
      {dialog === 'new' && <Editor procedures={data.procedures} onClose={() => setDialog(null)} />}
    </>
  )
}

function StartDialog({ audit, onClose }: { audit: boolean; onClose: () => void }) {
  const [on, setOn] = useState(audit)
  const start = api.practice.startManual.useMutation({ success: (o) => `${o.added} Kapitel als Entwurf angelegt.`, onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={audit ? 'Teil Abschlussprüfung' : 'Handbuch beginnen'} hint="Eigene Texte dieser Software als Anfang. Sie ersetzen keine Prüfung, ob sie zu Ihrer Kanzlei passen." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={start.isPending} disabled={audit && !on} onClick={() => start.mutate({ audit: on })}>Entwürfe anlegen</Button></>}>
      <Checkbox checked={on} onChange={setOn} label="Wir führen gesetzliche Abschlussprüfungen durch" />
      <p className="text-muted text-sm mt-2">Dann kommen acht Kapitel dazu: Führung, Risiken, Unabhängigkeit, Annahme, Durchführung, Personal und Technik, Meldungen und Überwachung (§ 55b Abs. 2 WPO). Auch die Nachschau prüft diese Themen mit.</p>
    </Dialog>
  )
}

const Text = ({ of: v, onProcedure }: { of: Pick<Version, 'text' | 'law' | 'procedures'>; onProcedure: (key: string) => void }) => (
  <>
    <div className="grid gap-3">{v.text.split(/\n{2,}/).map((p, n) => <p key={n} className="whitespace-pre-wrap">{p}</p>)}</div>
    {v.procedures.length > 0 && <><Heading>So geht es im Einzelnen</Heading><div className="flex flex-wrap gap-1.5">{v.procedures.map((p) => <Button key={p.key} size="sm" onClick={() => onProcedure(p.key)}>{p.name}</Button>)}</div></>}
    {v.law && <p className="text-sm text-muted mt-4">Grundlage: {v.law}</p>}
  </>
)

function ChapterSheet({ chapter: c, procedures, next, onNext, onProcedure }: { chapter: Chapter; procedures: Data['procedures']; next: string | null; onNext: (key: string | null) => void; onProcedure: (key: string) => void }) {
  const me = useMe()
  const [editing, setEditing] = useState(false)
  const [old, setOld] = useState<Chapter['older'][number] | null>(null)
  const read = api.practice.confirmChapter.useMutation({ success: next ? undefined : 'Alles gelesen.', onSuccess: () => onNext(next) })
  const approve = api.practice.approveChapters.useMutation({ success: 'Freigegeben. Alle bekommen eine Mitteilung.' })
  const remove = api.practice.removeChapter.useMutation({ success: c.draft ? 'Entwurf gelöscht.' : 'Kapitel gilt nicht mehr.', onSuccess: () => (c.draft && c.current ? undefined : onNext(null)) })
  const shown = c.draft ?? c.current!
  return (
    <>
      <Sheet open size="lg" onClose={() => onNext(null)} title={shown.title} hint={c.draft ? `Fassung ${c.draft.version}, Entwurf` : `Fassung ${c.current!.version}, freigegeben am ${formatDate(c.current!.approvedAt?.slice(0, 10))}${c.current!.by ? ` von ${c.current!.by}` : ''}`} footer={<Actions>
        {me.chief && <Button look="quiet" icon={Trash2} aria-label={c.draft ? 'Entwurf löschen' : 'Kapitel stilllegen'} onClick={async () => (await confirm(c.draft ? { title: 'Entwurf löschen?', action: 'Löschen', danger: true } : { title: 'Kapitel stilllegen?', text: 'Es gilt dann nicht mehr, frühere Fassungen bleiben erhalten.', action: 'Stilllegen', danger: true })) && remove.mutate({ id: shown.id })} />}
        {me.chief && <Button onClick={() => setEditing(true)}>{c.draft ? 'Bearbeiten' : 'Neue Fassung'}</Button>}
        {c.draft && <Button look="primary" busy={approve.isPending} disabled={c.draft.blanks.length > 0} onClick={() => approve.mutate({ ids: [c.draft!.id] })}>Freigeben</Button>}
        {!c.draft && c.mine && <Button look="primary" busy={read.isPending} onClick={() => read.mutate({ ids: [c.current!.id] })}>{next ? 'Gelesen, weiter' : 'Gelesen'}</Button>}
      </Actions>}>
        {c.draft && c.draft.blanks.length > 0 && <div className="mb-4"><Callout tone="warn">Noch auszufüllen: {c.draft.blanks.join(', ')}</Callout></div>}
        <Text of={shown} onProcedure={onProcedure} />
        {c.current && c.unread.length > 0 && <p className="text-sm text-muted mt-4">Noch nicht gelesen: {c.unread.join(', ')}</p>}
        {c.older.length > 0 && <><Heading>Frühere Fassungen</Heading><ul>{c.older.map((o) => <li key={o.id}><button type="button" className="text-accent py-1" onClick={() => setOld(o)}>{o.version} vom {formatDate(o.approvedAt?.slice(0, 10))}</button>{o.reason && <span className="text-muted">, {o.reason}</span>}</li>)}</ul></>}
      </Sheet>
      {editing && <Editor chapter={shown} procedures={procedures} onClose={() => setEditing(false)} />}
      {old && <Dialog open size="lg" onClose={() => setOld(null)} title={old.title} hint={`Fassung ${old.version}, freigegeben am ${formatDate(old.approvedAt?.slice(0, 10))}${old.by ? ` von ${old.by}` : ''}. Gilt nicht mehr.`} footer={<Button onClick={() => setOld(null)}>Schließen</Button>}><Text of={{ text: old.text, law: '', procedures: [] }} onProcedure={onProcedure} /></Dialog>}
    </>
  )
}

function Editor({ chapter: c, procedures, onClose }: { chapter?: Version; procedures: Data['procedures']; onClose: () => void }) {
  const [form, setForm] = useState({ title: c?.title ?? '', law: c?.law ?? '', text: c?.text ?? '', procedures: c?.procedures.map((p) => p.key) ?? [], reason: '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveChapter.useMutation({ success: 'Entwurf gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title={!c ? 'Neues Kapitel' : c.status === 'draft' ? 'Entwurf bearbeiten' : 'Neue Fassung'} hint={c && c.status !== 'draft' ? 'Die geltende Fassung bleibt gültig, bis die neue freigegeben ist.' : undefined} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="chapter" look="primary" busy={save.isPending}>Entwurf speichern</Button></>}>
      <Form id="chapter" className="grid gap-3.5" onSubmit={() => save.mutate({ id: c?.id, part: c?.part ?? 'office', ...form, reason: form.reason || null })}>
        {error && !['title', 'text'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields><Field label="Titel" error={wrong('title')}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} /></Field><Field label="Grundlage"><TextInput value={form.law} onChange={(law) => set({ law })} placeholder="§ 57 StBerG" /></Field></Fields>
        <Field label="Regeln" error={wrong('text')} hint="Eine Leerzeile trennt Absätze."><TextArea rows={12} value={form.text} onChange={(text) => set({ text })} /></Field>
        <Field label="Dazugehörige Abläufe"><div className="grid sm:grid-cols-2 gap-x-6">{procedures.map((p) => <Checkbox key={p.key} label={p.name} checked={form.procedures.includes(p.key)} onChange={(on) => set({ procedures: on ? [...form.procedures, p.key] : form.procedures.filter((k) => k !== p.key) })} />)}</div></Field>
        {c && c.status !== 'draft' && <Field label="Anlass der Änderung"><TextInput value={form.reason} onChange={(reason) => set({ reason })} placeholder="Feststellung aus der Nachschau" /></Field>}
      </Form>
    </Dialog>
  )
}

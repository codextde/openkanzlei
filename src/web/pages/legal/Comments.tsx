import { useState } from 'react'
import { FileUp, History, MessageSquarePlus, PenLine, Plus, Trash2 } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type ApiError, type Out, upload } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, DropZone, Empty, Field, Form, SearchInput, Select, Spinner, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { LawText } from './LawText.tsx'
import { commentHref, lawHref } from './lawPlace.ts'

type Comment = Out<'legal', 'comment'>
type Remark = Omit<Comment, 'history'>
type Row = Out<'legal', 'comments'>[number]
const day = (at: string) => formatDate(at.slice(0, 10))
const signed = (n: Pick<Remark, 'author' | 'at'>) => `${n.author ?? 'aus der Kanzlei'}, ${day(n.at)}`
/** Where the place is written, when the firm has it. */
const placeHref = (n: Pick<Remark, 'slug' | 'path' | 'rulingId'>) => (n.rulingId ? `/urteile/${n.rulingId}` : n.slug ? lawHref(n.slug, n.path || null) : null)

/** Which people read something of the library. Nothing to choose for a firm in one place, or for somebody of a single site. */
export function SiteField({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const me = useMe()
  const { data: sites } = api.system.sites.use()
  if (me.siteId || !sites?.length) return null
  return <Field label="Zu sehen für"><Select value={value ?? 0} onChange={(id) => onChange(id || null)} options={[{ value: 0, label: 'Ganze Kanzlei' }, ...sites.map((s) => ({ value: s.id, label: `Standort ${s.name}` }))]} /></Field>
}

/** The firm's own notes on the place that is open. */
export function PlaceComments({ place, comments }: { place: string; comments: Remark[] }) {
  const mayWrite = useCan('kanzlei:write')
  const [editing, setEditing] = useState<Remark | 'new' | null>(null)
  if (!comments.length && !mayWrite) return null
  return (
    <Card title="Kanzleikommentar" actions={mayWrite && <Button size="sm" icon={MessageSquarePlus} onClick={() => setEditing('new')}>Anmerkung schreiben</Button>}>
      {comments.length === 0 ? <p className="text-muted">Noch keine Anmerkung zu {place}. Was Ihre Kanzlei hier schreibt, findet auch die Suche.</p> : <ul className="grid gap-5">{comments.map((n) => <li key={n.id} className="border-t border-line pt-4 first:border-0 first:pt-0"><Body comment={n} place={n.place === place ? undefined : n.place} onEdit={() => setEditing(n)} /></li>)}</ul>}
      {editing && <CommentDialog comment={editing === 'new' ? null : editing} place={place} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function Body({ comment: n, place, onEdit }: { comment: Remark; place?: string; onEdit: () => void }) {
  const [history, setHistory] = useState(false)
  const remove = api.legal.removeComment.useMutation({ success: 'Anmerkung gelöscht' })
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 mb-2">
        <p className="min-w-0">{(n.title || place) && <span className="font-semibold block">{[place, n.title].filter(Boolean).join(': ')}</span>}<span className="text-sm text-muted">{signed(n)}{n.site && `, nur Standort ${n.site}`}</span></p>
        <span className="flex gap-1">
          {n.versions > 1 && <Button size="sm" look="quiet" icon={History} onClick={() => setHistory(true)}>{n.versions} Fassungen</Button>}
          {n.mayChange && <><Button size="sm" look="quiet" icon={PenLine} aria-label="Anmerkung ändern" onClick={onEdit} /><Button size="sm" look="quiet" icon={Trash2} aria-label="Anmerkung löschen" onClick={async () => (await confirm({ title: 'Anmerkung löschen?', text: 'Sie verschwindet mit allen Fassungen.', action: 'Löschen', danger: true })) && remove.mutate({ id: n.id })} /></>}
        </span>
      </div>
      <LawText text={n.text} />
      {history && <HistoryDialog id={n.id} onClose={() => setHistory(false)} />}
    </>
  )
}
function HistoryDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = api.legal.comment.use({ id })
  return (
    <Dialog open size="lg" onClose={onClose} title="Fassungen" hint={data?.place}>
      {!data ? <Spinner /> : <ul className="grid gap-5">{data.history.map((v, n) => <li key={v.id} className="border-t border-line pt-4 first:border-0 first:pt-0"><p className="mb-2 flex flex-wrap items-center gap-2"><span className="font-medium">{v.title || data.place}</span><span className="text-sm text-muted">{signed(v)}</span>{n === 0 && <Badge tone="good">gilt</Badge>}</p><LawText text={v.text} /></li>)}</ul>}
    </Dialog>
  )
}

function CommentDialog({ comment, place, onClose }: { comment: Remark | null; place: string; onClose: () => void }) {
  const [form, setForm] = useState({ place: comment?.place ?? place, title: comment?.title ?? '', text: comment?.text ?? '', siteId: comment?.siteId ?? null })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveComment.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  return (
    <Dialog open size="lg" onClose={onClose} title={comment ? 'Anmerkung ändern' : 'Anmerkung schreiben'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="comment" busy={save.isPending} disabled={form.place.trim().length < 2 || form.text.trim().length < 3}>Speichern</Button></>}>
      <Form id="comment" onSubmit={() => save.mutate({ ...form, ...(comment && { id: comment.id, version: comment.version }) })} className="grid gap-4">
        <Field label="Stelle" error={error?.field === 'place' ? error.message : undefined} hint="Paragraf, Abschnitt, Randziffer oder Aktenzeichen, z. B. § 15 Abs. 1 UStG oder V R 7/24"><TextInput value={form.place} onChange={(v) => set({ place: v })} /></Field>
        <Field label="Worum geht es?"><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
        <Field label="Anmerkung" error={error?.field === 'text' ? error.message : undefined}><TextArea rows={12} value={form.text} onChange={(text) => set({ text })} /></Field>
        <SiteField value={form.siteId} onChange={(siteId) => set({ siteId })} />
        <p className="text-sm text-muted">Ihr Name und das Datum stehen dabei, frühere Fassungen bleiben erhalten. Der Assistent zitiert Anmerkungen als Meinung Ihrer Kanzlei. Namen von Mandanten gehören nicht hinein.</p>
      </Form>
    </Dialog>
  )
}

/** All notes of the firm, or one of them. */
export function Comments({ chosen }: { chosen: number | null }) {
  const [, navigate] = useLocation()
  const mayWrite = useCan('kanzlei:write')
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<'new' | 'import' | null>(null)
  const { data } = api.legal.comments.use()
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((n) => words.every((w) => `${n.place} ${n.title} ${n.text} ${n.author ?? ''}`.toLowerCase().includes(w)))
  return (
    <>
      {chosen && <One key={chosen} id={chosen} />}
      <Card flush title="Anmerkungen" actions={<>{(data?.length ?? 0) > 8 && <SearchInput value={filter} onChange={setFilter} placeholder="Stelle, Thema, Name" />}{mayWrite && <><Button size="sm" icon={FileUp} onClick={() => setOpen('import')}>Aus Datei</Button><Button size="sm" look="primary" icon={Plus} onClick={() => setOpen('new')}>Anmerkung</Button></>}</>}>
        <Table<Row>
          rows={rows} rowKey={(n) => n.id} onRow={(n) => navigate(placeHref(n) ?? commentHref(n.id))}
          empty={<Empty title={data?.length ? 'Nichts mit diesen Wörtern' : 'Noch keine Anmerkungen'}>{!data?.length && 'Halten Sie fest, wie Ihre Kanzlei eine Vorschrift versteht: zu einem Paragrafen, einer Randziffer oder einem Urteil. Die Anmerkung steht dann neben dem Text und in der Suche.'}</Empty>}
          columns={[
            { key: 'place', label: 'Stelle', render: (n) => <span className="block min-w-0 py-1"><span className="font-medium">{n.place}</span>{n.title && ` ${n.title}`}{!placeHref(n) && <> <Badge>Text nicht geladen</Badge></>}<span className="block text-sm text-muted line-clamp-2">{n.text}</span></span> },
            { key: 'author', label: 'Von', wide: true, width: 170, value: (n) => n.author, render: (n) => <span className="block py-1 text-sm">{n.author}<span className="block text-muted">{day(n.at)}{n.site && `, ${n.site}`}</span></span> },
          ]}
        />
      </Card>
      {open === 'new' && <CommentDialog comment={null} place="" onClose={() => setOpen(null)} />}
      {open === 'import' && <ImportComments onClose={() => setOpen(null)} />}
    </>
  )
}
function One({ id }: { id: number }) {
  const { data, error } = api.legal.comment.use({ id }, { keepPrevious: false })
  const [editing, setEditing] = useState(false)
  if (error) return <Callout tone="warn" title={error.message} />
  if (!data) return <Spinner />
  const href = placeHref(data)
  return (
    <Card title={href ? <Link href={href} className="text-accent hover:underline">{data.place}</Link> : data.place}>
      <Body comment={data} onEdit={() => setEditing(true)} />
      {editing && <CommentDialog comment={data} place={data.place} onClose={() => setEditing(false)} />}
    </Card>
  )
}

interface Entry {
  place: string
  title: string
  text: string
  /** The firm has the text of this place. */
  known: boolean
}
function ImportComments({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<{ entries: Entry[]; before: number } | null>(null)
  const [left, setLeft] = useState<number[]>([])
  const [siteId, setSiteId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const save = api.legal.addComments.useMutation({ success: (r) => (r.ids.length === 1 ? 'Eine Anmerkung übernommen' : `${r.ids.length} Anmerkungen übernommen`), onSuccess: onClose })
  const read = async (files: File[]) => {
    setBusy(true)
    await upload<{ entries: Entry[]; before: number }>('/legal/comments/read', files.slice(0, 1)).then(setFound, (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  const chosen = found?.entries.filter((_, n) => !left.includes(n)) ?? []
  return (
    <Dialog open size="lg" onClose={onClose} title="Anmerkungen aus einer Datei" footer={<><Button onClick={onClose}>Abbrechen</Button>{found && <Button look="primary" busy={save.isPending} disabled={!chosen.length} onClick={() => save.mutate({ entries: chosen.map(({ known: _, ...e }) => e), siteId })}>{chosen.length} übernehmen</Button>}</>}>
      {!found ? (
        <>
          <p className="text-muted mb-4">Word, PDF, HTML oder Text. Über jeder Anmerkung steht ihre Stelle in einer eigenen Zeile, dahinter nach einem Doppelpunkt das Thema: „§ 15 Abs. 1 UStG: Vorsteuer aus Gemeinschaftspraxen“. Auch eine Tabelle geht, mit der Stelle in der ersten Spalte.</p>
          <DropZone accept=".docx,.pdf,.html,.htm,.txt,.md" multiple={false} busy={busy} onFiles={(f) => void read(f)}>Datei hierher ziehen oder auswählen</DropZone>
        </>
      ) : (
        <div className="grid gap-4">
          {found.before > 0 && <Callout tone="warn">{found.before === 1 ? 'Eine Zeile' : `${found.before} Zeilen`} vor der ersten Stelle {found.before === 1 ? 'bleibt' : 'bleiben'} weg.</Callout>}
          <SiteField value={siteId} onChange={setSiteId} />
          <ul>{found.entries.map((e, n) => <li key={n} className="border-t border-line py-2 first:border-0"><Checkbox checked={!left.includes(n)} onChange={(on) => setLeft(on ? left.filter((x) => x !== n) : [...left, n])} label={[e.place, e.title].filter(Boolean).join(': ')} /><p className="ml-7 text-sm text-muted line-clamp-2">{!e.known && <span className="text-warn">Text nicht geladen. </span>}{e.text}</p></li>)}</ul>
        </div>
      )}
    </Dialog>
  )
}

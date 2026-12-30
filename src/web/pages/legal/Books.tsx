import { Fragment, useState } from 'react'
import { ArrowLeft, ArrowRight, BookMarked, PenLine, Trash2, Upload } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type ApiError, type Out, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, cx, Dialog, DropZone, Empty, Field, Fields, Form, SearchInput, Select, Spinner, Switch, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { SiteField } from './Comments.tsx'
import { LawText } from './LawText.tsx'
import { bookHref } from './lawPlace.ts'

type Book = Out<'legal', 'books'>[number]
const units = { page: 'Seiten', margin: 'Randnummern', section: 'Überschriften' }
const count = (n: number) => n.toLocaleString('de-DE')

/** Works the firm holds a licence for. They stay on its server. */
export function Books({ chosen, part }: { chosen: number | null; part: number | null }) {
  const [, navigate] = useLocation()
  const mayWrite = useCan('kanzlei:write')
  const [open, setOpen] = useState<Book | 'new' | null>(null)
  const { data } = api.legal.books.use()
  const remove = api.legal.removeBook.useMutation({ success: 'Werk entfernt' })
  if (chosen || part) return <Reader key={`${chosen}/${part}`} id={chosen} part={part} />
  return (
    <>
      <Card flush title="Werke mit Lizenz" actions={mayWrite && <Button size="sm" look="primary" icon={Upload} onClick={() => setOpen('new')}>Werk hochladen</Button>}>
        <Table<Book>
          rows={data} rowKey={(b) => b.id} onRow={(b) => navigate(`/gesetze?ansicht=werke&werk=${b.id}`)}
          empty={<Empty icon={BookMarked} title="Noch keine Werke">Kommentare, Handbücher und Zeitschriften, die Ihre Kanzlei als Datei gekauft hat, stehen hier mit Seite oder Randnummer in der Suche. Sie bleiben auf dem Server Ihrer Kanzlei.</Empty>}
          columns={[
            { key: 'short', label: 'Werk', render: (b) => <span className="block min-w-0 py-1"><span className="font-medium">{b.title}</span><span className="block text-sm text-muted">{[b.authors, b.publisher, b.edition].filter(Boolean).join(', ')}</span></span> },
            { key: 'parts', label: 'Stellen', wide: true, width: 170, render: (b) => <span className="text-sm">{count(b.parts)} nach {units[b.unit]}</span> },
            { key: 'mayAsk', label: 'Assistent', wide: true, width: 130, value: (b) => (b.mayAsk ? 1 : 0), render: (b) => (b.mayAsk ? <Badge tone="accent">darf lesen</Badge> : <span className="text-sm text-muted">gesperrt</span>) },
            { key: 'actions', label: '', sortable: false, width: 90, render: (b) => b.mayChange && (
              <span className="flex justify-end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <Button size="sm" look="quiet" icon={PenLine} aria-label={`${b.short} ändern`} onClick={() => setOpen(b)} />
                <Button size="sm" look="quiet" icon={Trash2} aria-label={`${b.short} entfernen`} busy={remove.isPending} onClick={async () => (await confirm({ title: `${b.short} entfernen?`, text: 'Der Text wird vom Server gelöscht. Endet die Lizenz, verlangen viele Verlage genau das.', action: 'Entfernen', danger: true })) && remove.mutate({ id: b.id })} />
              </span>
            ) },
          ]}
        />
      </Card>
      {open && <BookForm book={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function BookForm({ book, onClose }: { book: Book | null; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState({ title: book?.title ?? '', short: book?.short ?? '', authors: book?.authors ?? '', publisher: book?.publisher ?? '', edition: book?.edition ?? '', note: book?.note ?? '', siteId: book?.siteId ?? null, mayAsk: book?.mayAsk ?? false, unit: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  const send = async () => {
    setBusy(true)
    setError(null)
    const { unit, mayAsk, siteId, ...facts } = form
    try {
      if (book) {
        await api.legal.saveBook.call({ id: book.id, ...facts, siteId, mayAsk })
        toast('Gespeichert')
      } else {
        const r = await upload<{ parts: number; unit: keyof typeof units }>('/legal/books', [file!], { ...facts, unit, siteId: String(siteId ?? '') })
        toast(`${count(r.parts)} Stellen nach ${units[r.unit]}`)
      }
      onClose()
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open size="lg" onClose={onClose} title={book ? `Angaben: ${book.short}` : 'Werk hochladen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="book" busy={busy} disabled={!book && !file}>{book ? 'Speichern' : 'Hochladen'}</Button></>}>
      <Form id="book" onSubmit={() => void send()} className="grid gap-4">
        {error && !['title', 'short', 'publisher', 'edition'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        {!book && (
          <>
            <Callout tone="warn" title="Nur mit Lizenz">Laden Sie nur hoch, was Ihre Kanzlei als Datei erworben hat und auf dem eigenen Server speichern darf. Das Werk bleibt in der Kanzlei. Mandanten sehen es nicht. In der Datensicherung Ihres Servers ist es enthalten.</Callout>
            <DropZone accept=".pdf,.epub,.docx,.html,.htm,.txt" multiple={false} busy={busy} compact={Boolean(file)} onFiles={([f]) => setFile(f ?? null)}>{file?.name ?? 'PDF, EPUB, Word, HTML oder Textdatei hierher ziehen oder auswählen'}</DropZone>
          </>
        )}
        <Fields>
          <div className="sm:col-span-2"><Field label="Titel" error={wrong('title')} hint={book ? undefined : 'Leer: wie im Buch angegeben'}><TextInput value={form.title} onChange={(title) => set({ title })} /></Field></div>
          <Field label="Zitiert als" error={wrong('short')}><TextInput value={form.short} onChange={(short) => set({ short })} placeholder="Muster, UStG" /></Field>
          <Field label="Auflage oder Stand" error={wrong('edition')}><TextInput value={form.edition} onChange={(edition) => set({ edition })} placeholder="3. Aufl. 2026" /></Field>
          <Field label="Verlag" error={wrong('publisher')}><TextInput value={form.publisher} onChange={(publisher) => set({ publisher })} /></Field>
          <Field label="Verfasser"><TextInput value={form.authors} onChange={(authors) => set({ authors })} /></Field>
          {!book && <Field label="Zitiert nach"><Select value={form.unit} onChange={(unit) => set({ unit })} options={{ '': 'Automatisch erkennen', margin: 'Randnummern', page: 'Seiten', section: 'Überschriften' }} /></Field>}
          <SiteField value={form.siteId} onChange={(siteId) => set({ siteId })} />
          <div className="sm:col-span-2"><Field label="Lizenz" hint="Was der Verlag erlaubt, Zahl der Arbeitsplätze, Ende der Laufzeit"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field></div>
        </Fields>
        {book && <Switch checked={form.mayAsk} onChange={(mayAsk) => set({ mayAsk })} label="Der Assistent darf passende Stellen lesen" hint="An das eingestellte Sprachmodell gehen nur kurze Suchtreffer und höchstens acht einzelne Stellen je Frage, nie das ganze Werk. Prüfen Sie vorher, ob Ihre Lizenz das erlaubt." />}
      </Form>
    </Dialog>
  )
}

/** Reads on from one place; the place itself is marked. */
function Reader({ id, part }: { id: number | null; part: number | null }) {
  const [, navigate] = useLocation()
  const [from, setFrom] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const { data, error } = api.legal.book.use({ ...(part ? { part } : id ? { id } : {}), ...(from !== null && { from }), search })
  if (error) return <Card><Empty title={error.message} action={<Button href="/gesetze?ansicht=werke">Zu den Werken</Button>} /></Card>
  if (!data) return <Spinner />
  const turn = (step: number) => (setFrom(Math.max(0, data.from + step)), scrollTo({ top: 0 }))
  const ways = (
    <div className="flex justify-between gap-3">
      <Button icon={ArrowLeft} disabled={data.from === 0} onClick={() => turn(-data.shown)}>Zurück</Button>
      <Button icon={ArrowRight} disabled={data.from + data.shown >= data.total} onClick={() => turn(data.shown)}>Weiter</Button>
    </div>
  )
  return (
    <>
      <Card title={data.title} actions={<Button size="sm" href="/gesetze?ansicht=werke">Alle Werke</Button>}>
        <p className="text-muted">{[data.authors, data.publisher, data.edition].filter(Boolean).join(', ')}. Hochgeladen am {formatDate(data.loadedAt.slice(0, 10))}. Nur für die Kanzlei.</p>
        {data.note && <p className="text-sm text-muted mt-1">{data.note}</p>}
        <div className="grid gap-3 sm:grid-cols-2 mt-4 no-print">
          <SearchInput value={search} onChange={setSearch} placeholder="In diesem Werk suchen" />
          {data.headings.length > 1 && <Combobox aria-label="Zur Überschrift" value="" placeholder="Zur Überschrift" onChange={(v) => v && navigate(bookHref(v))} options={data.headings.map((h) => ({ value: String(h.id), label: h.heading }))} />}
        </div>
      </Card>
      {search.trim().length > 2 && <Card flush title="Fundstellen">{data.hits.length === 0 ? <Empty title="Nichts gefunden" /> : <ul>{data.hits.map((h) => <li key={h.id} className="border-b border-line last:border-0"><Link href={bookHref(h.id)} className="block px-4 py-3 hover:bg-hover"><span className="font-medium">{h.label}</span><span className="block text-sm text-muted">{h.snippet}</span></Link></li>)}</ul>}</Card>}
      {ways}
      <Card>
        <div className="grid gap-4">
          {data.parts.map((p, n) => (
            <Fragment key={p.id}>
              {p.heading && p.heading !== data.parts[n - 1]?.heading && <h3 className="font-semibold mt-2 first:mt-0">{p.heading}</h3>}
              <div className={cx('grid gap-x-4 sm:grid-cols-[7rem_minmax(0,1fr)]', p.id === part && 'bg-accent-soft rounded -mx-2 px-2 py-1')}>
                <Link href={bookHref(p.id)} className="text-sm text-faint tabular-nums hover:text-accent" aria-label={`Link zu ${p.place}`}>{p.place !== data.parts[n - 1]?.place && p.place}</Link>
                <LawText text={p.text} />
              </div>
            </Fragment>
          ))}
        </div>
      </Card>
      {ways}
    </>
  )
}

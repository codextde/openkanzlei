import { type ReactNode, useEffect, useState } from 'react'
import { ArrowRight, Download } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { quoteOf } from '~/core/legal/library/place.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Empty, Field, Form, Segmented, SearchInput, Spinner } from '../../kit/index.ts'
import { bookHref, commentHref, lawHref } from './lawPlace.ts'

type Result = Out<'legal', 'librarySearch'>
type Jump = NonNullable<Result['jump']>
export const placeOf = (jump: Jump | null, day: string | null = null): string | null => (jump?.type === 'law' ? lawHref(jump.slug, jump.path, jump.part, day) : jump?.type === 'ruling' ? `/urteile/${jump.id}` : null)

/** Enter goes straight to a quotation or a file number, and to the list of hits for anything else. */
export function SearchBar({ value, onChange }: { value?: string; onChange?: (text: string) => void }) {
  const [own, setOwn] = useState('')
  const [, navigate] = useLocation()
  const text = value ?? own
  const go = async () => {
    if (!text.trim()) return
    const { jump, day } = await api.legal.librarySearch.call({ text: text.trim() })
    navigate(placeOf(jump, day) ?? `/gesetze?q=${encodeURIComponent(text.trim())}`)
  }
  return (
    <Form onSubmit={() => void go()} className="flex gap-2 no-print">
      <SearchInput className="max-w-[560px]!" value={text} onChange={onChange ?? setOwn} placeholder="§ 19 UStG 2024, BMF v. 15.10.2024, V R 7/24 oder Stichwörter" />
      <Button type="submit" look="primary" icon={ArrowRight} aria-label="Suchen" />
    </Form>
  )
}

/** The words of the search in bold. */
function Marked({ text, words }: { text: string; words: string }) {
  const list = words.match(/[\p{L}\p{N}/-]{2,}/gu)?.map((w) => w.replace(/[/-]/g, '\\$&')) ?? []
  if (!list.length) return text
  return text.split(new RegExp(`(${list.join('|')})`, 'giu')).map((part, i) => (i % 2 ? <strong key={i} className="font-semibold">{part}</strong> : part))
}
const Hit = ({ href, title, aside, children }: { href: string; title: ReactNode; aside?: ReactNode; children?: ReactNode }) => (
  <li className="border-b border-line last:border-0">
    <Link href={href} className="block px-4 py-3 hover:bg-hover">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium">{title}</span>{aside && <span className="text-sm text-muted">{aside}</span>}</span>
      {children && <span className="block text-sm text-muted mt-0.5">{children}</span>}
    </Link>
  </li>
)

export function Results({ text, mayChange, onLoad }: { text: string; mayChange: boolean; onLoad: (slug: string) => Promise<void> }) {
  const [asked, setAsked] = useState(text)
  const [only, setOnly] = useState<'all' | 'laws' | 'papers' | 'rulings' | 'comments' | 'books'>('all')
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const later = setTimeout(() => setAsked(text), 250)
    return () => clearTimeout(later)
  }, [text])
  const { data, error } = api.legal.librarySearch.use(asked.trim() ? { text: asked.trim(), day: chosen } : false)
  if (error) return <Card><Empty title={error.message} /></Card>
  if (!data) return <Spinner label="Sucht" />
  const { jump, rulings, day, comments, books } = data
  const groups = [{ id: 'laws' as const, title: 'Gesetze', hits: data.laws.filter((h) => h.kind === 'federal') }, { id: 'papers' as const, title: 'Erlasse, Schreiben und Landesrecht', hits: data.laws.filter((h) => h.kind !== 'federal') }]
  const kinds = [...groups.filter((g) => g.hits.length).map((g) => ({ value: g.id, label: g.id === 'laws' ? 'Gesetze' : 'Erlasse' })), ...(rulings.length ? [{ value: 'rulings' as const, label: 'Entscheidungen' }] : []), ...(comments.length ? [{ value: 'comments' as const, label: 'Kommentar' }] : []), ...(books.length ? [{ value: 'books' as const, label: 'Werke' }] : [])]
  const place = placeOf(jump, day)
  const load = async (slug: string) => {
    setBusy(true)
    await onLoad(slug).finally(() => setBusy(false))
  }
  return (
    <>
      {place && jump && <Card flush><ul><Hit href={place} title={jump.label}>{jump.type === 'law' ? `Zur Stelle, auch mit der Eingabetaste${day && jump.sure ? `. Fassung ${jump.span}` : ''}` : 'Zur Entscheidung, auch mit der Eingabetaste'}</Hit></ul></Card>}
      {jump?.type === 'choice' && <Card title={`${jump.label}: mehrere Schreiben von diesem Tag`} flush><ul>{jump.works.map((w) => <Hit key={w.slug} href={lawHref(w.slug, w.path)} title={w.title} />)}</ul></Card>}
      {jump?.type === 'missing' && (
        <Callout tone="warn" title={jump.slug ? `${jump.law} ist noch nicht geladen` : jump.law === jump.label ? `${jump.label} hat Ihre Kanzlei noch nicht` : `${jump.label} gibt es in der geladenen Fassung nicht`} actions={jump.slug && mayChange && <Button icon={Download} busy={busy} onClick={() => void load(jump.slug!)}>{jump.law} laden</Button>}>
          {jump.slug && !mayChange && 'Gesetze lädt, wer das Recht „Kanzleiorganisation“ zum Schreiben hat.'}
          {jump.law === jump.label && 'Unter „Erlasse und Landesrecht“ fügen Sie das Schreiben als Datei oder über einen Link hinzu.'}
        </Callout>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        {kinds.length > 1 ? <Segmented label="Zeigen" value={only} onChange={setOnly} items={[{ value: 'all', label: 'Alles' }, ...kinds]} /> : <span />}
        <Field label="Stand am" className="w-36"><DateInput value={chosen ?? day} onChange={setChosen} /></Field>
      </div>
      {day && data.without.length > 0 && <Callout tone="warn" title={`Nicht alles gibt es zum ${formatDate(day)}`}>Ohne Fassung für diesen Tag: {data.without.slice(0, 8).join(', ')}{data.without.length > 8 && ` und ${data.without.length - 8} weitere`}. Gesucht wird dort in der nächsten vorhandenen.</Callout>}
      {comments.length > 0 && (only === 'all' || only === 'comments') && (
        <Card title="Kanzleikommentar" flush>
          <ul>{comments.map((n) => <Hit key={n.id} href={commentHref(n.id)} title={<>{n.place} <span className="font-normal">{n.title}</span></>} aside={[n.author, formatDate(n.at.slice(0, 10))].filter(Boolean).join(', ')}><Marked text={n.snippet} words={text} /></Hit>)}</ul>
        </Card>
      )}
      {groups.map((g) => g.hits.length > 0 && (only === 'all' || only === g.id) && (
        <Card key={g.id} title={g.title} flush>
          <ul>{g.hits.map((h) => <Hit key={`${h.slug}/${h.path}`} href={lawHref(h.slug, h.path, null, day)} title={<>{quoteOf(h, h.key || null)}{h.title && <span className="font-normal"> {h.title}</span>}</>} aside={h.until && <Badge>galt bis {formatDate(h.until)}</Badge>}>{h.snippet && <Marked text={h.snippet} words={text} />}</Hit>)}</ul>
        </Card>
      ))}
      {rulings.length > 0 && (only === 'all' || only === 'rulings') && (
        <Card title="Entscheidungen" flush>
          <ul>{rulings.map((r) => <Hit key={r.id} href={`/urteile/${r.id}`} title={<>{r.court}, {r.fileNumber} <span className="font-normal">{r.title}</span></>} aside={r.full ? formatDate(r.date ?? '') : <Badge>nur Hinweis</Badge>}>{r.full && <Marked text={r.snippet} words={text} />}</Hit>)}</ul>
        </Card>
      )}
      {books.length > 0 && (only === 'all' || only === 'books') && (
        <Card title="Verlagswerke" flush>
          <ul>{books.map((b) => <Hit key={b.id} href={bookHref(b.id)} title={b.label} aside={b.heading.slice(0, 60)}><Marked text={b.snippet} words={text} /></Hit>)}</ul>
        </Card>
      )}
      {data.more && <p className="text-sm text-muted">Es gibt mehr Treffer. Ein weiteres Stichwort grenzt sie ein.</p>}
      {!data.laws.length && !rulings.length && !comments.length && !books.length && !jump && <Card><Empty title="Nichts gefunden">Gesucht wird in den Gesetzen, Erlassen und Entscheidungen, die Ihre Kanzlei geladen hat. Alle Wörter müssen in derselben Vorschrift stehen; weniger Wörter finden mehr.</Empty></Card>}
    </>
  )
}

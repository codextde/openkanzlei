import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarClock, EllipsisVertical, ExternalLink, Pencil } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Card, cx, Empty, Facts, Menu, Page, SearchInput, Spinner } from '../../kit/index.ts'
import { LawChange } from './LawChange.tsx'
import { PlaceComments } from './Comments.tsx'
import { LawText } from './LawText.tsx'
import { QuotingClients, WatchButton } from './LawWatch.tsx'
import { spanLabel, VersionBar, VersionsDialog } from './LawVersions.tsx'
import { lawHref } from './lawPlace.ts'
import { SearchBar } from './LibrarySearch.tsx'
import { RulingList } from './Rulings.tsx'
import { LoadPaper, PaperForm } from './Papers.tsx'

export type LawData = Out<'legal', 'law'>

/** One law, decree or letter, or one place in it, as it reads today or on another day. */
export default function Law() {
  const { slug = '', path } = useParams<{ slug: string; path?: string }>()
  const [params, setParams] = useSearchParams()
  const day = params.get('stand')
  const { data: law, error } = api.legal.law.use({ slug, day: day ?? undefined })
  const [dialog, setDialog] = useState<'versions' | 'facts' | null>(null)
  if (error) return <Page title="Gesetz"><SearchBar /><Card><Empty title={error.message} action={<Button href="/gesetze">Zu den Gesetzen</Button>} /></Card></Page>
  if (!law || law.slug !== slug) return <Page title="Gesetz"><Spinner /></Page>
  const set = (change: Record<string, string | null>) => setParams((old) => {
    const next = new URLSearchParams(old)
    for (const [k, v] of Object.entries(change)) if (v) next.set(k, v)
    else next.delete(k)
    return next
  })
  const change = Number(params.get('aenderung')) || null
  const tools = (
    <Menu trigger={(p) => <Button {...p} look="quiet" icon={EllipsisVertical} aria-label="Mehr" />} items={[
      { label: `Fassungen (${law.versions.length})`, icon: CalendarClock, onSelect: () => setDialog('versions') },
      law.mayChange && law.kind !== 'federal' && { label: 'Angaben ändern', icon: Pencil, onSelect: () => setDialog('facts') },
      Boolean(law.url) && { label: law.kind === 'federal' ? 'Beim Ministerium öffnen' : 'Original öffnen', icon: ExternalLink, onSelect: () => window.open(law.url, '_blank', 'noopener') },
    ]} />
  )
  const shared: Shared = { law, day, tools, compare: change && <LawChange key={`${change}/${path ?? ''}`} law={law} path={path} version={change} onClose={() => set({ aenderung: null })} />, onDay: (d) => set({ stand: d }), onCompare: (v) => set({ aenderung: String(v) }) }
  return (
    <>
      {law.kind === 'letter' ? <Letter {...shared} path={path} /> : path ? <Norm key={`${slug}/${path}`} {...shared} path={path} /> : <Contents {...shared} />}
      {dialog === 'versions' && <VersionsDialog law={law} onClose={() => setDialog(null)} />}
      {dialog === 'facts' && <PaperForm paper={law} onClose={() => setDialog(null)} />}
    </>
  )
}
interface Shared {
  law: LawData
  day: string | null
  tools: ReactNode
  /** The comparison, when it takes the place of the text. */
  compare: ReactNode
  onDay: (day: string | null) => void
  onCompare: (version: number) => void
}
const stateOf = (law: LawData) => [law.version?.state, law.version && `Kopie vom ${formatDate(law.version.loadedAt.slice(0, 10))}`].filter(Boolean).join('. ')
const origin = { federal: 'Texte von gesetze-im-internet.de; verbindlich ist die Fassung im Bundesgesetzblatt.', state: 'Verbindlich ist die Fassung im Gesetz- und Verordnungsblatt des Landes.', decree: 'Verwaltungsanweisungen binden die Finanzämter, nicht die Gerichte.', letter: 'Verwaltungsanweisungen binden die Finanzämter, nicht die Gerichte.' }
function Notes({ law }: { law: LawData }) {
  return (
    <>
      {law.pending.length > 0 && !law.version?.validTo && <Callout tone="warn" title="Noch nicht im Text">{law.pending.map((p) => <p key={p}>{p}</p>)}</Callout>}
      {law.replacedBy && <Callout tone="warn" title="Ersetzt">Es gilt <Link href={lawHref(law.replacedBy.slug)} className="underline">{law.replacedBy.abbr}: {law.replacedBy.title}</Link></Callout>}
    </>
  )
}

function Contents({ law, day, tools, compare, onDay, onCompare }: Shared) {
  const [filter, setFilter] = useState('')
  const { norms } = law
  const rows = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    return norms.filter((n) => words.every((w) => `${n.key} ${n.title} ${n.section}`.toLowerCase().includes(w)))
  }, [norms, filter])
  return (
    <Page title={law.abbr} hint={<>{law.title}<span className="block text-sm">{stateOf(law)}</span></>} actions={<><WatchButton slug={law.slug} on={law.watched} what={law.abbr} />{tools}</>}>
      <SearchBar />
      <Notes law={law} />
      {!compare && <VersionBar law={law} day={day} onDay={onDay} onCompare={onCompare} />}
      {!law.version && law.kind !== 'federal' && <LoadPaper paper={law} mayChange={law.mayChange} />}
      {compare ?? (
        <Card title="Inhalt" actions={<SearchInput value={filter} onChange={setFilter} placeholder="Überschrift filtern" />} flush>
          {rows.length === 0 && <Empty title={norms.length ? 'Keine Überschrift mit diesen Wörtern' : 'Noch nicht geladen'} />}
          <ul className="pb-2">
            {rows.map((n, i) => (
              <Fragment key={`${n.path}-${i}`}>
                {n.section !== rows[i - 1]?.section && n.section && <li className="px-4 pt-4 pb-1 text-sm font-medium text-muted">{n.section}</li>}
                <li><Link href={lawHref(law.slug, n.path, null, day)} className="flex gap-3 px-4 py-1.5 hover:bg-hover"><span className={cx('shrink-0 tabular-nums', law.kind === 'decree' ? 'w-28' : 'w-20')}>{n.key}</span><span className="min-w-0">{n.title}</span></Link></li>
              </Fragment>
            ))}
          </ul>
        </Card>
      )}
      {law.comments.length > 0 && <PlaceComments place={law.abbr} comments={law.comments} />}
    </Page>
  )
}

function Norm({ law, day, tools, compare, onDay, onCompare, path }: Shared & { path: string }) {
  const part = useSearchParams()[0].get('abs')
  const { slug, abbr } = law
  const { data, error } = api.legal.norm.use({ slug, path, day: day ?? undefined }, { keepPrevious: false })
  // A place that is gone still has its comparison.
  if (error) return <Page title={abbr} actions={tools}><SearchBar />{!compare && <VersionBar law={law} day={day} onDay={onDay} onCompare={onCompare} />}{compare ?? <Card><Empty title={error.message} action={<Button href={lawHref(slug, null, null, day)}>Zum Inhalt</Button>} /></Card>}</Page>
  if (!data) return <Page title={abbr}><Spinner /></Page>
  const about = data.key.startsWith('zu ')
  const name = about ? `${abbr} ${data.key}` : `${data.key} ${abbr}`
  return (
    <Page narrow title={name} hint={data.title} actions={<>
      {data.before && <Button icon={ArrowLeft} href={lawHref(slug, data.before.path, null, day)} aria-label={`Zurück zu ${data.before.key}`}>{data.before.key}</Button>}
      {data.next && <Button icon={ArrowRight} href={lawHref(slug, data.next.path, null, day)} aria-label={`Weiter zu ${data.next.key}`}>{data.next.key}</Button>}
      <WatchButton slug={slug} path={path} on={data.watched} what={name} />
      {tools}
    </>}>
      <SearchBar />
      <p className="text-sm text-muted"><Link href={lawHref(slug, null, null, day)} className="text-accent hover:underline">{law.title}</Link>{data.section && ` › ${data.section}`}</p>
      <Notes law={law} />
      {!compare && <VersionBar law={law} day={day} changed={data.changed} onDay={onDay} onCompare={onCompare} />}
      {compare ?? <Card>{data.text ? <LawText text={data.text} part={part} numbered={about} /> : <p className="text-muted">Ohne Text, zum Beispiel weil die Vorschrift weggefallen ist.</p>}</Card>}
      <PlaceComments place={name} comments={data.comments} />
      <RulingList title="Entscheidungen dazu" rulings={data.rulings} />
      <QuotingClients key={path} slug={slug} path={path} what={name} />
      <p className="text-sm text-muted">{stateOf(law) && `${stateOf(law)}. `}{origin[law.kind]}{law.kind === 'federal' && <> <a className="text-accent hover:underline" href={data.url} target="_blank" rel="noreferrer">Beim Ministerium lesen</a></>}</p>
    </Page>
  )
}

/** A letter is read as a whole; the quoted margin number is marked. */
function Letter({ law, day, tools, compare, onDay, onCompare, path }: Shared & { path?: string }) {
  const marked = useRef<HTMLDivElement>(null)
  const place = law.norms.find((n) => n.path === path)
  useEffect(() => {
    if (marked.current) marked.current.scrollIntoView({ block: 'center' })
  }, [path, law.version?.id])
  return (
    <Page narrow title={law.abbr} hint={law.title} actions={<><WatchButton slug={law.slug} on={law.watched} what={law.abbr} />{tools}</>}>
      <SearchBar />
      <Notes law={law} />
      <Card><Facts columns={2} items={[['Herausgeber', law.issuer], ['Aktenzeichen', law.fileNumber], ['Datum', law.issued && formatDate(law.issued)], ['Gilt', law.version && spanLabel(law.versions.find((v) => v.id === law.version!.id)!)], ...(law.replaces.length ? [['Ersetzt', law.replaces.map((r) => <Link key={r.slug} href={lawHref(r.slug)} className="text-accent hover:underline block">{r.abbr}</Link>)] as [string, ReactNode]] : [])]} /></Card>
      {law.versions.length > 1 && !compare && <VersionBar law={law} day={day} onDay={onDay} onCompare={onCompare} />}
      {!law.version ? <LoadPaper paper={law} mayChange={law.mayChange} /> : compare ?? (
        <Card>
          <div className="grid gap-3">
            {path && !place && <Callout tone="warn">Diese Stelle gibt es in dem Schreiben nicht.</Callout>}
            {law.norms.map((n) => {
              const no = /^Rz\. (.+)$/.exec(n.key)?.[1]
              const headings = n.section.split('\n').filter(Boolean).map((h) => <h3 key={h} className="font-semibold mt-3">{h.replace(/^# /, '')}</h3>)
              return (
                <Fragment key={n.path}>{headings}<div ref={n === place ? marked : undefined} className={cx('grid gap-x-3', no && 'grid-cols-[2rem_minmax(0,1fr)]', n === place && 'bg-accent-soft rounded -mx-2 px-2 py-1')}>
                  {no && <Link href={lawHref(law.slug, n.path, null, day)} className="text-sm text-faint tabular-nums text-right pt-0.5 hover:text-accent" aria-label={`Link zu ${n.key}`}>{no}</Link>}
                  <div className="min-w-0">{n.title && <h3 className="font-semibold mb-1">{n.key.replace(/^Tz\. /, '')} {n.title}</h3>}<LawText text={n.text} /></div>
                </div></Fragment>
              )
            })}
          </div>
        </Card>
      )}
      <PlaceComments place={place ? `${law.abbr}, ${place.key}` : law.abbr} comments={law.comments} />
      <QuotingClients key={path ?? ''} slug={law.slug} path={place?.path} what={place ? `${law.abbr}, ${place.key}` : law.abbr} />
      <p className="text-sm text-muted">{stateOf(law) && `${stateOf(law)}. `}{origin.letter}</p>
    </Page>
  )
}

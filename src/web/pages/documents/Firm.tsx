import { useEffect, useState } from 'react'
import { FileSearch } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, localDay, today, year } from '~/core/dates.ts'
import type { DocumentKind } from '~/server/modules/files/service.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Card, Empty, Page, SearchInput, Select, Spinner, Tabs, Toolbar } from '../../kit/index.ts'
import { Access } from './Access.tsx'
import { FirmRuns } from './FirmRuns.tsx'
import { amountOf, kinds, titleOf, useParam } from './parts.tsx'
import { Retention } from './Retention.tsx'
import { OwnTypes } from './OwnTypes.tsx'

const areas = { suche: 'Suche', umlaeufe: 'Umläufe', aufbewahrung: 'Aufbewahrung', zugriff: 'Zugriff', arten: 'Eigene Arten' } as const
type Area = keyof typeof areas

/** Documents of all clients: find them, pass them round, delete them when their time is over. */
export default function Firm() {
  const [wanted, setArea] = useParam('bereich')
  const setsUp = useCan('kanzlei:read')
  const area: Area = wanted && wanted in areas ? (wanted as Area) : 'suche'
  const { data: runs } = api.documents.documentRuns.use({ state: 'open' })
  const mine = runs?.filter((r) => r.mine).length ?? 0
  return (
    <Page title="Dokumente der Kanzlei">
      <Tabs value={area} onChange={setArea} items={(Object.keys(areas) as Area[]).filter((a) => setsUp || !['zugriff', 'arten'].includes(a) || a === area).map((a) => ({ value: a, label: areas[a], count: a === 'umlaeufe' && mine ? mine : undefined }))} />
      {area === 'suche' ? <Search /> : area === 'umlaeufe' ? <FirmRuns /> : area === 'aufbewahrung' ? <Retention /> : area === 'zugriff' ? <Access /> : <OwnTypes />}
    </Page>
  )
}

type Hit = Out<'documents', 'searchAll'>['rows'][number]
const years = Array.from({ length: 12 }, (_, i) => year(today()) - i)

function Search() {
  const [stored, setStored] = useParam('suche')
  const [text, setText] = useState(stored ?? '')
  const [clientId, setClientId] = useState<number | null>(null)
  const [kind, setKind] = useState<DocumentKind | ''>('')
  const [when, setWhen] = useState<number | null>(null)
  const { data, isFetching } = api.documents.searchAll.use(text.trim().length > 1 ? { search: text, clientId: clientId ?? undefined, kinds: kind ? [kind] : undefined, year: when ?? undefined } : false)
  const found = text.trim().length > 1 ? data : undefined
  // From the quick search, also while this page is open.
  useEffect(() => setText(stored ?? ''), [stored])
  /** Kept in the address when the field is left, so that the way back from a document leads here. */
  const keep = () => text.trim() !== (stored ?? '') && setStored(text.trim() || null)
  return (
    <>
      <Toolbar>
        <div className="flex-1 max-w-[460px]" onBlur={keep}><SearchInput className="max-w-none!" value={text} onChange={setText} placeholder="Name, Nummer, Betrag oder Text in allen Mandanten" /></div>
        <div className="w-52"><Select aria-label="Mandant" value={clientId} empty="Alle Mandanten" options={(found?.clients ?? []).map((c) => ({ value: c.id, label: `${c.name} (${c.count})` }))} onChange={(id: number | '') => setClientId(id || null)} /></div>
        <div className="w-44"><Select aria-label="Art" value={kind} empty="Alle Arten" options={kinds} onChange={setKind} /></div>
        <div className="w-32"><Select aria-label="Jahr" value={when} empty="Alle Jahre" options={years.map((y) => ({ value: y, label: String(y) }))} onChange={(y: number | '') => setWhen(y || null)} /></div>
      </Toolbar>
      <Card flush>
        {text.trim().length < 2 ? <Empty icon={FileSearch} title="Wonach suchen Sie?">Gesucht wird in den Dokumenten aller Mandanten, die Sie sehen dürfen: in Namen, Nummern, Beträgen, eigenen Feldern und im ganzen Text.</Empty>
          : !found ? (isFetching ? <Spinner /> : null) : found.rows.length === 0 ? <Empty icon={FileSearch} title="Nichts gefunden">Versuchen Sie weniger Wörter oder nehmen Sie einen Filter heraus.</Empty>
          : <ul className="divide-y divide-line">{found.rows.map((d) => <HitRow key={d.id} hit={d} text={text} />)}</ul>}
      </Card>
      {found && found.count > 0 && <p className="text-sm text-muted">{found.count > found.rows.length ? `${found.rows.length} von ${found.count} Dokumenten. Grenzen Sie die Suche ein, um die übrigen zu sehen.` : `${found.count === 1 ? 'Ein Dokument' : `${found.count} Dokumente`} bei ${found.clients.length === 1 ? 'einem Mandanten' : `${found.clients.length} Mandanten`}`}</p>}
    </>
  )
}

function HitRow({ hit: d, text }: { hit: Hit; text: string }) {
  return (
    <li>
      <Link href={`/m/${d.clientId}/dokumente?dokument=${d.id}`} className="flex items-start gap-4 px-4 py-2.5 hover:bg-hover">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 min-w-0"><span className="font-medium truncate">{d.title ?? titleOf(d)}</span><Badge>{kinds[d.kind]}</Badge></span>
          <span className="block text-sm text-muted truncate">{[d.clientName, formatDate(d.date ?? localDay(d.createdAt)), d.number].filter(Boolean).join(', ')}</span>
          {d.snippet && <span className="block text-sm text-muted line-clamp-2">… <Marked text={d.snippet} words={text} /> …</span>}
        </span>
        <span className="tabular-nums whitespace-nowrap max-sm:hidden">{amountOf(d)}</span>
      </Link>
    </li>
  )
}
/** The words that were looked for stand out. */
function Marked({ text, words }: { text: string; words: string }) {
  const list = words.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (list.length === 0) return text
  return text.split(new RegExp(`(${list.join('|')})`, 'gi')).map((part, i) => (i % 2 === 1 ? <mark key={i} className="bg-warn-soft text-text rounded-sm">{part}</mark> : part))
}

import { useState } from 'react'
import { BookOpenText, EllipsisVertical, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useLocation, useSearch } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Menu, Page, Progress, Spinner, Table, Tabs } from '../../kit/index.ts'
import { AddLaws, type LibraryData, useLoader } from './AddLaws.tsx'
import { Books } from './Books.tsx'
import { Comments } from './Comments.tsx'
import { lawHref } from './lawPlace.ts'
import { Results, SearchBar } from './LibrarySearch.tsx'
import { PaperForm, Papers } from './Papers.tsx'
import { Rulings } from './Rulings.tsx'
import { Watches } from './Watches.tsx'

type Law = LibraryData['laws'][number]
const tabs = ['erlasse', 'urteile', 'kommentar', 'werke', 'beobachtet'] as const
type Tab = 'gesetze' | (typeof tabs)[number]
const title = 'Gesetze und Urteile'
const place = (tab: Tab) => (tab === 'gesetze' ? '/gesetze' : `/gesetze?ansicht=${tab}`)

export default function Library() {
  const me = useMe()
  const [, navigate] = useLocation()
  const params = new URLSearchParams(useSearch())
  const [text, setText] = useState(params.get('q') ?? '')
  const [adding, setAdding] = useState(false)
  const { data, error } = api.legal.library.use()
  const loader = useLoader()
  const tab = tabs.find((t) => t === params.get('ansicht')) ?? 'gesetze'
  if (error) return <Page title={title}><Card><Empty title={error.message} /></Card></Page>
  if (!data) return <Page title={title}><Spinner /></Page>
  const search = (next: string) => {
    setText(next)
    if (!next) navigate(place(tab), { replace: true })
  }
  return (
    <Page title={title} actions={data.mayChange && (tab === 'erlasse' ? data.papers.length > 0 : tab === 'gesetze' && data.laws.length > 0) && <Button icon={Plus} onClick={() => setAdding(true)}>{tab === 'erlasse' ? 'Text hinzufügen' : 'Gesetze hinzufügen'}</Button>}>
      <SearchBar value={text} onChange={search} />
      {loader.state && <Card><p className="mb-2">{loader.state.done + 1} von {loader.state.total} Gesetzen wird geladen</p><Progress value={loader.state.done / loader.state.total} /></Card>}
      {text.trim() ? <Results text={text} mayChange={data.mayChange} onLoad={(slug) => loader.add([{ slug, title: '' }])} /> : (
        <>
          <Tabs value={tab} onChange={(v) => navigate(place(v))} items={[{ value: 'gesetze', label: 'Gesetze', count: data.laws.length }, { value: 'erlasse', label: 'Erlasse und Landesrecht', count: data.papers.length }, { value: 'urteile', label: 'Entscheidungen', count: data.rulings }, { value: 'kommentar', label: 'Kanzleikommentar', count: data.comments }, { value: 'werke', label: 'Verlagswerke', count: data.books }, { value: 'beobachtet', label: 'Beobachtet', count: data.watches }]} />
          {tab === 'urteile' ? <Rulings feed={data.feed} mayChange={data.mayChange} /> : tab === 'erlasse' ? <Papers library={data} onAdd={() => setAdding(true)} /> : tab === 'kommentar' ? <Comments chosen={Number(params.get('nr')) || null} /> : tab === 'werke' ? <Books chosen={Number(params.get('werk')) || null} part={Number(params.get('stelle')) || null} /> : tab === 'beobachtet' ? <Watches /> : <Laws data={data} busy={Boolean(loader.state)} onAdd={() => setAdding(true)} onLoad={loader.load} />}
        </>
      )}
      {adding && tab === 'erlasse' && <PaperForm onClose={() => setAdding(false)} />}
      {adding && tab === 'gesetze' && <AddLaws library={data} legal={me.legal} onClose={() => setAdding(false)} onAdd={(laws) => (setAdding(false), void loader.add(laws))} />}
    </Page>
  )
}

function Laws({ data, busy, onAdd, onLoad }: { data: LibraryData; busy: boolean; onAdd: () => void; onLoad: (ids: number[]) => Promise<void> }) {
  const [, navigate] = useLocation()
  const remove = api.legal.removeLaw.useMutation({ success: 'Gesetz entfernt' })
  if (!data.laws.length)
    return (
      <Card>
        <Empty icon={BookOpenText} title="Noch keine Gesetze geladen" action={data.mayChange && <Button look="primary" icon={Plus} onClick={onAdd}>Gesetze auswählen</Button>}>
          {data.mayChange ? 'Wählen Sie, womit Ihre Kanzlei arbeitet. Danach suchen Sie hier im Volltext, und ein Zitat wie § 17 Abs. 2 UStG führt direkt zur Vorschrift.' : 'Gesetze lädt, wer das Recht „Kanzleiorganisation“ zum Schreiben hat.'}
        </Empty>
      </Card>
    )
  const waiting = data.laws.filter((l) => !l.loadedAt)
  return (
    <>
      {waiting.length > 0 && !busy && data.mayChange && <Callout tone="warn" title={waiting.length === 1 ? 'Ein Gesetz fehlt noch' : `${waiting.length} Gesetze fehlen noch`} actions={<Button icon={RefreshCw} onClick={() => void onLoad(waiting.map((l) => l.id))}>Jetzt laden</Button>} />}
      <Card flush>
        <Table<Law>
          rows={data.laws} rowKey={(l) => l.id} onRow={(l) => l.loadedAt && navigate(lawHref(l.slug))}
          columns={[
            { key: 'abbr', label: 'Gesetz', render: (l) => <span className="block min-w-0 py-1"><span className="font-medium">{l.abbr}</span><span className="block text-sm text-muted">{l.title}</span>{l.error && <span className="block text-sm text-bad">{l.error}</span>}</span> },
            { key: 'state', label: 'Stand', wide: true, sortable: false, render: (l) => <span className="block py-1 text-sm"><span className="block">{l.state || (l.loadedAt ? 'ohne Angabe' : '')}</span>{l.pending.map((p) => <span key={p} className="block text-warn">{p}</span>)}</span> },
            { key: 'since', label: 'Fassungen ab', width: 130, value: (l) => l.since, render: (l) => (l.loadedAt ? <span className="block py-1">{l.since ? formatDate(l.since) : 'früher'}{l.versions > 1 && <span className="block text-sm text-muted">{l.versions} Fassungen</span>}</span> : <Badge tone="warn">fehlt</Badge>) },
            ...(data.mayChange ? [{ key: 'actions', label: '', sortable: false, width: 50, render: (l: Law) => (
              <span className="flex justify-end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <Menu trigger={(p) => <Button {...p} size="sm" look="quiet" icon={EllipsisVertical} aria-label={`${l.abbr}: mehr`} />} items={[
                  { label: 'Neu laden', icon: RefreshCw, disabled: busy, onSelect: () => void onLoad([l.id]) },
                  { label: 'Entfernen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${l.abbr} entfernen?`, text: 'Die Kopie wird gelöscht. Sie können das Gesetz jederzeit wieder laden.', action: 'Entfernen' })) && remove.mutate({ id: l.id }) },
                ]} />
              </span>
            ) }] : []),
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Texte: gesetze-im-internet.de, Bundesministerium der Justiz und Bundesamt für Justiz. Verbindlich ist die Fassung im Bundesgesetzblatt.</p>
    </>
  )
}

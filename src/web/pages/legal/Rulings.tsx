import { useState } from 'react'
import { ExternalLink, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Link, useLocation, useParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, Dialog, DropZone, Empty, Facts, Page, Progress, Spinner, Switch, Table, toast } from '../../kit/index.ts'
import type { LibraryData } from './AddLaws.tsx'
import { PlaceComments } from './Comments.tsx'
import { LawText } from './LawText.tsx'
import { QuotingClients } from './LawWatch.tsx'
import { lawHref } from './lawPlace.ts'
import { SearchBar } from './LibrarySearch.tsx'

type Row = Out<'legal', 'rulings'>[number]
const day = (at: string) => formatDate(at.slice(0, 10))

export function Rulings({ feed, mayChange }: { feed: LibraryData['feed']; mayChange: boolean }) {
  const [, navigate] = useLocation()
  const [adding, setAdding] = useState(false)
  const { data } = api.legal.rulings.use()
  const load = api.legal.loadRulingFeed.useMutation({ success: ({ added }) => (added === 0 ? 'Nichts Neues' : added === 1 ? 'Eine neue Entscheidung' : `${added} neue Entscheidungen`) })
  const save = api.legal.saveRulingFeed.useMutation({ onSuccess: (_, i) => i.bfh && load.mutate({}) })
  return (
    <>
      <Card>
        <Switch checked={feed.bfh} disabled={!mayChange || save.isPending} onChange={(bfh) => save.mutate({ bfh })} label="Neue Entscheidungen des Bundesfinanzhofs" hint="Einmal am Tag liest der Server Ihrer Kanzlei die Liste des Gerichts: Aktenzeichen, Thema und Link zum Text." />
        {feed.bfh && (feed.checkedAt || feed.error) && <p className="mt-2 text-sm text-muted flex flex-wrap items-center gap-2">{feed.error ? <span className="text-bad">Zuletzt gescheitert: {feed.error}</span> : `Zuletzt nachgesehen am ${day(feed.checkedAt!)}`}{mayChange && <Button size="sm" look="quiet" icon={RefreshCw} busy={load.isPending} onClick={() => load.mutate({})}>Jetzt nachsehen</Button>}</p>}
      </Card>
      <Card title="Entscheidungen" flush actions={mayChange && <Button size="sm" icon={Upload} onClick={() => setAdding(true)}>Entscheidungen hochladen</Button>}>
        <Table<Row>
          rows={data} rowKey={(r) => r.id} onRow={(r) => navigate(`/urteile/${r.id}`)}
          empty={<Empty title="Noch keine Entscheidungen">{mayChange ? 'Schalten Sie oben die Liste des Bundesfinanzhofs ein oder laden Sie Entscheidungen hoch, die Sie bei rechtsprechung-im-internet.de gespeichert haben.' : 'Entscheidungen lädt, wer das Recht „Kanzleiorganisation“ zum Schreiben hat.'}</Empty>}
          columns={[
            { key: 'fileNumber', label: 'Aktenzeichen', width: 150, render: (r) => <span className="block py-1"><span className="font-medium">{r.fileNumber}</span><span className="block text-sm text-muted">{r.court}</span></span> },
            { key: 'title', label: 'Thema', render: (r) => <span className="block py-1">{r.title}{!r.full && <> <Badge>nur Hinweis</Badge></>}</span> },
            { key: 'date', label: 'Datum', width: 110, wide: true, value: (r) => r.date ?? r.published, render: (r) => formatDate(r.date ?? r.published ?? '') },
          ]}
        />
      </Card>
      {adding && <UploadDialog onClose={() => setAdding(false)} />}
    </>
  )
}

/** As much as goes into one request; hundreds of files go in several. */
const room = 40 * 1024 * 1024
function packs(files: File[]): File[][] {
  const all: File[][] = [[]]
  let size = 0
  for (const f of files) {
    if (all.at(-1)!.length && (size + f.size > room || all.at(-1)!.length === 100)) (all.push([]), (size = 0))
    all.at(-1)!.push(f)
    size += f.size
  }
  return all
}
function UploadDialog({ onClose }: { onClose: () => void }) {
  const [done, setDone] = useState<number | null>(null)
  const [result, setResult] = useState<{ saved: number; known: number; failed: string[] } | null>(null)
  const send = async (files: File[]) => {
    const total = { saved: 0, known: 0, failed: [] as string[] }
    let sent = 0
    for (const pack of packs(files)) {
      setDone(sent / files.length)
      await upload<{ ids: number[]; known: number; failed: string[] }>('/legal/rulings', pack).then((r) => {
        total.saved += r.ids.length
        total.known += r.known
        total.failed.push(...r.failed)
      }, (e: Error) => total.failed.push(e.message))
      sent += pack.length
    }
    setDone(null)
    setResult(total)
    if (!total.failed.length) (toast(`${total.saved === 1 ? 'Entscheidung gespeichert' : `${total.saved} Entscheidungen gespeichert`}${total.known ? `, ${total.known} davon lagen schon hier` : ''}`), onClose())
  }
  return (
    <Dialog open onClose={onClose} title="Entscheidungen hochladen">
      <div className="flex flex-col gap-4">
        <p>Bundesverfassungsgericht, Bundesgerichtshof und die anderen Bundesgerichte veröffentlichen ihre Entscheidungen bei <a className="text-accent hover:underline" href="https://www.rechtsprechung-im-internet.de" target="_blank" rel="noreferrer">rechtsprechung-im-internet.de</a>. Speichern Sie die Entscheidungen dort als XML oder ZIP und legen Sie alle Dateien zusammen hier ab, auch mehrere hundert oder ein ZIP mit vielen darin.</p>
        <DropZone accept=".xml,.zip" busy={done !== null} onFiles={(files) => void send(files)}>XML oder ZIP hierher ziehen oder auswählen</DropZone>
        {done !== null && <Progress value={done} />}
        {result && <Callout tone="warn" title={`${result.saved} gespeichert, ${result.failed.length} nicht lesbar`}>{result.failed.slice(0, 8).join(', ')}{result.failed.length > 8 && ` und ${result.failed.length - 8} weitere`}</Callout>}
        <p className="text-sm text-muted">Selbst holt das Programm dort nichts: Das Portal erlaubt keine automatischen Abrufe.</p>
      </div>
    </Dialog>
  )
}

/** Decisions beside a paragraph or another decision. */
export function RulingList({ title, rulings }: { title: string; rulings: Pick<Row, 'id' | 'court' | 'fileNumber' | 'date' | 'title'>[] }) {
  if (!rulings.length) return null
  return (
    <Card title={title} flush>
      <ul>{rulings.map((r) => <li key={r.id} className="border-b border-line last:border-0"><Link href={`/urteile/${r.id}`} className="block px-4 py-3 hover:bg-hover"><span className="block"><span className="font-medium">{r.court}, {r.fileNumber}</span>{r.date && <span className="text-sm text-muted"> {formatDate(r.date)}</span>}</span><span className="block text-sm text-muted">{r.title}</span></Link></li>)}</ul>
    </Card>
  )
}

/** One decision. */
export default function Ruling() {
  const { id = '' } = useParams<{ id: string }>()
  const [, navigate] = useLocation()
  const { data, error } = api.legal.ruling.use({ id: Number(id) }, { keepPrevious: false })
  const { data: library } = api.legal.library.use()
  const remove = api.legal.removeRuling.useMutation({ success: 'Entscheidung entfernt', onSuccess: () => navigate('/gesetze?ansicht=urteile') })
  if (error) return <Page title="Entscheidung"><SearchBar /><Card><Empty title={error.message} action={<Button href="/gesetze?ansicht=urteile">Zu den Entscheidungen</Button>} /></Card></Page>
  if (!data) return <Page title="Entscheidung"><Spinner /></Page>
  const atCourt = <Button icon={ExternalLink} onClick={() => window.open(data.url, '_blank', 'noopener')}>{data.text ? 'Im Original' : 'Beim Gericht lesen'}</Button>
  return (
    <Page narrow title={`${data.court}, ${data.fileNumber}`} hint={data.title} actions={<>{atCourt}{library?.mayChange && <Button look="quiet" icon={Trash2} aria-label="Entscheidung entfernen" onClick={async () => (await confirm({ title: 'Entscheidung entfernen?', text: 'Sie verschwindet aus der Suche Ihrer Kanzlei.', action: 'Entfernen' })) && remove.mutate({ id: data.id })} />}</>}>
      <SearchBar />
      <Card><Facts columns={2} items={[['Gericht', [data.court, data.panel].filter(Boolean).join(', ')], ['Art', data.kind], ['Datum', data.date && formatDate(data.date)], ['Veröffentlicht', data.published && formatDate(data.published)], ['Normen', data.places.length > 0 && <span className="block">{data.places.map((p, n) => <span key={n}>{n > 0 && ', '}{p.slug ? <Link href={lawHref(p.slug, p.path, p.part)} className="text-accent hover:underline">{p.label}</Link> : p.label}</span>)}</span>], ['ECLI', data.ecli && <span className="break-all">{data.ecli}</span>]]} /></Card>
      {data.headnote && <Card title="Leitsatz"><LawText text={data.headnote} /></Card>}
      {data.text ? <Card><LawText text={data.text} /></Card> : <Callout title="Hier steht nur der Hinweis des Gerichts">Den Text lesen Sie beim Gericht. Laden Sie die Entscheidung als XML hoch, dann steht sie auch hier und in der Suche.</Callout>}
      <PlaceComments place={`${data.court} ${data.fileNumber}`} comments={data.comments} />
      <RulingList title="Zitiert diese Entscheidungen" rulings={data.quotes} />
      <RulingList title="Zitiert in" rulings={data.quotedBy} />
      <QuotingClients key={data.id} ruling={data.id} what={data.fileNumber} />
    </Page>
  )
}

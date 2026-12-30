import { useState } from 'react'
import { ExternalLink, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useLocation, useParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, Dialog, DropZone, Empty, Facts, Page, Spinner, Switch, Table, toast } from '../../kit/index.ts'
import type { LibraryData } from './AddLaws.tsx'
import { LawText } from './LawText.tsx'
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
      <Card title="Entscheidungen" flush actions={mayChange && <Button size="sm" icon={Upload} onClick={() => setAdding(true)}>Entscheidung hochladen</Button>}>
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

function UploadDialog({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const send = async (files: File[]) => {
    setBusy(true)
    await upload<{ ids: number[]; known: number; failed: string[] }>('/legal/rulings', files).then((r) => {
      toast(`${r.ids.length === 1 ? 'Entscheidung gespeichert' : `${r.ids.length} Entscheidungen gespeichert`}${r.failed.length ? `. Nicht lesbar: ${r.failed.slice(0, 3).join(', ')}` : ''}`, r.failed.length ? 'bad' : 'plain')
      onClose()
    }, (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open onClose={onClose} title="Entscheidungen hochladen">
      <div className="flex flex-col gap-4">
        <p>Bundesverfassungsgericht, Bundesgerichtshof und die anderen Bundesgerichte veröffentlichen ihre Entscheidungen bei <a className="text-accent hover:underline" href="https://www.rechtsprechung-im-internet.de" target="_blank" rel="noreferrer">rechtsprechung-im-internet.de</a>. Speichern Sie die Entscheidung dort als XML oder ZIP und legen Sie die Datei hier ab.</p>
        <DropZone accept=".xml,.zip" busy={busy} onFiles={(files) => void send(files)}>XML oder ZIP hierher ziehen oder auswählen</DropZone>
        <p className="text-sm text-muted">Selbst holt das Programm dort nichts: Das Portal erlaubt keine automatischen Abrufe.</p>
      </div>
    </Dialog>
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
      <Card><Facts columns={2} items={[['Gericht', [data.court, data.panel].filter(Boolean).join(', ')], ['Art', data.kind], ['Datum', data.date && formatDate(data.date)], ['Veröffentlicht', data.published && formatDate(data.published)], ['Normen', data.norms], ['ECLI', data.ecli && <span className="break-all">{data.ecli}</span>]]} /></Card>
      {data.headnote && <Card title="Leitsatz"><LawText text={data.headnote} /></Card>}
      {data.text ? <Card><LawText text={data.text} /></Card> : <Callout title="Hier steht nur der Hinweis des Gerichts">Den Text lesen Sie beim Gericht. Laden Sie die Entscheidung als XML hoch, dann steht sie auch hier und in der Suche.</Callout>}
    </Page>
  )
}

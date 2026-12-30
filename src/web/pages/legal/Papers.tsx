import { useState } from 'react'
import { Download, EllipsisVertical, FileText, Landmark, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type ApiError, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, DropZone, Empty, Field, Fields, Form, Menu, SearchInput, Segmented, Select, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import type { LibraryData } from './AddLaws.tsx'
import { StateLaws } from './StateLaws.tsx'
import { lawHref } from './lawPlace.ts'

type Paper = LibraryData['papers'][number]
type Kind = 'state' | 'decree' | 'letter'
const kinds: Record<Kind, string> = { letter: 'Schreiben', decree: 'Erlass, Richtlinie', state: 'Landesrecht' }

/** The text behind a link comes at once, or when the pause of the website is over. */
function useFetch() {
  return api.legal.loadPaper.useMutation({ onSuccess: (r) => toast(r.result === 'later' ? r.text : r.result === 'same' ? 'Der Text ist unverändert' : 'Text geladen') })
}
/** Instead of a text: where it can be had. */
export function LoadPaper({ paper, mayChange }: { paper: { id: number; kind: string; url: string; wanted: number; error: string | null }; mayChange: boolean }) {
  const fetch = useFetch()
  return (
    <Callout tone={paper.error ? 'warn' : 'accent'} title={paper.wanted ? 'Der Text wird noch geholt' : paper.error ? 'Der Text ließ sich nicht laden' : 'Hier steht nur der Hinweis'}
      actions={mayChange && paper.url && <Button icon={Download} busy={fetch.isPending} onClick={() => fetch.mutate({ id: paper.id })}>Text laden</Button>}>
      {paper.wanted ? 'Die Website bittet um eine Pause zwischen zwei Abrufen. Der Server Ihrer Kanzlei holt den Text dann von selbst.' : (paper.error ?? 'Mit dem Text finden ihn auch die Suche und die Zitate.')}
    </Callout>
  )
}

export function Papers({ library, onAdd }: { library: LibraryData; onAdd: () => void }) {
  const [, navigate] = useLocation()
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Paper | null>(null)
  const [states, setStates] = useState(false)
  const { letters: feed, papers, mayChange } = library
  const load = api.legal.loadLetterFeed.useMutation({ success: ({ added }) => (added === 0 ? 'Nichts Neues' : added === 1 ? 'Ein neues Schreiben' : `${added} neue Schreiben`) })
  const save = api.legal.saveLetterFeed.useMutation({ onSuccess: (_, i) => i.bmf && load.mutate({}) })
  const fetch = useFetch()
  const remove = api.legal.removeLaw.useMutation({ success: 'Entfernt' })
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = papers.filter((p) => words.every((w) => `${p.abbr} ${p.title} ${p.issuer} ${p.fileNumber}`.toLowerCase().includes(w)))
  return (
    <>
      <Card>
        <Switch checked={feed.bmf} disabled={!mayChange || save.isPending} onChange={(bmf) => save.mutate({ bmf })} label="Neue Schreiben des Bundesministeriums der Finanzen" hint="Einmal am Tag liest der Server Ihrer Kanzlei die Liste des Ministeriums: Datum, Thema und Link. Den Text laden Sie bei Bedarf dazu." />
        {feed.bmf && (feed.checkedAt || feed.error) && <p className="mt-2 text-sm text-muted flex flex-wrap items-center gap-2">{feed.error ? <span className="text-bad">Zuletzt gescheitert: {feed.error}</span> : `Zuletzt nachgesehen am ${formatDate(feed.checkedAt!.slice(0, 10))}`}{mayChange && <Button size="sm" look="quiet" icon={RefreshCw} busy={load.isPending} onClick={() => load.mutate({})}>Jetzt nachsehen</Button>}</p>}
      </Card>
      {mayChange && <Card title="Landesrecht" actions={<Button size="sm" icon={Landmark} onClick={() => setStates(true)}>Landesrecht laden</Button>}><p className="text-muted">Kommunalabgaben, Kirchensteuer, Gemeindeordnung: Jedes Land hat sein eigenes Portal. Das Programm führt Sie hin und nimmt mehrere Gesetze auf einmal.</p></Card>}
      <Card flush title={papers.length > 8 ? 'Erlasse, Schreiben und Landesrecht' : undefined} actions={papers.length > 8 && <SearchInput value={filter} onChange={setFilter} placeholder="Thema oder Aktenzeichen" />}>
        <Table<Paper>
          rows={rows} rowKey={(p) => p.id} onRow={(p) => navigate(lawHref(p.slug))}
          empty={<Empty icon={FileText} title={papers.length ? 'Nichts mit diesen Wörtern' : 'Noch keine Erlasse und kein Landesrecht'} action={mayChange && !papers.length && <Button look="primary" icon={Plus} onClick={onAdd}>Text hinzufügen</Button>}>{!papers.length && (mayChange ? 'Laden Sie BMF-Schreiben, den Umsatzsteuer-Anwendungserlass, Verfügungen oder Landesgesetze als Datei oder über einen Link. Ein Zitat wie „BMF v. 15.10.2024, Rz. 12“ führt dann zur Stelle.' : 'Texte fügt hinzu, wer das Recht „Kanzleiorganisation“ zum Schreiben hat.')}</Empty>}
          columns={[
            { key: 'abbr', label: 'Text', render: (p) => <span className="block min-w-0 py-1"><span className="font-medium">{p.abbr}</span>{!p.loadedAt && <> <Badge tone={p.wanted ? 'warn' : 'plain'}>{p.wanted ? 'wird geholt' : 'nur Hinweis'}</Badge></>}{p.replacedBy && <> <Badge>ersetzt durch {p.replacedBy}</Badge></>}<span className="block text-sm text-muted">{p.title}</span>{p.error && <span className="block text-sm text-bad">{p.error}</span>}</span> },
            { key: 'kind', label: 'Art', width: 150, wide: true, value: (p) => kinds[p.kind as Kind], render: (p) => <span className="text-sm">{kinds[p.kind as Kind]}{p.versions > 1 && <span className="block text-muted">{p.versions} Fassungen</span>}</span> },
            { key: 'issued', label: 'Datum', width: 110, wide: true, render: (p) => formatDate(p.issued) },
            ...(mayChange ? [{ key: 'actions', label: '', sortable: false, width: 50, render: (p: Paper) => (
              <span className="flex justify-end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <Menu trigger={(t) => <Button {...t} size="sm" look="quiet" icon={EllipsisVertical} aria-label={`${p.abbr}: mehr`} />} items={[
                  { label: 'Angaben ändern', icon: Pencil, onSelect: () => setEditing(p) },
                  Boolean(p.url) && { label: p.loadedAt ? 'Neu laden' : 'Text laden', icon: RefreshCw, onSelect: () => fetch.mutate({ id: p.id }) },
                  { label: 'Entfernen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${p.abbr} entfernen?`, text: 'Der Text wird mit allen Fassungen gelöscht.', action: 'Entfernen' })) && remove.mutate({ id: p.id }) },
                ]} />
              </span>
            ) }] : []),
          ]}
        />
      </Card>
      {editing && <PaperForm paper={editing} onClose={() => setEditing(null)} />}
      {states && <StateLaws state={library.state} onClose={() => setStates(false)} />}
    </>
  )
}

/** Adds a text from a file or a link, or corrects what is known about one. What stays empty the server reads from the text. */
export function PaperForm({ paper, onClose }: { paper?: Pick<Paper, 'id' | 'kind' | 'abbr' | 'title' | 'issuer' | 'fileNumber' | 'issued' | 'replacedById'>; onClose: () => void }) {
  const [, navigate] = useLocation()
  const { data: library } = api.legal.library.use(paper ? {} : false)
  const [kind, setKind] = useState<Kind>((paper?.kind as Kind) ?? 'letter')
  const [way, setWay] = useState<'file' | 'link'>('file')
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState({ abbr: paper?.abbr ?? '', title: paper?.title ?? '', issuer: paper?.issuer ?? '', fileNumber: paper?.fileNumber ?? '', issued: paper?.issued ?? null, url: '', validFrom: null as string | null, validTo: null as string | null, replacedById: paper?.replacedById ?? null })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { abbr, title, issuer, fileNumber, issued } = form
  const facts = { abbr, title, issuer, fileNumber, issued }
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      if (paper) {
        await api.legal.savePaper.call({ id: paper.id, ...facts, replacedById: form.replacedById })
        toast('Gespeichert')
        return onClose()
      }
      if (way === 'file') {
        const { slug } = await upload<{ slug: string }>('/legal/papers', [file!], { kind, abbr, title, issuer, fileNumber, issued: issued ?? '', validFrom: form.validFrom ?? '', validTo: form.validTo ?? '' })
        navigate(lawHref(slug))
      } else {
        const { id, slug } = await api.legal.addPaperLink.call({ kind, ...facts, url: form.url })
        const r = await api.legal.loadPaper.call({ id })
        if (r.result === 'later') toast(r.text)
        navigate(lawHref(slug))
      }
      onClose()
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  const shown = ['abbr', 'issuer', 'issued', 'validFrom', 'validTo', 'url', 'replacedById']
  const ready = paper ? form.abbr.trim() : way === 'file' ? file : form.url.trim()
  return (
    <Dialog open size="lg" onClose={onClose} title={paper ? `Angaben: ${paper.abbr}` : 'Text hinzufügen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="paper" icon={paper ? undefined : way === 'file' ? Upload : Download} busy={busy} disabled={!ready}>{paper ? 'Speichern' : 'Hinzufügen'}</Button></>}>
      <Form id="paper" onSubmit={() => void send()} className="grid gap-4">
        {error && !shown.includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        {!paper && (
          <>
            <Segmented<Kind> label="Art" value={kind} onChange={setKind} items={(Object.entries(kinds) as [Kind, string][]).map(([value, label]) => ({ value, label }))} />
            <Segmented label="Herkunft" value={way} onChange={setWay} items={[{ value: 'file', label: 'Datei' }, { value: 'link', label: 'Link' }]} />
            {way === 'file' ? <DropZone accept=".pdf,.docx,.html,.htm,.txt,.xml,.zip" multiple={false} busy={busy} compact={Boolean(file)} onFiles={([f]) => setFile(f ?? null)}>{file?.name ?? 'PDF, Word, HTML oder Textdatei hierher ziehen oder auswählen'}</DropZone>
              : <Field label="Adresse" error={wrong('url')} hint="Der Server Ihrer Kanzlei holt den Text selbst, wenn die Website Programmen das erlaubt. Sonst speichern Sie ihn im Browser und laden die Datei hoch."><TextInput type="url" value={form.url} onChange={(url) => set({ url })} placeholder="https://" /></Field>}
            <p className="text-sm text-muted">{kind === 'letter' ? 'Leere Felder füllt das Programm aus dem Kopf des Schreibens.' : 'Zitiert wird mit dem Kurznamen, zum Beispiel „Abschn. 15.2a UStAE“ oder „§ 8 KAG NRW“.'}</p>
          </>
        )}
        <Fields>
          <Field label="Kurzname" error={wrong('abbr')} hint={kind === 'letter' ? 'Zum Beispiel GoBD; leer: „BMF v. 15.10.2024“' : undefined}><TextInput value={abbr} onChange={(v) => set({ abbr: v })} /></Field>
          <Field label="Herausgeber" error={wrong('issuer')}><TextInput value={issuer} onChange={(v) => set({ issuer: v })} placeholder={kind === 'state' ? 'Land' : 'BMF, OFD Frankfurt'} /></Field>
          <div className="sm:col-span-2"><Field label="Thema"><TextInput value={title} onChange={(v) => set({ title: v })} /></Field></div>
          <Field label="Aktenzeichen"><TextInput value={fileNumber} onChange={(v) => set({ fileNumber: v })} /></Field>
          <Field label="Datum" error={wrong('issued')}><DateInput value={issued} onChange={(v) => set({ issued: v })} /></Field>
          {!paper && way === 'file' && <><Field label="Gilt ab" error={wrong('validFrom')} hint={kind === 'letter' ? 'Leer: ab dem Datum des Schreibens' : undefined}><DateInput value={form.validFrom} onChange={(v) => set({ validFrom: v })} /></Field><Field label="Gilt bis" error={wrong('validTo')}><DateInput value={form.validTo} onChange={(v) => set({ validTo: v })} /></Field></>}
          {paper && <div className="sm:col-span-2"><Field label="Ersetzt durch" error={wrong('replacedById')} hint="Wer den Text beobachtet, bekommt eine Mitteilung"><Select value={form.replacedById ?? 0} onChange={(v) => set({ replacedById: v || null })} options={[{ value: 0, label: 'gilt noch' }, ...(library?.papers ?? []).filter((p) => p.id !== paper.id).map((p) => ({ value: p.id, label: `${p.abbr}: ${p.title.slice(0, 80)}` }))]} /></Field></div>}
        </Fields>
      </Form>
    </Dialog>
  )
}

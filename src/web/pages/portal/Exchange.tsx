import { useState } from 'react'
import { Download, Ellipsis, FolderClosed, FolderOpen, Plus, Undo2 } from 'lucide-react'
import { api, type Out, upload } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, cx, Dialog, DropZone, Empty, Field, Menu, Page, SearchInput, Select, Spinner, Table, TextInput, toast } from '../../kit/index.ts'
import { fileSize, portalFile, when } from './parts.tsx'

type Share = Out<'portal', 'shares'>['rows'][number]

/** Documents both sides put here for each other, in folders. */
export default function Exchange() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const data = api.portal.shares.use({ clientId: client.id })
  const [folder, setFolder] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [picking, setPicking] = useState(false)
  const [naming, setNaming] = useState(false)
  const unshare = api.portal.unshare.useMutation({ success: 'Zurückgenommen' })
  if (!data.data) return <Spinner />
  const folders = [...new Set([...data.data.folders, ...(folder ? [folder] : [])])]
  const all = data.data.rows
  const words = text.toLowerCase()
  const rows = all.filter((r) => (!folder || r.folder === folder) && `${r.name} ${r.title ?? ''} ${r.note ?? ''}`.toLowerCase().includes(words))
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      await upload(`/portal/${client.id}/upload`, files, { folder: folder ?? 'Sonstiges' })
      toast(files.length === 1 ? 'Hochgeladen' : `${files.length} Dateien hochgeladen`)
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  const mine = (r: Share) => r.side === (staff ? 'firm' : 'client')
  return (
    <Page title={staff ? 'Dokumente austauschen' : 'Dokumente'} hint={staff ? 'Was der Mandant hier sieht und was er geschickt hat. Rechnungen gehören in die Belege.' : 'Unterlagen von und für Ihre Kanzlei. Rechnungen laden Sie bitte unter „Belege“ hoch.'}
      actions={staff && <Button look="primary" icon={Plus} onClick={() => setPicking(true)}>Dokument bereitstellen</Button>}>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)] items-start">
        <nav aria-label="Ordner" className="max-lg:hidden grid gap-0.5">
          {[null, ...folders].map((f) => {
            const count = all.filter((r) => !f || r.folder === f).length
            const Icon = f === folder ? FolderOpen : FolderClosed
            return <button key={f ?? ''} type="button" aria-current={f === folder || undefined} onClick={() => setFolder(f)} className={cx('flex items-center gap-2.5 h-8 px-2.5 rounded-md text-left', f === folder ? 'bg-accent-soft text-accent font-medium' : 'hover:bg-hover')}><Icon size={16} strokeWidth={1.8} className={f === folder ? '' : 'text-muted'} /><span className="flex-1 truncate">{f ?? 'Alle Ordner'}</span><span className="text-sm text-faint">{count || ''}</span></button>
          })}
          <button type="button" onClick={() => setNaming(true)} className="flex items-center gap-2.5 h-8 px-2.5 rounded-md text-muted hover:bg-hover"><Plus size={16} />Neuer Ordner</button>
        </nav>
        <div className="grid gap-3 min-w-0">
          <div className="flex gap-2 lg:hidden"><Select aria-label="Ordner" value={folder ?? ''} onChange={(v) => setFolder(v || null)} options={[{ value: '', label: 'Alle Ordner' }, ...folders.map((f) => ({ value: f, label: f }))]} /></div>
          <DropZone compact busy={busy} onFiles={(f) => void send(f)}>{`Dateien in „${folder ?? 'Sonstiges'}“ hochladen`}</DropZone>
          {all.length > 8 && <SearchInput value={text} onChange={setText} />}
          <div className="bg-surface border border-line rounded-lg">
            <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => (window.open(portalFile(client.id, r.documentId), '_blank', 'noopener'), setTimeout(() => void data.refetch(), 1500))}
              empty={<Empty icon={FolderOpen} title="Hier liegt noch nichts">{staff ? 'Stellen Sie Auswertungen, Bescheide oder Briefe bereit. Der Mandant bekommt eine Mitteilung.' : 'Legen Sie Verträge und andere Unterlagen hier ab, wir bekommen Bescheid.'}</Empty>}
              columns={[
                { key: 'name', label: 'Dokument', value: (r) => r.title ?? r.name, render: (r) => <span className="block py-1.5"><span className={cx('block', !mine(r) && !r.seenAt && 'font-semibold')}>{r.title ?? r.name}</span><span className="block text-sm text-muted">{[!folder && r.folder, r.note, fileSize(r.size)].filter(Boolean).join(' · ')}</span></span> },
                { key: 'side', label: 'Von', width: 170, wide: true, value: (r) => r.by ?? '', render: (r) => <>{r.by} {!mine(r) && !r.seenAt && <Badge tone="accent">neu</Badge>}</> },
                { key: 'seenAt', label: 'Geöffnet', width: 120, wide: true, render: (r) => (r.seenAt ? when(r.seenAt) : <span className="text-faint">noch nicht</span>) },
                { key: 'createdAt', label: 'Datum', width: 100, render: (r) => when(r.createdAt) },
                { key: 'do', label: '', width: 48, render: (r) => <Menu trigger={(p) => <Button {...p} look="quiet" size="sm" icon={Ellipsis} aria-label="Aktionen" />} items={[{ label: 'Herunterladen', icon: Download, href: portalFile(client.id, r.documentId, true) }, (staff || (mine(r) && !r.seenAt)) && { label: staff ? 'Nicht mehr zeigen' : 'Zurücknehmen', icon: Undo2, onSelect: () => unshare.mutate({ clientId: client.id, id: r.id }) }]} /> },
              ]} />
          </div>
        </div>
      </div>
      {picking && <Pick onClose={() => setPicking(false)} folders={folders} />}
      {naming && <NewFolder onClose={() => setNaming(false)} onDone={(name) => (setNaming(false), setFolder(name))} />}
    </Page>
  )
}

function NewFolder({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <Dialog open size="sm" title="Neuer Ordner" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!name.trim()} onClick={() => onDone(name.trim())}>Ordner öffnen</Button></>}>
      <Field label="Name" hint="Der Ordner bleibt, sobald eine Datei darin liegt."><TextInput autoFocus maxLength={60} value={name} onChange={setName} /></Field>
    </Dialog>
  )
}

/** The firm picks something from the archive, so that it is not stored twice. */
function Pick({ onClose, folders }: { onClose: () => void; folders: string[] }) {
  const client = useClient()
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<number | null>(null)
  const [folder, setFolder] = useState('')
  const [note, setNote] = useState('')
  const list = api.portal.shareable.use({ clientId: client.id, text })
  const share = api.portal.shareDocument.useMutation({ success: 'Bereitgestellt, der Mandant bekommt eine Mitteilung', onSuccess: onClose })
  return (
    <Dialog open size="lg" title="Dokument bereitstellen" hint="Aus dem Archiv dieses Mandanten. Neue Dateien ziehen Sie einfach auf die Seite." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!chosen} busy={share.isPending} onClick={() => share.mutate({ clientId: client.id, documentId: chosen!, folder: folder || undefined, note: note || undefined })}>Bereitstellen</Button></>}>
      <div className="grid gap-3">
        <SearchInput value={text} onChange={setText} className="max-w-none!" placeholder="Name oder Partner" />
        <div className="border border-line rounded-lg"><Table height={300} rows={list.data} rowKey={(d) => d.id} current={chosen} onRow={(d) => setChosen(d.id)} empty={<Empty title="Nichts gefunden" />} columns={[{ key: 'name', label: 'Dokument', value: (d) => d.title ?? d.name }, { key: 'kindName', label: 'Art', width: 160, wide: true }, { key: 'date', label: 'Datum', type: 'date', width: 110 }]} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ordner"><Select value={folder} onChange={setFolder} options={[{ value: '', label: 'Passend zur Art' }, ...folders.map((f) => ({ value: f, label: f }))]} /></Field>
          <Field label="Hinweis für den Mandanten"><TextInput value={note} onChange={setNote} /></Field>
        </div>
      </div>
    </Dialog>
  )
}

import { useState } from 'react'
import { FilePlus2, Mail, Paperclip, Unlink } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { letterDrafts } from '~/core/legal/letters.ts'
import { api, documentUrl, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, Checkbox, confirm, Dialog, DropZone, Empty, Menu, SearchInput, Spinner, Table, toast } from '../../kit/index.ts'
import { Dictations } from './Dictations.tsx'
import { LetterSheet } from './Letter.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { Messages } from './Messages.tsx'

type Paper = MatterData['documents'][number]
const size = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

export function MatterPapers({ matter, mayWrite }: TabProps) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [letter, setLetter] = useState<string | null>(null)
  const mayRead = useCan('belege:read')
  const unlink = api.legal.unlinkDocument.useMutation({ success: 'Aus der Akte genommen' })
  const add = async (files: File[]) => {
    setBusy(true)
    await upload(`/legal/matters/${matter.id}/documents`, files).then(() => toast(files.length === 1 ? 'Dokument abgelegt' : `${files.length} Dokumente abgelegt`), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <>
      <Card title="Dokumente" flush actions={mayWrite && <>{mayRead && <Button size="sm" icon={Paperclip} onClick={() => setOpen(true)}>Aus Belegen</Button>}<Menu trigger={(p) => <Button {...p} size="sm" look="primary" icon={Mail}>Schreiben</Button>} items={[...Object.entries(letterDrafts).map(([key, d]) => ({ label: d.label, onSelect: () => setLetter(key) })), { label: 'Leeres Schreiben', onSelect: () => setLetter('') }]} /></>}>
        <Table<Paper>
          rows={matter.documents} rowKey={(d) => d.id} onRow={(d) => window.open(documentUrl(matter.clientId, d.id), '_blank')} empty={<Empty title="Noch keine Dokumente">Schriftsätze, Bescheide und Verträge dieser Akte liegen hier. Der Mandant sieht sie nicht.</Empty>}
          columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'title', label: 'Dokument', value: (d) => d.title ?? d.name, render: (d) => <span className="font-medium">{d.title ?? d.name}</span> }, { key: 'size', label: 'Größe', wide: true, width: 90, render: (d) => <span className="text-muted">{size(d.size)}</span> },
            { key: 'unlink', label: '', width: 44, sortable: false, render: (d) => mayWrite && <Button size="sm" look="quiet" icon={Unlink} aria-label={`${d.title ?? d.name} aus der Akte nehmen`} onClick={async (e) => (e.stopPropagation(), (await confirm({ title: 'Aus der Akte nehmen?', text: 'Das Dokument selbst bleibt beim Mandanten gespeichert.', action: 'Herausnehmen' })) && unlink.mutate({ matterId: matter.id, id: d.id }))} /> }]}
        />
        {mayWrite && <div className="p-4"><DropZone compact busy={busy} onFiles={(f) => void add(f)}>Dateien hierher ziehen oder wählen</DropZone></div>}
      </Card>
      <Dictations matter={matter} mayWrite={mayWrite} />
      <Messages matter={matter} mayWrite={mayWrite} />
      {open && <LinkDialog matter={matter} onClose={() => setOpen(false)} />}
      {letter !== null && <LetterSheet matter={matter} kind={letter} onClose={() => setLetter(null)} />}
    </>
  )
}

function LinkDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<number[]>([])
  const { data, error } = api.legal.clientPapers.use({ matterId: matter.id, search })
  const add = api.legal.linkDocuments.useMutation({ success: 'In die Akte gelegt', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title={`Belege von ${matter.clientName}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" icon={FilePlus2} busy={add.isPending} disabled={!chosen.length} onClick={() => add.mutate({ matterId: matter.id, ids: chosen })}>{chosen.length > 1 ? `${chosen.length} Dokumente übernehmen` : 'Übernehmen'}</Button></>}>
      <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Absender" className="mb-3" />
      {error ? <Empty title={error.message} /> : !data ? <Spinner /> : data.length === 0 ? <Empty title="Nichts gefunden" /> : <ul className="max-h-[50dvh] overflow-y-auto">{data.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 border-b border-line last:border-0"><Checkbox checked={chosen.includes(d.id)} onChange={(on) => setChosen(on ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))} label={d.title ?? d.name} /><span className="text-sm text-muted">{formatDate(d.date)}</span></li>)}</ul>}
    </Dialog>
  )
}

import { useState } from 'react'
import type { DocumentKind } from '~/server/modules/files/service.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Fields, Form, Select, Switch, TextInput } from '../../kit/index.ts'
import { kinds } from './parts.tsx'
import { UploadBox } from './upload.tsx'

const FolderInput = ({ value, onChange, folders }: { value: string; onChange: (folder: string) => void; folders: string[] }) => (
  <>
    <TextInput value={value} onChange={onChange} list="document-folders" maxLength={80} placeholder="zum Beispiel Verträge" />
    <datalist id="document-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
  </>
)

export function UploadDialog({ filter, folders, onClose }: { filter: { kind?: DocumentKind; folder?: string; tag?: string; typeId?: number }; folders: string[]; onClose: () => void }) {
  const [kind, setKind] = useState<DocumentKind | ''>(filter.kind ?? '')
  const [typeId, setTypeId] = useState<number | null>(filter.typeId ?? null)
  const [folder, setFolder] = useState(filter.folder ?? '')
  const [tags, setTags] = useState(filter.tag ?? '')
  const [internal, setInternal] = useState(false)
  const { data: types } = api.documents.documentTypes.use()
  const type = types?.find((t) => t.id === typeId)
  const given = type ? type.kind : kind
  return (
    <Dialog open onClose={onClose} title="Dokumente ablegen" hint="Für Belege, die gebucht werden sollen, nehmen Sie den Eingang unter „Belege“.">
      <div className="flex flex-col gap-4">
        <Fields>
          {Boolean(types?.length) && <Field label="Eigene Art" className="sm:col-span-2"><Select value={typeId} empty="Keine" options={types!.map((t) => ({ value: t.id, label: t.name }))} onChange={(id: number | '') => setTypeId(id || null)} /></Field>}
          {!type && <Field label="Art"><Select value={kind} empty="Selbst erkennen" options={kinds} onChange={setKind} /></Field>}
          <Field label="Ordner" className={type && 'sm:col-span-2'}><FolderInput value={folder} onChange={setFolder} folders={folders} /></Field>
        </Fields>
        <Field label="Schlagworte" hint="Mit Komma getrennt"><TextInput value={tags} onChange={setTags} /></Field>
        <Switch checked={internal} onChange={setInternal} label="Nur für die Kanzlei" hint="Bleibt auch dann verborgen, wenn die Art sonst für den Mandanten sichtbar ist." />
        <UploadBox fields={{ target: 'archive', ...(given && { kind: given }), ...(typeId && { typeId: String(typeId) }), ...(folder.trim() && { folder: folder.trim() }), tags, internal: internal ? '1' : '0' }} onDone={(r) => r.taken.length > 0 && onClose()}>Dateien hierher ziehen oder auswählen</UploadBox>
      </div>
    </Dialog>
  )
}

export function SortDialog({ ids, folders, onClose, onDone }: { ids: number[]; folders: string[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [kind, setKind] = useState<DocumentKind | ''>('')
  const [folder, setFolder] = useState('')
  const [tags, setTags] = useState('')
  const sort = api.documents.sort.useMutation({ success: 'Einsortiert', onSuccess: () => (onClose(), onDone()) })
  const addTags = tags.split(',').map((t) => t.trim()).filter(Boolean)
  return (
    <Dialog open size="sm" onClose={onClose} title={ids.length === 1 ? 'Dokument einsortieren' : `${ids.length} Dokumente einsortieren`} hint="Was leer bleibt, ändert sich nicht."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={sort.isPending} disabled={!kind && !folder.trim() && addTags.length === 0} type="submit" form="sort-documents">Einsortieren</Button></>}>
      <Form id="sort-documents" className="flex flex-col gap-4" onSubmit={() => sort.mutate({ clientId: client.id, ids, kind: kind || undefined, folder: folder.trim() || undefined, addTags: addTags.length ? addTags : undefined })}>
        <Field label="Ordner"><FolderInput value={folder} onChange={setFolder} folders={folders} /></Field>
        <Field label="Art"><Select value={kind} empty="Unverändert" options={kinds} onChange={setKind} /></Field>
        <Field label="Schlagworte dazu" hint="Mit Komma getrennt"><TextInput value={tags} onChange={setTags} /></Field>
      </Form>
    </Dialog>
  )
}

export function RenameDialog({ from, onClose, onDone }: { from: string; onClose: () => void; onDone: (folder: string) => void }) {
  const client = useClient()
  const [to, setTo] = useState(from)
  const rename = api.documents.renameFolder.useMutation({ success: 'Ordner umbenannt', onSuccess: () => (onDone(to.trim()), onClose()) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Ordner umbenennen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="rename-folder" busy={rename.isPending}>Umbenennen</Button></>}>
      <Form id="rename-folder" onSubmit={() => rename.mutate({ clientId: client.id, from, to })}><Field label="Name" hint="Leer: Die Dokumente liegen danach in keinem Ordner."><TextInput value={to} onChange={setTo} maxLength={80} /></Field></Form>
    </Dialog>
  )
}

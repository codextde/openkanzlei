import { useState } from 'react'
import { X } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, DropZone, SearchInput, toast } from '../../kit/index.ts'
import type { Editor } from './useReturn.ts'

/** Receipts behind one figure: those attached, a drop zone, and the documents that are already here. */
export function FieldDocuments({ editor, path, title, onClose }: { editor: Editor; path: string; title: string; onClose: () => void }) {
  const client = useClient()
  const { data, locked } = editor
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const found = api.taxes.documents.use(locked ? false : { clientId: client.id, search: search || undefined })
  const attach = api.taxes.attach.useMutation()
  const attached = data.documents.filter((d) => d.path === path)
  const send = async (files: File[]) => {
    setBusy(true)
    await upload(`taxes/${client.id}/${data.id}/upload`, files, { path, title }).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  const others = (found.data ?? []).filter((d) => !attached.some((a) => a.id === d.id))
  return (
    <Dialog open onClose={onClose} title={title} hint="Belege zu diesem Wert">
      <div className="grid gap-4">
        {attached.length > 0 && (
          <ul className="grid gap-1">
            {attached.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 rounded-md bg-sunken pl-3 pr-1 py-1">
                <a className="truncate text-accent font-medium" href={documentUrl(client.id, d.id)} target="_blank" rel="noreferrer">{d.title ?? d.name}</a>
                {!locked && <Button look="quiet" size="sm" icon={X} aria-label="Vom Wert lösen" onClick={() => attach.mutate({ clientId: client.id, id: data.id, path, documentId: d.id, on: false })} />}
              </li>
            ))}
          </ul>
        )}
        {!locked && (
          <>
            <DropZone compact busy={busy} onFiles={(files) => void send(files)} />
            <SearchInput value={search} onChange={setSearch} placeholder="Vorhandene Dokumente" className="max-w-none" />
            <ul className="grid max-h-64 overflow-y-auto">
              {others.map((d) => (
                <li key={d.id}>
                  <button type="button" className="flex w-full items-baseline justify-between gap-3 px-2 py-1.5 rounded-md text-left hover:bg-hover" onClick={() => attach.mutate({ clientId: client.id, id: data.id, path, documentId: d.id, on: true })}>
                    <span className="truncate">{d.title ?? d.name}</span>
                    <span className="shrink-0 text-sm text-faint">{d.kindName}{d.date && `, ${formatDate(d.date)}`}</span>
                  </button>
                </li>
              ))}
              {found.data && others.length === 0 && <li className="px-2 py-1.5 text-muted">Nichts gefunden.</li>}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  )
}

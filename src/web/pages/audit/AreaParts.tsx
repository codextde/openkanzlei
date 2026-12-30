import { useState } from 'react'
import { FileText, PenLine, X } from 'lucide-react'
import { api, documentUrl, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, confirm, DropZone, toast } from '../../kit/index.ts'
import { dayOf } from '../exchange/shared.tsx'
import type { FileData } from './AuditPage.tsx'

type Area = FileData['positions'][number]

/** Files that prove the work in this area; only the firm sees them. */
export function Papers({ fileId, area, edit }: { fileId: number; area: Area; edit: boolean }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const remove = api.audit.removePaper.useMutation({ success: 'Von den Arbeitspapieren gelöst. Die Datei bleibt bei den Dokumenten.' })
  const open = edit && !area.signs.preparer
  const send = async (files: File[]) => {
    setBusy(true)
    await upload(`audit/${client.id}/papers/${fileId}`, files, { position: area.key }).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  if (!open && !area.papers.length) return null
  return (
    <div className="grid gap-2 mt-4">
      {area.papers.length > 0 && (
        <ul className="grid gap-1">
          {area.papers.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              <FileText size={15} className="shrink-0 text-muted" />
              <a className="min-w-0 truncate text-accent hover:underline" href={documentUrl(client.id, p.documentId)} target="_blank" rel="noreferrer">{p.name}</a>
              <span className="text-muted shrink-0">{dayOf(p.at)}</span>
              {open && <Button look="quiet" size="sm" icon={X} className="ml-auto" aria-label={`${p.name} lösen`} onClick={() => remove.mutate({ clientId: client.id, id: p.id })} />}
            </li>
          ))}
        </ul>
      )}
      {open && <DropZone compact busy={busy} onFiles={(files) => void send(files)}>Nachweise anhängen</DropZone>}
    </div>
  )
}

/** Who did the area and who looked it through. Signed areas are closed. */
export function SignOff({ fileId, area, edit }: { fileId: number; area: Area; edit: boolean }) {
  const client = useClient()
  const sign = api.audit.sign.useMutation({ success: 'Abgezeichnet' })
  const unsign = api.audit.unsign.useMutation()
  const { preparer, reviewer } = area.signs
  const ready = area.steps.every((s) => s.state !== 'open')
  const input = { clientId: client.id, fileId, position: area.key }
  const back = async () => {
    if (await confirm({ title: 'Unterschrift zurücknehmen?', text: `Der Bereich ist danach wieder offen${reviewer ? ', auch die Durchsicht fällt weg' : ''}. Das Protokoll hält es fest.`, action: 'Zurücknehmen' })) unsign.mutate({ ...input, role: 'preparer' })
  }
  if (!edit && !preparer) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-4 pt-3 border-t border-line text-sm">
      <span>{preparer ? <>Bearbeitet: {preparer.name}, {dayOf(preparer.at)}</> : <span className="text-muted">{ready ? 'Alle Schritte sind fertig.' : 'Abzeichnen geht, wenn alle Schritte fertig sind.'}</span>}</span>
      {reviewer && <span>Durchgesehen: {reviewer.name}, {dayOf(reviewer.at)}</span>}
      {edit && (
        <span className="ml-auto flex gap-2">
          {preparer && <Button size="sm" look="quiet" onClick={() => void back()}>Zurücknehmen</Button>}
          {!reviewer && <Button size="sm" icon={PenLine} disabled={!ready} busy={sign.isPending} onClick={() => sign.mutate({ ...input, role: preparer ? 'reviewer' : 'preparer' })}>{preparer ? 'Durchsicht abzeichnen' : 'Abzeichnen'}</Button>}
        </span>
      )}
    </div>
  )
}

import { type ReactNode, useRef, useState } from 'react'
import { FileText, Paperclip, X } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { Badge, Button, cx, toast } from '../../kit/index.ts'
import { lighter } from '../documents/upload.tsx'

const berlin = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
/** "14:05" today, otherwise "12.03.2026"; with the time when `full`. */
export function when(iso: string | null | undefined, full = false): string {
  if (!iso) return ''
  const [day, time] = berlin(iso).split(' ') as [string, string]
  if (full) return `${formatDate(day)}, ${time} Uhr`
  return day === today() ? time : formatDate(day)
}

/** Files of the portal have their own address: only what was put there for this person opens. */
export const portalFile = (clientId: number, id: number, download = false) => `/api/portal/${clientId}/files/${id}${download ? '?download=1' : ''}`

export const fileSize = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('de-DE')} KB` : bytes < 1e9 ? `${(bytes / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${(bytes / 1e9).toLocaleString('de-DE', { maximumFractionDigits: bytes < 1e11 ? 1 : 0 })} GB`)

/** "bis 14.01.2027", red when the day has passed. */
export const Due = ({ date }: { date: string | null }) => date && <span className={cx('text-sm whitespace-nowrap', date < today() ? 'text-bad' : 'text-muted')}>{date < today() ? 'seit' : 'bis'} {formatDate(date)}</span>

export const FileLink = ({ clientId, id, name, note }: { clientId: number; id: number; name: string; note?: string }) => (
  <a href={portalFile(clientId, id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 max-w-full px-2.5 min-h-8 pointer-coarse:min-h-10 rounded-md border border-line bg-surface hover:border-line-strong">
    <FileText size={15} strokeWidth={1.8} className="text-muted shrink-0" />
    <span className="truncate">{name}</span>
    {note && <span className="text-sm text-faint whitespace-nowrap">{note}</span>}
  </a>
)

export interface Attached {
  id: number
  name: string
}
/** Button that uploads right away and collects the files until the form is sent. */
export function Attach({ clientId, files, onChange, label = 'Datei anhängen', accept, single }: { clientId: number; files: Attached[]; onChange: (files: Attached[]) => void; label?: string; accept?: string; single?: boolean }) {
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const drop = api.portal.dropUpload.useMutation()
  const take = async (list: FileList) => {
    const chosen = [...list]
    setBusy(true)
    try {
      const { files: added } = await upload<{ files: Attached[] }>(`/portal/${clientId}/upload`, await Promise.all(chosen.map(lighter)))
      onChange(single ? added.slice(0, 1) : [...files, ...added])
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      <Button size="sm" icon={Paperclip} busy={busy} onClick={() => input.current?.click()}>{label}</Button>
      {files.map((f) => (
        <span key={f.id} className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-md bg-sunken max-w-full">
          <span className="truncate">{f.name}</span>
          <button type="button" aria-label={`${f.name} entfernen`} className="p-1 text-muted hover:text-text" onClick={() => (drop.mutate({ clientId, id: f.id }), onChange(files.filter((x) => x.id !== f.id)))}><X size={14} /></button>
        </span>
      ))}
      <input ref={input} type="file" hidden multiple={!single} accept={accept} onChange={(e) => (e.target.files?.length && void take(e.target.files), (e.target.value = ''))} />
    </div>
  )
}

export type ApprovalStatus = Out<'portal', 'approvals'>[number]['status']
const states: Record<ApprovalStatus, [ReactNode, 'accent' | 'good' | 'bad' | 'plain']> = { open: ['wartet', 'accent'], approved: ['freigegeben', 'good'], rejected: ['abgelehnt', 'bad'], withdrawn: ['zurückgezogen', 'plain'] }
export const ApprovalBadge = ({ status }: { status: ApprovalStatus }) => <Badge tone={states[status][1]}>{states[status][0]}</Badge>

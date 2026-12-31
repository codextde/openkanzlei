import { type ReactNode, useState } from 'react'
import { ChevronRight, FileDown, Trash2 } from 'lucide-react'
import states from '~/core/tax/deductions/states.json'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, Field, Select, Sheet, TextInput } from '../../kit/index.ts'
import { when } from '../taxes/shared.tsx'
import type { ReportData, ReportKind } from '~/server/modules/reliefs/dutyReports.ts'

const names: Record<string, string> = { DE: 'Deutschland', ...states }
export const stateName = (code: string) => names[code] ?? code
const all = Object.entries(names).map(([value, label]) => ({ value, label, note: value }))
export const newId = () => crypto.randomUUID().slice(0, 8)

/** Reports are prepared by the firm; the client only sees the result of the check. */
export const useMayWrite = () => useCan('steuern:write') && useMe().kind === 'staff'
export type Report = Out<'reliefs', 'dutyReport'>
export function useReport<K extends ReportKind>(kind: K, year: number, id: number | null = null) {
  const client = useClient()
  const { data: report, error } = api.reliefs.dutyReport.use({ clientId: client.id, kind, year, id })
  const mutation = api.reliefs.saveDutyReport.useMutation({ success: 'Gespeichert' })
  const save = (data: ReportData[K], done?: (id: number) => void) => mutation.mutate({ clientId: client.id, kind, year, id: report!.id, version: report!.version, data }, { onSuccess: (r) => done?.(r.id) })
  return { report, error, data: report?.data as ReportData[K] | undefined, save, busy: mutation.isPending }
}
/** Props of the page of one report. */
export interface View {
  year: number
  mayWrite: boolean
}

export const State = ({ label, value, onChange, hint, only }: { label: ReactNode; value: string; onChange: (value: string) => void; hint?: ReactNode; only?: string[] }) => (
  <Field label={label} hint={hint}><Combobox value={value} onChange={onChange} options={only ? all.filter((o) => only.includes(o.value)) : all} placeholder="Land suchen" /></Field>
)
export const Text = ({ label, value, onChange, hint, placeholder }: { label: ReactNode; value: string; onChange: (value: string) => void; hint?: ReactNode; placeholder?: string }) => <Field label={label} hint={hint}><TextInput value={value} onChange={onChange} placeholder={placeholder} /></Field>
export const Choice = <T extends string>({ label, value, onChange, options, hint }: { label: ReactNode; value: T; onChange: (value: T) => void; options: Record<string, string>; hint?: ReactNode }) => <Field label={label} hint={hint}><Select<T> value={value} onChange={onChange} options={options} /></Field>

/** Several states by their two letters. */
export function Codes({ label, value, onChange, example = 'DE, FR' }: { label: ReactNode; value: string[]; onChange: (value: string[]) => void; example?: string }) {
  const [text, setText] = useState(value.join(', '))
  const read = (typed: string) => (setText(typed), onChange([...new Set(typed.toUpperCase().split(/[^A-Z]+/).filter((c) => c in names))]))
  return <Field label={label} hint={value.length ? value.map(stateName).join(', ') : `Kürzel mit zwei Buchstaben, zum Beispiel ${example}`}><TextInput value={text} onChange={read} /></Field>
}

/** Edits a copy and hands it back with one press. */
export function Editor<T>({ start, title, hint, size = 'lg', busy, onSave, onRemove, onClose, children }: { start: T; title: string; hint?: string; size?: 'md' | 'lg'; busy: boolean; onSave?: (value: T) => void; onRemove?: () => void; onClose: () => void; children: (value: T, set: (change: Partial<T>) => void) => ReactNode }) {
  const [value, setValue] = useState(start)
  return (
    <Sheet open size={size} onClose={onClose} title={title} hint={hint} footer={onSave && <>
      {onRemove && <span className="mr-auto"><Button look="quiet" icon={Trash2} onClick={onRemove}>Entfernen</Button></span>}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} onClick={() => onSave(value)}>Übernehmen</Button>
    </>}>
      <div className="grid gap-5">{children(value, (change) => setValue({ ...value, ...change }))}</div>
    </Sheet>
  )
}
export const Group = ({ title, children }: { title: ReactNode; children: ReactNode }) => <section className="grid gap-3.5"><h3 className="font-semibold">{title}</h3>{children}</section>

export const Line = ({ title, sub, value, onClick }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; onClick: () => void }) => (
  <li className="border-t border-line first:border-t-0">
    <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span>{sub && <span className="block text-sm text-muted">{sub}</span>}</span>
      <span className="text-right tabular-nums">{value}</span>
      <ChevronRight size={16} className="text-faint shrink-0" />
    </button>
  </li>
)
export const Missing = ({ items }: { items: string[] }) => items.length > 0 && (
  <Callout tone="warn" title="Es fehlt noch">{items.length > 1 ? <ul className="list-disc pl-4">{items.slice(0, 8).map((m) => <li key={m}>{m}</li>)}{items.length > 8 && <li>und {items.length - 8} weitere</li>}</ul> : items[0]}</Callout>
)

/** Files for the portal of the BZSt; each later one reports only what changed. */
export function Files({ report, kind, ready, mayWrite, children }: { report: Report; kind: 'cbcr' | 'dac6' | 'mintax' | 'platform'; ready: boolean; mayWrite: boolean; children: ReactNode }) {
  const client = useClient()
  const make = api.reliefs.makeDutyFile.useMutation({ success: 'Datei erstellt', onSuccess: ({ id }) => window.location.assign(fileUrl(`reliefs/${client.id}/duty-files/${id}`)) })
  const drop = api.reliefs.dropDutyFile.useMutation({ success: 'Datei verworfen' })
  const button = mayWrite && <Button size="sm" look="primary" icon={FileDown} disabled={!ready || !report.id} busy={make.isPending} onClick={() => make.mutate({ clientId: client.id, kind, id: report.id! })}>{report.next === 'more' ? 'Ergänzung erstellen' : report.files.length && kind !== 'dac6' && report.next !== 'first' ? 'Berichtigung erstellen' : 'Datei erstellen'}</Button>
  return (
    <Card flush={report.files.length > 0} title="Datei für das BZSt" actions={button}>
      {report.files.length === 0 ? <p className="text-muted">{children}</p> : (
        <ul>
          {report.files.map((f, n) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 border-t border-line first:border-t-0">
              <span className="min-w-0 flex-1 basis-56"><span className="block font-medium break-all">{f.name}</span><span className="block text-sm text-muted">{when(f.createdAt)}</span></span>
              {n === 0 && <Badge tone="accent">Zuletzt</Badge>}
              <Button size="sm" icon={FileDown} href={fileUrl(`reliefs/${client.id}/duty-files/${f.id}`)}>Laden</Button>
              {mayWrite && n === 0 && <Button size="sm" look="quiet" icon={Trash2} aria-label="Verwerfen" title="Verwerfen" onClick={() => void confirm({ title: 'Datei verwerfen?', text: 'Nur richtig, wenn das BZSt sie nicht angenommen hat. Sonst passen die nächsten Dateien nicht mehr zu dem, was dort liegt.', action: 'Verwerfen', danger: true }).then((yes) => yes && drop.mutate({ clientId: client.id, id: f.id }))} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

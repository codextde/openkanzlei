import { type ReactNode, useEffect, useState } from 'react'
import type { Severity } from '~/core/audit/checks.ts'
import type { Out } from '../../api.ts'
import { Badge, Empty, Sheet, Table, TextArea, TextInput } from '../../kit/index.ts'
import { EntrySheet } from '../booking/EntrySheet.tsx'

export const count = (n: number, one: string, many: string): string => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`
export const percent = (value: number, digits = 1): string => `${value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`

const weights = { high: ['bad', 'Hoch'], medium: ['warn', 'Mittel'], low: ['plain', 'Gering'] } as const
export const Weight = ({ value }: { value: Severity }) => <Badge tone={weights[value][0]}>{weights[value][1]}</Badge>

type Line = Out<'audit', 'findingLines'>[number]
/** Bookings behind a finding or a digit; a click opens the booking itself, unless they come from another program. */
export function Lines({ rows, height, foreign }: { rows: Line[] | undefined; height?: number; foreign?: boolean }) {
  const [entry, setEntry] = useState<number | null>(null)
  return (
    <>
      <Table rows={rows} rowKey={(r) => r.id} height={height} onRow={foreign ? undefined : (r) => setEntry(r.id)} empty={<Empty title="Keine einzelne Buchung" />} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 92 },
        { key: 'text', label: 'Buchung', render: (r) => <TwoLines top={r.text || <span className="text-faint">Ohne Text</span>}>{r.debitName || r.debit} an {r.creditName || r.credit}</TwoLines> },
        { key: 'doc1', label: 'Beleg', width: 100, wide: true },
        { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
      ]} />
      {entry !== null && <EntrySheet id={entry} onClose={() => setEntry(null)} />}
    </>
  )
}
export const LinesSheet = ({ title, hint, rows, foreign, onClose }: { title: string; hint?: string; rows: Line[] | undefined; foreign?: boolean; onClose: () => void }) => (
  <Sheet open onClose={onClose} size="lg" title={title} hint={hint}><div className="-mx-5 border-t border-line"><Lines rows={rows} foreign={foreign} /></div></Sheet>
)

/** A line and a quieter one below it, for table cells. */
export const TwoLines = ({ top, children }: { top: ReactNode; children: ReactNode }) => <div className="py-1"><div>{top}</div><div className="text-sm text-muted">{children}</div></div>

/** Text that saves itself when the field is left. */
export function Saved({ value, onSave, long, ...rest }: { value: string; onSave: (value: string) => void; long?: number; placeholder?: string; disabled?: boolean; 'aria-label'?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const field = { ...rest, value: draft, onChange: setDraft, onBlur: () => draft.trim() !== value && onSave(draft.trim()) }
  return long ? <TextArea rows={long} {...field} /> : <TextInput {...field} />
}

interface LateField<T> {
  value: T
  onChange: (value: T) => void
  onBlur: () => void
}
/** Numbers and dates that save when the field is left, not with every key. `required`: an empty field goes back to the old value. */
export function Late<T>({ value, onSave, required, children }: { value: T; onSave: (value: T) => void; required?: boolean; children: (field: LateField<T>) => ReactNode }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return children({ value: draft, onChange: setDraft, onBlur: () => (required && draft === null ? setDraft(value) : draft !== value && onSave(draft)) })
}

import { Check, Lock } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import type { Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, cx, TextInput } from '../../kit/index.ts'

/** Client and fiscal year of the page, as the calls want them. */
export function useYear() {
  const client = useClient()
  const { year } = usePeriod()
  const may = useCan('abschluss:write')
  return { client, year, key: { clientId: client.id, fiscalYearId: year.id }, open: year.status === 'open', may: may && year.status === 'open', mayWork: may, books: client.profitMethod === 'bilanz' }
}

export const ClosedBadge = () => <Badge><Lock size={11} className="mr-1" />abgeschlossen</Badge>

type HelperState = Out<'closing', 'helpers'>[number]['state']
const states: Record<HelperState, { tone: 'plain' | 'good' | 'warn' | 'accent'; label: string }> = {
  none: { tone: 'plain', label: 'entfällt' }, open: { tone: 'warn', label: 'offen' }, changed: { tone: 'warn', label: 'geändert' }, booked: { tone: 'good', label: 'gebucht' },
}
export const StateBadge = ({ state }: { state: HelperState }) => <Badge tone={states[state].tone}>{states[state].label}</Badge>

/** Round tick for a step or a check. */
export const Tick = ({ state, onClick, label }: { state: 'open' | 'progress' | 'done' | 'none'; onClick?: () => void; label: string }) => (
  <button type="button" tabIndex={-1} aria-label={label} title={label} disabled={!onClick} onClick={(e) => (e.stopPropagation(), onClick?.())}
    className={cx('w-[18px] h-[18px] rounded-full border flex items-center justify-center shrink-0', state === 'done' ? 'bg-good border-good text-surface' : state === 'progress' ? 'border-accent' : state === 'none' ? 'border-line' : 'border-line-strong enabled:hover:border-accent')}>
    {state === 'done' ? <Check size={12} strokeWidth={3} /> : state === 'progress' ? <span className="w-2 h-2 rounded-full bg-accent" /> : state === 'none' ? <span className="w-2 h-px bg-line-strong" /> : null}
  </button>
)

/** Text that is saved when the field is left. */
export function SavedText({ value, onSave, ...rest }: { value: string; onSave: (value: string) => void; 'aria-label': string; placeholder?: string; disabled?: boolean; className?: string; maxLength?: number }) {
  const [text, setText] = useState(value)
  const [known, setKnown] = useState(value)
  if (known !== value) (setKnown(value), setText(value))
  return <TextInput {...rest} value={text} onChange={setText} onBlur={() => text !== value && onSave(text)} />
}

/** "MA, 14.03.2026": who did it and when. */
export const Mark = ({ name, at }: { name: string | null; at: string | null }) => (name ? <span className="text-muted whitespace-nowrap">{name}{at ? `, ${formatDate(at.slice(0, 10))}` : ''}</span> : null)

export const Hint = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted max-w-[80ch]">{children}</p>
export const Law = ({ children }: { children: ReactNode }) => <span className="text-sm text-faint">{children}</span>


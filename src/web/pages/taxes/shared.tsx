import type { ReactNode } from 'react'
import { useSearchParams } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { type AssessmentStatus, assessmentStates, type ReturnStatus, returnStates } from '~/server/modules/taxes/states.ts'
import { Badge, cx } from '../../kit/index.ts'

const tones = { open: 'plain', requested: 'warn', complete: 'accent', working: 'accent', review: 'accent', client: 'warn', filed: 'good', assessed: 'good' } as const satisfies Record<ReturnStatus, string>
export const StatusBadge = ({ status, approval }: { status: ReturnStatus | null; approval?: string | null }) =>
  status === null ? <span className="text-faint">Nicht angelegt</span> : status === 'client' && approval === 'approved' ? <Badge tone="good">Freigegeben</Badge> : <Badge tone={tones[status]}>{returnStates[status]}</Badge>

const assessmentTones = { open: 'warn', accepted: 'good', objection: 'accent', decided: 'plain' } as const satisfies Record<AssessmentStatus, string>
export const AssessmentBadge = ({ status }: { status: AssessmentStatus }) => <Badge tone={assessmentTones[status]}>{assessmentStates[status]}</Badge>

/** What the tax office asks for or gives back, in words. */
export function Balance({ cents }: { cents: number | null }) {
  if (cents === null) return null
  if (cents === 0) return <span className="text-muted">Ausgeglichen</span>
  return <span className={cx('whitespace-nowrap', cents < 0 && 'text-good')}>{cents > 0 ? 'Nachzahlung ' : 'Erstattung '}{formatEuro(Math.abs(cents))}</span>
}

export function useParam<T extends string>(name: string, fallback: T): [T, (value: T) => void] {
  const [params, setParams] = useSearchParams()
  return [(params.get(name) as T | null) ?? fallback, (value) => setParams((old) => (value === fallback ? old.delete(name) : old.set(name, value), old), { replace: true })]
}

export const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Label left, amount right; sums carry a line above. */
export const SumRow = ({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) => (
  <div className={cx('flex justify-between gap-4 py-1', strong && 'font-semibold border-t border-line mt-1 pt-2')}>
    <span className={cx('min-w-0', !strong && 'text-muted')}>{label}</span>
    <span className="tabular-nums whitespace-nowrap">{children}</span>
  </div>
)

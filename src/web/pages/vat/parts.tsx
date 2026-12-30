import { type ReactNode, useEffect, useRef } from 'react'
import { formatMonth, today } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { parsePeriod, periodAt, periodRange, type Rhythm } from '~/core/vat/periods.ts'
import type { PeriodState } from '~/server/modules/vat/returns.ts'
import { api } from '../../api.ts'
import { usePeriod } from '../../context.tsx'
import { Badge, cx } from '../../kit/index.ts'
import { useShown } from '../../lib/shown.ts'
import { chooseItem } from './choose.ts'

export const stateNames: Record<PeriodState, string> = { open: 'läuft noch', ready: 'bereit', prepared: 'vorbereitet', unclear: 'ungeklärt', filed: 'abgegeben', corrected: 'berichtigt', changed: 'geändert', none: 'entfällt' }
const tones = { open: 'plain', ready: 'accent', prepared: 'accent', unclear: 'warn', filed: 'good', corrected: 'good', changed: 'warn', none: 'plain' } as const
const dots: Record<PeriodState | 'late', string> = { open: 'bg-line-strong', ready: 'bg-accent', prepared: 'bg-accent', unclear: 'bg-warn', filed: 'bg-good', corrected: 'bg-good', changed: 'bg-warn', none: 'bg-line-strong', late: 'bg-bad' }

const isLate = (state: PeriodState, due: string) => (state === 'ready' || state === 'prepared') && due < today()
export const StateBadge = ({ state, due }: { state: PeriodState; due?: string }) => (due && isLate(state, due) ? <Badge tone="bad">überfällig</Badge> : <Badge tone={tones[state]}>{stateNames[state]}</Badge>)

interface StripItem {
  period: string
  state: PeriodState
  due: string
  amount: number
}
export const shortLabel = (period: string) => (period.includes('Q') ? `${period.slice(6)}. Quartal` : formatMonth(period).slice(0, 3))

/** The periods of a year side by side: state and amount at a glance, arrow keys to move. */
export function Strip({ items, value, onChange, whole }: { items: StripItem[]; value: string | null; onChange: (period: string) => void; /** Amounts in whole euros. */ whole?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = box.current?.querySelector<HTMLElement>('[aria-selected=true]')
    if (node && box.current) box.current.scrollLeft = node.offsetLeft - box.current.clientWidth / 2 + node.clientWidth / 2
  }, [value, items.length])
  const move = (by: number) => {
    const next = items[items.findIndex((i) => i.period === value) + by]
    if (!next) return
    onChange(next.period)
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus())
  }
  return (
    <div ref={box} role="tablist" aria-label="Zeitraum" className="relative flex overflow-x-auto bg-surface border border-line rounded-lg divide-x divide-line shrink-0"
      onKeyDown={(e) => (e.key === 'ArrowRight' ? move(1) : e.key === 'ArrowLeft' ? move(-1) : undefined)}>
      {items.map((i) => (
        <button key={i.period} type="button" role="tab" aria-selected={i.period === value} tabIndex={i.period === value ? 0 : -1} onClick={() => onChange(i.period)}
          className={cx('flex-1 min-w-[88px] px-2.5 py-2 text-left outline-offset-[-2px]', i.period === value ? 'bg-accent-soft' : 'hover:bg-hover')}>
          <div className={cx('font-medium', i.period === value && 'text-accent')}>{shortLabel(i.period)}</div>
          <div className={cx('tabular-nums text-sm', (i.state === 'none' || i.state === 'open') && 'text-faint')}>{i.state === 'none' ? '–' : whole ? Math.round(i.amount / 100).toLocaleString('de-DE') : formatCents(i.amount)}</div>
          <div className="flex items-center gap-1.5 text-xs text-muted whitespace-nowrap"><span className={cx('size-1.5 rounded-full shrink-0', dots[isLate(i.state, i.due) ? 'late' : i.state])} />{isLate(i.state, i.due) ? 'überfällig' : stateNames[i.state]}</div>
        </button>
      ))}
    </div>
  )
}

/** Calendar year of the bar on top; VAT does not know other years. */
export const useVatYear = () => Number(usePeriod().to.slice(0, 4))

export function useChosen(items: StripItem[] | undefined, rhythm: Rhythm | null): [string | null, (period: string) => void] {
  const bar = usePeriod()
  const inBar = bar.month && rhythm ? periodAt(`${bar.month}-01`, rhythm) : null
  const chosen = useShown<string>((shown) => items && chooseItem(items, inBar, shown))
  return [chosen, (period) => bar.set({ month: periodRange(period).to.slice(0, 7) })]
}
export const rhythmOf = (period: string | null | undefined): Rhythm | null => (period ? parsePeriod(period).rhythm : null)

/** Prepares something, checks it at once and opens it. */
export function useCheck(clientId: number, onReady: (filingId: number) => void) {
  const check = api.elster.check.useMutation({ onSuccess: (_, i) => onReady(i.id), onError: () => undefined })
  return (filingId: number) => check.mutate({ clientId, id: filingId }, { onError: () => onReady(filingId) })
}

export const Muted = ({ children }: { children: ReactNode }) => <p className="text-muted max-w-[80ch]">{children}</p>

/** Like the kit's Split, but on phones the figures and the button come before the long table. */
export const Sides = ({ side, children }: { side: ReactNode; children: ReactNode }) => (
  <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
    <div className="min-w-0 grid gap-4 lg:order-2">{side}</div>
    <div className="min-w-0 grid gap-4">{children}</div>
  </div>
)

import type { KeyboardEvent, Ref } from 'react'
import { readTurnover, type Turnover } from '~/core/booking/line.ts'
import { formatCents } from '~/core/money.ts'
import { ParsedInput } from '../../kit/index.ts'

interface Props {
  amount: number | null
  side: 'S' | 'H'
  onChange: (change: { amount: number | null; side?: 'S' | 'H'; currency?: string }) => void
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  onFocus?: () => void
  onBlur?: () => void
  inputRef?: Ref<HTMLInputElement>
}

/** Amount and side in one field: "119", "119 H", "119-", "100+19", "250 USD". */
export function TurnoverInput({ amount, side, onChange, onKeyDown, onFocus, onBlur, inputRef }: Props) {
  return (
    <div className="relative">
      <ParsedInput<Turnover> ref={inputRef} placeholder="0,00" className="text-right pr-8!" onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}
        value={amount === null ? null : { cents: amount, side, currency: null }} format={(t) => formatCents(t.cents)} read={readTurnover} missing="Bitte einen Betrag eingeben."
        onChange={(t) => onChange(t ? { amount: t.cents, ...(t.side && { side: t.side }), ...(t.currency && { currency: t.currency }) } : { amount: null })} />
      <button type="button" tabIndex={-1} aria-label={side === 'S' ? 'Soll, auf Haben wechseln' : 'Haben, auf Soll wechseln'} title={side === 'S' ? 'Soll' : 'Haben'} onClick={() => onChange({ amount, side: side === 'S' ? 'H' : 'S' })}
        className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-sm font-semibold text-accent hover:bg-hover">
        {side}
      </button>
    </div>
  )
}

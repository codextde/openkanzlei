import { formatDate } from '~/core/dates.ts'
import { Badge, Button, cx, Money } from '../../kit/index.ts'
import type { Booking } from './Bank.tsx'
import { Confidence, inCurrency, type Transaction } from './parts.tsx'
import { Editor } from './Editor.tsx'

interface Props {
  t: Transaction
  /** Of the bank account. */
  currency: string
  names: Record<string, string>
  current: boolean
  mayBook: boolean
  onChoose: () => void
  onStep: (by: 1 | -1) => void
  onBook: (booking: Booking) => void
  onIgnore: () => void
}

/** One line of the statement: the proposal in short, and everything to change it once the line is chosen. */
export function TransactionRow({ t, currency, names, current, mayBook, onChoose, onStep, onBook, onIgnore }: Props) {
  const p = t.proposal
  const target = p?.lines[0]
  const more = (p?.lines.length ?? 0) - 1
  return (
    <div role="listitem" data-tx={t.id} tabIndex={current ? 0 : -1} aria-current={current || undefined}
      className={cx('outline-offset-[-2px] first:rounded-t-lg last:rounded-b-lg', current ? 'bg-accent-soft/40' : 'hover:bg-hover cursor-pointer')}
      onClick={onChoose}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), onStep(e.key === 'ArrowDown' ? 1 : -1))
        else if (e.key === 'Enter' && mayBook) {
          e.preventDefault()
          // The form below holds what was changed; without an account it takes the cursor.
          e.currentTarget.querySelector('form')?.requestSubmit()
        }
      }}>
      <div className="grid items-center gap-x-4 px-4 py-2 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[76px_minmax(0,1.25fr)_minmax(0,1fr)_118px_112px]">
        <span className="text-muted whitespace-nowrap max-md:text-sm max-md:col-span-2">{formatDate(t.date)}</span>
        <div className="min-w-0">
          <div className="truncate font-medium">{t.name ?? t.type ?? 'Umsatz'}{Boolean(t.returned) && <span className="ml-2"><Badge tone="warn">Rückgabe</Badge></span>}</div>
          <div className={cx('text-sm text-muted', !current && 'truncate')}>{t.text || t.type}</div>
        </div>
        <div className="min-w-0 max-md:hidden">
          {target ? (
            <>
              <div className="truncate"><span className="font-medium">{target.contra}</span> {names[target.contra]}{more > 0 && <span className="text-muted"> und {more} weitere</span>}</div>
              <div className={cx('text-sm text-muted', !current && 'truncate')} title={p!.reason}>{p!.reason}</div>
            </>
          ) : mayBook && <span className="text-faint">Kein Vorschlag</span>}
        </div>
        <div className="max-md:hidden">{p && <Confidence value={p.confidence} />}</div>
        <div className="text-right max-md:row-start-2 max-md:col-start-2">
          <Money cents={t.amount} signed className="font-medium" />
          {(currency !== 'EUR' || t.fxCurrency) && <div className="text-sm text-muted whitespace-nowrap">{currency === 'EUR' ? inCurrency(t.fxAmount!, t.fxCurrency!) : t.euro === null ? currency : inCurrency(t.euro, 'EUR')}</div>}
        </div>
        {p && <div className="md:hidden col-span-2 flex items-center gap-2 text-sm text-muted min-w-0 pt-1"><Confidence value={p.confidence} /><span className="truncate">{target?.contra} {names[target?.contra ?? '']}, {p.reason}</span></div>}
      </div>
      {current && (mayBook ? <Editor key={t.id} t={t} currency={currency} onBook={onBook} onIgnore={onIgnore} /> : t.ignored && <div className="px-4 pb-3 md:pl-[108px]"><Button size="sm" onClick={onIgnore}>Wieder anzeigen</Button></div>)}
    </div>
  )
}

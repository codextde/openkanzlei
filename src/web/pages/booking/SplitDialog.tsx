import { useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { EntryInput } from '~/core/ledger/types.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, CostInput, cx, Dialog, Field, Fields, MoneyInput, stopAtUnread, TaxKeyInput, TextInput } from '../../kit/index.ts'
import { type Line, toEntry } from './line.ts'
import { enterToNext } from './shared.tsx'
import { TurnoverInput } from './TurnoverInput.tsx'

interface Part {
  key: number
  amount: number | null
  contra: string
  taxKey: string
  cost1: string
  text: string
}

/** Aufteilungsbuchung: one amount to several contra accounts. Every part becomes an entry with the same document number. */
export function SplitDialog({ line, proposed, onClose, onBook, busy }: { line: Line; proposed?: Line[]; onClose: () => void; onBook: (entries: EntryInput[]) => void; busy: boolean }) {
  const client = useClient()
  const costs = api.ledger.costCenters.use({ clientId: client.id })
  const counter = useRef(100)
  const last = useRef<HTMLInputElement>(null)
  const book = useRef<HTMLSpanElement>(null)
  const [head, setHead] = useState({ amount: line.amount, side: line.side, account: line.account, doc1: line.doc1 })
  const [parts, setParts] = useState<Part[]>(() => proposed?.map((p, key) => ({ key, amount: p.amount, contra: p.contra, taxKey: p.taxKey, cost1: p.cost1, text: p.text })) ?? [{ key: 1, amount: null, contra: line.contra, taxKey: line.taxKey, cost1: line.cost1, text: line.text }, { key: 2, amount: null, contra: '', taxKey: '', cost1: '', text: line.text }])
  const rest = (head.amount ?? 0) - sum(parts.map((p) => p.amount ?? 0))
  const change = (key: number, patch: Partial<Part>) => setParts((all) => all.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  const add = () => {
    setParts((all) => [...all, { key: counter.current++, amount: rest > 0 ? rest : null, contra: '', taxKey: '', cost1: '', text: all.at(-1)?.text ?? '' }])
    requestAnimationFrame(() => last.current?.focus())
  }
  const entries = parts.map((p) => toEntry({ ...line, id: null, loaded: null, discount: null, currency: '', fxAmount: null, fxRate: null, ...head, amount: p.amount, contra: p.contra, taxKey: p.taxKey, cost1: p.cost1, text: p.text }))
  const ready = rest === 0 && entries.length > 1 && entries.every(Boolean)
  const withCosts = costs.data?.some((c) => c.dimension === 1 && c.active)
  const grid = withCosts ? 'sm:grid-cols-[120px_72px_minmax(140px,1.2fr)_70px_minmax(140px,1.4fr)_34px]' : 'sm:grid-cols-[120px_72px_minmax(140px,1.2fr)_minmax(140px,1.4fr)_34px]'

  return (
    <Dialog open size="lg" onClose={onClose} title="Betrag aufteilen" hint="Jede Zeile wird eine eigene Buchung mit derselben Belegnummer."
      footer={<span ref={book} className="flex gap-2"><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} disabled={!ready} onClick={() => onBook(entries as EntryInput[])}>{`${entries.length} Buchungen anlegen`}</Button></span>}>
      <div onKeyDown={(e) => (e.key === 'Enter' && (e.ctrlKey || e.metaKey) ? ready && !busy && !stopAtUnread(e.currentTarget) && onBook(entries as EntryInput[]) : enterToNext(e, () => (rest === 0 ? book.current?.querySelector<HTMLElement>('button:last-child')?.focus() : add())))}>
      <Fields columns={3}>
        <Field label="Gesamtbetrag"><TurnoverInput amount={head.amount} side={head.side} onChange={({ amount, side }) => setHead((h) => ({ ...h, amount, side: side ?? h.side }))} /></Field>
        <Field label="Konto"><AccountInput value={head.account} onChange={(account) => setHead((h) => ({ ...h, account }))} /></Field>
        <Field label="Belegfeld 1"><TextInput maxLength={36} value={head.doc1} onChange={(doc1) => setHead((h) => ({ ...h, doc1 }))} /></Field>
      </Fields>
      <div className="mt-5 grid gap-2">
        <div className={cx('hidden sm:grid gap-2 text-sm font-medium text-muted', grid)}>
          <span className="text-right">Betrag</span><span>Schlüssel</span><span>Gegenkonto</span>{withCosts && <span>Kost1</span>}<span>Buchungstext</span>
        </div>
        {parts.map((p, i) => (
          <div key={p.key} className={cx('grid gap-2 grid-cols-2 max-sm:pb-3 max-sm:border-b max-sm:border-line', grid)}>
            <MoneyInput aria-label="Betrag" ref={(node) => void (i === parts.length - 1 && (last.current = node))} value={p.amount} onChange={(amount) => change(p.key, { amount })} />
            <TaxKeyInput value={p.taxKey} placeholder="auto" onChange={(taxKey) => change(p.key, { taxKey })} />
            <AccountInput value={p.contra} placeholder="Gegenkonto" onChange={(contra) => change(p.key, { contra })} />
            {withCosts && <CostInput dimension={1} value={p.cost1} onChange={(cost1) => change(p.key, { cost1 })} />}
            <TextInput aria-label="Buchungstext" maxLength={60} placeholder="Buchungstext" value={p.text} onChange={(text) => change(p.key, { text })} />
            <Button look="quiet" icon={Trash2} aria-label="Zeile entfernen" disabled={parts.length < 3} onClick={() => setParts((all) => all.filter((x) => x.key !== p.key))} />
          </div>
        ))}
      </div>
      </div>
      <div className="flex items-center justify-between gap-4 mt-3">
        <Button size="sm" icon={Plus} onClick={add}>Zeile</Button>
        <div className={cx('font-medium', !head.amount ? 'text-muted' : rest === 0 ? 'text-good' : 'text-warn')}>{!head.amount ? 'Zuerst den Gesamtbetrag eingeben' : rest === 0 ? 'Vollständig verteilt' : rest < 0 ? `Zu viel verteilt: ${formatEuro(-rest)}` : `Noch zu verteilen: ${formatEuro(rest)}`}</div>
      </div>
      {line.currency && <div className="mt-3"><Callout tone="plain">Aufgeteilt wird der Betrag in Euro.</Callout></div>}
    </Dialog>
  )
}

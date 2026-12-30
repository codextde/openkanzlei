import { type KeyboardEvent, type Ref, useImperativeHandle, useRef } from 'react'
import { flushSync } from 'react-dom'
import { round } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, CostInput, DateInput, Field, MoneyInput, TaxKeyInput, TextInput } from '../../kit/index.ts'
import { type Line, templateFor, withCode } from './line.ts'
import { TurnoverInput } from './TurnoverInput.tsx'

/** In the order German tax firms type them. */
export const lineFields = { amount: 'Umsatz', taxKey: 'Schlüssel', contra: 'Gegenkonto', doc1: 'Belegfeld 1', second: 'Belegfeld 2', date: 'Datum', account: 'Konto', cost1: 'Kost1', cost2: 'Kost2', discount: 'Skonto', text: 'Buchungstext' } as const
export type LineField = keyof typeof lineFields
const order = Object.keys(lineFields) as LineField[]

export interface LineHandle {
  focus(field: LineField): void
}
interface Props {
  ref: Ref<LineHandle>
  line: Line
  set: (change: Partial<Line>) => void
  /** Called after a field was finished with Enter. */
  onDone: (field: LineField) => void
  onSubmit: () => void
  /** Arrow keys in the amount choose a suggestion; returns true when Enter took one. */
  onAmountKey: (key: 'ArrowDown' | 'ArrowUp' | 'Enter') => boolean
  onAmountFocus: (focused: boolean) => void
  skip: string[]
  problem: { field?: string; message: string } | null
}

export function EntryLine({ ref, line, set, onDone, onSubmit, onAmountKey, onAmountFocus, skip, problem }: Props) {
  const client = useClient()
  const costs = api.ledger.costCenters.use({ clientId: client.id })
  const templates = api.booking.templates.use({ clientId: client.id })
  const refs = useRef<Partial<Record<LineField, HTMLInputElement | null>>>({})
  const hold = (field: LineField) => (node: HTMLInputElement | null) => void (refs.current[field] = node)
  /** With what stands there selected: the next key replaces a text that was filled in, instead of adding to it. */
  const focus = (field: LineField) => {
    refs.current[field]?.focus()
    refs.current[field]?.select()
  }
  useImperativeHandle(ref, () => ({ focus }))

  const person = (nr: string) => nr.length === client.accountLength + 1
  /** Fields that cannot matter for this line, and those the person never fills. */
  const jumps = (field: LineField) =>
    skip.includes(field) ||
    (field === 'cost1' && !costs.data?.some((c) => c.dimension === 1 && c.active)) ||
    (field === 'cost2' && !costs.data?.some((c) => c.dimension === 2 && c.active)) ||
    (field === 'discount' && !person(line.account) && !person(line.contra))

  const next = (field: LineField) => {
    // The list of a combobox must be closed before the focus moves, or leaving it would choose again.
    flushSync(() => {})
    onDone(field)
    const following = order.slice(order.indexOf(field) + 1).find((f) => !jumps(f))
    if (following) focus(following)
    else onSubmit()
  }
  const back = (field: LineField) => {
    const before = order.slice(0, order.indexOf(field)).findLast((f) => !jumps(f))
    if (before) focus(before)
  }
  const enter = (field: LineField) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    if (e.shiftKey) back(field)
    else next(field)
  }
  const coded = templateFor(line.text, templates.data ?? [])
  /** Swaps a code for its text; a text that ends open ("Bewirtung ") waits for the rest. */
  const takeCode = (): boolean => {
    if (!coded) return false
    const change = withCode(line, coded)
    flushSync(() => set(change))
    return Boolean(change.text?.endsWith(' '))
  }
  const bad = (field: LineField) => problem?.field === field || (field === 'second' && problem?.field === 'dueDate')
  const field = (name: LineField, span: string) => ({ hint: name === 'text' && coded ? (withCode(line, coded).text || 'Vorlage') : undefined, label: bad(name) ? <span className="text-bad">{lineFields[name]}</span> : lineFields[name], className: span })

  return (
    <div className="grid gap-x-1.5 gap-y-2.5 grid-cols-2 @lg:grid-cols-6 @4xl:grid-cols-12 @min-[66rem]:grid-cols-[minmax(116px,1.3fr)_66px_minmax(118px,1.5fr)_minmax(88px,1fr)_96px_96px_minmax(118px,1.5fr)_58px_58px_72px_minmax(140px,2fr)]">
      <Field {...field('amount', '@lg:col-span-2 @min-[66rem]:col-span-1')}>
        <TurnoverInput inputRef={hold('amount')} amount={line.amount} side={line.side} onFocus={() => onAmountFocus(true)} onBlur={() => onAmountFocus(false)}
          onChange={({ currency, ...change }) => set(!currency ? change : currency === line.currency && line.fxRate && change.amount ? { ...change, fxAmount: change.amount, amount: round(change.amount / line.fxRate) } : { ...change, currency, fxAmount: change.amount, fxRate: null })}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), onAmountKey(e.key))
            else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && onAmountKey('Enter')) e.preventDefault()
            else enter('amount')(e)
          }} />
      </Field>
      <Field {...field('taxKey', '')}><TaxKeyInput inputRef={hold('taxKey')} value={line.taxKey} placeholder="auto" onChange={(taxKey) => set({ taxKey })} onDone={() => next('taxKey')} /></Field>
      <Field {...field('contra', '@lg:col-span-3 @min-[66rem]:col-span-1')}><AccountInput inputRef={hold('contra')} value={line.contra} onChange={(contra) => set({ contra })} onDone={() => next('contra')} /></Field>
      <Field {...field('doc1', '@lg:col-span-2 @min-[66rem]:col-span-1')}><TextInput ref={hold('doc1')} maxLength={36} value={line.doc1} onChange={(doc1) => set({ doc1 })} onKeyDown={enter('doc1')} /></Field>
      <Field {...field('second', '@lg:col-span-2 @min-[66rem]:col-span-1')}><TextInput ref={hold('second')} maxLength={12} placeholder="oder fällig" title="Fälligkeit als TTMM, +30 für Tage nach dem Datum, oder eine beliebige Angabe" value={line.second} onChange={(second) => set({ second })} onKeyDown={enter('second')} /></Field>
      <Field {...field('date', '@lg:col-span-2 @min-[66rem]:col-span-1')}><DateInput ref={hold('date')} reference={line.date} value={line.date} onChange={(date) => date && set({ date })} onKeyDown={enter('date')} className="px-2!" /></Field>
      <Field {...field('account', '@lg:col-span-3 @min-[66rem]:col-span-1')}><AccountInput inputRef={hold('account')} value={line.account} onChange={(account) => set({ account })} onDone={() => next('account')} /></Field>
      <Field {...field('cost1', '')}><CostInput dimension={1} placeholder="" inputRef={hold('cost1')} value={line.cost1} onChange={(cost1) => set({ cost1 })} onDone={() => next('cost1')} /></Field>
      <Field {...field('cost2', '')}><CostInput dimension={2} placeholder="" inputRef={hold('cost2')} value={line.cost2} onChange={(cost2) => set({ cost2 })} onDone={() => next('cost2')} /></Field>
      <Field {...field('discount', '')}><MoneyInput ref={hold('discount')} placeholder="" value={line.discount} onChange={(discount) => set({ discount })} onKeyDown={enter('discount')} className="px-2!" /></Field>
      <Field {...field('text', 'col-span-2 @lg:col-span-6 @min-[66rem]:col-span-1')}><TextInput ref={hold('text')} maxLength={60} value={line.text} onChange={(text) => set({ text })} onBlur={takeCode} onKeyDown={(e) => (e.key === 'Enter' && takeCode() ? e.preventDefault() : enter('text')(e))} /></Field>
    </div>
  )
}

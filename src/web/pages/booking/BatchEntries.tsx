import { type KeyboardEvent, useMemo } from 'react'
import { Copy, Ellipsis, Eye, FileText, Pencil, SplitSquareHorizontal, Trash2, Undo2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { Button, type Column, Empty, Menu, type MenuItem, Table } from '../../kit/index.ts'
import type { EntryRow } from './line.ts'
import { AccountName, StateBadge, Turnover, useAccountNames } from './shared.tsx'

export interface RowActions {
  edit(e: EntryRow): void
  copy(e: EntryRow): void
  reverse(e: EntryRow): void
  remove(e: EntryRow): void
  details(e: EntryRow): void
  document(e: EntryRow): void
  accrue(e: EntryRow): void
}

export function rowMenu(e: EntryRow, a: Partial<RowActions>, mayWrite: boolean): (MenuItem | false)[] {
  const open = e.journalNo === null
  const reversible = !e.reversedBy && !e.reversalOf
  return [
    mayWrite && open && !!a.edit && { label: 'Ändern', icon: Pencil, onSelect: () => a.edit!(e) },
    !!a.details && { label: 'Einzelheiten', icon: Eye, onSelect: () => a.details!(e) },
    mayWrite && !!a.copy && { label: 'Kopieren', icon: Copy, onSelect: () => a.copy!(e) },
    e.documentId !== null && !!a.document && { label: 'Beleg ansehen', icon: FileText, onSelect: () => a.document!(e) },
    mayWrite && !!a.accrue && { label: 'Auf Monate verteilen', icon: SplitSquareHorizontal, onSelect: () => a.accrue!(e) },
    mayWrite && reversible && !!a.reverse && { label: 'Stornieren', icon: Undo2, onSelect: () => a.reverse!(e) },
    mayWrite && open && !!a.remove && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => a.remove!(e) },
  ]
}

/** The entries of the batch in the column order of the entry line; every action also works from the keyboard. */
export function BatchEntries({ rows, current, actions, mayWrite, compact, onLeave, height }: { rows: EntryRow[] | undefined; current: number | null; actions: RowActions; mayWrite: boolean; /** Beside a document there is room for the main columns only. */ compact: boolean; onLeave: () => void; height: string }) {
  const names = useAccountNames()
  const has = (key: 'cost1' | 'cost2' | 'discount') => Boolean(rows?.some((r) => r[key]))
  const [cost1, cost2, discount] = [has('cost1'), has('cost2'), has('discount')]
  const columns = useMemo(() => {
    const all: (Column<EntryRow> | false)[] = [
      { key: 'amount', label: 'Umsatz', type: 'money', width: 120, value: (e) => (e.reversal ? -e.amount : e.amount), render: (e) => <Turnover {...e} /> },
      !compact && { key: 'taxKey', label: 'Schl.', width: 50 },
      { key: 'contra', label: 'Gegenkonto', render: (e) => <AccountName nr={e.contra} name={names.get(e.contra)} max={cost1 || cost2 || discount ? 120 : 168} /> },
      { key: 'doc1', label: 'Belegfeld 1', className: 'whitespace-nowrap' },
      !compact && { key: 'second', label: 'Belegfeld 2', wide: true, value: (e) => e.dueDate ?? e.doc2, render: (e) => <span className="text-muted">{e.dueDate ? formatDate(e.dueDate) : e.doc2}</span> },
      { key: 'date', label: 'Datum', type: 'date', width: 96 },
      !compact && { key: 'account', label: 'Konto', render: (e) => <AccountName nr={e.account} name={names.get(e.account)} max={cost1 || cost2 || discount ? 120 : 168} /> },
      !compact && cost1 && { key: 'cost1', label: 'Kost1', width: 60, wide: true },
      !compact && cost2 && { key: 'cost2', label: 'Kost2', width: 60, wide: true, className: 'whitespace-nowrap' },
      !compact && discount && { key: 'discount', label: 'Skonto', type: 'money', width: 80, wide: true, render: (e) => (e.discount ? formatCents(e.discount) : null) },
      !compact && {
        key: 'text', label: 'Buchungstext', className: 'w-full max-w-0 min-w-[120px]',
        render: (e) => <span className="flex items-center gap-2 min-w-0"><span className="truncate" title={e.text ?? undefined}>{e.text}</span>{e.documentId !== null && <FileText size={13} className="text-faint shrink-0" aria-label="mit Beleg" />}<StateBadge entry={e} /></span>,
      },
      { key: 'actions', label: '', width: 44, render: (e) => <span data-entry={e.id}><Menu trigger={(p) => <Button look="quiet" size="sm" icon={Ellipsis} aria-label="Aktionen" {...p} />} items={rowMenu(e, actions, mayWrite)} /></span> },
    ]
    return all.filter((c): c is Column<EntryRow> => Boolean(c))
  }, [names, actions, mayWrite, compact, cost1, cost2, discount])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.tagName !== 'TR' || event.metaKey || event.ctrlKey || event.altKey) return
    const id = Number(target.querySelector<HTMLElement>('[data-entry]')?.dataset.entry)
    const entry = rows?.find((r) => r.id === id)
    if (event.key === 'Escape') return onLeave()
    if (!entry) return
    const open = entry.journalNo === null
    const run: Record<string, (() => void) | false> = {
      k: mayWrite && (() => actions.copy(entry)), s: mayWrite && !entry.reversedBy && !entry.reversalOf && (() => actions.reverse(entry)),
      b: entry.documentId !== null && (() => actions.document(entry)), i: () => actions.details(entry), delete: mayWrite && open && (() => actions.remove(entry)), backspace: mayWrite && open && (() => actions.remove(entry)),
    }
    const action = run[event.key.toLowerCase()]
    if (!action) return
    event.preventDefault()
    action()
  }

  return (
    <div onKeyDown={onKeyDown}>
      <Table rows={rows} columns={columns} rowKey={(e) => e.id} current={current} height={height} onRow={(e) => (mayWrite && e.journalNo === null ? actions.edit(e) : actions.details(e))}
        empty={<Empty title="Noch nichts gebucht">{mayWrite ? 'Beginnen Sie oben mit dem Umsatz. Enter führt durch die Felder und bucht am Ende.' : 'In diesem Stapel stehen noch keine Buchungen.'}</Empty>} />
    </div>
  )
}

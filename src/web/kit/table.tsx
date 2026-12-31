import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { csvText } from '~/core/csv.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { mustBeWhole } from '../api.ts'
import { Spinner } from './basics.tsx'
import { cx } from './cx.ts'
import { saveBlob, TableExport } from './export.tsx'
import { toast } from './toast.tsx'

export interface Column<T> {
  key: string
  label: ReactNode
  /** money: cents. date: ISO. number: right-aligned. */
  type?: 'text' | 'money' | 'date' | 'number'
  /** Heading, cells and sum; money and numbers stand right by themselves. */
  align?: 'left' | 'right'
  /** Value for sorting, totals and the default cell; row[key] when missing. */
  value?: (row: T) => string | number | null | undefined
  render?: (row: T) => ReactNode
  width?: number | string
  /** Shows the sum in the footer (or your own content). */
  total?: boolean | ReactNode
  sortable?: boolean
  /** Leaves the column out on phones. */
  wide?: boolean
  className?: string
}

interface TableProps<T> {
  rows: T[] | undefined
  columns: Column<T>[]
  rowKey: (row: T) => string | number
  onRow?: (row: T) => void
  current?: string | number | null
  /** Turns on checkboxes. */
  selection?: { selected: Set<string | number>; onChange: (selected: Set<string | number>) => void; disabled?: (row: T) => boolean }
  empty?: ReactNode
  /** The table scrolls inside this height; needed for long lists. */
  height?: number | string
  sort?: { key: string; down?: boolean }
  /** Heading rows and sums inside reports. */
  rowClass?: (row: T) => string | undefined
  /** For lists that load page by page: every row, for the file. */
  all?: () => Promise<T[]>
}

const rowHeight = 37
/** Shorter tables are read, not saved. A list that scrolls or loads by pages can be saved from its first row. */
const worthSaving = 10

/** Lists of records: sortable, keyboard, sums, windowed above 200 rows. */
export function Table<T>({ rows, columns, rowKey, onRow, current, selection, empty, height, sort: initialSort, rowClass, all }: TableProps<T>) {
  const [sort, setSort] = useState(initialSort)
  const scroller = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  const [viewport, setViewport] = useState(800)
  const valueOf = (column: Column<T>, row: T) => (column.value ? column.value(row) : (row as Record<string, unknown>)[column.key]) as string | number | null | undefined

  const inOrder = (list: T[]): T[] => {
    const column = sort && columns.find((c) => c.key === sort.key)
    if (!column) return list
    const factor = sort.down ? -1 : 1
    return [...list].sort((a, b) => {
      const x = valueOf(column, a) ?? ''
      const y = valueOf(column, b) ?? ''
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'de', { numeric: true })) * factor
    })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => inOrder(rows ?? []), [rows, sort, columns])

  const windowed = sorted.length > 200 && height !== undefined
  useEffect(() => {
    const node = scroller.current
    if (!node || !windowed) return
    const observer = new ResizeObserver(() => setViewport(node.clientHeight))
    observer.observe(node)
    return () => observer.disconnect()
  }, [windowed])

  if (rows === undefined) return <Spinner />
  if (rows.length === 0 && empty) return <>{empty}</>

  const first = windowed ? Math.max(0, Math.floor(top / rowHeight) - 10) : 0
  const last = windowed ? Math.min(sorted.length, Math.ceil((top + viewport) / rowHeight) + 10) : sorted.length
  const figures = (c: Column<T>) => c.type === 'money' || c.type === 'number'
  const right = (c: Column<T>) => (c.align ? c.align === 'right' : figures(c))
  const cell = (c: Column<T>, row: T): ReactNode => {
    if (c.render) return c.render(row)
    const value = valueOf(c, row)
    if (value === null || value === undefined) return null
    return c.type === 'money' ? formatCents(value as number) : c.type === 'date' ? formatDate(value as string) : c.type === 'number' ? (value as number).toLocaleString('de-DE') : value
  }
  const saves = sorted.length >= worthSaving || height !== undefined || all !== undefined
  const selectable = selection ? sorted.filter((r) => !selection.disabled?.(r)) : []
  const span = columns.length + (selection ? 1 : 0)
  const hide = (c: Column<T>) => (c.wide ? 'hidden md:table-cell' : '')

  return (
    <div ref={scroller} className="group/table overflow-auto rounded-[inherit]" style={height === undefined ? undefined : { maxHeight: height }} onScroll={windowed ? (e) => setTop(e.currentTarget.scrollTop) : undefined}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        const row = (e.target as HTMLElement).closest('tr')
        const next = e.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling
        if (next instanceof HTMLElement && next.tabIndex === 0) (e.preventDefault(), next.focus())
      }}>
      <table className="grid-table">
        <thead>
          <tr>
            {selection && (
              <th style={{ width: 40 }}>
                <input type="checkbox" aria-label="Alle auswählen" className="size-4 align-middle accent-(--accent)" checked={selectable.length > 0 && selectable.every((r) => selection.selected.has(rowKey(r)))} onChange={(e) => selection.onChange(new Set(e.target.checked ? selectable.map(rowKey) : []))} />
              </th>
            )}
            {columns.map((c, i) => (
              <th key={c.key} style={{ width: c.width }} className={cx(right(c) && 'text-right!', hide(c))} aria-sort={sort?.key === c.key ? (sort.down ? 'descending' : 'ascending') : undefined}>
                {c.sortable === false || c.label === '' ? c.label : (
                  <button type="button" className={cx('inline-flex items-center gap-1 font-medium hover:text-text', saves && i === columns.length - 1 && right(c) && 'transition-transform md:group-hover/table:-translate-x-4 md:[@media(hover:none)]:-translate-x-4')} onClick={() => setSort(sort?.key !== c.key ? { key: c.key, down: figures(c) } : sort.down === figures(c) ? { key: c.key, down: !sort.down } : undefined)}>
                    {c.label}
                    {sort?.key === c.key && (sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                  </button>
                )}
                {saves && i === columns.length - 1 && <TableExport columns={columns} rows={sorted} all={all && (async () => inOrder(await all()))} valueOf={valueOf} rowClass={rowClass} />}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr style={{ height: first * rowHeight }}><td colSpan={span} /></tr>}
          {sorted.slice(first, last).map((row) => {
            const key = rowKey(row)
            return (
              <tr key={key} tabIndex={onRow ? 0 : undefined} onClick={onRow ? (e) => !(e.target as HTMLElement).closest('a,button,input,label') && onRow(row) : undefined} onKeyDown={onRow ? (e) => e.key === 'Enter' && e.target === e.currentTarget && onRow(row) : undefined}
                className={cx(onRow && 'is-row cursor-pointer outline-offset-[-2px]', current !== undefined && current === key && 'is-current', rowClass?.(row))}>
                {selection && (
                  <td>
                    <input type="checkbox" aria-label="Auswählen" className="size-4 align-middle accent-(--accent)" disabled={selection.disabled?.(row)} checked={selection.selected.has(key)}
                      onChange={(e) => {
                        const next = new Set(selection.selected)
                        if (e.target.checked) next.add(key)
                        else next.delete(key)
                        selection.onChange(next)
                      }} />
                  </td>
                )}
                {columns.map((c) => <td key={c.key} className={cx(right(c) && 'text-right whitespace-nowrap', c.type === 'date' && 'whitespace-nowrap', hide(c), c.className)}>{cell(c, row)}</td>)}
              </tr>
            )
          })}
          {last < sorted.length && <tr style={{ height: (sorted.length - last) * rowHeight }}><td colSpan={span} /></tr>}
        </tbody>
        {columns.some((c) => c.total) && sorted.length > 0 && (
          <tfoot>
            <tr>
              {selection && <td />}
              {columns.map((c, i) => <td key={c.key} className={cx(right(c) && 'text-right', hide(c))}>{c.total === true ? formatCents(sorted.reduce((n, r) => n + Number(valueOf(c, r) ?? 0), 0)) : (c.total ?? (i === 0 ? 'Summe' : null))}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

/** Saves rows as CSV that a German Excel opens directly. */
export function downloadCsv(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
  try {
    mustBeWhole()
  } catch (error) {
    return toast((error as Error).message, 'bad')
  }
  const line = (cells: (string | number | null | undefined)[]) => cells.map((c) => (typeof c === 'number' ? String(c).replace('.', ',') : csvText(String(c ?? '')))).join(';')
  saveBlob(name, new Blob([`\ufeff${[line(header), ...rows.map(line)].join('\r\n')}`], { type: 'text/csv' }))
}

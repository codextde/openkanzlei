import { type ReactNode, useContext, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileSpreadsheet, FileText } from 'lucide-react'
import { type ExportColumn, exportCell, fileTitle, listCsv, listXlsx } from '~/core/listExport.ts'
import { mustBeWhole } from '../api.ts'
import { ClientContext } from '../context.tsx'
import { Button } from './basics.tsx'
import { Menu, type MenuItem } from './overlay.tsx'
import type { Column } from './table.tsx'
import { toast } from './toast.tsx'

type Kind = 'xlsx' | 'csv'
/** More takes the browser too long, and nobody reads it. */
const mostRows = 20_000
const tooLong = (count: number) => new Error(`Die Liste hat ${count.toLocaleString('de-DE')} Zeilen, höchstens ${mostRows.toLocaleString('de-DE')} gehen in eine Datei. Bitte Zeitraum oder Suche eingrenzen.`)

/** Every page of a list, for the `all` of a table. */
export async function allPages<T>(load: (offset: number) => Promise<{ rows: T[]; count: number }>): Promise<T[]> {
  const rows: T[] = []
  for (let count = 1; rows.length < count; ) {
    const page = await load(rows.length)
    if (page.count > mostRows) throw tooLong(page.count)
    if (page.rows.length === 0) break
    rows.push(...page.rows)
    count = page.count
  }
  return rows
}

/** The one button that gives out a list or a report as a file: a menu, or the file at once when there is only one. A single paper such as a letter keeps its „PDF“. */
export function Output({ files, size, disabled }: { files: (Pick<MenuItem, 'href' | 'onSelect'> & { label: string })[]; size?: 'sm'; disabled?: boolean }) {
  const [only, ...more] = files
  if (only && !more.length) return <Button icon={Download} size={size} disabled={disabled} title={`Als ${only.label}`} href={disabled ? undefined : only.href} onClick={only.onSelect}>Ausgeben</Button>
  return <Menu trigger={(p) => <Button icon={Download} size={size} disabled={disabled} {...p}>Ausgeben</Button>} items={files.map((f) => ({ ...f, icon: f.label.includes('PDF') ? FileText : FileSpreadsheet }))} />
}

interface Props<T> {
  columns: Column<T>[]
  rows: T[]
  /** All rows of a list that is loaded page by page, in the order of the table. */
  all?: () => Promise<T[]>
  valueOf: (column: Column<T>, row: T) => unknown
  rowClass?: (row: T) => string | undefined
}

/** Saves the list as Excel or CSV: the columns, filter and order of the page, in its words. Shows when the pointer is over the table, on a tablet always, on a phone not at all. */
export function TableExport<T>({ columns, rows, all, valueOf, rowClass }: Props<T>) {
  const [job, setJob] = useState<{ kind: Kind; rows: T[]; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const button = useRef<HTMLSpanElement>(null)
  const client = useContext(ClientContext)?.client.name
  const start = async (kind: Kind) => {
    const near = button.current!
    const heading = (within: Element | null) => ownText(within?.querySelector('h1, h2'))
    const name = fileTitle([heading(near.closest('[role=dialog], dialog')) ?? heading(document.querySelector('main')), words(heading(near.closest('section'))), client])
    setBusy(true)
    try {
      mustBeWhole()
      const list = all ? await all() : rows
      if (list.length > mostRows) throw tooLong(list.length)
      setJob({ kind, name, rows: list })
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <span ref={button} className="no-print absolute right-0.5 top-1/2 -translate-y-1/2 hidden md:inline-flex">
      <Menu
        trigger={(p) => <button type="button" {...p} disabled={busy} title="Liste ausgeben" aria-label="Liste als Excel oder CSV ausgeben" className="size-6 inline-flex items-center justify-center rounded-md bg-surface text-muted hover:bg-hover hover:text-text opacity-0 group-hover/table:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"><Download size={14} /></button>}
        items={[{ label: 'Excel', icon: FileSpreadsheet, onSelect: () => void start('xlsx') }, { label: 'CSV', icon: FileText, onSelect: () => void start('csv') }]}
      />
      {job && <Copy columns={columns.filter((c) => c.label !== '')} rows={job.rows} onDone={(header, texts) => {
        setJob(null)
        const shown = columns.filter((c) => c.label !== '')
        const kinds = shown.map((c, i): ExportColumn => ({ label: header[i]!, type: c.type ?? 'text' }))
        const cells = job.rows.map((row, r) => shown.map((c, i) => exportCell(c.type ?? 'text', valueOf(c, row), texts[r]![i]!)))
        const bold = rowClass ? job.rows.flatMap((row, r) => (/\bfont-(medium|semibold|bold)\b/.test(rowClass(row) ?? '') ? [r] : [])) : []
        const file = job.kind === 'csv' ? new Blob([listCsv(kinds, cells)], { type: 'text/csv' }) : new Blob([listXlsx(job.name, kinds, cells, bold) as Uint8Array<ArrayBuffer>])
        saveBlob(`${job.name}.${job.kind}`, file)
      }} />}
    </span>
  )
}

/** Puts the cells into the document for a moment, out of sight, and reads what they say. */
function Copy<T>({ columns, rows, onDone }: { columns: Column<T>[]; rows: T[]; onDone: (header: string[], texts: (string | null)[][]) => void }) {
  const box = useRef<HTMLTableElement>(null)
  useLayoutEffect(() => {
    const [head, ...lines] = [...box.current!.rows].map((r) => [...r.cells])
    onDone(head!.map(textOf), lines.map((cells) => cells.map((c) => (c.hidden ? null : textOf(c)))))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const cell = (c: Column<T>, content: ReactNode) => <td key={c.key} hidden={!c.render}>{content}</td>
  return createPortal(
    // Badges stand beside a text without a space, so here they get a line of their own.
    <div aria-hidden inert className="fixed top-0 left-[-20000px] w-[1600px] [&_.inline-flex]:block">
      <table ref={box}>
        <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{columns.map((c) => cell(c, c.render?.(row)))}</tr>)}</tbody>
      </table>
    </div>,
    document.body,
  )
}

/** Some cards have a count or a sum for a title: no name for a file. */
const words = (title: string | null | undefined) => (title && !/^\d|€/.test(title) ? title : null)
/** A heading without the figures some pages put beside it. */
const ownText = (heading: Element | null | undefined) => heading && ([...heading.childNodes].filter((n) => n instanceof Text).map((n) => n.textContent).join('').trim() || heading.textContent)

/** What a person reads in a cell; for a field to fill in, what stands in it. */
function textOf(cell: HTMLElement): string {
  const fields = [...cell.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].map((f) => (f instanceof HTMLSelectElement ? (f.selectedOptions[0]?.text ?? '') : f.type === 'checkbox' || f.type === 'radio' ? (f.checked ? 'ja' : '') : f.value))
  if (fields.length) return fields.join(' ')
  // Icons have no text, but most have a name.
  return cell.innerText.trim() || [...cell.querySelectorAll('[aria-label], [title]')].map((e) => e.getAttribute('aria-label') ?? e.getAttribute('title')).join(', ')
}

export function saveBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

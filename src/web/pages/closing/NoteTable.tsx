import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Button, cx, Money, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { Hint, useYear } from './parts.tsx'

type Notes = Out<'closing', 'notes'>
export type TableForm = NonNullable<Notes['forms'][keyof Notes['forms']]>
type Column = TableForm['columns'][number]
type Row = TableForm['rows'][number]

const isText = (c: Column) => c.type === 'text' || c.type === 'choice'
const width: Record<Column['type'], string> = { text: 'min-w-36', choice: 'min-w-40', money: 'min-w-28 w-32', percent: 'min-w-20 w-24', number: 'min-w-20 w-24' }

export const Grid = ({ table }: { table: Notes['tables'][string] }) => (
  <div className="overflow-x-auto"><table className="w-full text-sm tabular-nums">
    <thead><tr className="border-b border-line text-muted">{table.columns?.map((c) => <th key={c.label} className={cx('py-1 px-1.5 first:pl-0 font-medium align-bottom', c.type && c.type !== 'text' ? 'text-right' : 'text-left')}>{c.label}</th>)}</tr></thead>
    <tbody>{table.rows?.map((r, n) => <tr key={n} className={cx('border-b border-line last:border-0', (r.look === 'sum' || r.look === 'heading') && 'font-semibold')}>{table.columns?.map((c, x) => <td key={x} className={cx('py-1 px-1.5 first:pl-0', c.type && c.type !== 'text' && 'text-right whitespace-nowrap')}>{c.type === 'money' && typeof r.cells[x] !== 'string' ? <Money cents={r.cells[x] as number} /> : r.cells[x]}</td>)}</tr>)}</tbody>
  </table></div>
)

/** A table of the notes with a cell for every figure the books do not hold. */
export function NoteTable({ form }: { form: TableForm }) {
  const { key } = useYear()
  const blank = (): Row => Object.fromEntries(form.columns.map((c) => [c.key, null]))
  const start = form.rows.length ? form.rows : [blank()]
  const [rows, setRows] = useState<Row[]>(start)
  const [known, setKnown] = useState(form.rows)
  if (JSON.stringify(known) !== JSON.stringify(form.rows)) (setKnown(form.rows), setRows(start))
  const save = api.closing.saveNoteTable.useMutation({ success: 'Tabelle gespeichert' })
  const changed = JSON.stringify(rows) !== JSON.stringify(start)
  const set = (r: number, column: string, value: Row[string]) => setRows(rows.map((row, i) => (i === r ? { ...row, [column]: value } : row)))
  const cell = (row: Row, r: number, c: Column) => {
    const own = { 'aria-label': `${c.label}, Zeile ${r + 1}`, className: 'h-8!' }
    if (c.type === 'money') return <MoneyInput {...own} value={row[c.key] as number | null} onChange={(v) => set(r, c.key, v)} />
    if (c.type === 'number' || c.type === 'percent') return <NumberInput {...own} digits={2} min={0} value={row[c.key] as number | null} onChange={(v) => set(r, c.key, v)} />
    if (c.type === 'choice') return <Select {...own} value={row[c.key] as string | null} onChange={(v) => set(r, c.key, v || null)} empty="wählen" options={c.options} />
    return <TextInput {...own} maxLength={500} value={row[c.key] as string | null} onChange={(v) => set(r, c.key, v)} />
  }
  return (
    <div className="grid gap-2">
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr>{form.columns.map((c) => <th key={c.key} className={cx('pb-1 pr-2 font-medium text-muted align-bottom', width[c.type], isText(c) ? 'text-left' : 'text-right')}>{c.label}</th>)}{!form.fixed && <th className="w-9" />}</tr></thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {form.columns.map((c, x) => <td key={c.key} className="pr-2 pb-1.5 align-top">{form.fixed && x === 0 ? <span className="block pt-1.5">{row[c.key]}</span> : cell(row, r, c)}</td>)}
              {!form.fixed && <td className="pb-1.5 align-top"><Button size="sm" look="quiet" icon={Trash2} aria-label={`Zeile ${r + 1} löschen`} onClick={() => setRows(rows.filter((_, i) => i !== r))} /></td>}
            </tr>
          ))}
        </tbody>
      </table></div>
      {form.problems.length > 0 && !changed && <ul className="text-sm text-warn grid gap-0.5">{form.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {form.hint && <Hint>{form.hint}</Hint>}
      <div className="flex flex-wrap gap-2">
        {!form.fixed && <Button size="sm" icon={Plus} onClick={() => setRows([...rows, blank()])}>Zeile</Button>}
        {changed && <Button size="sm" look="primary" busy={save.isPending} onClick={() => save.mutate({ ...key, table: form.key, rows })}>Tabelle speichern</Button>}
        {form.saved && !changed && <Button size="sm" look="quiet" busy={save.isPending} onClick={() => save.mutate({ ...key, table: form.key, rows: null })}>Zurück zum Vorschlag</Button>}
      </div>
    </div>
  )
}

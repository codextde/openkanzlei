import { useState } from 'react'
import { History, Paperclip, Undo2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatCents, sum } from '~/core/money.ts'
import { formOf } from '~/server/modules/taxes/forms/index.ts'
import { type Field, linkChoices, linkedName, splitPath, type Value } from '~/server/modules/taxes/forms/types.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { cx, DateInput, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { FieldDocuments } from './FieldDocuments.tsx'
import type { Editor } from './useReturn.ts'

export function show(field: Field, value: Value | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  if (field.type === 'money') return formatCents(Number(value))
  if (field.type === 'date') return formatDate(String(value))
  if (field.type === 'select') return field.options?.[String(value)] ?? ''
  if (field.type === 'switch') return value ? 'Ja' : ''
  return typeof value === 'number' ? value.toLocaleString('de-DE', { useGrouping: false }) : String(value)
}

/** One line of the return: words, value, last year. `official` puts line and Kennzahl first, as on the paper form. */
export function FieldRow({ editor, field, path, official }: { editor: Editor; field: Field; path: string; official?: boolean }) {
  const { data, locked } = editor
  const [open, setOpen] = useState(false)
  const value = editor.value(path)
  const own = editor.own(path)
  const suggestion = data.suggestions[path]
  const line = data.lines[path]
  const last = data.previous?.[path]
  const form = formOf(data)
  const text = (v: Value | undefined) => (field.type === 'entry' ? linkedName(form, field, v, editor.value, splitPath(path).person) : show(field, v))
  const lastText = text(last)
  const documents = data.documents.filter((d) => d.path === path)
  const origins = documents.filter((d) => d.origin)
  const kept = field.type === 'money' ? sum(origins.map((d) => Number(d.taken))) === value : String(origins[0]?.taken) === String(value)
  const place = line && (official ? line.form && `Anlage ${line.form}` : `${line.form ? `Anlage ${line.form}, ` : ''}Zeile ${line.line}${line.kz ? `, Kz ${line.kz}` : ''}`)
  const differs = own && suggestion && suggestion.value !== value
  const compared = data.previous !== null
  // Where the card is narrow, the value goes below the words; a tick stays beside them.
  const tick = field.type === 'switch'
  const columns = official
    ? compared
      ? cx(tick ? 'grid-cols-[36px_36px_minmax(0,1fr)_28px_28px]' : 'grid-cols-[36px_36px_minmax(0,1fr)_92px_28px]', '@xl:grid-cols-[36px_36px_minmax(0,1fr)_156px_88px_28px]')
      : cx(tick ? 'grid-cols-[36px_36px_minmax(0,1fr)_28px_28px]' : 'grid-cols-[36px_36px_minmax(0,1fr)_28px]', '@lg:grid-cols-[36px_36px_minmax(0,1fr)_170px_28px]')
    : compared
      ? cx(tick ? 'grid-cols-[minmax(0,1fr)_28px_28px]' : 'grid-cols-[minmax(0,1fr)_92px_28px]', '@xl:grid-cols-[minmax(0,1fr)_170px_92px_28px]')
      : cx(tick ? 'grid-cols-[minmax(0,1fr)_28px_28px]' : 'grid-cols-[minmax(0,1fr)_28px]', '@sm:grid-cols-[minmax(0,1fr)_170px_28px]')
  const below = !tick && (compared ? cx('@max-xl:order-1', official && '@max-xl:col-span-3') : official ? '@max-lg:order-1 @max-lg:col-span-full' : '@max-sm:order-1 @max-sm:col-span-full')
  return (
    <div className="@container border-t border-line first:border-t-0">
      <div className={cx('grid items-center gap-x-3 gap-y-1 py-1', columns)}>
        {official && <><span className="text-sm text-muted whitespace-nowrap">{line?.line}</span><span className="text-sm text-muted">{line?.kz}</span></>}
        <label htmlFor={path} className={cx('min-w-0 leading-snug', compared && !tick && '@max-xl:col-span-2')}>
          {field.label}
          {(field.hint || place) && (
            <span className="block text-sm text-faint">
              {field.hint}
              {place && <span className="whitespace-nowrap">{field.hint && ' · '}{place}</span>}
            </span>
          )}
          {suggestion && !own && <span className={cx('block text-sm', suggestion.provisional ? 'text-warn' : 'text-muted')}>{suggestion.source}</span>}
          {own && origins.map((d) => <span key={d.id} className={cx('block text-sm', kept ? 'text-muted' : 'text-warn')}>Laut {d.origin}{(!kept || origins.length > 1) && `: ${show(field, d.taken)}`}</span>)}
          {differs && (
            <button type="button" disabled={locked} className="flex items-center gap-1 text-sm text-warn" onClick={() => editor.set(path, null)}>
              {!locked && <Undo2 size={12} />}{suggestion.source}: {text(suggestion.value)}
            </button>
          )}
        </label>
        <div className={below || undefined}>
          <Input field={field} choices={field.type === 'entry' ? linkChoices(form, field, data.data, splitPath(path).person).map((id) => ({ value: id, label: text(id) || 'Ohne Namen' })) : undefined} id={path} value={value} disabled={locked} taken={!own && Boolean(suggestion)} onChange={(v) => editor.set(path, v)} onBlur={editor.flush} />
        </div>
        {compared && <button type="button" tabIndex={-1} disabled={locked || !lastText || last === value} title={lastText ? `Aus ${data.year - 1} übernehmen` : undefined} onClick={() => editor.set(path, last!)}
          className={cx('text-sm text-right truncate text-faint', tick ? '@max-xl:hidden' : '@max-xl:order-1 @max-xl:col-span-2 @max-xl:pr-1', !locked && lastText && last !== value && 'hover:text-accent')}>
          {lastText}
        </button>}
        <button type="button" tabIndex={-1} aria-label={documents.length ? `${documents.length} Belege zu ${field.label}` : `Beleg zu ${field.label}`} title={documents.length ? documents.map((d) => d.title ?? d.name).join(', ') : 'Beleg anhängen'} onClick={() => setOpen(true)}
          className={cx('flex items-center justify-center size-7 rounded-md hover:bg-hover', documents.length ? 'text-accent' : 'text-faint opacity-60 hover:opacity-100', locked && !documents.length && 'invisible')}>
          <Paperclip size={15} />
        </button>
      </div>
      {open && <FieldDocuments editor={editor} path={path} title={field.label} onClose={() => setOpen(false)} />}
    </div>
  )
}

interface InputProps {
  field: Field
  /** For 'entry': the entries of the other list. */
  choices?: { value: string; label: string }[]
  id: string
  value: Value
  disabled: boolean
  /** From the books or another return. */
  taken: boolean
  onChange: (value: Value) => void
  onBlur: () => void
}
function Input({ field, choices, id, value, disabled, taken, onChange, onBlur }: InputProps) {
  const shared = { id, disabled, onBlur, className: cx(taken && 'text-accent') }
  switch (field.type) {
    case 'money':
      return <MoneyInput {...shared} value={value as number | null} onChange={onChange} />
    case 'number':
      return <NumberInput {...shared} value={value as number | null} onChange={onChange} />
    case 'date':
      return <DateInput {...shared} value={value as string | null} onChange={onChange} />
    case 'select':
      return <Select {...shared} value={value as string | null} onChange={(v) => onChange(v || null)} options={field.options!} empty="" />
    case 'entry':
      return <Select {...shared} value={value as string | null} onChange={(v) => onChange(v || null)} options={choices ?? []} empty="" />
    case 'switch':
      return <div className="flex justify-end pr-1"><input id={id} type="checkbox" className="size-4 accent-(--accent)" checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></div>
    case 'client':
      return <ClientSelect {...shared} value={value as number | null} onChange={onChange} />
    default:
      return <TextInput {...shared} value={value as string | null} onChange={onChange} />
  }
}

function ClientSelect({ value, onChange, ...rest }: { id: string; disabled: boolean; className: string; onBlur: () => void; value: number | null; onChange: (value: Value) => void }) {
  const staff = useMe().kind === 'staff'
  const { data } = api.clients.list.use(staff ? {} : false)
  if (!staff) return null
  return <Select {...rest} value={value} onChange={(v) => onChange(v || null)} empty="Kein Mandant" options={(data ?? []).map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))} />
}

export const LastYearHead = ({ year }: { year: number }) => <span className="hidden sm:inline-flex items-center justify-end gap-1 text-sm text-faint"><History size={13} />{year}</span>

import { type ComponentProps, type FormEvent, type ReactNode, type Ref, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search, Upload } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type Limits, readCents, readDate, readNumber, type Reading } from '~/core/input.ts'
import { formatCents, round } from '~/core/money.ts'
import { cx } from './cx.ts'
import { chosen, matchOptions, type Option } from './options.ts'
import { FieldContext, stopAtUnread, useUnread } from './unread.tsx'

/** Label, control, and below it the hint or the error; what a control cannot read comes first. */
export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId()
  const [unread, setUnread] = useState<Record<string, string | null>>({})
  const tell = useCallback((source: string, problem: string | null) => setUnread((all) => ({ ...all, [source]: problem })), [])
  const wrong = Object.values(unread).find(Boolean) ?? error
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-muted mb-1">{label}</label>
      <FieldContext value={{ id, invalid: Boolean(error), tell }}>{children}</FieldContext>
      {wrong ? <p role="alert" className="text-sm text-bad mt-1">{wrong}</p> : hint && <p className="text-sm text-faint mt-1">{hint}</p>}
    </div>
  )
}

/** Fields side by side where there is room. */
export const Fields = ({ children, columns = 2 }: { children: ReactNode; columns?: 1 | 2 | 3 | 4 }) => (
  <div className={cx('grid gap-x-4 gap-y-3.5', { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[columns])}>{children}</div>
)

/** Submits on Enter, unless a field cannot be read; give the submit button `type="submit"` and `form={id}` when it sits in a footer. */
export const Form = ({ onSubmit, children, id, className }: { onSubmit: () => void; children: ReactNode; id?: string; className?: string }) => (
  <form id={id} className={className} onSubmit={(e: FormEvent) => (e.preventDefault(), stopAtUnread(e.currentTarget) || onSubmit())} noValidate>{children}</form>
)

type InputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange'>

/** The browser would cut a pasted text at `maxLength` without a word. */
const lengthProblem = (text: string, longest?: number) => (longest !== undefined && text.length > longest ? `Höchstens ${longest} Zeichen, hier sind es ${text.length}.` : null)

export function TextInput({ value, onChange, className, maxLength, onKeyDown, onBlur, ...rest }: InputProps & { value: string | null | undefined; onChange: (value: string) => void }) {
  const problem = lengthProblem(value ?? '', maxLength)
  const unread = useUnread(problem)
  return (
    <>
      <input type="text" {...rest} {...unread.props} id={rest.id ?? unread.props.id} aria-invalid={rest['aria-invalid'] || unread.props['aria-invalid']} className={cx('control', unread.look, className)} value={value ?? ''}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => unread.stops(e) || onKeyDown?.(e)} onBlur={(e) => (problem ? unread.say() : onBlur?.(e))} />
      {unread.note}
    </>
  )
}
export function TextArea({ value, onChange, className, maxLength, onKeyDown, onBlur, ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & { value: string | null | undefined; onChange: (value: string) => void }) {
  const problem = lengthProblem(value ?? '', maxLength)
  const unread = useUnread(problem)
  return (
    <>
      <textarea rows={4} {...rest} {...unread.props} id={rest.id ?? unread.props.id} aria-invalid={rest['aria-invalid'] || unread.props['aria-invalid']} className={cx('control', unread.look, className)} value={value ?? ''}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => ((e.ctrlKey || e.metaKey) && unread.stops(e)) || onKeyDown?.(e)} onBlur={(e) => (problem ? unread.say() : onBlur?.(e))} />
      {unread.note}
    </>
  )
}

/** Selects before the next key arrives, or the first typed digit would be lost; after a click the browser sets its cursor first. */
export function selectAll(input: HTMLInputElement) {
  // select() also takes the focus, which may have moved on by then.
  const select = () => document.activeElement === input && input.select()
  if (input.matches(':active')) requestAnimationFrame(select)
  else queueMicrotask(select)
}

interface Typing<T> {
  text: string
  /** The value before typing. */
  from: T | null
  fromShown: string
  /** What the value looked like when the field was left with text that cannot be read. */
  left?: string
}

/**
 * Keeps what is typed until the field is left; then shows the parsed value. Text that cannot be read stays and is no value: the page has the one from before,
 * `onBlur` waits until the text is right, and Escape takes the text back.
 */
export function ParsedInput<T>({ value, onChange, format, read, missing, className, title, onFocus, onBlur, onKeyDown, ...rest }: InputProps & {
  value: T | null | undefined
  onChange: (value: T | null) => void
  format: (value: T) => string
  read: (text: string) => Reading<T>
  /** Said when the field was emptied, but the page needs a value and keeps the old one. */
  missing: string
}) {
  const shown = value === null || value === undefined ? '' : format(value)
  const [typing, setTyping] = useState<Typing<T> | null>(null)
  // Something else is shown here now, such as the next record.
  if (typing?.left !== undefined && typing.left !== shown) setTyping(null)
  const problemOf = ({ text, fromShown }: Typing<T>): string | null => {
    if (text === fromShown) return null
    if (text.trim() === '') return shown !== '' && shown === fromShown && value !== 0 ? missing : null
    const reading = read(text)
    return 'problem' in reading ? reading.problem : null
  }
  const problem = typing && problemOf(typing)
  const unread = useUnread(problem)
  const here = typing ?? { text: shown, from: value ?? null, fromShown: shown }
  return (
    <>
      <input type="text" autoComplete="off" {...rest} {...unread.props} id={rest.id ?? unread.props.id} aria-invalid={rest['aria-invalid'] || unread.props['aria-invalid']} title={problem ?? title} className={cx('control', unread.look, className)} value={typing?.text ?? shown}
        onFocus={(e) => (setTyping({ ...here, left: undefined }), selectAll(e.target), onFocus?.(e))}
        onChange={(e) => {
          const text = e.target.value
          setTyping({ ...here, text })
          const reading = text.trim() === '' ? null : read(text)
          const readable = reading !== null && 'value' in reading
          // Also before null: a page that needs a value ignores null and would keep one typed halfway.
          if (!readable && shown !== here.fromShown) onChange(here.from)
          if (!reading) onChange(null)
          else if (readable) onChange(reading.value)
        }}
        onBlur={(e) => {
          setTyping(problem ? { ...here, left: shown } : null)
          if (problem) unread.say()
          else onBlur?.(e)
        }}
        onKeyDown={(e) => {
          if (unread.stops(e)) return
          if (problem && e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setTyping({ ...here, text: here.fromShown }), selectAll(e.currentTarget))
          else onKeyDown?.(e)
        }}
      />
      {unread.note}
    </>
  )
}

/** Cents. Understands "1.234,56", "1234.5" and sums such as "119+38,50". */
export const MoneyInput = ({ min, max, ...props }: Omit<InputProps, 'min' | 'max'> & { value: number | null | undefined; onChange: (cents: number | null) => void; min?: number; max?: number }) => (
  <ParsedInput<number> inputMode="decimal" placeholder="0,00" {...props} className={cx('text-right', props.className)} format={formatCents} read={(text) => readCents(text, { min, max })} missing="Bitte einen Betrag eingeben." />
)

/** ISO date. Understands "15", "1503", "15.3.", "15.03.26"; missing parts come from `reference`, as it was when the cursor came. */
export function DateInput({ reference = today(), onFocus, ...props }: InputProps & { value: string | null | undefined; onChange: (date: string | null) => void; reference?: string }) {
  const [from, setFrom] = useState(reference)
  return <ParsedInput<string> inputMode="numeric" placeholder="TT.MM.JJJJ" {...props} onFocus={(e) => (setFrom(reference), onFocus?.(e))} format={formatDate} read={(text) => readDate(text, from)} missing="Bitte ein Datum eingeben." />
}

/** Without `digits` up to four behind the comma; a calculated value is shown with two. */
export const NumberInput = ({ digits, min, max, ...props }: Omit<InputProps, 'min' | 'max'> & Limits & { value: number | null | undefined; onChange: (value: number | null) => void }) => (
  <ParsedInput<number> inputMode="decimal" {...props} className={cx('text-right', props.className)} read={(text) => readNumber(text, { digits, min, max })} missing="Bitte eine Zahl eingeben."
    format={(n) => n.toLocaleString('de-DE', { maximumFractionDigits: digits ?? (round(n, 4) === n ? 4 : 2), useGrouping: false })} />
)

export function Select<T extends string | number>({ value, onChange, options, empty, ...rest }: Omit<ComponentProps<'select'>, 'value' | 'onChange'> & { value: T | null | undefined; onChange: (value: T) => void; options: { value: T; label: string }[] | Record<string, string>; /** Text of the "nothing chosen" line. */ empty?: string }) {
  const list = Array.isArray(options) ? options : (Object.entries(options).map(([v, label]) => ({ value: v, label })) as { value: T; label: string }[])
  const { id, invalid } = useContext(FieldContext)
  // The browser would show the first option instead, as if it were chosen.
  const unknown = !list.some((o) => String(o.value) === String(value ?? ''))
  return (
    <select id={id} aria-invalid={invalid || undefined} {...rest} className={cx('control', rest.className)} value={value ?? ''} onChange={(e) => onChange(list.find((o) => String(o.value) === e.target.value)?.value ?? ('' as T))}>
      {(empty !== undefined || (unknown && !value)) && <option value="">{empty ?? 'Bitte wählen'}</option>}
      {unknown && value && list.length > 0 && <option value={value}>{`${value} (nicht mehr in der Liste)`}</option>}
      {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('flex items-start justify-between gap-4 py-1.5 cursor-pointer', disabled && 'opacity-50 pointer-events-none')}>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="relative shrink-0 mt-0.5 w-9 h-[22px] rounded-full bg-line-strong transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 outline-accent outline-offset-2 after:absolute after:left-0.5 after:top-0.5 after:size-[18px] after:rounded-full after:bg-surface after:transition-transform peer-checked:after:translate-x-[14px]" />
    </label>
  )
}
export const Checkbox = ({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; disabled?: boolean }) => (
  <label className="flex items-center gap-2 py-1 cursor-pointer">
    <input type="checkbox" className="size-4 shrink-0 accent-(--accent)" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}</span>
  </label>
)

export const SearchInput = ({ value, onChange, placeholder = 'Suchen', className }: { value: string; onChange: (value: string) => void; placeholder?: string; className?: string }) => (
  <div className={cx('relative w-full max-w-72', className)}>
    <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none" />
    <input type="search" className="control pl-8!" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  </div>
)

const never = () => false
const always = () => true

/** Type to search, arrows to move, Enter or Tab to take. `free` accepts text that is not in the list; other text stays, marked, and `missing` says what is wrong with it. */
export function Combobox({ value, onChange, options, free, missing, placeholder, inputRef, onDone, className, disabled, ...rest }: { value: string | null | undefined; onChange: (value: string) => void; options: Option[]; free?: boolean | ((text: string) => boolean); missing?: (text: string) => string; placeholder?: string; inputRef?: Ref<HTMLInputElement>; onDone?: () => void; className?: string; disabled?: boolean; 'aria-label'?: string }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState<string | null>(null)
  /** Enter or leaving the field found nothing for the text. */
  const [refused, setRefused] = useState(false)
  /** The line the arrow keys went to. */
  const [moved, setMoved] = useState<number | null>(null)
  const listId = useId()
  const box = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)
  const isFree = typeof free === 'function' ? free : free ? always : never
  /** Until somebody types, the field follows the value, which may be filled in while the cursor stands here. */
  const text = typed ?? value ?? ''
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { list, first } = useMemo(() => (open ? matchOptions(options, text, isFree) : { list: [], first: -1 }), [open, text, options])
  const index = moved ?? first
  const problem = refused && typed !== null ? (missing?.(typed.trim()) ?? `„${typed.trim()}“ steht nicht in der Liste.`) : null
  const unread = useUnread(problem, true)
  useEffect(() => void box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [index])

  const show = (next: string | null, isOpen: boolean) => (setTyped(next), setRefused(false), setMoved(null), setOpen(isOpen))
  const take = (next: string) => {
    if (next !== (value ?? '')) onChange(next)
    show(null, false)
  }
  /** Takes what stands there; false when it leads nowhere. */
  const finish = (): boolean => {
    const next = typed === null && moved === null ? (value ?? '') : chosen(list, index, text, isFree)
    if (next !== null) take(next)
    else (setRefused(true), setOpen(false))
    return next !== null
  }

  useLayoutEffect(() => {
    const input = document.activeElement
    if (refused) show(null, false)
    else if (open && typed === null && input instanceof HTMLInputElement && input.getAttribute('aria-controls') === listId) input.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  // The list came later, or the account was added meanwhile.
  useEffect(() => {
    const found = refused && options.find((o) => o.value === typed?.trim())
    if (found) take(found.value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options])

  return (
    <div className={cx('relative', className)}>
      <input ref={inputRef} type="text" role="combobox" aria-expanded={open} aria-controls={listId} autoComplete="off" {...unread.props} {...rest} disabled={disabled} placeholder={placeholder} className={cx('control', unread.look)} title={problem ?? (current ? `${current.value} ${current.label}` : undefined)}
        value={typed ?? (!open && current && current.label !== current.value ? `${current.value}  ${current.label}` : (value ?? ''))}
        onFocus={(e) => (!refused && show(null, true), selectAll(e.target))}
        onChange={(e) => show(e.target.value, true)}
        onBlur={() => refused || finish()}
        onKeyDown={(e) => {
          if (unread.stops(e)) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) return show(typed, true)
            setMoved(Math.min(list.length - 1, Math.max(Math.min(first, 0), index + (e.key === 'ArrowDown' ? 1 : -1))))
          } else if (e.key === 'Enter' && open) {
            e.preventDefault()
            if (finish()) (selectAll(e.currentTarget), onDone?.())
            else e.stopPropagation()
          } else if (e.key === 'Escape' && (open || refused)) (e.stopPropagation(), e.preventDefault(), show(null, false), selectAll(e.currentTarget))
        }}
      />
      {unread.note}
      {open && list.length > 0 && (
        <div ref={box} id={listId} role="listbox" className="pop absolute z-30 left-0 top-full mt-1 min-w-full w-max max-w-[min(440px,80vw)] max-h-72 overflow-y-auto p-1">
          {list.map((o, i) => (
            <div key={o.value} role="option" aria-selected={i === index} onPointerDown={(e) => (e.preventDefault(), take(o.value), onDone?.())} className={cx('flex items-baseline gap-3 px-2.5 py-1.5 rounded-md cursor-pointer hover:bg-hover', i === index && 'bg-hover')}>
              {o.label !== o.value && <span className="font-medium shrink-0">{o.value}</span>}
              <span className="truncate flex-1">{o.label}</span>
              {o.note && <span className="text-faint text-sm shrink-0">{o.note}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Drop files anywhere on it, or click. */
export function DropZone({ onFiles, accept, children, busy, multiple = true, compact }: { onFiles: (files: File[]) => void; accept?: string; children?: ReactNode; busy?: boolean; multiple?: boolean; compact?: boolean }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <button type="button" disabled={busy} onClick={() => input.current?.click()} onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)}
      onDrop={(e) => (e.preventDefault(), setOver(false), onFiles([...e.dataTransfer.files]))}
      className={cx('w-full flex items-center justify-center gap-2 rounded-lg border border-dashed text-muted transition-colors', compact ? 'py-3' : 'py-8 flex-col', over ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong hover:bg-hover')}>
      <Upload size={compact ? 16 : 22} strokeWidth={1.7} />
      <span>{busy ? 'Wird hochgeladen' : (children ?? 'Dateien hierher ziehen oder auswählen')}</span>
      <input ref={input} type="file" hidden multiple={multiple} accept={accept} onClick={(e) => e.stopPropagation()} onChange={(e) => (e.target.files?.length && onFiles([...e.target.files]), (e.target.value = ''))} />
    </button>
  )
}

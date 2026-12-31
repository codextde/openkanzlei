import { type ComponentProps, type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, type LucideIcon } from 'lucide-react'
import { Link } from 'wouter'
import { formatCents, formatEuro } from '~/core/money.ts'
import { cx } from './cx.ts'
import { stopAtUnread } from './unread.tsx'

type Tone = 'plain' | 'accent' | 'good' | 'warn' | 'bad'

interface ButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** primary: at most one per view. plain: outlined. quiet: no frame. */
  look?: 'primary' | 'plain' | 'quiet' | 'danger'
  size?: 'sm' | 'md'
  icon?: LucideIcon
  busy?: boolean
  href?: string
  children?: ReactNode
}
const looks = {
  primary: 'bg-accent text-on-accent hover:opacity-90 border-transparent',
  plain: 'bg-surface border-line-strong hover:bg-hover',
  quiet: 'border-transparent hover:bg-hover text-muted hover:text-text',
  danger: 'bg-surface border-line-strong text-bad hover:bg-bad-soft',
}

/** Icon-only buttons need `aria-label`; it is also the tooltip. A button that saves (primary, submit or with `busy`) waits for fields that cannot be read. */
export function Button({ look = 'plain', size = 'md', icon: Icon, busy, href, children, className, disabled, onClick, ...rest }: ButtonProps) {
  const saves = look !== 'danger' && (look === 'primary' || rest.type === 'submit' || busy !== undefined)
  const classes = cx(
    'inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap select-none transition-colors disabled:opacity-45 disabled:pointer-events-none',
    size === 'sm' ? 'h-7 text-sm' : 'h-[34px] pointer-coarse:h-[42px]',
    children ? (size === 'sm' ? 'px-2.5' : 'px-3.5') : size === 'sm' ? 'w-7' : 'w-[34px] pointer-coarse:w-[42px]',
    looks[look],
    className,
  )
  const content = (
    <>
      {busy ? <LoaderCircle size={16} className="animate-spin" /> : Icon && <Icon size={16} strokeWidth={1.9} />}
      {children}
    </>
  )
  if (href) {
    const external = href.startsWith('/api/') || href.startsWith('http')
    return external ? (
      <a href={href} target="_blank" rel="noreferrer" className={classes} title={rest['aria-label']} aria-label={rest['aria-label']}>{content}</a>
    ) : (
      <Link href={href} className={classes} title={rest['aria-label']} aria-label={rest['aria-label']}>{content}</Link>
    )
  }
  return (
    <button type="button" title={rest['aria-label']} {...rest} disabled={disabled || busy} className={classes} onClick={(e) => (saves && stopAtUnread(e.currentTarget) ? e.preventDefault() : onClick?.(e))}>
      {content}
    </button>
  )
}

const tones: Record<Tone, string> = {
  plain: 'bg-sunken text-muted',
  accent: 'bg-accent-soft text-accent',
  good: 'bg-good-soft text-good',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
}
export const Badge = ({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) => <span className={cx('inline-flex items-center h-[20px] px-2 rounded-full text-xs font-medium whitespace-nowrap', tones[tone])}>{children}</span>

/** An amount in cents, right-aligned digits. `signed` colours negatives. */
export function Money({ cents, euro, signed, blankZero, className }: { cents: number | null | undefined; euro?: boolean; signed?: boolean; blankZero?: boolean; className?: string }) {
  if (cents === null || cents === undefined || (blankZero && cents === 0)) return null
  return <span className={cx('whitespace-nowrap tabular-nums', signed && cents < 0 && 'text-bad', className)}>{euro ? formatEuro(cents) : formatCents(cents)}</span>
}
/** Balance as accountants write it: "1.234,56 S". */
export const Saldo = ({ cents, className }: { cents: number; className?: string }) => (
  <span className={cx('whitespace-nowrap tabular-nums', className)}>
    {formatCents(Math.abs(cents))}
    <span className="inline-block w-4 text-right text-faint">{cents === 0 ? '' : cents > 0 ? 'S' : 'H'}</span>
  </span>
)

export const Card = ({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; /** No inner padding, for tables. */ flush?: boolean }) => (
  <section className={cx('bg-surface border border-line rounded-lg min-w-0', className)}>
    {(title || actions) && (
      <header className="flex max-md:flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 pt-3 pb-2">
        <h2 className="font-semibold text-base">{title}</h2>
        <div className="flex max-md:flex-wrap items-center gap-1.5">{actions}</div>
      </header>
    )}
    <div className={flush ? 'rounded-[inherit]' : cx('px-4 pb-4', !title && !actions && 'pt-4')}>{children}</div>
  </section>
)

/** One figure with its label; `delta` is a finished text such as "+4 % zum Vorjahr". */
export const Stat = ({ label, value, delta, tone = 'plain', href }: { label: ReactNode; value: ReactNode; delta?: ReactNode; tone?: Tone; href?: string }) => {
  const body = (
    <>
      <div className="text-sm text-muted">{label}</div>
      <div className="text-xl font-semibold tracking-tight mt-0.5">{value}</div>
      {delta && <div className={cx('text-sm mt-0.5', tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-muted')}>{delta}</div>}
    </>
  )
  const box = 'block bg-surface border border-line rounded-lg px-4 py-3 min-w-0'
  return href ? <Link href={href} className={cx(box, 'hover:border-line-strong')}>{body}</Link> : <div className={box}>{body}</div>
}
export const Stats = ({ children }: { children: ReactNode }) => <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">{children}</div>

export function Callout({ tone = 'accent', title, children, actions }: { tone?: Tone; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const Icon = tone === 'good' ? CheckCircle2 : tone === 'warn' || tone === 'bad' ? AlertTriangle : Info
  return (
    <div className={cx('flex gap-x-3 gap-y-2 rounded-lg px-4 py-3', Boolean(actions) && 'flex-wrap', tones[tone])}>
      <Icon size={18} className="shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1 basis-56">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className="text-text">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export const Empty = ({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: ReactNode; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center text-center py-14 px-6">
    {Icon && <Icon size={28} strokeWidth={1.5} className="text-faint mb-3" />}
    <div className="font-semibold">{title}</div>
    {children && <div className="text-muted max-w-[46ch] mt-1">{children}</div>}
    {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>
)

export const Spinner = ({ label = 'Lädt' }: { label?: string }) => (
  <div className="flex items-center justify-center gap-2 py-14 text-muted" role="status">
    <LoaderCircle size={18} className="animate-spin" /> {label}
  </div>
)

export const Progress = ({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'good' | 'warn' }) => (
  <div className="h-1.5 rounded-full bg-sunken overflow-hidden" role="progressbar" aria-valuenow={Math.round(value * 100)}>
    <div className={cx('h-full rounded-full transition-[width]', tone === 'good' ? 'bg-good' : tone === 'warn' ? 'bg-warn' : 'bg-accent')} style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` } as CSSProperties} />
  </div>
)

/** Label and value pairs. Empty values are left out. */
export const Facts = ({ items, columns = 1 }: { items: [label: ReactNode, value: ReactNode][]; columns?: 1 | 2 }) => (
  <dl className={cx('grid gap-x-8 gap-y-1.5', columns === 2 && 'md:grid-cols-2')}>
    {items
      .filter(([, v]) => v !== null && v !== undefined && v !== false && v !== '')
      .map(([label, value], i) => (
        <div key={i} className="flex justify-between gap-4 min-w-0">
          <dt className="text-muted shrink-0 max-w-[62%]">{label}</dt>
          <dd className="text-right min-w-0 break-words">{value}</dd>
        </div>
      ))}
  </dl>
)

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-sm border border-line-strong bg-surface text-xs font-sans text-muted">{children}</kbd>

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (value: T) => void; items: { value: T; label: ReactNode; count?: number }[] }) {
  const row = useRef<HTMLDivElement>(null)
  // The chosen one can lie outside a row that scrolls.
  useEffect(() => {
    const [box, tab] = [row.current, row.current?.querySelector<HTMLElement>('[aria-selected=true]')]
    if (box && tab && (tab.offsetLeft < box.scrollLeft || tab.offsetLeft + tab.offsetWidth > box.scrollLeft + box.clientWidth)) box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2
  }, [value, items.length])
  return (
    <div ref={row} role="tablist" className="relative flex gap-5 border-b border-line overflow-x-auto no-print">
      {items.map((item) => (
        <button key={item.value} type="button" role="tab" aria-selected={item.value === value} onClick={() => onChange(item.value)} className={cx('pb-2 -mb-px border-b-2 whitespace-nowrap font-medium', item.value === value ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text')}>
          {item.label}
          {item.count !== undefined && <span className="ml-1.5 text-faint font-normal">{item.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Segmented<T extends string>({ value, onChange, items, label }: { value: T; onChange: (value: T) => void; items: { value: T; label: ReactNode }[]; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-md:flex-wrap p-0.5 rounded-md bg-sunken border border-line">
      {items.map((item) => (
        <button key={item.value} type="button" role="radio" aria-checked={item.value === value} onClick={() => onChange(item.value)} className={cx('h-7 pointer-coarse:h-9 px-3 rounded-sm text-sm font-medium whitespace-nowrap', item.value === value ? 'bg-surface shadow-(--shadow) text-text' : 'text-muted hover:text-text')}>
          {item.label}
        </button>
      ))}
    </div>
  )
}

/** A disclosure for detail most people skip. */
export function Details({ label, children, open: initially = false }: { label: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initially)
  return (
    <div>
      <button type="button" className="font-medium text-accent" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  )
}

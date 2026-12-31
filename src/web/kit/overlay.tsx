import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type LucideIcon, X } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import { Button } from './basics.tsx'
import { cx } from './cx.ts'
import { stopAtUnread } from './unread.tsx'

interface OverlayProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  /** One line below the title. */
  hint?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current
    if (open && node && !node.open) {
      node.showModal()
      // React applies autoFocus before the dialog is open. So here: the first field, or the action of a question.
      const field = ':is(input, select, textarea):not(:disabled)'
      const target = node.querySelector<HTMLElement>(node.matches('.modal') ? field : `form ${field}`) ?? (node.matches('.modal') ? node.querySelector<HTMLElement>('footer button:last-child') : null)
      target?.focus()
    }
    if (!open && node?.open) node.close()
  }, [open])
  return ref
}

const Head = ({ title, hint, onClose }: Pick<OverlayProps, 'title' | 'hint' | 'onClose'>) => (
  <header className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
    <div className="min-w-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {hint && <p className="text-muted">{hint}</p>}
    </div>
    <Button look="quiet" icon={X} aria-label="Schließen" onClick={onClose} className="-mr-2 -mt-0.5" />
  </header>
)

// Only its own "cancel" closes a window: a file input inside sends one as well when nobody picks a file.
/** Centred, for one decision or a short form. */
export function Dialog({ open, onClose, title, hint, children, footer, size = 'md' }: OverlayProps) {
  const ref = useModal(open)
  if (!open) return null
  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => e.target === ref.current && onClose()} className={cx('modal pop m-auto w-[calc(100vw-24px)] max-h-[calc(100dvh-24px)] p-0 overflow-hidden', { sm: 'max-w-[420px]', md: 'max-w-[600px]', lg: 'max-w-[860px]', xl: 'max-w-[1160px]' }[size])}>
      <div className="flex flex-col max-h-[calc(100dvh-26px)]">
        <Head title={title} hint={hint} onClose={onClose} />
        <div className="relative px-5 pb-5 overflow-y-auto">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-line">{footer}</footer>}
      </div>
    </dialog>
  )
}

/** From the right, for a record and its details while the list stays visible. */
export function Sheet({ open, onClose, title, hint, children, footer, size = 'md' }: OverlayProps) {
  const ref = useModal(open)
  if (!open) return null
  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => e.target === ref.current && onClose()} onClick={(e) => e.target === ref.current && !stopAtUnread(ref.current) && onClose()} className={cx('sheet m-0 ml-auto h-dvh max-h-none w-full p-0 bg-surface border-l border-line', { sm: 'max-w-[400px]', md: 'max-w-[560px]', lg: 'max-w-[780px]', xl: 'max-w-[1080px]' }[size])}>
      <div className="flex flex-col h-full">
        <Head title={title} hint={hint} onClose={onClose} />
        <div className="relative flex-1 px-5 pb-6 overflow-y-auto">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-line">{footer}</footer>}
      </div>
    </dialog>
  )
}

export interface MenuItem {
  label: ReactNode
  icon?: LucideIcon
  onSelect?: () => void
  href?: string
  danger?: boolean
  disabled?: boolean
}

/** A button that opens a list of actions. `false` entries are skipped, so conditions fit inline. */
export function Menu({ trigger, items, align = 'end' }: { trigger: (props: { onClick: () => void; 'aria-expanded': boolean; id: string }) => ReactNode; items: (MenuItem | false | null)[]; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const node = box.current!
    node.showPopover()
    const anchor = document.getElementById(id)!.getBoundingClientRect()
    const { width, height } = node.getBoundingClientRect()
    node.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, align === 'end' ? anchor.right - width : anchor.left))}px`
    node.style.top = `${anchor.bottom + height + 8 > innerHeight ? Math.max(8, anchor.top - height - 4) : anchor.bottom + 4}px`
    node.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true })
  }, [open, id, align])
  return (
    <>
      {trigger({ onClick: () => setOpen(!open), 'aria-expanded': open, id })}
      {open && (
        <div ref={box} popover="auto" role="menu" onToggle={(e) => (e as unknown as ToggleEvent).newState === 'closed' && setOpen(false)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]')]
            all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
          }}
          className="pop fixed inset-auto m-0 p-1 min-w-48 max-h-[70vh] overflow-y-auto"
        >
          {items.filter((i): i is MenuItem => Boolean(i)).map((item, index) => {
            const body = <>{item.icon && <item.icon size={16} strokeWidth={1.8} />}{item.label}</>
            const classes = cx('flex w-full items-center gap-2.5 h-8 pointer-coarse:h-10 px-2.5 rounded-md text-left hover:bg-hover focus:bg-hover outline-none disabled:opacity-40', item.danger && 'text-bad')
            return item.href ? (
              <a key={index} role="menuitem" href={item.href} target={item.href.startsWith('/api/') ? '_blank' : undefined} rel="noreferrer" className={classes} onClick={() => setOpen(false)}>{body}</a>
            ) : (
              <button key={index} type="button" role="menuitem" disabled={item.disabled} className={classes} onClick={() => (setOpen(false), item.onSelect?.())}>{body}</button>
            )
          })}
        </div>
      )}
    </>
  )
}

/** `if (await confirm({ title: 'Stapel festschreiben?', text: '…', action: 'Festschreiben' })) …` */
export function confirm(options: { title: string; text?: ReactNode; action: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const done = (answer: boolean) => {
      root.unmount()
      host.remove()
      resolve(answer)
    }
    root.render(
      <Dialog open size="sm" title={options.title} onClose={() => done(false)}
        footer={<><Button onClick={() => done(false)}>Abbrechen</Button><Button autoFocus look={options.danger ? 'danger' : 'primary'} onClick={() => done(true)}>{options.action}</Button></>}>
        <div className="text-muted">{options.text}</div>
      </Dialog>,
    )
  })
}

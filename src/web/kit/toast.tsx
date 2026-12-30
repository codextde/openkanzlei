import { useSyncExternalStore } from 'react'
import { cx } from './cx.ts'

interface Toast {
  id: number
  text: string
  tone: 'plain' | 'bad'
  action?: { label: string; run: () => void }
}
let toasts: Toast[] = []
let next = 1
const listeners = new Set<() => void>()
const set = (value: Toast[]) => {
  toasts = value
  listeners.forEach((l) => l())
}

export function toast(text: string, tone: Toast['tone'] = 'plain', action?: Toast['action']) {
  const id = next++
  set([...toasts.slice(-2), { id, text, tone, action }])
  setTimeout(() => set(toasts.filter((t) => t.id !== id)), tone === 'bad' || action ? 7000 : 3200)
}

export function Toasts() {
  const list = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => toasts)
  return (
    <div role="status" aria-live="polite" popover="manual" ref={(node) => void (node && list.length ? node.showPopover() : node?.matches(':popover-open') && node.hidePopover())} className="fixed inset-x-0 top-auto bottom-6 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] m-auto w-fit max-w-[min(92vw,520px)] bg-transparent border-0 overflow-visible">
      <div className="flex flex-col items-center gap-2">
        {list.map((t) => (
          <div key={t.id} className={cx('pop modal-in flex items-center gap-4 px-4 py-2.5 text-base', t.tone === 'bad' && 'text-bad')}>
            <span>{t.text}</span>
            {t.action && (
              <button type="button" className="font-medium text-accent" onClick={() => (t.action!.run(), set(toasts.filter((x) => x.id !== t.id)))}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

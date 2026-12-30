import { createContext, type KeyboardEvent, type ReactNode, useContext, useId, useLayoutEffect, useRef, useState } from 'react'

/** What a control knows of the label around it; `tell` puts a sentence below the control. */
export const FieldContext = createContext<{ id?: string; invalid?: boolean; tell?: (source: string, problem: string | null) => void }>({})

/**
 * Asked before anything is saved: is there a field nearby whose text cannot be read? Then it gets the cursor and says why, and the answer is true.
 * Buttons that save, `Form` and `Sheet` ask by themselves; only own key handlers have to.
 */
export function stopAtUnread(near: Element | null): boolean {
  const scope = near?.closest('dialog') ?? near?.closest('form') ?? near?.closest('main') ?? document
  const field = scope.querySelector<HTMLElement>('[data-unread]:not(:disabled)')
  field?.focus()
  field?.dispatchEvent(new Event('invalid', { cancelable: true }))
  return Boolean(field)
}

/**
 * For every control that reads what is typed. While there is a `problem`, the text stays, is marked and stops Enter and saving.
 * The sentence shows once the person is done typing: after Enter, after leaving the field, or when something was to be saved. `atOnce` when the caller has waited for that.
 */
export function useUnread(problem: string | null, atOnce = false) {
  const { id, invalid, tell } = useContext(FieldContext)
  const source = useId()
  const [done, setDone] = useState(false)
  if (done && !problem) setDone(false)
  const said = done || atOnce ? problem : null
  useLayoutEffect(() => {
    if (!tell || !said) return
    tell(source, said)
    return () => tell(source, null)
  }, [tell, source, said])
  const say = () => setDone(Boolean(problem))
  return {
    props: { id, 'aria-invalid': Boolean(problem) || invalid || undefined, 'data-unread': problem ? '' : undefined, onInvalid: say },
    look: problem ? 'peer/unread text-bad!' : '',
    say,
    /** Enter goes nowhere from here. */
    stops(e: KeyboardEvent): boolean {
      if (!problem || e.key !== 'Enter') return false
      e.preventDefault()
      e.stopPropagation()
      say()
      return true
    },
    note: said && !tell ? <Note>{said}</Note> : null,
  }
}

/** The sentence for a control without a label, as in tables: over the page while the cursor is in the control. */
function Note({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    const place = () => {
      const { left, right, bottom } = node.previousElementSibling!.getBoundingClientRect()
      const half = left > innerWidth / 2
      Object.assign(node.style, { top: `${bottom + 4}px`, left: half ? 'auto' : `${left}px`, right: half ? `${innerWidth - right}px` : 'auto' })
    }
    node.showPopover()
    place()
    addEventListener('scroll', place, true)
    return () => removeEventListener('scroll', place, true)
  }, [])
  return <span ref={ref} popover="manual" role="alert" className="pop hidden peer-focus/unread:block fixed bottom-auto m-0 px-2.5 py-1.5 text-sm text-bad text-left">{children}</span>
}

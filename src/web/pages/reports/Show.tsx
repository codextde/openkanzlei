import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Slide } from '~/core/reports/talk.ts'
import { cx } from '../../kit/index.ts'
import { SlideView } from './SlideView.tsx'

/** The slides on the whole screen: arrow keys, space, click or tap; Esc ends it. */
export function Show({ slides, start, onClose }: { slides: Slide[]; start: number; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(start)
  const [awake, setAwake] = useState(true)
  const go = (by: number) => setAt((n) => Math.min(slides.length - 1, Math.max(0, n + by)))
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const element = box.current!
    element.focus()
    // Without permission for full screen the window is used.
    void element.requestFullscreen?.().catch(() => {})
    const onChange = () => !document.fullscreenElement && close.current()
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (document.fullscreenElement) void document.exitFullscreen()
    }
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => setAwake(false), 2500)
    return () => clearTimeout(timer)
  }, [awake, at])

  const keys: Record<string, () => void> = {
    ArrowRight: () => go(1), ArrowDown: () => go(1), PageDown: () => go(1), ' ': () => go(1), Enter: () => go(1), ArrowLeft: () => go(-1), ArrowUp: () => go(-1), PageUp: () => go(-1), Backspace: () => go(-1),
    Home: () => setAt(0), End: () => setAt(slides.length - 1), Escape: onClose,
  }
  const button = 'grid place-items-center size-11 rounded-md text-muted hover:text-text hover:bg-hover disabled:opacity-30'
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label="Präsentation" tabIndex={-1} onMouseMove={() => setAwake(true)}
      onKeyDown={(e) => { const act = keys[e.key]; if (act && !e.metaKey && !e.ctrlKey) (e.preventDefault(), act()) }}
      className={cx('fixed inset-0 z-50 bg-surface grid place-items-center outline-none', !awake && 'cursor-none')}>
      <div className="w-[min(100vw,177.78vh)]" onClick={(e) => go(e.clientX < innerWidth / 3 ? -1 : 1)}><SlideView slide={slides[at]!} /></div>
      <div className={cx('absolute bottom-3 right-4 flex items-center gap-1 transition-opacity', awake ? 'opacity-100' : 'opacity-0 focus-within:opacity-100')}>
        <button type="button" aria-label="Zurück" className={button} disabled={at === 0} onClick={() => go(-1)}><ChevronLeft size={22} /></button>
        <span className="text-muted tabular-nums px-1">{at + 1} / {slides.length}</span>
        <button type="button" aria-label="Weiter" className={button} disabled={at === slides.length - 1} onClick={() => go(1)}><ChevronRight size={22} /></button>
        <button type="button" aria-label="Beenden" className={button} onClick={onClose}><X size={22} /></button>
      </div>
    </div>
  )
}

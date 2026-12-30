import { BookOpen, CircleQuestionMark, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useLocation } from 'wouter'
import { type Audience, helpFor } from '~/core/handbook/parse.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Spinner } from '../../kit/index.ts'
import { ChapterView } from './ChapterView.tsx'
import { closeHelp, openHelp, toggleHelp, useHelp } from './help.ts'
import { HelpSearch } from './HelpSearch.tsx'

export const HelpButton = ({ className }: { className?: string }) => {
  const { open } = useHelp()
  return <Button look="quiet" icon={CircleQuestionMark} aria-expanded={open} title="Hilfe zu dieser Seite (F1)" className={className} onClick={toggleHelp}>Hilfe</Button>
}

/** F1 opens the help wherever one is. */
export function useHelpKey(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') (e.preventDefault(), toggleHelp())
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

/** Beside the page, so that people can read a step and do it. On small screens over it. */
export function HelpPanel({ base }: { base: string }) {
  const { open } = useHelp()
  return open ? <Panel base={base} /> : null
}
function Panel({ base }: { base: string }) {
  const me = useMe()
  const help = useHelp()
  const [location] = useLocation()
  const { data: chapters } = api.assistant.handbook.use()
  const box = useRef<HTMLElement>(null)
  useEffect(() => box.current?.focus({ preventScroll: true }), [])
  const fitting = chapters && helpFor(chapters, `${base}${location === '/' && base ? '' : location}`, me.kind as Audience)
  const shown = help.chapter ? { chapter: help.chapter, anchor: help.anchor } : (fitting ?? (chapters?.[0] && { chapter: chapters[0].key, anchor: '' }))
  const full = `~${me.kind === 'staff' ? '' : '/ich'}/hilfe`
  const other = fitting && shown && fitting.chapter !== shown.chapter ? chapters.find((c) => c.key === fitting.chapter) : undefined
  return (
    <aside ref={box} tabIndex={-1} aria-label="Hilfe" onKeyDown={(e) => e.key === 'Escape' && closeHelp()} className="no-print outline-none bg-bg flex flex-col fixed inset-0 z-50 lg:static lg:z-auto lg:w-[380px] lg:shrink-0 lg:border-l lg:border-line">
      <header className="h-12 shrink-0 border-b border-line flex items-center gap-1 pl-4 pr-2">
        <span className="font-semibold flex-1">Hilfe</span>
        <Button size="sm" look="quiet" icon={BookOpen} href={shown ? `${full}/${shown.chapter}` : full}>Ganzes Handbuch</Button>
        <Button size="sm" look="quiet" icon={X} aria-label="Hilfe schließen" onClick={closeHelp} />
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-8">
        {!chapters || !shown ? <Spinner /> : (
          <HelpSearch page={document.title.split(' · ')[0]}>
            {other && <button type="button" className="text-left text-accent hover:underline" onClick={() => openHelp()}>Zur offenen Seite: {other.title}</button>}
            <ChapterView compact chapter={shown.chapter} anchor={shown.anchor} onChapter={openHelp} />
          </HelpSearch>
        )}
      </div>
    </aside>
  )
}

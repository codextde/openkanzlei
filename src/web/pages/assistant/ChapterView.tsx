import { useEffect, useRef } from 'react'
import { api } from '../../api.ts'
import { Callout, cx, Spinner } from '../../kit/index.ts'
import { Markdown } from './Markdown.tsx'

/** One chapter, scrolled to the section that was asked for. */
export function ChapterView({ chapter, anchor, onChapter, compact }: { chapter: string; anchor: string; onChapter: (chapter: string, anchor: string) => void; compact?: boolean }) {
  const { data, error } = api.assistant.chapter.use({ key: chapter }, { keepPrevious: false })
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!data) return
    if (anchor) box.current?.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`)?.scrollIntoView({ block: 'start' })
    else box.current?.closest('.overflow-y-auto')?.scrollTo({ top: 0 })
  }, [data, anchor])
  if (error) return <Callout tone="warn">{error.message}</Callout>
  if (!data) return <Spinner />
  const [intro, ...sections] = data.sections
  return (
    <article ref={box} className="flex flex-col gap-3 min-w-0">
      <h2 className={cx('font-semibold tracking-tight', compact ? 'text-lg' : 'text-xl')}>{data.title}</h2>
      <Markdown text={intro!.text} onChapter={onChapter} />
      {sections.length > 2 && (
        <nav aria-label="In diesem Kapitel" className="no-print flex flex-wrap gap-1.5">
          {sections.map((s) => <button key={s.anchor} type="button" onClick={() => onChapter(chapter, s.anchor)} className="rounded-full border border-line px-2.5 py-0.5 text-sm text-muted hover:text-text hover:border-line-strong text-left">{s.title}</button>)}
        </nav>
      )}
      {sections.map((s) => (
        <section key={s.anchor} data-anchor={s.anchor} className="flex flex-col gap-3 pt-4 mt-1 border-t border-line scroll-mt-14">
          <h3 className="font-semibold text-base">{s.title}</h3>
          <Markdown text={s.text} onChapter={onChapter} />
        </section>
      ))}
    </article>
  )
}

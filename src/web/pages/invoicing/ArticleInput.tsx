import { useEffect, useMemo, useRef, useState } from 'react'
import { formatCents } from '~/core/money.ts'
import { cx } from '../../kit/index.ts'
import type { Article } from './shared.tsx'

/** Free text that offers articles while typing: Enter takes the marked one, leaving the field keeps what was written. */
export function ArticleInput({ value, onChange, onPick, articles, placeholder, autoFocus, invalid }: { value: string; onChange: (text: string) => void; onPick: (article: Article) => void; articles: Article[]; placeholder?: string; autoFocus?: boolean; invalid?: boolean }) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(-1)
  const list = useRef<HTMLDivElement>(null)
  const matches = useMemo(() => {
    if (!open) return []
    const words = value.toLowerCase().split(/\s+/).filter(Boolean)
    return articles.filter((a) => words.every((w) => `${a.number} ${a.name} ${a.category ?? ''}`.toLowerCase().includes(w))).slice(0, 40)
  }, [open, value, articles])
  useEffect(() => void list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [index])
  const take = (article: Article) => (onPick(article), setOpen(false), setIndex(-1))
  return (
    <div className="relative min-w-0">
      <input type="text" role="combobox" aria-expanded={open && matches.length > 0} aria-label="Bezeichnung" aria-invalid={invalid || undefined} autoComplete="off" autoFocus={autoFocus} className="control" placeholder={placeholder} value={value}
        onFocus={() => setOpen(true)} onBlur={() => (setOpen(false), setIndex(-1))} onChange={(e) => (onChange(e.target.value), setOpen(true), setIndex(e.target.value.trim() ? 0 : -1))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), setOpen(true), setIndex((i) => Math.max(-1, Math.min(matches.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))))
          else if (e.key === 'Enter' && matches[index]) (e.preventDefault(), take(matches[index]))
          else if (e.key === 'Escape' && open) (e.preventDefault(), setOpen(false))
        }}
      />
      {open && matches.length > 0 && (
        <div ref={list} role="listbox" className="pop absolute z-30 left-0 top-full mt-1 w-max min-w-full max-w-[min(520px,86vw)] max-h-72 overflow-y-auto p-1">
          {matches.map((a, i) => (
            <div key={a.id} role="option" aria-selected={i === index} onPointerDown={(e) => (e.preventDefault(), take(a))} onPointerMove={() => setIndex(i)} className={cx('flex items-baseline gap-3 px-2.5 py-1.5 rounded-md cursor-pointer', i === index && 'bg-hover')}>
              <span className="text-faint shrink-0 w-14 truncate">{a.number}</span>
              <span className="truncate flex-1">{a.name}</span>
              <span className="text-muted shrink-0">{formatCents(a.price)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

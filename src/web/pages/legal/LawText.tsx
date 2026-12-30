import { useEffect, useRef } from 'react'
import { cx } from '../../kit/index.ts'

type Group = { type: 'line'; depth: number; text: string } | { type: 'title'; text: string } | { type: 'table'; rows: string[][] }
function groupsOf(text: string): Group[] {
  const groups: Group[] = []
  for (const line of text.split('\n')) {
    const body = line.replace(/^\t+/, '')
    const last = groups.at(-1)
    if (body.includes(' | ')) {
      const row = body.split(' | ')
      if (last?.type === 'table') last.rows.push(row)
      else groups.push({ type: 'table', rows: [row] })
    } else groups.push(body.startsWith('# ') ? { type: 'title', text: body.slice(2) } : { type: 'line', depth: line.length - body.length, text: body })
  }
  return groups
}

/** Text of a paragraph or a decision as `linesOf` keeps it. `part` is the Absatz a quotation names, or with `numbered` the number as in "AEAO zu § 122 Nr. 1.7": it is marked and scrolled to. */
export function LawText({ text, part, numbered }: { text: string; part?: string | null; numbered?: boolean }) {
  const marked = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    // The heading stays in sight as long as the Absatz does.
    if (marked.current && marked.current.getBoundingClientRect().top > innerHeight * 0.65) marked.current.scrollIntoView({ block: 'center' })
  }, [text, part])
  const marks = numbered ? /^(\d+(?:\.\d+)*)\.?\s/ : /^\((\d+[a-z]?)\)/
  let current: string | null = null
  return (
    <div className="flex flex-col gap-2 leading-relaxed max-w-[75ch]">
      {groupsOf(text).map((g, i) => {
        if (g.type === 'title') return <h3 key={i} className="font-semibold mt-3 first:mt-0">{g.text}</h3>
        if (g.type === 'table') return <div key={i} className="overflow-x-auto"><table className="text-sm border-collapse"><tbody>{g.rows.map((r, n) => <tr key={n} className="border-b border-line last:border-0">{r.map((c, k) => <td key={k} className="py-1 pr-5 align-top">{c}</td>)}</tr>)}</tbody></table></div>
        const begins = numbered || g.depth === 0 ? marks.exec(g.text)?.[1] : undefined
        if (begins) current = begins
        const on = Boolean(part) && current === part
        const [, margin, rest] = /^\[(\d+)\] ([\s\S]*)$/.exec(g.text) ?? []
        return (
          <p key={i} ref={on && begins ? marked : undefined} style={{ marginLeft: g.depth * 22 - (on ? 8 : 0) }} className={cx(on && 'bg-accent-soft -mr-2 px-2 rounded', margin && 'flex gap-3')}>
            {margin ? <><span className="text-sm text-faint tabular-nums w-7 shrink-0 text-right pt-0.5">{margin}</span><span className="min-w-0">{rest}</span></> : g.text}
          </p>
        )
      })}
    </div>
  )
}

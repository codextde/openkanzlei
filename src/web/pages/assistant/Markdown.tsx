import { Fragment, type ReactNode, useContext } from 'react'
import { Link } from 'wouter'
import { pagePath } from '~/core/handbook/parse.ts'
import { type Block, blocks, type Inline } from '~/core/handbook/markdown.ts'
import { api } from '../../api.ts'
import { ClientContext, useCan } from '../../context.tsx'
import { cx, Menu } from '../../kit/index.ts'
import { pages } from '../../registry.ts'
import { useVisiblePages } from '../../shell/Shell.tsx'
import { openHelp } from './help.ts'

const linkClass = 'text-accent hover:underline text-left'

/** "/m/:id/bank" as a way to that page: of the open client, or of one picked from the list. Plain text for people who may not see it. */
function PageLink({ target, children }: { target: string; children: string }) {
  const [path = '', query] = target.split('?')
  const page = pages.find((p) => pagePath(p.scope, p.path) === path)
  const visible = useVisiblePages(page?.scope ?? 'firm').some((p) => pagePath(p.scope, p.path) === path)
  const may = useCan(page?.permission ?? 'stammdaten:read')
  const scope = useContext(ClientContext)
  const clients = api.clients.list.use(page?.scope === 'client' && !scope ? {} : false)
  if (!page || !visible || (page.permission && !may)) return children
  // The page of one record needs its number; the list above it is as far as a link can go.
  const open = `${path.replace(/\/:(?!id\b)\w+$|(?<!^\/m)\/:id$/, '')}${query ? `?${query}` : ''}`
  if (page.scope !== 'client') return <Link href={`~${open}`} className={linkClass}>{children}</Link>
  const at = (id: number) => open.replace('/m/:id', `/m/${id}`)
  if (scope) return <Link href={`~${at(scope.client.id)}`} className={linkClass}>{children}</Link>
  const list = clients.data ?? []
  if (list.length === 1) return <Link href={`~${at(list[0]!.id)}`} className={linkClass}>{children}</Link>
  return <Menu align="start" trigger={(p) => <button type="button" {...p} title="Für welchen Mandanten?" className={linkClass}>{children}</button>} items={list.slice(0, 60).map((c) => ({ label: `${c.number}  ${c.name}`, href: at(c.id) }))} />
}

/** Text of the handbook and of the assistant. `link` shows the kinds of links only one place knows. */
export function Markdown({ text, link, onChapter = openHelp }: { text: string; link?: (part: Extract<Inline, { type: 'link' }>) => ReactNode; onChapter?: (chapter: string, anchor: string) => void }) {
  const show = (part: Inline, key: number): ReactNode => {
    if (part.type === 'strong') return <strong key={key} className="font-semibold">{part.text}</strong>
    if (part.type === 'code') return <code key={key} className="tabular-nums break-all">{part.text}</code>
    if (part.type === 'text') return <Fragment key={key}>{part.text}</Fragment>
    if (part.kind === 'seite') return <PageLink key={key} target={part.target}>{part.text}</PageLink>
    if (part.kind === 'kapitel') {
      const [chapter = '', anchor = ''] = part.target.split('#')
      return <button key={key} type="button" className={linkClass} onClick={() => onChapter(chapter, anchor)}>{part.text}</button>
    }
    return <Fragment key={key}>{link?.(part) ?? part.text}</Fragment>
  }
  return <div className="flex flex-col gap-3 leading-relaxed">{blocks(text).map((block, i) => <Part key={i} block={block} show={show} />)}</div>
}

function Part({ block, show }: { block: Block; show: (part: Inline, key: number) => ReactNode }) {
  if (block.type === 'title') return <p className="font-semibold mt-1">{block.content.map(show)}</p>
  if (block.type === 'text') return <p className="whitespace-pre-line">{block.content.map(show)}</p>
  if (block.type === 'list') {
    const List = block.ordered ? 'ol' : 'ul'
    return <List className={cx('pl-5 flex flex-col gap-1.5', block.ordered ? 'list-decimal' : 'list-disc')}>{block.items.map((item, i) => <li key={i}>{item.map(show)}</li>)}</List>
  }
  const side = (i: number) => (block.right[i] ? 'text-right tabular-nums whitespace-nowrap' : 'text-left')
  return (
    <div className="overflow-x-auto">
      <table className="text-sm border-collapse">
        <thead><tr>{block.head.map((cell, i) => <th key={i} className={cx('font-medium text-muted py-1.5 pr-6 last:pr-0 border-b border-line-strong align-bottom', side(i))}>{cell.map(show)}</th>)}</tr></thead>
        <tbody>{block.rows.map((row, r) => <tr key={r} className="border-b border-line last:border-0">{row.map((cell, i) => <td key={i} className={cx('py-1.5 pr-6 last:pr-0 align-top', side(i))}>{cell.map(show)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

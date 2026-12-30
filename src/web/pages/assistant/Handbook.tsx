import { FileDown, Printer } from 'lucide-react'
import { useParams, useLocation, useSearch } from 'wouter'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, cx, Page, Select, Spinner } from '../../kit/index.ts'
import { ChapterView } from './ChapterView.tsx'
import { HelpSearch } from './HelpSearch.tsx'

/** The whole handbook: all chapters, search and questions, print and PDF. */
export default function Handbook() {
  const me = useMe()
  const { kapitel } = useParams<{ kapitel?: string }>()
  const anchor = new URLSearchParams(useSearch()).get('stelle') ?? ''
  const [, go] = useLocation()
  const { data: chapters } = api.assistant.handbook.use()
  if (!chapters) return <Spinner />
  const current = chapters.find((c) => c.key === kapitel) ?? chapters[0]!
  const open = (chapter: string, at = '') => go(`/hilfe/${chapter}${at ? `?stelle=${at}` : ''}`)
  const groups = [...new Set(chapters.map((c) => c.group))]
  return (
    <Page title="Hilfe" hint={me.kind === 'staff' ? 'Handbuch und Antworten zum Programm. Auf jeder Seite öffnet F1 das passende Kapitel.' : 'So arbeiten Sie mit Ihrem Zugang.'} actions={<><Button icon={Printer} onClick={() => print()}>Kapitel drucken</Button><Button icon={FileDown} href="/api/assistant/handbook.pdf">Alles als PDF</Button></>}>
      <div className="grid gap-6 lg:grid-cols-[230px_minmax(0,760px)] items-start">
        <div className="lg:hidden no-print"><Select aria-label="Kapitel" value={current.key} options={chapters.map((c) => ({ value: c.key, label: c.title }))} onChange={(key) => open(key)} /></div>
        <nav aria-label="Kapitel" className="no-print max-lg:hidden sticky top-5 max-h-[calc(100dvh-40px)] overflow-y-auto flex flex-col gap-3">
          {groups.map((g) => (
            <div key={g}>
              <h2 className="text-xs font-medium text-faint px-2.5 mb-0.5">{g}</h2>
              {chapters.filter((c) => c.group === g).map((c) => <button key={c.key} type="button" aria-current={c.key === current.key || undefined} onClick={() => open(c.key)} className={cx('block w-full text-left rounded-md px-2.5 py-1', c.key === current.key ? 'bg-accent-soft text-accent font-medium' : 'hover:bg-hover')}>{c.title}</button>)}
            </div>
          ))}
        </nav>
        <HelpSearch onOpen={open}><ChapterView key={current.key} chapter={current.key} anchor={anchor} onChapter={open} /></HelpSearch>
      </div>
    </Page>
  )
}

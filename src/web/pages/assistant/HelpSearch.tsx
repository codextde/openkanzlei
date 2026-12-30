import { CircleQuestionMark, CornerDownLeft, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Form, Spinner, TextInput } from '../../kit/index.ts'
import { openHelp } from './help.ts'
import { Markdown } from './Markdown.tsx'
import { sentTo } from './sentTo.ts'

type Hit = Out<'assistant', 'searchHandbook'>[number]
type Go = (chapter: string, anchor: string) => void

function Hits({ hits, onOpen }: { hits: Hit[]; onOpen: Go }) {
  return (
    <ul className="flex flex-col">
      {hits.map((h) => (
        <li key={`${h.chapter}#${h.anchor}`} className="border-b border-line last:border-0">
          <button type="button" className="w-full text-left py-2.5 px-2 -mx-2 rounded-md hover:bg-hover" onClick={() => onOpen(h.chapter, h.anchor)}>
            <span className="block font-medium">{h.title}</span>
            {h.anchor && <span className="block text-xs text-muted">{h.chapterTitle}</span>}
            <span className="block text-sm text-muted mt-0.5">{h.snippet}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** One line for words and questions. Passages appear while typing, Enter asks the model when there is one. */
export function HelpSearch({ page, onOpen = openHelp, children, autoFocus }: { page?: string; onOpen?: Go; /** Shown as long as nothing is typed. */ children: React.ReactNode; autoFocus?: boolean }) {
  const [text, setText] = useState('')
  const [words, setWords] = useState('')
  const { data: state } = api.assistant.helpState.use()
  const ask = api.assistant.askHelp.useMutation()
  const found = api.assistant.searchHandbook.use(words.length > 1 ? { text: words } : false)
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 180)
    return () => clearTimeout(timer)
  }, [text])
  const change = (next: string) => (setText(next), ask.reset())
  const open: Go = (chapter, anchor) => (change(''), onOpen(chapter, anchor))
  const smart = state?.blocked === null
  const asked = text.trim().length > 1
  const hits = ask.data?.hits ?? found.data
  return (
    <div className="flex flex-col gap-2 min-w-0">
      <Form className="no-print sticky top-0 z-10 bg-bg py-2.5 flex gap-2" onSubmit={() => asked && ask.mutate({ question: text.trim(), page })}>
        <div className="relative flex-1">
          <TextInput autoFocus={autoFocus} aria-label="Frage oder Stichwort" placeholder="Frage oder Stichwort" value={text} onChange={change} className="pr-9" />
          {text && <Button size="sm" look="quiet" icon={X} aria-label="Leeren" className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => change('')} />}
        </div>
        {smart && <Button type="submit" icon={CornerDownLeft} busy={ask.isPending} disabled={!asked} aria-label="Fragen" />}
      </Form>
      {!asked ? children : (
        <>
          {smart && !ask.data && !ask.isPending && <p className="text-xs text-muted">Enter schreibt eine Antwort aus dem Handbuch. {sentTo(state, 'Frage und Auszüge')}</p>}
          {ask.isPending && <Spinner label="Liest im Handbuch" />}
          {ask.data?.answer && <div className="rounded-lg border border-line bg-surface px-4 py-3"><Markdown text={ask.data.answer} onChapter={open} /></div>}
          {ask.data && !ask.data.answer && <Callout>{ask.data.reason} {ask.data.hits.length > 0 && 'Das sind die passendsten Stellen im Handbuch.'}</Callout>}
          {hits && (hits.length > 0 ? <section>{ask.data?.answer && <h3 className="text-sm text-muted mb-1">Stellen im Handbuch</h3>}<Hits hits={hits} onOpen={open} /></section> : (
            <div className="text-muted py-4 flex gap-2"><CircleQuestionMark size={18} className="shrink-0 mt-0.5" /><p>Dazu steht nichts im Handbuch. Versuchen Sie ein anderes Wort, zum Beispiel den Namen der Seite.</p></div>
          ))}
        </>
      )}
    </div>
  )
}

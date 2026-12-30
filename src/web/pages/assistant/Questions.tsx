import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Copy, FileText, LoaderCircle, MessageSquarePlus, Square, Trash2, X } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { plain } from '~/core/handbook/markdown.ts'
import { Button, Callout, confirm, cx, Details, Page, Select, Spinner, Tabs, TextArea } from '../../kit/index.ts'
import { titleOf } from '../documents/parts.tsx'
import { Answer } from './Answer.tsx'
import { useAsk } from './ask.ts'
import { Blocked } from './Blocked.tsx'
import { KeepAnswer } from './KeepAnswer.tsx'
import { PickDocument, useDocument } from './PickDocument.tsx'
import { Recipes } from './Recipes.tsx'
import { sentTo } from './sentTo.ts'

type Message = Out<'assistant', 'chat'>['messages'][number]

const examples = {
  document: ['Erklären Sie mir dieses Dokument in einfachen Worten.', 'Was ist zu tun, und bis wann?', 'Passt das zu dem, was gebucht ist?'],
  staff: ['Erklären Sie die aktuelle BWA in einfachen Worten, so wie ich sie dem Mandanten schicken kann.', 'Was hat sich gegenüber dem Vorjahr am stärksten verändert?', 'Welche Kunden zahlen zu spät, und um wie viel geht es?', 'Welche Buchungen auf den Aufwandskonten fallen aus dem Rahmen?'],
  client: ['Wie läuft mein Betrieb dieses Jahr, verglichen mit dem Vorjahr?', 'Welche Rechnungen haben meine Kunden noch nicht bezahlt?', 'Wofür habe ich dieses Jahr am meisten ausgegeben?'],
}

/** Talks about the books of one client, and the firm's own assistants. */
export default function Questions() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [params, setParams] = useSearchParams()
  const chatId = Number(params.get('gespraech')) || null
  const recipes = staff && params.get('ansicht') === 'assistenten'
  const { data: state } = api.assistant.state.use({ clientId: client.id })
  const { data: chats } = api.assistant.chats.use({ clientId: client.id })
  const open = (id: number | null) => setParams(id ? { gespraech: String(id) } : {})
  const asking = useAsk(open)
  const remove = api.assistant.removeChat.useMutation({ success: 'Gespräch gelöscht', onSuccess: () => open(null) })
  const drop = async () => (await confirm({ title: 'Gespräch löschen?', text: 'Fragen und Antworten sind danach weg.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: chatId! })
  const list = chats ?? []
  return (
    <Page fill title={staff ? 'Fragen' : 'Fragen zu Ihren Zahlen'} actions={chatId && !recipes && (
      <>
        <Button look="quiet" icon={Trash2} aria-label="Gespräch löschen" onClick={drop} />
        <Button icon={MessageSquarePlus} onClick={() => open(null)}>Neue Frage</Button>
      </>
    )}>
      {staff && <Tabs value={recipes ? 'assistenten' : 'gespraeche'} onChange={(v) => setParams(v === 'assistenten' ? { ansicht: v } : {})} items={[{ value: 'gespraeche', label: 'Gespräche' }, { value: 'assistenten', label: 'Eigene Assistenten' }]} />}
      {!state ? <Spinner /> : recipes ? <div className="flex-1 min-h-0 overflow-y-auto"><Recipes state={state} onRun={({ id, name, values }) => (setParams({}), void asking.ask(name, { recipe: { id, values } }))} /></div> : (
        <div className="flex-1 min-h-0 grid grid-cols-1 gap-6 max-lg:gap-3 lg:grid-cols-[minmax(0,1fr)_240px] max-lg:grid-rows-[auto_minmax(0,1fr)]">
          <div className="lg:hidden empty:hidden">{list.length > 0 && <Select aria-label="Frühere Gespräche" value={chatId ?? ''} empty="Frühere Gespräche" options={list.map((c) => ({ value: c.id, label: c.title }))} onChange={(id) => open(Number(id) || null)} />}</div>
          <Talk key={chatId ?? 'new'} chatId={chatId} state={state} asking={asking} />
          <nav aria-label="Frühere Gespräche" className="max-lg:hidden min-h-0 overflow-y-auto border-l border-line pl-4">
            <h2 className="text-sm text-muted mb-1.5">Frühere Gespräche</h2>
            {list.length === 0 && <p className="text-sm text-muted">Noch keine. Nur Sie sehen Ihre Gespräche.</p>}
            {list.map((c) => <button key={c.id} type="button" title={c.title} aria-current={c.id === chatId || undefined} onClick={() => open(c.id)} className={cx('block w-full text-left truncate rounded-md px-2 py-1.5', c.id === chatId ? 'bg-accent-soft text-accent' : 'hover:bg-hover')}>{c.title}</button>)}
          </nav>
        </div>
      )}
    </Page>
  )
}

function Talk({ chatId, state, asking }: { chatId: number | null; state: Out<'assistant', 'state'>; asking: ReturnType<typeof useAsk> }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState(params.get('frage') ?? '')
  const [documentId, setDocumentId] = useState(Number(params.get('beleg')) || null)
  const [picking, setPicking] = useState(false)
  const maySeeDocuments = useCan('belege:read')
  const doc = useDocument(documentId)
  const { data: chat, error: missing } = api.assistant.chat.use(chatId ? { clientId: client.id, id: chatId } : false, { keepPrevious: false })
  const { ask, running, error, cancel } = asking
  const end = useRef<HTMLDivElement>(null)
  const count = chat?.messages.length ?? 0
  useEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [count, running])

  const send = async (question: string) => {
    if (question.trim().length < 2 || running) return
    if (await ask(question.trim(), { question: question.trim(), chatId: chatId ?? undefined, documentId: documentId ?? undefined })) (setText(''), setDocumentId(null))
  }
  const asked = params.get('frage')
  const first = useRef(true)
  useEffect(() => {
    // A question typed on the overview is asked at once, and only once.
    if (!asked || !first.current || state.chat !== null) return
    first.current = false
    setParams({}, { replace: true })
    void send(asked)
  }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps

  const suggestions = documentId ? examples.document : staff ? examples.staff : examples.client
  const messages = chat?.messages ?? []
  return (
    <div className="min-h-0 flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-[780px] flex flex-col gap-7 pb-2">
          {missing && <Callout tone="bad">{missing.message}</Callout>}
          {state.chat !== null && !chatId && <Blocked reason={state.chat} state={state} />}
          {chatId && !chat && !missing && !running && <Spinner />}
          {messages.map((m) => <Exchange key={m.id} message={m} letter={chat?.letter ?? false} onAgain={state.chat === null && !running && !chat?.recipeId ? () => void send(m.question) : undefined} />)}
          {running && (
            <div className="flex flex-col gap-3">
              <Asked text={running.question} />
              <ul className="text-sm text-muted flex flex-col gap-1" role="status">
                {running.steps.map((s, i) => <li key={i} className="flex items-center gap-2"><Check size={14} className="shrink-0" />{s}</li>)}
                <li className="flex items-center gap-2"><LoaderCircle size={14} className="animate-spin shrink-0" />{running.steps.length ? 'Denkt nach' : 'Liest die Frage'}</li>
              </ul>
            </div>
          )}
          {error && <Callout tone="bad">{error}</Callout>}
          {state.chat === null && !chatId && !running && (
            <div className="flex flex-col gap-1.5 items-start">
              <p className="text-muted mb-1">{documentId ? 'Zum Beispiel:' : staff ? `Die Antworten kommen aus der Buchführung und den Belegen von ${client.name}. Zum Beispiel:` : 'Die Antworten kommen aus Ihrer Buchführung und Ihren Belegen. Zum Beispiel:'}</p>
              {suggestions.map((s) => <button key={s} type="button" onClick={() => void send(s)} className="text-left rounded-md border border-line bg-surface px-3 py-2 hover:bg-hover">{s}</button>)}
            </div>
          )}
          <div ref={end} />
        </div>
      </div>
      {state.chat === null && (
        <form className="max-w-[780px] flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), void send(text))}>
          {documentId && (
            <div className="flex items-center gap-2 self-start max-w-full rounded-md bg-sunken pl-2.5 pr-1 h-8">
              <FileText size={15} className="text-muted shrink-0" />
              <span className="truncate">{doc ? (doc.title ?? [titleOf(doc), doc.number].filter(Boolean).join(', ')) : 'Dokument'}</span>
              <Button size="sm" look="quiet" icon={X} aria-label="Dokument entfernen" onClick={() => setDocumentId(null)} />
            </div>
          )}
          <div className="flex items-end gap-2">
            {maySeeDocuments && <Button icon={FileText} aria-label="Dokument dazunehmen" title="Dokument dazunehmen" disabled={running !== null} onClick={() => setPicking(true)} />}
            <TextArea autoFocus rows={Math.min(6, Math.max(1, text.split('\n').length, Math.ceil(text.length / 90)))} className="flex-1 resize-none" aria-label="Frage" placeholder={chatId ? 'Weiter fragen' : 'Ihre Frage'} value={text} onChange={setText} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), void send(text))} />
            {running ? <Button icon={Square} aria-label="Abbrechen" title="Abbrechen" onClick={cancel} /> : <Button look="primary" type="submit" icon={ArrowUp} aria-label="Fragen" title="Fragen" disabled={text.trim().length < 2} />}
          </div>
          <p className="text-xs text-muted">{sentTo(state, 'Frage und Nachgesehenes')} Antworten können falsch sein; die Verweise führen zu den Buchungen.</p>
        </form>
      )}
      {picking && <PickDocument onClose={() => setPicking(false)} onPick={(id) => (setDocumentId(id), setPicking(false))} />}
    </div>
  )
}

const Asked = ({ text }: { text: string }) => <div className="self-end max-w-[85%] rounded-lg bg-accent-soft px-3.5 py-2 whitespace-pre-wrap break-words">{text}</div>

function Exchange({ message: m, letter, onAgain }: { message: Message; letter: boolean; onAgain?: () => void }) {
  const [copied, setCopied] = useState(false)
  const doc = useDocument(m.documentId)
  const copy = () => void navigator.clipboard.writeText(plain(m.answer!)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
  return (
    <article className="flex flex-col gap-3">
      <Asked text={m.question} />
      {doc && <p className="self-end text-sm text-muted flex items-center gap-1.5 -mt-1.5"><FileText size={14} />{doc.title ?? titleOf(doc)}</p>}
      {m.answer ? <Answer text={m.answer} /> : <Callout tone="bad" actions={onAgain && <Button size="sm" onClick={onAgain}>Noch einmal</Button>}>{m.error ?? 'Die Frage wurde abgebrochen.'}</Callout>}
      {m.answer && (
        <div className="flex flex-wrap items-start gap-x-1 gap-y-1 text-sm text-muted">
          <Button size="sm" look="quiet" className="-ml-2" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</Button>
          <KeepAnswer id={m.id} title={m.question} letter={letter} />
          {m.steps.length > 0 && <div className="pt-1 pl-2"><Details label="Nachgesehen">{<ul className="list-disc pl-5">{m.steps.map((s) => <li key={s}>{s}</li>)}</ul>}</Details></div>}
        </div>
      )}
    </article>
  )
}

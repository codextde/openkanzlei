import { useEffect, useRef, useState } from 'react'
import { FileText, Trash2, X } from 'lucide-react'
import { useLocation, useSearch } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, Field, Fields, Form, Menu, Page, Preview, Segmented, Spinner, Switch, TextArea, TextInput, toast } from '../../kit/index.ts'
import { titleOf } from '../documents/parts.tsx'
import { Blocked } from './Blocked.tsx'
import { PickDocument, useDocument } from './PickDocument.tsx'
import { sentTo } from './sentTo.ts'

export default function Letters() {
  const client = useClient()
  const { data: start } = api.assistant.letterStart.use({ clientId: client.id })
  const { data: state } = api.assistant.state.use({ clientId: client.id })
  const draftId = Number(new URLSearchParams(useSearch()).get('entwurf')) || null
  const draft = api.assistant.draft.use(draftId ? { clientId: client.id, id: draftId } : false, { keepPrevious: false })
  if (draft.error) return <Page title="Briefe"><Callout tone="warn" actions={<Button size="sm" href="/briefe">Neuer Brief</Button>}>{draft.error.message}</Callout></Page>
  if (!start || !state || (draftId && !draft.data)) return <Spinner />
  return <Editor key={draftId ?? 'new'} start={start} state={state} saved={draftId ? draft.data! : null} />
}

type Start = Out<'assistant', 'letterStart'>
const blank = (greeting: string, signature: string) => `${greeting},\n\n\n\nMit freundlichen Grüßen\n\n${signature}`

function Editor({ start, state, saved }: { start: Start; state: Out<'assistant', 'state'>; saved: Out<'assistant', 'draft'> | null }) {
  const client = useClient()
  const [, go] = useLocation()
  const given = Number(new URLSearchParams(useSearch()).get('beleg')) || null
  const [office, setOffice] = useState(saved?.office ?? false)
  const [to, setTo] = useState<Start['client']>(saved?.to.name ? { ...saved.to, name: saved.to.name } : start.client)
  const [task, setTask] = useState('')
  const [documentId, setDocumentId] = useState(given)
  const [picking, setPicking] = useState(false)
  const [subject, setSubject] = useState(saved?.subject ?? '')
  const [body, setBody] = useState(saved?.body ?? blank(start.greeting, start.signature))
  const [share, setShare] = useState(false)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const doc = useDocument(documentId)
  const untouched = !subject && [blank(start.greeting, start.signature), blank('Sehr geehrte Damen und Herren', start.signature)].includes(body)

  const draft = api.assistant.draftLetter.useMutation({ onSuccess: (d) => (setSubject(d.subject), setBody(d.body), setError(undefined)), onError: (e) => (setError({ field: 'task', text: e.message }), true) })
  const save = api.assistant.saveLetter.useMutation({
    onSuccess: ({ id }) => {
      toast(share ? 'Abgelegt, der Mandant kann den Brief sehen' : 'Abgelegt unter „Dokumente“', 'plain', { label: 'Herunterladen', run: () => window.open(documentUrl(client.id, id, true)) })
      go('/dokumente')
    },
    onError: (e) => (setError({ field: e.field, text: e.message }), true),
  })
  const { data: drafts } = api.assistant.drafts.use({ clientId: client.id })
  const keep = api.assistant.saveDraft.useMutation({ success: 'Entwurf gespeichert', onSuccess: ({ id }) => go(`/briefe?entwurf=${id}`) })
  const discard = api.assistant.removeDraft.useMutation({ success: 'Entwurf gelöscht', onSuccess: () => go('/briefe') })
  const drop = async () => (await confirm({ title: 'Entwurf löschen?', action: 'Löschen', danger: true })) && discard.mutate({ clientId: client.id, id: saved!.id })
  const others = (drafts ?? []).filter((d) => d.id !== saved?.id)
  const choose = (next: boolean) => {
    setOffice(next)
    setTo((next ? start.office : start.client) ?? { name: '', street: null, zip: null, city: null })
    setShare(false)
    if (untouched) setBody(blank(next ? 'Sehr geehrte Damen und Herren' : start.greeting, start.signature))
  }
  const write = async () => {
    if (!untouched && !(await confirm({ title: 'Text ersetzen?', text: 'Der neue Entwurf ersetzt Betreff und Text.', action: 'Ersetzen' }))) return
    draft.mutate({ clientId: client.id, office, task, documentId: documentId ?? undefined })
  }
  const problem = (field: string) => error?.field === field && error.text
  return (
    <Page title="Briefe" hint="Auf Ihrem Briefbogen, mit Ablage in der Akte." actions={(
      <>
        {saved && <Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={drop} />}
        {others.length > 0 && <Menu trigger={(p) => <Button {...p} look="quiet">{others.length === 1 ? '1 Entwurf' : `${others.length} Entwürfe`}</Button>} items={others.map((d) => ({ label: `${d.subject || 'Ohne Betreff'}, ${d.author}, ${formatDate(d.updatedAt.slice(0, 10))}`, onSelect: () => go(`/briefe?entwurf=${d.id}`) }))} />}
        <Button busy={keep.isPending} disabled={untouched} onClick={() => keep.mutate({ clientId: client.id, id: saved?.id, office, to: to ?? {}, subject, body })}>Entwurf speichern</Button>
        <Button look="primary" busy={save.isPending} onClick={() => (setError(undefined), save.mutate({ clientId: client.id, to, office, subject, body, share, draftId: saved?.id }))}>In die Akte legen</Button>
      </>
    )}>
      {error && !['task', 'subject', 'body'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
      <div className="grid gap-5 xl:grid-cols-2 items-start">
        <div className="flex flex-col gap-4 min-w-0">
          <div><Segmented label="Empfänger" value={office ? 'office' : 'client'} onChange={(v) => choose(v === 'office')} items={[{ value: 'client', label: 'An den Mandanten' }, { value: 'office', label: 'An das Finanzamt' }]} /></div>
          {state.letters !== null ? <Blocked reason={state.letters} state={state} instead="Schreiben können Sie den Brief hier trotzdem." /> : (
            <Card title="Entwerfen lassen">
              <Form className="flex flex-col gap-3" onSubmit={write}>
                <Field label="Worum geht es?" error={problem('task')} hint={sentTo(state, 'Auftrag, Dokument und nachgeschlagene Zahlen')}>
                  <TextArea rows={3} value={task} onChange={setTask} placeholder={office ? 'Fristverlängerung für die Umsatzsteuererklärung bis Ende März beantragen' : 'Erklären, warum die Steuernachzahlung höher ausfällt als im Vorjahr'} />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {documentId ? <span className="inline-flex items-center gap-1.5 min-w-0"><FileText size={15} className="text-muted shrink-0" /><span className="truncate">{doc ? (doc.title ?? titleOf(doc)) : 'Dokument'}</span><Button size="sm" look="quiet" icon={X} aria-label="Dokument entfernen" onClick={() => setDocumentId(null)} /></span> : <Button size="sm" look="quiet" icon={FileText} onClick={() => setPicking(true)}>Dokument dazunehmen</Button>}
                  <Button type="submit" busy={draft.isPending} disabled={task.trim().length < 5}>{draft.isPending ? 'Schreibt' : 'Entwurf schreiben'}</Button>
                </div>
              </Form>
            </Card>
          )}
          <Fields>
            <Field label="Empfänger"><TextInput value={to?.name} onChange={(name) => setTo({ ...to, name })} /></Field>
            <Field label="Zu Händen"><TextInput value={to?.contact} onChange={(contact) => setTo({ ...to, contact })} /></Field>
            <Field label="Straße"><TextInput value={to?.street} onChange={(street) => setTo({ ...to, street })} /></Field>
            <Field label="Ort"><div className="grid grid-cols-[84px_1fr] gap-2"><TextInput aria-label="Postleitzahl" value={to?.zip} onChange={(zip) => setTo({ ...to, zip })} /><TextInput aria-label="Ort" value={to?.city} onChange={(city) => setTo({ ...to, city })} /></div></Field>
          </Fields>
          <Field label="Betreff" error={problem('subject')}><TextInput value={subject} onChange={setSubject} /></Field>
          <Field label="Text" error={problem('body')} hint="Eine Leerzeile trennt Absätze, ein Strich am Zeilenanfang macht eine Aufzählung."><TextArea rows={16} value={body} onChange={setBody} /></Field>
          {!office && <Switch checked={share} onChange={setShare} label="Für den Mandanten freigeben" hint="Er findet den Brief unter „Dokumente“ und bekommt eine Mitteilung." />}
        </div>
        <Paper clientId={client.id} letter={{ to, office, subject, body }} />
      </div>
      {picking && <PickDocument onClose={() => setPicking(false)} onPick={(id) => (setDocumentId(id), setPicking(false))} />}
    </Page>
  )
}

/** The finished page, drawn again shortly after each change. */
function Paper({ clientId, letter }: { clientId: number; letter: { to: Start['client']; office: boolean; subject: string; body: string } }) {
  const [url, setUrl] = useState('')
  const shown = useRef('')
  const content = JSON.stringify(letter)
  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      // An empty subject is no reason to show nothing.
      const body = JSON.stringify({ ...letter, subject: letter.subject.trim().length < 3 ? 'Betreff' : letter.subject })
      const response = await fetch(fileUrl(`assistant/${clientId}/letter.pdf`), { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: stop.signal }).catch(() => null)
      if (!response?.ok || stop.signal.aborted) return
      const next = URL.createObjectURL(await response.blob())
      URL.revokeObjectURL(shown.current)
      setUrl((shown.current = next))
    }, 700)
    return () => (clearTimeout(timer), stop.abort())
  }, [content, clientId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => URL.revokeObjectURL(shown.current), [])
  return url ? <div className="h-[70vh] xl:h-[calc(100dvh-170px)] xl:sticky xl:top-5"><Preview url={url} mime="application/pdf" name="Brief" /></div> : <Spinner label="Brief wird gesetzt" />
}

import { Check, Copy, FileSearch, PenLine, StickyNote } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { plain } from '~/core/handbook/markdown.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Spinner } from '../../kit/index.ts'
import type { TabProps } from '../legal/Matter.tsx'
import { Markdown } from './Markdown.tsx'
import { MatterLetter } from './MatterLetter.tsx'
import { type Proposal, TakeProposal } from './TakeProposal.tsx'
import { sentTo } from './sentTo.ts'

type State = Out<'assistant', 'matterState'>

/** Help with one file: periods from the papers, a summary, letters. Nothing enters the file until a person takes it over. */
export function MatterAssistant({ matter, mayWrite }: TabProps) {
  const { data: state } = api.assistant.matterState.use({ matterId: matter.id })
  if (!state) return <Spinner />
  return (
    <>
      {state.blocked && <Blocked state={state} />}
      <Deadlines matter={matter} mayWrite={mayWrite} state={state} />
      <Summary matter={matter} mayWrite={mayWrite} state={state} />
      {mayWrite && <Letter matter={matter} state={state} />}
    </>
  )
}

function Blocked({ state }: { state: State }) {
  const admin = useMe().role === 'admin'
  const allow = api.assistant.setClients.useMutation({ success: 'Freigegeben' })
  const release = state.blocked!.startsWith('Für ')
  const start = async () => (await confirm({ title: `KI für ${state.clientName} freigeben?`, text: sentTo(state, 'Dokumente und Angaben aus den Akten dieses Mandanten'), action: 'Freigeben' })) && allow.mutate({ ids: [state.clientId], active: true })
  return (
    <Callout title={state.blocked} actions={admin && (release ? <Button size="sm" onClick={start}>Freigeben</Button> : <Button size="sm" href="/verwaltung/ki">Einrichten</Button>)}>
      Fristen sucht das Programm auch ohne KI, nach festen Regeln. Für Zusammenfassung und Entwürfe braucht es ein Modell.{!admin && ' Das richtet Ihre Administration unter Verwaltung, KI ein.'}
    </Callout>
  )
}

const day = (p: Proposal) => (p.at ? `${formatDate(p.at.slice(0, 10))}, ${p.at.slice(11)} Uhr` : p.due ? formatDate(p.due) : 'Beginn eintragen')

function Deadlines({ matter, mayWrite, state }: TabProps & { state: State }) {
  const find = api.assistant.matterDeadlines.useMutation()
  const [taking, setTaking] = useState<Proposal | null>(null)
  const [taken, setTaken] = useState<Proposal[]>([])
  const r = find.data
  return (
    <Card title="Fristen aus den Dokumenten" actions={<Button size="sm" icon={FileSearch} busy={find.isPending} disabled={matter.documents.length === 0} onClick={() => (setTaken([]), find.mutate({ matterId: matter.id }))}>{r ? 'Noch einmal suchen' : 'Dokumente durchsuchen'}</Button>}>
      {find.isPending ? <Spinner label="Liest die Dokumente" /> : !r ? (
        <p className="text-muted">{matter.documents.length === 0 ? 'In der Akte liegen noch keine Dokumente. Legen Sie Schreiben des Gerichts oder der Gegenseite unter Dokumente und Schreiben ab.' : `Sucht in den Schreiben dieser Akte nach Fristen und Terminen und schlägt sie vor. Eigene Schreiben bleiben außen vor. ${state.blocked ? '' : sentTo(state, 'Die Texte der Dokumente')}`}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {r.problem && <Callout tone="warn">{r.problem} Die Vorschläge kommen deshalb nur aus festen Regeln.</Callout>}
          <p className="text-sm text-muted">{r.papers === 1 ? 'Ein Dokument' : `${r.papers} Dokumente`} gelesen, {r.byModel ? 'mit KI und festen Regeln' : 'nach festen Regeln'}.{r.dropped > 0 && ` ${r.dropped === 1 ? 'Ein Vorschlag der KI stand' : `${r.dropped} Vorschläge der KI standen`} so nicht im Dokument und ${r.dropped === 1 ? 'fehlt' : 'fehlen'} deshalb.`}{r.unread.length > 0 && ` Nicht lesbar: ${r.unread.join(', ')}.`} Vollständig ist die Liste nicht sicher; lesen Sie die Schreiben selbst.</p>
          {r.proposals.length === 0 && <p>Nichts gefunden, was nach einer Frist aussieht.</p>}
          <ul className="flex flex-col">
            {r.proposals.map((p, n) => {
              const done = p.known || taken.includes(p)
              return (
                <li key={n} className="border-t border-line py-3 flex flex-wrap items-start gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-80">
                    <p className="flex flex-wrap items-center gap-x-2"><span className="font-semibold">{day(p)}</span><span>{p.title}</span>{p.type === 'hearing' && <Badge>Termin</Badge>}</p>
                    <p className="text-sm text-muted mt-0.5">„{p.quote}“ <a className="text-accent hover:underline" href={documentUrl(matter.clientId, p.documentId)} target="_blank" rel="noreferrer">{p.documentName}</a></p>
                    {p.doubt && !done && <p className="text-sm text-warn mt-0.5">{p.doubt}</p>}
                  </div>
                  {done ? <span className="inline-flex items-center gap-1.5 text-sm text-good"><Check size={15} />eingetragen</span> : mayWrite && <Button size="sm" onClick={() => setTaking(p)}>Prüfen und eintragen</Button>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {taking && <TakeProposal matter={matter} proposal={taking} onClose={() => setTaking(null)} onDone={() => (setTaken([...taken, taking]), setTaking(null))} />}
    </Card>
  )
}

function Summary({ matter, mayWrite, state }: TabProps & { state: State }) {
  const write = api.assistant.matterSummary.useMutation()
  const note = api.legal.addNote.useMutation({ success: 'Als Vermerk in der Akte' })
  const [copied, setCopied] = useState(false)
  const r = write.data
  if (state.blocked) return null
  const copy = () => void navigator.clipboard.writeText(plain(r!.text)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
  return (
    <Card title="Zusammenfassung" actions={<Button size="sm" busy={write.isPending} onClick={() => write.mutate({ matterId: matter.id })}>{r ? 'Neu schreiben' : 'Akte zusammenfassen'}</Button>}>
      {write.isPending ? <Spinner label="Liest die Akte" /> : !r ? <p className="text-muted">Worum es geht, was streitig ist, wie der Stand ist und was fehlt, auf einer Seite. {sentTo(state, 'Angaben der Akte, Vermerke und die Texte der Dokumente')}</p> : (
        <div className="flex flex-col gap-3 max-w-[80ch]">
          <Markdown text={r.text} link={({ kind, target, text }) => (kind === 'beleg' ? <a className="text-accent hover:underline" href={documentUrl(matter.clientId, Number(target))} target="_blank" rel="noreferrer">{text}</a> : text)} />
          {r.unread.length > 0 && <p className="text-sm text-muted">Nicht lesbar und deshalb nicht enthalten: {r.unread.join(', ')}.</p>}
          <div className="flex flex-wrap gap-1.5">
            {mayWrite && <Button size="sm" icon={StickyNote} busy={note.isPending} onClick={() => note.mutate({ matterId: matter.id, kind: 'note', text: `Zusammenfassung (KI, geprüft von der übernehmenden Person)\n\n${plain(r.text)}`.slice(0, 8000) })}>Als Vermerk übernehmen</Button>}
            <Button size="sm" look="quiet" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</Button>
          </div>
        </div>
      )}
    </Card>
  )
}

function Letter({ matter, state }: { matter: TabProps['matter']; state: State }) {
  const [open, setOpen] = useState(false)
  return (
    <Card title="Schreiben aus Textbausteinen" actions={<Button size="sm" icon={PenLine} onClick={() => setOpen(true)}>Schreiben beginnen</Button>}>
      <p className="text-muted">Wählen Sie Bausteine und Empfänger. {state.blocked ? 'Die Bausteine kommen dann der Reihe nach in den Text.' : 'Die KI passt sie an die Akte an und verbindet sie.'} Sie prüfen den Text, bevor daraus ein PDF wird.</p>
      {open && <MatterLetter matter={matter} state={state} onClose={() => setOpen(false)} />}
    </Card>
  )
}

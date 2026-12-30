import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowDown, ArrowLeft, ArrowUp, Ellipsis, FileDown, RotateCw, Sparkles, Trash2, Undo2, UserCheck } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import type { FieldName } from '~/server/modules/documents/read/types.ts'
import { sureEnough } from '~/server/modules/documents/read/types.ts'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm, cx, Details, Empty, Menu, Segmented, Spinner, stopAtUnread, toast } from '../../kit/index.ts'
import { BookingLines, type Line, linesOf } from './BookingLines.tsx'
import { DocumentFields } from './DocumentFields.tsx'
import { EInvoiceView } from './EInvoiceView.tsx'
import { EntryList } from './EntryList.tsx'
import { amountOf, atTime, type Detail, LightBadge, StatusBadge, Steps, Thread, titleOf, vouchers } from './parts.tsx'
import { Payment } from './Payment.tsx'
import { getQueue } from './queue.ts'
import { RemoveDialog } from './RemoveDialog.tsx'
import { type Mark, Viewer } from './Viewer.tsx'
import { VoteBox } from './VoteBox.tsx'

/** Document on the left, proposal on the right. Enter books and opens the next one, the arrow keys turn the pages of the list. */
export function Review({ id }: { id: number }) {
  const client = useClient()
  const [, go] = useLocation()
  const mayWrite = useCan('belege:write')
  const maySeeBooks = useCan('rewe:read')
  const mayBook = useCan('rewe:write') && mayWrite
  const { data: doc, error } = api.documents.get.use({ clientId: client.id, id }, { keepPrevious: false, refetchInterval: 15_000 })
  const { data: offer } = api.documents.propose.use({ clientId: client.id, id }, { keepPrevious: false })
  const { data: ai } = api.assistant.state.use({ clientId: client.id })
  const inbox = api.documents.list.use({ clientId: client.id, tab: 'inbox', limit: 500 })
  const queue = useMemo(() => {
    const stored = getQueue(client.id)
    return stored.includes(id) ? stored : (inbox.data?.rows.map((r) => r.id) ?? [])
  }, [client.id, id, inbox.data])
  const position = queue.indexOf(id)
  const step = (by: 1 | -1) => {
    const next = queue[position + by]
    if (next) go(`/belege/${next}`)
  }
  const forward = () => {
    const open = new Set(inbox.data?.rows.map((r) => r.id))
    const next = [...queue.slice(position + 1), ...queue.slice(0, Math.max(0, position))].find((other) => other !== id && open.has(other))
    go(next ? `/belege/${next}` : '/belege')
  }

  const [lines, setLines] = useState<Line[] | null>(null)
  const [settle, setSettle] = useState<string | null>(null)
  const [focus, setFocus] = useState<FieldName | null>(null)
  const [view, setView] = useState<'picture' | 'data'>('picture')
  const [removing, setRemoving] = useState(false)
  const saving = useRef(false)
  const proposal = offer?.proposal ?? null
  const shownLines = lines ?? (proposal ? linesOf(proposal) : [])
  const open = doc ? ['new', 'checked', 'approved', 'rejected'].includes(doc.status) && !doc.deletedAt : false
  const voucher = doc ? vouchers.includes(doc.kind) : false

  const undo = api.documents.unbook.useMutation({ success: ({ reversed }) => (reversed ? 'Buchung storniert, weil sie schon festgeschrieben war' : 'Buchung zurückgenommen') })
  const book = api.documents.book.useMutation({
    onSuccess: () => {
      toast(`${titleOf(doc!)} gebucht`, 'plain', { label: 'Rückgängig', run: () => undo.mutate({ clientId: client.id, ids: [id] }) })
      forward()
    },
  })
  const file = api.documents.file.useMutation({ success: ({}, i) => (i.back ? 'Zurück im Eingang' : 'Abgelegt unter „Dokumente“'), onSuccess: (_, i) => !i.back && forward() })
  const approve = api.documents.startApproval.useMutation({ success: 'Zur Freigabe gegeben', onSuccess: forward })
  const withdraw = api.documents.withdrawApproval.useMutation({ success: 'Freigabe zurückgenommen' })
  const reread = api.documents.reread.useMutation({ success: 'Wird neu gelesen', onSuccess: () => setLines(null) })

  const ready = open && voucher && mayBook && !offer?.block && proposal !== null && doc?.readState !== 'waiting'
  const submit = async () => {
    if (!ready || book.isPending || saving.current || !doc || !proposal || stopAtUnread(document.querySelector('main'))) return
    if (doc.twin && !(await confirm({ title: 'Doppelten Beleg buchen?', text: `Dieselbe Rechnung liegt schon als „${doc.twin.name}“ vor.`, action: 'Trotzdem buchen' }))) return
    const asked = doc.sentWith?.free ? doc.sentWith.entry : null
    if (asked && !(await confirm({ title: 'Neu buchen statt verbinden?', text: `Der Beleg wurde für die Buchung vom ${formatDate(asked.date)} über ${formatEuro(asked.amount)} angefordert. Gehört er dazu, stünde er danach zweimal in den Büchern.`, action: 'Trotzdem buchen' }))) return
    book.mutate({
      clientId: client.id, id,
      booking: { date: doc.date ?? '', number: (doc.number ?? '').slice(0, 36), dueDate: doc.dueDate, serviceDate: proposal.serviceDate, settle: settle ?? proposal.settle, lines: shownLines.map(({ account, taxKey, amount, text, cost1, cost2 }) => ({ account, taxKey, amount, text: text.slice(0, 60), cost1, cost2 })) },
    })
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    const target = e.target as HTMLElement
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return (e.preventDefault(), target.blur(), void setTimeout(submit, 0))
    if (target.closest('input, textarea, select, button, a, [role=menu]') || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Enter') (e.preventDefault(), void submit())
    else if (e.key === 'ArrowDown') (e.preventDefault(), step(1))
    else if (e.key === 'ArrowUp') (e.preventDefault(), step(-1))
    else if (e.key === 'Escape') go('/belege')
  }
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', listen)
    return () => removeEventListener('keydown', listen)
  }, [])

  if (error) return <Empty title={error.message} action={<Button onClick={() => go('/belege')}>Zu den Belegen</Button>} />
  if (!doc) return <Spinner />

  const reading = doc.reading
  const isXml = doc.mime === 'application/xml'
  const marks: Mark[] = Object.entries(reading?.fields ?? {}).flatMap(([name, field]): Mark[] => (!field?.place ? [] : name === focus ? [{ place: field.place, tone: 'active' }] : open && field.sure < sureEnough ? [{ place: field.place, tone: 'warn' }] : []))
  const url = documentUrl(client.id, doc.id)
  const showData = reading?.source === 'xml' && (isXml || view === 'data')

  return (
    <main className="lg:h-full px-4 md:px-7 pt-4 pb-4 flex flex-col gap-3 min-w-0">
      <header className="flex flex-wrap items-center gap-2 shrink-0">
        <Button look="quiet" icon={ArrowLeft} aria-label="Zurück zur Liste" onClick={() => go('/belege')} />
        <h1 className="text-lg font-semibold tracking-tight truncate min-w-0 max-w-[46ch]">{titleOf(doc)}</h1>
        <span className="text-lg text-muted tabular-nums">{amountOf(doc)}</span>
        {open && doc.status !== 'rejected' && voucher && proposal ? <LightBadge light={offer!.block && proposal.light === 'green' ? 'yellow' : proposal.light} /> : <StatusBadge status={doc.status} />}
        <div className="flex-1" />
        {reading?.source === 'xml' && !isXml && <Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'picture', label: 'Bild' }, { value: 'data', label: 'Rechnungsdaten' }]} />}
        {position >= 0 && queue.length > 1 && (
          <span className="flex items-center gap-1 text-sm text-muted">
            <Button size="sm" look="quiet" icon={ArrowUp} aria-label="Voriger Beleg" disabled={position === 0} onClick={() => step(-1)} />
            <span className="tabular-nums">{position + 1} von {queue.length}</span>
            <Button size="sm" look="quiet" icon={ArrowDown} aria-label="Nächster Beleg" disabled={position === queue.length - 1} onClick={() => step(1)} />
          </span>
        )}
        <Menu trigger={(p) => <Button {...p} size="sm" icon={Ellipsis} aria-label="Weitere Aktionen" />} items={[
          { label: 'Datei herunterladen', icon: FileDown, href: `${url}?download=1` },
          reading?.source === 'xml' && !isXml && { label: 'XML herunterladen', icon: FileDown, href: `/api/documents/${client.id}/${doc.id}/xml` },
          ai?.chat === null && { label: 'Dazu fragen', icon: Sparkles, onSelect: () => go(`/fragen?beleg=${id}`) },
          mayWrite && open && { label: 'Neu lesen', icon: RotateCw, onSelect: async () => (await confirm({ title: 'Beleg neu lesen?', text: 'Von Hand geänderte Angaben werden ersetzt.', action: 'Neu lesen' })) && reread.mutate({ clientId: client.id, ids: [id] }) },
          mayWrite && open && voucher && { label: 'Ohne Buchung ablegen', icon: Archive, onSelect: () => file.mutate({ clientId: client.id, ids: [id] }) },
          mayWrite && doc.status === 'filed' && { label: 'Zurück in den Eingang', icon: Undo2, onSelect: () => file.mutate({ clientId: client.id, ids: [id], back: true }) },
          mayWrite && !doc.deletedAt && ['new', 'checked', 'rejected', 'filed'].includes(doc.status) && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => setRemoving(true) },
        ]} />
      </header>

      <div className="grid gap-4 flex-1 min-h-0 lg:grid-cols-[minmax(0,1fr)_minmax(440px,0.72fr)]">
        {showData ? <div className="min-h-0 overflow-y-auto rounded-lg border border-line bg-surface"><EInvoiceView id={doc.id} /></div> : <Viewer url={url} mime={doc.mime} name={doc.name} marks={marks} className="h-[56vh] lg:h-auto" />}

        <div className="min-h-0 flex flex-col bg-surface border border-line rounded-lg">
          <div className="flex-1 min-h-0 lg:overflow-y-auto px-4 py-4 flex flex-col gap-4">
            <Notes doc={doc} offer={offer} />
            {doc.sentWith && <Sent doc={doc} sent={doc.sentWith} mayLink={open && mayBook && doc.readState !== 'waiting' && !offer?.block} />}
            {doc.steps.length > 0 && <Steps steps={doc.steps} />}
            {doc.status === 'approval' && <VoteBox doc={doc} onDone={forward} />}
            <DocumentFields key={`${doc.id}:${doc.version}:${doc.readState}`} doc={doc} disabled={!open || !mayWrite || doc.status === 'approved' || doc.readState === 'waiting' || doc.final !== null || (doc.lock !== null && !doc.lock.mine)} onFocus={setFocus} saving={saving}>
              {open && voucher && maySeeBooks && proposal && (
                <BookingLines proposal={proposal} lines={shownLines} settle={settle ?? proposal.settle} disabled={!mayBook} onLines={setLines} onSettle={setSettle} />
              )}
            </DocumentFields>
            {proposal && open && proposal.matches.length > 0 && <Matches id={doc.id} matches={proposal.matches} mayBook={mayBook} />}
            {doc.entries.length > 0 && <EntryList entries={doc.entries} />}
            {offer?.payment && ['booked', 'approved', 'new', 'checked'].includes(doc.status) && <Payment id={doc.id} offer={offer.payment} />}
            {mayWrite && (doc.messages.length > 0 ? <Thread doc={doc} /> : <Details label="Frage oder Notiz"><Thread doc={doc} /></Details>)}
          </div>
          <footer className={cx('shrink-0 border-t border-line px-4 py-3 flex flex-wrap items-center justify-end gap-2', !mayWrite && 'hidden')}>
            {doc.status === 'booked' && mayBook && <Button icon={Undo2} busy={undo.isPending} onClick={() => undo.mutate({ clientId: client.id, ids: [id] })}>Buchung zurücknehmen</Button>}
            {['approval', 'approved'].includes(doc.status) && <Button icon={Undo2} busy={withdraw.isPending} onClick={() => withdraw.mutate({ clientId: client.id, id })}>Freigabe zurücknehmen</Button>}
            {open && offer?.needsApproval && doc.status !== 'approved' && <Button look={offer.block && !doc.twin ? 'primary' : 'plain'} icon={UserCheck} busy={approve.isPending} onClick={() => approve.mutate({ clientId: client.id, ids: [id] })}>{doc.status === 'rejected' ? 'Erneut vorlegen' : 'Zur Freigabe geben'}</Button>}
            {open && !voucher && doc.readState !== 'waiting' && <Button look="primary" icon={Archive} busy={file.isPending} onClick={() => file.mutate({ clientId: client.id, ids: [id] })}>Ablegen</Button>}
            {doc.twin && open && <Button look="danger" icon={Trash2} onClick={() => setRemoving(true)}>Als doppelt löschen</Button>}
            {ready && <Button look={doc.twin || doc.sentWith?.free ? 'plain' : 'primary'} busy={book.isPending} onClick={() => void submit()} title="Eingabetaste">Buchen</Button>}
          </footer>
        </div>
      </div>
      <p className="text-sm text-faint max-lg:hidden">{ready && 'Eingabetaste bucht und öffnet den nächsten Beleg. '}Pfeil auf und ab blättert, Esc führt zur Liste.</p>
      {removing && <RemoveDialog ids={[doc.id]} reason={doc.twin ? `doppelt, vorhanden als ${doc.twin.name}` : ''} onClose={() => setRemoving(false)} onDone={forward} />}
    </main>
  )
}

/** What speaks against booking it at once, the worst first. */
function Notes({ doc, offer }: { doc: Detail; offer?: { block: string | null; proposal: { problems: string[]; hints: string[] } | null } }) {
  const outside = useMe().kind === 'client'
  if (doc.deletedAt) return <Callout tone="warn" title="Im Papierkorb">{doc.deleteReason}</Callout>
  if (doc.readState === 'waiting') return <Callout>Der Beleg wird gerade gelesen.</Callout>
  const messages = doc.reading?.messages ?? []
  const legal = messages.filter((m) => m.level === 'error')
  const soft = messages.filter((m) => m.level === 'warning')
  const open = ['new', 'checked', 'approved', 'rejected'].includes(doc.status)
  const say = (m: { text: string; law?: string }) => <li key={m.text}>{m.text}{m.law && <span className="text-muted"> ({m.law})</span>}</li>
  return (
    <>
      {doc.error && <Callout tone="bad" title="Nicht gelesen">{doc.error} Bitte tragen Sie die Angaben von Hand ein.</Callout>}
      {open && !outside && offer && (offer.block || offer.proposal?.problems.length) ? <Callout tone="bad">{[...(offer.proposal?.problems ?? []), offer.block].filter(Boolean).map((p) => <p key={p}>{p}</p>)}{doc.twin && <Link className="underline" href={`/belege/${doc.twin.id}`}>{doc.twin.name}</Link>}</Callout> : null}
      {legal.length > 0 && <Callout tone="bad" title="Vorsteuerabzug gefährdet"><ul>{legal.map(say)}</ul></Callout>}
      {open && !outside && (offer?.proposal?.hints.length ?? 0) + soft.length > 0 && <Callout tone="warn"><ul>{offer?.proposal?.hints.map((h) => <li key={h}>{h}</li>)}{soft.map(say)}</ul></Callout>}
      {doc.lock && <Callout tone={doc.lock.mine ? 'accent' : 'warn'}>{doc.lock.mine ? 'Sie haben das Dokument ausgecheckt.' : `${doc.lock.name} hat das Dokument ausgecheckt und arbeitet daran.`}</Callout>}
      {doc.final && <p className="text-sm text-muted">Festgeschrieben am {atTime(doc.final.at)} von {doc.final.name}</p>}
      {!outside && doc.handedOver && <p className="text-sm text-muted">Angaben vom Mandanten übergeben am {atTime(doc.handedOver)}</p>}
      {doc.mail && <p className="text-sm text-muted">Aus der E-Mail „{doc.mail.subject}“ von {doc.mail.from}</p>}
    </>
  )
}

/** What the client sent it for, and the posting it was asked for. */
function Sent({ doc, sent, mayLink }: { doc: Detail; sent: NonNullable<Detail['sentWith']>; mayLink: boolean }) {
  const client = useClient()
  const link = api.documents.link.useMutation({ success: 'Beleg mit der Buchung verbunden' })
  const entry = sent.free && !doc.entries.some((e) => e.id === sent.entry!.id) ? sent.entry : null
  return (
    <section className="grid gap-1.5">
      <p className="text-sm text-muted">Vom Mandanten zu <Link className="text-accent" href={sent.href}>{sent.title}</Link>{sent.text && `: „${sent.text}“`}</p>
      {entry && <EntryList entries={[entry]} action={mayLink ? () => <Button size="sm" look="primary" busy={link.isPending} onClick={() => link.mutate({ clientId: client.id, id: doc.id, entryId: entry.id })}>Verbinden</Button> : undefined} />}
    </section>
  )
}

function Matches({ id, matches, mayBook }: { id: number; matches: Parameters<typeof EntryList>[0]['entries']; mayBook: boolean }) {
  const client = useClient()
  const link = api.documents.link.useMutation({ success: 'Beleg mit der Buchung verbunden' })
  return (
    <section>
      <h2 className="font-semibold mb-1.5">Schon gebucht?</h2>
      <EntryList entries={matches.slice(0, 3)} action={mayBook ? (entryId) => <Button size="sm" busy={link.isPending} onClick={() => link.mutate({ clientId: client.id, id, entryId })}>Verbinden</Button> : undefined} />
    </section>
  )
}

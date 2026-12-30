import { useState } from 'react'
import { Briefcase, Ellipsis, FileDown, FileLock2, LockKeyhole, LockKeyholeOpen, MailPlus, Route, Share2, ShieldAlert, Sparkles, Stamp } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, Facts, Field, Form, Menu, Sheet, Spinner, Tabs, TextInput } from '../../kit/index.ts'
import { EngagementDialog, HoldDialog, LimitDialog, StartRunDialog } from './actions.tsx'
import { EInvoiceView } from './EInvoiceView.tsx'
import { EntryList } from './EntryList.tsx'
import { History } from './History.tsx'
import { amountOf, atTime, type Detail, kinds, orderName, StatusBadge, titleOf, vouchers } from './parts.tsx'
import { RunDecision, RunPanel } from './RunPanel.tsx'
import { Sorting } from './Sorting.tsx'
import { NewVersion, Versions } from './Versions.tsx'
import { Viewer } from './Viewer.tsx'

type Open = 'limit' | 'run' | 'engagement' | 'hold' | 'checkOut'

/** A filed document: look at it, sort it, pass it round, protect it, see what happened to it. */
export function DocumentSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const [, go] = useLocation()
  const chief = useMe().chief
  const mayWrite = useCan('belege:write')
  const mayCommit = useCan('belege:commit')
  const [tab, setTab] = useState<'facts' | 'run' | 'history'>('facts')
  const [open, setOpen] = useState<Open | null>(null)
  const { data: doc, error } = api.documents.get.use({ clientId: client.id, id }, { keepPrevious: false })
  const { data: ai } = api.assistant.state.use({ clientId: client.id })
  const share = api.documents.share.useMutation({ success: 'Der Mandant sieht es unter „Dokumente“' })
  const checkIn = api.documents.checkIn.useMutation({ success: 'Zurückgegeben' })
  const finalise = api.documents.finalise.useMutation({ success: 'Festgeschrieben' })
  const release = api.documents.setHold.useMutation({ success: 'Löschsperre aufgehoben' })
  const booking = doc && !doc.deletedAt && (vouchers.includes(doc.kind) || doc.status !== 'filed')
  const live = Boolean(doc && !doc.deletedAt)
  const locked = Boolean(doc?.lock && !doc.lock.mine)
  const fix = async () => (await confirm({ title: 'Diese Fassung festschreiben?', text: 'Datei und Angaben lassen sich danach nicht mehr ändern. Eine neue Fassung bleibt möglich.', action: 'Festschreiben' })) && finalise.mutate({ clientId: client.id, ids: [id] })
  return (
    <Sheet open onClose={onClose} size="xl" title={doc ? (doc.title ?? titleOf(doc)) : 'Dokument'} hint={doc && [doc.type?.name ?? kinds[doc.kind], formatDate(doc.date), doc.folder].filter(Boolean).join(', ')}
      footer={doc && (
        <>
          <Menu align="start" trigger={(p) => <span className="mr-auto"><Button {...p} icon={Ellipsis}>Weitere</Button></span>} items={[
            live && mayWrite && !doc.lock && !['booked', 'approval', 'approved'].includes(doc.status) && { label: 'Auschecken', icon: LockKeyhole, onSelect: () => setOpen('checkOut') },
            live && mayWrite && doc.kind !== 'invoice_in' && doc.runs.every((r) => r.status !== 'open') && { label: 'In Umlauf geben', icon: Route, onSelect: () => setOpen('run') },
            live && mayWrite && { label: 'Zugriff', icon: FileLock2, onSelect: () => setOpen('limit') },
            live && mayWrite && { label: 'Auftrag', icon: Briefcase, onSelect: () => setOpen('engagement') },
            live && mayCommit && !doc.final && !doc.lock && doc.status !== 'approval' && doc.readState !== 'waiting' && { label: 'Festschreiben', icon: Stamp, onSelect: () => void fix() },
            mayWrite && !doc.hold && { label: 'Löschsperre setzen', icon: ShieldAlert, onSelect: () => setOpen('hold') },
            live && ai?.letters === null && mayWrite && { label: 'Brief dazu', icon: MailPlus, onSelect: () => go(`/briefe?beleg=${doc.id}`) },
            live && ai?.chat === null && { label: 'Dazu fragen', icon: Sparkles, onSelect: () => go(`/fragen?beleg=${doc.id}`) },
            { label: 'Herunterladen', icon: FileDown, href: documentUrl(client.id, doc.id, true) },
          ]} />
          {live && mayWrite && !doc.shared && !vouchers.includes(doc.kind) && <Button icon={Share2} busy={share.isPending} onClick={() => share.mutate({ clientId: client.id, ids: [doc.id] })}>Für den Mandanten freigeben</Button>}
          {booking && <Button look="primary" href={`/belege/${doc.id}`}>{doc.status === 'booked' ? 'Beleg öffnen' : 'Prüfen und buchen'}</Button>}
        </>
      )}>
      {error ? <Callout tone="bad">{error.message}</Callout> : !doc ? <Spinner /> : (
        <div className="grid gap-5 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_350px] lg:h-full">
          {doc.mime === 'application/xml' && doc.reading?.source === 'xml' ? <div className="overflow-y-auto border border-line rounded-lg"><EInvoiceView id={doc.id} /></div> : <Viewer url={documentUrl(client.id, doc.id)} mime={doc.mime} name={doc.name} className="h-[52vh] lg:h-full" />}
          <div className="flex flex-col gap-4 min-w-0 lg:overflow-y-auto lg:pr-1">
            <div className="shrink-0"><Tabs value={tab} onChange={setTab} items={[{ value: 'facts', label: 'Angaben' }, { value: 'run', label: 'Umlauf', count: doc.runs.length || undefined }, { value: 'history', label: 'Verlauf' }]} /></div>
            {live && tab !== 'history' && <RunDecision doc={doc} />}
            {tab === 'history' ? <History id={doc.id} /> : tab === 'run' ? <RunPanel doc={doc} mayWrite={mayWrite} onStart={() => setOpen('run')} /> : (
              <>
                {doc.deletedAt && <Callout tone="warn" title={`Gelöscht am ${formatDate(doc.deletedAt.slice(0, 10))}`}>{doc.deleteReason}</Callout>}
                {doc.lock && (
                  <Callout tone={doc.lock.mine ? 'accent' : 'warn'} title={doc.lock.mine ? 'Von Ihnen ausgecheckt' : `Ausgecheckt von ${doc.lock.name}`}>
                    {[`Seit ${atTime(doc.lock.at)}`, doc.lock.note].filter(Boolean).join(': ')}
                    <div className="flex flex-wrap gap-2 mt-2 empty:hidden">
                      {doc.lock.mine && <NewVersion doc={doc} look="primary" />}
                      {(doc.lock.mine || chief) && <Button size="sm" icon={LockKeyholeOpen} busy={checkIn.isPending} onClick={() => checkIn.mutate({ clientId: client.id, id: doc.id })}>{doc.lock.mine ? 'Ohne Änderung zurückgeben' : 'Sperre lösen'}</Button>}
                    </div>
                  </Callout>
                )}
                {doc.hold && <Callout tone="warn" title="Löschsperre" actions={mayCommit && <Button size="sm" busy={release.isPending} onClick={() => release.mutate({ clientId: client.id, ids: [doc.id], reason: null })}>Aufheben</Button>}>{doc.hold}</Callout>}
                <DocumentFacts doc={doc} />
                {doc.entries.length > 0 && <EntryList entries={doc.entries} />}
                {mayWrite && live && <Sorting key={`${doc.id}:${doc.version}`} doc={doc} />}
                <Versions doc={doc} mayWrite={mayWrite && !locked} />
              </>
            )}
          </div>
        </div>
      )}
      {open === 'limit' && <LimitDialog ids={[id]} now={doc?.limit} onClose={() => setOpen(null)} />}
      {open === 'run' && <StartRunDialog ids={[id]} onClose={() => setOpen(null)} onDone={() => setTab('run')} />}
      {open === 'engagement' && <EngagementDialog ids={[id]} now={doc?.engagementId} onClose={() => setOpen(null)} />}
      {open === 'hold' && <HoldDialog ids={[id]} onClose={() => setOpen(null)} />}
      {open === 'checkOut' && doc && <CheckOut doc={doc} onClose={() => setOpen(null)} />}
    </Sheet>
  )
}

function DocumentFacts({ doc }: { doc: Detail }) {
  const limit = doc.limit && [...doc.limit.groups, ...doc.limit.people].map((p) => p.name).join(', ')
  return (
    <Facts items={[
      ['Stand', <StatusBadge key="s" status={doc.status} />], ['Betrag', amountOf(doc)], ['Nummer', doc.number], ['Von', doc.partnerName],
      ['Auftrag', doc.engagement && <Link key="e" className="text-accent" href={`~/auftraege?id=${doc.engagement.id}`}>{orderName(doc.engagement)}</Link>],
      ['Zugriff nur für', limit], ['Festgeschrieben', doc.final && `${atTime(doc.final.at)}, ${doc.final.name}`],
      ['Abgelegt', atTime(doc.createdAt)], ['Durch', doc.by], ['Aufbewahren bis', formatDate(doc.keepUntil)], ['Mandant', doc.shared ? 'kann es sehen' : null],
    ]} />
  )
}

/** Downloads the file and keeps others from changing it meanwhile. */
function CheckOut({ doc, onClose }: { doc: Detail; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState('')
  const checkOut = api.documents.checkOut.useMutation({ success: 'Für Sie ausgecheckt', onSuccess: () => (window.open(documentUrl(client.id, doc.id, true), '_blank', 'noreferrer'), onClose()) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zum Bearbeiten auschecken" hint="Die Datei wird heruntergeladen. Andere können sie weiter lesen, aber nicht ändern, bis Sie eine neue Fassung ablegen oder sie zurückgeben."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="check-out" busy={checkOut.isPending}>Auschecken</Button></>}>
      <Form id="check-out" onSubmit={() => checkOut.mutate({ clientId: client.id, id: doc.id, note: note.trim() || null })}><Field label="Woran arbeiten Sie?"><TextInput value={note} onChange={setNote} maxLength={200} /></Field></Form>
    </Dialog>
  )
}

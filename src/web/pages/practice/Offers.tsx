import { type ReactNode, useState } from 'react'
import { Copy, FileSignature, Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { offerLine, offerTotals, rhythms } from '~/core/practice/offer.ts'
import { offerStates } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, NumberInput, Page, Select, Sheet, Spinner, Stat, Stats, Table, TextInput } from '../../kit/index.ts'
import { OfferEditor } from './OfferEditor.tsx'
import { Actions, ClientInput, Due, Heading, StaffSelect, useParam, when } from './parts.tsx'

export type Offer = Out<'practice', 'offer'>
type Row = Out<'practice', 'offers'>[number]

const State = ({ row: o }: { row: Pick<Row, 'status' | 'validUntil' | 'orderedAt'> }) =>
  o.status === 'sent' && o.validUntil < today() ? <Badge tone="warn">Abgelaufen</Badge> : o.status === 'accepted' && !o.orderedAt ? <Badge tone="warn">Angenommen, Aufträge fehlen</Badge> : <Badge tone={o.status === 'accepted' ? 'good' : o.status === 'sent' ? 'accent' : 'plain'}>{offerStates[o.status]}</Badge>
const money = (o: Pick<Row, 'yearly' | 'once'>) => [o.yearly && `${formatEuro(o.yearly)} im Jahr`, o.once && `${formatEuro(o.once)} einmalig`].filter(Boolean).join(', ')

export function Offers({ bar, onOrdered }: { bar: ReactNode; onOrdered: (year: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [open, setOpen] = useParam('angebot')
  const [adding, setAdding] = useState(false)
  const { data } = api.practice.offers.use({})
  const waiting = data?.filter((o) => o.status === 'sent' && o.validUntil >= today()) ?? []
  const decided = data?.filter((o) => o.status === 'accepted' || o.status === 'declined') ?? []
  return (
    <Page title="Aufträge" actions={mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Neues Angebot</Button>}>
      {bar}
      {data && data.length > 0 && (
        <Stats>
          <Stat label="Warten auf Antwort" value={waiting.length} delta={waiting.length ? money({ yearly: waiting.reduce((n, o) => n + o.yearly, 0), once: waiting.reduce((n, o) => n + o.once, 0) }) : undefined} />
          <Stat label="Angenommen" value={decided.length ? `${Math.round((decided.filter((o) => o.status === 'accepted').length / decided.length) * 100)} %` : '–'} delta={decided.length ? `${decided.filter((o) => o.status === 'accepted').length} von ${decided.length}` : 'noch keine Antwort'} />
        </Stats>
      )}
      <Card flush>
        <Table rows={data} rowKey={(o) => o.id} onRow={(o) => setOpen(String(o.id))} height="calc(100dvh - 330px)"
          empty={<Empty icon={FileSignature} title="Noch kein Angebot" action={mayWrite && <Button onClick={() => setAdding(true)}>Erstes Angebot schreiben</Button>}>Leistungen mit ihren Gebühren zusammenstellen, verschicken, und nach der Annahme werden daraus Aufträge und Vertragsunterlagen.</Empty>}
          columns={[
            { key: 'number', label: 'Nummer', width: 110, wide: true }, { key: 'date', label: 'Datum', type: 'date', width: 105, wide: true },
            { key: 'name', label: 'Für', render: (o) => <><span className="block truncate max-w-[min(34ch,44vw)]">{o.clientName ?? o.name}{!o.clientId && <span className="text-muted ml-2 max-md:hidden">noch kein Mandant</span>}</span><span className="md:hidden block text-sm text-muted pb-1">{o.number}</span></> },
            { key: 'yearly', label: 'Im Jahr netto', type: 'money', wide: true, value: (o) => o.yearly || null }, { key: 'once', label: 'Einmalig netto', type: 'money', wide: true, value: (o) => o.once || null }, { key: 'validUntil', label: 'Gültig bis', width: 110, wide: true, render: (o) => <Due date={o.validUntil} done={o.status !== 'sent'} /> }, { key: 'status', label: 'Stand', render: (o) => <State row={o} /> },
          ]} />
      </Card>
      {open && <OfferSheet key={open} id={Number(open)} onClose={() => setOpen(null)} onOpen={(id) => setOpen(String(id))} onOrdered={onOrdered} />}
      {adding && <OfferEditor onClose={() => setAdding(false)} onSaved={(id) => (setAdding(false), setOpen(String(id)))} />}
    </Page>
  )
}

function OfferSheet({ id, onClose, onOpen, onOrdered }: { id: number; onClose: () => void; onOpen: (id: number) => void; onOrdered: (year: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [dialog, setDialog] = useState<'edit' | 'send' | 'order' | 'decline' | null>(null)
  const { data: o, error } = api.practice.offer.use({ id }, { keepPrevious: false })
  const remove = api.practice.removeOffer.useMutation({ success: 'Angebot gelöscht.', onSuccess: onClose })
  const copy = api.practice.copyOffer.useMutation({ success: 'Kopie als Entwurf angelegt.', onSuccess: (x) => onOpen(x.id) })
  const decide = api.practice.decideOffer.useMutation({ success: 'Annahme eingetragen.', onSuccess: () => setDialog('order') })
  if (!o) return <Sheet open size="lg" onClose={onClose} title="Angebot">{error ? error.message : <Spinner />}</Sheet>
  const totals = offerTotals(o.lines, o.date, o.vatRate)
  const file = fileUrl(`/practice/offers/${id}/file`)
  return (
    <>
      <Sheet open size="lg" onClose={onClose} title={o.title} hint={`${o.number} an ${o.recipient.name}`} footer={mayWrite && <Actions>
        {o.status === 'draft' && <Button look="quiet" icon={Trash2} aria-label="Angebot löschen" onClick={async () => (await confirm({ title: 'Angebot löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id })} />}
        <Button look="quiet" icon={Copy} onClick={() => copy.mutate({ id })}>Kopieren</Button>
        <Button href={file}>PDF</Button>
        {o.status === 'draft' && <><Button icon={Pencil} onClick={() => setDialog('edit')}>Bearbeiten</Button><Button look="primary" onClick={() => setDialog('send')}>Verschicken</Button></>}
        {o.status === 'sent' && <><Button onClick={() => setDialog('decline')}>Abgelehnt</Button><Button look="primary" busy={decide.isPending} onClick={() => decide.mutate({ id, accepted: true })}>Angenommen</Button></>}
        {o.status === 'accepted' && !o.orderedAt && <Button look="primary" onClick={() => setDialog('order')}>Aufträge anlegen</Button>}
      </Actions>}>
        <div className="flex mb-3"><State row={o} /></div>
        <Facts columns={2} items={[['Datum', formatDate(o.date)], ['Gültig bis', formatDate(o.validUntil)], ['Mandant', o.clientName ?? 'noch keiner'], ['Verschickt', o.sentAt && when(o.sentAt)], ['Entschieden', o.decidedAt && when(o.decidedAt)], ['Bemerkung', o.reason], ['Aufträge angelegt', o.orderedAt && when(o.orderedAt)], ['Von', o.userName]]} />
        <Heading>Leistungen</Heading>
        <ul>{o.lines.map((l, n) => { const x = offerLine(l, o.date); return (
          <li key={n} className="flex justify-between gap-4 py-2 border-b border-line last:border-0"><span className="min-w-0">{l.title}{x.parts.map((p, m) => <span key={m} className="block text-sm text-muted">{p.text}: {p.detail}</span>)}{x.warnings.map((w) => <span key={w} className="block text-sm text-warn">{w}</span>)}</span><span className="text-right whitespace-nowrap">{formatEuro(x.each)}<span className="block text-sm text-muted">{rhythms[l.rhythm]}</span></span></li>
        ) })}</ul>
        <div className="mt-3"><Facts items={[
          ...(totals.yearly > 0 ? [['Laufend im Jahr netto', formatEuro(totals.yearly)], ['mit Umsatzsteuer', formatEuro(totals.yearlyGross)]] as [string, string][] : []),
          ...(totals.once > 0 ? [['Einmalig netto', formatEuro(totals.once)], ['mit Umsatzsteuer', formatEuro(totals.onceGross)]] as [string, string][] : []),
        ]} /></div>
      </Sheet>
      {dialog === 'edit' && <OfferEditor offer={o} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {dialog === 'send' && <SendDialog offer={o} onClose={() => setDialog(null)} />}
      {dialog === 'decline' && <DeclineDialog id={id} onClose={() => setDialog(null)} />}
      {dialog === 'order' && <OrderDialog offer={o} onClose={() => setDialog(null)} onDone={onOrdered} />}
    </>
  )
}

function SendDialog({ offer: o, onClose }: { offer: Offer; onClose: () => void }) {
  const [channel, setChannel] = useState<'portal' | 'email' | 'post'>(o.portal ? 'portal' : o.mailReady && o.email ? 'email' : 'post')
  const [to, setTo] = useState(o.email ?? '')
  const [error, setError] = useState('')
  const send = api.practice.sendOffer.useMutation({ success: channel === 'post' ? 'Abgelegt. Das PDF liegt bereit zum Drucken.' : 'Angebot verschickt.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title="Angebot verschicken" hint="Danach lässt es sich nicht mehr ändern, nur kopieren." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="send-offer" look="primary" busy={send.isPending} disabled={channel === 'email' && !o.mailReady}>Verschicken</Button></>}>
      <Form id="send-offer" className="grid gap-3.5" onSubmit={() => send.mutate({ id: o.id, channel, to: channel === 'email' ? to : undefined })}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Field label="Weg"><Select value={channel} onChange={(c) => (setChannel(c), setError(''))} options={[...(o.portal ? [{ value: 'portal' as const, label: 'Mandantenportal, mit Annahme per Klick' }] : []), { value: 'email', label: 'E-Mail mit PDF' }, { value: 'post', label: 'Post oder persönlich' }]} /></Field>
        {channel === 'email' && (o.mailReady ? <Field label="An"><TextInput type="email" value={to} onChange={(v) => (setTo(v), setError(''))} /></Field> : <Callout tone="warn">Es ist noch kein Postausgang eingerichtet. Das geht in der Verwaltung unter E-Mail.</Callout>)}
      </Form>
    </Dialog>
  )
}

function DeclineDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const decide = api.practice.decideOffer.useMutation({ success: 'Ablehnung eingetragen.', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Angebot abgelehnt" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="decline" look="primary" busy={decide.isPending}>Eintragen</Button></>}>
      <Form id="decline" onSubmit={() => decide.mutate({ id, accepted: false, reason })}><Field label="Warum?" hint="Hilft beim nächsten Angebot."><TextInput autoFocus value={reason} onChange={setReason} placeholder="Zu teuer, bleibt beim bisherigen Berater" /></Field></Form>
    </Dialog>
  )
}

function OrderDialog({ offer: o, onClose, onDone }: { offer: Offer; onClose: () => void; onDone: (year: number) => void }) {
  const now = today()
  const [clientId, setClientId] = useState(o.clientId)
  const [start, setStart] = useState<string | null>(`${now.slice(0, 7)}-01`)
  const [userId, setUserId] = useState<number | null>(o.createdBy)
  const [year, setYear] = useState(Number(now.slice(0, 4)))
  const [papers, setPapers] = useState(['mandatsvereinbarung', 'vollmacht'])
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const templates = api.practice.paperTemplates.use(clientId ? { clientId } : false)
  const order = api.practice.orderOffer.useMutation({ success: (r) => `${r.orders === 1 ? 'Ein Auftrag' : `${r.orders} Aufträge`} angelegt${r.letters.length ? `, ${r.letters.length} Entwürfe im Postausgang` : ''}.`, onSuccess: () => (onClose(), onDone(year)), onError: (e) => (setError(e), true) })
  return (
    <Dialog open onClose={onClose} title="Aufträge anlegen" hint="Jede Leistung des Angebots wird ein Auftrag mit ihren Gebühren." footer={<><Button onClick={onClose}>Später</Button><Button type="submit" form="order" look="primary" busy={order.isPending}>Anlegen</Button></>}>
      <Form id="order" className="grid gap-3.5" onSubmit={() => (clientId && start ? order.mutate({ id: o.id, clientId, start, year, papers, userId }) : setError({ field: clientId ? 'start' : 'clientId', message: clientId ? 'Beginn fehlt.' : 'Bitte zuerst den Mandanten wählen oder anlegen.' }))}>
        {error && !['clientId', 'start'].includes(error.field ?? '') && <Callout tone="warn">{error.message}</Callout>}
        {!o.clientId && <Field label="Mandant" error={error?.field === 'clientId' && error.message} hint={<>Noch nicht angelegt? <a className="text-accent" href="/mandanten/neu">Neuer Mandant</a></>}><ClientInput value={clientId} onChange={(id) => (setClientId(id), setError(null))} /></Field>}
        <Fields>
          <Field label="Beginn" error={error?.field === 'start' && error.message}><DateInput value={start} onChange={(d) => (setStart(d), d && setYear(Number(d.slice(0, 4))), setError(null))} /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={year} onChange={(y) => setYear(y ?? year)} /></Field>
          <Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field>
        </Fields>
        {templates.data && <Field label="Dazu als Entwurf im Postausgang"><div className="grid">{templates.data.templates.filter((t) => ['mandatsvereinbarung', 'auftragsbedingungen', 'vollmacht'].includes(t.key)).map((t) => <Checkbox key={t.key} label={t.name} checked={papers.includes(t.key)} onChange={(on) => (setPapers(on ? [...papers, t.key] : papers.filter((k) => k !== t.key)), setError(null))} />)}</div></Field>}
      </Form>
    </Dialog>
  )
}

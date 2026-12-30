import { useState } from 'react'
import { Ban, Check, Copy, Download, FileCode2, FilePlus2, Mail, MoreHorizontal, PackageCheck, Undo2 } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { isBill, type SalesKind, salesKinds } from '~/core/einvoice/sales.ts'
import { unitShort } from '~/core/einvoice/units.ts'
import { api, documentUrl, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Facts, Field, Fields, Menu, type MenuItem, Money, MoneyInput, NumberInput, Page, Preview, Segmented, Table, TextArea, TextInput } from '../../kit/index.ts'
import { type Detail, pathOf, StateBadge } from './shared.tsx'

type Open = 'send' | 'cancel' | 'advance' | 'receive' | null
const makeLabels: Partial<Record<SalesKind, string>> = { order: 'Auftrag daraus machen', delivery: 'Lieferschein schreiben', invoice: 'Rechnung schreiben', final: 'Schlussrechnung schreiben', credit: 'Gutschrift schreiben', advance: 'Abschlag berechnen' }

export function View({ detail }: { detail: Detail }) {
  const { doc, payment, related, entries, progress, receipts, next, billed } = detail
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('auftrag:write')
  const mayBooks = useCan('rewe:read')
  const [open, setOpen] = useState<Open>(null)
  const make = api.invoicing.createFrom.useMutation({ onSuccess: ({ id }, input) => navigate(pathOf(input.kind, id)) })
  const copy = api.invoicing.copy.useMutation({ success: 'Kopie als Entwurf angelegt', onSuccess: ({ id }) => navigate(pathOf(['quote', 'order', 'delivery', 'purchase'].includes(doc.kind) ? doc.kind : 'invoice', id)) })
  const status = api.invoicing.setStatus.useMutation({ success: 'Gespeichert' })
  const sent = api.invoicing.markSent.useMutation({ success: 'Als versendet markiert' })
  const pdf = fileUrl(`invoicing/${client.id}/${doc.id}/pdf`)
  const create = (kind: SalesKind) => (kind === 'advance' ? setOpen('advance') : make.mutate({ clientId: client.id, ids: [doc.id], kind }))
  const setStatus = (value: 'accepted' | 'rejected' | 'done' | 'cancelled' | 'final') => status.mutate({ clientId: client.id, id: doc.id, status: value })

  const alive = !['cancelled', 'rejected', 'done'].includes(doc.status)
  const hasAdvance = related.some((r) => r.kind === 'advance' && r.status === 'final' && doc.kind === 'order')
  const possible = alive && mayWrite ? next.filter((k) => !(doc.kind === 'delivery' && billed) && !(doc.kind === 'order' && ((k === 'invoice' && hasAdvance) || (k === 'final' && !hasAdvance))) && !(doc.kind === 'quote' && doc.status === 'accepted')) : []
  const main: SalesKind | undefined = isBill(doc.kind) ? undefined : doc.kind === 'order' ? possible.find((k) => k !== 'advance') : possible[0]
  const state = doc.status === 'cancelled' || doc.status === 'accepted' || doc.status === 'rejected' || doc.status === 'done' ? doc.status : (payment?.state ?? 'open')
  const title = `${doc.title || salesKinds[doc.kind].title} ${doc.number}`

  const items: (MenuItem | false)[] = [
    { label: 'PDF herunterladen', icon: Download, href: `${pdf}?download=1` },
    isBill(doc.kind) && { label: 'Rechnungsdaten (XML)', icon: FileCode2, href: fileUrl(`invoicing/${client.id}/${doc.id}/xml`) },
    mayWrite && !doc.sentAt && { label: 'Als versendet markieren', icon: Check, onSelect: () => sent.mutate({ clientId: client.id, id: doc.id }) },
    mayWrite && doc.kind !== 'cancel' && { label: 'Kopieren', icon: Copy, onSelect: () => copy.mutate({ clientId: client.id, id: doc.id }) },
    ...possible.filter((k) => k !== main).map((k) => ({ label: makeLabels[k]!, icon: FilePlus2, onSelect: () => create(k) })),
    mayWrite && doc.kind === 'quote' && alive && doc.status !== 'accepted' && { label: 'Abgelehnt', icon: Ban, onSelect: () => setStatus('rejected') },
    mayWrite && doc.status === 'rejected' && { label: 'Wieder öffnen', icon: Undo2, onSelect: () => setStatus('final') },
    mayWrite && (doc.kind === 'order' || doc.kind === 'purchase') && alive && { label: 'Als erledigt abschließen', icon: Check, onSelect: () => setStatus('done') },
    mayWrite && !isBill(doc.kind) && alive && { label: 'Stornieren', icon: Ban, danger: true, onSelect: async () => { if (await confirm({ title: `${title} stornieren?`, text: 'Das Dokument bleibt im Archiv und gilt als ungültig.', action: 'Stornieren', danger: true })) setStatus('cancelled') } },
    mayWrite && isBill(doc.kind) && doc.kind !== 'cancel' && doc.status === 'final' && { label: 'Stornieren', icon: Ban, danger: true, onSelect: () => setOpen('cancel') },
  ]

  return (
    <Page title={title} hint={doc.buyer.name} fill actions={<>
      <Menu trigger={(p) => <Button icon={MoreHorizontal} {...p}>Mehr</Button>} items={items} />
      {mayWrite && doc.kind !== 'cancel' && <Button icon={Mail} look={!main && !doc.sentAt && doc.status !== 'cancelled' ? 'primary' : 'plain'} onClick={() => setOpen('send')}>{doc.sentAt ? 'Erneut senden' : 'Per E-Mail senden'}</Button>}
      {doc.kind === 'purchase' && alive && mayWrite && <Button look="primary" icon={PackageCheck} onClick={() => setOpen('receive')}>Wareneingang buchen</Button>}
      {main && <Button look="primary" icon={FilePlus2} busy={make.isPending} onClick={() => create(main)}>{makeLabels[main]}</Button>}
    </>}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:flex-1 lg:min-h-0">
        <Preview url={pdf} mime="application/pdf" name={title} className="max-lg:order-2" />
        <div className="grid gap-4 content-start lg:overflow-y-auto">
          <Card>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="text-2xl font-semibold tracking-tight">{doc.currency === 'EUR' ? formatEuro(doc.gross) : <><Money cents={doc.gross} /> {doc.currency}</>}</div>
                {payment && payment.open !== 0 && payment.state !== 'open' && <div className="text-muted">davon offen {formatEuro(payment.open)}</div>}
              </div>
              <StateBadge state={state} kind={doc.kind} />
            </div>
            <Facts items={[
              ['Datum', formatDate(doc.date)], ['Leistung', doc.periodStart ? `${formatDate(doc.periodStart)} – ${formatDate(doc.periodEnd)}` : formatDate(doc.deliveryDate)], [doc.kind === 'quote' ? 'Gültig bis' : 'Zahlbar bis', formatDate(doc.kind === 'quote' ? doc.validUntil : doc.dueDate)],
              ['Netto', doc.tax ? <Money key="n" cents={doc.net} /> : null], ['Umsatzsteuer', doc.tax ? <Money key="t" cents={doc.tax} /> : null], ['Abschläge', doc.prepaid ? <Money key="p" cents={-doc.prepaid} /> : null],
              ['Bestellung', doc.orderNumber], ['Referenz', doc.buyerReference], ['Versendet', doc.sentAt ? `${formatDate(doc.sentAt.slice(0, 10))}${doc.sentTo ? ` an ${doc.sentTo}` : ''}` : isBill(doc.kind) && doc.kind !== 'cancel' ? 'noch nicht' : null],
            ]} />
          </Card>
          {payment?.state === 'overdue' && <Callout tone="warn" title="Die Zahlung ist überfällig" actions={<Button size="sm" href="/mahnungen">Mahnen</Button>} />}
          {progress.length > 0 && (
            <Card title="Stand des Auftrags" flush>
              <Table rows={progress} rowKey={(p) => p.lineId} columns={[
                { key: 'name', label: 'Bestellt', sortable: false, render: (p) => <span className="block truncate max-w-[150px]" title={p.name}>{p.quantity.toLocaleString('de-DE')} {unitShort(p.unit)} {p.name}</span> },
                { key: 'delivered', label: 'Geliefert', type: 'number' }, { key: 'invoiced', label: 'Berechnet', type: 'number' },
              ]} />
            </Card>
          )}
          {receipts.length > 0 && (
            <Card title="Wareneingang" flush>
              <Table rows={receipts} rowKey={(p) => p.lineId} columns={[{ key: 'name', label: 'Position', render: (p) => <span className="block truncate max-w-[150px]" title={p.name}>{p.name}</span> }, { key: 'ordered', label: 'Bestellt', type: 'number' }, { key: 'received', label: 'Erhalten', type: 'number' }]} />
            </Card>
          )}
          {related.length > 0 && (
            <Card title="Gehört dazu">
              <div className="grid gap-1.5">
                {related.map((r) => (
                  <Link key={r.id} href={pathOf(r.kind, r.id)} className="flex justify-between gap-3 hover:text-accent">
                    <span className="truncate">{salesKinds[r.kind].title} {r.number ?? '(Entwurf)'}{r.status === 'cancelled' && <span className="text-faint"> storniert</span>}</span><span className="text-muted"><Money cents={r.gross} /></span>
                  </Link>
                ))}
              </div>
            </Card>
          )}
          {mayBooks && entries.length > 0 && (
            <Card title="Gebucht">
              <div className="grid gap-1.5">
                {entries.map((e) => <div key={e.id} className="flex justify-between gap-3"><span className="text-muted">{e.side === 'S' ? `${e.account} an ${e.contra}` : `${e.contra} an ${e.account}`}</span><Money cents={e.amount} /></div>)}
              </div>
              {doc.documentId && <p className="text-sm mt-2"><a className="text-accent" href={documentUrl(client.id, doc.documentId)} target="_blank" rel="noreferrer">Beleg im Archiv</a>{entries.every((e) => e.journalNo) && <span className="ml-2"><Badge>Festgeschrieben</Badge></span>}</p>}
            </Card>
          )}
        </div>
      </div>
      {open === 'send' && <SendDialog detail={detail} onClose={() => setOpen(null)} />}
      {open === 'cancel' && <CancelDialog detail={detail} onClose={() => setOpen(null)} />}
      {open === 'advance' && <AdvanceDialog busy={make.isPending} onClose={() => setOpen(null)} onMake={(share) => make.mutate({ clientId: client.id, ids: [doc.id], kind: 'advance', ...share })} />}
      {open === 'receive' && <ReceiveDialog detail={detail} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function SendDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const client = useClient()
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const [mail, setMail] = useState(detail.mail!)
  const send = api.invoicing.send.useMutation({ success: 'Versendet', onSuccess: onClose })
  const name = `${salesKinds[detail.doc.kind].title} ${detail.doc.number}.pdf`
  return (
    <Dialog open title="Per E-Mail senden" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={send.isPending} disabled={!settings.data?.mail || !mail.to} onClick={() => send.mutate({ clientId: client.id, id: detail.doc.id, ...mail })}>Senden</Button></>}>
      <div className="grid gap-3.5">
        {settings.data && !settings.data.mail && <Callout tone="warn" title="Noch kein Postausgang">Die Kanzlei kann ihn unter Verwaltung, E-Mail einrichten. Bis dahin laden Sie das PDF herunter und senden es selbst.</Callout>}
        <Field label="An"><TextInput type="email" value={mail.to} onChange={(to) => setMail({ ...mail, to })} /></Field>
        <Field label="Betreff"><TextInput value={mail.subject} onChange={(subject) => setMail({ ...mail, subject })} /></Field>
        <Field label="Nachricht"><TextArea rows={8} value={mail.text} onChange={(text) => setMail({ ...mail, text })} /></Field>
        <p className="text-muted">Anhang: {name}{detail.doc.xmlDocumentId ? ' und die XRechnung als XML' : ''}. Antworten gehen an {client.email ?? 'Ihre Adresse'}.</p>
      </div>
    </Dialog>
  )
}

function CancelDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const [date, setDate] = useState<string | null>(today())
  const [reason, setReason] = useState('')
  const cancel = api.invoicing.cancel.useMutation({ success: (r) => `Storniert mit ${r.number}`, onSuccess: (r) => (onClose(), navigate(pathOf('cancel', r.id))) })
  return (
    <Dialog open size="sm" title={`${detail.doc.number} stornieren?`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" busy={cancel.isPending} disabled={!date} onClick={() => cancel.mutate({ clientId: client.id, id: detail.doc.id, date: date!, reason })}>Stornieren</Button></>}>
      <div className="grid gap-3.5">
        <p className="text-muted">Es entsteht eine Stornorechnung über den ganzen Betrag, und die Buchung wird zurückgenommen. Soll nur ein Teil berichtigt werden, schreiben Sie eine Gutschrift.</p>
        <Field label="Datum"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Grund" hint="Steht auf der Stornorechnung."><TextInput value={reason} onChange={setReason} /></Field>
      </div>
    </Dialog>
  )
}

function AdvanceDialog({ busy, onClose, onMake }: { busy: boolean; onClose: () => void; onMake: (share: { percent?: number; amount?: number }) => void }) {
  const [by, setBy] = useState<'percent' | 'amount'>('percent')
  const [percent, setPercent] = useState<number | null>(30)
  const [amount, setAmount] = useState<number | null>(null)
  return (
    <Dialog open size="sm" title="Abschlag berechnen" hint="Die Schlussrechnung zieht bezahlte Abschläge später ab." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} disabled={by === 'percent' ? !percent : !amount} onClick={() => onMake(by === 'percent' ? { percent: percent! } : { amount: amount! })}>Entwurf anlegen</Button></>}>
      <div className="grid gap-3.5 justify-items-start">
        <Segmented value={by} onChange={setBy} items={[{ value: 'percent', label: 'Anteil' }, { value: 'amount', label: 'Betrag' }]} />
        {by === 'percent' ? <Field label="Prozent vom Auftrag"><NumberInput value={percent} onChange={setPercent} /></Field> : <Field label="Betrag ohne Umsatzsteuer"><MoneyInput value={amount} onChange={setAmount} /></Field>}
      </div>
    </Dialog>
  )
}

function ReceiveDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [came, setCame] = useState<Record<number, number>>(() => Object.fromEntries(detail.receipts.map((r) => [r.lineId, Math.max(0, r.ordered - r.received)])))
  const receive = api.invoicing.receive.useMutation({ success: 'Wareneingang gebucht', onSuccess: onClose })
  return (
    <Dialog open title="Wareneingang buchen" hint={`${detail.doc.buyer.name}, ${detail.doc.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={receive.isPending} disabled={!date} onClick={() => receive.mutate({ clientId: client.id, id: detail.doc.id, date: date!, lines: Object.entries(came).map(([lineId, quantity]) => ({ lineId: Number(lineId), quantity })) })}>Buchen</Button></>}>
      <div className="grid gap-4">
        <Fields><Field label="Eingegangen am"><DateInput value={date} onChange={setDate} /></Field></Fields>
        <Table rows={detail.receipts} rowKey={(r) => r.lineId} columns={[
          { key: 'name', label: 'Position' }, { key: 'ordered', label: 'Bestellt', type: 'number', render: (r) => `${r.ordered.toLocaleString('de-DE')} ${unitShort(r.unit)}` }, { key: 'received', label: 'Bisher', type: 'number' },
          { key: 'now', label: 'Jetzt', type: 'number', width: 120, render: (r) => <NumberInput aria-label={`Menge ${r.name}`} digits={3} value={came[r.lineId]} onChange={(v) => setCame({ ...came, [r.lineId]: v ?? 0 })} /> },
        ]} />
        <p className="text-muted">Der Bestand steigt um diese Mengen, bewertet mit dem Bestellpreis. Die Rechnung des Lieferanten buchen Sie wie gewohnt unter Belege.</p>
      </div>
    </Dialog>
  )
}

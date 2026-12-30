import { useState } from 'react'
import { Landmark, MoreHorizontal, Printer } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatDate, today, year } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { taxNames, type TaxName } from '~/server/modules/taxes/states.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, cx, Empty, Menu, Page, Segmented, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { LedgerCard } from './Booking.tsx'
import { OrderDialog, PayDialog, PayeesDialog, PrepaymentDialog } from './AccountDialogs.tsx'
import { DueDialog, StatementDialog } from './StatementDialog.tsx'

export type Due = Out<'taxes', 'account'>['dues'][number]

/** What the tax offices ask for, what was paid, and what is still open. */
export default function Account() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write')
  const mayPay = useCan('bank:write')
  const { data } = api.taxes.account.use({ clientId: client.id })
  const [selected, setSelected] = useState(new Set<string | number>())
  // "Bescheide" sends a reminder or a statement here.
  const [params] = useSearchParams()
  const given = Number(params.get('dokument')) || null
  const [dialog, setDialog] = useState<'prepayments' | 'due' | 'statement' | 'payees' | 'order' | { pay: Due } | { charge: Due } | null>(given && staff && mayWrite ? 'statement' : null)
  const [tax, setTax] = useState<TaxName | 'all'>('all')
  const removeDue = api.taxes.removeDue.useMutation()
  const removePayment = api.taxes.removePayment.useMutation({ success: 'Zahlung entfernt' })
  if (!data) return <Spinner />
  const now = today()
  const taxes = (Object.keys(taxNames) as TaxName[]).filter((t) => data.dues.some((d) => d.tax === t))
  const years = [...Map.groupBy(data.dues.filter((d) => tax === 'all' || d.tax === tax), (d) => d.year)].sort(([a], [b]) => b - a)
  const chosen = data.dues.filter((d) => selected.has(d.id))
  const menu = (d: Due) => [
    mayWrite && d.open !== 0 && { label: d.open > 0 ? 'Zahlung eintragen' : 'Erstattung eintragen', onSelect: () => setDialog({ pay: d }) },
    ...(mayWrite ? d.payments.map((p) => p.id !== null && { label: `Zahlung vom ${formatDate(p.date)} entfernen`, onSelect: () => removePayment.mutate({ clientId: client.id, id: p.id! }) }) : []),
    staff && mayWrite && d.charge > 0 && { label: 'Säumniszuschlag eintragen', onSelect: () => setDialog({ charge: d }) },
    d.vatReturnId !== null && { label: 'Umsatzsteuer öffnen', href: `/m/${client.id}/${d.period ? 'umsatzsteuer' : 'ust-erklaerung'}` },
    d.filingId !== null && { label: 'Lohnmeldungen öffnen', href: `/m/${client.id}/lohn-meldungen` },
    d.assessmentId !== null && { label: 'Bescheid öffnen', href: `/m/${client.id}/bescheide/${d.assessmentId}` },
    staff && mayWrite && !d.assessmentId && !d.vatReturnId && !d.filingId && !d.payments.length && d.kind !== 'prepayment' && { label: 'Löschen', danger: true, onSelect: () => removeDue.mutate({ clientId: client.id, id: d.id }) },
  ]
  return (
    <Page title="Steuerkonto" hint="Nach Bescheiden, abgegebenen Anmeldungen und Ihren Eintragungen. Das Konto beim Finanzamt fragt das Programm nicht ab."
      actions={
        <>
          <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
            { label: 'Kontoauszug als PDF', icon: Printer, href: fileUrl(`taxes/${client.id}/account.pdf`) },
            staff && mayWrite && { label: 'Schreiben des Finanzamts eintragen', onSelect: () => setDialog('statement') },
            staff && mayWrite && { label: 'Einzelnen Betrag erfassen', onSelect: () => setDialog('due') },
            mayWrite && { label: 'Bankverbindung der Empfänger', onSelect: () => setDialog('payees') },
          ]} />
          {staff && mayWrite && <Button onClick={() => setDialog('prepayments')}>Vorauszahlungen</Button>}
          {mayPay && chosen.length > 0 && <Button look="primary" onClick={() => setDialog('order')}>{chosen.length} überweisen</Button>}
        </>
      }>
      <Stats>
        <Stat label="Noch zu zahlen" value={formatEuro(data.toPay)} delta={data.overdue > 0 ? `${formatEuro(data.overdue)} überfällig` : undefined} tone="bad" />
        <Stat label="Nächster Termin" value={data.next ? formatDate(data.next.due) : 'Keiner'} delta={data.next && `${formatEuro(data.next.open)}, ${data.next.title}`} />
        <Stat label="Erstattungen erwartet" value={formatEuro(data.refund)} />
        {data.charges > 0 && <Stat label="Säumniszuschläge bis heute" value={formatEuro(data.charges)} delta="Errechnet, noch nicht festgesetzt" />}
        {data.suspended > 0 && <Stat label="Vollziehung ausgesetzt" value={formatEuro(data.suspended)} />}
      </Stats>
      <LedgerCard />
      {years.length === 0 && <Card><Empty icon={Landmark} title="Noch nichts auf dem Steuerkonto">Bescheide, Umsatzsteuer und Lohnsteuer kommen von selbst hierher. Vorauszahlungen tragen Sie einmal im Jahr ein.</Empty></Card>}
      {taxes.length > 1 && <div><Segmented label="Steuer" value={tax} onChange={setTax} items={[{ value: 'all', label: 'Alle' }, ...taxes.map((t) => ({ value: t, label: taxNames[t] }))]} /></div>}
      {years.map(([y, rows]) => (
        <Card key={y} flush title={String(y)}>
          <Table rows={rows} rowKey={(d) => d.id} selection={mayPay ? { selected, onChange: setSelected, disabled: (d) => d.open <= 0 || d.suspended || d.debit || ((d.vatReturnId !== null || d.filingId !== null) && d.orderedAt !== null) } : undefined} columns={[
            { key: 'due', label: 'Fällig', type: 'date', width: 110 },
            { key: 'title', label: 'Vorgang', render: (d) => <>{d.title}{d.note && <span className="block text-sm text-muted">{d.note}</span>}</> },
            { key: 'state', label: 'Stand', wide: true, sortable: false, render: (d) => <State due={d} now={now} /> },
            { key: 'amount', label: 'Betrag', type: 'money', wide: true },
            { key: 'paid', label: 'Gezahlt', type: 'money', wide: true, render: (d) => (d.paid ? <span title={d.payments.map((p) => `${formatDate(p.date)}: ${formatEuro(p.amount)}`).join('\n')}>{formatCents(d.paid)}</span> : null) },
            { key: 'open', label: 'Offen', type: 'money', total: true, render: (d) => (d.open === 0 ? null : <span className={cx('font-medium', d.open < 0 && 'text-good')}>{formatCents(d.open)}</span>) },
            { key: 'menu', label: '', width: 48, sortable: false, render: (d) => (menu(d).some(Boolean) ? <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={menu(d)} /> : null) },
          ]} />
        </Card>
      ))}
      {dialog === 'prepayments' && <PrepaymentDialog initialYear={year(now)} onClose={() => setDialog(null)} />}
      {dialog === 'due' && <DueDialog onClose={() => setDialog(null)} />}
      {dialog === 'statement' && <StatementDialog documentId={given} onClose={() => setDialog(null)} />}
      {dialog === 'payees' && <PayeesDialog payees={data.payees} unnamed={!Object.keys(data.payees.towns).length || data.dues.some((d) => d.tax === 'gewst' && !d.town)} onClose={() => setDialog(null)} />}
      {dialog === 'order' && <OrderDialog dues={chosen} payees={data.payees} onPayees={() => setDialog('payees')} onClose={() => setDialog(null)} onDone={() => (setDialog(null), setSelected(new Set()))} />}
      {dialog !== null && typeof dialog === 'object' && ('pay' in dialog ? <PayDialog due={dialog.pay} onClose={() => setDialog(null)} /> : <DueDialog charge={dialog.charge} onClose={() => setDialog(null)} />)}
    </Page>
  )
}

function State({ due: d, now }: { due: Due; now: string }) {
  const late = d.charge > 0 && <span className="ml-2 text-sm text-muted">Säumniszuschlag {d.open > 0 && 'bis heute '}{formatEuro(d.charge)}</span>
  if (d.suspended) return <Badge tone="accent">Ausgesetzt</Badge>
  if (d.open === 0) return <span className="whitespace-nowrap"><Badge tone="good">Erledigt</Badge>{late}</span>
  if (d.open < 0) return <Badge>Erstattung erwartet</Badge>
  if (d.debit) return <Badge tone="accent">Lastschrift{d.due < now && ', noch nicht gebucht'}</Badge>
  if (d.orderedAt) return <Badge tone="accent">Überweisung vorbereitet</Badge>
  if (d.due < now) return <span className="whitespace-nowrap"><Badge tone="bad">Überfällig</Badge>{late}</span>
  return <Badge>Offen</Badge>
}

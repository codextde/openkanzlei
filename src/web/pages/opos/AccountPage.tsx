import { FileText, MoreHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { bucketLabels, overdueDays } from '~/core/opos/aging.ts'
import { api, documentUrl, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, type Column, DateInput, Empty, Menu, Money, Page, Segmented, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { ClearSheet } from './ClearSheet.tsx'
import { ItemSheet } from './ItemSheet.tsx'
import { type DetailItem, levelNames, query, typeNames, useAsOf } from './parts.tsx'
import { TermsDialog } from './TermsDialog.tsx'

export default function AccountPage() {
  const client = useClient()
  const { account } = useParams<{ account: string }>()
  const mayBook = useCan('rewe:write')
  const mayDun = useCan('bank:write')
  const standard = useAsOf()
  const [chosenDay, setChosenDay] = useState<string | null>(null)
  const asOf = chosenDay ?? standard
  const [view, setView] = useState<'open' | 'all'>('open')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [current, setCurrent] = useState<number | null>(null)
  const [panel, setPanel] = useState<'clear' | 'terms' | null>(null)
  const detail = api.opos.account.use({ clientId: client.id, account, asOf })
  const block = api.opos.savePartner.useMutation({ success: (_, i) => (i.dunningBlocked ? 'Mahnsperre gesetzt.' : 'Mahnsperre aufgehoben.') })
  const data = detail.data
  const rows = useMemo(() => data?.items.filter((i) => view === 'all' || i.open !== 0).toReversed(), [data, view])
  if (detail.error) return <Empty title={detail.error.message} action={<Button href="/op">Zu den offenen Posten</Button>} />
  if (!data) return <Spinner />
  const { partner, terms } = data
  const customer = partner.kind === 'customer'
  const over = terms.creditLimit !== null && data.open > terms.creditLimit
  const columns: Column<DetailItem>[] = [
    { key: 'doc1', label: 'Beleg', width: 130, value: (i) => i.doc1 ?? '', render: (i) => <span className="font-medium">{i.doc1 ?? <span className="text-faint font-normal">ohne Nummer</span>}</span> },
    { key: 'date', label: 'Datum', type: 'date', width: 100, wide: true },
    { key: 'dueDate', label: 'Fällig', type: 'date', width: 100, value: (i) => (i.amount > 0 ? i.dueDate : null) },
    { key: 'text', label: 'Text', wide: true, render: (i) => (
      <span className="flex items-center gap-2 min-w-0">
        <span className="truncate">{i.text}</span>
        {i.type !== 'invoice' && <Badge>{typeNames[i.type]}</Badge>}
        {i.dunningLevel > 0 && i.open > 0 && <Badge tone={i.dunningLevel >= 3 ? 'bad' : 'warn'}>{levelNames[i.dunningLevel]}</Badge>}
        {i.collectionAt && i.open !== 0 && <Badge tone="bad">Inkasso</Badge>}
        {i.dunningBlocked && <Badge>Mahnsperre</Badge>}
      </span>
    ) },
    { key: 'late', label: 'Tage', type: 'number', width: 70, value: (i) => (i.open > 0 ? overdueDays(i.dueDate, asOf) || null : null), render: (i) => (i.open > 0 && i.dueDate < asOf ? <span className="text-warn">{overdueDays(i.dueDate, asOf)}</span> : null) },
    { key: 'amount', label: 'Betrag', type: 'money', width: 118, wide: true },
    { key: 'paid', label: 'Ausgeglichen', type: 'money', width: 118, wide: true, render: (i) => <Money cents={i.paid} blankZero /> },
    { key: 'open', label: 'Offen', type: 'money', width: 118, render: (i) => <Money cents={i.open} blankZero signed className="font-medium" />, total: true },
  ]
  const item = data.items.find((i) => i.id === current)

  return (
    <Page title={partner.name}
      hint={[`${customer ? 'Debitor' : 'Kreditor'} ${partner.account}`, `Zahlungsziel ${data.termDays} Tage`, partner.discountPercent ? `${partner.discountPercent} % Skonto in ${partner.discountDays} Tagen` : '', customer ? (terms.consumer ? 'Verbraucher' : 'Unternehmen') : ''].filter(Boolean).join(' · ')}
      actions={<>
        <Button href="/op">Alle Konten</Button>
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
          { label: 'Kontoblatt', href: `/m/${client.id}/konten/${account}` },
          { label: 'Saldenbestätigung als PDF', href: fileUrl(`opos/${client.id}/confirmations.pdf?${query({ asOf, accounts: account })}`) },
          customer && mayDun && { label: 'Limit und Zinssatz', onSelect: () => setPanel('terms') },
          customer && mayDun && { label: partner.dunningBlocked ? 'Mahnsperre aufheben' : 'Mahnsperre setzen', onSelect: () => block.mutate({ clientId: client.id, account, dunningBlocked: !partner.dunningBlocked }) },
        ]} />
        {mayBook && <Button look="primary" onClick={() => setPanel('clear')}>Ausgleichen{selected.size > 0 ? ` (${selected.size})` : ''}</Button>}
      </>}>
      <Stats>
        <Stat label={customer ? 'Schuldet uns' : 'Wir schulden'} value={<Money cents={data.open} euro />} delta={terms.creditLimit !== null ? `Limit ${formatEuro(terms.creditLimit)}${over ? ' überschritten' : ''}` : partner.dunningBlocked ? 'Mahnsperre' : undefined} tone={over ? 'bad' : 'plain'} />
        <Stat label="Überfällig" value={<Money cents={data.overdue} euro />} tone={data.overdue > 0 ? 'warn' : 'plain'} delta={data.overdue > 0 ? bucketLabels.slice(1).filter((_, i) => data.buckets[i + 1]! > 0).join(', ') : 'Alles im Zahlungsziel'} />
        <Stat label="Zahlt im Schnitt nach" value={data.pays ? `${data.pays.days} Tagen` : 'offen'} delta={data.pays ? (data.pays.late > 0 ? `${data.pays.late} Tage nach Fälligkeit` : data.pays.late < 0 ? `${-data.pays.late} Tage vor Fälligkeit` : 'pünktlich') : 'Noch keine Zahlung in zwölf Monaten'} tone={data.pays && data.pays.late > 0 ? 'warn' : 'plain'} />
      </Stats>
      <Toolbar>
        <Segmented label="Posten" value={view} onChange={setView} items={[{ value: 'open', label: 'Offene' }, { value: 'all', label: 'Alle' }]} />
        <Spacer />
        <label className="flex items-center gap-2 text-muted">Stichtag <DateInput value={asOf} onChange={setChosenDay} className="w-32!" /></label>
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(i) => i.id} columns={columns} current={current} onRow={(i) => setCurrent(i.id)} selection={mayBook ? { selected, onChange: setSelected, disabled: (i) => i.open === 0 } : undefined}
          empty={<Empty title="Nichts offen">{view === 'open' ? 'Ausgeglichene Posten stehen unter „Alle“.' : undefined}</Empty>} />
      </Card>
      {data.letters.length > 0 && (
        <Card title="Mahnungen" flush className="overflow-hidden">
          <Table rows={data.letters} rowKey={(l) => l.id} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'level', label: 'Stufe', render: (l) => levelNames[l.level] }, { key: 'sentAt', label: 'Versand', wide: true, render: (l) => (l.sentAt ? `per E-Mail am ${formatDate(l.sentAt.slice(0, 10))}` : 'als Brief') },
            { key: 'open', label: 'Angemahnt', type: 'money', width: 130 }, { key: 'documentId', label: '', width: 90, render: (l) => l.documentId && <Button size="sm" look="quiet" icon={FileText} href={documentUrl(client.id, l.documentId)}>Brief</Button> },
          ]} />
        </Card>
      )}
      {item && <ItemSheet item={item} customer={customer} asOf={asOf} onClose={() => setCurrent(null)} />}
      {panel === 'clear' && <ClearSheet detail={data} initial={[...selected].map(Number)} onClose={() => setPanel(null)} onDone={() => (setSelected(new Set()), setPanel(null))} />}
      {panel === 'terms' && <TermsDialog partner={partner} terms={terms} onClose={() => setPanel(null)} />}
    </Page>
  )
}

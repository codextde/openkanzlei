import { useMemo, useState } from 'react'
import { FileText, Plus, Receipt } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, downloadCsv, Empty, Field, Fields, Form, MoneyInput, Output, Page, SearchInput, Select, Spacer, Stat, Stats, Table, Tabs, TextInput, Toolbar } from '../../kit/index.ts'
import { Expenses } from './Expenses.tsx'
import { Debits, Dunning, FeeSettings } from './FeeMoney.tsx'
import { InvoiceSheet } from './InvoiceSheet.tsx'
import { ClientInput, ClientName, relative, useParam } from './parts.tsx'

type Invoice = Out<'practice', 'invoices'>[number]

export function InvoiceState({ row: r }: { row: Invoice }) {
  if (r.status === 'draft') return <Badge>Entwurf</Badge>
  if (r.kind === 'credit') return <Badge>Korrektur</Badge>
  if (r.cancelledBy) return <Badge>Storniert</Badge>
  if (r.open <= 0) return <Badge tone="good">Bezahlt</Badge>
  if (r.due < today()) return <Badge tone="bad">{r.dunningLevel ? `Mahnstufe ${r.dunningLevel}` : relative(r.due)}</Badge>
  return <Badge tone="accent">{r.collectedAt ? 'Im Einzug' : r.open < r.gross - r.deducted ? 'Teilweise bezahlt' : 'Offen'}</Badge>
}

export default function Fees() {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [tab, setTab] = useParam('ansicht')
  const [open, setOpen] = useParam('id')
  const [adding, setAdding] = useState(false)
  const show = (id: number) => setOpen(String(id))
  return (
    <Page title="Honorare" actions={mayWrite && <Button look={tab ? 'plain' : 'primary'} icon={Plus} onClick={() => setAdding(true)}>Neue Rechnung</Button>}>
      <Tabs value={tab ?? 'rechnungen'} onChange={(t) => setTab(t === 'rechnungen' ? null : t)} items={[{ value: 'rechnungen', label: 'Rechnungen' }, { value: 'abrechnen', label: 'Abzurechnen' }, { value: 'laufend', label: 'Laufende Arbeit' }, { value: 'auslagen', label: 'Auslagen' }, { value: 'mahnen', label: 'Mahnen' }, { value: 'lastschrift', label: 'Lastschriften' }, ...(me.chief ? [{ value: 'einstellungen', label: 'Einstellungen' }] : [])]} />
      {tab === 'abrechnen' ? <Unbilled onDone={() => setTab(null)} onOpen={(id) => (setTab(null), show(id))} /> : tab === 'laufend' ? <WorkInProgress /> : tab === 'auslagen' ? <Expenses onInvoice={(id) => (setTab(null), show(id))} /> : tab === 'mahnen' ? <Dunning /> : tab === 'lastschrift' ? <Debits /> : tab === 'einstellungen' ? <FeeSettings /> : <Invoices onOpen={show} onBill={() => setTab('abrechnen')} />}
      {open && <InvoiceSheet key={open} id={Number(open)} onClose={() => setOpen(null)} onOpen={show} />}
      {adding && <NewInvoice onClose={() => setAdding(false)} onCreated={(id) => (setAdding(false), setTab(null), show(id))} />}
    </Page>
  )
}

function Invoices({ onOpen, onBill }: { onOpen: (id: number) => void; onBill: () => void }) {
  const now = Number(today().slice(0, 4))
  const mayWrite = useCan('kanzlei:write')
  const [state, setState] = useState<'all' | 'draft' | 'open' | 'overdue'>('all')
  const [year, setYear] = useState(now)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const all = api.practice.invoices.use({ state: 'open' })
  const list = api.practice.invoices.use({ state, year: state === 'all' ? year : undefined })
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return list.data?.filter((r) => words.every((w) => `${r.number ?? 'entwurf'} ${r.clientNumber} ${r.clientName}`.toLowerCase().includes(w)))
  }, [list.data, search])
  const issue = api.practice.issueInvoices.useMutation({ success: (o) => `${o.issued} ${o.issued === 1 ? 'Rechnung' : 'Rechnungen'} ausgestellt${o.mailed ? `, ${o.mailed} verschickt` : ''}${o.failed.length ? `. ${o.failed[0]}` : ''}.`, onSuccess: () => setSelected(new Set()) })
  const sum = (list: Invoice[] | undefined) => (list ?? []).reduce((n, r) => n + r.open, 0)
  const late = all.data?.filter((r) => r.due < today())
  const drafts = rows?.filter((r) => selected.has(r.id)) ?? []
  const send = async () => {
    const mail = await confirm({ title: `${drafts.length} ${drafts.length === 1 ? 'Rechnung' : 'Rechnungen'} ausstellen?`, text: `Zusammen ${formatEuro(drafts.reduce((n, r) => n + r.gross - r.deducted, 0))}. Danach lassen sie sich nur noch mit einer Korrektur ändern.`, action: 'Ausstellen' })
    if (mail) issue.mutate({ ids: drafts.map((r) => r.id) })
  }
  return (
    <>
      <Stats>
        <Stat label="Offen" value={formatEuro(sum(all.data))} delta={`${all.data?.length ?? 0} Rechnungen`} />
        <Stat label="Überfällig" value={formatEuro(sum(late))} delta={`${late?.length ?? 0} Rechnungen`} tone={late?.length ? 'bad' : 'plain'} />
        <Stat label={`Netto ${year}`} value={state === 'all' && list.data ? formatEuro(list.data.filter((r) => r.status === 'issued' && r.kind !== 'advance').reduce((n, r) => n + r.net, 0)) : '–'} />
      </Stats>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Nummer oder Mandant" />
        <Select aria-label="Stand" className="w-40!" value={state} onChange={setState} options={[{ value: 'all', label: 'Alle' }, { value: 'draft', label: 'Entwürfe' }, { value: 'open', label: 'Offen' }, { value: 'overdue', label: 'Überfällig' }]} />
        {state === 'all' && <Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={[now - 2, now - 1, now].map((y) => ({ value: y, label: String(y) }))} />}
        <Spacer />
        <Output files={[{ label: 'CSV', onSelect: () => rows && downloadCsv(`Honorare ${year}.csv`, ['Nummer', 'Datum', 'Mandant', 'Name', 'Netto', 'Umsatzsteuer', 'Brutto', 'Fällig', 'Offen'], rows.map((r) => [r.number, formatDate(r.date), r.clientNumber, r.clientName, r.net / 100, r.vat / 100, r.gross / 100, formatDate(r.due), r.open / 100])) }]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => onOpen(r.id)} height="calc(100dvh - 340px)" selection={mayWrite ? { selected, onChange: setSelected, disabled: (r) => r.status !== 'draft' } : undefined}
          empty={<Empty icon={Receipt} title="Keine Rechnungen" action={<Button onClick={onBill}>Ansehen, was abzurechnen ist</Button>} />}
          columns={[
            { key: 'number', label: 'Nummer', width: 130, wide: true, value: (r) => r.number ?? '', render: (r) => r.number ?? <span className="text-faint">–</span> }, { key: 'date', label: 'Datum', type: 'date', width: 105, wide: true }, { key: 'clientNumber', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(34ch,30vw)]"><ClientName name={r.clientName} number={r.clientNumber} /><span className="md:hidden block text-sm text-muted pb-1">{r.number ?? 'Entwurf'}</span></span> },
            { key: 'net', label: 'Netto', type: 'money', wide: true, total: true }, { key: 'gross', label: 'Brutto', type: 'money', total: true }, { key: 'due', label: 'Fällig', type: 'date', width: 105, wide: true }, { key: 'open', label: 'Offen', type: 'money', wide: true, total: true, value: (r) => (r.status === 'draft' ? 0 : r.open) }, { key: 'state', label: 'Stand', width: 140, sortable: false, render: (r) => <InvoiceState row={r} /> },
          ]} />
      </Card>
      {selected.size > 0 && <div className="sticky bottom-3 pop flex items-center gap-3 px-4 py-2.5 self-center"><span>{selected.size} {selected.size === 1 ? 'Entwurf' : 'Entwürfe'}</span><Button look="primary" busy={issue.isPending} onClick={send}>Ausstellen</Button><Button look="quiet" onClick={() => setSelected(new Set())}>Aufheben</Button></div>}
    </>
  )
}

/** The monthly run: everything ready, one draft per client. */
function Unbilled({ onDone, onOpen }: { onDone: () => void; onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const now = today()
  const months = Array.from({ length: 4 }, (_, n) => new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - n, 1)).toISOString().slice(0, 7))
  const [until, setUntil] = useState(months[1]!)
  const [date, setDate] = useState<string | null>(now)
  const [without, setWithout] = useState(new Set<string | number>())
  const { data } = api.practice.unbilled.use({ until })
  const selected = new Set((data ?? []).filter((r) => !without.has(r.clientId)).map((r) => r.clientId as string | number))
  const run = api.practice.runInvoices.useMutation({ success: (o) => `${o.created} Entwürfe angelegt. Bitte ansehen und ausstellen.`, onSuccess: onDone })
  const one = api.practice.createInvoice.useMutation({ onSuccess: (o) => onOpen(o.id) })
  return (
    <>
      <Toolbar>
        <Field label="Leistungen bis"><Select className="w-36!" value={until} onChange={setUntil} options={months.map((m) => ({ value: m, label: `${m.slice(5)}/${m.slice(0, 4)}` }))} /></Field>
        <Field label="Rechnungsdatum"><DateInput className="w-32!" value={date} onChange={setDate} /></Field>
        <Spacer />
        {mayWrite && <Button look="primary" disabled={selected.size === 0 || !date} busy={run.isPending} onClick={() => run.mutate({ clientIds: [...selected].map(Number), until, date: date! })}>{selected.size === 1 ? 'Einen Entwurf anlegen' : `${selected.size} Entwürfe anlegen`}</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(r) => r.clientId} selection={mayWrite ? { selected, onChange: (next) => setWithout(new Set((data ?? []).filter((r) => !next.has(r.clientId)).map((r) => r.clientId))) } : undefined}
          empty={<Empty icon={FileText} title="Alles ist abgerechnet">Hier stehen offene Monate, fertige Aufträge, abrechenbare Zeiten und Auslagen.</Empty>}
          columns={[
            { key: 'name', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(34ch,30vw)]"><ClientName name={r.name} number={r.number} /></span> },
            { key: 'items', label: 'Was', sortable: false, wide: true, render: (r) => <span className="block truncate max-w-[52ch] text-muted" title={r.items.join('\n')}>{r.items.slice(0, 3).join(', ')}{r.items.length > 3 ? ` und ${r.items.length - 3} weitere` : ''}</span> },
            { key: 'warnings', label: '', sortable: false, wide: true, render: (r) => (r.warnings ? <Badge tone="warn">Prüfen</Badge> : null) }, { key: 'net', label: 'Netto', type: 'money', total: true },
            { key: 'open', label: '', sortable: false, width: 110, render: (r) => mayWrite && <Button size="sm" busy={one.isPending} onClick={() => one.mutate({ clientId: r.clientId, until })}>Einzeln</Button> },
          ]} />
      </Card>
    </>
  )
}

function WorkInProgress() {
  const { data } = api.practice.workInProgress.use()
  return (
    <Card flush>
      <Table rows={data} rowKey={(r) => `${r.clientId}:${r.engagementId}`} height="calc(100dvh - 210px)" empty={<Empty icon={FileText} title="Keine offenen Zeiten" />}
        columns={[
          { key: 'name', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(34ch,30vw)]"><ClientName name={r.name} number={r.number} /><span className="md:hidden block text-sm text-muted truncate pb-1">{r.title ?? 'Ohne Auftrag'}</span></span> }, { key: 'title', label: 'Auftrag', wide: true, value: (r) => r.title ?? 'Ohne Auftrag' },
          { key: 'oldest', label: 'Älteste Zeit', type: 'date', wide: true }, { key: 'minutes', label: 'Stunden', type: 'number', render: (r) => formatMinutes(r.minutes) }, { key: 'value', label: 'Wert zum Satz', type: 'money', total: true },
          { key: 'billing', label: '', sortable: false, wide: true, width: 220, className: 'text-muted', render: (r) => (r.billing === 'hours' || !r.engagementId ? 'wird nach Stunden berechnet' : 'Gebühr folgt') },
        ]} />
    </Card>
  )
}

function NewInvoice({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [clientId, setClientId] = useState<number | null>(null)
  const [kind, setKind] = useState<'open' | 'empty' | 'advance'>('open')
  const [text, setText] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const fail = { onError: (e: { field?: string; message: string }) => (setError(e), true) }
  const create = api.practice.createInvoice.useMutation({ onSuccess: (o) => onCreated(o.id), ...fail })
  const submit = () => {
    if (!clientId) return setError({ field: 'clientId', message: 'Bitte einen Mandanten wählen.' })
    if (kind === 'advance') return amount ? create.mutate({ clientId, kind: 'advance', advance: { text, amount } }) : setError({ field: 'amount', message: 'Betrag fehlt.' })
    create.mutate({ clientId, empty: kind === 'empty', until: today().slice(0, 7) })
  }
  const other = error && error.field !== 'clientId' && error.field !== 'amount' && error.field !== 'text' ? error.message : null
  return (
    <Dialog open onClose={onClose} title="Neue Rechnung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="invoice" look="primary" busy={create.isPending}>Entwurf anlegen</Button></>}>
      <Form id="invoice" onSubmit={submit} className="grid gap-3.5">
        {other && <Callout tone="warn">{other}</Callout>}
        <Field label="Mandant" error={error?.field === 'clientId' && error.message}><ClientInput value={clientId} onChange={(id) => (setClientId(id), setError(null))} /></Field>
        <Field label="Womit beginnen?"><Select value={kind} onChange={(k) => (setKind(k), setError(null))} options={[{ value: 'open', label: 'Mit allem, was offen ist' }, { value: 'empty', label: 'Mit einer leeren Rechnung' }, { value: 'advance', label: 'Vorschuss anfordern (§ 8 StBVV)' }]} /></Field>
        {kind === 'advance' && <Fields><Field label="Wofür" error={error?.field === 'text' && error.message}><TextInput value={text} onChange={setText} placeholder="Vorschuss auf den Jahresabschluss" /></Field><Field label="Betrag netto" error={error?.field === 'amount' && error.message}><MoneyInput value={amount} onChange={(a) => (setAmount(a), setError(null))} /></Field></Fields>}
      </Form>
    </Dialog>
  )
}

import { useMemo, useState } from 'react'
import { CalendarClock, Plus } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { rhythms, upcoming } from '~/core/booking/schedule.ts'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, type Column, Empty, Page, Table, Tabs } from '../../kit/index.ts'
import { AccrualForm, AccrualSheet } from './Accrual.tsx'
import { RecurringForm } from './RecurringForm.tsx'
import { AccountName, entryCount, Turnover, useAccountNames } from './shared.tsx'

export type RecurringRow = Out<'booking', 'recurring'>[number]
type Due = Out<'booking', 'due'>[number]
const keyOf = (d: Due) => `${d.id}:${d.month}`

export default function Recurring() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const accrueEntry = Number(params.get('abgrenzen')) || null
  const [tab, setTab] = useState<'due' | 'all'>('due')
  const [form, setForm] = useState<RecurringRow | 'new' | 'accrual' | null>(null)
  const list = api.booking.recurring.use({ clientId: client.id })
  const { data: due, until } = useDue()
  const closeForm = () => (setForm(null), accrueEntry && setParams({}, { replace: true }))

  return (
    <Page title="Wiederkehrende Buchungen" hint="Miete, Leasing, Beiträge und Rechnungen, die auf mehrere Monate verteilt werden" actions={mayWrite && (
      <>
        <Button onClick={() => setForm('accrual')}>Rechnung abgrenzen</Button>
        <Button icon={Plus} onClick={() => setForm('new')}>Wiederkehrende Buchung</Button>
      </>
    )}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'due', label: 'Fällig', count: due?.length }, { value: 'all', label: 'Alle', count: list.data?.length }]} />
      {tab === 'due' ? <DueList due={due} until={until} any={Boolean(list.data?.length)} onAdd={() => setForm('new')} /> : <AllList rows={list.data} onOpen={setForm} onAdd={() => setForm('new')} />}
      {(form === 'accrual' || accrueEntry) && <AccrualForm entryId={accrueEntry} onClose={closeForm} />}
      {form === 'new' && <RecurringForm row={null} onClose={closeForm} />}
      {form && typeof form === 'object' && (form.kind === 'accrual' ? <AccrualSheet row={list.data?.find((r) => r.id === form.id) ?? form} onClose={closeForm} /> : <RecurringForm row={form} onClose={closeForm} />)}
    </Page>
  )
}

/** Due up to today, or up to the end of the month chosen on top. */
function useDue() {
  const client = useClient()
  const period = usePeriod()
  const until = period.month ? period.to : period.to < today() ? period.to : today()
  const { data } = api.booking.due.use({ clientId: client.id, until })
  return { data, until }
}

function DueList({ due, until, any, onAdd }: { due: Due[] | undefined; until: string; any: boolean; onAdd: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const names = useAccountNames()
  const [left, setLeft] = useState<Set<string | number>>(new Set())
  const bookable = due?.filter((d) => !d.problem) ?? []
  const chosen = bookable.filter((d) => !left.has(keyOf(d)))
  const book = api.booking.bookDue.useMutation({ success: (r) => `${entryCount(r.booked)} angelegt`, onSuccess: () => setLeft(new Set()) })
  const skip = api.booking.skipRecurring.useMutation({ success: 'Dieser Termin fällt aus' })

  const columns = useMemo<Column<Due>[]>(
    () => [
      { key: 'date', label: 'Datum', type: 'date', width: 110, value: (d) => d.entry.date },
      { key: 'name', label: 'Bezeichnung', className: 'whitespace-nowrap', render: (d) => <>{d.name}{d.problem && <span className="block text-sm text-warn">{d.problem}</span>}</> },
      { key: 'amount', label: 'Umsatz', type: 'money', width: 130, value: (d) => d.entry.amount, render: (d) => <Turnover {...d.entry} /> },
      { key: 'account', label: 'Konto', wide: true, value: (d) => d.entry.account, render: (d) => <AccountName nr={d.entry.account} name={names.get(d.entry.account)} max={205} /> },
      { key: 'contra', label: 'Gegenkonto', wide: true, value: (d) => d.entry.contra, render: (d) => <AccountName nr={d.entry.contra} name={names.get(d.entry.contra)} max={205} /> },
      { key: 'text', label: 'Buchungstext', wide: true, className: 'w-full max-w-0 truncate', value: (d) => d.entry.text },
      { key: 'skip', label: '', width: 100, render: (d) => mayWrite && <Button size="sm" look="quiet" onClick={() => skip.mutate({ clientId: client.id, id: d.id, month: d.month })}>Auslassen</Button> },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names, mayWrite, client.id],
  )
  return (
    <Card flush className="overflow-hidden" title={<span className="font-normal text-sm text-muted">Fällig bis {formatDate(until)}</span>} actions={mayWrite && chosen.length > 0 && (
      <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, until, items: chosen.map((d) => ({ id: d.id, month: d.month })) })}>
        {chosen.length === bookable.length ? `Alle ${chosen.length} buchen` : `${chosen.length} von ${bookable.length} buchen`} ({formatEuro(sum(chosen.map((d) => d.entry.amount)))})
      </Button>
    )}>
      <Table rows={due} columns={columns} rowKey={keyOf} selection={mayWrite ? { selected: new Set(chosen.map(keyOf)), disabled: (d) => Boolean(d.problem), onChange: (selected) => setLeft(new Set(bookable.map(keyOf).filter((k) => !selected.has(k)))) } : undefined}
        empty={any ? <Empty icon={CalendarClock} title="Nichts fällig">Bis zum {formatDate(until)} ist alles gebucht. Wählen Sie oben einen Monat, um dessen Buchungen im Voraus zu sehen.</Empty>
          : <Empty icon={CalendarClock} title="Noch keine wiederkehrenden Buchungen" action={mayWrite && <Button look="primary" onClick={onAdd}>Erste anlegen</Button>}>Einmal eintragen, danach jeden Monat mit einem Klick buchen.</Empty>} />
    </Card>
  )
}

function AllList({ rows, onOpen, onAdd }: { rows: RecurringRow[] | undefined; onOpen: (r: RecurringRow) => void; onAdd: () => void }) {
  const names = useAccountNames()
  const mayWrite = useCan('rewe:write')
  const next = (r: RecurringRow) => (r.paused ? null : (upcoming(r, '0000-00-00', 1200).find((o) => !r.booked.includes(o.month) && !r.skipped.includes(o.month))?.date ?? null))
  const columns: Column<RecurringRow>[] = [
    { key: 'name', label: 'Bezeichnung', render: (r) => <span className="flex items-center gap-2">{r.name}{r.kind === 'accrual' && <Badge>Abgrenzung</Badge>}{r.paused && <Badge tone="warn">pausiert</Badge>}</span> },
    { key: 'every', label: 'Rhythmus', width: 150, value: (r) => rhythms[r.every] },
    { key: 'amount', label: 'Umsatz', type: 'money', width: 130, value: (r) => r.entry.amount, render: (r) => <Turnover {...r.entry} /> },
    { key: 'account', label: 'Konto', wide: true, value: (r) => r.entry.account, render: (r) => <AccountName nr={r.entry.account} name={names.get(r.entry.account)} max={205} /> },
    { key: 'contra', label: 'Gegenkonto', wide: true, value: (r) => r.entry.contra, render: (r) => <AccountName nr={r.entry.contra} name={names.get(r.entry.contra)} max={205} /> },
    { key: 'end', label: 'Läuft bis', wide: true, width: 140, value: (r) => r.end, render: (r) => (r.end ? formatMonth(r.end) : <span className="text-muted">unbefristet</span>) },
    { key: 'next', label: 'Nächster Termin', type: 'date', width: 130, value: next, render: (r) => (next(r) ? formatDate(next(r)) : <span className="text-muted">{r.paused ? '' : 'beendet'}</span>) },
  ]
  return <Card flush className="overflow-hidden"><Table rows={rows} columns={columns} rowKey={(r) => r.id} onRow={onOpen} empty={<Empty icon={CalendarClock} title="Noch keine wiederkehrenden Buchungen" action={mayWrite && <Button look="primary" onClick={onAdd}>Erste anlegen</Button>} />} /></Card>
}

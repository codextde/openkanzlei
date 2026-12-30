import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import { Link, useLocation, useParams } from 'wouter'
import { formatMonth, monthNames } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { AccountInput, Button, Card, Chart, type Column, Empty, Output, Page, Saldo, Spinner, Stat, Table } from '../../kit/index.ts'
import { AccountForm } from './AccountForm.tsx'
import { EntrySheet } from './EntrySheet.tsx'
import { AccountName, DocumentSheet } from './shared.tsx'

type Sheet = Out<'booking', 'sheet'>
type Row = Sheet['rows'][number]

/** Kontoblatt: opening balance, every posting with the running balance, months as a picture. */
export default function AccountSheet() {
  const { nr } = useParams<{ nr: string }>()
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [, navigate] = useLocation()
  const [open, setOpen] = useState<number | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const { data, error } = api.booking.sheet.use({ clientId: client.id, nr: nr!, fiscalYearId: period.year.id, from: period.from, to: period.to, months: period.months })

  const [previous, next] = [data?.previous, data?.next]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest('input,select,textarea,dialog,[role=menu]')) return
      if (e.key === 'ArrowLeft' && previous) navigate(`/konten/${previous}`)
      if (e.key === 'ArrowRight' && next) navigate(`/konten/${next}`)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [previous, next, navigate])

  const columns = useMemo<Column<Row>[]>(
    () => [
      { key: 'date', label: 'Datum', type: 'date', width: 100, sortable: false },
      { key: 'journalNo', label: 'Nr.', type: 'number', width: 64, wide: true, sortable: false, render: (r) => r.journalNo ?? <span className="text-faint">offen</span> },
      { key: 'doc1', label: 'Beleg', wide: true, className: 'whitespace-nowrap', sortable: false },
      { key: 'text', label: 'Buchungstext', className: 'max-w-[130px] md:max-w-[280px]', sortable: false, render: (r) => <span className="block truncate" title={r.text ?? undefined}>{r.text}</span> },
      { key: 'contra', label: 'Gegenkonto', wide: true, sortable: false, render: (r) => <Link className="hover:underline" href={`/konten/${r.contra}`}><AccountName nr={r.contra} name={r.contraName} /></Link> },
      { key: 'debit', label: 'Soll', type: 'money', width: 120, sortable: false, total: true, render: (r) => (r.debit ? formatCents(r.debit) : null) },
      { key: 'credit', label: 'Haben', type: 'money', width: 120, sortable: false, total: true, render: (r) => (r.credit ? formatCents(r.credit) : null) },
      { key: 'balance', label: 'Saldo', type: 'money', width: 140, sortable: false, total: <Saldo cents={data?.closing ?? 0} />, render: (r) => <Saldo cents={r.balance} /> },
      { key: 'document', label: '', width: 44, render: (r) => r.documentId !== null && <Button look="quiet" size="sm" icon={FileText} aria-label="Beleg ansehen" onClick={() => setViewing(r.documentId)} /> },
    ],
    [data?.closing],
  )

  if (error) return <Empty title={error.message} action={<Button href="/konten">Zum Kontenplan</Button>} />
  if (!data) return <Spinner />
  const { account } = data
  const person = account.kind === 'customer' || account.kind === 'supplier'
  const range = `year=${period.year.id}&from=${period.from}&to=${period.to}&nr=${account.nr}`
  return (
    <Page title={`${account.nr} ${account.name}`} hint={`Kontoblatt ${period.label}${account.auto ? ', rechnet Steuer automatisch' : ''}`} actions={
      <>
        <div className="w-60"><AccountInput placeholder="Anderes Konto" value="" onChange={(to) => to && navigate(`/konten/${to}`)} /></div>
        <Button icon={ChevronLeft} aria-label={previous ? `Vorheriges Konto ${previous}` : 'Vorheriges Konto'} disabled={!previous} onClick={() => navigate(`/konten/${previous}`)} />
        <Button icon={ChevronRight} aria-label={next ? `Nächstes Konto ${next}` : 'Nächstes Konto'} disabled={!next} onClick={() => navigate(`/konten/${next}`)} />
        {person ? <Button href={`/op/${account.nr}`}>Offene Posten</Button> : mayWrite && <Button onClick={() => setEditing(true)}>Bearbeiten</Button>}
        <Output files={[{ label: 'PDF', href: fileUrl(`booking/${client.id}/accounts.pdf?${range}`) }, { label: 'Excel', href: fileUrl(`booking/${client.id}/accounts.xlsx?${range}`) }]} />
      </>
    }>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] shrink-0">
        <div className="grid grid-cols-2 gap-3 content-stretch">
            <Stat label={period.month ? `Saldo am 1. ${formatMonth(period.month)}` : 'Anfangssaldo'} value={<Saldo cents={data.before} />} />
            <Stat label="Soll" value={formatCents(data.debit)} />
            <Stat label="Haben" value={formatCents(data.credit)} />
            <Stat label="Saldo" value={<Saldo cents={data.closing} />} />
        </div>
        <Months sheet={data} />
      </div>
      <Card flush className="overflow-hidden">
        <Table rows={data.rows} columns={columns} rowKey={(r) => r.id} onRow={(r) => setOpen(r.entryId)} height="max(320px, calc(100dvh - 440px))"
          empty={<Empty title={`Keine Buchungen ${period.month ? 'in diesem Monat' : 'in diesem Jahr'}`}>{data.before !== 0 ? 'Der Saldo stammt aus der Zeit davor.' : 'Wählen Sie oben einen anderen Zeitraum.'}</Empty>} />
      </Card>
      {open !== null && <EntrySheet id={open} onClose={() => setOpen(null)} />}
      {editing && <AccountForm account={account} onClose={() => setEditing(false)} />}
      <DocumentSheet id={viewing} onClose={() => setViewing(null)} />
    </Page>
  )
}

/** Income and expense by month, balances of all other accounts at the end of each month. */
function Months({ sheet }: { sheet: Sheet }) {
  const period = usePeriod()
  const { kind } = sheet.account
  const flow = kind === 'revenue' || kind === 'expense'
  const sign = kind === 'revenue' || kind === 'liability' || kind === 'equity' || kind === 'supplier' || kind === 'tax_out' ? -1 : 1
  const running = (start: number, amounts: (number | null)[]) => {
    let total = start
    return amounts.map((a) => (a === null ? null : (total += a) * sign || 0))
  }
  const last = sheet.months.findLastIndex((m) => m.amount !== 0)
  const now = sheet.months.map((m, i) => (i <= last ? m.amount : flow ? 0 : null))
  const before = sheet.months.map((m) => m.before)
  const series = [{ label: period.year.name, values: flow ? now.map((v) => (v === null ? null : v * sign || 0)) : running(sheet.opening, now) }]
  if (before.some((v) => v)) series.push({ label: 'Vorjahr', values: flow ? before.map((v) => (v === null ? null : v * sign || 0)) : running(sheet.openingBefore ?? 0, before) })
  if (last < 0 && series.length === 1) return <Card><p className="text-muted">In diesem Jahr ist auf dem Konto nichts gebucht.</p></Card>
  return (
    <Card title={flow ? 'Je Monat' : 'Saldo am Monatsende'}>
      <Chart kind={flow ? 'bar' : 'line'} labels={sheet.months.map((m) => monthNames[Number(m.month.slice(5)) - 1]!.slice(0, 3))} series={series} height={170} />
    </Card>
  )
}

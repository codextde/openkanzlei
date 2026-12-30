import { useState } from 'react'
import { ArrowLeft, FileText } from 'lucide-react'
import { endOfMonth, formatMonth, monthNames } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import type { BwaRow } from '~/core/reports/bwa.ts'
import type { ReportKind } from '~/server/modules/reports/print.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Chart, type Column, Empty, Output, Segmented, Sheet, Spinner, Table } from '../../kit/index.ts'
import { EntrySheet } from '../booking/EntrySheet.tsx'
import { DocumentSheet } from '../booking/shared.tsx'

type Params = Record<string, string | number | boolean | null | undefined>

export const reportUrl = (clientId: number, yearId: number, kind: ReportKind, params: Params) => {
  const query = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === '' ? [] : [[k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)]])))
  return fileUrl(`reports/${clientId}/${yearId}/${kind}?${query}`)
}

/** The page as PDF and Excel, with the choices made on it. */
export function Exports({ kind, params }: { kind: ReportKind; params: Params }) {
  const client = useClient()
  const period = usePeriod()
  return (
    <Output files={[{ label: 'PDF', href: reportUrl(client.id, period.year.id, kind, params) }, { label: 'Excel', href: reportUrl(client.id, period.year.id, kind, { ...params, format: 'xlsx' }) }]} />
  )
}

export const percentText = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? '' : value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits }))
export const deviation = (now: number, before: number): number | null => (before === 0 ? null : ((now - before) / Math.abs(before)) * 100)
export const shortMonth = (month: string) => monthNames[Number(month.slice(5)) - 1]!.slice(0, 3)
/** Amount cell of a report; nothing booked stays empty. */
export const amount = (cents: number | null | undefined) => (cents ? formatCents(cents) : null)

/** Accounts behind a row of the BWA, then the postings of one account. */
export function RowSheet({ row, months, month, onClose }: { row: BwaRow; months: string[]; month: string; onClose: () => void }) {
  const [nr, setNr] = useState<string | null>(null)
  const [span, setSpan] = useState<'month' | 'cumulated'>('month')
  const account = row.accounts.find((a) => a.nr === nr)
  const columns: Column<BwaRow['accounts'][number]>[] = [
    { key: 'name', label: 'Konto', value: (a) => `${a.nr} ${a.name}`, render: (a) => <span className="block truncate max-w-[260px]">{a.nr} <span className="text-muted">{a.name}</span></span> },
    { key: 'amount', label: span === 'month' ? formatMonth(month) : 'Jahr bis hierher', type: 'money', value: (a) => a[span], total: true },
    { key: 'previous', label: 'Vorjahr', type: 'money', value: (a) => (span === 'month' ? a.previousMonth : a.previousCumulated), total: true },
  ]
  const index = months.indexOf(month)
  return (
    <Sheet open onClose={onClose} size="lg" title={account ? `${account.nr} ${account.name}` : row.label} hint={row.label === account?.name ? undefined : account ? row.label : undefined}>
      <div className="flex items-center justify-between gap-3 mb-4">
        {account ? <Button size="sm" icon={ArrowLeft} onClick={() => setNr(null)}>Alle Konten</Button> : <span />}
        <Segmented label="Zeitraum" value={span} onChange={setSpan} items={[{ value: 'month', label: formatMonth(month) }, { value: 'cumulated', label: 'Jahr bis hierher' }]} />
      </div>
      {account ? (
        <Postings nr={account.nr} from={span === 'month' ? `${month}-01` : `${months[0]}-01`} to={endOfMonth(`${month}-01`)} cost={row.cost} />
      ) : (
        <div className="grid gap-5">
          <Chart height={190} labels={months.map(shortMonth)} series={[{ label: 'Dieses Jahr', values: row.months.map((v, i) => (i <= index ? v : null)) }, { label: 'Vorjahr', values: row.previousMonths }]} />
          {row.accounts.length > 0 && <Table rows={row.accounts} columns={columns} rowKey={(a) => a.nr} onRow={(a) => setNr(a.nr)} />}
        </div>
      )}
    </Sheet>
  )
}

/** Postings of one account in a span, with entry and document one click away. */
export function Postings({ nr, from, to, cost }: { nr: string; from: string; to: string; cost: boolean }) {
  const client = useClient()
  const period = usePeriod()
  const [entry, setEntry] = useState<number | null>(null)
  const [doc, setDoc] = useState<number | null>(null)
  const { data } = api.booking.sheet.use({ clientId: client.id, fiscalYearId: period.year.id, nr, from, to, months: [] }, { keepPrevious: false })
  if (!data) return <Spinner />
  type Row = (typeof data.rows)[number]
  const sign = cost ? 1 : -1
  const columns: Column<Row>[] = [
    { key: 'date', label: 'Datum', type: 'date', width: 100 },
    { key: 'doc1', label: 'Beleg', wide: true, className: 'whitespace-nowrap' },
    { key: 'text', label: 'Buchungstext', render: (r) => <span className="block truncate max-w-[220px]" title={r.text ?? undefined}>{r.text}</span> },
    { key: 'contra', label: 'Gegenkonto', wide: true, render: (r) => <span className="block truncate max-w-[150px]" title={r.contraName}>{r.contra} <span className="text-muted">{r.contraName}</span></span> },
    { key: 'amount', label: 'Betrag', type: 'money', value: (r) => sign * (r.debit - r.credit) || 0, total: true },
    { key: 'document', label: '', width: 44, render: (r) => r.documentId !== null && <Button look="quiet" size="sm" icon={FileText} aria-label="Beleg ansehen" onClick={() => setDoc(r.documentId)} /> },
  ]
  return (
    <>
      <Table rows={data.rows} columns={columns} rowKey={(r) => r.id} onRow={(r) => setEntry(r.entryId)} empty={<Empty title="Keine Buchungen in diesem Zeitraum" />} />
      <p className="mt-4"><Button size="sm" href={`/konten/${nr}`}>Kontoblatt öffnen</Button></p>
      {entry !== null && <EntrySheet id={entry} onClose={() => setEntry(null)} />}
      <DocumentSheet id={doc} onClose={() => setDoc(null)} />
    </>
  )
}

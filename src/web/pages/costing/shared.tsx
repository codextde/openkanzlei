import type { ReactNode } from 'react'
import { formatWhole } from '~/core/money.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Card, cx, Output, Table } from '../../kit/index.ts'

/** Client, year and days of the bar on top, as every report here takes them. */
export function useRange() {
  const client = useClient()
  const { year, from, to } = usePeriod()
  return { clientId: client.id, fiscalYearId: year.id, from, to }
}

export function ExportMenu({ base, params = {}, csv = false }: { base: string; params?: Record<string, string | number>; csv?: boolean }) {
  const url = (format: string) => `/api/${base}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), format })}`
  return <Output files={[{ label: 'PDF', href: url('pdf') }, { label: 'Excel', href: url('xlsx') }, ...(csv ? [{ label: 'CSV', href: url('csv') }] : [])]} />
}
export function RangeExport({ report, params = {} }: { report: string; params?: Record<string, string | number> }) {
  const { clientId, fiscalYearId, from, to } = useRange()
  return <ExportMenu base={`costing/${clientId}/${report}`} params={{ fy: fiscalYearId, from, to, ...params }} />
}

/** Whole euros for wide tables; the exact cents are one click away in the file or the sheet. */
export const Whole = ({ cents, signed, muted }: { cents: number | null | undefined; signed?: boolean; muted?: boolean }) =>
  cents === null || cents === undefined ? null : <span className={cx('tabular-nums whitespace-nowrap', cents === 0 ? 'text-faint' : signed && cents < 0 ? 'text-bad' : muted && 'text-muted')}>{cents === 0 ? '–' : formatWhole(cents)}</span>

export const percent = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? '–' : `${value.toLocaleString('de-DE', { maximumFractionDigits: digits })} %`)

/** Difference to the plan; more cost is worse, more income better. */
export const Deviation = ({ actual, plan, cost }: { actual: number; plan: number | null; cost: boolean }) => {
  if (plan === null || (plan === 0 && actual === 0)) return null
  const diff = actual - plan
  const good = cost ? diff <= 0 : diff >= 0
  return <span className={cx('tabular-nums whitespace-nowrap', diff !== 0 && Math.abs(diff) > Math.abs(plan) * 0.05 ? (good ? 'text-good' : 'text-bad') : 'text-muted')}>{diff > 0 ? '+' : ''}{formatWhole(diff)}</span>
}

/** Tight cells for tables with a column per month or centre. */
export const Dense = ({ children }: { children: ReactNode }) => <div className="[&_td]:px-1.5! [&_th]:px-1.5! [&_td]:h-[31px]! [&_td:first-child]:pl-4! [&_th:first-child]:pl-4! [&_td:last-child]:pr-4! [&_th:last-child]:pr-4! [&_td:first-child]:min-w-[170px] [&_td:first-child]:whitespace-nowrap [&_td]:text-sm">{children}</div>
export const sumRow = 'font-semibold [&>td]:bg-sunken'

export interface MonthRow {
  id: string
  label: string
  values: number[]
  sum?: boolean
  /** Figure in the last column; the sum of the months when missing, null for none. */
  total?: number | null
}
/** One column per month and the year at the end, in whole euros. */
export const MonthTable = ({ months, rows, totalLabel = 'Jahr' }: { months: string[]; rows: MonthRow[]; totalLabel?: string }) => (
  <Card flush className="overflow-hidden">
    <Dense>
      <Table<MonthRow>
        rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.sum ? sumRow : undefined)}
        columns={[
          { key: 'label', label: 'In Euro', sortable: false },
          ...months.map((m, i) => ({ key: m, label: m, type: 'number' as const, sortable: false, render: (r: MonthRow) => <Whole cents={r.values[i]} signed={r.sum} /> })),
          ...(rows.every((r) => r.total === null) ? [] : [{ key: 'total', label: totalLabel, type: 'number' as const, sortable: false, render: (r: MonthRow) => (r.total === null ? null : <b><Whole cents={r.total ?? r.values.reduce((a, b) => a + b, 0)} signed={r.sum} /></b>) }]),
        ]}
      />
    </Dense>
  </Card>
)

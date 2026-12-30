import { useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '~/core/money.ts'
import type { BwaRow } from '~/core/reports/bwa.ts'
import type { Explanation, Point } from '~/core/reports/explain.ts'
import type { ReportKind } from '~/server/modules/reports/print.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, type Column, cx, Empty, Page, Segmented, Select, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { amount, deviation, Exports, percentText, RowSheet, shortMonth } from './parts.tsx'

type Report = Out<'reports', 'bwa'>
type Variant = 'standard' | 'compare' | 'months' | 'plan'
const kinds: Record<Variant, ReportKind> = { standard: 'bwa', compare: 'bwaCompare', months: 'bwaMonths', plan: 'bwaPlan' }

export default function BwaPage() {
  const client = useClient()
  const period = usePeriod()
  const [variant, setVariant] = useState<Variant>('standard')
  const [withoutClosing, setWithoutClosing] = useState(false)
  const [cost1, setCost1] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('rewe:write')
  const [scheme, setScheme] = useState<string>()
  const schemes = api.reports.schemes.use(staff ? {} : false).data ?? []
  const choose = api.reports.chooseScheme.useMutation({ success: 'Gemerkt. Auch der Monatsbericht nimmt jetzt diesen Aufbau.', onSuccess: () => setScheme(undefined) })
  // A plan is made in the standard rows.
  const wanted = variant === 'plan' ? 'standard' : scheme
  const centers = api.ledger.costCenters.use({ clientId: client.id }).data?.filter((c) => c.dimension === 1 && c.active) ?? []
  const { data, error } = api.reports.bwa.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month, withoutClosing, cost1: cost1 || undefined, scheme: wanted })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const shown = variant === 'plan' && !data.plan ? 'standard' : variant
  const rows = data.rows.filter((r) => r.sum || r.heading || r.accounts.length > 0 || (shown === 'plan' && Object.values(data.plan?.[r.id] ?? {}).some((v) => v !== 0)))
  const row = data.rows.find((r) => r.id === open)
  const booked = data.rows.some((r) => r.accounts.length > 0)
  return (
    <Page title="BWA" hint={`${formatMonth(data.month)}${period.month ? '' : ', letzter voller Monat'}`} actions={<Exports kind={kinds[shown]} params={{ month: data.month, withoutClosing, cost1, scheme: wanted, proof: false }} />}>
      <Toolbar>
        <Segmented label="Ansicht" value={shown} onChange={setVariant} items={[{ value: 'standard', label: 'Monat und Jahr' }, { value: 'compare', label: 'Vorjahr' }, { value: 'months', label: 'Entwicklung' }, ...(data.plan ? [{ value: 'plan' as const, label: 'Plan' }] : [])]} />
        {centers.length > 0 && <div className="w-52"><Select aria-label="Kostenstelle" value={cost1} onChange={setCost1} empty="Alle Kostenstellen" options={centers.map((c) => ({ value: c.nr, label: `${c.nr} ${c.name}` }))} /></div>}
        {schemes.length > 1 && shown !== 'plan' && <div className="w-52"><Select aria-label="Aufbau der BWA" value={data.scheme.key} onChange={setScheme} options={schemes.map((s) => ({ value: s.key, label: s.key === 'standard' ? 'Standardaufbau' : s.name }))} /></div>}
        {mayWrite && staff && scheme !== undefined && shown !== 'plan' && <Button busy={choose.isPending} onClick={() => choose.mutate({ clientId: client.id, key: scheme })}>Für diesen Mandanten merken</Button>}
        <Spacer />
        <Checkbox label="Ohne Abschlussbuchungen" checked={withoutClosing} onChange={setWithoutClosing} />
      </Toolbar>
      {!booked ? (
        <Card><Empty title={`Für ${period.year.name} ist noch nichts gebucht`}>Sobald Buchungen da sind, steht hier das Ergebnis des Monats und des Jahres.</Empty></Card>
      ) : (
        <>
          {!cost1 && <InWords month={data.explain.month} year={data.explain.cumulated} />}
          {data.gap !== 0 && (
            <Callout tone="warn" title={`Dieser Aufbau weicht um ${formatEuro(data.gap)} vom Ergebnis der Buchführung ab`}>
              {data.unassigned.length > 0 ? `Ohne Zeile: ${data.unassigned.map((a) => `${a.nr} ${a.name}`).join(', ')}.` : 'Eine Zeile zählt nicht oder falsch zum Ergebnis.'} {staff && 'Den Aufbau ändern Sie unter Auswertungen für alle, BWA-Aufbau.'}
            </Callout>
          )}
          <Card flush className="overflow-hidden">
            <Table rows={rows} columns={columnsFor(shown, data)} rowKey={(r) => r.id} onRow={(r) => !r.heading && setOpen(r.id)} rowClass={(r) => (r.sum ? 'font-semibold' : r.heading ? 'text-muted' : undefined)} />
          </Card>
        </>
      )}
      {row && <RowSheet row={row} months={data.months} month={data.month} onClose={() => setOpen(null)} />}
    </Page>
  )
}

const number = (key: string, label: string, value: (r: BwaRow) => number | null | undefined, extra: Partial<Column<BwaRow>> = {}): Column<BwaRow> => ({ key, label, type: 'money', sortable: false, value, render: (r) => amount(value(r)), ...extra })
const percent = (key: string, label: string, value: (r: BwaRow) => number | null, extra: Partial<Column<BwaRow>> = {}): Column<BwaRow> => ({ key, label, type: 'number', sortable: false, wide: true, className: 'text-muted font-normal', render: (r) => percentText(value(r) || null), ...extra })

function columnsFor(variant: Variant, data: Report): Column<BwaRow>[] {
  const label: Column<BwaRow> = { key: 'label', label: 'Bezeichnung', sortable: false }
  const upTo = data.months.slice(0, data.months.indexOf(data.month) + 1)
  if (variant === 'months') {
    const whole = (cents: number | null | undefined) => (cents ? formatWhole(cents) : null)
    return [label, ...data.months.map((m, i) => number(m, shortMonth(m), (r) => r.months[i], { render: (r) => (i < upTo.length ? whole(r.months[i]) : null), className: 'text-sm px-1.5!' })), number('sum', 'Summe', (r) => r.cumulated, { render: (r) => whole(r.cumulated), className: 'font-semibold' })]
  }
  if (variant === 'standard') {
    return [
      label,
      number('month', formatMonth(data.month), (r) => r.month), percent('m1', '% Leistung', (r) => r.share.month.output), percent('m2', '% Kosten', (r) => r.share.month.costs), percent('m3', '% Personal', (r) => r.share.month.personnel), percent('m4', 'Aufschlag', (r) => r.share.month.markup),
      number('year', 'Jahr bis hierher', (r) => r.cumulated), percent('y1', '% Leistung', (r) => r.share.cumulated.output), percent('y2', '% Kosten', (r) => r.share.cumulated.costs), percent('y3', '% Personal', (r) => r.share.cumulated.personnel),
    ]
  }
  const planned = (r: BwaRow, months: string[]) => months.reduce((n, m) => n + (data.plan?.[r.id]?.[m] ?? 0), 0)
  const [month, year, name] = variant === 'compare' ? [(r: BwaRow) => r.previousMonth, (r: BwaRow) => r.previousCumulated, 'Vorjahr'] : [(r: BwaRow) => planned(r, [data.month]), (r: BwaRow) => planned(r, upTo), 'Plan']
  const pair = (key: 'month' | 'cumulated', title: string, before: (r: BwaRow) => number, wide: boolean): Column<BwaRow>[] => [
    number(key, title, (r) => r[key]),
    number(`${key}1`, name, before),
    number(`${key}2`, 'Abweichung', (r) => r[key] - before(r), { wide: true, render: (r) => <Difference value={r[key] - before(r)} cost={r.cost} booked={r[key] !== 0} /> }),
    percent(`${key}3`, '%', (r) => deviation(r[key], before(r)), { wide }),
  ]
  return [label, ...pair('month', formatMonth(data.month), month, true), ...pair('cumulated', 'Jahr bis hierher', year, true).map((c) => ({ ...c, wide: true }))]
}

/** Better for the result is green, worse is red. A line without entries is neither: it may just not be booked yet. */
const Difference = ({ value, cost, booked }: { value: number; cost: boolean; booked: boolean }) => (value === 0 ? null : <span className={cx('font-normal', !booked ? 'text-muted' : value > 0 === cost ? 'text-bad' : 'text-good')}>{value > 0 ? '+' : ''}{formatCents(value)}</span>)

const looks: Record<Point['tone'], { icon: typeof Minus; className: string }> = {
  good: { icon: ArrowUpRight, className: 'text-good' },
  bad: { icon: ArrowDownRight, className: 'text-bad' },
  warn: { icon: AlertTriangle, className: 'text-warn' },
  plain: { icon: Minus, className: 'text-faint' },
}
/** The BWA in plain sentences, made by rules from the figures. */
export function InWords({ month, year }: { month: Explanation; year: Explanation }) {
  const [span, setSpan] = useState<'month' | 'year'>('month')
  const { title, points } = span === 'month' ? month : year
  return (
    <Card title={title} actions={<Segmented label="Zeitraum" value={span} onChange={setSpan} items={[{ value: 'month', label: 'Monat' }, { value: 'year', label: 'Jahr' }]} />}>
      {points.length > 0 && (
        <ul className="grid gap-1.5 max-w-[90ch]">
          {points.map((p) => {
            const look = looks[p.tone]
            return <li key={p.text} className="flex gap-2.5"><look.icon size={16} className={cx('mt-0.5 shrink-0', look.className)} /><span>{p.text}</span></li>
          })}
        </ul>
      )}
    </Card>
  )
}

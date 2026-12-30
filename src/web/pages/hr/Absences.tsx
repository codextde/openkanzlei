import { useMemo, useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import { addDays, endOfMonth, formatDate, formatMonth, today, weekday, year } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, cx, downloadCsv, Empty, Output, Page, Spacer, Spinner, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { AbsenceDialog } from './AbsenceDialog.tsx'
import { AbsenceSheet } from './AbsenceSheet.tsx'
import { LeaveAccounts } from './LeaveAccounts.tsx'
import { type Absence, dayText, daysText, type LeaveKind, spanText, statusText, statusTone, useMonth } from './parts.tsx'

type View = 'calendar' | 'list' | 'accounts'
/** Letter and colour of a kind in the calendar; the letter keeps it readable without colour. */
const marks: Record<LeaveKind, [letter: string, colour: string]> = {
  vacation: ['U', 'bg-accent text-on-accent'], flex: ['F', 'bg-accent-soft text-accent'], special: ['S', 'bg-accent-soft text-accent'], training: ['W', 'bg-good-soft text-good'], sick: ['K', 'bg-warn-soft text-warn'], childSick: ['K', 'bg-warn-soft text-warn'],
  unpaid: ['X', 'bg-sunken text-muted'], parental: ['E', 'bg-good-soft text-good'], maternity: ['M', 'bg-good-soft text-good'], ban: ['V', 'bg-good-soft text-good'], care: ['P', 'bg-good-soft text-good'], careShort: ['P', 'bg-good-soft text-good'], escort: ['B', 'bg-warn-soft text-warn'],
  quarantine: ['Q', 'bg-warn-soft text-warn'], workBan: ['T', 'bg-warn-soft text-warn'],
  sickEnded: ['X', 'bg-sunken text-muted'], jobless: ['X', 'bg-sunken text-muted'], released: ['F', 'bg-sunken text-muted'], strike: ['X', 'bg-sunken text-muted'], military: ['D', 'bg-sunken text-muted'], unexcused: ['!', 'bg-bad-soft text-bad'],
}

export default function Absences() {
  const client = useClient()
  const write = useCan('lohn:write')
  const period = usePeriod()
  const month = useMonth()
  const [view, setView] = useState<View>('calendar')
  const [adding, setAdding] = useState<{ employeeId?: number; start?: string } | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const range = view === 'list' ? { from: period.from, to: period.to } : { from: `${month}-01`, to: endOfMonth(`${month}-01`) }
  const { data } = api.hr.absences.use({ clientId: client.id, ...range })
  return (
    <Page title="Abwesenheiten" hint={view === 'calendar' ? formatMonth(month) : period.label} actions={write && <Button look="primary" icon={CalendarPlus} onClick={() => setAdding({})}>Eintragen</Button>}>
      <Tabs value={view} onChange={setView} items={[{ value: 'calendar', label: 'Kalender' }, { value: 'list', label: 'Liste' }, { value: 'accounts', label: 'Urlaubskonten' }]} />
      {view === 'accounts' ? <LeaveAccounts year={year(period.to)} /> : !data ? <Spinner /> : view === 'calendar' ? (
        <Calendar data={data} month={month} onEntry={setShown} onDay={write ? (employeeId, start) => setAdding({ employeeId, start }) : undefined} />
      ) : <List data={data} onRow={setShown} name={`Abwesenheiten ${client.name} ${period.label}`} />}
      {adding && <AbsenceDialog {...adding} onClose={() => setAdding(null)} />}
      {shown !== null && <AbsenceSheet id={shown} onClose={() => setShown(null)} />}
    </Page>
  )
}

type Data = Out<'hr', 'absences'>

function Calendar({ data, month, onEntry, onDay }: { data: Data; month: string; onEntry: (id: number) => void; onDay?: (employeeId: number, start: string) => void }) {
  const days = useMemo(() => {
    const list: string[] = []
    for (let d = `${month}-01`; d <= endOfMonth(`${month}-01`); d = addDays(d, 1)) list.push(d)
    return list
  }, [month])
  const holidays = new Map(data.holidays.map((h) => [h.date, h.name]))
  const valid = data.entries.filter((a) => a.status === 'approved' || a.status === 'requested')
  const used = [...new Set(valid.map((a) => a.kind))]
  if (data.people.length === 0) return <Card><Empty title="In diesem Monat war niemand beschäftigt." /></Card>
  return (
    <Card flush>
      <div className="overflow-x-auto rounded-t-[inherit]">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-surface text-left font-medium text-muted px-4 py-2 border-b border-line min-w-40">Mitarbeiter</th>
              {days.map((d) => (
                <th key={d} title={[dayText(d), holidays.get(d)].filter(Boolean).join(', ')} className={cx('font-normal text-center px-0 py-1 border-b border-line min-w-7', d === today() ? 'text-accent font-semibold' : weekday(d) > 5 || holidays.has(d) ? 'text-faint' : 'text-muted')}>
                  <span className="block text-xs">{'MDMDFSS'[weekday(d) - 1]}</span>{Number(d.slice(8))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p.id} className="group">
                <th scope="row" className="sticky left-0 z-10 bg-surface text-left font-normal px-4 h-9 border-b border-line whitespace-nowrap">{p.name}</th>
                {days.map((d) => {
                  const a = valid.find((x) => x.employeeId === p.id && x.start <= d && x.end >= d)
                  const off = weekday(d) > 5 || holidays.has(d) || !p.week[weekday(d) - 1]
                  const outside = d < p.start || (p.end !== null && d > p.end)
                  return (
                    <td key={d} className={cx('p-0.5 border-b border-line text-center', off && 'bg-sunken')}>
                      {a && (!off || a.kind === 'sick' || a.kind === 'maternity' || a.kind === 'parental') ? (
                        <button type="button" onClick={() => onEntry(a.id)} title={`${a.label}, ${spanText(a.start, a.end)}${a.status === 'requested' ? ', noch offen' : ''}`}
                          className={cx('w-full h-7 rounded-sm text-xs font-semibold', marks[a.kind][1], a.status === 'requested' && 'opacity-60 outline-1 outline-dashed outline-accent -outline-offset-1', off && 'opacity-50')}>
                          {((a.halfStart && d === a.start) || (a.halfEnd && d === a.end)) ? '½' : marks[a.kind][0]}
                        </button>
                      ) : !outside && onDay && !off ? <button type="button" tabIndex={-1} aria-label={`${p.name}, ${dayText(d)} eintragen`} onClick={() => onDay(p.id, d)} className="w-full h-7 rounded-sm hover:bg-hover" /> : null}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-4 py-3 text-sm text-muted">
        {used.map((k) => <span key={k} className="flex items-center gap-1.5"><span className={cx('grid place-items-center size-5 rounded-sm text-xs font-semibold', marks[k][1])}>{marks[k][0]}</span>{valid.find((a) => a.kind === k)!.label}</span>)}
        {valid.some((a) => a.status === 'requested') && <span className="flex items-center gap-1.5"><span className="size-5 rounded-sm outline-1 outline-dashed outline-accent" />noch offen</span>}
        {data.holidays.map((h) => <span key={h.date}>{formatDate(h.date).slice(0, 6)} {h.name}</span>)}
      </div>
    </Card>
  )
}

function List({ data, onRow, name }: { data: Data; onRow: (id: number) => void; name: string }) {
  const names = new Map(data.people.map((p) => [p.id, p.name]))
  const [kind, setKind] = useState<LeaveKind | ''>('')
  const rows = data.entries.filter((a) => !kind || a.kind === kind).map((a) => ({ ...a, name: names.get(a.employeeId) ?? '' }))
  const kinds = [...new Map(data.entries.map((a) => [a.kind, a.label]))]
  const valid = rows.filter((a) => a.status === 'approved')
  return (
    <>
      <Toolbar>
        <select aria-label="Art" className="control w-auto!" value={kind} onChange={(e) => setKind(e.target.value as LeaveKind | '')}><option value="">Alle Arten</option>{kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        <span className="text-muted">{daysText(valid.reduce((n, a) => n + a.days, 0))} genehmigt</span>
        <Spacer />
        <Output files={[{ label: 'CSV', onSelect: () => downloadCsv(name, ['Mitarbeiter', 'Art', 'Von', 'Bis', 'Arbeitstage', 'Stand'], rows.map((a) => [a.name, a.label, formatDate(a.start), formatDate(a.end), String(a.days).replace('.', ','), statusText[a.status]])) }]} />
      </Toolbar>
      <Card flush>
        <Table<Absence & { name: string }> rows={rows} rowKey={(a) => a.id} onRow={(a) => onRow(a.id)} sort={{ key: 'start', down: true }} empty={<Empty title="Keine Abwesenheiten in diesem Zeitraum" />}
          columns={[
            { key: 'name', label: 'Mitarbeiter' }, { key: 'label', label: 'Art' }, { key: 'start', label: 'Von', type: 'date' }, { key: 'end', label: 'Bis', type: 'date', wide: true },
            { key: 'days', label: 'Tage', type: 'number', render: (a) => a.days.toLocaleString('de-DE') }, { key: 'certificate', label: 'Nachweis', wide: true, render: (a) => ((a.kind === 'sick' || a.kind === 'childSick') && a.certificate !== 'none' ? (a.certificate === 'received' ? 'liegt vor' : 'angefordert') : '') },
            { key: 'status', label: 'Stand', render: (a) => <Badge tone={statusTone[a.status]}>{statusText[a.status]}</Badge> },
          ]} />
      </Card>
    </>
  )
}

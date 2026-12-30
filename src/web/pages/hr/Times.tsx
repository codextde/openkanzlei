import { useState } from 'react'
import { CheckCheck, Clock, FileSpreadsheet, FileText, Plus, SlidersHorizontal } from 'lucide-react'
import { endOfMonth, formatDate, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Dialog, Empty, Field, Fields, Menu, Page, Table } from '../../kit/index.ts'
import { ShiftDialog } from './ShiftDialog.tsx'
import { clock, plural, useMonth } from './parts.tsx'
import { TimeModels } from './TimeModels.tsx'
import { TimeSheet } from './TimeSheet.tsx'

type Row = Out<'hr', 'timeOverview'>[number]

/** One line per person and month: hours, balance, what is missing, closing the month. */
export default function Times() {
  const client = useClient()
  const write = useCan('lohn:write')
  const month = useMonth()
  const { data } = api.hr.timeOverview.use({ clientId: client.id, month })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [open, setOpen] = useState<'add' | 'models' | 'records' | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const [left, setLeft] = useState<{ name: string; why: string }[]>([])
  const approve = api.hr.approveSheets.useMutation({ success: (r) => `${plural(r.done, 'Stundenzettel', 'Stundenzettel')} abgeschlossen`, onSuccess: (r) => (setLeft(r.left), setSelected(new Set())) })
  const over = endOfMonth(`${month}-01`) < today()
  const ready = (data ?? []).filter((r) => !r.sheet?.approvedAt && r.open === 0)
  return (
    <Page title="Arbeitszeiten" hint={formatMonth(month)} actions={write && (
      <>
        <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[{ label: 'Aufzeichnung für den Zoll (MiLoG)', icon: FileSpreadsheet, onSelect: () => setOpen('records') }, { label: 'Arbeitszeitmodelle und Konten', icon: SlidersHorizontal, onSelect: () => setOpen('models') }]} />
        <Button icon={Plus} onClick={() => setOpen('add')}>Zeit eintragen</Button>
        {over && ready.length > 0 && <Button look="primary" icon={CheckCheck} busy={approve.isPending} onClick={() => approve.mutate({ clientId: client.id, month, employeeIds: (selected.size ? [...selected] : ready.map((r) => r.employeeId)).map(Number) })}>{selected.size ? `${selected.size} abschließen` : 'Monat abschließen'}</Button>}
      </>
    )}>
      {left.length > 0 && <Callout tone="warn" title="Nicht abgeschlossen">{left.map((l) => <div key={l.name}>{l.name}: {l.why}</div>)}</Callout>}
      <Card flush>
        <Table<Row> rows={data} rowKey={(r) => r.employeeId} onRow={(r) => setShown(r.employeeId)} current={shown}
          selection={write && over ? { selected, onChange: setSelected, disabled: (r) => Boolean(r.sheet?.approvedAt) } : undefined}
          empty={<Empty icon={Clock} title="Niemand erfasst Zeiten">Schalten Sie die Zeiterfassung unter „Mehr, Arbeitszeitmodelle und Konten“ ein.</Empty>}
          columns={[
            { key: 'name', label: 'Mitarbeiter', render: (r) => <>{r.name} {r.record && <span title="Aufzeichnungspflicht nach § 17 MiLoG" className="text-xs text-faint">MiLoG</span>}</> },
            { key: 'planned', label: 'Soll', type: 'number', wide: true, render: (r) => clock(r.planned), total: clock((data ?? []).reduce((n, r) => n + r.planned, 0)) }, { key: 'worked', label: 'Gearbeitet', type: 'number', render: (r) => clock(r.worked), total: clock((data ?? []).reduce((n, r) => n + r.worked, 0)) },
            { key: 'credit', label: 'Urlaub, krank', type: 'number', wide: true, render: (r) => (r.credit ? clock(r.credit) : '') }, { key: 'diff', label: 'Differenz', type: 'number', wide: true, render: (r) => clock(r.diff, true) }, { key: 'balance', label: 'Zeitkonto', type: 'number', render: (r) => <span className={r.balance < 0 ? 'text-bad' : ''}>{clock(r.balance, true)}</span> },
            {
              key: 'check', label: 'Hinweise', wide: true, sortable: false, render: (r) => (
                <span className="flex gap-1.5">
                  {r.open > 0 && <Badge tone="accent">{r.open} zu prüfen</Badge>}
                  {r.missing > 0 && !r.sheet?.approvedAt && <Badge tone="warn">{plural(r.missing, 'Tag', 'Tage')} ohne Zeit</Badge>}
                  {r.bad > 0 && <Badge tone="bad">{plural(r.bad, 'Verstoß', 'Verstöße')} ArbZG</Badge>}
                </span>
              ),
            },
            { key: 'sheet', label: 'Stundenzettel', value: (r) => (r.sheet?.approvedAt ? 2 : r.sheet?.signedAt ? 1 : 0), render: (r) => (r.sheet?.approvedAt ? <Badge tone="good">abgeschlossen</Badge> : r.sheet?.signedAt ? <Badge tone="accent">unterschrieben</Badge> : <Badge>offen</Badge>) },
          ]} />
      </Card>
      {shown !== null && <TimeSheet employeeId={shown} month={month} onClose={() => setShown(null)} />}
      {open === 'add' && <ShiftDialog onClose={() => setOpen(null)} />}
      {open === 'models' && <TimeModels onClose={() => setOpen(null)} />}
      {open === 'records' && <Records onClose={() => setOpen(null)} />}
    </Page>
  )
}

/** Records after § 17 MiLoG for the customs office. */
function Records({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const [from, setFrom] = useState<string | null>(period.from)
  const [to, setTo] = useState<string | null>(period.to < today() ? period.to : today())
  const [all, setAll] = useState(false)
  const url = (format: string) => `/api/hr/records/${client.id}?from=${from}&to=${to}&format=${format}${all ? '&all=1' : ''}`
  return (
    <Dialog open size="sm" title="Aufzeichnung der Arbeitszeit" hint="Beginn, Ende und Dauer jedes Arbeitstags, mit dem Tag der Aufzeichnung (§ 17 MiLoG)" onClose={onClose} footer={from && to && <><Button icon={FileText} href={url('pdf')}>PDF</Button><Button look="primary" icon={FileSpreadsheet} href={url('xlsx')}>Excel</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        <Fields><Field label="Von"><DateInput value={from} onChange={setFrom} /></Field><Field label="Bis"><DateInput value={to} onChange={setTo} /></Field></Fields>
        <Checkbox checked={all} onChange={setAll} label="Alle Mitarbeiter, nicht nur die aufzeichnungspflichtigen" />
        <p className="text-sm text-muted">Die Aufzeichnung muss spätestens am siebten Tag nach der Arbeit fertig sein und zwei Jahre bereitliegen. {from && to && from > to ? 'Bitte den Zeitraum prüfen.' : to && `Bis ${formatDate(to)} ausgewertet.`}</p>
      </div>
    </Dialog>
  )
}

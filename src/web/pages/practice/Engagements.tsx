import { useMemo, useState } from 'react'
import { BriefcaseBusiness, CopyPlus, CornerDownRight, Plus, Repeat } from 'lucide-react'
import { monthNames, today } from '~/core/dates.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { type EngagementKind, engagementKinds, type EngagementState, engagementStates } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Dialog, Empty, Field, Fields, Menu, Money, NumberInput, Page, Progress, SearchInput, Segmented, Select, Spacer, Spinner, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { EngagementForm, EngagementSheet } from './EngagementSheet.tsx'
import { Offers } from './Offers.tsx'
import { OrderTypes } from './OrderTypes.tsx'
import { ClientName, Due, Initials, PersonFilter, StaffSelect, useParam, usePerson } from './parts.tsx'

type Row = Out<'practice', 'engagements'>[number]
const stateTone: Record<EngagementState, 'plain' | 'accent' | 'good' | 'warn'> = { planned: 'plain', waiting: 'warn', working: 'accent', review: 'accent', approval: 'accent', done: 'good' }
export const StateBadge = ({ state }: { state: EngagementState }) => <Badge tone={stateTone[state]}>{engagementStates[state]}</Badge>

export default function Engagements() {
  const mayWrite = useCan('kanzlei:write')
  const person = usePerson('engagements')
  const [open, setOpen] = useParam('id')
  const [year, setYear] = useState(Number(today().slice(0, 4)))
  const [tab, setTab] = useParam('ansicht')
  const [view, setView] = useState<'clients' | 'bookkeeping' | 'payroll' | 'list'>('clients')
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<'new' | 'year' | null>(null)
  const list = api.practice.engagements.use({ year, userId: person.userId })
  const match = (r: { clientName: string; clientNumber: number }) => search.toLowerCase().split(/\s+/).every((w) => `${r.clientNumber} ${r.clientName}`.toLowerCase().includes(w))
  const rows = list.data?.filter(match)
  const show = (id: number) => setOpen(String(id))
  const now = Number(today().slice(0, 4))
  const bar = <Tabs value={tab ?? 'auftraege'} onChange={(t) => setTab(t === 'auftraege' ? null : t)} items={[{ value: 'auftraege', label: 'Aufträge' }, { value: 'angebote', label: 'Angebote' }, { value: 'arten', label: 'Arten und Jahresübernahme' }]} />
  if (tab === 'angebote') return <Offers bar={bar} onOrdered={(y) => (setTab(null), setYear(y))} />
  if (tab === 'arten') return <Page title="Aufträge">{bar}<OrderTypes /></Page>
  return (
    <Page title="Aufträge" hint={rows && `${rows.length} Aufträge ${year}, ${rows.filter((r) => r.status === 'done').length} fertig`}
      actions={mayWrite && <><Button icon={CopyPlus} onClick={() => setDialog('year')}>Neues Jahr</Button><Button look="primary" icon={Plus} onClick={() => setDialog('new')}>Neuer Auftrag</Button></>}>
      {bar}
      <Toolbar>
        <Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={[now - 2, now - 1, now, now + 1].map((y) => ({ value: y, label: String(y) }))} />
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant" />
        <PersonFilter {...person} />
        <Spacer />
        <Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'clients', label: 'Leistungen' }, { value: 'bookkeeping', label: 'Buchführung' }, { value: 'payroll', label: 'Lohn' }, { value: 'list', label: 'Liste' }]} />
      </Toolbar>
      {view === 'bookkeeping' || view === 'payroll' ? <MonthMatrix year={year} kind={view} match={match} userId={person.userId} onOpen={show} /> : !rows ? <Spinner /> : rows.length === 0 ? (
        <Card><Empty icon={BriefcaseBusiness} title={`Für ${year} gibt es noch keine Aufträge`} action={mayWrite && <Button onClick={() => setDialog('year')}>Aufträge anlegen</Button>}>Ein Auftrag je Mandant, Jahr und Leistung. Darauf laufen Zeiten, Aufgaben und Rechnungen.</Empty></Card>
      ) : view === 'clients' ? <ServiceMatrix rows={rows} onOpen={show} /> : <List rows={rows} onOpen={show} />}
      {open && <EngagementSheet key={open} id={Number(open)} onClose={() => setOpen(null)} onOpen={show} />}
      {dialog === 'new' && <EngagementForm year={year} onClose={() => setDialog(null)} onSaved={(id) => (setDialog(null), show(id))} />}
      {dialog === 'year' && <YearDialog onClose={() => setDialog(null)} onDone={(y) => (setDialog(null), setYear(y))} />}
    </Page>
  )
}

/** One row per client, one column per service. */
function ServiceMatrix({ rows, onOpen }: { rows: Row[]; onOpen: (id: number) => void }) {
  const clients = useMemo(() => [...Map.groupBy(rows, (r) => r.clientId).values()], [rows])
  const kinds = (Object.keys(engagementKinds) as EngagementKind[]).filter((k) => rows.some((r) => r.kind === k))
  return (
    <Card flush className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead><tr><th>Mandant</th>{kinds.map((k) => <th key={k}>{engagementKinds[k]}</th>)}</tr></thead>
          <tbody>
            {clients.map((list) => (
              <tr key={list[0]!.clientId}>
                <td className="whitespace-nowrap max-w-[min(34ch,42vw)] truncate"><span className="text-muted mr-2">{list[0]!.clientNumber}</span>{list[0]!.clientName}</td>
                {kinds.map((k) => (
                  <td key={k}><div className="flex flex-wrap gap-1 py-1">{list.filter((r) => r.kind === k).map((r) => <button key={r.id} type="button" title={`${r.title}${r.userName ? `, ${r.userName}` : ''}`} onClick={() => onOpen(r.id)} className="rounded-full"><StateBadge state={r.status} /></button>)}{!list.some((r) => r.kind === k) && <span className="text-faint">–</span>}</div></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

const monthStates = { waiting: 'Unterlagen fehlen', working: 'In Arbeit', done: 'Fertig', none: 'Entfällt' } as const
type MonthState = keyof typeof monthStates
const cell: Record<MonthState, string> = { waiting: 'bg-warn-soft text-warn', working: 'bg-accent-soft text-accent', done: 'bg-good-soft text-good', none: 'bg-sunken text-faint' }
const sign: Record<MonthState, string> = { waiting: 'fehlt', working: 'läuft', done: 'fertig', none: '–' }

function MonthMatrix({ year, kind, match, userId, onOpen }: { year: number; kind: EngagementKind; match: (r: { clientName: string; clientNumber: number }) => boolean; userId?: number; onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const { data } = api.practice.monthMatrix.use({ year, kind })
  const set = api.practice.setMonth.useMutation()
  if (!data) return <Spinner />
  const rows = data.filter((r) => match(r) && (!userId || r.userId === userId))
  if (rows.length === 0) return <Card><Empty icon={BriefcaseBusiness} title={`Keine Aufträge für ${engagementKinds[kind]} ${year}`} /></Card>
  const now = today().slice(0, 7)
  return (
    <Card flush className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead><tr><th>Mandant</th>{monthNames.map((m) => <th key={m} className="px-0.5! text-center!">{m.slice(0, 3)}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap max-w-[min(30ch,42vw)]"><button type="button" className="truncate max-w-full text-left hover:text-accent" onClick={() => onOpen(r.id)}><span className="text-muted mr-2">{r.clientNumber}</span>{r.clientName}</button></td>
                {r.months.map((m) => {
                  const state = m.status as MonthState | null
                  const late = !state && m.month < now
                  const label = `${r.clientName}, ${m.month.slice(5)}/${year}: ${state ? monthStates[state] : late ? 'Offen' : 'Noch nicht dran'}${m.note ? `, ${m.note}` : ''}${m.auto && state ? ' (aus den Büchern)' : ''}`
                  const look = cx('w-full min-w-12 h-7 rounded-sm text-xs font-medium', state ? cell[state] : late ? 'bg-bad-soft text-bad' : 'text-faint')
                  const text = state ? sign[state] : late ? 'offen' : ''
                  return (
                    <td key={m.month} className="px-0.5!">
                      {mayWrite ? <Menu align="start" trigger={(p) => <button type="button" {...p} aria-label={label} title={label} className={look}>{text}</button>} items={[...(Object.keys(monthStates) as MonthState[]).map((status) => ({ label: monthStates[status], onSelect: () => set.mutate({ id: r.id, month: m.month, status }) })), !m.auto && { label: 'Aus den Büchern übernehmen', onSelect: () => set.mutate({ id: r.id, month: m.month, status: null }) }]} /> : <span title={label} className={cx(look, 'grid place-items-center')}>{text}</span>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {kind === 'bookkeeping' && <p className="px-4 py-2.5 text-sm text-faint border-t border-line">Festgeschriebene Monate gelten von selbst als fertig, gebuchte als laufend. Ein Klick auf den Monat ändert den Stand.</p>}
    </Card>
  )
}

function List({ rows, onOpen }: { rows: Row[]; onOpen: (id: number) => void }) {
  const [selected, setSelected] = useState(new Set<string | number>())
  const mayWrite = useCan('kanzlei:write')
  const done = { success: 'Aufträge geändert.', onSuccess: () => setSelected(new Set()) }
  const move = api.practice.moveEngagements.useMutation(done)
  const renews = api.practice.setRenews.useMutation(done)
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => onOpen(r.id)} height="calc(100dvh - 210px)" selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          columns={[
            { key: 'clientNumber', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(30ch,42vw)]"><ClientName name={r.clientName} number={r.clientNumber} /><span className="md:hidden block text-sm text-muted truncate pb-1">{r.title}</span></span> },
            { key: 'title', label: 'Auftrag', wide: true, className: 'whitespace-nowrap', render: (r) => <span className="flex items-center gap-2">{r.parentId && <CornerDownRight size={14} aria-label="Unterauftrag" className="text-faint" />}{r.title}{Boolean(r.renews) && <Repeat size={13} aria-label="Jedes Jahr von selbst" className="text-faint" />}</span> }, { key: 'status', label: 'Stand', width: 150, value: (r) => Object.keys(engagementStates).indexOf(r.status), render: (r) => <StateBadge state={r.status} /> },
            { key: 'userName', label: 'Wer', wide: true, width: 60, render: (r) => <Initials name={r.userName} /> }, { key: 'due', label: 'Bis', wide: true, width: 110, render: (r) => <Due date={r.due} done={r.status === 'done'} /> },
            { key: 'minutes', label: 'Stunden', type: 'number', wide: true, width: 150, render: (r) => <Budget minutes={r.minutes} budget={r.budgetMinutes} /> }, { key: 'billed', label: 'Berechnet', type: 'money', wide: true, width: 120, total: true },
          ]} />
      </Card>
      {selected.size > 0 && (
        <div className="sticky bottom-3 pop flex flex-wrap items-center gap-3 px-4 py-2.5 self-center">
          <span>{selected.size} gewählt</span>
          <Select aria-label="Stand setzen" className="w-44!" value={undefined} empty="Stand setzen" options={Object.entries(engagementStates).map(([value, label]) => ({ value: value as EngagementState, label }))} onChange={(status) => status && move.mutate({ ids: [...selected].map(Number), status })} />
          <StaffSelect aria-label="Zuständig" className="w-44!" value={null} empty="Zuständig setzen" onChange={(userId) => userId && move.mutate({ ids: [...selected].map(Number), userId })} />
          <Button busy={renews.isPending} onClick={() => renews.mutate({ ids: [...selected].map(Number), renews: !rows.filter((r) => selected.has(r.id)).every((r) => r.renews) })}>{rows.filter((r) => selected.has(r.id)).every((r) => r.renews) ? 'Nicht mehr jedes Jahr' : 'Jedes Jahr von selbst'}</Button>
          <Button look="quiet" onClick={() => setSelected(new Set())}>Aufheben</Button>
        </div>
      )}
    </>
  )
}
export const Budget = ({ minutes, budget }: { minutes: number; budget: number }) => (
  <span className="inline-flex items-center gap-2 justify-end w-full" title={`${formatMinutes(minutes)} von ${formatMinutes(budget)} Stunden`}>{formatMinutes(minutes)}{budget > 0 && <><span className="text-faint">/ {Math.round(budget / 60)}</span><span className="w-10 inline-block"><Progress value={minutes / budget} tone={minutes > budget ? 'warn' : 'accent'} /></span></>}</span>
)

/** Takes last year's engagements over, or creates new ones for many clients. */
function YearDialog({ onClose, onDone }: { onClose: () => void; onDone: (year: number) => void }) {
  const now = Number(today().slice(0, 4))
  const [mode, setMode] = useState<'renew' | 'new'>('renew')
  const [to, setTo] = useState(today().slice(5, 7) >= '10' ? now + 1 : now)
  const [raise, setRaise] = useState<number | null>(0)
  const [without, setWithout] = useState(new Set<string | number>())
  const [kinds, setKinds] = useState<EngagementKind[]>(['bookkeeping'])
  const [typeIds, setTypeIds] = useState<number[]>([])
  const types = api.practice.orderTypes.use().data?.filter((t) => !t.archived) ?? []
  const [userId, setUserId] = useState<number | null>(null)
  const [chosen, setChosen] = useState(new Set<string | number>())
  const renewal = api.practice.renewal.use({ from: to - 1, to })
  const clients = api.practice.clientList.use({})
  const fresh = (renewal.data ?? []).filter((r) => !r.exists && !without.has(r.id))
  const done = { success: (o: { created: number }) => `${o.created} Aufträge für ${to} angelegt.`, onSuccess: () => onDone(to) }
  const renew = api.practice.renew.useMutation(done)
  const create = api.practice.createEngagements.useMutation(done)
  return (
    <Dialog open size="lg" onClose={onClose} title={`Aufträge für ${to}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button>{mode === 'renew' ? <Button look="primary" disabled={fresh.length === 0} busy={renew.isPending} onClick={() => renew.mutate({ ids: fresh.map((r) => r.id), to, raise: raise ?? 0 })}>{fresh.length ? `${fresh.length} Aufträge übernehmen` : 'Alles ist schon übernommen'}</Button> : <Button look="primary" disabled={chosen.size === 0 || kinds.length + typeIds.length === 0} busy={create.isPending} onClick={() => create.mutate({ year: to, clientIds: [...chosen].map(Number), kinds, typeIds, userId })}>Aufträge anlegen</Button>}</>}>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-3 items-end">
          <Segmented label="Weg" value={mode} onChange={setMode} items={[{ value: 'renew', label: `Aus ${to - 1} übernehmen` }, { value: 'new', label: 'Neu anlegen' }]} />
          <Select aria-label="Jahr" className="w-24!" value={to} onChange={setTo} options={[now - 1, now, now + 1].map((y) => ({ value: y, label: String(y) }))} />
        </div>
        {mode === 'renew' ? (
          <>
            <div><Field label="Pauschalen und Stundensätze anheben um %"><NumberInput className="w-32!" value={raise} onChange={setRaise} /></Field></div>
            {renewal.data?.length === 0 ? <Callout>Für {to - 1} gibt es keine Aufträge.</Callout> : (
              <Table rows={renewal.data} rowKey={(r) => r.id} height="46vh" selection={{ selected: new Set(fresh.map((r) => r.id)), disabled: (r) => r.exists, onChange: (next) => setWithout(new Set((renewal.data ?? []).filter((r) => !next.has(r.id)).map((r) => r.id))) }}
                columns={[{ key: 'clientNumber', label: 'Mandant', render: (r) => <><span className="text-muted mr-2">{r.clientNumber}</span>{r.clientName}</> }, { key: 'kind', label: 'Leistung', value: (r) => engagementKinds[r.kind] }, { key: 'budget', label: 'Stunden', type: 'number', wide: true, value: (r) => Math.round((r.budgetMinutes || r.minutes) / 60) }, { key: 'fee', label: 'Pauschale', type: 'money', wide: true, render: (r) => <Money cents={r.fee} /> }, { key: 'exists', label: '', value: (r) => (r.exists ? 'gibt es schon' : ''), className: 'text-muted' }]} />
            )}
          </>
        ) : (
          <>
            <Fields>
              <Field label="Leistungen"><div className="flex flex-wrap gap-1.5">{(Object.keys(engagementKinds) as EngagementKind[]).map((k) => <button key={k} type="button" aria-pressed={kinds.includes(k)} onClick={() => setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k])} className={cx('h-8 px-3 rounded-full border text-sm', kinds.includes(k) ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-muted')}>{engagementKinds[k]}</button>)}{types.map((t) => <button key={t.id} type="button" aria-pressed={typeIds.includes(t.id)} onClick={() => setTypeIds(typeIds.includes(t.id) ? typeIds.filter((x) => x !== t.id) : [...typeIds, t.id])} className={cx('h-8 px-3 rounded-full border text-sm', typeIds.includes(t.id) ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-muted')}>{t.name}</button>)}</div></Field>
              <Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field>
            </Fields>
            <Table rows={clients.data} rowKey={(c) => c.id} height="42vh" selection={{ selected: chosen, onChange: setChosen }} columns={[{ key: 'number', label: 'Nummer', width: 100 }, { key: 'name', label: 'Mandant' }, { key: 'legalForm', label: 'Rechtsform', wide: true }]} />
          </>
        )}
      </div>
    </Dialog>
  )
}

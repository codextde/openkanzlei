import { type ReactNode, useState } from 'react'
import { Banknote, Check, FileText, History, LockOpen, Pencil, Plus, Trash2 } from 'lucide-react'
import { endOfMonth, formatDate, formatMonth, today, weekday } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, cx, DateInput, Dialog, Facts, Field, Form, Menu, NumberInput, Sheet, Spinner, TextInput } from '../../kit/index.ts'
import { type Shift, ShiftDialog } from './ShiftDialog.tsx'
import { clock, dayNames, dayText, hour, moment, ReasonDialog } from './parts.tsx'

type Month = Out<'hr', 'timeMonth'>
type Day = Month['days'][number]
export const supplementLabels = { night25: 'Nacht 25 %', night40: 'Nacht 0 bis 4 Uhr 40 %', sunday50: 'Sonntag 50 %', holiday125: 'Feiertag 125 %', holiday150: 'Feiertag 150 %' } as const

/** Days of a month as a list; used by the employer and by the employee. */
export function DayList({ days, action }: { days: Day[]; action?: (day: Day, shift: Shift | null) => ReactNode }) {
  return (
    <ul className="text-sm">
      {days.filter((d) => d.date <= today() || d.absence).map((d) => {
        const quiet = !d.planned && !d.worked && !d.absence
        return (
          <li key={d.date} className={cx('border-t border-line first:border-0 py-1.5', quiet && 'text-faint')}>
            <div className="flex items-start gap-3">
              <span className="w-[74px] shrink-0 whitespace-nowrap"><span className="text-muted">{dayNames[weekday(d.date) - 1]}</span> {formatDate(d.date).slice(0, 6)}</span>
              <span className="min-w-0 flex-1 grid gap-0.5">
                {d.shifts.map((s) => <span key={s.id} className="flex flex-wrap items-center gap-x-2 tabular-nums"><span className="whitespace-nowrap">{hour(s.start)} bis {s.end ? hour(s.end, d.date) : 'jetzt'}</span>{s.pause > 0 && <span className="whitespace-nowrap text-muted">Pause {clock(s.pause)}</span>}<span className="min-w-0 flex-1 truncate text-muted">{s.note}</span>{action?.(d, s)}</span>)}
                {d.proposals.map((s) => <span key={s.id} className="flex items-center gap-2 text-accent">{s.removal ? 'Löschen' : `${hour(s.start)} bis ${hour(s.end, d.date)}`}, wartet auf Genehmigung</span>)}
                {(d.absence || d.holiday) && <span className="text-muted">{[d.holiday, d.absence?.label].filter(Boolean).join(', ')}</span>}
                {!d.shifts.length && !d.absence && !d.holiday && d.planned > 0 && d.date < today() && !d.proposals.length && <span className="flex items-center gap-2 text-warn"><span className="flex-1">keine Zeit eingetragen</span>{action?.(d, null)}</span>}
                {d.findings.map((f) => <span key={f.text} className={f.level === 'bad' ? 'text-bad' : 'text-warn'}>{f.text}</span>)}
              </span>
              <span className="flex shrink-0 flex-col gap-x-3 text-right tabular-nums sm:flex-row">
                <span className="w-12">{d.worked + d.credit > 0 && clock(d.worked + d.credit)}</span>
                <span className={cx('w-12', d.diff < 0 ? 'text-bad' : 'text-muted')}>{d.diff !== 0 && clock(d.diff, true)}</span>
              </span>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
export const monthFacts = (m: Pick<Month, 'planned' | 'worked' | 'credit' | 'before' | 'diff' | 'booked' | 'balance'>): [string, ReactNode][] => [
  ['Soll', clock(m.planned)], ['Gearbeitet', clock(m.worked)], ['Urlaub, Krankheit', m.credit ? clock(m.credit) : null], ['Zeitkonto am Anfang', clock(m.before, true)], ['Veränderung', clock(m.diff, true)], ['Gebucht', m.booked ? clock(m.booked, true) : null], ['Zeitkonto am Ende', <b key="b">{clock(m.balance, true)}</b>],
]

/** The month of one person: check, correct, close, hand the hours to payroll. */
export function TimeSheet({ employeeId, month, onClose }: { employeeId: number; month: string; onClose: () => void }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const ids = { clientId: client.id, employeeId }
  const { data: m } = api.hr.timeMonth.use({ ...ids, month }, { keepPrevious: false })
  const [editing, setEditing] = useState<{ shift?: Shift; day?: string } | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [mode, setMode] = useState<'reopen' | 'book' | 'pay' | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const remove = api.hr.removeShift.useMutation({ success: 'Gelöscht', onSuccess: () => setRemoving(null) })
  const approve = api.hr.approveSheet.useMutation({ success: (r) => (r.lines.length ? 'Abgeschlossen, die Stunden stehen im Lohn' : 'Abgeschlossen') })
  const reopen = api.hr.reopenSheet.useMutation({ success: 'Wieder geöffnet', onSuccess: () => setMode(null) })
  const closed = Boolean(m?.sheet?.approvedAt)
  const over = endOfMonth(`${month}-01`) < today()
  const supplements = m ? Object.entries(supplementLabels).filter(([k]) => m.supplements[k as keyof typeof supplementLabels] > 0) : []
  return (
    <Sheet open size="lg" title={m ? `${m.name}, ${formatMonth(month)}` : formatMonth(month)} onClose={onClose}
      footer={m && <>
        <Button icon={FileText} href={`/api/hr/sheet/${client.id}/${employeeId}/${month}`}>PDF</Button>
        {write && <Menu trigger={(p) => <Button {...p}>Zeitkonto</Button>} items={[{ label: 'Korrektur buchen', icon: Pencil, onSelect: () => setMode('book') }, { label: 'Stunden auszahlen', icon: Banknote, disabled: m.balance <= 0, onSelect: () => setMode('pay') }]} />}
        {write && (closed ? <Button icon={LockOpen} onClick={() => setMode('reopen')}>Wieder öffnen</Button> : over && <Button look="primary" icon={Check} busy={approve.isPending} onClick={() => approve.mutate({ ...ids, month })}>Abschließen</Button>)}
      </>}>
      {!m ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {closed ? <Badge tone="good">abgeschlossen {moment(m.sheet!.approvedAt!)}</Badge> : m.sheet?.signedAt ? <Badge tone="accent">unterschrieben {moment(m.sheet.signedAt)}</Badge> : <Badge>noch nicht unterschrieben</Badge>}
            {m.average !== null && <span className={cx('text-sm', m.average > 480 ? 'text-bad' : 'text-muted')}>Schnitt der letzten 24 Wochen: {clock(m.average)} je Werktag{m.average > 480 && ', erlaubt sind 8:00 (§ 3 ArbZG)'}</span>}
          </div>
          <Facts columns={2} items={monthFacts(m)} />
          {supplements.length > 0 && <Facts columns={2} items={supplements.map(([k, label]) => [label, clock(m.supplements[k as keyof typeof supplementLabels])])} />}
          {m.handover.length > 0 && <Callout tone="plain" title={closed ? 'An den Lohn übergeben' : 'Geht beim Abschließen an den Lohn'}>{m.handover.map((l) => <div key={l.nr} className="flex justify-between gap-4"><span>{l.label}</span><span className="tabular-nums">{l.hours.toLocaleString('de-DE', { minimumFractionDigits: 2 })} Std.</span></div>)}</Callout>}
          <DayList days={m.days} action={(d, s) => write && !m.sheet && (
            <span className="flex">
              {s ? <><Button look="quiet" size="sm" icon={Pencil} aria-label="Ändern" onClick={() => setEditing({ shift: s })} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={() => setRemoving(s.id)} />{s.replaces !== null && <Button look="quiet" size="sm" icon={History} aria-label="Verlauf" onClick={() => setHistory(d.date)} />}</> : <Button look="quiet" size="sm" icon={Plus} aria-label="Zeit eintragen" onClick={() => setEditing({ day: d.date })} />}
            </span>
          )} />
        </div>
      )}
      {editing && <ShiftDialog employeeId={employeeId} {...editing} onClose={() => setEditing(null)} />}
      {removing !== null && <ReasonDialog title="Zeit löschen" action="Löschen" busy={remove.isPending} onClose={() => setRemoving(null)} onDone={(reason) => remove.mutate({ ...ids, id: removing, reason })} />}
      {mode === 'reopen' && <ReasonDialog title="Monat wieder öffnen" action="Öffnen" hint="Die übergebenen Stunden werden aus dem Lohn genommen, die Unterschrift gilt nicht mehr." busy={reopen.isPending} onClose={() => setMode(null)} onDone={(reason) => reopen.mutate({ ...ids, month, reason })} />}
      {(mode === 'book' || mode === 'pay') && m && <BalanceDialog mode={mode} employeeId={employeeId} month={month} balance={m.balance} onClose={() => setMode(null)} />}
      {history && <HistoryDialog employeeId={employeeId} day={history} onClose={() => setHistory(null)} />}
    </Sheet>
  )
}

function BalanceDialog({ mode, employeeId, month, balance, onClose }: { mode: 'book' | 'pay'; employeeId: number; month: string; balance: number; onClose: () => void }) {
  const client = useClient()
  const [hours, setHours] = useState<number | null>(null)
  const [day, setDay] = useState<string | null>(endOfMonth(`${month}-01`) < today() ? endOfMonth(`${month}-01`) : today())
  const [reason, setReason] = useState('')
  const done = { success: 'Gebucht', onSuccess: onClose }
  const book = api.hr.bookBalance.useMutation(done)
  const pay = api.hr.payOutTime.useMutation(done)
  const minutes = Math.round((hours ?? 0) * 60)
  const ready = minutes !== 0 && (mode === 'pay' ? minutes > 0 && minutes <= balance : Boolean(day) && reason.trim().length >= 3)
  const submit = () => {
    if (!ready) return
    if (mode === 'pay') pay.mutate({ clientId: client.id, employeeId, month, minutes })
    else book.mutate({ clientId: client.id, employeeId, minutes, day: day!, reason })
  }
  return (
    <Dialog open size="sm" title={mode === 'pay' ? `Stunden mit ${formatMonth(month)} auszahlen` : 'Zeitkonto korrigieren'} hint={`Stand: ${clock(balance, true)}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="balance" disabled={!ready} busy={book.isPending || pay.isPending}>Buchen</Button></>}>
      <Form id="balance" onSubmit={submit} className="grid grid-cols-1 gap-3.5">
        <Field label="Stunden" hint={mode === 'book' ? 'Mit Minus wird abgezogen, 1,5 sind anderthalb Stunden.' : 'Die Lohnabrechnung bezahlt sie mit dem Stundenlohn.'}><NumberInput autoFocus value={hours} onChange={setHours} /></Field>
        {mode === 'book' && <><Field label="Tag"><DateInput value={day} onChange={setDay} /></Field><Field label="Grund"><TextInput value={reason} onChange={setReason} placeholder="Übernahme aus dem alten System" /></Field></>}
      </Form>
    </Dialog>
  )
}

const historyText = { valid: 'gilt', running: 'läuft', proposed: 'wartet', rejected: 'abgelehnt', replaced: 'ersetzt', removed: 'gelöscht' } as const
function HistoryDialog({ employeeId, day, onClose }: { employeeId: number; day: string; onClose: () => void }) {
  const client = useClient()
  const { data } = api.hr.timeHistory.use({ clientId: client.id, employeeId, day })
  return (
    <Dialog open title={`Verlauf ${dayText(day)}`} onClose={onClose}>
      {!data ? <Spinner /> : <ul className="grid grid-cols-1 gap-2.5">{data.map((s) => <li key={s.id} className="flex items-start justify-between gap-4"><span><span className="tabular-nums">{hour(s.start)} bis {hour(s.end, day)}, Pause {clock(s.pause)}</span><span className="block text-sm text-muted">{moment(s.createdAt)}{s.by && `, ${s.by}`}{s.reason && `: ${s.reason}`}{s.answer && ` (${s.answer})`}</span></span><Badge tone={s.status === 'valid' ? 'good' : 'plain'}>{historyText[s.status]}</Badge></li>)}</ul>}
    </Dialog>
  )
}

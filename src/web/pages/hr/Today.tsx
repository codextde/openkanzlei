import { useState } from 'react'
import { BellPlus, CalendarPlus, Check, Settings2 } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Form, Page, Spinner, Split, Stat, Stats, TextInput } from '../../kit/index.ts'
import { AbsenceDialog } from './AbsenceDialog.tsx'
import { hour, spanText, StaffSelect } from './parts.tsx'
import { Requests, requestCount } from './Requests.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

type Data = Out<'hr', 'today'>
type Presence = Data['people'][number]

const states: Record<Presence['state'], { label: string; tone: 'good' | 'warn' | 'plain' | 'accent' }> = {
  in: { label: 'im Dienst', tone: 'good' }, pause: { label: 'Pause', tone: 'accent' }, done: { label: 'Feierabend', tone: 'plain' }, absent: { label: 'abwesend', tone: 'warn' }, expected: { label: 'noch nicht da', tone: 'plain' }, free: { label: 'frei', tone: 'plain' }, unknown: { label: 'ohne Zeiterfassung', tone: 'plain' },
}
const order: Presence['state'][] = ['in', 'pause', 'expected', 'absent', 'done', 'unknown', 'free']

/** Who is here, what waits for a decision, what must not be forgotten. */
export default function Today() {
  const client = useClient()
  const write = useCan('lohn:write')
  const [open, setOpen] = useState<'absence' | 'settings' | 'reminder' | null>(null)
  const { data } = api.hr.today.use({ clientId: client.id }, { refetchInterval: 60_000 })
  if (!data) return <Spinner />
  const count = (...s: Presence['state'][]) => data.people.filter((p) => s.includes(p.state)).length
  const people = [...data.people].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name, 'de'))
  return (
    <Page title="Personal" hint={`Stand heute, ${formatDate(data.day)}`} actions={write && <><Button icon={Settings2} aria-label="Einstellungen" onClick={() => setOpen('settings')} /><Button look="primary" icon={CalendarPlus} onClick={() => setOpen('absence')}>Abwesenheit eintragen</Button></>}>
      <Stats>
        <Stat label="Im Dienst" value={count('in', 'pause')} delta={count('expected') ? `${count('expected')} noch nicht eingestempelt` : undefined} />
        <Stat label="Abwesend" value={count('absent')} href="/abwesenheiten" />
        <Stat label="Zu entscheiden" value={requestCount(data.requests)} />
        <Stat label="Stundenzettel zur Freigabe" value={data.requests.sheets} href="/zeiten" />
      </Stats>
      <Split wide side={
        <>
          <Card title="Heute" flush>
            {people.length === 0 && <Empty title="Noch keine Mitarbeiter">Legen Sie Mitarbeiter in der Lohnabrechnung an oder laden Sie neue unter „Bewerber und Eintritte“ ein.</Empty>}
            <ul>
              {people.map((p) => (
                <li key={p.employeeId} className="flex items-center gap-3 px-4 min-h-10 border-t border-line first:border-0">
                  <Link href={`/personalakte/${p.employeeId}`} className="min-w-0 flex-1 truncate hover:underline">{p.name}</Link>
                  <span className="text-sm text-muted tabular-nums whitespace-nowrap">{p.since ? `seit ${hour(p.since)}` : p.until ? `bis ${hour(p.until)}` : p.awayUntil ? `bis ${formatDate(p.awayUntil).slice(0, 6)}` : ''}</span>
                  <Badge tone={states[p.state].tone}>{p.label ?? states[p.state].label}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          <Reminders data={data} write={write} onAdd={() => setOpen('reminder')} />
        </>
      }>
        <Requests data={data.requests} write={write} />
        <Card title="Nächste 14 Tage" actions={<Button look="quiet" size="sm" href="/abwesenheiten">Kalender</Button>}>
          {data.coming.length === 0 ? <p className="text-muted">Niemand ist eingetragen.</p> : (
            <ul className="grid grid-cols-1 gap-1.5">{data.coming.map((a) => <li key={a.id} className="flex justify-between gap-4"><span className="truncate">{a.name}</span><span className="text-muted whitespace-nowrap">{a.label}, {spanText(a.start, a.end)}</span></li>)}</ul>
          )}
        </Card>
      </Split>
      {open === 'absence' && <AbsenceDialog onClose={() => setOpen(null)} />}
      {open === 'settings' && <SettingsDialog onClose={() => setOpen(null)} />}
      {open === 'reminder' && <ReminderDialog onClose={() => setOpen(null)} />}
    </Page>
  )
}

function Reminders({ data, write, onAdd }: { data: Data; write: boolean; onAdd: () => void }) {
  const client = useClient()
  const [all, setAll] = useState(false)
  const everything = api.hr.reminders.use(all && { clientId: client.id })
  const finish = api.hr.finishReminder.useMutation({ success: 'Erledigt' })
  const rows = all && everything.data ? everything.data : data.reminders
  return (
    <Card title="Erinnerungen" flush actions={<><Button look="quiet" size="sm" onClick={() => setAll(!all)}>{all ? 'Nur fällige' : 'Alle zeigen'}</Button>{write && <Button look="quiet" size="sm" icon={BellPlus} aria-label="Erinnerung anlegen" onClick={onAdd} />}</>}>
      {rows.length === 0 && <p className="px-4 pb-4 text-muted">Nichts fällig. Probezeit, Befristung, Arbeitserlaubnis, Nachweise und Geburtstage melden sich von selbst.</p>}
      <ul>
        {rows.map((r) => (
          <li key={r.ref} className="flex items-center gap-3 px-4 min-h-10 py-1 border-t border-line first:border-0">
            <span className="min-w-0 flex-1"><span className="block truncate">{r.title}</span>{r.name && <span className="block text-sm text-muted truncate">{r.name}</span>}</span>
            <span className={`text-sm whitespace-nowrap ${r.due < today() ? 'text-bad' : 'text-muted'}`}>{formatDate(r.due)}</span>
            {write && <Button look="quiet" size="sm" icon={Check} aria-label="Erledigt" onClick={() => finish.mutate({ clientId: client.id, ref: r.ref })} />}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ReminderDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState<string | null>(null)
  const [employeeId, setEmployee] = useState<number | null>(null)
  const add = api.hr.addReminder.useMutation({ success: 'Erinnerung gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Erinnerung" hint="Erscheint zwei Wochen vorher." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reminder" busy={add.isPending} disabled={title.trim().length < 3 || !due}>Speichern</Button></>}>
      <Form id="reminder" className="grid grid-cols-1 gap-3.5" onSubmit={() => title.trim().length >= 3 && due && add.mutate({ clientId: client.id, title, due, employeeId: employeeId || null })}>
        <Field label="Woran?"><TextInput autoFocus value={title} onChange={setTitle} placeholder="Unterweisung Arbeitssicherheit" /></Field>
        <Field label="Am"><DateInput value={due} onChange={setDue} /></Field>
        <Field label="Mitarbeiter (freiwillig)"><StaffSelect value={employeeId} onChange={setEmployee} empty="Alle" /></Field>
      </Form>
    </Dialog>
  )
}

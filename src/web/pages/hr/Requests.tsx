import { type ReactNode, useState } from 'react'
import { Check, X } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Empty } from '../../kit/index.ts'
import { AbsenceSheet } from './AbsenceSheet.tsx'
import { clock, daysText, dayText, hour, moment, plural, ReasonDialog, spanText } from './parts.tsx'

type Data = Out<'hr', 'today'>['requests']
export const requestCount = (r: Data): number => r.leave.length + r.times.length + r.trips.length + r.changes.length + r.joiners.length + (r.erasures ? 1 : 0)

/** Everything an employee has asked for, decided with one click. */
export function Requests({ data, write }: { data: Data; write: boolean }) {
  const client = useClient()
  const [shown, setShown] = useState<number | null>(null)
  const [refusing, setRefusing] = useState<{ title: string; run: (reason: string) => void } | null>(null)
  const done = { success: 'Entschieden', onSuccess: () => setRefusing(null) }
  const leave = api.hr.decideAbsence.useMutation(done)
  const shift = api.hr.decideShift.useMutation(done)
  const change = api.hr.decideChange.useMutation(done)
  const busy = leave.isPending || shift.isPending || change.isPending
  const ids = { clientId: client.id }
  const decide = (title: string, yes: () => void, no: (reason: string) => void) => write && (
    <>
      <Button size="sm" icon={Check} disabled={busy} onClick={yes}>Genehmigen</Button>
      <Button size="sm" look="quiet" icon={X} aria-label="Ablehnen" disabled={busy} onClick={() => setRefusing({ title, run: no })} />
    </>
  )
  return (
    <Card title="Zu entscheiden" flush>
      {requestCount(data) === 0 && <Empty title="Alles entschieden">Anträge der Mitarbeiter erscheinen hier.</Empty>}
      <ul>
        {data.leave.map((a) => (
          <Line key={`a${a.id}`} name={a.name} text={`${a.cancelAsked ? 'Zurücknehmen: ' : ''}${a.label} ${spanText(a.start, a.end)}, ${daysText(a.days)}`} note={a.note} onOpen={() => setShown(a.id)}>
            {decide(`${a.label} ${a.name} ablehnen`, () => leave.mutate({ ...ids, id: a.id, approve: true }), (reason) => leave.mutate({ ...ids, id: a.id, approve: false, reason }))}
          </Line>
        ))}
        {data.times.map((s) => (
          <Line key={`s${s.id}`} name={s.name} note={s.reason}
            text={s.removal ? `Zeit löschen: ${dayText(s.day)}, ${hour(s.start)} bis ${hour(s.end, s.day)}` : `Arbeitszeit ${dayText(s.day)}: ${s.old ? `${hour(s.old.start)} bis ${hour(s.old.end, s.day)} wird ` : ''}${hour(s.start)} bis ${hour(s.end, s.day)}, Pause ${clock(s.breakMinutes)}`}>
            {decide(`Arbeitszeit ${s.name} ablehnen`, () => shift.mutate({ ...ids, id: s.id, approve: true }), (answer) => shift.mutate({ ...ids, id: s.id, approve: false, answer }))}
          </Line>
        ))}
        {data.trips.map((t) => <Line key={`t${t.id}`} name={t.name} text={`Reisekosten ${t.purpose}, ${formatEuro(t.total)}`} note={`Reise am ${formatDate(t.start.slice(0, 10))}`}><Button size="sm" href={`/reisekosten?reise=${t.id}`}>Prüfen</Button></Line>)}
        {data.changes.map((c) => (
          <Line key={`c${c.id}`} name={c.name} text={`Neue Daten ab ${formatDate(c.validFrom)}: ${c.fields.map((f) => `${f.label} ${f.value}`).join(', ')}`} note={c.note}>
            {decide(`Daten von ${c.name} ablehnen`, () => change.mutate({ ...ids, id: c.id, accept: true }), (reason) => change.mutate({ ...ids, id: c.id, accept: false, reason }))}
          </Line>
        ))}
        {data.joiners.map((j) => <Line key={`j${j.id}`} name={j.name} text={`Personalfragebogen, Beginn ${formatDate(j.start)}`} note={j.submittedAt && `ausgefüllt am ${moment(j.submittedAt)}`}><Button size="sm" href={`/eintritte?id=${j.id}`}>Prüfen</Button></Line>)}
        {data.erasures > 0 && <Line name="Personalakten" text={`${plural(data.erasures, 'Unterlage', 'Unterlagen')} zum Löschen vorgeschlagen`} note="Eine zweite Person gibt frei."><Button size="sm" href="/personalakte?tab=fristen">Prüfen</Button></Line>}
      </ul>
      {shown !== null && <AbsenceSheet id={shown} onClose={() => setShown(null)} />}
      {refusing && <ReasonDialog title={refusing.title} action="Ablehnen" busy={busy} onClose={() => setRefusing(null)} onDone={refusing.run} />}
    </Card>
  )
}

const Line = ({ name, text, note, onOpen, children }: { name: string; text: ReactNode; note?: ReactNode; onOpen?: () => void; children: ReactNode }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 border-t border-line first:border-0">
    <button type="button" disabled={!onOpen} onClick={onOpen} className="min-w-0 flex-1 basis-60 text-left enabled:hover:underline">
      <span className="block font-medium">{name}</span>
      <span className="block">{text}</span>
      {note && <span className="block text-sm text-muted">{note}</span>}
    </button>
    <span className="flex items-center gap-1">{children}</span>
  </li>
)

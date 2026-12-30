import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FileDown } from 'lucide-react'
import { addMonths, daysInMonth, formatMonth, makeDate, month as monthOf, today, weekday, year as yearOf } from '~/core/dates.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, cx, Field, NumberInput, Select, Sheet, Spinner } from '../../kit/index.ts'
import { type Data, hoursText, type Person } from './shared.tsx'

const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

/** Hours by day, month by month, as the proof wants them (BMF Rn. 123). */
export function TimeSheet({ data, person, onClose }: { data: Data; person: Person; onClose: () => void }) {
  const client = useClient()
  const edit = useCan('steuern:write') && data.filedOn === null
  const [projectId, setProject] = useState(data.projects.find((p) => person.worked[p.id])?.id ?? data.projects[0]!.id)
  const segment = data.segments.find((s) => s.from === person.segment) ?? data.segments[0]!
  const last = [segment.to, today()].sort()[0]!
  const [month, setMonth] = useState((last < segment.from ? segment.from : last).slice(0, 7))
  const { data: sheet } = api.reliefs.timeSheet.use({ clientId: client.id, personId: person.id, projectId })
  const save = api.reliefs.saveHours.useMutation({ success: `${formatMonth(month)} gespeichert` })
  const [hours, setHours] = useState<number[] | null>(null)
  const count = daysInMonth(yearOf(`${month}-01`), monthOf(`${month}-01`))
  const dates = Array.from({ length: count }, (_, n) => makeDate(yearOf(`${month}-01`), monthOf(`${month}-01`), n + 1))
  useEffect(() => setHours(null), [month, projectId, sheet])
  const stored = dates.map((d) => (sheet?.days[d] ?? 0) / 60)
  const shown = hours ?? stored
  const total = Object.values(sheet?.days ?? {}).reduce((n, m) => n + m, 0) / 60 - stored.reduce((n, h) => n + h, 0) + shown.reduce((n, h) => n + h, 0)
  const go = (by: number) => setMonth(addMonths(`${month}-01`, by).slice(0, 7))
  return (
    <Sheet open size="lg" onClose={onClose} title={`Stundenzettel ${person.name}`} hint={`Wirtschaftsjahr ${data.period.name}, bisher ${hoursText(total)} Stunden`}
      footer={<><Button icon={FileDown} href={fileUrl(`reliefs/${client.id}/time-sheet/${person.id}/${projectId}/sheet.pdf`)}>PDF</Button>{edit && <Button look="primary" disabled={hours === null} busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, personId: person.id, projectId, month, hours: shown })}>Monat speichern</Button>}</>}>
      <div className="grid gap-4">
        <Field label="Vorhaben"><Select value={projectId} onChange={setProject} options={data.projects.map((p) => ({ value: p.id, label: p.title }))} /></Field>
        <div className="flex items-center gap-2">
          <Button look="quiet" icon={ChevronLeft} aria-label="Monat zurück" disabled={month <= segment.from.slice(0, 7)} onClick={() => go(-1)} />
          <h3 className="font-semibold min-w-32 text-center">{formatMonth(month)}</h3>
          <Button look="quiet" icon={ChevronRight} aria-label="Monat vor" disabled={month >= segment.to.slice(0, 7)} onClick={() => go(1)} />
          <span className="flex-1" />
          <span className="text-muted">{hoursText(shown.reduce((n, h) => n + h, 0))} Stunden</span>
        </div>
        {!sheet ? <Spinner /> : (
          <div className="grid grid-cols-7 gap-1.5">
            {weekdays.map((d) => <div key={d} className="text-sm text-muted text-center">{d}</div>)}
            {Array.from({ length: weekday(dates[0]!) - 1 }, (_, n) => <span key={`gap${n}`} />)}
            {dates.map((d, n) => (
              <label key={d} className={cx('rounded-md border border-line p-1', weekday(d) > 5 && 'bg-sunken')}>
                <span className="block text-xs text-faint">{n + 1}</span>
                <NumberInput aria-label={`Stunden am ${n + 1}.`} className="px-1! text-center!" disabled={!edit || d < segment.from || d > segment.to} min={0} max={24} value={shown[n] || null} onChange={(v) => setHours(shown.map((h, i) => (i === n ? (v ?? 0) : h)))} />
              </label>
            ))}
          </div>
        )}
        <p className="text-sm text-muted">Sobald hier Stunden stehen, zählen sie statt der eingetippten Summe. Handschriftlich geführte Zettel zeichnet die Projektleitung am Monatsende gegen.</p>
      </div>
    </Sheet>
  )
}

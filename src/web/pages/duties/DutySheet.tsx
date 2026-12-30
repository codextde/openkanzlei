import { useState } from 'react'
import { CalendarPlus, SquarePen } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, DateInput, Facts, Field, MoneyInput, NumberInput, Segmented, Select, Sheet } from '../../kit/index.ts'
import type { Data, Duty } from './Duties.tsx'

type Question = Duty['questions'][number]
type Value = string | number | boolean | null

function Answer({ question: q, value, disabled, onChange }: { question: Question; value: Value; disabled: boolean; onChange: (value: Value) => void }) {
  const [draft, setDraft] = useState<Value>(value)
  // Figures are saved when the field is left, or every digit would ask the server.
  const leave = { value: draft as number | null, disabled, onBlur: () => draft !== value && onChange(draft) }
  if (q.type === 'yesno') return <Segmented value={value === null ? '' : value ? 'ja' : 'nein'} onChange={(v) => !disabled && onChange(v === 'ja')} items={[{ value: 'ja', label: 'Ja' }, { value: 'nein', label: 'Nein' }]} />
  if (q.type === 'choice') return <Select disabled={disabled} value={value as string | null} onChange={onChange} options={q.options!} />
  if (q.type === 'money') return <MoneyInput {...leave} onChange={setDraft} />
  if (q.type === 'date') return <DateInput disabled={disabled} value={draft as string | null} onChange={setDraft} onBlur={() => draft !== value && onChange(draft)} />
  return <NumberInput {...leave} onChange={setDraft} />
}

/** Where the report itself is written. */
const pages: Partial<Record<Duty['id'], [path: string, label: string]>> = {
  cbcr: ['laenderbericht', 'Bericht erstellen'], pricing: ['transaktionsmatrix', 'Transaktionsmatrix'], dac6: ['gestaltung', 'Meldung erstellen'], mintax: ['mindeststeuer', 'Meldung vorbereiten'],
  packaging: ['verpackung', 'Mengenregister'], plastic: ['kunststoff', 'Mengenregister'], intrastat: ['intrastat', 'Meldung erstellen'],
  platform: ['plattform', 'Meldung erstellen'], foreign: ['ausland', 'Mitteilung vorbereiten'], owners: ['berechtigte', 'Angaben vorbereiten'],
}
/** The questions of one duty; the result follows every answer. */
export function DutySheet({ data, duty: d, onClose }: { data: Data; duty: Duty; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const save = api.reliefs.saveDutyAnswers.useMutation()
  const book = api.reliefs.bookDuty.useMutation({ success: ({ count }) => (count > 1 ? `${count} Fristen eingetragen` : 'Frist eingetragen') })
  const done = api.reliefs.dutyDone.useMutation()
  const base = { clientId: client.id, year: data.year }
  const open = d.dates.some((x) => x.due >= today() && !x.booked)
  const page = useMe().kind === 'staff' ? pages[d.id] : undefined
  const tone = d.doneOn || d.state === 'none' ? 'good' : d.state === 'duty' ? 'warn' : 'accent'
  return (
    <Sheet open size="lg" onClose={onClose} title={d.title} hint={`${d.short}, ${data.year}`}
      footer={mayWrite && <>
        {d.doneOn ? <Button onClick={() => done.mutate({ ...base, duty: d.id, date: null })}>Wieder öffnen</Button> : (d.state === 'duty' || d.state === 'light') && <Button busy={done.isPending} onClick={() => done.mutate({ ...base, duty: d.id, date: today() })}>Heute erledigt</Button>}
        {!d.doneOn && open && <Button look="primary" icon={CalendarPlus} busy={book.isPending} onClick={() => book.mutate({ ...base, duty: d.id })}>Ins Fristenbuch</Button>}
      </>}>
      <div className="grid gap-5">
        <Callout tone={tone} title={d.doneOn ? `Erledigt am ${formatDate(d.doneOn)}` : { duty: 'Pflicht', light: 'Beachten', none: 'Keine Pflicht', ask: 'Angaben fehlen' }[d.state]}>{d.why}</Callout>
        {page && <div><Button icon={SquarePen} href={`/weitere-steuern/meldung/${page[0]}?jahr=${data.year}`}>{page[1]}</Button></div>}
        {d.dates.length > 0 && <Facts items={d.dates.map((x) => [x.title, <span className="inline-flex items-center gap-2">{x.booked && <Badge tone="good">Im Fristenbuch</Badge>}{formatDate(x.due)}</span>])} />}
        <div className="grid gap-4">
          {d.questions.map((q) => (
            <Field key={`${q.key}:${String(data.answers[q.key] ?? '')}`} label={q.label} hint={q.source ? `Aus den Büchern, ${q.source}` : q.hint}>
              <Answer question={q} value={data.answers[q.key] ?? null} disabled={!mayWrite || save.isPending} onChange={(value) => save.mutate({ ...base, answers: { [q.key]: value } })} />
            </Field>
          ))}
        </div>
        <div className="border-t border-line pt-4"><Facts items={[['Schwelle', d.threshold], ['Zuständig', d.authority], ['Form', d.form], ['Vorschrift', d.law], ['Fassung', d.version], ['Künftig', d.ahead]]} /></div>
      </div>
    </Sheet>
  )
}

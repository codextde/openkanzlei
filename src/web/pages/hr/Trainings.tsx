import { useState } from 'react'
import { Check, FileText, GraduationCap, Pencil, Plus, Settings2, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, Dialog, Empty, Field, Fields, Form, Money, NumberInput, Segmented, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { TrainingDialog } from './TrainingDialog.tsx'

type Data = Out<'hr', 'trainings'>
type Standing = Data['standings'][number]
type Entry = Data['list'][number]
type Course = Data['courses'][number]
const states: Record<Standing['state'], [string, 'good' | 'warn' | 'bad' | 'plain' | 'accent']> = { missing: ['fehlt', 'bad'], expired: ['abgelaufen', 'bad'], soon: ['läuft ab', 'warn'], planned: ['geplant', 'accent'], valid: ['gültig', 'good'] }
const order: Standing['state'][] = ['missing', 'expired', 'soon', 'planned', 'valid']

/** Who needs which training, and every record with its proof. */
export function Trainings() {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.trainings.use({ clientId: client.id })
  const [view, setView] = useState<'state' | 'list'>('state')
  const [adding, setAdding] = useState<{ course?: string; employeeIds?: number[] } | null>(null)
  const [courses, setCourses] = useState(false)
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const finish = api.hr.finishTraining.useMutation({ success: 'Teilnahme bestätigt' })
  const remove = api.hr.removeTraining.useMutation({ success: 'Gelöscht' })
  if (!data) return <Spinner />
  const key = (s: Standing) => `${s.employeeId}:${s.courseId}`
  const rows = [...data.standings].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.course.localeCompare(b.course, 'de') || a.name.localeCompare(b.name, 'de'))
  const chosen = rows.filter((s) => selected.has(key(s)))
  const one = chosen.length > 0 && chosen.every((s) => s.course === chosen[0]!.course)
  const start = <Button look="primary" icon={Plus} onClick={() => setAdding({})}>Schulung eintragen</Button>
  return (
    <>
      <Toolbar>
        <Segmented value={view} onChange={setView} label="Ansicht" items={[{ value: 'state', label: 'Stand' }, { value: 'list', label: 'Alle Teilnahmen' }]} />
        <Spacer />
        {one && write ? <Button look="primary" icon={Plus} onClick={() => setAdding({ course: chosen[0]!.course, employeeIds: chosen.map((s) => s.employeeId) })}>Für {chosen.length} eintragen</Button> : write && data.courses.length > 0 && <><Button icon={Settings2} onClick={() => setCourses(true)}>Kurse</Button>{start}</>}
      </Toolbar>
      <Card flush>
        {view === 'state' ? (
          <Table<Standing> rows={rows} rowKey={key} selection={write ? { selected, onChange: setSelected } : undefined}
            empty={<Empty icon={GraduationCap} title="Noch keine Schulungen" action={write && start}>Tragen Sie die Unterweisung im Arbeitsschutz oder den Ersthelferkurs ein. OpenKanzlei zeigt, wer fehlt und wann etwas abläuft.</Empty>}
            columns={[{ key: 'course', label: 'Kurs' }, { key: 'name', label: 'Mitarbeiter' }, { key: 'last', label: 'Zuletzt', type: 'date', wide: true }, { key: 'validUntil', label: 'Gültig bis', type: 'date' }, { key: 'planned', label: 'Nächster Termin', type: 'date', wide: true }, { key: 'state', label: 'Stand', value: (s) => order.indexOf(s.state), render: (s) => <Badge tone={states[s.state][1]}>{states[s.state][0]}</Badge> }]} />
        ) : (
          <Table<Entry> rows={data.list} rowKey={(t) => t.id} sort={{ key: 'day', down: true }} empty={<Empty icon={GraduationCap} title="Noch keine Teilnahmen" />}
            columns={[
              { key: 'day', label: 'Tag', type: 'date' }, { key: 'course', label: 'Kurs' }, { key: 'name', label: 'Mitarbeiter' }, { key: 'provider', label: 'Durchgeführt von', wide: true }, { key: 'cost', label: 'Kosten', type: 'money', wide: true, total: true, render: (t) => <Money cents={t.cost} blankZero /> }, { key: 'validUntil', label: 'Gültig bis', type: 'date', wide: true },
              { key: 'actions', label: '', render: (t) => (
                <span className="flex items-center justify-end">
                  {t.status === 'planned' && (t.day <= today() && write ? <Button size="sm" icon={Check} busy={finish.isPending} onClick={() => finish.mutate({ clientId: client.id, ids: [t.id] })}>Teilgenommen</Button> : <Badge tone="accent">geplant</Badge>)}
                  {t.documentId && <Button look="quiet" size="sm" icon={GraduationCap} aria-label="Zertifikat öffnen" href={`/api/hr/file/${client.id}/${t.employeeId}/${t.documentId}`} />}
                  <Button look="quiet" size="sm" icon={FileText} aria-label="Teilnahmeliste als PDF" href={`/api/hr/training/${client.id}/${t.courseId}/${t.day}`} />
                  {write && <Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={async () => (await confirm({ title: 'Teilnahme löschen?', text: `${t.name}, ${t.course} am ${formatDate(t.day)}. Der Nachweis fehlt dann.`, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: t.id })} />}
                </span>
              ) },
            ]} />
        )}
      </Card>
      {adding && <TrainingDialog {...adding} data={data} onClose={() => (setAdding(null), setSelected(new Set()))} />}
      {courses && <Courses list={data.courses} onClose={() => setCourses(false)} />}
    </>
  )
}

function Courses({ list, onClose }: { list: Course[]; onClose: () => void }) {
  const client = useClient()
  const [editing, setEditing] = useState<Course | null>(null)
  const remove = api.hr.removeCourse.useMutation({ success: 'Gelöscht' })
  if (editing) return <CourseForm course={editing} onClose={() => setEditing(null)} />
  return (
    <Dialog open title="Kurse" hint="Wie oft sie wiederholt werden und wer sie braucht." onClose={onClose} footer={<Button onClick={onClose}>Fertig</Button>}>
      <ul className="border border-line rounded-lg">
        {list.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-4 py-2 border-t border-line first:border-0">
            <span className="min-w-0 flex-1"><span className="block font-medium">{c.name}</span><span className="block text-sm text-muted">{[c.months ? `alle ${c.months} Monate` : 'einmalig', c.everyone ? 'für alle Pflicht' : 'nach Bedarf'].join(', ')}</span>{c.basis && <span className="block text-sm text-muted">{c.basis}</span>}</span>
            <Button look="quiet" size="sm" icon={Pencil} aria-label={`${c.name} ändern`} onClick={() => setEditing(c)} /><Button look="quiet" size="sm" icon={Trash2} aria-label={`${c.name} löschen`} onClick={() => remove.mutate({ clientId: client.id, id: c.id })} />
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

function CourseForm({ course, onClose }: { course: Course; onClose: () => void }) {
  const client = useClient()
  const [name, setName] = useState(course.name)
  const [months, setMonths] = useState(course.months)
  const [everyone, setEveryone] = useState(course.everyone)
  const save = api.hr.saveCourse.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Kurs ändern" hint={course.basis} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="course" busy={save.isPending}>Speichern</Button></>}>
      <Form id="course" className="grid grid-cols-1 gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: course.id, name, months: months || null, everyone, basis: course.basis })}>
        <Field label="Name"><TextInput autoFocus value={name} onChange={setName} /></Field>
        <Fields><Field label="Wiederholen nach Monaten" hint="Leer lassen, wenn einmal genügt."><NumberInput digits={0} value={months} onChange={setMonths} /></Field></Fields>
        <Checkbox checked={everyone} onChange={setEveryone} label="Alle Mitarbeiter brauchen diesen Kurs" />
      </Form>
    </Dialog>
  )
}

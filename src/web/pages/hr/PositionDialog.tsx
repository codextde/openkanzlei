import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { plannedCost } from '~/core/hr/planning.ts'
import { formatEuro } from '~/core/money.ts'
import { year, today } from '~/core/dates.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, TextInput } from '../../kit/index.ts'
import { StaffSelect } from './parts.tsx'
import type { Plan, Position } from './StaffPlan.tsx'

export function PositionDialog({ position: p, data, onClose }: { position: Position | null; data: Plan; onClose: () => void }) {
  const client = useClient()
  const [title, setTitle] = useState(p?.title ?? '')
  const [department, setDepartment] = useState(p?.department ?? '')
  const [managerId, setManager] = useState<number | null>(p?.managerId ?? null)
  const [fte, setFte] = useState<number | null>(p?.fte ?? 1)
  const [salary, setSalary] = useState<number | null>(p?.salary ?? null)
  const [salaries, setSalaries] = useState<number | null>(p?.salaries ?? 12)
  const [extra, setExtra] = useState<number | null>(p?.extra ?? data.extra ?? 21)
  const [start, setStart] = useState<string | null>(p?.start ?? null)
  const [end, setEnd] = useState<string | null>(p?.end ?? null)
  const [people, setPeople] = useState(new Set(p?.people.map((x) => x.id)))
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.savePosition.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.hr.removePosition.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const choice = [...(p?.people ?? []), ...data.others].sort((a, b) => a.name.localeCompare(b.name, 'de'))
  const ready = title.trim().length > 1 && Boolean(fte)
  const at = year(today())
  const row = { fte: fte ?? 0, salary: salary ?? 0, salaries: salaries ?? 12, extra: extra ?? 0, start, end }
  const drop = async () => (await confirm({ title: `Stelle „${p!.title}“ löschen?`, text: 'Die Mitarbeiter bleiben und stehen dann ohne Stelle im Plan. Fällt die Stelle nur weg, tragen Sie besser ein Ende ein.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: p!.id })
  return (
    <Dialog open size="lg" title={p ? 'Stelle ändern' : 'Stelle anlegen'} onClose={onClose} footer={<>
      {p && <Button look="danger" icon={Trash2} onClick={drop}>Löschen</Button>}<span className="flex-1" /><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="position" disabled={!ready} busy={save.isPending}>Speichern</Button>
    </>}>
      <Form id="position" className="grid grid-cols-1 gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, id: p?.id ?? null, title, department: department || null, managerId: managerId || null, note: p?.note ?? null, people: [...people], ...row })}>
        <Fields>
          <Field label="Bezeichnung"><TextInput autoFocus value={title} onChange={setTitle} placeholder="Tischler Montage" /></Field><Field label="Abteilung"><TextInput value={department} onChange={setDepartment} /></Field>
          <Field label="Anzahl in Vollzeit" hint={`1 sind ${data.fullWeek.toLocaleString('de-DE')} Stunden in der Woche, 0,5 ist halbtags.`}><NumberInput value={fte} onChange={setFte} /></Field><Field label="Berichtet an"><StaffSelect value={managerId} onChange={setManager} empty="niemanden" /></Field>
          <Field label="Monatsgehalt brutto in Vollzeit"><MoneyInput value={salary} onChange={setSalary} /></Field><Field label="Gehälter im Jahr" hint="13 mit Weihnachtsgeld in Höhe eines Gehalts."><NumberInput value={salaries} onChange={setSalaries} /></Field>
          <Field label="Anteil des Arbeitgebers in Prozent" hint={data.extra === null ? 'Beiträge und Umlagen, meist um 21 %.' : `In Ihrer Lohnabrechnung zuletzt ${data.extra.toLocaleString('de-DE')} %.`}><NumberInput digits={1} value={extra} onChange={setExtra} /></Field><Field label="Kosten im ganzen Jahr"><p className="h-9 flex items-center tabular-nums font-semibold">{formatEuro(plannedCost({ ...row, start: null, end: null }, at))}</p></Field>
          <Field label="Ab (freiwillig)"><DateInput value={start} onChange={setStart} /></Field><Field label="Bis (freiwillig)"><DateInput value={end} onChange={setEnd} /></Field>
        </Fields>
        {choice.length > 0 && <fieldset><legend className="text-sm text-muted mb-1.5">Wer hat diese Stelle?</legend><div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">{choice.map((x) => <Checkbox key={x.id} checked={people.has(x.id)} onChange={(on) => setPeople(new Set(on ? [...people, x.id] : [...people].filter((id) => id !== x.id)))} label={`${x.name}${x.jobTitle ? `, ${x.jobTitle}` : ''}`} />)}</div></fieldset>}
        {error && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}

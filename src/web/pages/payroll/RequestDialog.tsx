import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { addMonths, endOfMonth, formatMonth, today } from '~/core/dates.ts'
import { type Answer, type Answers, answered, askedOf, firstAnswers, type Question, requestKind, requestKinds, type RequestKindName } from '~/core/payroll/requestKinds.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { byLabel } from './parts.tsx'
import type { RequestsData } from './RequestsTab.tsx'

type Kind = RequestKindName | 'pension'
export interface RequestDraft {
  id?: number
  kind?: RequestKindName
  employeeId?: number
  start?: string
  end?: string
  data?: Answers
  /** The cancelled application this one replaces. */
  follows?: number
}
const pension = { title: 'Gesonderte Meldung für die Rente', label: 'Entgelt bis', about: 'Auf Anforderung der Rentenversicherung, frühestens drei Monate vor Rentenbeginn (§ 194 SGB VI). Sobald der Monat festgeschrieben ist, steht die Meldung mit Grund 57 unter „An- und Abmeldungen“.' }
const titles = { ...Object.fromEntries(Object.entries(requestKinds).map(([k, v]) => [k, v.title])), pension: pension.title } as Record<Kind, string>
const recent = Array.from({ length: 48 }, (_, n) => addMonths(`${today().slice(0, 7)}-01`, -n)).map((d) => ({ value: d, label: formatMonth(d) }))

export function RequestDialog({ data, draft, onClose, onSaved }: { data: RequestsData; draft: RequestDraft; onClose: () => void; onSaved: (id: number | null) => void }) {
  const client = useClient()
  const [kind, setKind] = useState<Kind>(draft.kind ?? 'sick')
  const [employeeId, setEmployee] = useState<number | null>(draft.employeeId ?? (data.people.length === 1 ? data.people[0]!.id : null))
  const [start, setStart] = useState<string | null>(draft.start ?? null)
  const [end, setEnd] = useState<string | null>(draft.end ?? null)
  const [own, setOwn] = useState<Answers>(draft.data ?? {})
  const save = api.payroll.saveRequest.useMutation({ success: 'Gespeichert', onSuccess: (id) => onSaved(kind === 'pension' || kind === 'multi' ? null : id) })

  const info = kind === 'pension' ? null : requestKind(kind)
  const monthly = !info || info.period === 'months' || info.period === 'month'
  const one = info?.period === 'month'
  const person = data.people.find((p) => p.id === employeeId)
  const answers: Answers = kind === 'pension' ? {} : { ...firstAnswers(kind, person ?? { payType: '2', activity: null }, data.firm), ...own }
  const set = (key: string, value: Answers[string]) => setOwn({ ...own, [key]: value })
  const pick = (next: Kind) => {
    setKind(next)
    setOwn({})
    const months = next === 'pension' || requestKinds[next].period === 'months' || requestKinds[next].period === 'month'
    if (months !== monthly) (setStart(null), setEnd(null))
  }
  const from = start ?? (kind === 'fundRest' ? `${today().slice(0, 4)}-01-01` : monthly ? recent[1]!.value : kind === 'work' || kind === 'voluntaryInsurance' ? (person?.end ?? null) : kind === 'partialBenefit' ? today() : null)
  const to = kind === 'pension' || one ? from && endOfMonth(from) : monthly ? endOfMonth(end ?? from!) : info!.period === 'day' ? (end && start && end >= start ? end : from) : end
  const questions = kind === 'pension' ? [] : requestKind(kind).questions
  const first = kind === 'pension' ? from && `${endOfMonth(from)}` : from
  return (
    <Dialog open size="lg" onClose={onClose} title={draft.id || draft.follows ? titles[kind] : 'Neue Bescheinigung'} hint={info?.about ?? pension.about} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="request" busy={save.isPending} disabled={!employeeId || !first || !to}>Speichern</Button></>}>
      <Form id="request" className="flex flex-col gap-4" onSubmit={() => employeeId && first && to && save.mutate({ clientId: client.id, id: draft.id, follows: draft.follows, employeeId, kind, start: first, end: to, data: answered(questions, answers) })}>
        <Fields>
          {!draft.id && !draft.follows && <Field label="Art"><Select value={kind} onChange={pick} options={Object.fromEntries(Object.entries(titles).filter(([k]) => k !== 'fundRest' || data.fundFiles)) as typeof titles} /></Field>}
          <Field label="Mitarbeiter"><Select value={employeeId} onChange={setEmployee} options={data.people.filter((p) => !p.pensioner || kind === 'membership' || kind === 'childHistory').map((p) => ({ value: p.id, label: p.name }))} /></Field>
          {kind === 'pension' || one ? <Field label={info?.label ?? pension.label}><Select value={from!.slice(0, 8) + '01'} onChange={setStart} options={recent} /></Field>
            : monthly ? (
              <>
                <Field label="Von Monat"><Select value={from!.slice(0, 8) + '01'} onChange={(v) => (setStart(v), end && end < v && setEnd(null))} options={recent} /></Field>
                <Field label="Bis Monat"><Select value={to!.slice(0, 8) + '01'} onChange={(v) => setEnd(endOfMonth(v))} options={recent.filter((m) => m.value >= from!.slice(0, 7))} /></Field>
              </>
            ) : <Field label={info!.period === 'range' && !info!.until ? `${info!.label} von` : info!.label}><DateInput value={from} onChange={setStart} /></Field>}
          {info?.period === 'range' && <Field label={info.until ?? 'Bis'}><DateInput value={end} onChange={setEnd} /></Field>}
          <Lines questions={questions} answers={answers} set={set} />
        </Fields>
        <Rest questions={questions} answers={answers} set={set} />
      </Form>
    </Dialog>
  )
}

interface Asking { questions: Question[]; answers: Answers; set: (key: string, value: Answer) => void }
const Lines = ({ questions, answers, set }: Asking) => askedOf(questions, answers).filter((q) => q.type !== 'yes' && q.type !== 'list').map((q) => <Field key={q.key} label={q.label} hint={q.hint}><Input q={q} value={answers[q.key] ?? null} set={(v) => set(q.key, v)} /></Field>)
/** Lists and checkboxes, below the fields. */
function Rest({ questions, answers, set }: Asking) {
  const checks = askedOf(questions, answers).filter((q) => q.type === 'yes')
  return (
    <>
      {askedOf(questions, answers).filter((q) => q.type === 'list').map((q) => <Entries key={q.key} q={q} list={(answers[q.key] as Answers[] | null) ?? []} set={(v) => set(q.key, v)} />)}
      {checks.length > 0 && <div className="flex flex-col gap-2">{checks.map((q) => <Checkbox key={q.key} checked={answers[q.key] === true} onChange={(v) => set(q.key, v)} label={q.label} />)}</div>}
    </>
  )
}
function Entries({ q, list, set }: { q: Question; list: Answers[]; set: (v: Answers[]) => void }) {
  const first: Answers = Object.fromEntries(q.questions!.map((x) => [x.key, x.type === 'yes' ? false : x.type === 'list' ? [] : null]))
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-medium">{q.label}{q.optional && <span className="font-normal text-muted">, wenn es welche gibt</span>}</h3>
      {list.map((entry, n) => {
        const change = (key: string, value: Answer) => set(list.map((x, k) => (k === n ? { ...x, [key]: value } : x)))
        return (
          <div key={n} className="flex flex-col gap-3 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between"><span className="text-muted">{q.item} {n + 1}</span><Button size="sm" look="quiet" icon={Trash2} aria-label={`${q.item} ${n + 1} entfernen`} onClick={() => set(list.filter((_, k) => k !== n))} /></div>
            <Fields><Lines questions={q.questions!} answers={entry} set={change} /></Fields>
            <Rest questions={q.questions!} answers={entry} set={change} />
          </div>
        )
      })}
      {list.length < q.most! && <div><Button size="sm" icon={Plus} onClick={() => set([...list, first])}>{q.item}</Button></div>}
    </section>
  )
}

function Input({ q, value, set }: { q: Question; value: Answer; set: (v: Answer) => void }) {
  if (q.type === 'choice') return <Select empty={q.optional ? 'Keine Angabe' : undefined} value={value as string | null} onChange={(v) => set(v || null)} options={q.key === 'sector' ? Object.entries(q.options!).map(([value, label]) => ({ value, label })) : q.key === 'institution' ? byLabel(q.options!) : q.options!} />
  if (q.type === 'month') return <Select value={value as string | null} onChange={(v) => set(v || null)} options={recent} empty="Keine Angabe" />
  if (q.type === 'date') return <DateInput value={value as string | null} onChange={set} />
  if (q.type === 'money') return <MoneyInput value={value as number | null} onChange={set} />
  if (q.type === 'hours') return <NumberInput digits={2} min={0} max={99} value={value as number | null} onChange={set} />
  if (q.type === 'number') return <NumberInput digits={0} value={value as number | null} onChange={set} />
  return <TextInput value={value as string | null} onChange={(v) => set(v || null)} />
}

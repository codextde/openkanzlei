import { useState } from 'react'
import { addMonths, endOfMonth, formatMonth, today } from '~/core/dates.ts'
import { type Answers, asked, firstAnswers, type Question, requestKinds, type RequestKindName } from '~/core/payroll/requestKinds.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { RequestsData } from './RequestsTab.tsx'

type Kind = RequestKindName | 'pension'
export interface RequestDraft {
  id?: number
  kind?: RequestKindName
  employeeId?: number
  start?: string
  end?: string
  data?: Answers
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
  const save = api.payroll.saveRequest.useMutation({ success: 'Gespeichert', onSuccess: (id) => onSaved(kind === 'pension' ? null : id) })

  const info = kind === 'pension' ? null : requestKinds[kind]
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
  const from = start ?? (monthly ? recent[1]!.value : kind === 'work' ? (person?.end ?? null) : null)
  const to = kind === 'pension' || one ? from && endOfMonth(from) : monthly ? endOfMonth(end ?? from!) : info!.period === 'day' ? (end && start && end >= start ? end : from) : end
  const questions = kind === 'pension' ? [] : asked(kind, answers)
  const checks = questions.filter((q) => q.type === 'yes')
  const first = kind === 'pension' ? from && `${endOfMonth(from)}` : from
  return (
    <Dialog open size="lg" onClose={onClose} title={draft.id ? titles[kind] : 'Neue Bescheinigung'} hint={info?.about ?? pension.about} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="request" busy={save.isPending} disabled={!employeeId || !first || !to}>Speichern</Button></>}>
      <Form id="request" className="flex flex-col gap-4" onSubmit={() => employeeId && first && to && save.mutate({ clientId: client.id, id: draft.id, employeeId, kind, start: first, end: to, data: Object.fromEntries(questions.map((q) => [q.key, answers[q.key] ?? null])) })}>
        <Fields>
          {!draft.id && <Field label="Art"><Select value={kind} onChange={pick} options={titles} /></Field>}
          <Field label="Mitarbeiter"><Select value={employeeId} onChange={setEmployee} options={data.people.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          {kind === 'pension' || one ? <Field label={info?.label ?? pension.label}><Select value={from!.slice(0, 8) + '01'} onChange={setStart} options={recent} /></Field>
            : monthly ? (
              <>
                <Field label="Von Monat"><Select value={from!.slice(0, 8) + '01'} onChange={(v) => (setStart(v), end && end < v && setEnd(null))} options={recent} /></Field>
                <Field label="Bis Monat"><Select value={to!.slice(0, 8) + '01'} onChange={(v) => setEnd(endOfMonth(v))} options={recent.filter((m) => m.value >= from!.slice(0, 7))} /></Field>
              </>
            ) : <Field label={info!.period === 'range' ? `${info!.label} von` : info!.label}><DateInput value={from} onChange={setStart} /></Field>}
          {info?.period === 'range' && <Field label="Bis"><DateInput value={end} onChange={setEnd} /></Field>}
          {questions.filter((q) => q.type !== 'yes').map((q) => <Field key={q.key} label={q.label} hint={q.hint}><Answer q={q} value={answers[q.key] ?? null} set={(v) => set(q.key, v)} /></Field>)}
        </Fields>
        {checks.length > 0 && <div className="flex flex-col gap-2">{checks.map((q) => <Checkbox key={q.key} checked={answers[q.key] === true} onChange={(v) => set(q.key, v)} label={q.label} />)}</div>}
      </Form>
    </Dialog>
  )
}

function Answer({ q, value, set }: { q: Question; value: Answers[string]; set: (v: Answers[string]) => void }) {
  if (q.type === 'choice') return <Select value={value as string | null} onChange={(v) => set(v || null)} options={q.key === 'sector' ? Object.entries(q.options!).map(([value, label]) => ({ value, label })) : q.options!} />
  if (q.type === 'date') return <DateInput value={value as string | null} onChange={set} />
  if (q.type === 'money') return <MoneyInput value={value as number | null} onChange={set} />
  if (q.type === 'hours') return <NumberInput digits={2} min={0} max={99} value={value as number | null} onChange={set} />
  if (q.type === 'number') return <NumberInput digits={0} value={value as number | null} onChange={set} />
  return <TextInput value={value as string | null} onChange={(v) => set(v || null)} />
}

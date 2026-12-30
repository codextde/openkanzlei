import { useState } from 'react'
import { addMonths, formatMonth, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select } from '../../kit/index.ts'
import type { RequestsData } from './RequestsTab.tsx'

type Values = RequestsData['jobs'][number]['answers'][number]['data']
const none: Values = { totalKv: null, totalRv: null, onceKv: null, onceRv: null, otherOnce: 0 }
const months = Array.from({ length: 36 }, (_, n) => addMonths(`${today().slice(0, 7)}-01`, -n).slice(0, 7)).map((m) => ({ value: m, label: formatMonth(m) }))

/** What the health insurer reported back about all jobs of a month. */
export function InsurerAnswerDialog({ person, onClose }: { person: RequestsData['jobs'][number]; onClose: () => void }) {
  const client = useClient()
  const [month, setMonth] = useState(months[1]!.value)
  const known = (m: string) => person.answers.find((a) => a.month === m)?.data ?? none
  const [v, setV] = useState<Values>(known(month))
  const save = api.payroll.saveInsurerAnswer.useMutation({ success: 'Gespeichert. Der Monat wird mit der nächsten Abrechnung nachgerechnet.', onSuccess: onClose })
  const money = (key: Exclude<keyof Values, 'days'>, label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={v[key]} onChange={(n) => setV({ ...v, [key]: key === 'otherOnce' ? (n ?? 0) : n })} /></Field>
  return (
    <Dialog open size="lg" onClose={onClose} title="Rückmeldung der Krankenkasse" hint={person.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="insurer-answer" busy={save.isPending}>Speichern</Button></>}>
      <Form id="insurer-answer" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: person.employeeId, month, ...v })}>
        <p className="text-muted">Die Summen ersetzen in diesem Monat die Angaben des Mitarbeiters. Leere Felder heißen: Die Kasse hat dazu nichts gemeldet.</p>
        <Field label="Monat" className="w-56"><Select value={month} onChange={(m) => (setMonth(m), setV(known(m)))} options={months} /></Field>
        <Fields>
          {money('totalKv', 'Gesamtentgelt Kranken und Pflege', 'Laufendes Entgelt aller Beschäftigungen')}{money('totalRv', 'Gesamtentgelt Rente und Arbeitslosen', 'Laufendes Entgelt aller Beschäftigungen')}
          {money('onceKv', 'Beitragspflichtige Einmalzahlung hier, Kranken und Pflege')}{money('onceRv', 'Beitragspflichtige Einmalzahlung hier, Rente und Arbeitslosen')}
          {money('otherOnce', 'Einmalzahlung bei anderen Arbeitgebern')}
          <Field label="SV-Tage aller Beschäftigungen" hint="Leer: Das Programm zählt sie selbst"><NumberInput value={v.days ?? null} onChange={(days) => setV({ ...v, days })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

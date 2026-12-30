import { useState } from 'react'
import { type Rhythm, rhythms, upcoming } from '~/core/booking/schedule.ts'
import { formatDate, today } from '~/core/dates.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, confirm, DateInput, Field, Fields, Form, NumberInput, Select, Sheet, Switch, TextInput } from '../../kit/index.ts'
import type { RecurringRow } from './Recurring.tsx'
import { readDraft, TemplateFields, writeDraft } from './TemplateFields.tsx'

export function RecurringForm({ row, onClose }: { row: RecurringRow | null; onClose: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const [name, setName] = useState(row?.name ?? '')
  const [every, setEvery] = useState<Rhythm>(row?.every ?? 'month')
  const [first, setFirst] = useState<string | null>(row ? (upcoming(row, '0000-00-00', 1)[0]?.date ?? null) : period.month ? `${period.month}-01` : `${today().slice(0, 7)}-01`)
  const [day, setDay] = useState<number | null>(row?.day ?? null)
  const [end, setEnd] = useState<string | null>(row?.end ? `${row.end}-01` : null)
  const [paused, setPaused] = useState(row?.paused ?? false)
  const [line, setLine] = useState(() => readDraft(row?.entry ?? {}))
  const [error, setError] = useState<ApiError | null>(null)
  const options = { onError: (e: ApiError) => (setError(e), true) }
  const save = api.booking.saveRecurring.useMutation({ success: 'Gespeichert', onSuccess: onClose, ...options })
  const remove = api.booking.removeRecurring.useMutation({ success: 'Gelöscht', onSuccess: onClose })

  const schedule = first && { every, day: day ?? Number(first.slice(8)), start: first.slice(0, 7), end: end && end.slice(0, 7) }
  const dates = schedule ? upcoming(schedule, row ? today() : '0000-00-00', 4) : []
  const ready = Boolean(schedule && name.trim() && line.amount && line.account && line.contra)
  const submit = () => {
    if (!schedule || !line.amount) return
    setError(null)
    save.mutate({ clientId: client.id, id: row?.id, name, ...schedule, paused, entry: { ...writeDraft(line), amount: line.amount, account: line.account, contra: line.contra } })
  }
  const askRemove = async () => {
    if (row && (await confirm({ title: `„${row.name}“ löschen?`, text: row.booked.length ? 'Schon gebuchte Zeilen bleiben stehen, es kommen nur keine neuen mehr dazu.' : undefined, action: 'Löschen', danger: true }))) remove.mutate({ clientId: client.id, id: row.id })
  }
  return (
    <Sheet open size="lg" onClose={onClose} title={row ? row.name : 'Neue wiederkehrende Buchung'} hint={row && (row.booked.length ? `${row.booked.length}-mal gebucht` : 'Noch nicht gebucht')}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => void askRemove()}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="recurring" busy={save.isPending} disabled={!ready}>Speichern</Button></>}>
      <Form id="recurring" onSubmit={submit} className="grid gap-6">
        {error && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Bezeichnung" className="sm:col-span-2"><TextInput autoFocus={!row} maxLength={80} placeholder="Zum Beispiel Miete Werkstatt" value={name} onChange={setName} /></Field>
          <Field label="Rhythmus"><Select value={every} onChange={setEvery} options={rhythms} /></Field>
          <Field label="Tag im Monat" hint="31 steht für den letzten Tag"><NumberInput digits={0} min={1} max={31} placeholder={first ? String(Number(first.slice(8))) : '1'} value={day} onChange={setDay} /></Field>
          <Field label="Erstes Mal" hint={row?.booked.length ? 'Gebuchte Termine bleiben unberührt' : undefined}><DateInput value={first} onChange={setFirst} /></Field>
          <Field label="Letztes Mal" error={error?.field === 'end' && error.message} hint="Leer: läuft weiter"><DateInput value={end} onChange={setEnd} /></Field>
        </Fields>
        <TemplateFields value={line} onChange={(change) => setLine((l) => ({ ...l, ...change }))} hint="{Monat}, {MM}, {Quartal} und {Jahr} werden beim Buchen ersetzt" />
        <Switch label="Pausieren" hint="Es wird nichts fällig, bis Sie den Schalter wieder ausschalten." checked={paused} onChange={setPaused} />
        {dates.length > 0 && <p className="text-muted">{row ? 'Nächste Termine' : 'Termine'}: {dates.map((d) => formatDate(d.date)).join(', ')}{dates.length === 4 ? ' …' : ''}</p>}
      </Form>
    </Sheet>
  )
}

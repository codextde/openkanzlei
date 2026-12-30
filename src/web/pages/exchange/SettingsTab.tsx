import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Field, Fields, Form, NumberInput, Segmented, Spinner, Switch } from '../../kit/index.ts'

export function SettingsTab() {
  const client = useClient()
  const { data } = api.exchange.settings.use({ clientId: client.id })
  return data ? <div className="max-w-[680px]"><Numbers key={JSON.stringify(data)} data={data} /></div> : <Spinner />
}

function Numbers({ data }: { data: Out<'exchange', 'settings'> }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [draft, setDraft] = useState({ consultant: data.consultant, clientNumber: data.clientNumber, lock: data.lock, vatTransfers: data.vatTransfers })
  const save = api.exchange.saveSettings.useMutation({ success: 'Gespeichert' })
  return (
    <Card title="Nummern beim Empfänger">
      <Form onSubmit={() => save.mutate({ clientId: client.id, ...draft })} className="grid gap-4">
        <Fields>
          <Field label="Beraternummer" hint={draft.consultant === null ? (data.consultantUsed ? `Aus den Kanzleidaten: ${data.consultantUsed}` : 'Fehlt auch in den Kanzleidaten. Ohne sie gibt es keine Übergabe') : 'Weicht von der Kanzlei ab'}><NumberInput digits={0} value={draft.consultant} disabled={!mayWrite} onChange={(consultant) => setDraft({ ...draft, consultant })} /></Field>
          <Field label="Mandantennummer" hint={draft.clientNumber === null ? 'Fehlt. Ohne sie gibt es keine Übergabe' : draft.clientNumber === client.number ? 'Wie hier' : `Hier: ${client.number}`}><NumberInput digits={0} value={draft.clientNumber} disabled={!mayWrite} onChange={(clientNumber) => setDraft({ ...draft, clientNumber })} /></Field>
        </Fields>
        <Field label="Festschreibung" hint={draft.lock === 'here' ? 'Was hier festgeschrieben ist, kommt dort festgeschrieben an.' : 'Alles kommt offen an, der Empfänger schreibt selbst fest.'}>
          <Segmented label="Festschreibung" value={draft.lock} onChange={(lock) => setDraft({ ...draft, lock })} items={[{ value: 'here', label: 'Mitgeben' }, { value: 'open', label: 'Offen übergeben' }]} />
        </Field>
        {client.vatMethod === 'ist' && <Switch label="Umbuchungen bei Zahlung mitgeben" hint="Nur einschalten, wenn der Empfänger Umsatzsteuer nicht selbst von „nicht fällig“ auf „fällig“ bucht" checked={draft.vatTransfers} onChange={(vatTransfers) => setDraft({ ...draft, vatTransfers })} />}
        {mayWrite && <div><Button type="submit" look="primary" busy={save.isPending}>Speichern</Button></div>}
      </Form>
    </Card>
  )
}

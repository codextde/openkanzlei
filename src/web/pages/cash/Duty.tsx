import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Dialog, Field, Form } from '../../kit/index.ts'

/** The duty to use an electronic till (§ 146b AO), only for clients it concerns. `full` also says that nothing is left to do. */
export function DutyNotice({ full = false }: { full?: boolean }) {
  const client = useClient()
  const mayRelease = useCan('rewe:write')
  const { data } = api.cash.duty.use({ clientId: client.id })
  const [asking, setAsking] = useState(false)
  if (!data) return null
  const { till, released, figures } = data
  const done = Boolean(released) || till.state === 'tse'
  if (done && (!full || (data.unsure && !released))) return null
  const since = `${data.from > today() ? 'ab dem' : 'seit dem'} ${formatDate(data.from)}`
  const why = figures ? `${data.year}: ${formatEuro(figures.turnover)} Gesamtumsatz, davon ${formatEuro(figures.cash)} in bar.` : `Der Umsatz ${data.year} liegt über den Grenzen.`
  const names = till.names.length ? ` (${till.names.join(', ')})` : ''
  const then = data.from > today() ? 'dann ' : ''
  const place = full ? 'hier' : 'unter Kassensysteme'
  const button = mayRelease && (released || till.state !== 'tse') && <Button size="sm" onClick={() => setAsking(true)}>{released ? 'Ändern' : 'Befreiung eintragen'}</Button>
  const dialog = asking && <Release released={released} onClose={() => setAsking(false)} />
  if (data.unsure && !done) return <>
    <Callout title="Kassenpflicht noch zu klären" actions={button}>
      {figures?.exempt ? `${data.year}: ${formatEuro(figures.turnover)} Gesamtumsatz, ${formatEuro(figures.cash)} davon in bar. Dazu kommen ${formatEuro(figures.exempt)} steuerfreie Einnahmen in bar.` : `${data.year} gab es steuerfreie Einnahmen in bar.`} Das Gesetz sagt nicht, ob sie bei der Grenze von 12.000 € mitzählen (§ 146b Abs. 1 Satz 2 AO). Zählen sie, braucht der Betrieb {since} eine elektronische Kasse mit TSE.
    </Callout>
    {dialog}
  </>
  return <>
    <Callout tone={done ? undefined : data.from <= today() ? 'bad' : 'warn'} title={released ? `Von der Kassenpflicht befreit seit dem ${formatDate(released)}` : `Kassenpflicht ${since}`} actions={button}>
      {released ? 'Das Finanzamt kann die Befreiung widerrufen (§ 146b Abs. 4 AO).'
        : till.state === 'tse' ? `${why} Es ist schon eine Kasse mit TSE im Einsatz${names}. Zu tun ist nichts.`
        : till.state === 'till' ? `${why} Der Betrieb braucht ${then}eine elektronische Kasse mit TSE (§ 146b AO). Eine Kasse ist bekannt${names}, eine TSE noch nicht: Bitte ${place} eintragen oder den Export einlesen.`
        : `${why} Der Betrieb braucht ${then}eine elektronische Kasse mit TSE (§ 146b AO). Ist sie da, tragen Sie sie ${place} ein.`}
      {!released && data.mayEnd && ` Bleibt der Umsatz auch ${data.mayEnd.slice(0, 4)} unter den Grenzen, endet die Pflicht am ${formatDate(data.mayEnd)}.`}
    </Callout>
    {dialog}
  </>
}

function Release({ released, onClose }: { released: string | null; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState(released)
  const save = api.cash.saveRelease.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Befreiung durch das Finanzamt" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="till-release" busy={save.isPending}>Speichern</Button></>}>
      <Form id="till-release" onSubmit={() => save.mutate({ clientId: client.id, released: date })}>
        <Field label="Befreit seit" hint="Datum des Bescheids nach § 148 AO. Leer: keine Befreiung oder widerrufen."><DateInput autoFocus value={date} onChange={setDate} /></Field>
      </Form>
    </Dialog>
  )
}

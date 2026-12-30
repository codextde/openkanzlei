import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Form, Select, Switch } from '../../kit/index.ts'

type Settings = Out<'bank', 'settings'>

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.bank.settings.use({ clientId: client.id })
  return data ? <Editor data={data} onClose={onClose} /> : null
}

function Editor({ data, onClose }: { data: Settings; onClose: () => void }) {
  const client = useClient()
  const [fourEyes, setFourEyes] = useState(data.fourEyes)
  const [booking, setBooking] = useState(data.booking)
  const [collective, setCollective] = useState(data.collective)
  const save = api.bank.saveSettings.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Einstellungen für Zahlungen" hint={client.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="payment-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="payment-settings" className="grid gap-3" onSubmit={() => save.mutate({ clientId: client.id, fourEyes, booking, collective })}>
        <Switch checked={fourEyes} onChange={setFourEyes} disabled={data.fourEyes && !data.mayDropFourEyes} label="Vier Augen" hint={`Wer eine Zahlung erfasst oder ändert, kann sie nicht selbst freigeben.${data.fourEyes ? (data.mayDropFourEyes ? ' Zahlungen, die schon in der Liste stehen, behalten die Regel auch nach dem Ausschalten.' : ' Ausschalten kann das nur die Kanzleileitung.') : ''}`} />
        <Switch checked={collective} onChange={setCollective} label="Als Summe abbuchen" hint="Auf dem Auszug steht eine Buchung je Datei. Löhne gehen immer als Summe hinaus." />
        <Field label="Buchen" hint={booking === 'transit' ? 'Rechnungen gelten mit der Datei als bezahlt. Der Umsatz auf dem Auszug gleicht Geldtransit aus.' : 'Rechnungen bleiben offen, bis der Umsatz auf dem Auszug steht.'}>
          <Select value={booking} onChange={setBooking} options={{ statement: 'wenn der Umsatz auf dem Kontoauszug steht', transit: 'gleich mit der Datei gegen Geldtransit' }} />
        </Field>
      </Form>
    </Dialog>
  )
}

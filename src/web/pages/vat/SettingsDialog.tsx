import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Dialog, Field, Fields, Form, Segmented, Switch, TextInput } from '../../kit/index.ts'

type Settings = Out<'vat', 'settings'>

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.vat.settings.use({ clientId: client.id })
  return data ? <Inner settings={data} onClose={onClose} /> : null
}

function Inner({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const [pay, setPay] = useState(settings.pay)
  const [zm, setZm] = useState(settings.zm)
  const [last, setLast] = useState(settings.zmServicesLast)
  const [iban, setIban] = useState(settings.bank?.iban ?? '')
  const [bic, setBic] = useState(settings.bank?.bic ?? '')
  const save = api.vat.saveSettings.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Einstellungen zur Umsatzsteuer" hint={client.name} footer={mayWrite && <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="vat-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="vat-settings" className="grid gap-5" onSubmit={() => save.mutate({ clientId: client.id, pay, zm, zmServicesLast: last, officeIban: iban || null, officeBic: bic || null })}>
        <Field label="Zahlung ans Finanzamt" hint={pay === 'mandate' ? 'Es liegt ein SEPA-Mandat vor. OpenKanzlei bucht nur die Schuld.' : 'Nach der Abgabe steht die Überweisung in der Zahlungsliste des Mandanten.'}>
          <Segmented value={pay} onChange={setPay} items={[{ value: 'transfer', label: 'Wir überweisen' }, { value: 'mandate', label: 'Finanzamt bucht ab' }]} />
        </Field>
        {pay === 'transfer' && (settings.office ? (
          <Fields>
            <Field label={`IBAN des Finanzamts (${settings.office})`} hint="Gilt für alle Mandanten dieses Finanzamts."><TextInput value={iban} onChange={setIban} maxLength={34} /></Field>
            <Field label="BIC"><TextInput value={bic} onChange={setBic} maxLength={11} /></Field>
          </Fields>
        ) : <p className="text-muted">In den Stammdaten fehlt das Finanzamt. Erst damit lässt sich eine Bankverbindung hinterlegen.</p>)}
        {client.vatMethod !== 'none' && (
          <>
            <Field label="Zusammenfassende Meldung" hint={settings.zmMustBeMonthly ? 'Die Lieferungen lagen in einem der letzten fünf Quartale über 50.000 €. Die Meldung ist monatlich abzugeben (§ 18a Abs. 1 UStG).' : 'Bis 50.000 € Lieferungen je Quartal genügt die vierteljährliche Meldung.'}>
              <Segmented value={zm} onChange={setZm} items={[{ value: 'month', label: 'Monatlich' }, { value: 'quarter', label: 'Vierteljährlich' }]} />
            </Field>
            {zm === 'month' && <Switch checked={last} onChange={setLast} label="Leistungen erst zum Quartalsende melden" hint="Lieferungen bleiben monatlich (§ 18a Abs. 3 UStG)." />}
          </>
        )}
      </Form>
    </Dialog>
  )
}

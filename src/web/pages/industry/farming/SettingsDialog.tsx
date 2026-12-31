import { useState } from 'react'
import { year as yearOf, today } from '~/core/dates.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, Dialog, Field, Fields, Form, NumberInput, Segmented, Switch } from '../../../kit/index.ts'
import type { FarmSettings } from './shared.tsx'

export function SettingsDialog({ settings, onClose }: { settings: FarmSettings; onClose: () => void }) {
  const client = useClient()
  const [s, setS] = useState(settings)
  const set = (change: Partial<FarmSettings>) => setS({ ...s, ...change })
  const save = api.industry.farmSaveSettings.useMutation({ success: 'Einstellungen gespeichert', onSuccess: onClose })
  return (
    <Dialog open title="Einstellungen für den Betrieb" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="farm-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="farm-settings" onSubmit={() => save.mutate({ clientId: client.id, settings: s })} className="grid gap-5">
        <Field label="Umsatzsteuer">
          <div><Segmented label="Umsatzsteuer" value={s.vat} onChange={(vat) => set({ vat, optionYear: vat === 'regular' ? (s.optionYear ?? yearOf(today())) : null })} items={[{ value: 'flat', label: 'Durchschnittssätze' }, { value: 'regular', label: 'Regelbesteuerung' }]} /></div>
        </Field>
        <Fields>
          {s.vat === 'regular' && <Field label="Regelbesteuerung seit" hint="Kalenderjahr, bindet fünf Jahre (§ 24 Abs. 4 UStG)"><NumberInput digits={0} value={s.optionYear} onChange={(optionYear) => set({ optionYear })} /></Field>}
          <Field label="Verkäufe an Verbraucher in %" hint="Für den Vergleich der beiden Verfahren"><NumberInput digits={0} value={s.consumers} onChange={(n) => set({ consumers: n ?? 0 })} /></Field>
        </Fields>
        <div className="grid gap-1">
          <Switch label="Feldinventar und stehende Ernte bewerten" hint="Aus: Verzicht für den ganzen Betrieb (R 14 Abs. 3 EStR). Nach einer Bewertung geht der Verzicht nicht mehr." checked={s.fieldStock === 'valued'} onChange={(on) => set({ fieldStock: on ? 'valued' : 'waived' })} />
          <Switch label="Das Finanzamt hat zur Buchführung aufgefordert" hint="Dann sind Durchschnittssätze nach § 13a EStG ausgeschlossen, und ein Anbauverzeichnis ist Pflicht (§§ 141, 142 AO)." checked={s.books} onChange={(books) => set({ books })} />
          <Switch label="Antrag auf eine andere Gewinnermittlung gestellt" hint="Bindet vier Wirtschaftsjahre (§ 13a Abs. 2 EStG)." checked={s.optedOut} onChange={(optedOut) => set({ optedOut })} />
        </div>
      </Form>
    </Dialog>
  )
}

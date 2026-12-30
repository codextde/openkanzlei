import { useState } from 'react'
import { careTypes } from '~/core/industry/health/care.ts'
import { houses } from '~/core/industry/health/kinds.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch } from '../../../kit/index.ts'
import type { HealthSettings } from './Overview.tsx'

export function SettingsDialog({ settings, onClose }: { settings: HealthSettings; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(settings)
  const set = (change: Partial<HealthSettings>) => setForm({ ...form, ...change })
  const save = api.industry.healthSaveSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const practice = !['pflege', 'apotheke'].includes(form.house)
  return (
    <Dialog
      open title="Art des Betriebs" hint="Davon hängt ab, welche Auswertungen und Berichte erscheinen." onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="health-settings" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="health-settings" onSubmit={() => {
        const { house, small, turnoverBefore, shareBy, care, places, staff, careTurnoverBefore } = form
        save.mutate({ clientId: client.id, house, small, turnoverBefore, shareBy, care, places, staff, careTurnoverBefore })
      }}>
        <Fields>
          <Field label="Betrieb"><Select value={form.house} onChange={(house) => set({ house })} options={houses} /></Field>
          {form.house === 'pflege' && (
            <>
              <Field label="Leistung"><Select value={form.care} onChange={(care) => set({ care })} options={careTypes} /></Field>
              {form.care === 'ambulant'
                ? <Field label="Vollzeitkräfte" hint="Durchschnitt des Vorjahres, Teilzeit umgerechnet"><NumberInput value={form.staff} onChange={(staff) => set({ staff })} /></Field>
                : <Field label="Plätze" hint="Durchschnitt des Vorjahres, sonst aus der Belegung"><NumberInput value={form.places} digits={0} onChange={(places) => set({ places })} /></Field>}
              <Field label="Umsatz im Vorjahr" hint="Nur nötig, wenn das Vorjahr hier nicht gebucht ist. Ohne Investitionskosten."><MoneyInput value={form.careTurnoverBefore} onChange={(careTurnoverBefore) => set({ careTurnoverBefore })} /></Field>
            </>
          )}
          {practice && (
            <>
              <Field label="Gemeinsame Kosten je Behandler"><Select value={form.shareBy} onChange={(shareBy) => set({ shareBy })} options={{ income: 'Nach Einnahmen', percent: 'Nach festen Prozenten' }} /></Field>
              <Field label="Steuerpflichtiger Umsatz im Vorjahr" hint="Nur nötig, wenn das Vorjahr hier nicht gebucht ist."><MoneyInput value={form.turnoverBefore} onChange={(turnoverBefore) => set({ turnoverBefore })} /></Field>
            </>
          )}
        </Fields>
        {practice && <div className="mt-3"><Switch checked={form.small} onChange={(small) => set({ small })} label="Kleinunternehmer nach § 19 UStG" hint="Für die steuerpflichtigen Leistungen der Praxis." /></div>}
      </Form>
    </Dialog>
  )
}

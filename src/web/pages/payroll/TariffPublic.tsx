import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Form, Spinner, Switch } from '../../kit/index.ts'
import { PensionFunds } from './PensionFunds.tsx'
import type { TariffData } from './TariffTables.tsx'

type Settings = Out<'payroll', 'settings'>['settings']

/** What belongs to the agreements of the public service beside the tables. */
export function TariffPublic({ funds }: { funds: TariffData['funds'] }) {
  const client = useClient()
  const { data } = api.payroll.settings.use({ clientId: client.id })
  return data ? <><Loaded key={client.id} settings={data.settings} /><PensionFunds shipped={funds} /></> : <Spinner />
}

function Loaded({ settings }: { settings: Settings }) {
  const client = useClient()
  const off = !useCan('lohn:write')
  const [s, setS] = useState({ yearly: settings.publicPay.yearly, care: settings.publicPay.care })
  const save = api.payroll.saveSettings.useMutation({ success: 'Gespeichert' })
  return (
    <Card title="Öffentlicher Dienst">
      <Form className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, settings: { ...settings, publicPay: { ...settings.publicPay, ...s } } })}>
        <div className="max-w-[720px]">
          <Switch checked={s.yearly} disabled={off} onChange={(yearly) => setS({ ...s, yearly })} label="Jahressonderzahlung im November berechnen" hint="Für alle in einer Tabelle des TVöD, des TV-L oder für Auszubildende. Ein Betrag mit Lohnart 1450 in den Bewegungsdaten geht vor." />
          <Switch checked={s.care} disabled={off} onChange={(care) => setS({ ...s, care })} label="Krankenhaus oder Pflegeeinrichtung" hint="TVöD VKA ab 2026: 90 statt 85 % Jahressonderzahlung bis E 8, S 9 und P 8 (§ 52a BT-B)" />
        </div>
        {!off && <div><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>}
      </Form>
    </Card>
  )
}

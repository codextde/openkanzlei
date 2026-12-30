import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'

type Info = Out<'opos', 'settings'>
type Settings = Info['settings']
type Level = Settings['levels'][number]

export function DunningSettings() {
  const client = useClient()
  const { data } = api.opos.settings.use({ clientId: client.id })
  return data ? <SettingsForm info={data} /> : <Spinner />
}

const percent = (value: number) => `${value.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`

function SettingsForm({ info }: { info: Info }) {
  const client = useClient()
  const may = useCan('bank:write')
  const [s, setS] = useState(info.settings)
  const save = api.opos.saveSettings.useMutation({ success: 'Einstellungen gespeichert.' })
  const change = (part: Partial<Settings>) => setS({ ...s, ...part })
  const setLevel = (index: number, part: Partial<Level>) => change({ levels: s.levels.map((l, i) => (i === index ? { ...l, ...part } : l)) as Settings['levels'] })
  return (
    <Form className="grid gap-4 max-w-[860px]" onSubmit={() => may && save.mutate({ clientId: client.id, settings: s })}>
      <fieldset disabled={!may} className="grid gap-4">
        <Card title="Allgemein">
          <Fields columns={3}>
            <Field label="Zahlungsziel in Tagen" hint="Wenn Rechnung und Kunde keines haben"><NumberInput digits={0} value={s.termDays} onChange={(v) => change({ termDays: v ?? 0 })} /></Field>
            <Field label="Mahnen ab" hint="Kleinere Rückstände bleiben liegen"><MoneyInput value={s.minAmount} onChange={(v) => change({ minAmount: v ?? 0 })} /></Field>
            <Field label="Pauschale von 40 €" hint="Nur von Unternehmen, je Rechnung (§ 288 Abs. 5 BGB)"><Select value={s.flatFeeLevel} onChange={(v) => change({ flatFeeLevel: v })} options={[{ value: 0, label: 'Nicht verlangen' }, { value: 1, label: 'Ab der ersten Mahnung' }, { value: 2, label: 'Ab der zweiten Mahnung' }, { value: 3, label: 'Mit der dritten Mahnung' }]} /></Field>
            <Field label="Zinsen laufen ab" className="sm:col-span-2 lg:col-span-3" hint={s.interestFrom === 'law' ? 'Ein Zahlungsziel, das nur auf der Rechnung steht, setzt noch nicht in Verzug. Bei Unternehmen beginnt er spätestens nach 30 Tagen, bei Verbrauchern mit der ersten Mahnung (§ 286 BGB).' : 'Nur wenn der Zahlungstermin im Vertrag vereinbart ist (§ 286 Abs. 2 Nr. 1 BGB).'}>
              <Select value={s.interestFrom} onChange={(v) => change({ interestFrom: v })} options={[{ value: 'law', label: 'Erster Mahnung, spätestens 30 Tage nach Fälligkeit' }, { value: 'due', label: 'Tag nach der Fälligkeit' }]} />
            </Field>
          </Fields>
          <p className="text-muted mt-3">Basiszinssatz heute {percent(info.baseRate)} (§ 247 BGB). Verzugszins {percent(info.baseRate + 9)} unter Unternehmen, {percent(info.baseRate + 5)} bei Verbrauchern.</p>
        </Card>
        {s.levels.map((l, i) => (
          <Card key={i} title={['Erste Mahnung', 'Zweite Mahnung', 'Dritte Mahnung'][i]}>
            <div className="grid gap-3.5">
              <Fields columns={4}>
                <Field label="Betreff"><TextInput value={l.title} maxLength={60} onChange={(title) => setLevel(i, { title })} /></Field>
                <Field label={i === 0 ? 'Tage nach Fälligkeit' : 'Tage nach letzter Mahnung'}><NumberInput digits={0} value={l.days} onChange={(v) => setLevel(i, { days: v ?? 0 })} /></Field>
                <Field label="Frist zum Zahlen in Tagen"><NumberInput digits={0} value={l.payWithin} onChange={(v) => setLevel(i, { payWithin: v ?? 0 })} /></Field>
                <Field label="Gebühr insgesamt"><MoneyInput value={l.fee} onChange={(v) => setLevel(i, { fee: v ?? 0 })} /></Field>
              </Fields>
              <Field label="Text" hint="{summe} und {frist} werden ausgefüllt. Tabelle, Bankverbindung und Gruß kommen von selbst dazu."><TextArea rows={5} value={l.text} maxLength={3000} onChange={(text) => setLevel(i, { text })} /></Field>
              <Switch checked={l.interest} onChange={(interest) => setLevel(i, { interest })} label="Verzugszinsen berechnen" />
              {i === 0 && l.fee > 0 && <p className="text-sm text-warn">Die Mahnung, die den Verzug erst auslöst, darf nichts kosten.</p>}
              {i > 0 && l.fee > 500 && <p className="text-sm text-warn">Gerichte erkennen meist nur Porto und Material an, rund 2,50 € je Brief.</p>}
            </div>
          </Card>
        ))}
      </fieldset>
      {may && <Button type="submit" look="primary" className="justify-self-start" busy={save.isPending}>Einstellungen speichern</Button>}
    </Form>
  )
}

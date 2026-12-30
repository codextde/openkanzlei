import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Facts, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Switch, TextInput } from '../../kit/index.ts'
import type { TariffData } from './TariffTables.tsx'

type Settings = Out<'payroll', 'settings'>['settings']
type Rate = Settings['publicPay']['rates'][number]
const rateNames = { levy: 'Umlage Arbeitgeber', levyOwn: 'Umlage Mitarbeiter', capital: 'Beitrag Arbeitgeber', capitalOwn: 'Beitrag Mitarbeiter', restructuring: 'Sanierungsgeld' } as const satisfies Partial<Record<keyof Rate, string>>
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} %`

/** What belongs to the agreements of the public service beside the tables. */
export function TariffPublic({ funds }: { funds: TariffData['funds'] }) {
  const client = useClient()
  const { data } = api.payroll.settings.use({ clientId: client.id })
  return data ? <Loaded key={client.id} settings={data.settings} funds={funds} /> : <Spinner />
}

function Loaded({ settings, funds }: { settings: Settings; funds: TariffData['funds'] }) {
  const client = useClient()
  const off = !useCan('lohn:write')
  const [s, setS] = useState(settings.publicPay)
  const save = api.payroll.saveSettings.useMutation({ success: 'Gespeichert' })
  const set = (patch: Partial<typeof s>) => setS({ ...s, ...patch })
  const month = today().slice(0, 7)
  const shipped = funds.find((f) => f.id === s.fund)
  const setRate = (i: number, patch: Partial<Rate>) => set({ rates: s.rates.map((r, n) => (n === i ? { ...r, ...patch } : r)) })
  return (
    <Card title="Öffentlicher Dienst">
      <Form className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, settings: { ...settings, publicPay: s } })}>
        <div className="max-w-[720px]">
          <Switch checked={s.yearly} disabled={off} onChange={(yearly) => set({ yearly })} label="Jahressonderzahlung im November berechnen" hint="Für alle in einer Tabelle des TVöD, des TV-L oder für Auszubildende. Ein Betrag mit Lohnart 1450 in den Bewegungsdaten geht vor." />
          <Switch checked={s.care} disabled={off} onChange={(care) => set({ care })} label="Krankenhaus oder Pflegeeinrichtung" hint="TVöD VKA ab 2026: 90 statt 85 % Jahressonderzahlung bis E 8, S 9 und P 8 (§ 52a BT-B)" />
        </div>
        <Fields columns={3}>
          <Field label="Zusatzversorgung"><Select value={s.fund} disabled={off} onChange={(fund) => set({ fund, ...(fund === 'own' && !s.rates.length ? { rates: [{ from: month, levy: 0, levyOwn: 0, capital: 0, capitalOwn: 0, restructuring: 0 }] } : {}) })} options={{ none: 'Keine', ...Object.fromEntries(funds.map((f) => [f.id, f.name])), own: 'Andere Kasse (ZVK)' }} /></Field>
          {s.fund === 'own' && <Field label="Name der Kasse"><TextInput value={s.fundName} disabled={off} onChange={(fundName) => set({ fundName })} /></Field>}
          {s.fund !== 'none' && <><Field label="Mitglieds- oder Kontonummer"><TextInput value={s.fundMember} disabled={off} onChange={(fundMember) => set({ fundMember })} /></Field><Field label="IBAN der Kasse"><TextInput value={s.fundIban} disabled={off} onChange={(fundIban) => set({ fundIban })} /></Field></>}
          {s.fund === 'own' && <Field label="Pauschal versteuerte Umlage im Monat" hint="Höchstbetrag laut Satzung oder Tarif, üblich sind 89,48 €"><MoneyInput value={s.flatMonth} disabled={off} onChange={(v) => set({ flatMonth: v ?? 0 })} /></Field>}
        </Fields>
        {shipped && <Facts items={shipped.rates.map((r) => [`Ab ${formatMonth(r.from)}`, (['levy', 'levyOwn', 'capital', 'capitalOwn'] as const).filter((k) => r[k]).map((k) => `${rateNames[k]} ${percent(r[k])}`).join(', ')])} />}
        {shipped && <p className="text-sm text-muted">{`Umlage: steuerfrei bis 4 % der Beitragsbemessungsgrenze, dann bis ${formatEuro(shipped.flatMonth)} im Monat pauschal vom Arbeitgeber versteuert, der Rest mit dem Lohn. Quelle: ${shipped.sources.map((x) => x.name).join(', ')}.`}</p>}
        {s.fund === 'own' && (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm text-muted">Die Sätze stehen in der Satzung Ihrer Kasse und werden hier eingetragen, in Prozent des zusatzversorgungspflichtigen Entgelts.</p>
            {s.rates.map((r, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-[110px_repeat(5,1fr)_auto] gap-2 items-end">
                <Field label="Ab Monat"><TextInput value={r.from} placeholder="2026-01" maxLength={7} disabled={off} onChange={(from) => setRate(i, { from })} /></Field>
                {(Object.keys(rateNames) as (keyof typeof rateNames)[]).map((k) => <Field key={k} label={rateNames[k]}><NumberInput digits={3} value={r[k] || null} placeholder="0" disabled={off} onChange={(n) => setRate(i, { [k]: n ?? 0 })} /></Field>)}
                {!off && <Button look="quiet" icon={Trash2} aria-label="Sätze entfernen" onClick={() => set({ rates: s.rates.filter((_, n) => n !== i) })} />}
              </div>
            ))}
            {!off && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ rates: [...s.rates, { ...(s.rates.at(-1) ?? { levy: 0, levyOwn: 0, capital: 0, capitalOwn: 0, restructuring: 0 }), from: '' }] })}>Neue Sätze ab einem Monat</Button></div>}
          </div>
        )}
        {!off && <div><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>}
      </Form>
    </Card>
  )
}

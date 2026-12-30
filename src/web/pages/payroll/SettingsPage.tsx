import { useState } from 'react'
import { useLocation, useSearch } from 'wouter'
import { Plus, Trash2 } from 'lucide-react'
import { isCompanyNumber } from '~/core/payroll/checks.ts'
import { canteenModes } from '~/core/payroll/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, Field, Fields, Form, MoneyInput, NumberInput, Page, Select, Spinner, Switch, Table, Tabs, TextInput } from '../../kit/index.ts'
import { ConstructionCard } from './ConstructionSettings.tsx'
import { TariffTables } from './TariffTables.tsx'
import { WageTypes } from './WageTypes.tsx'

type Data = Out<'payroll', 'settings'>
type Settings = Data['settings']

export default function SettingsPage() {
  const client = useClient()
  const { data } = api.payroll.settings.use({ clientId: client.id })
  const asked = new URLSearchParams(useSearch()).get('ansicht')
  const tab = asked === 'lohnarten' ? 'types' : asked === 'tarif' ? 'tariff' : 'firm'
  const [, navigate] = useLocation()
  return (
    <Page title="Lohn-Einstellungen">
      <Tabs value={tab} onChange={(t) => navigate(t === 'types' ? '/lohn-einstellungen?ansicht=lohnarten' : t === 'tariff' ? '/lohn-einstellungen?ansicht=tarif' : '/lohn-einstellungen')} items={[{ value: 'firm', label: 'Betrieb' }, { value: 'types', label: 'Lohnarten' }, { value: 'tariff', label: 'Tarif' }]} />
      {tab === 'types' ? <WageTypes /> : tab === 'tariff' ? <TariffTables /> : data ? <Firm key={client.id} data={data} /> : <Spinner />}
    </Page>
  )
}

function Firm({ data }: { data: Data }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const [s, setS] = useState<Settings>(data.settings)
  const save = api.payroll.saveSettings.useMutation({ success: 'Gespeichert' })
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch })
  const setMeal = (patch: Partial<Settings['canteen']>) => set({ canteen: { ...s.canteen, ...patch } })
  const setBg = (patch: Partial<Settings['bg']>) => set({ bg: { ...s.bg, ...patch } })
  const off = !mayWrite
  const badNumber = s.companyNumber.length === 8 && !isCompanyNumber(s.companyNumber)
  return (
    <Form className="flex flex-col gap-4 max-w-[960px]" onSubmit={() => save.mutate({ clientId: client.id, settings: s })}>
      <Card title="Arbeitgeber">
        <Fields columns={3}>
          <Field label="Betriebsnummer" error={badNumber ? 'Die Prüfziffer stimmt nicht.' : undefined} hint="Acht Ziffern von der Bundesagentur für Arbeit"><TextInput value={s.companyNumber} maxLength={8} disabled={off} onChange={(companyNumber) => set({ companyNumber })} /></Field>
          <Field label="Zahlstellennummer" hint="Nur für Betriebsrenten, von der ITSG, beginnt mit 106 bis 108"><TextInput value={s.payerNumber} maxLength={8} disabled={off} onChange={(payerNumber) => set({ payerNumber })} /></Field>
          <Field label="Ansprechperson"><TextInput value={s.contact} disabled={off} onChange={(contact) => set({ contact })} /></Field><Field label="Telefon"><TextInput value={s.phone} disabled={off} onChange={(phone) => set({ phone })} /></Field>
          <Field label="Zahltag"><Select value={s.payDay} disabled={off} onChange={(payDay) => set({ payDay })} options={[{ value: 0, label: 'Letzter Bankarbeitstag im Monat' }, ...Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: `${i + 1}. des Folgemonats` }))]} /></Field>
          <Field label="Lohnsteuer-Anmeldung"><Select value={s.taxRhythm} disabled={off} onChange={(taxRhythm) => set({ taxRhythm })} options={{ month: 'Monatlich (über 5.000 € im Vorjahr)', quarter: 'Vierteljährlich (über 1.080 €)', year: 'Jährlich' }} /></Field>
          <Field label="Erster Lohnmonat hier" hint="Frühere Meldungen hat das alte Programm erstellt"><TextInput value={s.since} placeholder="2026-01" maxLength={7} disabled={off} onChange={(since) => set({ since })} /></Field>
        </Fields>
      </Card>
      <Card title="So wird gerechnet">
        <Fields>
          <Field label="Gehalt für einen Teil des Monats"><Select value={s.partial} disabled={off} onChange={(partial) => set({ partial })} options={{ workdays: 'Nach Arbeitstagen', calendar: 'Nach Kalendertagen', thirty: 'Dreißigstel' }} /></Field>
          <Field label="Beitragsnachweis vor der Abrechnung"><Select value={s.contributions} disabled={off} onChange={(contributions) => set({ contributions })} options={{ actual: 'Voraussichtliche Beiträge des Monats', previous: 'Beiträge des Vormonats' }} /></Field>
          <Field label="Lohnsteuer-Jahresausgleich im Dezember"><Select value={s.yearSettlement} disabled={off} onChange={(yearSettlement) => set({ yearSettlement })} options={{ auto: 'Ab zehn Beschäftigten (Pflicht)', always: 'Immer', never: 'Nie' }} /></Field>
        </Fields>
        <div className="mt-3 max-w-[640px]">
          <Switch checked={s.booking} disabled={off} onChange={(booking) => set({ booking })} label="Löhne beim Festschreiben buchen" hint="Je Konto und Kostenstelle, ohne Namen" />
          <Switch checked={s.u1} disabled={off} onChange={(u1) => set({ u1 })} label="Umlage U1" hint="Erstattung bei Krankheit, für Betriebe bis 30 Beschäftigte" />
          <Switch checked={s.insolvency} disabled={off} onChange={(insolvency) => set({ insolvency })} label="Insolvenzgeldumlage" hint="Nicht für öffentliche Arbeitgeber und Privathaushalte" />
          <Switch checked={s.instantReport} disabled={off} onChange={(instantReport) => set({ instantReport })} label="Sofortmeldung bei Eintritt" hint="Pflicht unter anderem für Bau, Gastronomie, Spedition, Gebäudereinigung und Friseure" />
        </div>
      </Card>
      <ConstructionCard value={s.construction} onChange={(construction) => set({ construction })} disabled={off} />
      <Card title="Essen im Betrieb">
        <p className="text-sm text-muted mb-3">Für Lohnart 3040. Die Zahl der Essen tragen Sie in den Bewegungsdaten ein.</p>
        <Fields columns={3}>
          <Field label="Wer verkauft das Essen"><Select value={s.canteen.mode} disabled={off} onChange={(mode) => setMeal({ mode })} options={canteenModes} /></Field>
          <Field label="Preis für Mitarbeiter je Essen"><MoneyInput value={s.canteen.price} disabled={off} onChange={(v) => setMeal({ price: v ?? 0 })} /></Field>
          {s.canteen.mode === 'bought' && <Field label="Einkaufspreis brutto je Essen"><MoneyInput value={s.canteen.cost} disabled={off} onChange={(v) => setMeal({ cost: v ?? 0 })} /></Field>}
          {s.canteen.price > 0 && <Field label="Bezahlung"><Select value={s.canteen.withheld ? 'kept' : 'till'} disabled={off} onChange={(v) => setMeal({ withheld: v === 'kept' })} options={{ kept: 'Wird vom Lohn einbehalten', till: 'An der Kasse' }} /></Field>}
        </Fields>
        {(s.canteen.mode === 'own' || s.canteen.mode === 'bought') && <div className="mt-3 max-w-[640px]"><Switch checked={s.canteen.drinks} disabled={off} onChange={(drinks) => setMeal({ drinks })} label="Getränke sind im Preis enthalten" hint="30 % des Preises zählen dann als Getränke mit 19 % Umsatzsteuer, der Rest mit 7 %" /></div>}
      </Card>
      <Card title="Bankverbindungen für Beiträge und Steuer" flush>
        <Table rows={[...data.insurers.map((k) => ({ ...k, tax: false })), { id: 'tax', name: 'Finanzamt', tax: true }]} rowKey={(k) => k.id} columns={[
          { key: 'name', label: 'Empfänger', sortable: false },
          { key: 'iban', label: 'IBAN', width: 300, sortable: false, render: (k) => {
            const a = k.tax ? s.taxAccount : (s.insurers[k.id] ?? { iban: '', debit: false })
            return <TextInput aria-label={`IBAN ${k.name}`} value={a.iban} disabled={off || a.debit} onChange={(iban) => (k.tax ? set({ taxAccount: { ...a, iban } }) : set({ insurers: { ...s.insurers, [k.id]: { ...a, iban } } }))} />
          } },
          { key: 'debit', label: 'Zahlung', width: 170, sortable: false, render: (k) => {
            const a = k.tax ? s.taxAccount : (s.insurers[k.id] ?? { iban: '', debit: false })
            return <Checkbox label="Lastschrift" checked={a.debit} disabled={off} onChange={(debit) => (k.tax ? set({ taxAccount: { ...a, debit } }) : set({ insurers: { ...s.insurers, [k.id]: { ...a, debit } } }))} />
          } },
          { key: 'u1', label: 'Erstattung U1', width: 130, sortable: false, render: (k) => !k.tax && s.u1 && <NumberInput aria-label={`Erstattungssatz ${k.name}`} digits={0} placeholder="allgemein" value={s.u1Refund[k.id] ?? null} disabled={off} onChange={(n) => set({ u1Refund: Object.fromEntries(Object.entries({ ...s.u1Refund, [k.id]: n }).filter((e): e is [string, number] => e[1] !== null)) })} /> },
        ]} />
      </Card>
      <Card title="Berufsgenossenschaft">
        <Fields columns={3}>
          <Field label="Name"><TextInput value={s.bg.name} disabled={off} onChange={(name) => setBg({ name })} /></Field><Field label="Mitgliedsnummer"><TextInput value={s.bg.member} disabled={off} onChange={(member) => setBg({ member })} /></Field><Field label="PIN für den Lohnnachweis"><TextInput value={s.bg.pin} disabled={off} onChange={(pin) => setBg({ pin })} /></Field>
        </Fields>
        <div className="mt-4 flex flex-col gap-1.5">
          <p className="text-sm font-medium text-muted">Gefahrtarifstellen</p>
          {s.bg.classes.map((c, i) => {
            const change = (patch: Partial<typeof c>) => setBg({ classes: s.bg.classes.map((x, n) => (n === i ? { ...x, ...patch } : x)) })
            return (
              <div key={i} className="grid grid-cols-[90px_1fr_110px_auto] gap-2">
                <TextInput aria-label="Nummer" placeholder="Nummer" value={c.nr} disabled={off} onChange={(nr) => change({ nr })} /><TextInput aria-label="Bezeichnung" placeholder="Bezeichnung" value={c.name} disabled={off} onChange={(name) => change({ name })} />
                <NumberInput aria-label="Gefahrklasse" placeholder="Klasse" value={c.rate || null} disabled={off} onChange={(n) => change({ rate: n ?? 0 })} />{!off && <Button look="quiet" icon={Trash2} aria-label="Tarifstelle entfernen" onClick={() => setBg({ classes: s.bg.classes.filter((_, n) => n !== i) })} />}
              </div>
            )
          })}
          {!off && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => setBg({ classes: [...s.bg.classes, { nr: '', name: '', rate: 0 }] })}>Tarifstelle</Button></div>}
          <p className="text-sm font-medium text-muted mt-3">Höchstjahresarbeitsverdienst</p>
          {(s.bg.caps ?? []).map((c, i, caps) => {
            const change = (patch: Partial<typeof c>) => setBg({ caps: caps.map((x, n) => (n === i ? { ...x, ...patch } : x)) })
            return (
              <div key={i} className="grid grid-cols-[90px_180px_auto] gap-2 justify-start">
                <NumberInput aria-label="Ab Jahr" digits={0} min={2000} max={2100} value={c.year} disabled={off} onChange={(year) => change({ year: year ?? new Date().getFullYear() })} /><MoneyInput aria-label="Höchstjahresarbeitsverdienst" value={c.amount || null} disabled={off} onChange={(amount) => change({ amount: amount ?? 0 })} />
                {!off && <Button look="quiet" icon={Trash2} aria-label="Betrag entfernen" onClick={() => setBg({ caps: caps.filter((_, n) => n !== i) })} />}
              </div>
            )
          })}
          <p className="text-sm text-muted">Steht in der Satzung der Berufsgenossenschaft. Mehr wird je Person und Jahr nicht gemeldet.</p>
          {!off && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => setBg({ caps: [...(s.bg.caps ?? []), { year: new Date().getFullYear(), amount: 0 }] })}>Betrag ab Jahr</Button></div>}
        </div>
      </Card>
      {!data.taxNumber && <Callout tone="warn" actions={<Button size="sm" href="/stammdaten">Stammdaten</Button>}>Die Steuernummer des Mandanten fehlt. Ohne sie geht keine Lohnsteuer-Anmeldung hinaus.</Callout>}
      {mayWrite && <div><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>}
    </Form>
  )
}

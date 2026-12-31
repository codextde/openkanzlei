import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { monthHours } from '~/core/payroll/kinds.ts'
import { allowancesOn, amountAt, fullHours, newPlace, nextStep, payOn, type Place, regroup, stepBreaks, stepName, type Tariff, versionAt } from '~/core/payroll/tariff.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Callout, Card, DateInput, Facts, Field, Fields, MoneyInput, NumberInput, Select, Spinner, Switch } from '../../kit/index.ts'
import { fundLabel } from './PensionFunds.tsx'
import type { FormProps } from './recordFields.tsx'

const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const useTables = () => {
  const client = useClient()
  return api.payroll.tariffs.use({ clientId: client.id }).data
}

/** How somebody is paid: typed in, or by a collective table. */
export function PayFields({ r, set, disabled, from }: FormProps) {
  const data = useTables()
  const tables: Tariff[] = data ? [...data.own, ...data.shipped] : []
  const day = from ?? today()
  const t = tables.find((x) => x.id === r.tariff?.table)
  const pay = t && data ? payOn(t, r, day, data.state) : null
  const kind = pay?.payKind ?? r.payKind
  const amount = pay?.salary ?? r.salary
  const choose = (value: 'salary' | 'hourly' | 'tariff') => {
    if (value !== 'tariff') return set({ tariff: null, payKind: value, salary: amount })
    const first = tables[0]!
    set({ tariff: newPlace(first.id, first.groups[0]!, lowest(first, first.groups[0]!), day) })
  }
  return (
    <>
      <Field label="Vergütung"><Select value={r.tariff ? 'tariff' : r.payKind} onChange={choose} options={{ salary: 'Monatlich', hourly: 'Nach Stunden', ...(tables.length || r.tariff ? { tariff: 'Nach Tariftabelle' } : {}) }} disabled={disabled} /></Field>
      <Field label={kind === 'hourly' ? 'Stundenlohn' : 'Monatsgehalt'} hint={r.tariff ? `Aus der Tabelle, Stand ${formatDate(day)}` : kind === 'hourly' ? `Im Durchschnitt ${formatEuro(Math.round(monthHours(r) * amount))} im Monat` : undefined}>
        <MoneyInput value={amount} onChange={(v) => set({ salary: v ?? 0 })} disabled={disabled || Boolean(r.tariff)} />
      </Field>
    </>
  )
}

const row = (t: Tariff, group: string) => t.versions.at(-1)!.amounts[group] ?? []
export const lowest = (t: Tariff, group: string) => row(t, group).findIndex((a) => a !== null) + 1

/** Group, step, its time and the full weekly hours. */
export function PlaceFields({ t, r, set, disabled, from, state, away = [] }: FormProps & { t: Tariff; state: string }) {
  const place = r.tariff!
  const day = from ?? today()
  const next = nextStep(t, place, stepBreaks(t.agreement, away))
  const full = fullHours(t, place, day, state)
  const change = (patch: Partial<Place>) => set({ tariff: { ...place, ...patch } })
  // Groups B and candidates have a single amount.
  const steps = !t.official || row(t, place.group).length > 1
  return (
    <>
      <Field label={t.official ? 'Besoldungsgruppe' : 'Gruppe'}><Select value={place.group} disabled={disabled} options={t.groups.map((g) => ({ value: g, label: g }))} onChange={(group) => set({ tariff: regroup(t, place, group, day) })} /></Field>
      {steps && <>
        <Field label={t.training ? 'Ausbildungsjahr' : 'Stufe'}><Select value={place.step} disabled={disabled} options={row(t, place.group).flatMap((a, i) => (a === null ? [] : [{ value: i + 1, label: stepName(t, i + 1) }]))} onChange={(step) => change({ step, since: day, next: null, guarantee: 0 })} /></Field>
        <Field label={t.training ? 'In diesem Jahr seit' : 'In dieser Stufe seit'} hint={t.training ? undefined : ['vka', 'bund', 'tvl'].includes(t.agreement ?? '') ? 'Elternzeit und unbezahlter Urlaub danach schieben die nächste Stufe hinaus' : 'Elternzeit und unbezahlter Urlaub zählen nicht mit'}><DateInput value={place.since} disabled={disabled} onChange={(since) => since && change({ since })} /></Field>
        <Field label={t.training ? 'Nächstes Jahr' : 'Nächste Stufe'}><Select value={place.stopped ? 'stopped' : place.next ? 'date' : 'auto'} disabled={disabled} options={{ auto: t.official ? 'Nach der Erfahrungszeit' : 'Nach der Zeit im Tarif', date: 'Früher oder später', stopped: 'Angehalten' }} onChange={(v) => change({ stopped: v === 'stopped', next: v === 'date' ? (next?.place.since ?? day) : null })} /></Field>
        {place.next && <Field label={t.training ? 'Nächstes Jahr ab' : 'Nächste Stufe erreicht am'}><DateInput value={place.next} disabled={disabled} onChange={(d) => d && change({ next: d })} /></Field>}
      </>}
      {t.unit === 'month' && <Field label="Volle Wochenstunden" hint="Nur eintragen, wenn sie von der Tabelle abweichen"><NumberInput value={place.hours} placeholder={full ? hours(full) : 'fehlt'} disabled={disabled} onChange={(n) => change({ hours: n || null })} /></Field>}
    </>
  )
}

export function TariffFields({ r, set, disabled, from, away = [] }: FormProps) {
  const client = useClient()
  const data = useTables()
  const funds = api.payroll.publicPay.use({ clientId: client.id }).data?.funds ?? []
  const place = r.tariff
  if (!place) return null
  if (!data) return <Spinner />
  const tables: Tariff[] = [...data.own, ...data.shipped]
  const t = tables.find((x) => x.id === place.table)
  if (!t) return <Callout tone="bad">Diese Tariftabelle gibt es nicht mehr. Bitte eine andere wählen.</Callout>
  const day = from ?? today()
  const change = (patch: Partial<Place>) => set({ tariff: { ...place, ...patch } })
  const state = r.workState ?? data.state
  const next = nextStep(t, place, stepBreaks(t.agreement, away))
  const full = fullHours(t, place, day, state)
  const amount = amountAt(t, place, day)
  const pay = payOn(t, r, day, data.state)
  const end = versionAt(t, day)?.to
  const last = t.versions.at(-1)!
  const later = t.versions.find((v) => v.from > day)
  const unit = t.unit === 'hour' ? 'Stunde' : 'Monat'
  return (
    <Card title="Einstufung" actions={t.source && <a className="text-sm text-accent hover:underline" href={t.source.url} target="_blank" rel="noreferrer">Quelle</a>}>
      <Fields columns={3}>
        <Field label="Tabelle"><Select value={place.table} disabled={disabled} options={tables.map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => {
          const to = tables.find((x) => x.id === id)!
          const group = to.groups.includes(place.group) ? place.group : to.groups[0]!
          change({ ...newPlace(id, group, row(to, group)[place.step - 1] == null ? lowest(to, group) : place.step, day), fund: place.fund, extraLevy: place.extraLevy })
        }} /></Field>
        <PlaceFields t={t} r={r} set={set} disabled={disabled} from={from} state={state} away={away} />
        {(place.guarantee > 0 || last.guarantee) && <Field label="Garantiebetrag" hint="Bei voller Arbeitszeit, bis zur nächsten Stufe"><MoneyInput value={place.guarantee || null} disabled={disabled} onChange={(v) => change({ guarantee: v ?? 0 })} /></Field>}
      </Fields>
      {funds.length > 1 && <div className="mt-4 max-w-[420px]"><Field label="Zusatzversorgung" hint="Ein Wechsel gilt ab dem Tag, zu dem Sie die Änderung speichern"><Select value={place.fund === true ? funds[0]!.id : place.fund || 'none'} disabled={disabled} onChange={(v) => change({ fund: v === 'none' ? false : v })} options={[...funds.map((f) => ({ value: f.id, label: fundLabel(f) })), { value: 'none', label: 'Nicht versichert' }]} /></Field></div>}
      {funds.length > 0 && <div className="mt-2 max-w-[640px]">{funds.length === 1 && <Switch checked={Boolean(place.fund)} disabled={disabled} onChange={(v) => change({ fund: v })} label="Zusatzversorgung" hint={`Pflichtversichert bei: ${funds[0]!.name}`} />}{place.fund && !t.training && <Switch checked={place.extraLevy} disabled={disabled} onChange={(v) => change({ extraLevy: v })} label="Zusätzliche Umlage seit 2001" hint="9 % über dem Grenzbetrag, wenn sie schon im Dezember 2001 gezahlt wurde (§ 82 Abs. 2 VBLS)" />}</div>}
      <div className="mt-4 pt-3 border-t border-line">
        <Facts columns={2} items={[
          [`Tabellenentgelt je ${unit}`, amount === null ? 'In dieser Zeit noch keine Tabelle' : formatEuro(amount)],
          ...(pay && t.unit === 'month' && full && pay.salary !== amount ? [[`Für ${hours(r.week.reduce((n, h) => n + h, 0))} von ${hours(full)} Stunden`, formatEuro(pay.salary)] as [string, string]] : []),
          ...allowancesOn(t, r, day, data.state).map((a): [string, string] => [a.name, formatEuro(a.amount)]),
          [t.training ? 'Nächstes Jahr' : 'Nächste Stufe', next ? `${stepName(t, next.place.step)} ab ${formatDate(next.from)}` : place.stopped ? 'Angehalten' : 'Keine mehr'],
          ...(later ? [['Neue Beträge', `ab ${formatDate(later.from)}`] as [string, string]] : []),
        ]} />
      </div>
      {t.unit === 'month' && !full && <Callout tone="warn">Für dieses Bundesland ist keine volle Wochenarbeitszeit hinterlegt. Bitte eintragen.</Callout>}
      {end && !later && <p className="mt-3 text-sm text-muted">{`Vereinbart bis ${formatDate(end)}. Danach rechnet das Programm mit diesen Beträgen weiter und weist darauf hin.`}</p>}
      {t.note && <p className="mt-3 text-sm text-muted">{t.note}</p>}
    </Card>
  )
}

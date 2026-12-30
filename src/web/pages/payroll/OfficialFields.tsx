import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { weekHours } from '~/core/payroll/kinds.ts'
import { careers, isCandidate, lawTariff, lawVersion, needsRegion, newOfficial, type Official, officialParts, type OfficialLaw } from '~/core/payroll/official.ts'
import { amountAt, fullHours, newPlace, nextStep, payOn, stepName, type Tariff } from '~/core/payroll/tariff.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Callout, Card, Facts, Field, Fields, MoneyInput, NumberInput, Select, Spinner, Switch, TextInput } from '../../kit/index.ts'
import { InsurerInput } from './parts.tsx'
import type { FormProps } from './recordFields.tsx'
import { lowest, PlaceFields } from './TariffFields.tsx'

const useLaws = () => {
  const client = useClient()
  const laws = api.payroll.officials.use({ clientId: client.id }).data
  const own = api.payroll.tariffs.use({ clientId: client.id }).data?.own
  return laws && own ? { ...laws, own: own as Tariff[] } : null
}
const tableOf = (data: NonNullable<ReturnType<typeof useLaws>>, id: string | undefined): { law?: OfficialLaw; t?: Tariff } => {
  const law = data.laws.find((l) => l.id === id)
  return law ? { law, t: lawTariff(law) } : { t: data.own.find((t) => t.id === id) }
}
const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** The table, or the amount for states without one. */
export function OfficialPay({ r, set, disabled, from }: FormProps) {
  const data = useLaws()
  if (!data) return <Spinner />
  const day = from ?? today()
  const { t } = tableOf(data, r.tariff?.table)
  const pay = t ? payOn(t, r, day, data.state) : null
  const choose = (id: string) => {
    const to = tableOf(data, id).t
    if (!to) return set({ tariff: null, salary: pay?.salary ?? r.salary })
    const group = to.groups.includes(r.tariff?.group ?? '') ? r.tariff!.group : to.groups.find((g) => g.startsWith('A 9')) ?? to.groups[0]!
    set({ tariff: { ...newPlace(id, group, lowest(to, group), day), fund: false }, payKind: 'salary' })
  }
  const options = [{ value: '', label: 'Ohne Tabelle, von Hand' }, ...data.laws.map((l) => ({ value: l.id, label: l.name })), ...data.own.map((x) => ({ value: x.id, label: x.name }))]
  return (
    <>
      <Field label="Besoldungstabelle" hint={r.tariff ? undefined : `Vorgeschlagen für ${data.laws.find((l) => l.state === data.state)?.name ?? 'dieses Land: eigene Tabelle'}`}><Select value={r.tariff?.table ?? ''} disabled={disabled} options={options} onChange={choose} /></Field>
      <Field label="Grundgehalt" hint={r.tariff ? `Aus der Tabelle, Stand ${formatDate(day)}` : undefined}><MoneyInput value={pay?.salary ?? r.salary} onChange={(v) => set({ salary: v ?? 0 })} disabled={disabled || Boolean(r.tariff)} /></Field>
    </>
  )
}

export function OfficialFields(p: FormProps) {
  const { r, set, disabled, from } = p
  const data = useLaws()
  if (!data) return <Spinner />
  const o = r.official ?? newOfficial()
  const change = (patch: Partial<Official>) => set({ official: { ...o, ...patch } })
  const place = r.tariff
  const { law, t } = tableOf(data, place?.table)
  if (!place || !t) return <p className="text-sm text-muted">Ohne Tabelle rechnet das Programm nur mit dem Grundgehalt. Familienzuschlag und Zulagen tragen Sie als laufende Bezüge ein (Lohnart 1475).</p>
  const day = from ?? today()
  const state = r.workState ?? data.state
  const v = law && (lawVersion(law, day) ?? law.versions[0]!)
  const full = fullHours(t, place, day, state)
  const share = full ? weekHours(r) / full : 1
  const pay = payOn(t, r, day, data.state)?.salary ?? 0
  const parts = law ? officialParts(law, o, place, day, share) : []
  const next = nextStep(t, place)
  const later = t.versions.find((x) => x.from > day)
  const posts = v?.posts.filter((x) => x.group === place.group) ?? []
  const candidate = isCandidate(place.group)
  return (
    <Card title="Besoldung" actions={law && <a className="text-sm text-accent hover:underline" href={law.sources[0]!.url} target="_blank" rel="noreferrer">{law.law}</a>}>
      <Fields columns={3}>
        <PlaceFields {...p} t={t} state={state} />
        {!candidate && <Field label="Laufbahn" hint="Nach dem Einstiegsamt"><Select value={o.career} disabled={disabled} options={careers} onChange={(career) => change({ career })} /></Field>}
        {posts.length > 0 && <Field label="Amtszulage" hint="Nach der Fußnote zum Amt in der Besoldungsordnung"><Select value={posts.some((x) => x.id === o.post) ? o.post! : ''} disabled={disabled} options={[{ value: '', label: 'Keine' }, ...posts.map((x) => ({ value: x.id, label: `Fußnote ${x.note}: ${formatEuro(x.amount)}` }))]} onChange={(id) => change({ post: id || null })} /></Field>}
        {law && <>
          <Field label="Familienstand"><Select value={o.partner} disabled={disabled} options={{ none: 'Nicht verheiratet', full: 'Verheiratet oder verpartnert', half: 'Ehegatte auch im öffentlichen Dienst' }} onChange={(partner) => change({ partner })} /></Field>
          <Field label="Kinder mit Zuschlag hier" hint="Nur wer das Kindergeld bekommt"><NumberInput digits={0} min={0} max={15} value={o.children} disabled={disabled} onChange={(n) => change({ children: n ?? 0 })} /></Field>
          <Field label="Ältere Kinder ohne Zuschlag hier" hint="Zählen nur für die Reihenfolge"><NumberInput digits={0} min={0} max={15} value={o.before} disabled={disabled} onChange={(n) => change({ before: n ?? 0 })} /></Field>
          {law.regions && <Field label={`${law.regions} der Wohnung`} hint={v && needsRegion(v) ? 'Nach § 12 WoGG und der Wohngeldverordnung' : 'Zählt ab 2027 nicht mehr'}><Select value={o.region ? String(o.region) : ''} disabled={disabled} options={[{ value: '', label: 'Fehlt' }, ...romans.map((x, i) => ({ value: String(i + 1), label: x }))]} onChange={(x) => change({ region: x ? Number(x) : null })} /></Field>}
          {o.capacity && <Field label="Volle Dienstjahre" hint={law.capacity?.perFiveYears ? 'Erhöhen den Zuschlag' : 'Zählen in diesem Land nicht für den Zuschlag'}><NumberInput digits={0} min={0} max={60} value={o.capacity.years} disabled={disabled} onChange={(n) => change({ capacity: { years: n ?? 0 } })} /></Field>}
        </>}
      </Fields>
      {law && (
        <div className="mt-2 max-w-[640px]">
          {!candidate && <Switch checked={o.structural} disabled={disabled} onChange={(structural) => change({ structural })} label="Strukturzulage oder allgemeine Stellenzulage" hint="Nach Laufbahn und Besoldungsgruppe, wo das Gesetz sie nennt" />}
          <Switch checked={o.uncut} disabled={disabled} onChange={(uncut) => change({ uncut })} label="Familienzuschlag trotz Teilzeit ungekürzt" hint="Beide Eltern im öffentlichen Dienst, zusammen mindestens eine volle Stelle" />
          {!candidate && <Switch checked={o.capacity !== null} disabled={disabled} onChange={(on) => change({ capacity: on ? { years: 0 } : null })} label="Begrenzt dienstfähig" hint="Die Wochenstunden unten stehen dann für die verbliebene Dienstfähigkeit (§ 27 BeamtStG)" />}
        </div>
      )}
      <div className="mt-4 pt-3 border-t border-line">
        <Facts columns={2} items={[
          ['Grundgehalt der Tabelle', amountAt(t, place, day) === null ? 'In dieser Zeit noch keine Tabelle' : formatEuro(amountAt(t, place, day)!)],
          ...(full && share < 1 ? [[`Für ${hours(weekHours(r))} von ${hours(full)} Stunden`, formatEuro(pay)] as [string, string]] : []),
          ...parts.map((x): [string, string] => [x.name, formatEuro(x.amount)]),
          ...(parts.length ? [['Zusammen im Monat', formatEuro(parts.reduce((n, x) => n + x.amount, pay))] as [string, string]] : []),
          ...(law?.bonus ? [['Dazu', `${law.bonus.name} (${law.bonus.rule})`] as [string, string]] : []),
          ['Nächste Stufe', next ? `${stepName(t, next.place.step)} ab ${formatDate(next.from)}` : place.stopped ? 'Angehalten' : 'Keine mehr'],
          ...(later ? [['Neue Beträge', `ab ${formatDate(later.from)}${later.pending ? ', unter Vorbehalt' : ''}`] as [string, string]] : []),
        ]} />
      </div>
      {!full && <Callout tone="warn">Die volle Wochenarbeitszeit fehlt. Bitte eintragen.</Callout>}
      {law?.notes.map((n) => <p key={n} className="mt-3 text-sm text-muted">{n}</p>)}
    </Card>
  )
}

/** Insurance of an official, for the wage tax and the certificate only. */
export function OfficialSocial({ r, set, disabled }: FormProps) {
  const o = r.official ?? newOfficial()
  const change = (patch: Partial<Official>) => set({ official: { ...o, ...patch } })
  const voluntary = o.health === 'voluntary'
  return (
    <>
      <p className="text-sm text-muted">Beamte sind versicherungsfrei. Es gibt keine Beiträge und keine Meldungen; diese Angaben zählen für die Lohnsteuer und die Lohnsteuerbescheinigung.</p>
      <Fields columns={3}>
        <Field label="Krankenversicherung"><Select value={o.health} disabled={disabled} options={{ private: 'Beihilfe und private Versicherung', voluntary: 'Freiwillig gesetzlich versichert' }} onChange={(health) => change({ health })} /></Field>
        {voluntary && <Field label="Krankenkasse"><InsurerInput value={r.insurer} onChange={(insurer) => set({ insurer })} /></Field>}
        <Field label={voluntary ? 'Eigener Beitrag zur Krankenkasse im Monat' : 'Private Krankenversicherung im Monat'} hint={voluntary ? 'Zählt nur bei einer Pfändung' : 'Basisbeitrag laut ELStAM oder Bescheinigung'}><MoneyInput value={r.privateHealth} disabled={disabled} onChange={(n) => set({ privateHealth: n ?? 0 })} /></Field>
        <Field label={voluntary ? 'Eigener Beitrag zur Pflegekasse im Monat' : 'Private Pflegeversicherung im Monat'}><MoneyInput value={r.privateCare} disabled={disabled} onChange={(n) => set({ privateCare: n ?? 0 })} /></Field>
        <Field label="Pauschale Beihilfe im Monat" hint="Zuschuss statt der individuellen Beihilfe, steuerfrei. Nur wo das Land ihn zahlt"><MoneyInput value={o.aid} disabled={disabled} onChange={(n) => change({ aid: n ?? 0 })} /></Field>
        <Field label="Versorgungsumlage im Monat" hint="Leer: nach dem Satz in den Lohn-Einstellungen"><MoneyInput value={o.levy} disabled={disabled} onChange={(n) => change({ levy: n })} /></Field>
        <Field label="Versicherungsnummer" hint="Für eine Nachversicherung beim Ausscheiden"><TextInput value={r.svNumber} disabled={disabled} onChange={(x) => set({ svNumber: x || null })} /></Field>
      </Fields>
    </>
  )
}

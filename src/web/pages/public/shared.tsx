import { Landmark, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useSearchParams } from 'wouter'
import { today } from '~/core/dates.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Combobox, Dialog, Empty, Field, Fields, Form, Output, Page, Select, Spinner, Tabs, TextInput } from '../../kit/index.ts'

export type Info = Extract<Out<'public', 'info'>, { ready: true }>
export interface TownScope {
  clientId: number
  year: number
  /** Last day of the period in the bar on top. */
  to: string
  /** Today, or the last day of a year that is over. */
  day: string
  info: Info
}
export function useYear(): Omit<TownScope, 'info'> {
  const client = useClient()
  const { year, to } = usePeriod()
  const now = today()
  return { clientId: client.id, year: Number(year.start.slice(0, 4)), to, day: now < year.start ? year.start : now > year.end ? year.end : now }
}

/** On New Year's Day the books need the new year, whether or not its budget is adopted. */
export function NewYear() {
  const client = useClient()
  const period = usePeriod()
  const mayAdd = useCan('rewe:write')
  const add = api.clients.addYear.useMutation({ success: 'Angelegt', onSuccess: ({ id }) => period.set({ yearId: id }) })
  const last = client.fiscalYears[0]!.end
  if (last >= today()) return null
  return (
    <Callout tone="warn" title={`Das Haushaltsjahr ${Number(last.slice(0, 4)) + 1} ist noch nicht angelegt`} actions={mayAdd && <Button icon={Plus} busy={add.isPending} onClick={() => add.mutate({ clientId: client.id })}>Jahr anlegen</Button>}>
      Vorher lässt sich im neuen Jahr nichts anordnen, veranlagen oder buchen. Einen beschlossenen Haushalt brauchen Sie dafür nicht.
    </Callout>
  )
}

/** A page of the municipality with its tabs; the chosen one stays in the address. */
export function TownPage<T extends string>({ title, tabs, children, hint, actions }: { title: string; hint?: ReactNode; tabs: { value: T; label: string; count?: number }[]; children: (tab: T, scope: TownScope) => ReactNode; actions?: (tab: T, scope: TownScope) => ReactNode }) {
  const scope = useYear()
  const { data: info } = api.public.info.use({ clientId: scope.clientId })
  const [params, setParams] = useSearchParams()
  const wanted = params.get('ansicht') as T | null
  const tab = tabs.some((t) => t.value === wanted) ? wanted! : tabs[0]!.value
  if (!info) return <Page title={title}><Spinner /></Page>
  if (!info.ready) return <Page title={title}><Empty icon={Landmark} title="Die Gemeinde ist noch nicht eingerichtet" action={<Button look="primary" href="/kommunal">Kontenrahmen einrichten</Button>}>Zuerst kommt der Kontenrahmen des Landes, danach Produkte und Eröffnungsbilanz.</Empty></Page>
  const full = { ...scope, info }
  return (
    <Page title={title} hint={hint ?? `Haushaltsjahr ${scope.year}`} actions={actions?.(tab, full)}>
      <NewYear />
      <Tabs value={tab} onChange={(ansicht) => setParams({ ansicht }, { replace: true })} items={tabs} />
      {children(tab, full)}
    </Page>
  )
}

/** Question with a few fields; Enter saves. */
export function FormDialog({ title, hint, action, busy, disabled, onSubmit, onClose, children, size, danger }: { title: ReactNode; hint?: ReactNode; action: string; busy?: boolean; disabled?: boolean; onSubmit: () => void; onClose: () => void; children: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; danger?: boolean }) {
  return (
    <Dialog open title={title} hint={hint} size={size} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look={danger ? 'danger' : 'primary'} type="submit" form="town-form" busy={busy} disabled={disabled}>{action}</Button></>}>
      <Form id="town-form" className="flex flex-col gap-4" onSubmit={onSubmit}>{children}</Form>
    </Dialog>
  )
}

export const ProductInput = ({ info, value, onChange, areas }: { info: Info; value: string; onChange: (nr: string) => void; /** Also whole product areas, for reports. */ areas?: boolean }) => (
  <Combobox value={value} onChange={onChange} placeholder={areas ? 'Ganze Gemeinde' : 'Nummer oder Name'} options={[...(areas ? info.areas.filter((a) => info.products.some((p) => p.area === a.nr)).map((a) => ({ value: a.nr, label: a.name, note: 'Produktbereich' })) : []), ...info.products.filter((p) => p.active || p.nr === value).map((p) => ({ value: p.nr, label: p.name }))]} />
)
export const MeasureInput = ({ info, value, onChange }: { info: Info; value: string; onChange: (nr: string) => void }) => <Combobox value={value} onChange={onChange} placeholder="Keine" options={info.measures.map((m) => ({ value: m.nr, label: m.name }))} />

export const Reference = ({ nr }: { nr: string }) => <span className="tabular-nums whitespace-nowrap">{formatReference(nr)}</span>

export interface PersonValue {
  partnerId: number | null
  person: { name: string; street: string | null; zip: string | null; city: string | null; iban: string | null; email: string | null } | null
}
/** Picks somebody known, or takes name and address of somebody new. */
export function PersonInput({ value, onChange, withIban, label = 'Person' }: { value: PersonValue; onChange: (value: PersonValue) => void; withIban?: boolean; label?: string }) {
  const { clientId } = useYear()
  const { data: people = [] } = api.public.people.use({ clientId })
  const [typed, setTyped] = useState('')
  const person = value.person
  // Names are what people search; only namesakes need the number behind them.
  const nameOf = (p: (typeof people)[number]) => (people.some((o) => o.name === p.name && o.id !== p.id) ? `${p.name} (${p.id})` : p.name)
  const chosen = people.find((p) => p.id === value.partnerId)
  const set = (change: Partial<NonNullable<PersonValue['person']>>) => onChange({ partnerId: null, person: { name: '', street: null, zip: null, city: null, iban: null, email: null, ...person, ...change } })
  if (person) return (
    <>
      <Field label={label === 'Person' ? 'Name' : label} hint={<button type="button" className="text-accent" onClick={() => onChange({ partnerId: null, person: null })}>Doch jemanden aus der Liste wählen</button>}><TextInput value={person.name} onChange={(name) => set({ name })} /></Field>
      <Fields columns={3}>
        <Field label="Straße"><TextInput value={person.street} onChange={(street) => set({ street })} /></Field>
        <Field label="Postleitzahl"><TextInput value={person.zip} onChange={(zip) => set({ zip })} /></Field>
        <Field label="Ort"><TextInput value={person.city} onChange={(city) => set({ city })} /></Field>
      </Fields>
      {withIban && <Field label="IBAN"><TextInput value={person.iban} onChange={(iban) => set({ iban })} /></Field>}
    </>
  )
  return (
    <Field label={label} hint={<button type="button" className="text-accent" onClick={() => set({ name: typed })}>Neue Person anlegen</button>}>
      <Combobox value={chosen ? nameOf(chosen) : typed} onChange={(name) => { setTyped(name); onChange({ partnerId: people.find((p) => nameOf(p) === name)?.id ?? null, person: null }) }} placeholder="Name suchen" options={people.map((p) => ({ value: nameOf(p), label: nameOf(p), note: [p.street, p.city].filter(Boolean).join(', ') }))} />
    </Field>
  )
}

export const noAddress = { name: '', street: '', zip: '', city: '' }
/** Name and address of a court, a bank or whoever gets a letter. */
export const AddressFields = ({ label, value, onChange }: { label: string; value: typeof noAddress; onChange: (value: typeof noAddress) => void }) => (
  <Fields>
    <Field label={label}><TextInput value={value.name} onChange={(name) => onChange({ ...value, name })} /></Field>
    <Field label="Straße"><TextInput value={value.street} onChange={(street) => onChange({ ...value, street })} /></Field>
    <Field label="Postleitzahl"><TextInput value={value.zip} onChange={(zip) => onChange({ ...value, zip })} /></Field>
    <Field label="Ort"><TextInput value={value.city} onChange={(city) => onChange({ ...value, city })} /></Field>
  </Fields>
)

/** The same report as PDF and as workbook. */
export function Export({ kind, params = {} }: { kind: string; params?: Record<string, string | number> }) {
  const { clientId, year } = useYear()
  const url = (format: string) => `/api/public/${clientId}/statement?${new URLSearchParams({ kind, year: String(year), ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), format })}`
  return <Output files={[{ label: 'PDF', href: url('pdf') }, { label: 'Excel', href: url('xlsx') }]} />
}

export const orderStates = { draft: <Badge>Entwurf</Badge>, determined: <Badge tone="warn">Festgestellt</Badge>, approved: <Badge tone="good">Angeordnet</Badge>, cancelled: <Badge>Aufgehoben</Badge> }
export const budgetStates = { draft: 'Entwurf', adopted: 'Beschlossen', published: 'Bekannt gemacht' }
export const requestStates = { requested: <Badge tone="warn">Beantragt</Badge>, approved: <Badge tone="good">Bewilligt</Badge>, refused: <Badge>Abgelehnt</Badge>, lifted: <Badge>Aufgehoben</Badge> }

export const hasRole = (info: Info, role: 'order' | 'cash'): boolean => info.role === role

/** Why the buttons of the cash office are missing for everybody else. */
export const CashOnly = ({ info }: { info: Info }) => (hasRole(info, 'cash') ? null : <Callout title="Nur zum Ansehen">Zahlungen bucht nur die Kasse. Wer dort arbeitet, legen Sie unter Gemeinde, Zuständigkeiten fest.</Callout>)
export const LiquidInput = ({ info, value, onChange }: { info: Info; value: string; onChange: (account: string) => void }) => <Select value={value} onChange={(account) => onChange(account ?? value)} options={info.liquid.map((l) => ({ value: l.nr, label: `${l.nr} ${l.name}` }))} />

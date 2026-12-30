import { CheckCircle2, Landmark, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, Empty, Field, Page, Select, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { useSearchParams } from 'wouter'
import { Activities } from './Activities.tsx'
import { Officers } from './Officers.tsx'
import { ProductDialog, Products } from './Products.tsx'
import { Settings } from './Settings.tsx'
import { OwnFrame } from './OwnFrame.tsx'
import { budgetStates, NewYear, type TownScope, useYear } from './shared.tsx'
import { TownVat } from './TownVat.tsx'

type Tab = 'uebersicht' | 'produkte' | 'zustaendig' | 'steuern' | 'umsatzsteuer' | 'einstellungen' | 'rahmen'

export default function Overview() {
  const scope = useYear()
  const { data: info } = api.public.info.use({ clientId: scope.clientId })
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const mayWrite = useCan('rewe:write')
  const tab = (params.get('ansicht') ?? 'uebersicht') as Tab
  if (!info) return <Page title="Gemeinde"><Spinner /></Page>
  if (!info.ready) return <Page title="Gemeinde" narrow><SetUp clientId={scope.clientId} info={info} /><OwnFrame clientId={scope.clientId} /></Page>
  const full: TownScope = { ...scope, info }
  return (
    <Page title="Gemeinde" hint={`${info.system}, ${info.stateName}`} actions={tab === 'produkte' && mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Produkt anlegen</Button>}>
      <NewYear />
      <Tabs<Tab> value={tab} onChange={(ansicht) => setParams({ ansicht }, { replace: true })} items={[{ value: 'uebersicht', label: 'Übersicht' }, { value: 'produkte', label: 'Produkte', count: info.products.length }, { value: 'zustaendig', label: 'Zuständigkeiten' }, { value: 'steuern', label: 'Betriebe und Steuern' }, { value: 'umsatzsteuer', label: 'Umsatzsteuer' }, { value: 'einstellungen', label: 'Einstellungen' }, ...(info.own ? [{ value: 'rahmen' as const, label: 'Eigener Rahmen' }] : [])]} />
      {tab === 'uebersicht' && <Desk {...full} />}
      {tab === 'produkte' && <Products {...full} />}
      {tab === 'zustaendig' && <Officers {...full} />}
      {tab === 'steuern' && <Activities {...full} />}
      {tab === 'umsatzsteuer' && <TownVat {...full} />}
      {tab === 'einstellungen' && <Settings {...full} />}
      {tab === 'rahmen' && <OwnFrame clientId={scope.clientId} />}
      {adding && <ProductDialog scope={full} onClose={() => setAdding(false)} />}
    </Page>
  )
}

function SetUp({ clientId, info }: { clientId: number; info: Extract<Out<'public', 'info'>, { ready: false }> }) {
  const mayCommit = useCan('rewe:commit')
  const known = info.available.some((a) => a.state === info.state)
  const [state, setState] = useState(known ? info.state : null)
  const setUp = api.public.setUp.useMutation({ success: 'Kontenrahmen eingerichtet' })
  const names = info.available.map((a) => a.name).join(', ')
  return (
    <Card title="Kontenrahmen einrichten">
      <div className="flex flex-col gap-4">
        <p>Die Gemeinde bekommt den kommunalen Kontenrahmen ihres Landes mit Ergebnis-, Finanz- und Bilanzkonten. Die kaufmännischen Konten werden ausgeblendet. Das geht nur vor der ersten Buchung.</p>
        {!known && <Callout tone="warn" title={info.state ? 'Das Land dieses Mandanten ist nicht dabei' : 'Beim Mandanten ist kein Land eingetragen'}>{info.reason ?? 'Kontenrahmen, Muster und Fristen weichen von Land zu Land ab.'} Mitgeliefert sind {names}. Für jedes andere Land laden Sie Kontenrahmen und Formulare unten selbst.</Callout>}
        <Field label="Land"><Select value={state} onChange={(v) => setState(v ?? state)} options={info.available.map((a) => ({ value: a.state, label: a.name }))} /></Field>
        <div><Button look="primary" icon={Landmark} disabled={!mayCommit || !state} busy={setUp.isPending} onClick={() => state && setUp.mutate({ clientId, state })}>Einrichten</Button></div>
        {!mayCommit && <p className="text-muted text-sm">Dafür brauchen Sie im Rechnungswesen das Recht zum Festschreiben.</p>}
      </div>
    </Card>
  )
}

interface Task {
  key: string
  text: string
  href: string
}
function Desk({ clientId, year, info }: TownScope) {
  const { data } = api.public.overview.use({ clientId, year })
  if (!data) return <Spinner />
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const at = (page: string) => `/${page}`
  const tasks: (Task | false)[] = [
    data.products === 0 && { key: 'products', text: 'Produkte anlegen, zu denen Haushalt und Buchungen gehören', href: at('kommunal?ansicht=produkte') },
    (!data.officers.order || data.officers.cash < 2) && { key: 'officers', text: 'Zuständigkeiten vergeben: jemand ordnet an, zwei Personen führen die Kasse', href: at('kommunal?ansicht=zustaendig') },
    !data.budget && { key: 'budget', text: `Haushalt ${year} aufstellen`, href: at('haushalt') },
    data.orders.draft > 0 && { key: 'draft', text: `${count(data.orders.draft, 'Anordnung', 'Anordnungen')} feststellen`, href: at('gemeindekasse') },
    data.orders.determined > 0 && { key: 'determined', text: `${count(data.orders.determined, 'Anordnung', 'Anordnungen')} anordnen`, href: at('gemeindekasse') },
    data.changes > 0 && { key: 'changes', text: `Über ${count(data.changes, 'Änderung', 'Änderungen')} am Haushalt entscheiden`, href: at('haushalt?ansicht=aenderungen') },
    data.levyRuns > 0 && { key: 'levies', text: `${count(data.levyRuns, 'Bescheidlauf', 'Bescheidläufe')} freigeben`, href: at('abgaben?ansicht=laeufe') },
    data.reliefs > 0 && { key: 'reliefs', text: `Über ${count(data.reliefs, 'Antrag', 'Anträge')} auf Stundung oder Erlass entscheiden`, href: at('gemeindekasse?ansicht=stundung') },
    data.paymentRuns > 0 && { key: 'runs', text: `${count(data.paymentRuns, 'Zahlungslauf', 'Zahlungsläufe')} freigeben`, href: at('gemeindekasse?ansicht=ausgang') },
    data.unclear > 0 && { key: 'unclear', text: `${count(data.unclear, 'Zahlung', 'Zahlungen')} zuordnen`, href: at('gemeindekasse?ansicht=eingang') },
  ]
  const open = tasks.filter((t): t is Task => Boolean(t))
  return (
    <>
      <Stats>
        <Stat label={`Haushalt ${year}`} value={data.budget ? budgetStates[data.budget.status] : 'Fehlt'} delta={data.budget?.adoptedOn ? `Beschluss vom ${formatDate(data.budget.adoptedOn)}` : `Vorläufige Haushaltsführung, ${info.texts.provisional}`} tone={data.budget && data.budget.status !== 'draft' ? 'good' : 'warn'} href={at('haushalt')} />
        <Stat label="Offene Forderungen" value={formatEuro(data.open.claims)} delta={data.open.overdue ? `${formatEuro(data.open.overdue)} überfällig` : 'Nichts überfällig'} tone={data.open.overdue ? 'warn' : 'good'} href={at('gemeindekasse?ansicht=posten')} />
        <Stat label="Offene Verbindlichkeiten" value={formatEuro(data.open.debts)} href={at('gemeindekasse?ansicht=ausgang')} />
        <Stat label="Kasse abgeschlossen bis" value={data.closedUntil ? formatDate(data.closedUntil) : 'Noch nie'} href={at('gemeindekasse?ansicht=tag')} />
      </Stats>
      <Card title="Zu erledigen" flush>
        <Table<Task> rows={open} rowKey={(t) => t.key} columns={[{ key: 'text', label: 'Aufgabe', sortable: false, render: (t) => t.text }, { key: 'href', label: '', sortable: false, width: 110, render: (t) => <Button size="sm" href={t.href}>Öffnen</Button> }]} empty={<Empty icon={CheckCircle2} title="Alles erledigt">Neue Aufgaben erscheinen hier von selbst.</Empty>} />
      </Card>
      {info.deadlines.length > 0 && <Card title={`Fristen in ${info.stateName}`} flush><Table rows={info.deadlines} rowKey={(d) => d.what} columns={[{ key: 'what', label: 'Was', sortable: false, render: (d) => <span className="block py-1">{d.what}</span> }, { key: 'when', label: 'Bis wann', sortable: false, render: (d) => <span className="block py-1">{d.when}</span> }, { key: 'law', label: 'Grundlage', sortable: false, wide: true }]} /></Card>}
      <Callout title={`Ausgelegt für ${info.stateName}, Stand ${formatDate(info.asOf)}`}>
        <p>Kontenrahmen, Muster und Fristen folgen der {info.law}. Quellen: {info.sources.map((s, i) => <span key={s.url}>{i > 0 && ', '}<a className="text-accent" href={s.url} target="_blank" rel="noreferrer">{s.name}</a></span>)}.</p>
        {info.missing.length > 0 && <><p className="mt-2">Das liefert das Programm für {info.stateName} nicht mit:</p><ul className="list-disc pl-5">{info.missing.map((m) => <li key={m}>{m}</li>)}</ul></>}
      </Callout>
    </>
  )
}

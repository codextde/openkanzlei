import { useState } from 'react'
import { Plus } from 'lucide-react'
import { accidentByLaw } from '~/core/payroll/accident.ts'
import { attachKinds, svKinds, taxKinds, units, wageKinds } from '~/core/payroll/wagetypes.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Card, Dialog, Field, Fields, Form, MoneyInput, NumberInput, SearchInput, Segmented, Select, Spacer, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { FromMonth } from './LevySettings.tsx'
import type { WageType } from './parts.tsx'

export function WageTypes() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.wageTypes.use({ clientId: client.id })
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'use' | 'all'>('use')
  const [edit, setEdit] = useState<WageType | 'new' | null>(null)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((w) => (view === 'all' || (!w.hidden && !w.calculated)) && words.every((x) => `${w.nr} ${w.name}`.toLowerCase().includes(x)))
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Nummer oder Bezeichnung" />
        <Segmented value={view} onChange={setView} label="Auswahl" items={[{ value: 'use', label: 'Zum Erfassen' }, { value: 'all', label: 'Alle' }]} />
        <Spacer />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setEdit('new')}>Eigene Lohnart</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(w) => w.nr} onRow={setEdit} height="calc(100dvh - 280px)" columns={[
          { key: 'nr', label: 'Nr.', width: 70 }, { key: 'name', label: 'Bezeichnung', render: (w) => <span className="flex items-center gap-2">{w.name}{w.own && <Badge tone="accent">{w.standard ? 'angepasst' : 'eigene'}</Badge>}{w.calculated && <Badge>berechnet</Badge>}{w.hidden && <Badge>ausgeblendet</Badge>}</span> },
          { key: 'kind', label: 'Art', width: 150, wide: true, value: (w) => wageKinds[w.kind] }, { key: 'tax', label: 'Steuer', width: 140, wide: true, value: (w) => taxKinds[w.tax] }, { key: 'sv', label: 'Sozialversicherung', width: 150, wide: true, value: (w) => svKinds[w.sv] }, { key: 'account', label: 'Konto', width: 80 },
        ]} />
      </Card>
      {edit && <WageTypeForm type={edit === 'new' ? null : edit} all={data ?? []} mayWrite={mayWrite} onClose={() => setEdit(null)} />}
    </>
  )
}

function WageTypeForm({ type: w, all, mayWrite, onClose }: { type: WageType | null; all: WageType[]; mayWrite: boolean; onClose: () => void }) {
  const client = useClient()
  const free = () => { for (let n = 1900; ; n++) if (!all.some((x) => x.nr === String(n))) return String(n) }
  const [v, setV] = useState({ nr: w?.nr ?? free(), name: w?.name ?? '', kind: w?.kind ?? ('earning' as const), tax: w?.tax ?? ('laufend' as const), sv: w?.sv ?? ('laufend' as const), mindestlohn: w?.mindestlohn ?? false, pfaendbar: w?.pfaendbar ?? ('voll' as const), lstb: w?.lstb ?? null, account: w?.account ?? (client.chart === 'skr03' ? '4110' : '6010'), unit: w?.unit ?? ('amount' as const), percent: w?.percent ?? 100, rate: w?.rate ?? null, accident: w?.accident })
  const [from, setFrom] = useState<string | null>(null)
  const { data: settings } = api.payroll.settings.use({ clientId: client.id })
  const done = (success: string) => ({ success, onSuccess: onClose })
  const save = api.payroll.saveWageType.useMutation(done('Gespeichert'))
  const reset = api.payroll.resetWageType.useMutation(done(w?.standard ? 'Zurückgesetzt' : 'Gelöscht'))
  const hide = api.payroll.hideWageType.useMutation(done(w?.hidden ? 'Wieder eingeblendet' : 'Ausgeblendet'))
  const fixed = Boolean(w?.calculated || w?.counted)
  const off = !mayWrite || fixed
  const byLaw = accidentByLaw(v)
  return (
    <Dialog open size="lg" onClose={onClose} title={w ? `${w.nr} ${w.name}` : 'Eigene Lohnart'} hint={fixed ? 'Diesen Betrag berechnet das Programm. Ändern lassen sich Bezeichnung und Konto.' : 'Gilt für diesen Mandanten'}
      footer={mayWrite && <>
        {w && !w.calculated && <Button look="quiet" onClick={() => hide.mutate({ clientId: client.id, nr: w.nr, hidden: !w.hidden })}>{w.hidden ? 'Einblenden' : 'Ausblenden'}</Button>}
        {w?.own && <Button look="quiet" onClick={() => reset.mutate({ clientId: client.id, nr: w.nr })}>{w.standard ? 'Auf Standard zurücksetzen' : 'Löschen'}</Button>}
        <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="wage-type" busy={save.isPending}>Speichern</Button>
      </>}>
      <Form id="wage-type" onSubmit={() => save.mutate({ clientId: client.id, ...v, ...(w && from ? { from } : {}) })} className="flex flex-col gap-4">
        <Fields columns={3}>
          <Field label="Nummer"><TextInput value={v.nr} maxLength={5} disabled={Boolean(w)} onChange={(nr) => setV({ ...v, nr })} /></Field><Field label="Bezeichnung" className="lg:col-span-2"><TextInput value={v.name} disabled={!mayWrite} onChange={(name) => setV({ ...v, name })} /></Field>
          <Field label="Art"><Select value={v.kind} disabled={off} onChange={(kind) => setV({ ...v, kind })} options={wageKinds} /></Field><Field label="Steuer"><Select value={v.tax} disabled={off} onChange={(tax) => setV({ ...v, tax })} options={taxKinds} /></Field><Field label="Sozialversicherung"><Select value={v.sv} disabled={off} onChange={(sv) => setV({ ...v, sv })} options={svKinds} /></Field>
          <Field label="Erfassen als"><Select value={v.unit} disabled={off} onChange={(unit) => setV({ ...v, unit })} options={units} /></Field>
          {v.unit !== 'amount' && <><Field label="Satz je Einheit" hint={v.unit === 'hour' ? 'Leer: Stundenlohn des Mitarbeiters' : undefined}><MoneyInput value={v.rate} disabled={off} onChange={(rate) => setV({ ...v, rate })} /></Field><Field label="Prozent vom Satz"><NumberInput value={v.percent} disabled={off} onChange={(n) => setV({ ...v, percent: n ?? 100 })} /></Field></>}
          <Field label="Pfändung"><Select value={v.pfaendbar} disabled={off} onChange={(pfaendbar) => setV({ ...v, pfaendbar })} options={attachKinds} /></Field><Field label="Konto"><AccountInput value={v.account} disabled={!mayWrite} onChange={(account) => setV({ ...v, account })} /></Field><Field label="Zeile Lohnsteuerbescheinigung"><TextInput value={v.lstb} maxLength={4} disabled={off} onChange={(t) => setV({ ...v, lstb: t || null })} /></Field>
        </Fields>
        {w && mayWrite && settings?.last && <Fields><FromMonth last={settings.last} value={from} onChange={setFrom} /></Fields>}
        <div className="max-w-[640px]">
          <Switch checked={v.mindestlohn} disabled={off} onChange={(mindestlohn) => setV({ ...v, mindestlohn })} label="Zählt zum Mindestlohn" />
          {(v.kind === 'earning' || v.kind === 'benefit') && <Switch checked={v.accident ?? byLaw} disabled={!mayWrite} onChange={(on) => setV({ ...v, accident: on === byLaw ? undefined : on })} label="Zählt für die Unfallversicherung" hint={v.accident === undefined ? 'So steht es im Gesetz' : 'Von Ihnen geändert, gilt ab dem nächsten offenen Monat'} />}
        </div>
      </Form>
    </Dialog>
  )
}

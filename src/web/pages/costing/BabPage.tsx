import { useState } from 'react'
import { Table2, TriangleAlert } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Combobox, cx, Dialog, Empty, Facts, Field, Fields, NumberInput, Page, Segmented, Select, Spinner, Switch, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { Allocations } from './Allocations.tsx'
import { TemplateMenu } from './BabTemplateMenu.tsx'
import { TemplateRates, TemplateView } from './BabTemplateView.tsx'
import { areaNames } from './Centers.tsx'
import { CenterSheet } from './CenterSheet.tsx'
import { Dense, percent, RangeExport, sumRow, useRange, Whole } from './shared.tsx'

type Data = Out<'costing', 'bab'>
interface Row {
  id: string
  label: string
  kind: 'type' | 'account' | 'sum' | 'allocation'
  values: Record<string, number>
  open: number
  total: number
  /** Account to open in the sheet. */
  account?: string
}

export default function BabPage() {
  const range = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'sheet' | 'allocations'>('sheet')
  const [detail, setDetail] = useState<'types' | 'accounts'>('types')
  const [level, setLevel] = useState(5)
  const [shown, setShown] = useState<{ nr: string; account?: string } | null>(null)
  const [settings, setSettings] = useState(false)
  /** Chosen form: 0 is the standard, null the default of the client. */
  const [choice, setChoice] = useState<number | null>(null)
  const templates = api.costing.babTemplates.use({ clientId: range.clientId })
  const template = templates.data?.find((t) => (choice === null ? t.active : t.id === choice)) ?? null
  const { data } = api.costing.bab.use(templates.data && !template ? { ...range, level } : false)
  const own = api.costing.templateBab.use(template ? { ...range, template: template.id } : false)
  const centers = api.costing.centers.use({ clientId: range.clientId, dimension: 1 })
  const nested = centers.data?.some((c) => c.parent)
  return (
    <Page title="BAB und Umlagen" hint={period.label} actions={<><RangeExport report="bab" params={template ? { template: template.id } : { level }} />{mayWrite && <Button onClick={() => setSettings(true)}>Einstellungen</Button>}</>}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'sheet', label: 'Betriebsabrechnungsbogen' }, { value: 'allocations', label: 'Umlagen und Schlüssel' }]} />
      {tab === 'allocations' ? <Allocations /> : !(template ? own.data : data) ? <Spinner /> : !template && data!.columns.length === 0 ? (
        <Card><Empty icon={Table2} title="Noch keine Kostenstellen" action={<Button look="primary" href="/kostenstellen">Kostenstellen anlegen</Button>}>Der BAB verteilt die Gemeinkosten auf die Kostenstellen und rechnet daraus die Zuschlagssätze.</Empty></Card>
      ) : (
        <>
          <Toolbar>
            <Segmented value={detail} onChange={setDetail} items={[{ value: 'types', label: 'Kostenarten' }, { value: 'accounts', label: 'Konten' }]} label="Kostenarten oder Konten" />
            <div className="w-56"><Select aria-label="Gliederung" value={template?.id ?? 0} onChange={setChoice} options={[{ value: 0, label: 'Standardgliederung' }, ...(templates.data ?? []).map((t) => ({ value: t.id, label: t.active ? `${t.name} (Vorgabe)` : t.name }))]} /></div>
            {!template && nested && <div className="w-48"><Select aria-label="Verdichten" value={level} onChange={setLevel} options={[{ value: 5, label: 'Alle Kostenstellen' }, { value: 1, label: 'Nur oberste Ebene' }, { value: 2, label: 'Zwei Ebenen' }, { value: 3, label: 'Drei Ebenen' }]} /></div>}
            {mayWrite && <TemplateMenu template={template} templates={templates.data ?? []} onChoose={setChoice} />}
          </Toolbar>
          {template && own.data ? (
            <>
              <TemplateView data={own.data} accounts={detail === 'accounts'} onAllocate={() => setTab('allocations')} />
              <div className="grid gap-4 lg:grid-cols-[4fr_3fr]">
                <TemplateRates data={own.data} />
                <Check data={own.data} />
              </div>
            </>
          ) : data && (
            <>
              {data.monthsWithRun < data.months && <Callout tone="warn" title={data.monthsWithRun === 0 ? 'Für diesen Zeitraum ist noch nichts umgelegt' : `Umgelegt sind ${data.monthsWithRun} von ${data.months} Monaten`} actions={<Button onClick={() => setTab('allocations')}>Zu den Umlagen</Button>}>Die Zuschlagssätze stimmen erst, wenn die allgemeinen Kostenstellen auf null stehen.</Callout>}
              <Sheet data={data} accounts={detail === 'accounts'} onOpen={(nr, account) => setShown({ nr, account })} />
              <div className="grid gap-4 lg:grid-cols-[4fr_3fr]">
                <Rates data={data} />
                <Check data={data} />
              </div>
            </>
          )}
        </>
      )}
      {shown && <CenterSheet dimension={1} nr={shown.nr} account={shown.account} onClose={() => setShown(null)} />}
      {settings && <Settings onClose={() => setSettings(false)} />}
    </Page>
  )
}

function Sheet({ data, accounts, onOpen }: { data: Data; accounts: boolean; onOpen: (nr: string, account?: string) => void }) {
  const rows: Row[] = [
    ...data.rows.flatMap((t): Row[] => [{ ...t, kind: 'type' }, ...(accounts ? t.accounts.filter((a) => a.total !== 0).map((a): Row => ({ ...a, id: `a${a.id}`, label: `${a.id} ${a.label}`, kind: 'account', account: a.id })) : [])]),
    { ...data.primary, kind: 'sum' },
    ...data.allocations.map((a): Row => ({ ...a, id: `u${a.id}`, kind: 'allocation' })),
    ...(data.allocations.length ? [{ ...data.final, kind: 'sum' as const }] : []),
    { ...data.direct.wages, kind: 'type', label: 'Einzelkosten: Fertigungslöhne' },
    ...(data.direct.other.total ? [{ ...data.direct.other, kind: 'type' as const, label: 'Einzelkosten: übrige' }] : []),
  ]
  return (
    <Card flush className="overflow-hidden">
      <Dense>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.kind === 'sum' ? sumRow : r.kind === 'account' ? 'text-muted' : undefined)}
          columns={[
            { key: 'label', label: 'Gemeinkosten in Euro', sortable: false, render: (r) => <span className={cx('block max-w-[250px] truncate', r.kind === 'account' && 'pl-3')} title={r.label}>{r.label}</span> },
            ...data.columns.map((c) => ({
              key: c.nr, type: 'number' as const, sortable: false,
              label: <button type="button" className="text-right font-medium hover:text-accent" onClick={() => onOpen(c.nr)}>{c.nr} {c.name}<span className="block font-normal text-faint">{areaNames[c.area] || 'ohne Bereich'}</span></button>,
              render: (r: Row) => (r.account && r.values[c.nr] ? <button type="button" className="hover:text-accent" onClick={() => onOpen(c.nr, r.account)}><Whole cents={r.values[c.nr]} /></button> : <Whole cents={r.values[c.nr] ?? 0} />),
            })),
            { key: 'open', label: 'Ohne Kostenstelle', type: 'number', sortable: false, render: (r) => <span className={r.open ? 'text-warn' : ''}><Whole cents={r.open} /></span> },
            { key: 'total', label: 'Gesamt', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.total} /></b> },
          ]}
        />
      </Dense>
    </Card>
  )
}

function Rates({ data }: { data: Data }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const settings = api.costing.settings.use({ clientId })
  const save = api.costing.saveSettings.useMutation({ success: 'Sätze für Kalkulation und Projekte übernommen' })
  const { rates, areas, direct, productionCost } = data
  const rows = [
    { id: 'material' as const, label: 'Material', overhead: areas.material, on: 'Einkauf', base: direct.material },
    { id: 'production' as const, label: 'Fertigung', overhead: areas.production, on: 'Löhne', base: direct.wages.total },
    { id: 'admin' as const, label: 'Verwaltung', overhead: areas.admin, on: 'Herstellkosten', base: productionCost },
    { id: 'sales' as const, label: 'Vertrieb', overhead: areas.sales, on: 'Herstellkosten', base: productionCost },
  ]
  const take = () => settings.data && save.mutate({ clientId, ...settings.data, rates: { material: rates.material ?? 0, production: rates.production ?? 0, admin: rates.admin ?? 0, sales: rates.sales ?? 0 } })
  return (
    <Card title="Zuschlagssätze" flush className="overflow-hidden" actions={mayWrite && <Button size="sm" disabled={!settings.data} busy={save.isPending} onClick={take}>Für Kalkulation übernehmen</Button>}>
      <Table
        rows={rows} rowKey={(r) => r.id}
        columns={[
          { key: 'label', label: 'Gemeinkosten', sortable: false, render: (r) => <span className="whitespace-nowrap">{r.label} <span className="text-muted max-md:hidden">auf {r.on}</span></span> },
          { key: 'overhead', label: 'Betrag', type: 'number', sortable: false, render: (r) => <Whole cents={r.overhead} /> },
          { key: 'base', label: 'Basis', type: 'number', sortable: false, render: (r) => <Whole cents={r.base} muted /> },
          { key: 'rate', label: 'Satz', type: 'number', sortable: false, render: (r) => <b>{percent(rates[r.id], 2)}</b> },
          { key: 'saved', label: 'Kalkulation', type: 'number', sortable: false, wide: true, render: (r) => <span className="text-muted">{percent(settings.data?.rates[r.id], 2)}</span> },
        ]}
      />
      {direct.wages.total === 0 && <p className="px-4 py-3 text-muted flex gap-2"><TriangleAlert size={16} className="text-warn shrink-0 mt-0.5" />Für den Satz der Fertigung fehlen Fertigungslöhne. Welche Lohnkonten dazu zählen, steht in den Einstellungen.</p>}
    </Card>
  )
}

const Check = ({ data: { check } }: { data: Pick<Data, 'check'> }) => (
  <Card title="Abstimmung mit der BWA">
    <Facts
      items={[
        ['Material und Gesamtkosten laut BWA', formatEuro(check.bwa)],
        ['Buchungen nur in einem Buch', check.onlyHgb ? formatEuro(check.onlyHgb) : null],
        ['Abschreibungen, kalkulatorisch ersetzt', check.replaced ? formatEuro(check.replaced) : null],
        ['Kalkulatorische Kosten', check.imputed ? formatEuro(check.imputed) : null],
        ['Gebuchte Zinsen als Kosten', check.interest ? formatEuro(check.interest) : null],
        [<b key="l">Kosten im BAB mit Einzelkosten</b>, <b key="v">{formatEuro(check.total)}</b>],
      ]}
    />
  </Card>
)

function Settings({ onClose }: { onClose: () => void }) {
  const { clientId } = useRange()
  const { data } = api.costing.settings.use({ clientId })
  return data ? <SettingsForm initial={data} onClose={onClose} /> : null
}
function SettingsForm({ initial, onClose }: { initial: Out<'costing', 'settings'>; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(initial)
  const accounts = api.ledger.accounts.use({ clientId })
  const save = api.costing.saveSettings.useMutation({ success: 'Einstellungen gespeichert', onSuccess: onClose })
  const rate = (key: keyof typeof form.rates, label: string) => <Field key={key} label={label}><NumberInput value={form.rates[key]} onChange={(v) => setForm({ ...form, rates: { ...form.rates, [key]: v ?? 0 } })} /></Field>
  const expense = (accounts.data ?? []).filter((a) => a.kind === 'expense').map((a) => ({ value: a.nr, label: a.name }))
  return (
    <Dialog open title="Einstellungen der Kostenrechnung" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId, ...form })}>Speichern</Button></>}>
      <div className="grid gap-5">
        <Field label="Konten mit Fertigungslöhnen" hint="Auf Kostenstellen der Fertigung zählen sie als Einzelkosten, sonst als Gemeinkosten.">
          <div className="flex flex-wrap items-center gap-2">
            {form.wages.map((nr) => <Button key={nr} size="sm" title={accounts.data?.find((a) => a.nr === nr)?.name} onClick={() => setForm({ ...form, wages: form.wages.filter((w) => w !== nr) })}>{nr} entfernen</Button>)}
            <Combobox className="w-56" value="" placeholder="Konto hinzufügen" options={expense} onChange={(nr) => nr && setForm({ ...form, wages: [...new Set([...form.wages, nr])] })} />
          </div>
        </Field>
        <Switch checked={form.interest} onChange={(interest) => setForm({ ...form, interest })} label="Gebuchte Zinsen sind Kosten" hint="Kalkulatorische Zinsen haben Vorrang, sobald sie gebucht sind." />
        <div>
          <div className="font-medium mb-2">Zuschlagssätze für Kalkulation und Projekte in Prozent</div>
          <Fields columns={4}>{[rate('material', 'Material'), rate('production', 'Fertigung'), rate('admin', 'Verwaltung'), rate('sales', 'Vertrieb')]}</Fields>
        </div>
      </div>
    </Dialog>
  )
}

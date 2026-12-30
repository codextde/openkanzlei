import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, formatWhole, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, cx, Details, Empty, Money, Segmented, Select, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { Head } from '../costing/GroupView.tsx'
import { Dense, sumRow, Whole } from '../costing/shared.tsx'
import type { TownScope } from './shared.tsx'

export type Accounts = NonNullable<Out<'public', 'groupAccounts'>>
type Row = Accounts['rows'][number]
const parts = { r: 'Gesamtergebnisrechnung', a: 'Aktiva', p: 'Passiva', cash: 'Kapitalflussrechnung', equity: 'Eigenkapital', annexes: 'Übersichten' } as const
type Part = keyof typeof parts

/** Statements of the group accounts, always with the way from the single accounts to the group. */
export function GroupStatements({ clientId, year }: TownScope) {
  const [part, setPart] = useState<Part>('r')
  const { data, error } = api.public.groupAccounts.use({ clientId, year })
  if (error) return <Card><Empty title={error.message} /></Card>
  if (data === null) return <NoBodies />
  if (!data) return <Spinner />
  const figure = (test: (r: Row) => boolean) => data.rows.find(test)
  const assets = sum(data.rows.filter((r) => r.side === 'a' && r.level === 0).map((r) => r.group))
  const equity = data.equity.rows.find((r) => r.id === 'closing')!.values
  const town = figure((r) => r.key === 'r:x.town')?.group ?? 0
  const minority = figure((r) => r.key === 'r:x.minority')?.group ?? 0
  return (
    <>
      <Stats>
        <Stat label="Gesamtergebnis" value={formatEuro(town + minority)} delta={minority ? `andere Gesellschafter ${formatWhole(minority)}` : undefined} tone={town + minority < 0 ? 'warn' : 'good'} />
        <Stat label="Bilanzsumme" value={formatEuro(assets)} />
        <Stat label="Eigenkapital" value={formatEuro(equity.total!)} delta={equity.minority ? `andere Gesellschafter ${formatWhole(equity.minority)}` : undefined} />
        <Stat label="Liquide Mittel" value={formatEuro(data.cash.find((c) => c.id === 'closing')!.amount)} />
      </Stats>
      <CheckList data={data} />
      <Toolbar>
        <div className="max-lg:hidden"><Segmented label="Teil" value={part} onChange={setPart} items={(Object.keys(parts) as Part[]).map((value) => ({ value, label: parts[value] }))} /></div>
        <div className="lg:hidden w-60"><Select aria-label="Teil" value={part} onChange={setPart} options={parts} /></div>
      </Toolbar>
      {(part === 'r' || part === 'a' || part === 'p') && <Sheet data={data} side={part} />}
      {part === 'cash' && <Cash data={data} />}
      {part === 'equity' && <Equity data={data} />}
      {part === 'annexes' && <Annexes data={data} />}
    </>
  )
}

export const NoBodies = () => <Card><Empty title="Noch kein Aufgabenträger im Gesamtabschluss" action={<Button look="primary" href="/gesamtabschluss">Zu den Aufgabenträgern</Button>}>Tragen Sie dort die Träger ein, deren Bücher hier geführt werden, und wie sie einbezogen werden.</Empty></Card>

function CheckList({ data }: { data: Accounts }) {
  const open = data.checks.filter((c) => !c.ok)
  return (
    <Card>
      <div className="grid gap-2.5">
        <div><Badge tone={open.length ? 'warn' : 'good'}>{open.length ? `${data.checks.length - open.length} von ${data.checks.length} Prüfungen stimmen` : 'Alle Teile stimmen überein'}</Badge></div>
        {open.map((c) => <p key={c.id} className="max-w-[95ch]"><b className="font-semibold">{c.label}:</b> {c.detail}</p>)}
        <Details label="Was geprüft ist"><ul className="grid gap-1.5">{data.checks.filter((c) => c.ok).map((c) => <li key={c.id}><b className="font-semibold">{c.label}:</b> <span className="text-muted">{c.detail}</span></li>)}</ul></Details>
      </div>
    </Card>
  )
}

function Sheet({ data, side }: { data: Accounts; side: 'a' | 'p' | 'r' }) {
  const rows = data.rows.filter((r) => r.side === side)
  // Columns that do not touch this part would only push the result out of sight.
  const used = data.columns.map((c, i) => ({ ...c, i })).filter(({ i }) => rows.some((r) => r.columns[i] !== 0))
  const short = (name: string) => name.replace(/ (g?GmbH|UG|AG|KG|OHG|GbR|mbH|AöR).*$/, '')
  return (
    <Card flush className="overflow-hidden">
      <Dense>
        <Table<Row>
          rows={rows} rowKey={(r) => r.key} rowClass={(r) => (r.bold ? sumRow : undefined)}
          columns={[
            { key: 'label', label: 'In Euro', sortable: false, render: (r) => <span className="block max-w-[190px] sm:max-w-[290px] truncate" title={r.label} style={{ paddingLeft: r.level * 12 }}>{r.nr} {r.label}</span> },
            ...data.companies.map((c, i) => ({ key: `c${c.id}`, label: <Head title={c.quota ? `${c.name}, zu ${c.quota} %` : c.name}>{short(c.name)}</Head>, type: 'number' as const, sortable: false, wide: true, render: (r: Row) => <Whole cents={r.companies[i]} /> })),
            { key: 'total', label: 'Summe', type: 'number', sortable: false, wide: true, render: (r) => <Whole cents={r.total} /> },
            ...used.map((c) => ({ key: c.id, label: <Head>{c.label}</Head>, type: 'number' as const, sortable: false, wide: true, render: (r: Row) => <Whole cents={r.columns[c.i]} muted /> })),
            { key: 'group', label: 'Gesamt', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.group} /></b> },
            ...(data.previousEnd ? [{ key: 'previous', label: 'Vorjahr', type: 'number' as const, sortable: false, wide: true, render: (r: Row) => <Whole cents={r.previous} muted /> }] : []),
          ]}
        />
      </Dense>
    </Card>
  )
}

function Cash({ data }: { data: Accounts }) {
  const rows = data.cash.filter((r) => r.sum || r.amount || ['result', 'opening'].includes(r.id))
  return (
    <Card flush className="overflow-hidden" title="Kapitalflussrechnung nach DRS 21, indirekte Methode">
      <Table rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.sum ? sumRow : undefined)} columns={[{ key: 'label', label: 'Zeile', sortable: false, render: (r) => <span className={cx('block whitespace-normal py-1', !r.sum && r.section !== 'fund' && 'pl-3')}>{r.label}</span> }, { key: 'amount', label: String(data.year), type: 'money', sortable: false }]} />
      <p className="px-4 py-3 text-muted max-w-[95ch]">Abgeleitet aus der Gesamtbilanz beider Jahre. Aufgelöste Sonderposten sind Ertrag ohne Zahlung, erhaltene Zuwendungen eine Einzahlung.</p>
    </Card>
  )
}

function Equity({ data }: { data: Accounts }) {
  return (
    <>
      <Card flush className="overflow-hidden" title="Eigenkapitalspiegel">
        <Table rows={data.equity.rows} rowKey={(r) => r.id} rowClass={(r) => (r.id === 'opening' || r.id === 'closing' ? sumRow : undefined)}
          columns={[{ key: 'label', label: 'Veränderung', sortable: false, render: (r) => <span className="whitespace-normal">{r.label}</span> }, ...data.equity.columns.map((c) => ({ key: c.id, label: c.label, type: 'money' as const, sortable: false, wide: !c.total, render: (r: Accounts['equity']['rows'][number]) => <Money cents={r.values[c.id]} blankZero className={c.total ? 'font-semibold' : undefined} /> }))]} />
      </Card>
      <Card flush className="overflow-hidden" title="Eigenkapital nach Posten der Gesamtbilanz">
        <Table rows={data.reserves} rowKey={(r) => r.label} columns={[{ key: 'label', label: 'Posten', sortable: false }, { key: 'before', label: 'Vorjahr', type: 'money', sortable: false, wide: true }, { key: 'change', label: 'Veränderung', type: 'money', sortable: false }, { key: 'now', label: formatDate(data.end), type: 'money', sortable: false }]} />
      </Card>
      {data.capital.length > 0 && (
        <Card flush className="overflow-hidden" title="Erste Einbeziehung und Unterschiedsbeträge">
          <Table rows={data.capital} rowKey={(k) => k.clientId} columns={[
            { key: 'name', label: 'Aufgabenträger' }, { key: 'reserves', label: 'Stille Reserven', type: 'money', wide: true }, { key: 'goodwill', label: 'Unterschiedsbetrag', type: 'money' }, { key: 'worn', label: 'Abgeschrieben', type: 'money', wide: true, value: (k) => k.goodwillBefore + k.goodwillNow }, { key: 'left', label: 'Firmenwert heute', type: 'money', value: (k) => (k.goodwill > 0 ? k.goodwill - k.goodwillBefore - k.goodwillNow : 0) }, { key: 'minorityResult', label: 'Ergebnis der anderen', type: 'money', wide: true },
          ]} />
        </Card>
      )}
      {data.associates.length > 0 && (
        <Card flush className="overflow-hidden" title="Assoziierte Aufgabenträger">
          <Table rows={data.associates} rowKey={(a) => a.clientId} columns={[
            { key: 'name', label: 'Aufgabenträger' }, { key: 'opening', label: 'Beginn', type: 'money', wide: true, value: (a) => a.opening + a.added - a.removed }, { key: 'share', label: 'Anteil am Ergebnis', type: 'money', wide: true }, { key: 'written', label: 'Abschreibung', type: 'money', wide: true, value: (a) => -a.goodwillNow - a.reservesNow }, { key: 'dividends', label: 'Ausschüttung', type: 'money', wide: true, value: (a) => -a.dividends }, { key: 'value', label: 'Wert', type: 'money' },
          ]} />
        </Card>
      )}
    </>
  )
}

const assetHeads = ['Kosten Beginn', 'Änderung des Kreises', 'Zugänge', 'Abgänge', 'Umbuchungen', 'At equity', 'Kosten Ende', 'Abschr. Beginn', 'des Jahres', 'auf Abgänge', 'Abschr. Ende', 'Buchwert', 'Vorjahr']
function Annexes({ data }: { data: Accounts }) {
  const term = (title: string, rows: Accounts['debts']) => (
    <Card flush className="overflow-hidden" title={title}>
      <Table rows={rows} rowKey={(r) => r.key} rowClass={(r) => (r.level === 0 ? sumRow : undefined)} empty={<Empty title="Nichts offen" />}
        columns={[{ key: 'label', label: 'Art', sortable: false, render: (r) => <span className="whitespace-normal" style={{ paddingLeft: r.level * 12 }}>{r.label}</span> }, { key: 'total', label: 'Gesamt', type: 'money', sortable: false }, { key: 'one', label: 'bis 1 Jahr', type: 'money', sortable: false, wide: true }, { key: 'five', label: '1 bis 5 Jahre', type: 'money', sortable: false, wide: true }, { key: 'more', label: 'über 5 Jahre', type: 'money', sortable: false, wide: true }, ...(data.previousEnd ? [{ key: 'previous', label: 'Vorjahr', type: 'money' as const, sortable: false, wide: true }] : [])]} />
    </Card>
  )
  return (
    <>
      <Card flush className="overflow-hidden" title="Anlagenübersicht">
        <Dense><Table rows={data.assets} rowKey={(r) => r.label} rowClass={(r) => (r.label === 'Summe' ? sumRow : undefined)} columns={[{ key: 'label', label: 'In Euro', sortable: false }, ...assetHeads.map((label, i) => ({ key: `v${i}`, label: <Head>{label}</Head>, type: 'number' as const, sortable: false, wide: i !== 11, render: (r: Accounts['assets'][number]) => <Whole cents={r.values[i]} /> }))]} /></Dense>
      </Card>
      {term('Verbindlichkeitenübersicht', data.debts)}
      {term('Forderungsübersicht', data.claims)}
      <Callout>Laufzeiten der Kredite kommen aus den Darlehen der Kommune unter Jahresrechnung, Anlagen, und aus den Darlehen und Abschlüssen der Aufgabenträger.</Callout>
    </>
  )
}

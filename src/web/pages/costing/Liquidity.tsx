import { useState } from 'react'
import { EyeOff, Plus, RotateCcw } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Chart, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Page, Select, Sheet, Spinner, Stat, Stats, Switch, Table, Tabs, TextInput } from '../../kit/index.ts'
import { Dense, ExportMenu, sumRow, Whole } from './shared.tsx'

type Data = Out<'costing', 'liquidity'>
type Item = Data['items'][number]
type Kind = Item['kind']
type Own = Data['own'][number]
export const kinds: Record<Kind, string> = {
  customer: 'Kunden, offene Rechnungen', planIn: 'Kunden, geplanter Umsatz', income: 'Übrige Einzahlungen', supplier: 'Lieferanten, offene Rechnungen', planOut: 'Lieferanten, geplanter Einkauf',
  payroll: 'Löhne und Sozialabgaben', vat: 'Umsatzsteuer', tax: 'Ertragsteuern', loan: 'Zins und Tilgung', cost: 'Laufende Kosten', other: 'Sonstiges',
}
const sources = { opos: 'Offene Posten', recurring: 'Regelmäßig', books: 'Buchführung', plan: 'Planung', own: 'Eigener Eintrag' }
const repeats = { none: 'Einmal', week: 'Jede Woche', month: 'Jeden Monat', quarter: 'Jedes Quartal', year: 'Jedes Jahr' }
const short = (d: string) => formatDate(d).slice(0, 6)

export default function Liquidity() {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const { data, error } = api.costing.liquidity.use({ clientId: client.id })
  const [tab, setTab] = useState<'weeks' | 'items' | 'own'>('weeks')
  const [cell, setCell] = useState<{ week: number; kind: Kind | null } | null>(null)
  const [editing, setEditing] = useState<Own | 'new' | null>(null)
  const [settings, setSettings] = useState(false)
  if (error) return <Page title="Liquidität"><Card><Empty title={error.message} /></Card></Page>
  if (!data) return <Spinner />
  const free = data.lowest.amount + data.settings.creditLine
  const inWeek = (i: Item, w: number) => i.date >= data.weeks[w]!.from && i.date <= data.weeks[w]!.to
  return (
    <Page
      title="Liquidität" hint={`Die nächsten 13 Wochen, Stand ${formatDate(data.asOf)}`}
      actions={<><ExportMenu base={`costing/${client.id}/liquiditaet`} />{mayWrite && <Button onClick={() => setSettings(true)}>Einstellungen</Button>}{mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Zahlung eintragen</Button>}</>}
    >
      <Stats>
        <Stat label="Bank und Kasse heute" value={formatEuro(data.opening)} delta={data.lastEntry ? `Gebucht bis ${formatDate(data.lastEntry)}` : undefined} />
        <Stat label="Niedrigster Stand" value={formatEuro(data.lowest.amount)} delta={`Woche ab ${formatDate(data.lowest.week)}`} tone={data.lowest.amount < data.settings.minimum ? 'bad' : 'plain'} />
        <Stat label="Mit Kreditlinie frei" value={formatEuro(free)} delta={data.settings.creditLine ? `Kreditlinie ${formatEuro(data.settings.creditLine)}` : 'Keine Kreditlinie eingetragen'} tone={free < 0 ? 'bad' : 'plain'} />
        <Stat label="Stand nach 13 Wochen" value={formatEuro(data.weeks.at(-1)!.closing)} />
      </Stats>
      {free < 0 && <Callout tone="bad" title="Das Geld reicht voraussichtlich nicht">In der Woche ab {formatDate(data.lowest.week)} fehlen {formatEuro(-free)}. Bitte Zahlungen verschieben oder die Finanzierung klären.</Callout>}
      <Tabs value={tab} onChange={setTab} items={[{ value: 'weeks', label: 'Wochen' }, { value: 'items', label: 'Zahlungen', count: data.items.length }, { value: 'own', label: 'Eigene Einträge', count: data.own.length }]} />
      {tab === 'weeks' && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Stand am Ende der Woche"><Chart kind="line" height={190} labels={data.weeks.map((w) => short(w.from))} series={[{ label: 'Stand', values: data.weeks.map((w) => w.closing) }, ...(data.settings.minimum ? [{ label: 'Mindestbestand', values: data.weeks.map(() => data.settings.minimum) }] : [])]} /></Card>
            <Card title="Bewegung je Woche"><Chart height={190} labels={data.weeks.map((w) => short(w.from))} series={[{ label: 'Eingang weniger Ausgang', values: data.weeks.map((w) => w.closing - w.opening) }]} /></Card>
          </div>
          <Weeks data={data} onCell={(week, kind) => setCell({ week, kind })} />
        </>
      )}
      {tab === 'items' && <Card flush className="overflow-hidden"><Items items={data.items} height="calc(100dvh - 340px)" /></Card>}
      {tab === 'own' && (
        <Card flush className="overflow-hidden">
          <Table<Own>
            rows={data.own} rowKey={(o) => o.id} onRow={mayWrite ? setEditing : undefined}
            empty={<Empty title="Noch keine eigenen Einträge">Tragen Sie ein, was die Buchführung nicht weiß: Steuervorauszahlungen, Urlaubsgeld, eine große Anschaffung.</Empty>}
            columns={[
              { key: 'name', label: 'Zahlung', render: (o) => <span className="inline-flex gap-2">{o.name}{!o.active && <Badge>Ruht</Badge>}</span> },
              { key: 'kind', label: 'Art', wide: true, value: (o) => kinds[o.kind] },
              { key: 'date', label: 'Erstmals', type: 'date' },
              { key: 'repeat', label: 'Wiederholung', wide: true, value: (o) => repeats[o.repeat] },
              { key: 'amount', label: 'Betrag', type: 'money' },
            ]}
          />
        </Card>
      )}
      {cell && (
        <Sheet open onClose={() => setCell(null)} title={cell.kind ? kinds[cell.kind] : 'Alle Zahlungen'} hint={`Woche vom ${formatDate(data.weeks[cell.week]!.from)} bis ${formatDate(data.weeks[cell.week]!.to)}`}>
          <div className="-mx-3"><Items items={data.items.filter((i) => inWeek(i, cell.week) && (!cell.kind || i.kind === cell.kind))} compact /></div>
        </Sheet>
      )}
      {editing && <OwnForm row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {settings && <Settings initial={data.settings} onClose={() => setSettings(false)} />}
    </Page>
  )
}

function Weeks({ data, onCell }: { data: Data; onCell: (week: number, kind: Kind | null) => void }) {
  type Row = { id: string; label: string; kind: Kind | null; sum: boolean; value: (w: Data['weeks'][number]) => number }
  const used = (Object.keys(kinds) as Kind[]).filter((k) => data.weeks.some((w) => w.byKind[k] !== 0))
  const rows: Row[] = [
    { id: 'opening', label: 'Stand am Montag', kind: null, sum: true, value: (w) => w.opening },
    ...used.map((k): Row => ({ id: k, label: kinds[k], kind: k, sum: false, value: (w) => w.byKind[k] })),
    { id: 'net', label: 'Veränderung', kind: null, sum: false, value: (w) => w.closing - w.opening },
    { id: 'closing', label: 'Stand am Sonntag', kind: null, sum: true, value: (w) => w.closing },
  ]
  return (
    <Card flush className="overflow-hidden">
      <Dense>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.sum ? sumRow : undefined)}
          columns={[
            { key: 'label', label: 'In Euro', sortable: false },
            ...data.weeks.map((w, i) => ({
              key: w.from, type: 'number' as const, sortable: false, label: <button type="button" className="font-medium hover:text-accent" onClick={() => onCell(i, null)}>{short(w.from)}</button>,
              render: (r: Row) => {
                const low = r.id === 'closing' && w.closing < data.settings.minimum
                return r.kind && w.byKind[r.kind] ? <button type="button" className="hover:text-accent" onClick={() => onCell(i, r.kind)}><Whole cents={r.value(w)} /></button> : <span className={low ? 'text-bad' : ''}><Whole cents={r.value(w)} /></span>
              },
            })),
          ]}
        />
      </Dense>
    </Card>
  )
}

function Items({ items, height, compact }: { items: Item[]; height?: string; compact?: boolean }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const [moving, setMoving] = useState<Item | null>(null)
  const move = api.costing.moveCashItem.useMutation()
  return (
    <>
      <Table<Item>
        rows={items} rowKey={(i) => i.ref} height={height} onRow={mayWrite ? setMoving : undefined} rowClass={(i) => (i.hidden ? 'text-faint line-through' : undefined)} empty={<Empty title="Keine Zahlungen" />}
        columns={[
          { key: 'date', label: 'Tag', type: 'date', width: 100 },
          { key: 'label', label: 'Zahlung', render: (i) => <span className="inline-flex gap-2 items-center">{i.label}{i.moved && <Badge tone="accent">Verschoben</Badge>}</span> },
          ...(compact ? [] : [{ key: 'kind', label: 'Art', wide: true, value: (i: Item) => kinds[i.kind] }, { key: 'source', label: 'Quelle', wide: true, value: (i: Item) => sources[i.source] }]),
          { key: 'amount', label: 'Betrag', type: 'money' },
          ...(mayWrite ? [{ key: 'act', label: '', width: 50, sortable: false, render: (i: Item) => <Button size="sm" look="quiet" icon={i.hidden || i.moved ? RotateCcw : EyeOff} aria-label={i.hidden || i.moved ? 'Zurücksetzen' : 'Nicht berücksichtigen'} onClick={() => move.mutate({ clientId: client.id, ref: i.ref, date: null, hidden: !(i.hidden || i.moved) })} /> }] : []),
        ]}
      />
      {moving && <MoveDialog item={moving} onClose={() => setMoving(null)} />}
    </>
  )
}

function MoveDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(item.date)
  const save = api.costing.moveCashItem.useMutation({ success: 'Zahlung verschoben', onSuccess: onClose })
  return (
    <Dialog open size="sm" title={item.label} hint={formatEuro(item.amount)} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="move" busy={save.isPending}>Verschieben</Button></>}>
      <Form id="move" onSubmit={() => date && save.mutate({ clientId: client.id, ref: item.ref, date, hidden: false })}>
        <Field label="Voraussichtlich am" hint="Gilt nur für diese Vorschau. Der offene Posten und sein Zahlungsziel bleiben."><DateInput value={date} onChange={setDate} autoFocus /></Field>
      </Form>
    </Dialog>
  )
}

function OwnForm({ row, onClose }: { row: Own | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => (row ? { ...row, active: Boolean(row.active), out: row.amount < 0, amount: Math.abs(row.amount) as number | null } : { name: '', amount: null as number | null, out: true, kind: 'cost' as Kind, date: today() as string | null, repeat: 'none' as Own['repeat'], until: null as string | null, active: true }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.costing.saveCashItem.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.costing.removeCashItem.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const allowed = (['income', 'payroll', 'vat', 'tax', 'loan', 'cost', 'other'] as Kind[]).map((k) => ({ value: k, label: kinds[k] }))
  return (
    <Dialog
      open title={row ? 'Zahlung ändern' : 'Zahlung eintragen'} onClose={onClose}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId: client.id, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="own" disabled={!form.amount || !form.name.trim() || !form.date} busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="own" onSubmit={() => form.amount && form.date && save.mutate({ clientId: client.id, id: row?.id, name: form.name, amount: (form.out ? -1 : 1) * form.amount, kind: form.kind, date: form.date, repeat: form.repeat, until: form.until, active: form.active })}>
        <Fields>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} autoFocus /></Field>
          <Field label="Betrag"><MoneyInput min={0} value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Richtung"><Select value={form.out ? 'out' : 'in'} onChange={(v) => set({ out: v === 'out' })} options={{ out: 'Auszahlung', in: 'Einzahlung' }} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={allowed} /></Field>
          <Field label="Tag"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Wiederholung"><Select value={form.repeat} onChange={(repeat) => set({ repeat })} options={repeats} /></Field>
          {form.repeat !== 'none' && <Field label="Letztmals"><DateInput value={form.until} onChange={(until) => set({ until })} /></Field>}
        </Fields>
        {row && <div className="mt-3"><Switch checked={form.active} onChange={(active) => set({ active })} label="Berücksichtigen" /></div>}
      </Form>
    </Dialog>
  )
}

function Settings({ initial, onClose }: { initial: Data['settings']; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(initial)
  const save = api.costing.saveLiquiditySettings.useMutation({ success: 'Einstellungen gespeichert', onSuccess: onClose })
  return (
    <Dialog open title="Einstellungen der Vorschau" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, ...form })}>Speichern</Button></>}>
      <Fields>
        <Field label="Kreditlinie"><MoneyInput value={form.creditLine} onChange={(v) => setForm({ ...form, creditLine: v ?? 0 })} /></Field>
        <Field label="Mindestbestand" hint="Darunter wird gewarnt."><MoneyInput value={form.minimum} onChange={(v) => setForm({ ...form, minimum: v ?? 0 })} /></Field>
        <Field label="Kunden zahlen nach Fälligkeit in Tagen"><NumberInput digits={0} value={form.delay} onChange={(v) => setForm({ ...form, delay: v ?? 0 })} /></Field>
      </Fields>
      <div className="mt-3">
        <Switch checked={form.discount} onChange={(discount) => setForm({ ...form, discount })} label="Skonto der Lieferanten nutzen" hint="Zahlt am letzten Tag der Skontofrist mit Abzug." />
        <Switch checked={form.plan} onChange={(plan) => setForm({ ...form, plan })} label="Planung einbeziehen" hint="Rechnungen, die erst noch geschrieben werden, kommen aus der aktiven Planung." />
      </div>
    </Dialog>
  )
}

import { useState } from 'react'
import { CupSoda, MoreHorizontal, Plus } from 'lucide-react'
import { formatDate, formatMonth, monthNames, today, year as yearOf } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { actionsOf, drinkLaw, type DrinkFacts, type DrinkWay, drinkWays, rateOf } from '~/core/tax/reliefs/drinks.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, Menu, NumberInput, Select, Spacer, Spinner, Stat, Stats, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { TwoLine } from '../reliefs/shared.tsx'
import { useParam } from '../taxes/shared.tsx'

type Data = Out<'reliefs', 'drinks'>
type Row = Data['rows'][number]
type Month = Data['months'][number]
const litres = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} l`

function State({ month: m }: { month: Month }) {
  if (m.filed) return m.filed.amount === m.amount ? <Badge tone="good">Angemeldet am {formatDate(m.filed.filedOn)}</Badge> : <Badge tone="warn">Angemeldet mit {formatEuro(m.filed.amount)}, bitte berichtigen</Badge>
  if (!m.amount) return <Badge>Frei nach § 24</Badge>
  if (!m.declare) return <Badge tone="warn">Sofort anzumelden</Badge>
  return m.declare < today() ? <Badge tone="bad">Frist abgelaufen</Badge> : <Badge tone="warn">Offen</Badge>
}

export default function Drinks() {
  const client = useClient()
  const first = drinkLaw.from
  const last = Math.max(first, yearOf(today()))
  const [param, setParam] = useParam<string>('jahr', '')
  const year = Number(param) >= first && Number(param) <= last ? Number(param) : last
  const { data } = api.reliefs.drinks.use({ clientId: client.id, year })
  const mayWrite = useCan('steuern:write')
  const mayFile = useCan('steuern:commit')
  const [row, setRow] = useState<Row | 'new' | null>(null)
  const [filing, setFiling] = useState<Month | null>(null)
  const saveFacts = api.reliefs.saveDrinkFacts.useMutation({ success: 'Angabe gespeichert' })
  const remove = api.reliefs.removeDrink.useMutation()
  const withdraw = api.reliefs.withdrawDrinks.useMutation({ success: 'Anmeldung zurückgenommen' })
  if (!data) return <Spinner />
  const { facts } = data
  const next = data.months.find((m) => m.declare && m.amount && !m.filed)
  const set = (change: Partial<DrinkFacts>) => saveFacts.mutate({ clientId: client.id, year, ...facts, ...change })
  const has = (way: DrinkWay) => data.rows.some((r) => r.way === way)
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setRow('new')}>Menge</Button>
  const locked = (r: Row) => data.months.some((m) => m.filed && m.month === r.month && m.way === r.way)
  const sheet = (m: Month, format: string) => fileUrl(`reliefs/${client.id}/drinks/${m.month}/${m.way}/sheet.${format}`)
  return (
    <>
      <Toolbar>
        {last > first && <Select aria-label="Jahr" className="w-auto!" value={year} onChange={(y) => setParam(String(y))} options={Array.from({ length: last - first + 1 }, (_, n) => ({ value: last - n, label: String(last - n) }))} />}
        <Spacer />
        {data.rows.length > 0 && add}
      </Toolbar>
      {today() < `${first}-01-01` && (
        <Callout tone="plain" title={`Ab dem 1. Januar ${first}`}>Die Steuer trifft Getränke mit mindestens 5 g Zucker je 100 ml. Die Erlaubnis für ein Steuerlager lässt sich ab dem 1. Mai 2027 bei der Zolldirektion (früher Hauptzollamt) beantragen, bis zum 30. Juni 2028 ohne die sonst nötigen Nachweise (§ 26 Abs. 2 ZuckergetränkeStG). Wer ohne Steuerlager herstellt oder aus dem EU-Ausland bezieht, zeigt das vorher an.</Callout>
      )}
      {data.rows.length === 0 ? (
        <Card><Empty icon={CupSoda} title={`Noch keine Mengen für ${year}`} action={add}>Tragen Sie je Monat und Getränk die Liter ein. Daraus entstehen die Steuer, die Frist und ein Blatt zum Eintippen in die Anmeldung beim Zoll.</Empty></Card>
      ) : (
        <>
          <Stats>
            <Stat label={`Steuer ${year}`} value={formatEuro(data.total)} />
            {next && <Stat label="Nächste Anmeldung bis" value={formatDate(next.declare)} delta={`${formatMonth(next.month)}, ${formatEuro(next.amount)}`} />}
            {facts.small && facts.produced !== null && <Stat label={`Hergestellt ${year}`} value={litres(facts.produced)} delta={`frei bis ${litres(drinkLaw.smallLitres)}`} />}
          </Stats>
          {facts.small && !data.free && (facts.produced === null
            ? <Callout title="Für die Befreiung fehlt die Menge">Tragen Sie unter „Betrieb“ ein, wie viele Liter {year} hergestellt werden. Bis dahin ist die Steuer ohne Befreiung gerechnet.</Callout>
            : <Callout title="Mehr als 70.000 Liter">Damit gilt die Befreiung für kleine Hersteller nicht mehr. Gerechnet ist die ganze Menge des Jahres, auch die der Monate davor (§ 24 Abs. 1 ZuckergetränkeStG).</Callout>)}
          {data.months.length > 0 && (
            <Card flush title="Anmeldungen">
              <Table rows={data.months} rowKey={(m) => `${m.month}:${m.way}`} columns={[
                { key: 'month', label: 'Monat', render: (m) => <TwoLine title={formatMonth(m.month)} note={`${drinkWays[m.way].debtor}, ${drinkWays[m.way].law}`} /> },
                { key: 'state', label: 'Stand', sortable: false, render: (m) => <State month={m} /> },
                { key: 'litres', label: 'Menge', type: 'number', wide: true, render: (m) => litres(m.litres) },
                { key: 'declare', label: 'Anmelden bis', wide: true, render: (m) => m.amount ? (m.declare ? formatDate(m.declare) : 'sofort') : null },
                { key: 'due', label: 'Zahlen bis', wide: true, render: (m) => m.amount ? (m.due ? formatDate(m.due) : 'sofort') : null },
                { key: 'amount', label: 'Steuer', type: 'money', total: true },
                { key: 'menu', label: '', width: 48, sortable: false, render: (m) => { const may = actionsOf(m, mayFile); return may.length > 0 && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[
                  ...(may.includes('sheet') ? [{ label: 'Blatt für die Anmeldung', href: sheet(m, 'pdf') }, { label: 'Als CSV', href: sheet(m, 'csv') }] : []),
                  ...(may.includes('withdraw') ? [{ label: 'Anmeldung zurücknehmen', onSelect: () => withdraw.mutate({ clientId: client.id, month: m.month, way: m.way }) }] : []), ...(may.includes('file') ? [{ label: 'Ist angemeldet', onSelect: () => setFiling(m) }] : []),
                ]} /> } },
              ]} />
            </Card>
          )}
          <Card flush title="Mengen">
            <Table rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? (r) => !locked(r) && setRow(r) : undefined} columns={[
              { key: 'product', label: 'Getränk', render: (r) => <TwoLine title={r.product || 'Ohne Namen'} note={`${formatMonth(r.month)}, ${drinkWays[r.way].label}${r.bought ? ', zugekauft' : ''}`} /> },
              { key: 'sugar', label: 'Zucker je 100 ml', type: 'number', wide: true, render: (r) => `${r.sugar.toLocaleString('de-DE')} g` },
              { key: 'rate', label: 'Satz je Liter', type: 'number', wide: true, sortable: false, render: (r) => { const rate = rateOf(r.sugar); return rate ? formatEuro(rate.cents) : 'steuerfrei' } },
              { key: 'litres', label: 'Menge', type: 'number', render: (r) => litres(r.litres) },
              { key: 'menu', label: '', width: 48, sortable: false, render: (r) => mayWrite && !locked(r) && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Ändern', onSelect: () => setRow(r) }, { label: 'Löschen', danger: true, onSelect: () => remove.mutate({ clientId: client.id, id: r.id }) }]} /> },
            ]} />
          </Card>
          {(has('warehouse') || has('maker') || has('buyer')) && (
            <Card title="Betrieb">
              <div className="grid gap-3">
                {(has('warehouse') || has('maker')) && <Switch checked={facts.small} disabled={!mayWrite} onChange={(small) => set({ small })} label="Kleiner unabhängiger Hersteller" hint="Höchstens 70.000 Liter gezuckerte Getränke im Kalenderjahr, dem Zoll nachgewiesen. Frei ist nur, was er selbst hergestellt hat. Der Vorteil ist eine De-minimis-Beihilfe: Alle zusammen dürfen in drei Jahren 300.000 € nicht übersteigen (§ 24 ZuckergetränkeStG)." />}
                {facts.small && <Produced key={`${year}:${facts.produced}`} year={year} value={facts.produced} disabled={!mayWrite} onSave={(produced) => set({ produced })} />}
                {has('maker') && <Switch checked={facts.makerMonthly} disabled={!mayWrite} onChange={(makerMonthly) => set({ makerMonthly })} label="Der Zoll lässt den Hersteller monatlich anmelden" hint="Auf Antrag, sonst ist die Steuer sofort fällig (§ 7 Abs. 4 ZuckergetränkeStG)." />}
                {has('buyer') && <Switch checked={facts.buyerMonthly} disabled={!mayWrite} onChange={(buyerMonthly) => set({ buyerMonthly })} label="Der Zoll lässt den Bezieher monatlich anmelden" hint="Auf Antrag und mit Sicherheit, sonst ist jede Lieferung sofort anzumelden (§ 14 Abs. 6 ZuckergetränkeStG)." />}
              </div>
            </Card>
          )}
        </>
      )}
      <Card title="Was noch offen ist">
        <p className="text-muted">Die Verordnung und der amtliche Vordruck waren am {formatDate(drinkLaw.checked)} noch nicht veröffentlicht. Sie regeln Nachweise, Aufzeichnungen und die Form der Anmeldung; Sätze, Schuldner und Fristen stehen im Gesetz und sind hier gerechnet (BGBl. 2026 I Nr. 393). Die größere Befreiung bis 1.000.000 Liter (§ 25) gilt erst, wenn die EU-Kommission sie genehmigt hat. Die Steuer bei der Einfuhr aus Drittländern läuft über die Zollanmeldung und gehört nicht hierher.</p>
      </Card>
      {row !== null && <RowDialog year={year} row={row === 'new' ? null : row} last={data.rows.at(-1) ?? null} onClose={() => setRow(null)} />}
      {filing && <FileDialog month={filing} onClose={() => setFiling(null)} />}
    </>
  )
}

const wayHints: Record<DrinkWay, string> = {
  warehouse: 'Mengen, die in diesem Monat das Steuerlager verlassen haben. Der Verbrauch im Lager zählt mit',
  maker: 'Nicht eintragen, was Gaststätte, Hofladen, Kiosk oder Reisegewerbe zum Verzehr vor Ort selbst herstellen (§ 7 Abs. 2)',
  buyer: 'Nicht eintragen, was nachweislich von einem unabhängigen Hersteller mit höchstens 70.000 Litern im Jahr kommt (§ 24 Abs. 3)',
  mailOrder: 'Für Händler mit Sitz in einem anderen EU-Staat oder ihren Steuervertreter',
}
function Produced({ year, value, disabled, onSave }: { year: number; value: number | null; disabled: boolean; onSave: (litres: number | null) => void }) {
  const [litres, setLitres] = useState(value)
  return (
    <Field label={`Hergestellt im Jahr ${year}, in Litern`} hint="Alle gezuckerten Getränke ab 5 g, auch was im Lager liegt oder ausgeführt wird. Im laufenden Jahr die erwartete Menge" className="max-w-sm">
      <NumberInput digits={2} value={litres} disabled={disabled} onChange={setLitres} onBlur={() => litres !== value && onSave(litres)} />
    </Field>
  )
}

function RowDialog({ year, row, last, onClose }: { year: number; row: Row | null; last: Row | null; onClose: () => void }) {
  const client = useClient()
  const from = row ?? last
  const [form, setForm] = useState({ month: from ? Number(from.month.slice(5)) : 1, way: from?.way ?? ('warehouse' as DrinkWay), product: row?.product ?? '', sugar: row?.sugar ?? null, litres: row?.litres ?? null, bought: Boolean(row?.bought) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.reliefs.saveDrink.useMutation({ success: 'Menge gespeichert', onSuccess: onClose })
  const { sugar, litres: amount } = form
  const rate = sugar === null ? null : rateOf(sugar)
  return (
    <Dialog open onClose={onClose} title={row ? 'Menge ändern' : 'Menge eintragen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="drink" disabled={sugar === null || !amount} busy={save.isPending}>Speichern</Button></>}>
      <Form id="drink" className="grid gap-4" onSubmit={() => sugar !== null && amount && save.mutate({ clientId: client.id, id: row?.id, month: `${year}-${String(form.month).padStart(2, '0')}`, way: form.way, product: form.product, sugar, litres: amount, bought: form.bought })}>
        <Field label="Wie die Steuer entsteht" hint={wayHints[form.way]}><Select value={form.way} onChange={(way) => set({ way })} options={Object.entries(drinkWays).map(([value, w]) => ({ value: value as DrinkWay, label: w.label }))} /></Field>
        <Fields>
          <Field label="Monat"><Select value={form.month} onChange={(month) => set({ month })} options={monthNames.map((label, i) => ({ value: i + 1, label: `${label} ${year}` }))} /></Field>
          <Field label="Getränk"><TextInput value={form.product} onChange={(product) => set({ product })} /></Field>
          <Field label="Zucker in g je 100 ml" hint={sugar === null ? 'Aus der Nährwerttabelle' : rate ? `${formatEuro(rate.cents)} je Liter` : 'Unter 5 g fällt keine Steuer an'}><NumberInput digits={2} value={sugar} onChange={(v) => set({ sugar: v })} /></Field>
          <Field label="Menge in Litern"><NumberInput digits={2} value={amount} onChange={(v) => set({ litres: v })} /></Field>
        </Fields>
        {form.way === 'warehouse' && <Switch checked={form.bought} onChange={(bought) => set({ bought })} label="Zugekauft, nicht selbst hergestellt" hint="Zählt für die Befreiung kleiner Hersteller nicht (§ 24 ZuckergetränkeStG)." />}
        <p className="text-sm text-muted">Bei Sirup und Konzentrat zählt der Zucker des fertig gemischten Getränks nach der Gebrauchsanleitung (§ 3 Abs. 2). Für die Liter nennt das Gesetz keine Umrechnung: Tragen Sie die Liter der verkauften Ware ein. Nicht steuerbar sind unter anderem Säfte ohne Zuckerzusatz, alkoholfreies Bier und die Waren in § 1 Abs. 3 bis 5.</p>
      </Form>
    </Dialog>
  )
}

function FileDialog({ month: m, onClose }: { month: Month; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const save = api.reliefs.fileDrinks.useMutation({ success: 'Anmeldung eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Ist angemeldet" hint={`${formatMonth(m.month)}, ${formatEuro(m.amount)}. Danach sind die Mengen dieses Monats gesperrt.`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="drink-file" disabled={!date} busy={save.isPending}>Eintragen</Button></>}>
      <Form id="drink-file" onSubmit={() => date && save.mutate({ clientId: client.id, month: m.month, way: m.way, date })}><Field label="Tag der Anmeldung"><DateInput value={date} onChange={setDate} /></Field></Form>
    </Dialog>
  )
}

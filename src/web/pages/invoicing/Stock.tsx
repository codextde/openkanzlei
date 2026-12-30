import { useState } from 'react'
import { Boxes, ClipboardList, FileText, Plus, ShoppingCart } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { unitShort } from '~/core/einvoice/units.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Menu, NumberInput, Page, Segmented, Select, Sheet, Stat, Stats, Table, Tabs, TextInput } from '../../kit/index.ts'
import { pathOf, PriceInput, StateBadge } from './shared.tsx'

type StockRow = Out<'invoicing', 'stock'>[number]
type Tab = 'stock' | 'moves' | 'orders'
const kinds = { opening: 'Anfangsbestand', receipt: 'Zugang', delivery: 'Lieferung', return: 'Rückgabe', correction: 'Entnahme / Korrektur', count: 'Inventur' }
const amount = (n: number, unit: string) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} ${unitShort(unit)}`
const missing = (r: StockRow) => r.minStock !== null && r.quantity - r.reserved + r.onOrder < r.minStock

export default function Stock() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const [, navigate] = useLocation()
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem('stock') as Tab | null) ?? 'stock')
  const [dialog, setDialog] = useState<'move' | 'count' | null>(null)
  const [article, setArticle] = useState<StockRow | null>(null)
  const stock = api.invoicing.stock.use({ clientId: client.id })
  const orders = api.invoicing.list.use({ clientId: client.id, kinds: ['purchase'] })
  const order = api.invoicing.orderMissing.useMutation({ success: (r) => r.ids.length === 1 ? 'Eine Bestellung als Entwurf angelegt' : `${r.ids.length} Bestellungen als Entwurf angelegt`, onSuccess: () => choose('orders') })
  const choose = (value: Tab) => (sessionStorage.setItem('stock', value), setTab(value))
  const low = stock.data?.filter(missing) ?? []
  return (
    <Page title="Lager und Bestellungen" actions={mayWrite && <>
      <Menu trigger={(p) => <Button icon={ClipboardList} {...p}>Inventur</Button>} items={[{ label: 'Gezählte Mengen eintragen', icon: ClipboardList, onSelect: () => setDialog('count') }, { label: 'Bestandsliste als PDF', icon: FileText, href: fileUrl(`invoicing/${client.id}/inventory`) }]} />
      <Button onClick={() => setDialog('move')} disabled={!stock.data?.length}>Zu- oder Abgang</Button>
      <Button look="primary" icon={Plus} href={pathOf('purchase', 'neu')}>Neue Bestellung</Button>
    </>}>
      <Stats>
        <Stat label="Bestandswert" value={formatEuro((stock.data ?? []).reduce((n, r) => n + r.value, 0))} delta="gleitender Durchschnitt" />
        <Stat label="Unter Mindestbestand" value={low.length} tone={low.length ? 'warn' : 'plain'} delta={low.length ? 'nachbestellen' : 'alles da'} />
        <Stat label="Offene Bestellungen" value={orders.data?.filter((o) => o.state === 'open').length ?? 0} delta={formatEuro((orders.data ?? []).filter((o) => o.state === 'open').reduce((n, o) => n + o.netEuro, 0))} />
      </Stats>
      <Tabs value={tab} onChange={choose} items={[{ value: 'stock', label: 'Bestand', count: stock.data?.length }, { value: 'moves', label: 'Bewegungen' }, { value: 'orders', label: 'Bestellungen', count: orders.data?.length }]} />
      {tab === 'stock' && low.length > 0 && mayWrite && <Callout tone="warn" title={`${low.length} Artikel ${low.length === 1 ? 'ist' : 'sind'} unter dem Mindestbestand`}>
        {low.map((r) => r.name).join(', ')}
        <div className="mt-2"><Button size="sm" icon={ShoppingCart} busy={order.isPending} disabled={!low.some((r) => r.supplierId)} onClick={() => order.mutate({ clientId: client.id })}>Bestellungen vorbereiten</Button></div>
      </Callout>}
      <Card flush>
        {tab === 'stock' && (
          <Table rows={stock.data} rowKey={(r) => r.articleId} onRow={setArticle} height="calc(100dvh - 330px)" empty={<Empty icon={Boxes} title="Noch kein Lagerbestand" action={mayWrite && <Button href="/auftrag/artikel">Zu den Artikeln</Button>}>Schalten Sie beim Artikel „Bestand führen“ ein. Lieferungen, Wareneingänge und Inventuren ändern ihn dann von selbst.</Empty>} columns={[
            { key: 'number', label: 'Nummer', width: 100, wide: true }, { key: 'name', label: 'Artikel', render: (r) => <>{r.name}{missing(r) && <span className="ml-2"><Badge tone="warn">knapp</Badge></span>}{r.quantity < 0 && <span className="ml-2"><Badge tone="bad">negativ</Badge></span>}</> },
            { key: 'quantity', label: 'Bestand', type: 'number', width: 120, render: (r) => amount(r.quantity, r.unit) }, { key: 'reserved', label: 'Reserviert', type: 'number', width: 110, wide: true, render: (r) => (r.reserved ? amount(r.reserved, r.unit) : null) }, { key: 'onOrder', label: 'Bestellt', type: 'number', width: 110, wide: true, render: (r) => (r.onOrder ? amount(r.onOrder, r.unit) : null) },
            { key: 'minStock', label: 'Minimum', type: 'number', width: 100, wide: true }, { key: 'cost', label: 'Einstandspreis', type: 'money', width: 130, wide: true }, { key: 'value', label: 'Wert', type: 'money', width: 120, total: true },
          ]} />
        )}
        {tab === 'moves' && <Moves />}
        {tab === 'orders' && (
          <Table rows={orders.data} rowKey={(r) => r.id} onRow={(r) => navigate(pathOf('purchase', r.id))} empty={<Empty icon={ShoppingCart} title="Noch keine Bestellung" action={mayWrite && <Button icon={Plus} href={pathOf('purchase', 'neu')}>Neue Bestellung</Button>}>Bestellungen an Lieferanten gehen als PDF hinaus; der Wareneingang erhöht den Bestand.</Empty>} columns={[
            { key: 'number', label: 'Nummer', width: 140, className: 'whitespace-nowrap', render: (r) => r.number ?? <span className="text-faint">Entwurf</span> }, { key: 'date', label: 'Datum', type: 'date', width: 110, wide: true }, { key: 'customer', label: 'Lieferant' }, { key: 'subject', label: 'Bezeichnung', wide: true }, { key: 'state', label: 'Stand', width: 120, render: (r) => <StateBadge state={r.state} /> }, { key: 'netEuro', label: 'Netto', type: 'money', width: 130 },
          ]} />
        )}
      </Card>
      {article && <Sheet open size="lg" title={article.name} hint={`Bestand ${amount(article.quantity, article.unit)}, Wert ${formatEuro(article.value)}`} onClose={() => setArticle(null)}><Moves articleId={article.articleId} /></Sheet>}
      {dialog === 'move' && <MoveDialog rows={stock.data ?? []} onClose={() => setDialog(null)} />}
      {dialog === 'count' && <CountSheet rows={stock.data ?? []} onClose={() => setDialog(null)} />}
    </Page>
  )
}

function Moves({ articleId }: { articleId?: number }) {
  const client = useClient()
  const moves = api.invoicing.moves.use({ clientId: client.id, articleId })
  return (
    <Table rows={moves.data} rowKey={(m) => m.id} height={articleId ? undefined : 'calc(100dvh - 330px)'} empty={<Empty title="Noch keine Bewegung" />} columns={[
      { key: 'date', label: 'Datum', type: 'date', width: 110 }, ...(articleId ? [] : [{ key: 'article', label: 'Artikel' }]), { key: 'kind', label: 'Art', width: 170, render: (m) => kinds[m.kind] }, { key: 'text', label: 'Bemerkung', wide: true, render: (m) => <span className="text-muted">{m.text}</span> },
      { key: 'cost', label: 'Preis', type: 'money', width: 100, wide: true }, { key: 'quantity', label: 'Menge', type: 'number', width: 120, render: (m) => <span className={m.quantity < 0 ? 'text-bad' : ''}>{m.quantity > 0 ? '+' : ''}{amount(m.quantity, m.unit)}</span> },
    ]} />
  )
}

function MoveDialog({ rows, onClose }: { rows: StockRow[]; onClose: () => void }) {
  const client = useClient()
  const [articleId, setArticle] = useState<number | null>(null)
  const [way, setWay] = useState<'in' | 'out'>('in')
  const [date, setDate] = useState<string | null>(today())
  const [quantity, setQuantity] = useState<number | null>(null)
  const [cost, setCost] = useState<number | null>(null)
  const [text, setText] = useState('')
  const add = api.invoicing.addMove.useMutation({ success: 'Gebucht', onSuccess: onClose })
  const row = rows.find((r) => r.articleId === articleId)
  return (
    <Dialog open title="Zu- oder Abgang" hint="Für alles, was nicht über Bestellung, Lieferschein oder Rechnung läuft." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!articleId || !quantity || !date} busy={add.isPending} onClick={() => add.mutate({ clientId: client.id, articleId: articleId!, date: date!, kind: way === 'in' ? 'receipt' : 'correction', quantity: Math.abs(quantity!) * (way === 'in' ? 1 : -1), cost: way === 'in' ? (cost ?? row?.cost ?? null) : null, text: text || null })}>Buchen</Button></>}>
      <div className="grid gap-3.5">
        <div><Segmented value={way} onChange={setWay} items={[{ value: 'in', label: 'Zugang' }, { value: 'out', label: 'Abgang' }]} /></div>
        <Field label="Artikel"><Select value={articleId} options={rows.map((r) => ({ value: r.articleId, label: `${r.number} ${r.name}` }))} onChange={setArticle} /></Field>
        <Fields columns={way === 'in' ? 3 : 2}>
          <Field label="Datum"><DateInput value={date} onChange={setDate} /></Field>
          <Field label={`Menge${row ? ` in ${unitShort(row.unit)}` : ''}`}><NumberInput digits={3} value={quantity} onChange={setQuantity} /></Field>
          {way === 'in' && <Field label="Preis je Einheit, netto"><PriceInput value={cost ?? row?.cost ?? null} onChange={setCost} /></Field>}
        </Fields>
        <Field label="Bemerkung"><TextInput placeholder={way === 'in' ? 'Barkauf Baumarkt' : 'Verbrauch, Bruch, Schwund'} value={text} onChange={setText} /></Field>
      </div>
    </Dialog>
  )
}

function CountSheet({ rows, onClose }: { rows: StockRow[]; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [counted, setCounted] = useState<Record<number, number | null>>({})
  const count = api.invoicing.count.useMutation({ success: (r) => `${r.changed} Bestände berichtigt`, onSuccess: onClose })
  const entries = Object.entries(counted).filter((e): e is [string, number] => e[1] !== null)
  return (
    <Sheet open size="lg" title="Inventur" hint="Nur gezählte Artikel eintragen. Die Differenz wird als Inventur gebucht." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!entries.length || !date} busy={count.isPending} onClick={() => count.mutate({ clientId: client.id, date: date!, counts: entries.map(([articleId, quantity]) => ({ articleId: Number(articleId), quantity })) })}>{entries.length} Artikel übernehmen</Button></>}>
      <div className="grid gap-4">
        <Fields><Field label="Gezählt am"><DateInput value={date} onChange={setDate} /></Field></Fields>
        <Table rows={rows} rowKey={(r) => r.articleId} columns={[
          { key: 'name', label: 'Artikel' }, { key: 'quantity', label: `Bestand ${formatDate(today())}`, type: 'number', width: 160, render: (r) => amount(r.quantity, r.unit) },
          { key: 'counted', label: 'Gezählt', type: 'number', width: 130, sortable: false, render: (r) => <NumberInput aria-label={`Gezählt ${r.name}`} digits={3} value={counted[r.articleId] ?? null} onChange={(v) => setCounted({ ...counted, [r.articleId]: v })} /> },
          { key: 'difference', label: 'Differenz', type: 'number', width: 110, sortable: false, render: (r) => { const c = counted[r.articleId]; return c === null || c === undefined ? null : (c - r.quantity).toLocaleString('de-DE', { signDisplay: 'exceptZero', maximumFractionDigits: 3 }) } },
        ]} />
      </div>
    </Sheet>
  )
}

import { MoreHorizontal, Plus, Tags } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { year as yearOf } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { goodsKinds, marginLimit, marginOf, totalLabel } from '~/core/vat/margin.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, confirm, Empty, Menu, Output, Segmented, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { Muted } from '../vat/parts.tsx'
import { GoneDialog, ItemDialog, SellDialog, SettingsDialog, TakeBackDialog } from './GoodsDialogs.tsx'

export type Item = Out<'margin', 'goods'>['rows'][number]
type Deal = Item['deals'][number]
interface Row {
  item: Item
  deal: Deal | null
}
const schemes: Record<Deal['scheme'], string> = { single: 'Einzeldifferenz', total: 'Gesamtdifferenz', flat: 'Pauschal 30 %', normal: 'mit Umsatzsteuer' }

export function Goods({ year }: { year: number }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('rewe:write')
  const mayInvoice = useCan('auftrag:write')
  const maySet = useCan('steuern:write')
  const { data } = api.margin.goods.use({ clientId: client.id, year })
  const [view, setView] = useState<'stock' | 'sold'>('stock')
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'sell' | 'gone'; item: Item | null } | { kind: 'back'; item: Item; deal: Deal } | { kind: 'settings' } | null>(null)
  const remove = api.margin.removeItem.useMutation({ success: 'Gelöscht. Die Buchung des Ankaufs ist mit weg.' })
  const back = api.margin.setGone.useMutation({ success: 'Wieder im Bestand.' })
  if (!data) return <Spinner />
  const stock = data.rows.filter((r) => r.state === 'stock')
  const sold: Row[] = data.rows.flatMap((item) => [...item.deals.filter((d) => yearOf(d.date) === year).map((deal) => ({ item, deal })), ...(item.goneOn && yearOf(item.goneOn) === year ? [{ item, deal: null }] : [])]).sort((a, b) => (b.deal?.date ?? b.item.goneOn!).localeCompare(a.deal?.date ?? a.item.goneOn!))
  const taxed = [...sold.flatMap((r) => (r.deal?.margin ? [r.deal.margin] : [])), ...data.totals.map((t) => t.margin)]
  const margin = marginOf(sum(taxed))
  const actions = ({ item, deal }: Row) => (
    <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label={`${item.name} bearbeiten`} {...p} onClick={() => p.onClick()} />} items={[
      item.state === 'stock' && mayInvoice && { label: 'Rechnung schreiben', onSelect: () => navigate(`/rechnungen/neu?stueck=${item.id}`) },
      item.state === 'stock' && { label: 'Verkauf ohne Rechnung eintragen', onSelect: () => setDialog({ kind: 'sell', item }) },
      { label: 'Ankauf ändern', onSelect: () => setDialog({ kind: 'edit', item }) },
      deal !== null && !deal.cancelled && (deal.docId ? { label: 'Rechnung öffnen', onSelect: () => navigate(`/rechnungen/${deal.docId}`) } : { label: 'Käufer gibt es zurück', onSelect: () => setDialog({ kind: 'back', item, deal }) }),
      item.state === 'stock' && { label: 'Verloren oder entnommen', onSelect: () => setDialog({ kind: 'gone', item }) },
      item.state === 'gone' && { label: 'Ist doch noch da', onSelect: () => back.mutate({ clientId: client.id, id: item.id, gone: null }) },
      item.deals.length === 0 && { label: 'Löschen', danger: true, onSelect: () => void confirm({ title: `${item.name} löschen?`, text: 'Das geht nur, solange das Stück auf keiner Rechnung steht.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: item.id })) },
    ]} />
  )
  return (
    <>
      <Stats>
        <Stat label="Noch da" value={formatEuro(sum(stock.filter((r) => !r.lot).map((r) => r.price)))} delta={stock.length === 1 ? 'ein Stück, zum Einkaufspreis' : `${stock.length} Stücke, zum Einkaufspreis`} />
        <Stat label={`Differenz ${year}`} value={formatEuro(margin.gross)} delta={data.total ? 'Einzel- und Gesamtdifferenz' : 'jedes Stück für sich'} />
        <Stat label="Umsatzsteuer daraus" value={formatEuro(margin.tax)} delta="19 %, in Kennzahl 81" />
      </Stats>
      <Toolbar>
        <Segmented value={view} onChange={setView} items={[{ value: 'stock', label: `Noch da (${stock.length})` }, { value: 'sold', label: `Verkauft ${year} (${sold.length})` }]} label="Ansicht" />
        <Spacer />
        <Output files={[{ label: 'Aufzeichnungen als PDF', href: fileUrl(`margin/${client.id}/goods/${year}/pdf`) }, { label: 'CSV', href: fileUrl(`margin/${client.id}/goods/${year}/csv`) }]} disabled={data.rows.length === 0} />
        {maySet && <Button onClick={() => setDialog({ kind: 'settings' })}>Einstellungen</Button>}
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setDialog({ kind: 'edit', item: null })}>Ankauf eintragen</Button>}
      </Toolbar>
      <Card flush>
        {view === 'stock' ? (
          <Table rows={stock} rowKey={(r) => r.id} onRow={mayWrite ? (item) => setDialog({ kind: 'edit', item }) : undefined} height="calc(100dvh - 380px)" sort={{ key: 'boughtOn', down: true }}
            empty={<Empty icon={Tags} title="Noch keine Ware">Tragen Sie ein, was Sie ohne Umsatzsteuer einkaufen, zum Beispiel von Privatpersonen. Beim Verkauf rechnet das Programm die Steuer aus der Differenz.</Empty>}
            columns={[
              { key: 'number', label: 'Nummer', width: 130, wide: true },
              { key: 'name', label: 'Gegenstand', render: (r) => <>{r.name}{r.lot && <span className="ml-2"><Badge>Posten</Badge></span>}<span className="block text-sm text-muted">{goodsKinds[r.kind].label}{r.seller ? `, von ${r.seller}` : ''}</span></> },
              { key: 'boughtOn', label: 'Ankauf', type: 'date', width: 110, wide: true }, { key: 'price', label: 'Einkaufspreis', type: 'money', width: 130, total: true },
              ...(mayWrite ? [{ key: 'menu', label: '', width: 48, sortable: false, render: (item: Item) => <span onClick={(e) => e.stopPropagation()}>{actions({ item, deal: null })}</span> }] : []),
            ]} />
        ) : (
          <Table rows={sold} rowKey={(r) => `${r.item.id}-${r.deal?.saleId ?? 'gone'}`} height="calc(100dvh - 380px)" empty={<Empty icon={Tags} title={`${year} noch nichts verkauft`} />} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 104, value: (r) => r.deal?.date ?? r.item.goneOn },
            { key: 'name', label: 'Gegenstand', value: (r) => r.item.name, render: ({ item, deal }) => <>{item.name}{deal?.cancelled && <span className="ml-2"><Badge tone="warn">storniert</Badge></span>}{!deal && <span className="ml-2"><Badge>{item.goneWhy === 'private' ? 'entnommen' : 'verloren'}</Badge></span>}<span className="block text-sm text-muted">{[item.number, deal?.number, deal?.buyer].filter(Boolean).join(', ')}</span></> },
            { key: 'scheme', label: 'Verfahren', width: 150, wide: true, value: (r) => (r.deal ? schemes[r.deal.scheme] : '') },
            { key: 'cost', label: 'Einkauf', type: 'money', width: 104, wide: true, value: (r) => (r.item.lot ? null : r.item.price) }, { key: 'price', label: 'Verkauf', type: 'money', width: 104, value: (r) => r.deal?.price ?? null, total: true },
            { key: 'margin', label: 'Differenz', type: 'money', width: 104, wide: true, value: (r) => r.deal?.margin ?? null, total: true }, { key: 'tax', label: 'Steuer', type: 'money', width: 96, value: (r) => r.deal?.tax ?? null, total: true },
            ...(mayWrite ? [{ key: 'menu', label: '', width: 48, sortable: false, render: (r: Row) => actions(r) }] : []),
          ]} />
        )}
      </Card>
      {data.totals.length > 0 && (
        <Card flush title={`Gesamtdifferenz, Einkaufspreise bis ${formatEuro(marginLimit(`${year}-12-31`))}`}>
          <Table rows={data.totals} rowKey={(t) => `${t.period} ${t.of}`} columns={[
            { key: 'period', label: 'Zeitraum', value: totalLabel }, { key: 'sales', label: 'Verkäufe', type: 'money', width: 116, total: true }, { key: 'purchases', label: 'Einkäufe', type: 'money', width: 116, total: true },
            { key: 'difference', label: 'Unterschied', type: 'money', width: 116, wide: true, total: true }, { key: 'margin', label: 'Zu versteuern', type: 'money', width: 120, total: true }, { key: 'tax', label: 'Steuer', type: 'money', width: 100, value: (t) => marginOf(t.margin).tax, total: true },
          ]} />
        </Card>
      )}
      <Muted>{data.total ? 'Ein Verlust in einem Zeitraum mindert spätere Zeiträume desselben Jahres, aber nicht das nächste Jahr. Kommt ein Stück erst im nächsten Jahr zurück, geht dann die Steuer des alten Jahres zurück. ' : 'Ein Verlust bei einem Stück mindert die Steuer auf ein anderes nicht. '}Auf der Rechnung steht keine Umsatzsteuer, sondern „{goodsKinds.used.de}“ (§ 14a Abs. 6 UStG). Tragen Sie zu einem Einkauf etwas nach, obwohl die Voranmeldung schon abgegeben ist, zählt der Unterschied heute.</Muted>
      {dialog?.kind === 'edit' && <ItemDialog item={dialog.item} total={data.total} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'sell' && <SellDialog item={dialog.item!} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'gone' && <GoneDialog item={dialog.item!} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'back' && <TakeBackDialog item={dialog.item} deal={dialog.deal} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'settings' && <SettingsDialog year={year} total={data.total} settings={data.settings} onClose={() => setDialog(null)} />}
    </>
  )
}

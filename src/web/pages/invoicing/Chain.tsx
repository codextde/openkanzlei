import { useState } from 'react'
import { FileSignature, Layers, Plus } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import type { SalesKind } from '~/core/einvoice/sales.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Empty, Page, SearchInput, Segmented, Spacer, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { pathOf, type Row, StateBadge } from './shared.tsx'

type Kind = Extract<SalesKind, 'quote' | 'order' | 'delivery'>
const texts: Record<Kind, { tab: string; add: string; empty: string; hint: string }> = {
  quote: { tab: 'Angebote', add: 'Neues Angebot', empty: 'Noch kein Angebot', hint: 'Aus einem Angebot wird mit einem Klick ein Auftrag oder eine Rechnung.' },
  order: { tab: 'Aufträge', add: 'Neuer Auftrag', empty: 'Noch kein Auftrag', hint: 'Der Auftrag merkt sich, was geliefert und berechnet ist. Daraus entstehen Lieferscheine, Abschläge und die Schlussrechnung.' },
  delivery: { tab: 'Lieferscheine', add: 'Neuer Lieferschein', empty: 'Noch kein Lieferschein', hint: 'Mehrere Lieferscheine eines Kunden lassen sich zu einer Sammelrechnung zusammenfassen.' },
}

export default function Chain() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const [, navigate] = useLocation()
  const [kind, setKind] = useState<Kind>(() => (sessionStorage.getItem('chain') as Kind | null) ?? 'quote')
  const [show, setShow] = useState<'open' | 'all'>('open')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const list = api.invoicing.list.use({ clientId: client.id, kinds: ['quote', 'order', 'delivery'] })
  const collect = api.invoicing.createFrom.useMutation({ success: 'Sammelrechnung als Entwurf angelegt', onSuccess: ({ id }) => navigate(pathOf('invoice', id)) })
  const alive = (r: Row) => ['draft', 'open', 'partly', 'expired'].includes(r.state)
  const ofKind = list.data?.filter((r) => r.kind === kind)
  const rows = ofKind?.filter((r) => (show === 'all' || alive(r)) && `${r.number} ${r.customer} ${r.subject}`.toLowerCase().includes(search.trim().toLowerCase()))
  const chosen = rows?.filter((r) => selected.has(r.id)) ?? []
  const customers = new Set(chosen.map((r) => r.partnerId))
  const choose = (value: Kind) => (sessionStorage.setItem('chain', value), setKind(value), setSelected(new Set()))
  const t = texts[kind]

  return (
    <Page title="Angebote und Aufträge" actions={mayWrite && <Button look="primary" icon={Plus} href={pathOf(kind, 'neu')}>{t.add}</Button>}>
      <Card>
        <div className="-mx-4 -mb-4 pt-1">
          <div className="px-4"><Tabs value={kind} onChange={choose} items={(Object.keys(texts) as Kind[]).map((k) => ({ value: k, label: texts[k].tab, count: list.data?.filter((r) => r.kind === k && alive(r)).length }))} /></div>
          <div className="px-4 py-3"><Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Nummer, Kunde" /><Spacer /><Segmented value={show} onChange={setShow} items={[{ value: 'open', label: 'Laufende' }, { value: 'all', label: 'Alle' }]} /></Toolbar></div>
          {chosen.length > 0 && (
            <div className="px-4 pb-3"><Callout title={customers.size > 1 ? 'Eine Rechnung geht nur an einen Kunden' : `${chosen.length} Lieferscheine von ${chosen[0]!.customer}`} actions={<Button size="sm" look="primary" icon={Layers} disabled={customers.size > 1} busy={collect.isPending} onClick={() => collect.mutate({ clientId: client.id, ids: chosen.map((r) => r.id), kind: 'invoice' })}>{chosen.length > 1 ? 'Sammelrechnung schreiben' : 'Rechnung schreiben'}</Button>} /></div>
          )}
          <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => navigate(pathOf(r.kind, r.id))} height="calc(100dvh - 260px)" selection={kind === 'delivery' && mayWrite ? { selected, onChange: setSelected, disabled: (r) => r.state !== 'open' } : undefined}
            empty={<Empty icon={FileSignature} title={ofKind?.length ? 'Nichts gefunden' : t.empty} action={mayWrite && !ofKind?.length && <Button icon={Plus} href={pathOf(kind, 'neu')}>{t.add}</Button>}>{t.hint}</Empty>}
            columns={[
              { key: 'number', label: 'Nummer', width: 140, wide: true, className: 'whitespace-nowrap', render: (r) => r.number ?? <span className="text-faint">Entwurf</span> },
              { key: 'date', label: 'Datum', type: 'date', width: 110, wide: true },
              { key: 'customer', label: 'Kunde', render: (r) => <span className="block max-w-[33vw] md:max-w-[280px] truncate">{r.customer}<span className="block md:hidden text-sm text-muted truncate">{r.number ?? 'Entwurf'}, {formatDate(r.date).slice(0, 6)}</span></span> },
              { key: 'subject', label: 'Bezeichnung', wide: true, render: (r) => <span className="block max-w-[280px] truncate text-muted">{r.subject}</span> },
              ...(kind === 'quote' ? [{ key: 'validUntil', label: 'Gültig bis', type: 'date' as const, width: 110, wide: true }] : []),
              { key: 'state', label: 'Stand', width: 120, render: (r) => <StateBadge state={r.state} kind={r.kind} /> },
              { key: 'netEuro', label: 'Netto', type: 'money', width: 130, total: true },
            ]} />
        </div>
      </Card>
      <p className="text-muted -mt-1">{t.hint} {kind === 'delivery' && 'Wählen Sie dafür offene Lieferscheine aus.'}</p>
    </Page>
  )
}

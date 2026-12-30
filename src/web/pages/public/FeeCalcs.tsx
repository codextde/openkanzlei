import { Calculator, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, confirm, Empty, Facts, Field, Sheet, Spacer, Stat, Stats, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { FeeCalcSheet } from './FeeCalcSheet.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

export type Calc = Out<'public', 'feeCalcs'>[number]
export const perUnit = (cents: number) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €`

export function FeeCalcs(scope: TownScope) {
  const { clientId, info } = scope
  const { data } = api.public.feeCalcs.use({ clientId })
  const [shown, setShown] = useState<number | null>(null)
  const [editing, setEditing] = useState<Calc | 'new' | null>(null)
  const mayWrite = useCan('rewe:write')
  const calc = data?.find((c) => c.id === shown)
  return (
    <>
      <Toolbar><span className="text-muted">Kosten decken, nicht überschreiten: {info.texts.feeLaw}</span><Spacer />{mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Gebühr kalkulieren</Button>}</Toolbar>
      <Card flush>
        <Table<Calc>
          rows={data} rowKey={(c) => c.id} onRow={(c) => setShown(c.id)}
          columns={[{ key: 'name', label: 'Kalkulation', render: (c) => <span className="block py-1">{c.name}<span className="block text-sm text-muted">{c.product} {info.products.find((p) => p.nr === c.product)?.name}</span></span> }, { key: 'from', label: 'Zeitraum', wide: true, render: (c) => (c.from === c.to ? c.from : `${c.from} bis ${c.to}`) }, { key: 'needed', label: 'Zu decken im Jahr', type: 'money', wide: true, value: (c) => c.result.needed, render: (c) => formatEuro(c.result.needed) }, { key: 'rates', label: 'Gebühr', sortable: false, render: (c) => c.result.tariffs.map((t) => <span key={t.key} className="block whitespace-nowrap tabular-nums">{perUnit(t.rate)}{t.unit && ` je ${t.unit}`}</span>) }]}
          empty={<Empty icon={Calculator} title="Noch keine Kalkulation" action={mayWrite && <Button onClick={() => setEditing('new')}>Gebühr kalkulieren</Button>}>Kosten, Abschreibungen und Mengen kommen aus Büchern, Anlagen und Objekten. Sie ergänzen nur, was sich ändert.</Empty>}
        />
      </Card>
      {calc && <CalcView scope={scope} calc={calc} onEdit={() => { setEditing(calc); setShown(null) }} onClose={() => setShown(null)} />}
      {editing && <FeeCalcSheet scope={scope} calc={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function CalcView({ scope: { clientId, year, info }, calc: c, onEdit, onClose }: { scope: TownScope; calc: Calc; onEdit: () => void; onClose: () => void }) {
  const mayWrite = useCan('rewe:write')
  const mayLevy = useCan('steuern:write')
  const [applying, setApplying] = useState(false)
  const [law, setLaw] = useState('')
  const within = year >= c.from && year <= c.to
  const { data: actual } = api.public.feeResult.use(within ? { clientId, id: c.id, year } : false)
  const apply = api.public.applyFeeCalc.useMutation({ success: (r) => `${r.count} ${r.count === 1 ? 'Satz' : 'Sätze'} übernommen`, onSuccess: () => setApplying(false) })
  const reserve = api.public.postFeeReserve.useMutation({ success: (r) => `${formatEuro(r.amount)} in den Sonderposten eingestellt` })
  const remove = api.public.removeFeeCalc.useMutation({ success: 'Kalkulation gelöscht', onSuccess: onClose })
  const total = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0)
  return (
    <Sheet
      open size="lg" title={c.name} hint={c.from === c.to ? `Jahr ${c.from}` : `${c.from} bis ${c.to}`} onClose={onClose}
      footer={<>{mayWrite && <Button look="danger" onClick={async () => { if (await confirm({ title: 'Kalkulation löschen?', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: c.id }) }}>Löschen</Button>}{mayWrite && <Button onClick={onEdit}>Bearbeiten</Button>}{mayLevy && <Button look="primary" onClick={() => setApplying(true)}>Sätze übernehmen</Button>}</>}
    >
      <div className="flex flex-col gap-4">
        <Facts items={[['Laufende Kosten', formatEuro(total(c.data.costs))], ['Abschreibungen', formatEuro(c.data.depreciation)], ['Kalkulatorische Zinsen', `${formatEuro(c.result.interest)} (${c.data.interestRate.toLocaleString('de-DE')} % auf ${formatEuro(Math.max(0, c.data.capital - c.data.foreignCapital))})`], ['Andere Erträge', formatEuro(0 - total(c.data.income))], ...(c.result.publicPart ? [['Anteil der Allgemeinheit', formatEuro(-c.result.publicPart)] as [string, string]] : []), ...(c.data.carried ? [[c.data.carried > 0 ? 'Überdeckung der Vorjahre, gesamt' : 'Unterdeckung der Vorjahre, gesamt', formatEuro(Math.abs(c.data.carried))] as [string, string]] : []), ['Zu decken im Jahr', <b key="n">{formatEuro(c.result.needed)}</b>]]} />
        <Card title="Gebührensätze" flush><Table rows={c.result.tariffs} rowKey={(t) => t.key} columns={[{ key: 'label', label: 'Satz' }, { key: 'quantity', label: 'Menge im Jahr', type: 'number', wide: true, render: (t) => `${t.quantity.toLocaleString('de-DE')} ${t.unit}` }, { key: 'rate', label: 'Je Einheit', type: 'number', render: (t) => perUnit(t.rate) }, { key: 'yield', label: 'Aufkommen', type: 'money', total: true, wide: true }]} /></Card>
        {actual && (
          <Card title={`Nachkalkulation ${year}`}>
            <div className="flex flex-col gap-3 items-start">
              <Stats><Stat label="Kosten" value={formatEuro(actual.cost)} /><Stat label="Gebühren" value={formatEuro(actual.income)} /><Stat label={actual.difference < 0 ? 'Unterdeckung' : 'Überdeckung'} value={formatEuro(Math.abs(actual.difference))} tone={actual.difference < 0 ? 'warn' : 'good'} /></Stats>
              <p className="text-muted">{!info.feePeriod ? 'Bis wann Überdeckungen und Unterdeckungen auszugleichen sind, regelt das Abgabenrecht des Landes.' : actual.difference > 0 ? `Überdeckungen gehen ${info.feePeriod.back} an die Zahlenden zurück.` : `Unterdeckungen ${info.feePeriod.shortfall} ${info.feePeriod.back} ausgeglichen werden und stehen im Anhang.`} ({actual.law})</p>
              {mayWrite && actual.difference > actual.posted && actual.difference > 0 && <Button busy={reserve.isPending} onClick={() => reserve.mutate({ clientId, id: c.id, year })}>Überdeckung in den Sonderposten einstellen</Button>}
              {actual.posted > 0 && <Callout tone="good">{formatEuro(actual.posted)} stehen im Sonderposten für den Gebührenausgleich.</Callout>}
            </div>
          </Card>
        )}
      </div>
      {applying && <FormDialog size="sm" title="Sätze übernehmen" hint={`Gültig ab 1. Januar ${c.from}`} action="Übernehmen" busy={apply.isPending} disabled={law.trim().length < 3} onClose={() => setApplying(false)} onSubmit={() => apply.mutate({ clientId, id: c.id, law })}><Field label="Satzung" hint="Die Kalkulation allein ändert keine Gebühr, das beschließt der Rat."><TextInput value={law} onChange={setLaw} placeholder="Gebührensatzung vom 12.12.2025" /></Field></FormDialog>}
    </Sheet>
  )
}

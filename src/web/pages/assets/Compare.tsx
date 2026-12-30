import { useState } from 'react'
import type { BookPlan } from '~/core/assets/depreciation.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Dialog, Field, Fields, Money, NumberInput, Spinner, Table } from '../../kit/index.ts'
import type { AssetDraft } from './draft.ts'

/** What each allowed method deducts and saves, side by side. */
export function Compare({ asset, onClose, onTake }: { asset: AssetDraft; onClose: () => void; onTake: (plan: BookPlan) => void }) {
  const client = useClient()
  const method = Object.values(asset.plans)[0]?.method
  const life = api.assets.lives.use({ clientId: client.id, query: asset.name }).data?.items.find((x) => x.key === asset.afaNo)
  const [years, setYears] = useState<number | null>(null)
  const months = Math.max(1, Math.round((years ?? (method && 'months' in method ? method.months / 12 : life?.years ?? 10)) * 12))
  const [i, set] = useState({ taxRate: client.corporation ? 30 : 35, interest: 4, independent: true, electricCar: false, small: true, digital: undefined as boolean | undefined })
  const { data, error } = api.assets.compare.use({ clientId: client.id, name: asset.name, acquired: asset.acquired, cost: asset.cost, months, movable: asset.type === 'movable', ...i })
  const longest = data?.choices.reduce((a, b) => (b.years.length > a.years.length ? b : a)).years.slice(0, 4) ?? []
  const best = data?.choices.reduce((a, b) => (b.presentValue > a.presentValue ? b : a))
  return (
    <Dialog open size="xl" onClose={onClose} title="Methoden vergleichen" hint={`${asset.name || 'Anlage'}, ${formatEuro(asset.cost)}`}>
      <Fields columns={3}>
        <Field label="Nutzungsdauer in Jahren"><NumberInput value={months / 12} onChange={setYears} /></Field>
        <Field label="Steuersatz in Prozent"><NumberInput value={i.taxRate} onChange={(v) => set({ ...i, taxRate: v ?? 0 })} /></Field>
        <Field label="Zinssatz in Prozent" hint="Für den Vorteil in heutigem Geld"><NumberInput value={i.interest} onChange={(v) => set({ ...i, interest: v ?? 0 })} /></Field>
      </Fields>
      <div className="flex flex-wrap gap-x-6 mt-2">
        <Checkbox checked={i.independent} onChange={(independent) => set({ ...i, independent })} label="Allein nutzbar" />
        <Checkbox checked={i.small} onChange={(small) => set({ ...i, small })} label="Gewinn im Vorjahr bis 200.000 €" />
        <Checkbox checked={i.electricCar} onChange={(electricCar) => set({ ...i, electricCar })} label="Reines E-Fahrzeug" />
        <Checkbox checked={i.digital ?? data?.choices.some((c) => c.key === 'digital') ?? false} onChange={(digital) => set({ ...i, digital })} label="Computer oder Software" />
      </div>
      <div className="mt-4 -mx-5">
        {error ? <p className="px-5 text-bad">{error.message}</p> : !data ? <Spinner /> : (
          <Table rows={data.choices} rowKey={(c) => c.key} columns={[
            { key: 'label', label: 'Methode', sortable: false, render: (c) => <div className="py-1.5"><div className={c === best ? 'font-semibold' : 'font-medium'}>{c.label}</div><div className="text-sm text-muted">{c.law}</div></div> },
            ...longest.map(({ name }, n) => ({ key: `y${n}`, label: name, type: 'money' as const, wide: n > 0, sortable: false, value: (c: (typeof data.choices)[number]) => c.years[n]?.amount ?? 0 })),
            { key: 'firstTax', label: 'Steuer im 1. Jahr', type: 'money', wide: true, sortable: false },
            { key: 'presentValue', label: 'Vorteil heute', type: 'money', render: (c) => <Money cents={c.presentValue} className={c === best ? 'font-semibold text-good' : ''} /> },
            { key: 'take', label: '', render: (c) => <Button size="sm" onClick={() => onTake(c.plan)}>Übernehmen</Button> },
          ]} />
        )}
      </div>
      <p className="mt-3 text-sm text-muted">Vorteil heute ist die gesparte Steuer aller Jahre, abgezinst. Sonderabschreibungen gibt es nur im Steuerrecht, im Handelsrecht zählt der wirkliche Verlauf der Nutzung.</p>
    </Dialog>
  )
}

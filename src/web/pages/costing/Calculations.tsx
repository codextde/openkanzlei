import { useState } from 'react'
import { Calculator, Plus, Trash2 } from 'lucide-react'
import { calculatePrice, type PriceInput } from '~/core/costing/overhead.ts'
import { formatCents, round } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, confirm, cx, Empty, Field, Fields, MoneyInput, NumberInput, Sheet, Table, TextInput } from '../../kit/index.ts'
import { ExportMenu, percent, useRange } from './shared.tsx'
import { localDay } from '~/core/dates.ts'

type Row = Out<'costing', 'calculations'>[number]

export function Calculations() {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.costing.calculations.use({ clientId })
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Kalkulation anlegen</Button>
  return (
    <>
      <Card flush className="overflow-hidden" title="Produktkalkulation" actions={data && data.length > 0 && add}>
        <Table<Row>
          rows={data} rowKey={(r) => r.id} onRow={setEditing}
          empty={<Empty icon={Calculator} title="Noch keine Kalkulation" action={add}>Vom Material und den Stunden über die Zuschlagssätze zum Preis.</Empty>}
          columns={[{ key: 'name', label: 'Produkt' }, { key: 'fullCost', label: 'Selbstkosten', type: 'money' }, { key: 'listPrice', label: 'Listenpreis netto', type: 'money' }, { key: 'updatedAt', label: 'Geändert', type: 'date', wide: true, value: (r) => localDay(r.updatedAt) }]}
        />
      </Card>
      {editing && <Editor row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Editor({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const { clientId } = useRange()
  const settings = api.costing.settings.use({ clientId })
  return settings.data ? <Form row={row} rates={settings.data.rates} onClose={onClose} /> : null
}

function Form({ row, rates, onClose }: { row: Row | null; rates: Out<'costing', 'settings'>['rates']; onClose: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const [name, setName] = useState(row?.name ?? '')
  const [data, setData] = useState<PriceInput>(() => row?.data ?? { material: [{ text: '', quantity: 1, price: 0 }], wages: [{ text: '', hours: 1, rate: 0 }], materialRate: rates.material, productionRate: rates.production, specialProduction: 0, adminRate: rates.admin, salesRate: rates.sales, specialSales: 0, profit: 10, cashDiscount: 0, commission: 0, discount: 0, vat: 19 })
  const set = (change: Partial<PriceInput>) => setData({ ...data, ...change })
  const save = api.costing.saveCalculation.useMutation({ success: 'Kalkulation gespeichert', onSuccess: onClose })
  const remove = api.costing.removeCalculation.useMutation({ success: 'Kalkulation gelöscht', onSuccess: onClose })
  const number = (key: { [K in keyof PriceInput]: PriceInput[K] extends number ? K : never }[keyof PriceInput], label: string) => <Field key={key} label={label}><NumberInput value={data[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  const editList = <K extends 'material' | 'wages'>(key: K, i: number, change: Partial<PriceInput[K][number]>) => set({ [key]: data[key].map((l, k) => (k === i ? { ...l, ...change } : l)) } as Partial<PriceInput>)
  return (
    <Sheet
      open size="xl" onClose={onClose} title={row?.name ?? 'Kalkulation anlegen'}
      footer={
        <>
          {row && mayWrite && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Kalkulation löschen?', action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: row.id })}>Löschen</Button>}
          {row && <ExportMenu base={`costing/${clientId}/kalkulation`} params={{ id: row.id }} />}
          {mayWrite && <Button look="primary" disabled={!name.trim()} busy={save.isPending} onClick={() => save.mutate({ clientId, id: row?.id, name, data })}>Speichern</Button>}
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid gap-5 content-start">
          <Field label="Produkt oder Leistung"><TextInput value={name} onChange={setName} autoFocus={!row} /></Field>
          <Lines title="Material" columns={['Material', 'Menge', 'Preis netto']} onAdd={() => set({ material: [...data.material, { text: '', quantity: 1, price: 0 }] })}>
            {data.material.map((l, i) => (
              <Line key={i} amount={round(l.quantity * l.price)} onRemove={() => set({ material: data.material.filter((_, k) => k !== i) })}>
                <TextInput aria-label="Material" value={l.text} onChange={(text) => editList('material', i, { text })} />
                <NumberInput aria-label="Menge" value={l.quantity} onChange={(v) => editList('material', i, { quantity: v ?? 0 })} />
                <MoneyInput aria-label="Preis" value={l.price} onChange={(v) => editList('material', i, { price: v ?? 0 })} />
              </Line>
            ))}
          </Lines>
          <Lines title="Fertigungslöhne" columns={['Tätigkeit', 'Stunden', 'Lohn je Stunde']} onAdd={() => set({ wages: [...data.wages, { text: '', hours: 1, rate: data.wages.at(-1)?.rate ?? 0 }] })}>
            {data.wages.map((l, i) => (
              <Line key={i} amount={round(l.hours * l.rate)} onRemove={() => set({ wages: data.wages.filter((_, k) => k !== i) })}>
                <TextInput aria-label="Tätigkeit" value={l.text} onChange={(text) => editList('wages', i, { text })} />
                <NumberInput aria-label="Stunden" value={l.hours} onChange={(v) => editList('wages', i, { hours: v ?? 0 })} />
                <MoneyInput aria-label="Lohn je Stunde" value={l.rate} onChange={(v) => editList('wages', i, { rate: v ?? 0 })} />
              </Line>
            ))}
          </Lines>
          <div>
            <div className="flex items-center justify-between mb-2"><h3 className="font-semibold">Zuschläge in Prozent</h3><Button size="sm" onClick={() => set({ materialRate: rates.material, productionRate: rates.production, adminRate: rates.admin, salesRate: rates.sales })}>Sätze aus dem BAB</Button></div>
            <Fields columns={4}>{[number('materialRate', 'Material'), number('productionRate', 'Fertigung'), number('adminRate', 'Verwaltung'), number('salesRate', 'Vertrieb'), number('profit', 'Gewinn'), number('cashDiscount', 'Skonto'), number('commission', 'Provision'), number('discount', 'Rabatt')]}</Fields>
          </div>
          <Fields columns={3}>
            <Field label="Sondereinzelkosten Fertigung"><MoneyInput value={data.specialProduction} onChange={(v) => set({ specialProduction: v ?? 0 })} /></Field>
            <Field label="Sondereinzelkosten Vertrieb"><MoneyInput value={data.specialSales} onChange={(v) => set({ specialSales: v ?? 0 })} /></Field>
            {number('vat', 'Umsatzsteuer in Prozent')}
          </Fields>
        </div>
        <table className="grid-table self-start">
          <tbody>
            {calculatePrice(data).filter((l) => l.total || l.amount !== 0).map((l) => (
              <tr key={l.key} className={cx(l.total && 'font-semibold [&>td]:bg-sunken')}><td>{l.label}{l.rate ? <span className="text-muted font-normal"> {percent(l.rate, 2)}</span> : null}</td><td className="text-right">{formatCents(l.amount)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Sheet>
  )
}

// On a phone the text takes a line of its own above the figures.
const grid = 'grid grid-cols-[1fr_1fr_92px_30px] md:grid-cols-[minmax(0,1fr)_76px_104px_92px_30px] gap-2 items-center max-md:[&>:first-child]:col-span-full max-md:[&:has(span:first-child)>:first-child]:hidden'
const Lines = ({ title, columns, onAdd, children }: { title: string; columns: string[]; onAdd: () => void; children: React.ReactNode }) => (
  <div>
    <div className="flex items-center justify-between mb-2"><h3 className="font-semibold">{title}</h3><Button size="sm" icon={Plus} onClick={onAdd}>Zeile</Button></div>
    <div className="grid gap-1.5">
      <div className={cx(grid, 'text-sm text-muted')}><span>{columns[0]}</span><span className="text-right">{columns[1]}</span><span className="text-right">{columns[2]}</span><span className="text-right">Betrag</span><span /></div>
      {children}
    </div>
  </div>
)
const Line = ({ amount, onRemove, children }: { amount: number; onRemove: () => void; children: React.ReactNode }) => (
  <div className={grid}>{children}<span className="text-right">{formatCents(amount)}</span><Button look="quiet" size="sm" icon={Trash2} aria-label="Zeile löschen" onClick={onRemove} /></div>
)

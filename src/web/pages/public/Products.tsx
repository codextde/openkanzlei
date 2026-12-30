import { Layers } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, Empty, Field, Fields, Switch, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { FormDialog, type Info, type TownScope } from './shared.tsx'

type Product = Info['products'][number]

export function Products(scope: TownScope) {
  const { info } = scope
  const [shown, setShown] = useState<Product | null>(null)
  const [frame, setFrame] = useState(false)
  const mayWrite = useCan('rewe:write')
  const area = (nr: string) => info.areas.find((a) => a.nr === nr)?.name ?? ''
  return (
    <>
      {mayWrite && <Toolbar><Button onClick={() => setFrame(true)}>Aus dem Produktrahmen übernehmen</Button></Toolbar>}
      <Card flush>
        <Table<Product>
          rows={info.products} rowKey={(p) => p.nr} onRow={mayWrite ? setShown : undefined}
          columns={[{ key: 'nr', label: 'Nummer', width: 90 }, { key: 'name', label: 'Produkt', render: (p) => <span className="flex items-baseline gap-2">{p.name}{!p.active && <Badge>Nicht mehr verwendet</Badge>}</span> }, { key: 'area', label: 'Produktbereich', wide: true, value: (p) => `${p.area} ${area(p.area)}` }, { key: 'responsible', label: 'Verantwortlich', wide: true }]}
          empty={<Empty icon={Layers} title="Noch keine Produkte" action={mayWrite && <Button look="primary" onClick={() => setFrame(true)}>Produktrahmen öffnen</Button>}>Jeder Ertrag und jeder Aufwand gehört zu einem Produkt. Beginnen Sie mit den Gruppen, die es in Ihrer Gemeinde gibt.</Empty>}
        />
      </Card>
      {shown && <ProductDialog scope={scope} product={shown} onClose={() => setShown(null)} />}
      {frame && <Frame scope={scope} onClose={() => setFrame(false)} />}
    </>
  )
}

export function ProductDialog({ scope: { clientId, info }, product, onClose }: { scope: TownScope; product?: Product; onClose: () => void }) {
  const [form, setForm] = useState({ nr: product?.nr ?? '', name: product?.name ?? '', responsible: product?.responsible ?? '', goal: product?.goal ?? '', active: product ? Boolean(product.active) : true })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveProduct.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.public.removeProduct.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const group = info.areas.flatMap((a) => a.groups).find((g) => form.nr.startsWith(g.nr))
  return (
    <FormDialog title={product ? `Produkt ${product.nr}` : 'Produkt anlegen'} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: product?.id, ...form, responsible: form.responsible || null, goal: form.goal || null })}>
      <Fields>
        <Field label="Nummer" hint={group ? group.name : `Nummer der Produktgruppe, bei Bedarf mit Unternummer: ${info.areas[0]!.groups[0]!.nr}.01`}><TextInput value={form.nr} disabled={Boolean(product)} onChange={(nr) => set({ nr })} /></Field>
        <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
      </Fields>
      <Field label="Verantwortlich"><TextInput value={form.responsible} onChange={(responsible) => set({ responsible })} /></Field>
      <Field label="Ziel" hint="Steht im Haushaltsplan über den Teilplänen."><TextArea rows={3} value={form.goal} onChange={(goal) => set({ goal })} /></Field>
      {product && <Switch checked={form.active} onChange={(active) => set({ active })} label="Wird verwendet" />}
      {product && <div><Button look="danger" size="sm" type="button" onClick={async () => (await confirm({ title: `Produkt ${product.nr} löschen?`, action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: product.id })}>Produkt löschen</Button></div>}
    </FormDialog>
  )
}

function Frame({ scope: { clientId, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const have = new Set(info.products.map((p) => p.nr))
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const add = api.public.addProducts.useMutation({ success: (r) => `${r.count} Produkte angelegt`, onSuccess: onClose })
  const toggle = (nr: string, on: boolean) => setChosen((old) => { const next = new Set(old); if (on) next.add(nr); else next.delete(nr); return next })
  return (
    <FormDialog size="lg" title="Produktrahmen" hint={`Produktbereiche und Produktgruppen für ${info.stateName}`} action={chosen.size === 1 ? 'Produkt anlegen' : `${chosen.size || ''} Produkte anlegen`.trim()} disabled={!chosen.size} busy={add.isPending} onClose={onClose} onSubmit={() => add.mutate({ clientId, groups: [...chosen] })}>
      {info.areas.filter((a) => a.groups.length).map((a) => (
        <section key={a.nr}>
          <h3 className="font-semibold mb-1.5">{a.nr} {a.name}</h3>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">{a.groups.map((g) => <Checkbox key={g.nr} checked={have.has(g.nr) || chosen.has(g.nr)} disabled={have.has(g.nr)} onChange={(on) => toggle(g.nr, on)} label={`${g.nr} ${g.name}`} />)}</div>
        </section>
      ))}
    </FormDialog>
  )
}

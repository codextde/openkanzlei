import { Plus, Wallet } from 'lucide-react'
import { useState } from 'react'
import { available, updatedPlan } from '~/core/public/budget.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Facts, Field, Progress, Segmented, Sheet, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Unit = Out<'public', 'control'>['units'][number]
type Pool = Out<'public', 'pools'>[number]

export function Funds(scope: TownScope) {
  const { clientId, year, info } = scope
  const { data } = api.public.control.use({ clientId, year })
  const { data: pools = [] } = api.public.pools.use({ clientId })
  const [filter, setFilter] = useState<'all' | 'short' | 'over'>('all')
  const [unit, setUnit] = useState<Unit | null>(null)
  const [pool, setPool] = useState<Pool | 'new' | null>(null)
  const mayWrite = useCan('rewe:write')
  if (!data) return <Spinner />
  const used = (u: Unit) => u.booked + u.pending + u.reserved
  const rows = data.units.filter((u) => updatedPlan(u) || used(u)).filter((u) => filter === 'all' || (filter === 'over' ? available(u) < 0 : available(u) < updatedPlan(u) * 0.1))
  return (
    <>
      {(!data.status || data.status === 'draft') && <Callout tone="warn" title="Vorläufige Haushaltsführung">Der Haushalt {year} ist noch nicht beschlossen. Bis dahin dürfen nur Aufwendungen entstehen, zu denen die Gemeinde rechtlich verpflichtet ist oder die sie für notwendige Aufgaben braucht ({info.texts.provisional}). Das Programm prüft in dieser Zeit keine Ansätze.</Callout>}
      <Toolbar>
        <Segmented value={filter} onChange={setFilter} label="Auswahl" items={[{ value: 'all', label: 'Alle' }, { value: 'short', label: 'Fast verbraucht' }, { value: 'over', label: 'Überzogen' }]} />
        <Spacer />
        {mayWrite && <Button icon={Plus} onClick={() => setPool('new')}>Budget bilden</Button>}
      </Toolbar>
      <Card flush>
        <Table<Unit>
          rows={rows} rowKey={(u) => u.key} onRow={setUnit} height={620}
          columns={[
            { key: 'name', label: 'Budget oder Ansatz', render: (u) => <span className="flex items-baseline gap-2 flex-wrap">{u.name}{u.kind === 'pool' && <Badge tone="accent">Deckungsfähig</Badge>}</span> },
            { key: 'plan', label: 'Fortgeschriebener Ansatz', type: 'number', wide: true, value: updatedPlan, render: (u) => <Whole cents={updatedPlan(u)} /> },
            { key: 'booked', label: 'Gebucht', type: 'number', wide: true, render: (u) => <Whole cents={u.booked} /> },
            { key: 'reserved', label: 'Gebunden', type: 'number', wide: true, value: (u) => u.reserved + u.pending, render: (u) => <Whole cents={u.reserved + u.pending} /> },
            { key: 'left', label: 'Verfügbar', type: 'number', value: available, render: (u) => <span className="font-medium"><Whole cents={available(u)} signed /></span> },
            { key: 'share', label: 'Verbraucht', width: 130, wide: true, value: (u) => (updatedPlan(u) ? used(u) / updatedPlan(u) : 1), render: (u) => <Progress value={Math.min(1, updatedPlan(u) ? used(u) / updatedPlan(u) : 1)} tone={available(u) < 0 ? 'warn' : 'accent'} /> },
          ]}
          empty={<Empty icon={Wallet} title={filter === 'all' ? 'Noch keine Ansätze' : 'Nichts in dieser Auswahl'}>{filter === 'all' ? 'Sobald der Haushaltsplan Ansätze hat, sehen Sie hier, was davon übrig ist.' : 'Alle Budgets haben noch Luft.'}</Empty>}
        />
      </Card>
      {pools.length > 0 && (
        <Card title="Budgets" flush>
          <Table<Pool> rows={pools} rowKey={(p) => p.id} onRow={mayWrite ? setPool : undefined} columns={[{ key: 'name', label: 'Name' }, { key: 'text', label: 'Umfasst' }, { key: 'income', label: 'Mehrerträge', wide: true, value: (p) => (p.income ? 'Weiten das Budget aus' : 'Bleiben außen vor') }]} />
        </Card>
      )}
      {unit && <UnitSheet unit={unit} onClose={() => setUnit(null)} />}
      {pool && <PoolDialog scope={scope} pool={pool === 'new' ? null : pool} onClose={() => setPool(null)} />}
    </>
  )
}

function UnitSheet({ unit: u, onClose }: { unit: Unit; onClose: () => void }) {
  const rows: [string, number][] = [['Ansatz im Haushaltsplan', u.plan], ['Nachträge', u.supplement], ['Aus dem Vorjahr übertragen', u.carried], ['Bewilligt und umgeschichtet', u.moved], ['Mehrerträge', u.income], ['Gesperrt oder ins Folgejahr übertragen', -u.locked], ['Gebucht', -u.booked], ['Festgestellt, noch nicht angeordnet', -u.pending], ['Vorgemerkt und beauftragt', -u.reserved]]
  return (
    <Sheet open size="sm" title={u.name} onClose={onClose}>
      <Facts items={[...rows.filter(([, n]) => n).map(([label, n]): [string, React.ReactNode] => [label, <span key={label} className="tabular-nums">{formatEuro(n)}</span>]), [<b key="l">Verfügbar</b>, <b key="v" className={available(u) < 0 ? 'text-bad tabular-nums' : 'tabular-nums'}>{formatEuro(available(u))}</b>]]} />
      {u.parts.length > 1 && <Card title="Darin enthalten" className="mt-4"><ul className="flex flex-col gap-1 text-sm">{u.parts.map(([product, account]) => <li key={`${product}${account}`}>Produkt {product}, Konto {account}</li>)}</ul></Card>}
    </Sheet>
  )
}

function PoolDialog({ scope: { clientId, info }, pool, onClose }: { scope: TownScope; pool: Pool | null; onClose: () => void }) {
  const [name, setName] = useState(pool?.name ?? '')
  const [products, setProducts] = useState(pool?.products.join(', ') ?? '')
  const [accounts, setAccounts] = useState(pool?.accounts.join(', ') ?? '')
  const [income, setIncome] = useState(pool?.income ?? false)
  const save = api.public.savePool.useMutation({ success: 'Budget gespeichert', onSuccess: onClose })
  const remove = api.public.removePool.useMutation({ success: 'Budget gelöscht', onSuccess: onClose })
  const split = (text: string) => text.split(/[\s,;]+/).filter(Boolean)
  return (
    <FormDialog title={pool ? 'Budget ändern' : 'Budget bilden'} hint={`Ansätze eines Budgets decken sich gegenseitig (${info.texts.poolLaw}).`} action="Speichern" busy={save.isPending} disabled={!name || !accounts} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: pool?.id, name, products: split(products), accounts: split(accounts), income })}>
      <Field label="Name"><TextInput value={name} onChange={setName} placeholder="Grundschule" /></Field>
      <Field label="Produkte" hint="Mit Komma getrennt. Leer: alle Produkte."><TextInput value={products} onChange={setProducts} placeholder="211, 212" /></Field>
      <Field label="Konten" hint="Ganze Konten oder ihre ersten Ziffern: 52 umfasst alle Sach- und Dienstleistungen."><TextInput value={accounts} onChange={setAccounts} placeholder="52, 54" /></Field>
      <Switch checked={income} onChange={setIncome} label="Mehrerträge weiten das Budget aus" hint="Nehmen Sie dazu auch Ertragskonten auf, zum Beispiel 44." />
      {pool && <div><Button look="danger" size="sm" type="button" onClick={async () => (await confirm({ title: `Budget ${pool.name} auflösen?`, text: 'Die Ansätze bleiben und stehen wieder einzeln.', action: 'Auflösen', danger: true })) && remove.mutate({ clientId, id: pool.id })}>Budget auflösen</Button></div>}
    </FormDialog>
  )
}

import { useState } from 'react'
import { MoreHorizontal, Plug, Plus } from 'lucide-react'
import { formatDate, monthNames, today, year as yearOf } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Empty, Field, Menu, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'
import { partOf, type ReliefId, reliefOf } from '~/core/tax/reliefs/energy.ts'
import { UseDialog } from './Dialogs.tsx'
import { Declarations } from './Declarations.tsx'
import { ReliefSheet } from './Relief.tsx'
import { TwoLine } from '../reliefs/shared.tsx'

export type Data = Out<'reliefs', 'energy'>
export type Use = Data['rows'][number]
export type Relief = Data['reliefs'][number]

export const keyOf = (r: Pick<Relief, 'id' | 'part'>) => (r.part ? `${r.id}-${r.part}` : r.id)
export const amountText = (n: number, unit: string) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} ${unit}`
export function ClaimBadge({ relief: r, due }: { relief: Relief; due: string }) {
  if (r.claim?.paidOn) return <Badge tone="good">Erstattet am {formatDate(r.claim.paidOn)}</Badge>
  if (r.claim) return <Badge tone="accent">Beantragt am {formatDate(r.claim.filedOn)}</Badge>
  if (r.amount === 0) return <Badge>Keine Entlastung</Badge>
  return due < today() ? <Badge tone="bad">Frist abgelaufen</Badge> : <Badge tone="warn">Antrag offen</Badge>
}

export default function Energy() {
  const client = useClient()
  const now = yearOf(today())
  const [param, setParam] = useParam<string>('jahr', '')
  const year = /^202[4-7]$/.test(param) ? Number(param) : Math.min(2027, now - (now > 2024 ? 1 : 0))
  const { data } = api.reliefs.energy.use({ clientId: client.id, year })
  const mayWrite = useCan('steuern:write')
  const [use, setUse] = useState<Use | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const saveFirm = api.reliefs.saveEnergyFirm.useMutation({ success: 'Branche gespeichert' })
  const remove = api.reliefs.removeEnergyUse.useMutation()
  if (!data) return <Spinner />
  const total = data.reliefs.reduce((n, r) => n + r.amount, 0)
  const paid = data.reliefs.reduce((n, r) => n + (r.claim?.paid ?? 0), 0)
  const relief = data.reliefs.find((r) => keyOf(r) === open) ?? data.reliefs.find((r) => r.id === open?.split('-')[0])
  const useName = (id: string) => data.uses.find((u) => u.id === id)?.label ?? id
  const locked = (u: Use) => data.reliefs.some((r) => r.claim && r.id === (reliefOf(u.use) as ReliefId | null) && (r.part === 0 || (u.month !== null && r.part >= partOf(r.period, u.month))))
  return (
    <>
      <Toolbar>
        <Select aria-label="Jahr des Verbrauchs" className="w-auto!" value={data.year} onChange={(y) => setParam(String(y))} options={data.years.map((y) => ({ value: y, label: `Verbrauch ${y}` }))} />
        <Spacer />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setUse('new')}>Menge</Button>}
      </Toolbar>
      <Stats>
        <Stat label="Entlastung" value={formatEuro(total)} delta={paid > 0 ? `${formatEuro(paid)} erstattet` : undefined} />
        <Stat label="Antrag muss da sein bis" value={formatDate(data.due)} delta={data.due < today() ? 'Abgelaufen' : undefined} tone="bad" />
      </Stats>
      <Card>
        <Field label="Branche" hint={data.confirmed ? 'Maßgeblich ist der Schwerpunkt nach der Klassifikation der Wirtschaftszweige' : 'Aus den Stammdaten geschätzt. Bitte bestätigen oder ändern.'}>
          <div className="flex flex-wrap gap-2">
            <Select className="w-auto! max-w-full" disabled={!mayWrite} value={data.firm} onChange={(firm) => saveFirm.mutate({ clientId: client.id, year: data.year, firm })} options={data.firms} />
            {!data.confirmed && mayWrite && <Button onClick={() => saveFirm.mutate({ clientId: client.id, year: data.year, firm: data.firm })}>Bestätigen</Button>}
          </div>
        </Field>
      </Card>
      {data.rows.length === 0 ? (
        <Card><Empty icon={Plug} title={`Noch keine Mengen für ${data.year}`} action={mayWrite && <Button icon={Plus} onClick={() => setUse('new')}>Menge eintragen</Button>}>Handwerk, Industrie und Landwirtschaft bekommen Teile der Strom- und Energiesteuer zurück. Es genügen die Jahresrechnungen der Versorger.</Empty></Card>
      ) : (
        <>
          <Card flush title="Entlastungen">
            <Table rows={data.reliefs} rowKey={keyOf} onRow={(r) => setOpen(keyOf(r))} empty={<p className="px-4 pb-4 text-muted">Für diese Verwendungen gibt es keine Entlastung.</p>} columns={[
              { key: 'title', label: 'Entlastung', render: (r) => <TwoLine title={r.title} note={[r.part > 0 && r.span, r.law, r.form ? `Vordruck ${r.form}` : 'nur im Zoll-Portal'].filter(Boolean).join(', ')} /> },
              { key: 'state', label: 'Stand', sortable: false, wide: true, render: (r) => <ClaimBadge relief={r} due={data.due} /> },
              { key: 'gross', label: 'Berechnet', type: 'money', wide: true },
              { key: 'deducted', label: 'Selbstbehalt', type: 'money', wide: true, render: (r) => (r.deducted ? formatCents(-r.deducted) : null) },
              { key: 'amount', label: 'Betrag', type: 'money', total: true },
            ]} />
          </Card>
          <Declarations data={data} mayWrite={mayWrite} />
          <Card flush title="Verbrauch">
            <Table rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? (r) => !locked(r) && setUse(r) : undefined} columns={[
              { key: 'energy', label: 'Energie', render: (r) => <TwoLine title={data.energies[r.energy].label} note={[r.month && monthNames[r.month - 1], r.note].filter(Boolean).join(', ')} /> },
              { key: 'use', label: 'Verwendung', wide: true, render: (r) => useName(r.use) },
              { key: 'quantity', label: 'Menge', type: 'number', render: (r) => amountText(r.quantity, data.energies[r.energy].unit) },
              { key: 'menu', label: '', width: 48, sortable: false, render: (r) => mayWrite && !locked(r) && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Ändern', onSelect: () => setUse(r) }, { label: 'Löschen', danger: true, onSelect: () => remove.mutate({ clientId: client.id, id: r.id }) }]} /> },
            ]} />
          </Card>
        </>
      )}
      <p className="text-sm text-muted">{data.ended.map((e) => `${e.title} (${e.law}, Vordruck ${e.form})`).join(' und ')} gab es letztmals für {data.ended[0]!.last}.</p>
      {use !== null && <UseDialog data={data} row={use === 'new' ? null : use} onClose={() => setUse(null)} />}
      {relief && <ReliefSheet data={data} relief={relief} onClose={() => setOpen(null)} />}
    </>
  )
}

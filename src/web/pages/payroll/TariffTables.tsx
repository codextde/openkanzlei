import { useState } from 'react'
import { Copy, Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import type { Tariff } from '~/core/payroll/tariff.ts'
import { versionAt } from '~/core/payroll/tariff.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Spinner, Table } from '../../kit/index.ts'
import { OfficialTables } from './OfficialTables.tsx'
import { TariffEditor } from './TariffEditor.tsx'
import { TariffPublic } from './TariffPublic.tsx'

export type TariffData = Out<'payroll', 'tariffs'>

/** A table to start with. */
const blank = (): Tariff => ({ id: '', name: '', unit: 'month', agreement: null, groups: ['1'], steps: [{ months: [12, null] }], stepFrom: 'month', up: 'same', timeUp: 'restart', versions: [{ from: `${today().slice(0, 4)}-01-01`, to: null, hours: 40, amounts: { 1: [null, null] }, allowances: [] }] })
/** An own table with the figures of another one. */
const copyOf = (t: Tariff, state: string): Tariff => ({ ...structuredClone(t), id: '', name: `${t.name}, Kopie`, agreement: null, note: undefined, source: undefined, versions: t.versions.map((v) => ({ from: v.from, to: null, amounts: structuredClone(v.amounts), hours: v.hours ?? t.hours ?? t.hoursByState?.[state] ?? 40, allowances: (v.allowances ?? []).map((a) => ({ name: a.name, groups: a.groups ?? [], amount: a.amountByState?.[state] ?? a.amount ?? null, percent: a.percent ?? null })) })) })

export function TariffTables() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.tariffs.use({ clientId: client.id })
  const [edit, setEdit] = useState<Tariff | null>(null)
  if (!data) return <Spinner />
  const rows: (Tariff & { people: number })[] = [...data.own, ...data.shipped]
  return (
    <>
      <Card title="Tariftabellen" flush actions={mayWrite && <Button size="sm" look="primary" icon={Plus} onClick={() => setEdit(blank())}>Eigene Tabelle</Button>}>
        <Table rows={rows} rowKey={(t) => t.id} onRow={setEdit} columns={[
          { key: 'name', label: 'Tabelle', sortable: false, render: (t) => <span className="flex items-center gap-2">{t.name}{!t.agreement && <Badge tone="accent">eigene</Badge>}</span> },
          { key: 'groups', label: 'Gruppen', type: 'number', width: 90, sortable: false, wide: true, value: (t) => t.groups.length },
          { key: 'from', label: 'Beträge seit', width: 130, sortable: false, render: (t) => formatDate((versionAt(t, today()) ?? t.versions[0]!).from) },
          { key: 'to', label: 'Vereinbart bis', width: 130, sortable: false, wide: true, render: (t) => (t.versions.at(-1)!.to ? formatDate(t.versions.at(-1)!.to) : '') },
          { key: 'people', label: 'Mitarbeiter', type: 'number', width: 100, sortable: false, value: (t) => t.people || null },
          { key: 'x', label: '', width: 44, render: (t) => mayWrite && <Button size="sm" look="quiet" icon={Copy} aria-label={`${t.name} kopieren`} title="Als eigene Tabelle kopieren" onClick={(e) => (e.stopPropagation(), setEdit(copyOf(t, data.state)))} /> },
        ]} />
      </Card>
      <p className="text-sm text-muted">{`Die Tabellen des öffentlichen Dienstes stehen so in den Tarifverträgen und in den Veröffentlichungen von BMI, VKA, TdL und dbb, gelesen am ${formatDate(data.read)}. In die Tabelle stellen Sie Mitarbeiter im Personalblatt unter „Vertrag“.`}</p>
      <TariffPublic funds={data.funds} />
      <OfficialTables onCopy={(t) => setEdit(copyOf(t, data.state))} />
      {edit && <TariffEditor key={edit.id || edit.name} table={edit} state={data.state} mayWrite={mayWrite} onClose={() => setEdit(null)} />}
    </>
  )
}

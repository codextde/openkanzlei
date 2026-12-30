import { useState } from 'react'
import { FileText, ListChecks, Plus, Trash2 } from 'lucide-react'
import { formatDate, makeDate, today, year as yearOf } from '~/core/dates.ts'
import { type CostKey, costKeys } from '~/core/industry/estate/costs.ts'
import { sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Select, Spinner, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { branch } from '../place.ts'
import { file, ObjectPicker, useObject } from './shared.tsx'

type PlanRow = Out<'industry', 'estatePlans'>[number]

export default function Plan() {
  const client = useClient()
  const { ready, list, object, choose } = useObject('weg')
  if (!ready) return <Spinner />
  if (!object) return <Card><Empty icon={ListChecks} title="Keine Eigentümergemeinschaft" action={<Button href={branch(client.id, 'estate', 'objekte')}>Zu den Objekten</Button>}>Einen Wirtschaftsplan stellt der Verwalter einer Gemeinschaft für jedes Jahr auf. Für Mietshäuser brauchen Sie ihn nicht.</Empty></Card>
  return <><ObjectPicker list={list} value={object.id} onChange={choose} /><Plans key={object.id} objectId={object.id} name={object.name} /></>
}

function Plans({ objectId, name }: { objectId: number; name: string }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<PlanRow | 'new' | null>(null)
  const [deciding, setDeciding] = useState<PlanRow | null>(null)
  const { data } = api.industry.estatePlans.use({ clientId: client.id, objectId })
  if (!data) return <Spinner />
  const draft = data.some((p) => !p.decidedOn)
  const add = mayWrite && !draft && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Plan für das nächste Jahr</Button>
  if (!data.length) return <Card title={name}><Empty icon={ListChecks} title="Noch kein Wirtschaftsplan" action={add}>Er schätzt Kosten und Rücklage eines Jahres. Daraus ergibt sich das Hausgeld jeder Einheit.</Empty></Card>
  return (
    <>
      {add && <Toolbar>{add}</Toolbar>}
      {data.map((p) => (
        <Card
          key={p.id} flush title={<span className="inline-flex flex-wrap items-center gap-2">Wirtschaftsplan {p.year} {p.decidedOn ? <Badge tone="good">Beschlossen am {formatDate(p.decidedOn)}</Badge> : <Badge tone="warn">Entwurf</Badge>}</span>}
          actions={<Button icon={FileText} href={file(client.id, `plan/${objectId}/${p.year}`)}>PDF</Button>}
        >
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
            <p className="text-muted basis-80 grow">{name}: {p.lines.length} Kostenarten mit <Money cents={sum(p.lines.map((l) => l.amount))} euro />, dazu <Money cents={p.reserve} euro /> für die Erhaltungsrücklage.</p>
            {mayWrite && !p.decidedOn && <><Button onClick={() => setEditing(p)}>Ändern</Button><Button look="primary" onClick={() => setDeciding(p)}>Beschluss eintragen</Button></>}
          </div>
          <Table
            rows={p.owners} rowKey={(o) => o.unitId}
            columns={[
              { key: 'unit', label: 'Einheit', value: (o) => o.unit }, { key: 'partner', label: 'Eigentümer', render: (o) => o.partner ?? <Badge tone="warn">Fehlt</Badge> },
              { key: 'monthlyCost', label: 'Kosten', type: 'money', wide: true, total: true }, { key: 'monthlyReserve', label: 'Rücklage', type: 'money', wide: true, total: true },
              { key: 'monthly', label: 'Hausgeld im Monat', type: 'money', value: (o) => o.monthlyCost + o.monthlyReserve, total: true },
            ]}
          />
        </Card>
      ))}
      {editing && <PlanForm objectId={objectId} plan={editing === 'new' ? null : editing} last={data[0]} onClose={() => setEditing(null)} />}
      {deciding && <DecideForm plan={deciding} onClose={() => setDeciding(null)} />}
    </>
  )
}

function PlanForm({ objectId, plan, last, onClose }: { objectId: number; plan: PlanRow | null; last?: PlanRow; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [year, setYear] = useState<number | null>(plan?.year ?? (last ? last.year + 1 : yearOf(today()) + 1))
  const [reserve, setReserve] = useState<number | null>(plan?.reserve ?? last?.reserve ?? null)
  const [lines, setLines] = useState(() => (plan ?? last)?.lines.map((l, key) => ({ ...l, key2: key, amount: l.amount as number | null })) ?? [{ text: 'Gebäudeversicherung', amount: null as number | null, key: 'mea' as CostKey, unitId: null as number | null, key2: 0 }])
  const change = (id: number, part: Partial<(typeof lines)[number]>) => setLines(lines.map((l) => (l.key2 === id ? { ...l, ...part } : l)))
  const save = api.industry.estateSavePlan.useMutation({ success: 'Plan gespeichert', onSuccess: onClose })
  return (
    <Dialog
      open size="lg" title={plan ? `Wirtschaftsplan ${plan.year}` : 'Wirtschaftsplan anlegen'} hint={plan || !last ? undefined : `Vorlage ist der Plan ${last.year}`} onClose={onClose}
      footer={<><span className="mr-auto self-center text-muted">Zusammen <Money cents={sum(lines.map((l) => l.amount ?? 0)) + (reserve ?? 0)} euro /></span><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="wplan" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="wplan" onSubmit={() => save.mutate({ clientId, objectId, year: year ?? 0, reserve: reserve ?? 0, lines: lines.map(({ key2: _, ...l }) => ({ ...l, amount: l.amount ?? 0 })) })}>
        <Fields>
          <Field label="Kalenderjahr"><NumberInput digits={0} value={year} disabled={plan !== null} onChange={setYear} /></Field>
          <Field label="Zuführung zur Erhaltungsrücklage im Jahr"><MoneyInput value={reserve} onChange={setReserve} /></Field>
        </Fields>
        <h3 className="font-semibold mt-5 mb-2">Kosten im Jahr</h3>
        <div className="grid gap-2">
          {lines.map((l) => (
            <div key={l.key2} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <TextInput aria-label="Kosten" value={l.text} onChange={(text) => change(l.key2, { text })} />
              <Select aria-label="Verteilung" className="sm:max-w-52" value={l.key} onChange={(key) => change(l.key2, { key: key as CostKey })} options={{ mea: costKeys.mea, units: costKeys.units, area: costKeys.area }} />
              <MoneyInput aria-label="Betrag" className="max-w-36" value={l.amount} onChange={(amount) => change(l.key2, { amount })} />
              <Button look="quiet" icon={Trash2} aria-label="Zeile entfernen" onClick={() => setLines(lines.filter((x) => x.key2 !== l.key2))} />
            </div>
          ))}
        </div>
        <Button className="mt-3" icon={Plus} onClick={() => setLines([...lines, { text: '', amount: null, key: 'mea', unitId: null, key2: Date.now() }])}>Kosten hinzufügen</Button>
      </Form>
    </Dialog>
  )
}

function DecideForm({ plan, onClose }: { plan: PlanRow; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ decidedOn: today() as string | null, from: makeDate(plan.year, 1, 1) as string | null })
  const save = api.industry.estateDecidePlan.useMutation({ success: (r) => `Hausgeld für ${r.owners} Eigentümer gesetzt`, onSuccess: onClose })
  return (
    <Dialog open size="sm" title={`Beschluss zum Plan ${plan.year}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="decide" busy={save.isPending}>Hausgeld setzen</Button></>}>
      <Form id="decide" onSubmit={() => save.mutate({ clientId, id: plan.id, decidedOn: form.decidedOn ?? today(), from: form.from ?? '' })}>
        <div className="grid gap-3.5">
          <Field label="Beschlossen am"><DateInput value={form.decidedOn} onChange={(decidedOn) => setForm({ ...form, decidedOn })} /></Field>
          <Field label="Hausgeld gilt ab"><DateInput value={form.from} onChange={(from) => setForm({ ...form, from })} /></Field>
        </div>
        <p className="mt-3 text-muted">Die Eigentümer beschließen über die Vorschüsse (§ 28 Abs. 1 WEG). Danach lässt sich der Plan nicht mehr ändern.</p>
      </Form>
    </Dialog>
  )
}

import { useState } from 'react'
import { ChevronDown, FileCheck2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, makeDate, today, year } from '~/core/dates.ts'
import { returnKinds } from '~/server/modules/taxes/states.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Card, DateInput, Dialog, Empty, Field, Form, Menu, NumberInput, Page, Switch, Table, Tabs, TextInput } from '../../kit/index.ts'
import { Distributions } from './Distributions.tsx'
import { FormerForms } from './FormerForms.tsx'
import { IncomeKind } from './IncomeKind.tsx'
import { Losses } from './Losses.tsx'
import { RequestDialog } from './Requests.tsx'
import { Balance, StatusBadge, useParam } from './shared.tsx'

type View = 'erklaerungen' | 'verluste' | 'ausschuettungen'

export default function Returns() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && staff
  const [view, setView] = useParam<View>('ansicht', 'erklaerungen')
  const [starting, setStarting] = useState<'due' | 'other' | 'request' | null>(null)
  const { data } = api.taxes.returns.use({ clientId: client.id })
  const [, navigate] = useLocation()
  const open = api.taxes.open.useMutation({ onSuccess: (o) => navigate(`/steuern/${o.id}`) })
  const last = year(today()) - 1
  const missing = (y: number) => (data?.kinds ?? []).filter((k) => !data!.rows.some((r) => r.year === y && r.kind === k))
  const also = (data?.also ?? []).filter((k) => !data!.rows.some((r) => r.year === last && r.kind === k))
  const offers = [...[last, last + 1].flatMap((y) => missing(y).map((kind) => ({ y, kind }))), ...also.map((kind) => ({ y: last, kind }))]
  return (
    <Page title="Steuererklärungen" actions={mayWrite && view === 'erklaerungen' && (
      <Menu trigger={(t) => <Button look="primary" busy={open.isPending} {...t}>Neue Erklärung<ChevronDown size={14} /></Button>} items={[
        ...offers.map(({ y, kind }) => ({ label: `${returnKinds[kind]} ${y}`, onSelect: () => open.mutate({ clientId: client.id, year: y, kind }) })),
        { label: 'Anderes Jahr', onSelect: () => setStarting('due' as const) },
        { label: 'Antrag oder Fragebogen', onSelect: () => setStarting('request' as const) },
        { label: 'Sonstige Erklärung', onSelect: () => setStarting('other' as const) },
      ]} />
    )}>
      <Tabs value={view} onChange={setView} items={[{ value: 'erklaerungen', label: 'Erklärungen' }, { value: 'verluste', label: 'Verlustvorträge' }, ...(client.corporation ? [{ value: 'ausschuettungen' as const, label: 'Ausschüttungen und Einlagekonto' }] : [])]} />
      {view === 'verluste' ? <Losses /> : view === 'ausschuettungen' ? <Distributions /> : (
        <><Card flush>
          <Table rows={data?.rows} rowKey={(r) => r.id} onRow={(r) => navigate(`/steuern/${r.id}`)}
            empty={<Empty icon={FileCheck2} title="Noch keine Steuererklärung">Eine neue Erklärung beginnt mit den Angaben aus dem Vorjahr und den Zahlen aus der Buchführung.</Empty>}
            columns={[
              { key: 'title', label: 'Erklärung', render: (r) => <span className="font-medium">{r.title}{r.corrected && <span className="ml-2 font-normal text-muted">berichtigt</span>}</span> },
              { key: 'status', label: 'Stand', render: (r) => <StatusBadge status={r.status} approval={r.approval} /> },
              { key: 'due', label: 'Abgabe', type: 'date', render: (r) => (r.filedAt ? <span className="text-muted">abgegeben {formatDate(r.filedAt.slice(0, 10))}</span> : formatDate(r.due)) },
              { key: 'userName', label: 'Zuständig', wide: true },
              { key: 'total', label: 'Steuer', type: 'money', wide: true },
              { key: 'payable', label: 'Ergebnis', type: 'number', render: (r) => <Balance cents={r.payable} /> },
            ]} />
        </Card><FormerForms mayWrite={mayWrite} /><IncomeKind mayWrite={mayWrite} />{mayWrite && <CollectSwitch />}</>
      )}
      {starting === 'request' ? <RequestDialog onClose={() => setStarting(null)} /> : starting && <StartDialog other={starting === 'other'} kinds={[...(data?.kinds ?? []), ...(data?.also ?? [])]} onClose={() => setStarting(null)} onStart={(i) => open.mutate({ clientId: client.id, ...i })} busy={open.isPending} />}
    </Page>
  )
}

/** Whether the client may start a year and collect receipts without being asked. */
function CollectSwitch() {
  const client = useClient()
  const { data } = api.taxes.collecting.use({ clientId: client.id })
  const allow = api.taxes.allowCollecting.useMutation()
  if (!data?.possible) return null
  return <Card><Switch checked={data.on} onChange={(on) => allow.mutate({ clientId: client.id, on })} label="Mandant sammelt Belege selbst" hint="Im Portal unter „Meine Steuern“: Steuerjahr anfangen, Belege fotografieren und sehen, was fehlt. Die Berechnung ändert nur die Kanzlei." /></Card>
}

type Kind = keyof typeof returnKinds
function StartDialog({ other, kinds, onClose, onStart, busy }: { other: boolean; kinds: Kind[]; onClose: () => void; onStart: (i: { year: number; kind: Kind; title?: string; due?: string }) => void; busy: boolean }) {
  const [inYear, setYear] = useState<number | null>(year(today()) - (other ? 0 : 2))
  const [title, setTitle] = useState('')
  const [due, setDue] = useState<string | null>(makeDate(year(today()) + 1, 3, 31))
  return (
    <Dialog open size="sm" onClose={onClose} title={other ? 'Sonstige Erklärung' : 'Erklärung für ein anderes Jahr'} hint={other ? 'Zum Beispiel Grundsteuer oder Zweitwohnungsteuer: ein Dokument, eine Frist, ein Stand' : undefined}
      footer={other ? <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="start" busy={busy}>Anlegen</Button></> : undefined}>
      <Form id="start" className="grid gap-4" onSubmit={() => other && inYear && onStart({ year: inYear, kind: 'other', title, due: due ?? undefined })}>
        {other && <Field label="Bezeichnung"><TextInput value={title} onChange={setTitle} placeholder="Grundsteuer, Anzeige der Änderung" /></Field>}
        <Field label="Jahr"><NumberInput digits={0} value={inYear} onChange={setYear} /></Field>
        {other && <Field label="Abgabe bis"><DateInput value={due} onChange={setDue} /></Field>}
        {!other && <div className="flex flex-wrap gap-2">{kinds.map((k) => <Button key={k} disabled={!inYear || busy} onClick={() => inYear && onStart({ year: inYear, kind: k })}>{returnKinds[k]}</Button>)}</div>}
      </Form>
    </Dialog>
  )
}

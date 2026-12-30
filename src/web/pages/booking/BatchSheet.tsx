import { useState } from 'react'
import { Lock, Plus, Trash2 } from 'lucide-react'
import { formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, confirm, Dialog, Empty, Field, Fields, Form, Select, Sheet, Table, TextInput, toast } from '../../kit/index.ts'
import { entryCount } from './shared.tsx'

export type BatchInfo = Out<'ledger', 'batches'>[number]

export async function askCommit(batch: Pick<BatchInfo, 'name' | 'entries'>): Promise<boolean> {
  return confirm({
    title: `„${batch.name}“ festschreiben?`, action: 'Festschreiben',
    text: `${batch.entries === 1 ? 'Eine Buchung wird' : `${batch.entries} Buchungen werden`} fortlaufend nummeriert. Danach ist kein Ändern oder Löschen mehr möglich, korrigiert wird mit einer Stornobuchung.`,
  })
}

/** All batches of the year: pick one, add one, lock up to a month. */
export function BatchSheet({ current, onPick, onClose }: { current: number | null; onPick: (id: number) => void; onClose: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const mayCommit = useCan('rewe:commit')
  const list = api.ledger.batches.use({ clientId: client.id, fiscalYearId: period.year.id })
  const [adding, setAdding] = useState(false)
  const remove = api.ledger.deleteBatch.useMutation({ success: 'Leerer Stapel gelöscht' })
  const commit = api.ledger.commitUntil.useMutation({ success: (r) => `${entryCount(r.entries)} in ${r.batches === 1 ? 'einem Stapel' : `${r.batches} Stapeln`} festgeschrieben` })
  const open = list.data?.filter((b) => b.status === 'open') ?? []
  const months = [...new Set(open.map((b) => b.start.slice(0, 7)))].sort()
  const [until, setUntil] = useState('')
  const chosen = until || months.find((m) => m >= (period.month ?? '')) || months[0] || ''

  const commitUntil = async () => {
    const affected = open.filter((b) => b.start.slice(0, 7) <= chosen)
    const count = affected.reduce((n, b) => n + b.entries, 0)
    if (await confirm({ title: `Bis ${formatMonth(chosen)} festschreiben?`, action: 'Festschreiben', text: `${affected.length === 1 ? 'Ein Stapel' : `${affected.length} Stapel`} mit ${entryCount(count)} ${affected.length === 1 ? 'wird' : 'werden'} festgeschrieben. Das lässt sich nicht zurücknehmen.` })) commit.mutate({ clientId: client.id, fiscalYearId: period.year.id, month: chosen })
  }

  return (
    <Sheet open onClose={onClose} title={`Stapel ${period.year.name}`} size="lg"
      footer={mayCommit && months.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Alles festschreiben bis</span>
          <div className="w-44"><Select aria-label="Monat" value={chosen} onChange={setUntil} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></div>
          <Button icon={Lock} busy={commit.isPending} onClick={() => void commitUntil()}>Festschreiben</Button>
        </div>
      )}>
      {mayWrite && <div className="mb-3"><Button icon={Plus} size="sm" onClick={() => setAdding(true)}>Neuer Stapel</Button></div>}
      <Table rows={list.data} rowKey={(b) => b.id} current={current} onRow={(b) => onPick(b.id)} empty={<Empty title="Noch kein Stapel in diesem Jahr">Der erste entsteht von selbst mit der ersten Buchung.</Empty>}
        columns={[
          { key: 'name', label: 'Stapel' },
          { key: 'entries', label: 'Buchungen', type: 'number', width: 100 },
          { key: 'total', label: 'Umsatz', type: 'money', width: 120, wide: true },
          { key: 'status', label: 'Status', width: 130, render: (b) => (b.status === 'open' ? <Badge tone="accent">offen</Badge> : <Badge>festgeschrieben</Badge>) },
          { key: 'x', label: '', width: 40, render: (b) => mayWrite && b.entries === 0 && b.status === 'open' && <Button look="quiet" size="sm" icon={Trash2} aria-label="Leeren Stapel löschen" onClick={() => remove.mutate({ clientId: client.id, id: b.id })} /> },
        ]} />
      {adding && <NewBatch onClose={() => setAdding(false)} onCreated={onPick} />}
    </Sheet>
  )
}

function NewBatch({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const client = useClient()
  const period = usePeriod()
  const [month, setMonth] = useState(period.month ?? (period.months.includes(today().slice(0, 7)) ? today().slice(0, 7) : period.months.at(-1)!))
  const [name, setName] = useState('')
  const create = api.ledger.createBatch.useMutation({ onSuccess: ({ id }) => (toast('Stapel angelegt'), onCreated(id)) })
  const submit = () => create.mutate({ clientId: client.id, month, name: name.trim() || `Buchungen ${formatMonth(month)}` })
  return (
    <Dialog open size="sm" title="Neuer Stapel" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="new-batch" busy={create.isPending}>Anlegen</Button></>}>
      <Form id="new-batch" onSubmit={submit}>
        <Fields columns={1}>
          <Field label="Bezeichnung"><TextInput maxLength={60} placeholder={`Buchungen ${formatMonth(month)}`} value={name} onChange={setName} /></Field>
          <Field label="Monat"><Select value={month} onChange={setMonth} options={period.months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

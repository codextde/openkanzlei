import { useState } from 'react'
import { MoreHorizontal, Upload } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { api, documentUrl, upload } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Field, Fields, Form, Menu, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { Certificates } from './Certificates.tsx'
import { canTake, ReceiptNote, TakeReceipts } from './TakeReceipts.tsx'
import type { ReturnData } from './useReturn.ts'

type Paper = ReturnData['papers'][number]
const states = { open: ['Fehlt', 'plain'], asked: ['Angefordert', 'warn'], received: ['Da', 'good'], waived: ['Nicht nötig', 'plain'] } as const

/** What the client has to bring; missing things go to the portal with one click. */
export function Papers({ data }: { data: ReturnData }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && !['filed', 'assessed'].includes(data.status)
  const [selected, setSelected] = useState(new Set<string | number>())
  const [asking, setAsking] = useState(false)
  const [own, setOwn] = useState('')
  const [taking, setTaking] = useState<string | null>(null)
  const [reading, setReading] = useState<number[] | null>(null)
  const mark = api.taxes.paper.useMutation()
  const add = api.taxes.addPaper.useMutation({ onSuccess: () => setOwn('') })
  const send = (paper: Paper) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })
    input.onchange = () => input.files?.length && upload(`taxes/${client.id}/${data.id}/upload`, input.files, { path: `paper:${paper.key}`, title: paper.title }).then(() => toast('Unterlage abgelegt'), (e: Error) => toast(e.message, 'bad'))
    input.click()
  }
  const missing = data.papers.filter((p) => p.state === 'open' || p.state === 'asked')
  const chosen = missing.filter((p) => selected.has(p.key))
  const here = data.papers.filter((p) => p.state === 'received').length
  const taken = data.papers.find((p) => p.key === taking)
  return (
    <Card flush title={`${here} von ${data.papers.filter((p) => p.state !== 'waived').length} Unterlagen da`}
      actions={staff && mayWrite && <>
        {data.kind === 'est' && <Button size="sm" onClick={() => setReading([])}>Bescheinigungen einlesen</Button>}
        {missing.length > 0 && <Button size="sm" onClick={() => setAsking(true)}>{chosen.length ? `${chosen.length} anfordern` : 'Fehlende anfordern'}</Button>}
      </>}>
      <Table rows={data.papers} rowKey={(p) => p.key} selection={staff && mayWrite ? { selected, onChange: setSelected, disabled: (p) => p.state === 'received' || p.state === 'waived' } : undefined}
        empty={<p className="px-4 pb-4 text-muted">Für diese Erklärung sind keine Unterlagen nötig.</p>}
        columns={[
          { key: 'title', label: 'Unterlage', render: (p) => <>{p.title}{staff && <ReceiptNote paper={p} />}</> },
          { key: 'files', label: 'Dokumente', wide: true, sortable: false, render: (p) => <div className="flex flex-wrap gap-x-3">{p.documents.map((d) => <a key={d.id} className="text-accent" href={documentUrl(client.id, d.id)} target="_blank" rel="noreferrer">{d.name}</a>)}</div> },
          { key: 'state', label: 'Stand', width: 230, render: (p) => <span className="whitespace-nowrap"><Badge tone={states[p.state][1]}>{states[p.state][0]}</Badge>{staff && mayWrite && canTake(p) && <Button size="sm" className="ml-2" onClick={() => setTaking(p.key)}>Übernehmen</Button>}{p.state === 'asked' && p.askedAt && <span className="ml-2 text-sm text-faint">{formatDate(p.askedAt.slice(0, 10))}</span>}</span> },
          ...(mayWrite ? [{
            key: 'menu', label: '', width: 84, sortable: false,
            render: (p: Paper) => (
              <div className="flex justify-end">
                <Button size="sm" look="quiet" icon={Upload} aria-label="Hochladen" onClick={() => send(p)} />
                {staff && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
                  data.kind === 'est' && p.documents.length > 0 && { label: 'Werte einlesen', onSelect: () => setReading(p.documents.map((d) => d.id)) },
                  p.state !== 'received' && { label: 'Liegt schon vor', onSelect: () => mark.mutate({ clientId: client.id, id: data.id, key: p.key, title: p.title, state: 'received' }) },
                  p.state !== 'waived' && { label: 'Nicht nötig', onSelect: () => mark.mutate({ clientId: client.id, id: data.id, key: p.key, title: p.title, state: 'waived' }) },
                  (p.state === 'waived' || p.state === 'received') && { label: 'Fehlt doch', onSelect: () => mark.mutate({ clientId: client.id, id: data.id, key: p.key, title: p.title, state: 'open' }) },
                ]} />}
              </div>
            ),
          }] : []),
        ]} />
      {staff && mayWrite && (
        <Form className="flex gap-2 p-3 border-t border-line" onSubmit={() => own.trim() && add.mutate({ clientId: client.id, id: data.id, title: own })}>
          <TextInput aria-label="Weitere Unterlage" placeholder="Weitere Unterlage" value={own} onChange={setOwn} />
          <Button type="submit" disabled={!own.trim()} busy={add.isPending}>Hinzufügen</Button>
        </Form>
      )}
      {staff && data.collectedAt && <p className="px-4 pb-3 text-muted">Der Mandant hat am {formatDate(data.collectedAt.slice(0, 10))} gemeldet, dass alle Belege da sind.</p>}
      {taken && <TakeReceipts data={data} paper={taken} onClose={() => setTaking(null)} />}
      {reading && <Certificates data={data} documentIds={reading} onClose={() => setReading(null)} />}
      {asking && <AskDialog data={data} papers={chosen.length ? chosen : missing} onClose={() => (setAsking(false), setSelected(new Set()))} />}
    </Card>
  )
}

function AskDialog({ data, papers, onClose }: { data: ReturnData; papers: Paper[]; onClose: () => void }) {
  const client = useClient()
  const [due, setDue] = useState<string | null>(addDays(today(), 21))
  const [text, setText] = useState('')
  const ask = api.taxes.requestPapers.useMutation({ success: (o) => `${o.asked} Unterlagen angefordert`, onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Unterlagen anfordern" hint={`${client.name} sieht die Liste im Mandantenportal und kann dort hochladen.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="ask" busy={ask.isPending}>{papers.length} anfordern</Button></>}>
      <Form id="ask" className="grid gap-4" onSubmit={() => ask.mutate({ clientId: client.id, id: data.id, keys: papers.map((p) => p.key), due, text })}>
        <ul className="list-disc pl-5 text-muted">{papers.map((p) => <li key={p.key}>{p.title}</li>)}</ul>
        <Fields><Field label="Bis wann"><DateInput value={due} onChange={setDue} /></Field></Fields>
        <Field label="Nachricht dazu"><TextArea rows={2} value={text} onChange={setText} /></Field>
      </Form>
    </Dialog>
  )
}

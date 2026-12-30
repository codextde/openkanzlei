import { useState } from 'react'
import { Plus, ScrollText } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Form, Segmented, Select, Spinner, Table, TextInput } from '../../kit/index.ts'

export default function List() {
  const client = useClient()
  const [, go] = useLocation()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && staff
  const [adding, setAdding] = useState(false)
  const { data } = api.estate.cases.use({ clientId: client.id })
  if (!data) return <Spinner />
  const add = mayWrite && <Button look="primary" size="sm" icon={Plus} onClick={() => setAdding(true)}>Fall</Button>
  return (
    <>
      <Card flush title="Erbfälle und Schenkungen" actions={data.length > 0 && add}>
        {data.length === 0 ? (
          <Empty icon={ScrollText} title="Noch kein Erbfall, keine Schenkung" action={add}>Vermögen, Schulden und Erwerber eintragen, Grundstücke und Höfe bewerten. Das Programm rechnet die Steuer je Erwerber und stellt die Angaben für die Vordrucke zusammen.</Empty>
        ) : (
          <Table rows={data} rowKey={(r) => r.id} onRow={(r) => go(`/weitere-steuern/erbschaft/${r.id}`)} columns={[
            { key: 'title', label: 'Fall', render: (r) => <div className="min-w-0"><div className="font-medium">{r.title}</div><div className="text-sm text-muted">{r.periodic ? 'Familienstiftung' : r.kind === 'death' ? 'Erbfall' : 'Schenkung'} vom {formatDate(r.date)}</div></div> },
            { key: 'acquirers', label: 'Erwerber', type: 'number', wide: true },
            { key: 'value', label: 'Vermögen', type: 'money', wide: true },
            { key: 'tax', label: 'Steuer', type: 'money' },
            { key: 'next', label: 'Stand', wide: true, sortable: false, render: (r) => r.filedOn ? <Badge tone="good">Abgegeben am {formatDate(r.filedOn)}</Badge> : r.next ? <span className={r.next.due < today() ? 'text-bad' : 'text-muted'}>{r.next.title.split(',')[0]} bis {formatDate(r.next.due)}</span> : r.missing ? <Badge tone="warn">Angaben fehlen</Badge> : null },
          ]} />
        )}
      </Card>
      {adding && <NewCase onClose={() => setAdding(false)} />}
    </>
  )
}

function NewCase({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [, go] = useLocation()
  const [kind, setKind] = useState<'death' | 'gift' | 'periodic'>('death')
  const [date, setDate] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [role, setRole] = useState<'acquirer' | 'giver' | 'none'>('acquirer')
  const add = api.estate.addCase.useMutation({ onSuccess: (r) => go(`/weitere-steuern/erbschaft/${r.id}`) })
  const death = kind === 'death'
  const periodic = kind === 'periodic'
  return (
    <Dialog open size="sm" onClose={onClose} title="Neuer Fall" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="new-case" busy={add.isPending} disabled={!date || !title.trim()}>Anlegen</Button></>}>
      <Form id="new-case" className="grid gap-3.5" onSubmit={() => date && add.mutate({ clientId: client.id, kind, date, title, role: periodic && role === 'giver' ? 'acquirer' : role })}>
        <div><Segmented label="Art" value={kind} onChange={setKind} items={[{ value: 'death', label: 'Erbfall' }, { value: 'gift', label: 'Schenkung' }, { value: 'periodic', label: 'Familienstiftung' }]} /></div>
        <Field label="Name des Falls"><TextInput autoFocus value={title} onChange={setTitle} placeholder={death ? 'z. B. Nachlass Erna Muster' : periodic ? 'z. B. Ersatzerbschaftsteuer 2026' : 'z. B. Haus an Tochter'} /></Field>
        <Field label={death ? 'Todestag' : periodic ? '30 Jahre nach der ersten Übertragung' : 'Tag der Ausführung'} hint={death ? undefined : periodic ? 'Dann entsteht die Ersatzerbschaftsteuer (§ 9 Abs. 1 Nr. 4 ErbStG). Die Errichtung selbst ist eine Schenkung oder ein Erbfall.' : 'Bei Grundstücken: Auflassung und Eintragungsbewilligung liegen vor'}><DateInput value={date} onChange={setDate} /></Field>
        <Field label={`${client.name} ist`}><Select value={role} onChange={setRole} options={periodic ? { acquirer: 'die Stiftung', none: 'nicht selbst beteiligt' } : { acquirer: death ? 'Erbe oder anderer Erwerber' : 'beschenkt', giver: death ? 'verstorben' : 'Schenker', none: 'nicht selbst beteiligt' }} /></Field>
      </Form>
    </Dialog>
  )
}

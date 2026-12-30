import { useState } from 'react'
import { Printer } from 'lucide-react'
import { type OrgNode, orgTree } from '~/core/hr/planning.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, cx, Dialog, Empty, Field, Form, Spacer, Spinner, Toolbar } from '../../kit/index.ts'
import { plural, StaffSelect } from './parts.tsx'

type Data = Out<'hr', 'orgChart'>
type Person = Data['people'][number]
type Free = Data['open'][number]

/** Who reports to whom, with the positions nobody holds yet. */
export function OrgChart() {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.orgChart.use({ clientId: client.id })
  const [editing, setEditing] = useState<Person | null>(null)
  if (!data) return <Spinner />
  if (!data.people.length) return <Card><Empty title="Noch keine Mitarbeiter">Mitarbeiter kommen aus der Lohnabrechnung.</Empty></Card>
  const roots = orgTree(data.people)
  const loose = data.people.filter((p) => !p.managerId).length
  const free = data.open.filter((o) => !o.managerId)
  return (
    <>
      {write && loose > 1 && <Callout tone="accent">{plural(loose, 'Person hat', 'Personen haben')} niemanden über sich. Klicken Sie auf eine Person und wählen Sie, an wen sie berichtet.</Callout>}
      <Toolbar><Spacer /><Button icon={Printer} onClick={() => window.print()}>Drucken</Button></Toolbar>
      <Card>
        <div className="overflow-x-auto py-2">
          <ul className="flex max-md:flex-col gap-6 md:w-max md:mx-auto">{roots.map((n) => <Node key={n.id} node={n} open={data.open} onPick={write ? setEditing : undefined} />)}{free.map((o) => <li key={`o${o.id}`}><Vacancy position={o} /></li>)}</ul>
        </div>
      </Card>
      {editing && <Manager person={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

const box = 'block w-full md:w-44 rounded-lg border px-3 py-2 text-left'
const Vacancy = ({ position: o }: { position: Free }) => <span className={cx(box, 'border-dashed border-line-strong text-muted')}><span className="block truncate">{o.title}</span><span className="block text-sm">{o.fte.toLocaleString('de-DE')} offen</span></span>

/** Boxes side by side on a wide screen, an indented list on the phone. */
function Node({ node: n, open, onPick }: { node: OrgNode<Person>; open: Free[]; onPick?: (p: Person) => void }) {
  const free = open.filter((o) => o.managerId === n.id)
  const below = n.children.length + free.length
  // Leaves stand under each other, so that a big team does not run off the page.
  const stack = n.children.every((c) => c.children.length === 0)
  return (
    <li className="md:flex md:flex-col md:items-center">
      <button type="button" disabled={!onPick} onClick={() => onPick?.(n)} className={cx(box, 'border-line bg-surface enabled:hover:border-line-strong')}>
        <span className="block font-medium truncate">{n.name}</span><span className="block text-sm text-muted break-words">{n.jobTitle ?? n.department}</span>
      </button>
      {below > 0 && (
        <>
          <span className="hidden md:block w-px h-4 bg-line-strong" />
          <ul className={cx('max-md:ml-4 max-md:border-l max-md:border-line-strong max-md:pl-3 max-md:mt-2 flex flex-col gap-2', !stack && 'md:flex-row md:items-start md:gap-4 md:border-t md:border-line-strong md:pt-4')}>
            {n.children.map((c) => <Node key={c.id} node={c} open={open} onPick={onPick} />)}
            {free.map((o) => <li key={`o${o.id}`}><Vacancy position={o} /></li>)}
          </ul>
        </>
      )}
    </li>
  )
}

function Manager({ person: p, onClose }: { person: Person; onClose: () => void }) {
  const client = useClient()
  const [managerId, setManager] = useState<number | null>(p.managerId)
  const [error, setError] = useState<string>()
  const save = api.hr.saveManager.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" title={p.name} hint={p.jobTitle} onClose={onClose} footer={<><Button href={`/personalakte/${p.id}`}>Personalakte</Button><span className="flex-1" /><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="manager" busy={save.isPending}>Speichern</Button></>}>
      <Form id="manager" onSubmit={() => save.mutate({ clientId: client.id, employeeIds: [p.id], managerId: managerId || null })}><Field label="Berichtet an" error={error}><StaffSelect autoFocus value={managerId} onChange={setManager} empty="niemanden" /></Field></Form>
    </Dialog>
  )
}

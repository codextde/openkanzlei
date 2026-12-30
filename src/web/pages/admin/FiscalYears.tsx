import { useState } from 'react'
import { Lock, LockOpen, Plus, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { addDays, addMonths, formatDate, monthsBetween } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Dialog, Field, Fields, Table } from '../../kit/index.ts'

export function FiscalYears() {
  const client = useClient()
  const period = usePeriod()
  const [, navigate] = useLocation()
  const staff = useMe().kind === 'staff'
  const mayAdd = useCan('rewe:write') && (staff || client.legalForm === 'kommune')
  const mayClose = useCan('rewe:commit') && staff
  const [adding, setAdding] = useState(false)
  const remove = api.clients.removeYear.useMutation({ success: 'Gelöscht' })
  const years = client.fiscalYears
  const months = (y: (typeof years)[number]) => monthsBetween(y.start, y.end) + 1
  return (
    <Card title="Wirtschaftsjahre" flush className="max-w-[860px]" actions={mayAdd && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Jahr anlegen</Button>}>
      <Table rows={years} rowKey={(y) => y.id} columns={[
        { key: 'name', label: 'Jahr', sortable: false, render: (y) => <span className="font-medium">{y.name}</span> },
        { key: 'start', label: 'Von', type: 'date', width: 120, sortable: false },
        { key: 'end', label: 'Bis', type: 'date', width: 120, sortable: false },
        { key: 'short', label: '', width: 170, wide: true, render: (y) => months(y) < 12 && <span className="text-muted">Rumpfjahr, {months(y)} Monate</span> },
        { key: 'status', label: 'Stand', width: 130, sortable: false, render: (y) => (y.status === 'closed' ? <Badge tone="good">abgeschlossen</Badge> : <Badge tone="accent">offen</Badge>) },
        {
          key: 'do', label: '', width: 100, render: (y) => mayClose && (
            <span className="flex justify-end">
              <Button look="quiet" size="sm" icon={y.status === 'open' ? Lock : LockOpen} aria-label={y.status === 'open' ? 'Abschließen' : 'Wieder öffnen'} onClick={() => (period.set({ yearId: y.id }), navigate('/abschluss/schliessen'))} />
              {years.length > 1 && (y === years[0] || y === years.at(-1)) && <Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={async () => (await confirm({ title: `${y.name} löschen?`, text: 'Das geht nur, wenn in diesem Jahr nichts gebucht ist.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: y.id })} />}
            </span>
          ),
        },
      ]} />
      {adding && <AddYear after={years[0]?.end ?? null} onClose={() => setAdding(false)} />}
    </Card>
  )
}

function AddYear({ after, onClose }: { after: string | null; onClose: () => void }) {
  const client = useClient()
  const [start, setStart] = useState<string | null>(after && addDays(after, 1))
  const [end, setEnd] = useState<string | null>(null)
  const [error, setError] = useState<string>()
  const add = api.clients.addYear.useMutation({ success: 'Angelegt', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const whole = start && addDays(addMonths(start, 12), -1)
  return (
    <Dialog open size="sm" title="Wirtschaftsjahr anlegen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={add.isPending} disabled={!start} onClick={() => (setError(undefined), add.mutate({ clientId: client.id, start: start!, end: end ?? undefined }))}>Anlegen</Button></>}>
      <div className="grid gap-3">
        <Fields>
          <Field label="Beginnt am"><DateInput autoFocus value={start} onChange={setStart} /></Field>
          <Field label="Endet am" hint={whole ? `Leer: ${formatDate(whole)}` : undefined}><DateInput value={end} onChange={setEnd} /></Field>
        </Fields>
        <p className="text-sm text-muted">Ein kürzeres Jahr entsteht bei Gründung, Aufgabe oder Umstellung. Die Umstellung auf ein abweichendes Jahr braucht die Zustimmung des Finanzamts (§ 4a EStG).</p>
        {error && <p className="text-bad">{error}</p>}
      </div>
    </Dialog>
  )
}

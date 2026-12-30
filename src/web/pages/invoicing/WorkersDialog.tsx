import { useState } from 'react'
import { Plus } from 'lucide-react'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Dialog, Empty, Field, Fields, Form, Select, Sheet, Switch, Table, TextInput } from '../../kit/index.ts'
import type { Worker } from './projectParts.tsx'
import { PriceInput } from './shared.tsx'

/** Who works on projects, with the usual rate; employees may enter their own times. */
export function WorkersDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.invoicing.workers.use({ clientId: client.id })
  const [open, setOpen] = useState<Worker | 'new' | null>(null)
  return (
    <Sheet open title="Personen und Sätze" hint="Der Satz gilt, wenn das Projekt keinen eigenen hat." onClose={onClose} footer={<Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neue Person</Button>}>
      <Table rows={data} rowKey={(w) => w.id} onRow={setOpen} empty={<Empty title="Noch niemand">Hier stehen alle, die auf Projekten arbeiten, auch freie Kräfte und Sie selbst.</Empty>} columns={[
        { key: 'name', label: 'Name', render: (w) => <>{w.name}{w.employeeId && <span className="ml-2"><Badge tone="accent">trägt selbst ein</Badge></span>}{!w.active && <span className="ml-2"><Badge>nicht mehr dabei</Badge></span>}</> },
        { key: 'rate', label: 'Satz je Stunde', type: 'money', width: 130 },
      ]} />
      {open && <WorkerDialog worker={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Sheet>
  )
}

function WorkerDialog({ worker, onClose }: { worker: Worker | null; onClose: () => void }) {
  const client = useClient()
  const maySeeStaff = useCan('lohn:read')
  const staff = api.invoicing.workerCandidates.use(maySeeStaff ? { clientId: client.id } : false).data ?? []
  const [form, setForm] = useState({ name: worker?.name ?? '', rate: worker?.rate ?? null, employeeId: worker?.employeeId ?? null, active: worker ? Boolean(worker.active) : true })
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.invoicing.saveWorker.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  return (
    <Dialog open title={worker?.name ?? 'Neue Person'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="worker" busy={save.isPending} disabled={!form.name.trim()}>Speichern</Button></>}>
      <Form id="worker" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: worker?.id, ...form })}>
        {staff.length > 0 && <Field label="Mitarbeiter" error={error?.field === 'employeeId' && error.message} hint="Verknüpft: die Person trägt ihre Zeiten im Mitarbeiterbereich selbst ein.">
          <Select value={form.employeeId ?? 0} options={[{ value: 0, label: 'Nicht aus der Lohnabrechnung' }, ...staff.map((e) => ({ value: e.id, label: e.name }))]} onChange={(id) => set({ employeeId: id || null, name: form.name || (staff.find((e) => e.id === id)?.name ?? '') })} />
        </Field>}
        <Fields>
          <Field label="Name"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Satz je Stunde" hint="Leer: Preis der Leistung."><PriceInput value={form.rate} onChange={(rate) => set({ rate })} /></Field>
        </Fields>
        {worker && <Switch label="Arbeitet noch mit" checked={form.active} onChange={(active) => set({ active })} />}
        {error && error.field !== 'employeeId' && <p className="text-bad">{error.message}</p>}
      </Form>
    </Dialog>
  )
}

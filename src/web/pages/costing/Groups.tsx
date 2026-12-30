import { useState } from 'react'
import { Building2, Plus } from 'lucide-react'
import { type ShareView, shareViews } from '~/core/costing/stake.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, Dialog, Empty, Field, Fields, Form, NumberInput, Page, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { GroupView } from './GroupView.tsx'

type Group = Out<'costing', 'groups'>[number]

export default function Groups() {
  const mayWrite = useCan('abschluss:write')
  const { data } = api.costing.groups.use()
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  if (!data) return <Spinner />
  const shown = open ?? (data.length === 1 ? data[0]!.id : null)
  if (shown !== null) return <GroupView key={shown} id={shown} onBack={data.length > 1 ? () => setOpen(null) : undefined} onAdd={mayWrite ? () => setAdding(true) : undefined}>{adding && <GroupForm onClose={() => setAdding(false)} onSaved={setOpen} />}</GroupView>
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Konzern anlegen</Button>
  return (
    <Page title="Konzernabschluss" hint="Mehrere Mandanten als ein Unternehmen" actions={data.length > 0 && add}>
      <Card flush className="overflow-hidden">
        <Table<Group>
          rows={data} rowKey={(g) => g.id} onRow={(g) => setOpen(g.id)}
          empty={<Empty icon={Building2} title="Noch kein Konzern" action={add}>Mutter- und Tochterunternehmen, die Sie hier als Mandanten führen, werden zu einem Abschluss zusammengefasst.</Empty>}
          columns={[{ key: 'name', label: 'Konzern' }, { key: 'parent', label: 'Mutterunternehmen' }, { key: 'members', label: 'Beteiligungen', wide: true, sortable: false, render: (g) => g.members.join(', ') }]}
        />
      </Card>
      {adding && <GroupForm onClose={() => setAdding(false)} onSaved={setOpen} />}
    </Page>
  )
}

export function GroupForm({ group, onClose, onSaved }: { group?: { id: number; name: string; parentId: number; taxRate: number; shareView: ShareView }; onClose: () => void; onSaved?: (id: number) => void }) {
  const clients = api.clients.list.use()
  const [form, setForm] = useState(() => ({ name: group?.name ?? '', parentId: group?.parentId ?? null as number | null, taxRate: (group?.taxRate ?? 30) as number | null, shareView: group?.shareView ?? 'purchase' as ShareView }))
  const save = api.costing.saveGroup.useMutation({ success: 'Konzern gespeichert', onSuccess: (r) => (onSaved?.(r.id), onClose()) })
  return (
    <Dialog open title={group ? 'Konzern ändern' : 'Konzern anlegen'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="group" disabled={!form.name.trim() || !form.parentId} busy={save.isPending}>Speichern</Button></>}>
      <Form id="group" onSubmit={() => form.parentId && save.mutate({ id: group?.id, name: form.name, parentId: form.parentId, taxRate: form.taxRate ?? 0, shareView: form.shareView })}>
        <Fields>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} autoFocus /></Field>
          <Field label="Mutterunternehmen"><Select value={form.parentId} onChange={(parentId) => setForm({ ...form, parentId })} options={(clients.data ?? []).filter((c) => c.legalForm !== 'privat').map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))} /></Field>
          <Field label="Steuersatz für latente Steuern in Prozent" hint="Körperschaftsteuer, Solidaritätszuschlag und Gewerbesteuer zusammen (§ 306 HGB)."><NumberInput value={form.taxRate} onChange={(taxRate) => setForm({ ...form, taxRate })} /></Field>
          <Field label="Kauf und Verkauf von Anteilen einer Tochter, die Tochter bleibt" hint="Eine Entscheidung für alle Fälle. Sie wirkt auch auf frühere Jahre dieses Konzerns."><Select value={form.shareView} onChange={(shareView) => setForm({ ...form, shareView })} options={shareViews} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

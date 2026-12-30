import { useState } from 'react'
import { UserCheck } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Field, MoneyInput, Select, Table, Toolbar } from '../../kit/index.ts'
import { FormDialog, type TownScope } from './shared.tsx'

const roles = { order: 'Anordnung', cash: 'Gemeindekasse' }

export function Officers({ clientId, info }: TownScope) {
  const { data } = api.public.officers.use({ clientId })
  const mayCommit = useCan('rewe:commit')
  const [form, setForm] = useState<{ userId: number | null; role: 'order' | 'cash' | 'none'; payLimit: number | null; fixed?: boolean } | null>(null)
  const save = api.public.saveOfficer.useMutation({ success: 'Gespeichert', onSuccess: () => setForm(null) })
  const cash = data?.officers.filter((o) => o.role === 'cash').length ?? 0
  return (
    <>
      <Callout title="Wer anordnet, zahlt nicht">Eine Person hat entweder die Anordnungsbefugnis oder gehört zur Kasse ({info.texts.separationLaw}). Feststellen und erfassen dürfen alle mit Schreibrecht im Rechnungswesen. Zahlungsläufe brauchen zwei Personen der Kasse{cash === 1 ? ', es ist erst eine eingetragen' : ''}.</Callout>
      {mayCommit && <Toolbar><Button look="primary" icon={UserCheck} onClick={() => setForm({ userId: null, role: 'order', payLimit: null })}>Zuständigkeit vergeben</Button></Toolbar>}
      <Card flush>
        <Table
          rows={data?.officers} rowKey={(o) => o.userId} onRow={mayCommit ? (o) => setForm({ userId: o.userId, role: o.role, payLimit: o.payLimit, fixed: true }) : undefined}
          columns={[{ key: 'name', label: 'Person' }, { key: 'role', label: 'Aufgabe', render: (o) => <Badge tone={o.role === 'order' ? 'accent' : 'plain'}>{roles[o.role]}</Badge> }, { key: 'payLimit', label: 'Grenze je Anordnung', type: 'number', render: (o) => (o.role === 'cash' ? '' : o.payLimit === null ? 'Ohne Grenze' : formatEuro(o.payLimit)) }]}
          empty={<Empty icon={UserCheck} title="Noch niemand zuständig">Ohne Zuständigkeiten lässt sich nichts anordnen und nichts zahlen.</Empty>}
        />
      </Card>
      {form && (
        <FormDialog size="sm" title="Zuständigkeit" action="Speichern" busy={save.isPending} disabled={!form.userId} onClose={() => setForm(null)} onSubmit={() => save.mutate({ clientId, userId: form.userId!, role: form.role, payLimit: form.payLimit })}>
          <Field label="Person" hint="Zur Wahl stehen Ihr Team und alle mit Zugang zu diesem Mandanten."><Select value={form.userId} disabled={form.fixed} onChange={(userId) => setForm({ ...form, userId })} empty="Bitte wählen" options={(data?.people ?? []).map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Field label="Aufgabe"><Select value={form.role} onChange={(role) => setForm({ ...form, role: role ?? 'none' })} options={{ ...roles, none: 'Keine' }} /></Field>
          {form.role === 'order' && <Field label="Grenze je Anordnung" hint="Leer: ohne Grenze"><MoneyInput value={form.payLimit} onChange={(payLimit) => setForm({ ...form, payLimit })} /></Field>}
        </FormDialog>
      )}
    </>
  )
}

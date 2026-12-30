import { useState } from 'react'
import { ListChecks, Plus } from 'lucide-react'
import { incomeKindIds, incomeKinds, kindLabel } from '~/core/industry/health/kinds.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { AccountInput, Badge, Button, Card, Dialog, Empty, Field, Fields, Form, Select, Table, TextInput } from '../../../kit/index.ts'
import type { HealthSettings } from './Overview.tsx'

type Rule = Pick<Out<'industry', 'healthRules'>[number], 'account' | 'text' | 'kind'> & { id?: number }

export function Rules({ settings }: { settings: HealthSettings }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthRules.use({ clientId: client.id })
  const [editing, setEditing] = useState<Rule | null>(null)
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing({ account: null, text: null, kind: 'privat' })}>Regel anlegen</Button>
  return (
    <>
      <Card flush title="Regeln für Einnahmen" actions={add}>
        <Table
          rows={data} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={ListChecks} title="Noch keine Regeln">Eine Regel erkennt Einnahmen am Buchungstext, am Konto oder an beidem.</Empty>}
          columns={[
            { key: 'text', label: 'Buchungstext enthält', render: (r) => r.text ?? <span className="text-faint">beliebig</span> },
            { key: 'account', label: 'Konto', render: (r) => (r.account ? `${r.account} ${r.accountName ?? ''}` : <span className="text-faint">jedes Erlöskonto</span>) },
            { key: 'label', label: 'Art der Einnahme' },
            { key: 'group', label: 'Umsatzsteuer', wide: true, sortable: false, render: (r) => (incomeKinds[r.kind].group === 'free' ? 'steuerfrei' : <Badge tone="accent">Steuerpflichtig</Badge>) },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Texte gehen vor Konten. Die zusätzlichen Konten des Pakets brauchen keine Regel, sie sagen selbst, was sie sind. Kurze Texte wie „BG“ zählen nur als ganzes Wort.</p>
      {editing && <RuleDialog rule={editing} settings={settings} onClose={() => setEditing(null)} />}
    </>
  )
}

function RuleDialog({ rule, settings, onClose }: { rule: Rule; settings: HealthSettings; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(rule)
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const save = api.industry.healthSaveRule.useMutation({ success: 'Regel gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.healthRemoveRule.useMutation({ success: 'Regel gelöscht', onSuccess: onClose })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  return (
    <Dialog
      open title={rule.id ? 'Regel ändern' : 'Regel anlegen'} onClose={onClose}
      footer={
        <>
          {rule.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId: client.id, id: rule.id! })}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="health-rule" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="health-rule" onSubmit={() => save.mutate({ clientId: client.id, id: rule.id, account: form.account || null, text: form.text?.trim() || null, kind: form.kind })}>
        <Fields>
          <Field label="Buchungstext enthält" error={error('text')} hint="Leer lassen, wenn das Konto genügt."><TextInput autoFocus value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
          <Field label="Konto" error={error('account')} hint="Leer gilt für jedes Erlöskonto."><AccountInput only="ledger" value={form.account ?? ''} onChange={(account) => setForm({ ...form, account: account || null })} /></Field>
          <Field label="Art der Einnahme"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={incomeKindIds.map((value) => ({ value, label: kindLabel(value, settings.house) }))} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

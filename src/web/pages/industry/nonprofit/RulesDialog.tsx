import { useState } from 'react'
import { Plus } from 'lucide-react'
import { keyProblem, sphereIds, type SphereShares, spheres } from '~/core/industry/nonprofit/spheres.ts'
import { api, type Out } from '../../../api.ts'
import { Button, Dialog, Field, Fields, Form, NumberInput, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { TargetSelect } from './shared.tsx'

type Rules = Out<'industry', 'npRules'>
type Draft = { id?: number; name: string; shares: SphereShares }

/** Split keys, and cost centres that stand for a sphere. */
export function RulesDialog({ rules, onClose }: { rules: Rules; onClose: () => void }) {
  const { clientId } = useRange()
  const [draft, setDraft] = useState<Draft | null>(null)
  const center = api.industry.npAssignCenter.useMutation({ success: 'Zugeordnet' })
  const make = api.industry.npMakeCenters.useMutation({ success: 'Kostenstellen angelegt' })
  if (draft) return <KeyDialog draft={draft} onClose={() => setDraft(null)} />
  return (
    <Dialog open size="lg" title="Schlüssel und Kostenstellen" onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2"><h3 className="font-semibold">Schlüssel</h3><Button size="sm" icon={Plus} onClick={() => setDraft({ name: '', shares: {} })}>Schlüssel anlegen</Button></div>
      {rules.keys.length ? (
        <Table
          rows={rules.keys} rowKey={(k) => k.id} onRow={setDraft}
          columns={[{ key: 'name', label: 'Name' }, { key: 'shares', label: 'Verteilung', sortable: false, render: (k) => sphereIds.filter((s) => k.shares[s]).map((s) => `${spheres[s].short} ${k.shares[s]} %`).join(', ') }]}
        />
      ) : <p className="text-muted">Für Kosten, die mehreren Bereichen dienen, zum Beispiel Energie im Vereinsheim nach Fläche oder Stunden.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 mt-6 mb-2">
        <h3 className="font-semibold">Kostenstellen</h3>
        {!rules.centers.some((c) => c.nr === 'V1') && <Button size="sm" busy={make.isPending} onClick={() => make.mutate({ clientId })}>Vier Kostenstellen anlegen</Button>}
      </div>
      {rules.centers.length ? (
        <Table
          rows={rules.centers} rowKey={(c) => c.nr}
          columns={[{ key: 'nr', label: 'KOST1', width: 80 }, { key: 'name', label: 'Bezeichnung' }, { key: 'target', label: 'Bereich', sortable: false, render: (c) => <TargetSelect label={`Bereich für ${c.name}`} value={c.target} keys={rules.keys} onChange={(target) => center.mutate({ clientId, nr: c.nr, target })} /> }]}
        />
      ) : <p className="text-muted">Mit je einer Kostenstelle pro Bereich geben Sie den Bereich schon beim Buchen in KOST1 an.</p>}
    </Dialog>
  )
}

function KeyDialog({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const save = api.industry.npSaveKey.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.npRemoveKey.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const problem = keyProblem(form.shares)
  return (
    <Dialog
      open title={draft.id ? 'Schlüssel ändern' : 'Schlüssel anlegen'} onClose={onClose}
      footer={<>{draft.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: draft.id! })}>Löschen</Button>}<Button onClick={onClose}>Zurück</Button><Button look="primary" type="submit" form="np-key" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-key" onSubmit={() => save.mutate({ clientId, id: form.id, name: form.name, shares: form.shares })}>
        <Fields>
          <Field label="Name" className="sm:col-span-2"><TextInput placeholder="Vereinsheim nach Nutzung" value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field>
          {sphereIds.map((s) => <Field key={s} label={`${spheres[s].label} in %`}><NumberInput value={form.shares[s] ?? null} onChange={(n) => setForm({ ...form, shares: { ...form.shares, [s]: n ?? 0 } })} /></Field>)}
        </Fields>
        {problem && Object.values(form.shares).some(Boolean) && <p className="mt-3 text-warn">{problem}</p>}
      </Form>
    </Dialog>
  )
}

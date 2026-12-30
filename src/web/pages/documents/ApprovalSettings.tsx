import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, Dialog, Field, Fields, MoneyInput, Segmented, Spinner, Switch, TextInput } from '../../kit/index.ts'

type Settings = Out<'documents', 'approvalSettings'>

/** Who has to say yes to which invoices before they are booked and paid. */
export function ApprovalSettings({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.documents.approvalSettings.use({ clientId: client.id })
  const [value, setValue] = useState<Settings | null>(null)
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (data) setValue((old) => old ?? { ...data, steps: data.steps.length ? data.steps : [{ name: 'Geschäftsführung', from: 0, needed: 1, people: [] }] })
  }, [data])
  const save = api.documents.saveApprovalSettings.useMutation({ success: 'Freigabe gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const step = (index: number, change: Partial<Settings['steps'][number]>) => (setError(undefined), setValue({ ...value!, steps: value!.steps.map((s, i) => (i === index ? { ...s, ...change } : s)) }))
  return (
    <Dialog open size="lg" onClose={onClose} title="Rechnungsfreigabe" hint="Eingangsrechnungen werden erst nach der Freigabe gebucht und bezahlt."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!value} onClick={() => value && save.mutate({ clientId: client.id, active: value.active, required: value.required, auto: value.auto, steps: value.steps })}>Speichern</Button></>}>
      {!value ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          {error && <Callout tone="bad">{error}</Callout>}
          <div>
            <Switch checked={value.active} onChange={(active) => setValue({ ...value, active })} label="Freigabe verwenden" />
            {value.active && (
              <>
                <Switch checked={value.required} onChange={(required) => setValue({ ...value, required })} label="Ohne Freigabe nicht buchen" />
                <Switch checked={value.auto} onChange={(auto) => setValue({ ...value, auto })} label="Sicher gelesene Rechnungen gleich vorlegen" hint="Sonst gibt die Kanzlei sie einzeln zur Freigabe." />
              </>
            )}
          </div>
          {value.active && value.steps.map((s, i) => (
            <section key={i} className="border border-line rounded-lg p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between"><h3 className="font-semibold">{i + 1}. Stufe</h3>{value.steps.length > 1 && <Button size="sm" look="quiet" icon={Trash2} aria-label="Stufe entfernen" onClick={() => setValue({ ...value, steps: value.steps.filter((_, n) => n !== i) })} />}</div>
              <Fields columns={3}>
                <Field label="Name"><TextInput value={s.name} onChange={(name) => step(i, { name })} /></Field>
                <Field label="Ab Bruttobetrag"><MoneyInput value={s.from} onChange={(from) => step(i, { from: from ?? 0 })} /></Field>
                <Field label="Wie viele geben frei"><Segmented label="Wie viele geben frei" value={String(s.needed) as '1' | '2'} onChange={(n) => step(i, { needed: Number(n) as 1 | 2 })} items={[{ value: '1', label: 'Eine Person' }, { value: '2', label: 'Vier Augen' }]} /></Field>
              </Fields>
              <div>
                <div className="text-sm font-medium text-muted mb-1">Personen</div>
                <div className="grid sm:grid-cols-2 gap-x-6">
                  {value.candidates.map((p) => <Checkbox key={p.id} checked={s.people.includes(p.id)} onChange={(on) => step(i, { people: on ? [...s.people, p.id] : s.people.filter((id) => id !== p.id) })} label={<>{p.name} <span className="text-muted">{p.side === 'client' ? 'Mandant' : 'Kanzlei'}</span></>} />)}
                </div>
              </div>
            </section>
          ))}
          {value.active && value.steps.length < 5 && <Button className="self-start" icon={Plus} onClick={() => setValue({ ...value, steps: [...value.steps, { name: '', from: 500_000, needed: 2, people: [] }] })}>Weitere Stufe</Button>}
        </div>
      )}
    </Dialog>
  )
}

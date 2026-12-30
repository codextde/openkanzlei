import { useState } from 'react'
import scheme from '~/data/bwa.json'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Fields, Select, Spinner } from '../../kit/index.ts'

type Target = 'ukv.2' | 'ukv.4' | 'ukv.5' | 'ukv.7'
type Rules = { rows: Record<string, Target>; cost1: Record<string, Target> }
const targets: Record<Target, string> = { 'ukv.2': 'Herstellungskosten', 'ukv.4': 'Vertriebskosten', 'ukv.5': 'Verwaltungskosten', 'ukv.7': 'Sonstige Aufwendungen' }
const costs = scheme.filter((r) => r.type === 'accounts' && ['material', 'personal', 'raum', 'versicherung', 'besondere', 'kfz', 'werbung_reise', 'warenabgabe', 'abschreibung', 'reparatur', 'sonstige'].includes(r.id))

/** Cost of sales format: which kind of cost belongs to production, sales or administration. */
export function FunctionRulesDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.reports.functionRules.use({ clientId: client.id })
  const centers = api.ledger.costCenters.use({ clientId: client.id }).data?.filter((c) => c.dimension === 1) ?? []
  const [draft, setDraft] = useState<Rules | null>(null)
  const save = api.reports.saveFunctionRules.useMutation({ success: 'Zuordnung gespeichert', onSuccess: onClose })
  const rules = draft ?? (data as Rules | undefined)
  return (
    <Dialog open onClose={onClose} size="lg" title="Zuordnung für das Umsatzkostenverfahren" hint="Eine Kostenstelle geht vor. Ohne Kostenstelle zählt die Kostenart."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!rules} onClick={() => rules && save.mutate({ clientId: client.id, ...rules })}>Speichern</Button></>}>
      {!rules ? <Spinner /> : (
        <div className="grid gap-6">
          <Fields columns={3}>
            {costs.map((r) => <Field key={r.id} label={r.label}><Select value={rules.rows[r.id] ?? 'ukv.7'} options={targets} onChange={(v) => setDraft({ ...rules, rows: { ...rules.rows, [r.id]: v } })} /></Field>)}
          </Fields>
          {centers.length > 0 && (
            <section>
              <h3 className="font-semibold mb-3">Kostenstellen</h3>
              <Fields columns={3}>
                {centers.map((c) => (
                  <Field key={c.id} label={`${c.nr} ${c.name}`}>
                    <Select value={rules.cost1[c.nr] ?? null} empty="Nach Kostenart" options={targets} onChange={(v) => setDraft({ ...rules, cost1: v ? { ...rules.cost1, [c.nr]: v } : Object.fromEntries(Object.entries(rules.cost1).filter(([k]) => k !== c.nr)) })} />
                  </Field>
                ))}
              </Fields>
            </section>
          )}
        </div>
      )}
    </Dialog>
  )
}

import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, Dialog, Field, Form, Money, MoneyInput, Spinner, Table, TextInput } from '../../kit/index.ts'
import { Hint, Law, useYear } from './parts.tsx'

type Row = Out<'closing', 'liabilities'>[number]
const sources = { loan: 'Tilgungsplan', input: 'von Hand', chart: 'Kontenart' }

/** Remaining terms and securities of the liabilities (§ 268 Abs. 5, § 285 Nr. 1, 2 HGB). */
export function Liabilities() {
  const { key, may } = useYear()
  const { data } = api.closing.liabilities.use(key)
  const [current, setCurrent] = useState<Row | null>(null)
  if (!data) return <Spinner />
  const money = (name: 'total' | 'upTo1' | 'from1To5' | 'over5' | 'secured', label: string, wide = false) => ({ key: name, label, type: 'money' as const, total: true, wide, width: 104 })
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-lg font-semibold">Verbindlichkeitenspiegel</h2><Law>§ 268 Abs. 5, § 285 Nr. 1, 2 HGB</Law></header>
      <Card flush>
        <Table rows={data} rowKey={(r) => r.nr} onRow={may ? setCurrent : undefined} empty={<p className="p-4 text-muted">Keine Verbindlichkeiten.</p>} columns={[
          { key: 'name', label: 'Konto', className: 'max-w-0 w-full truncate', render: (r) => <span title={r.name}><span className="text-muted">{r.nr}</span> {r.name}</span> }, money('total', 'Gesamt'), money('upTo1', 'bis 1 Jahr', true), money('from1To5', '1 bis 5 Jahre', true), money('over5', 'über 5 Jahre', true), money('secured', 'gesichert', true),
          { key: 'source', label: 'Quelle', width: 110, wide: true, render: (r) => <Badge>{sources[r.source]}</Badge> },
        ]} />
      </Card>
      <Hint>Darlehen mit Tilgungsplan werden von selbst aufgeteilt. Alles andere gilt nach der Kontenart, eine Zeile anklicken ändert sie.</Hint>
      {current && <TermsDialog row={current} onClose={() => setCurrent(null)} />}
    </>
  )
}

function TermsDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const { key } = useYear()
  const [form, setForm] = useState({ from1To5: row.from1To5, over5: row.over5, secured: row.secured, security: row.security })
  const save = api.closing.saveLiability.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const field = (name: 'from1To5' | 'over5' | 'secured', label: string) => <Field label={label}><MoneyInput value={form[name] || null} onChange={(v) => setForm({ ...form, [name]: v ?? 0 })} /></Field>
  return (
    <Dialog open onClose={onClose} title={row.name} hint={<>Saldo <Money cents={row.total} />, davon bis 1 Jahr <Money cents={row.total - form.from1To5 - form.over5} /></>}
      footer={<>{row.source === 'input' && <Button className="mr-auto" onClick={() => save.mutate({ ...key, account: row.nr, terms: null })}>Automatisch</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="terms" busy={save.isPending}>Speichern</Button></>}>
      <Form id="terms" onSubmit={() => save.mutate({ ...key, account: row.nr, terms: form })} className="grid gap-3 sm:grid-cols-3">
        {field('from1To5', 'Fällig in 1 bis 5 Jahren')}{field('over5', 'Fällig nach 5 Jahren')}{field('secured', 'Davon gesichert')}
        <Field label="Art der Sicherheit" className="sm:col-span-3"><TextInput maxLength={200} value={form.security} onChange={(security) => setForm({ ...form, security })} placeholder="Grundschuld, Sicherungsübereignung" /></Field>
      </Form>
    </Dialog>
  )
}

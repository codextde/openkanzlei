import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Combobox, Dialog, Field, Form, Select } from '../../kit/index.ts'

type Income = NonNullable<Out<'taxes', 'income'>>

/** What the owners have income from, and the tax offices of business and home: both decide which returns are due. */
export function IncomeKind({ mayWrite }: { mayWrite: boolean }) {
  const client = useClient()
  const { data } = api.taxes.income.use({ clientId: client.id })
  const [editing, setEditing] = useState(false)
  if (!data) return null
  const elsewhere = data.home && !data.home.nr ? data.owners : []
  return (
    <Card title="Einkunftsart" actions={mayWrite && (data.offers.length > 0 || data.home) && <Button size="sm" look="quiet" icon={Pencil} onClick={() => setEditing(true)}>Ändern</Button>}>
      <p><b>{data.label}</b>{data.farmBeside && ', daneben Land- und Forstwirtschaft (§ 13 EStG)'} <span className="text-muted">{data.source}</span></p>
      <p className="text-muted">{data.trade ? 'Mit Gewerbesteuer.' : data.noRate ? 'Ohne Gewerbesteuer, solange in den Stammdaten der Hebesatz fehlt.' : 'Ohne Gewerbesteuer.'}{data.home?.nr && ` Finanzamt des Wohnsitzes: ${data.home.name}.`}{data.separate && ' Der Gewinn wird gesondert festgestellt.'}</p>
      {elsewhere.map((o) => <div key={o.id} className="mt-3"><Callout tone="warn" title="Zwei Finanzämter">Für die Einkommensteuer von {o.name} ist {o.office} zuständig, für den Betrieb {data.office.name}. Dann wird der Gewinn gesondert festgestellt (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO). Bitte das Finanzamt des Wohnsitzes hier eintragen.</Callout></div>)}
      {editing && <IncomeDialog data={data} suggested={elsewhere[0]?.taxOffice ?? null} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function IncomeDialog({ data, suggested, onClose }: { data: Income; suggested: string | null; onClose: () => void }) {
  const client = useClient()
  const [kind, setKind] = useState<string>(data.chosen ?? '')
  const [office, setOffice] = useState<string | null>(data.home?.nr ?? suggested)
  const list = api.clients.taxOffices.use()
  const save = api.taxes.saveIncome.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Einkunftsart und Finanzamt" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="income" busy={save.isPending}>Speichern</Button></>}>
      <Form id="income" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, kind: (kind || null) as Income['chosen'], homeOffice: office })}>
        {data.offers.length > 0 && <Field label="Einkunftsart" hint="Sie entscheidet über Gewerbesteuer und Anlagen. Abgegebene Erklärungen ändern sich nicht."><Select value={kind} onChange={setKind} options={[{ value: '', label: `Von selbst: ${data.usual}` }, ...data.offers]} /></Field>}
        {data.home && <Field label="Finanzamt des Wohnsitzes" hint={`Nur eintragen, wenn es nicht ${data.office.name || 'das Finanzamt des Betriebs'} ist. Dann kommt die gesonderte Feststellung dazu.`}><Combobox value={office} onChange={(nr) => setOffice(nr || null)} options={(list.data?.offices ?? []).map((o) => ({ value: o.nr, label: o.name }))} placeholder="Nummer oder Name" /></Field>}
      </Form>
    </Dialog>
  )
}

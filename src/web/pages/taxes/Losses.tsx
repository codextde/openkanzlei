import { useState } from 'react'
import { Link } from 'wouter'
import { returnKinds } from '~/server/modules/taxes/states.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Dialog, Field, Form, MoneyInput, NumberInput, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'

type Loss = Out<'taxes', 'losses'>[number]
type Line = Loss['years'][number]

/** What was lost in one year and can be set off in the next, as computed and as assessed by the tax office. */
export function Losses() {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const staff = useMe().kind === 'staff'
  const { data } = api.taxes.losses.use({ clientId: client.id })
  const { data: accounts } = api.taxes.limitedAccounts.use({ clientId: client.id })
  const [edit, setEdit] = useState<{ kind: Loss['kind']; line: Line | null } | null>(null)
  if (!data || !accounts) return <Spinner />
  if (data.length === 0 && accounts.length === 0) return <p className="text-muted">Eine Personengesellschaft ohne Gewerbesteuer trägt keine eigenen Verluste vor. Sie gehen an die Beteiligten.</p>
  return (
    <>
      {data.map((d) => (
        <Card key={d.kind} flush title={`Verlustvortrag ${returnKinds[d.kind]}`} actions={staff && mayWrite && <Button size="sm" onClick={() => setEdit({ kind: d.kind, line: null })}>Eintragen</Button>}>
          <Table rows={d.years} rowKey={(l) => l.year} onRow={staff && mayWrite ? (line) => setEdit({ kind: d.kind, line }) : undefined}
            empty={<p className="px-4 pb-4 text-muted">Es sind keine Verluste vorgetragen.</p>}
            columns={[
              { key: 'year', label: 'Zum 31.12.', width: 110 },
              { key: 'opening', label: 'Vortrag am Jahresanfang', type: 'money', wide: true },
              { key: 'closing', label: 'Laut Erklärung', type: 'money' },
              { key: 'amount', label: 'Festgestellt oder vorgemerkt', type: 'money' },
              { key: 'state', label: 'Stand', sortable: false, render: (l) => (l.differs ? <Badge tone="warn">Weicht ab</Badge> : l.assessed ? <Badge tone="good">Festgestellt</Badge> : l.amount !== null ? <Badge>Berechnet</Badge> : null) },
              { key: 'note', label: 'Notiz', wide: true },
            ]} />
        </Card>
      ))}
      {accounts.map((a) => (
        <Card key={a.id} flush title={`Verrechenbarer Verlust ${a.name} (§ 15a EStG)`}>
          <Table rows={a.years} rowKey={(y) => y.year} columns={[
            { key: 'year', label: 'Zum 31.12.', width: 110, render: (y) => (y.returnId ? <Link className="text-accent" href={`/steuern/${y.returnId}`}>{y.year}</Link> : y.year) },
            { key: 'closing', label: 'Kapitalkonto', type: 'money', wide: true },
            { key: 'before', label: 'Stand am Jahresanfang', type: 'money', wide: true },
            { key: 'restricted', label: 'Neuer Verlust', type: 'money', wide: true },
            { key: 'attributed', label: 'Aus Entnahmen', type: 'money', wide: true },
            { key: 'offset', label: 'Mit Gewinn verrechnet', type: 'money', wide: true },
            { key: 'forward', label: 'Stand am Jahresende', type: 'money' },
            { key: 'state', label: 'Stand', sortable: false, render: (y) => (y.assessed ? <Badge tone="good">Erklärt</Badge> : <Badge>Berechnet</Badge>) },
          ]} />
        </Card>
      ))}
      {edit && <LossDialog {...edit} onClose={() => setEdit(null)} />}
    </>
  )
}

function LossDialog({ kind, line, onClose }: { kind: Loss['kind']; line: Line | null; onClose: () => void }) {
  const client = useClient()
  const [year, setYear] = useState<number | null>(line?.year ?? new Date().getFullYear() - 2)
  const [amount, setAmount] = useState<number | null>(line?.amount ?? line?.closing ?? null)
  const [assessed, setAssessed] = useState(line?.assessed ?? true)
  const [note, setNote] = useState(line?.note ?? '')
  const save = api.taxes.saveLoss.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={`Verlustvortrag ${returnKinds[kind]}`} hint="Der Betrag geht in die Erklärung des Folgejahres." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="loss" busy={save.isPending}>Speichern</Button></>}>
      <Form id="loss" className="grid gap-4" onSubmit={() => year && save.mutate({ clientId: client.id, kind, year, amount: Math.abs(amount ?? 0), assessed, note: note || null })}>
        <Field label="Zum 31.12. des Jahres"><NumberInput digits={0} value={year} onChange={setYear} disabled={line !== null} /></Field>
        <Field label="Betrag"><MoneyInput value={amount} onChange={setAmount} /></Field>
        <Switch checked={assessed} onChange={setAssessed} label="Vom Finanzamt festgestellt" hint="Dann ändert eine neue Berechnung den Betrag nicht mehr" />
        <Field label="Notiz"><TextInput value={note} onChange={setNote} /></Field>
      </Form>
    </Dialog>
  )
}

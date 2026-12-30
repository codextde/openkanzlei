import { useState } from 'react'
import { FileDown, Table2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm, DateInput, Dialog, Field, Fields, Form, Sheet, TextInput } from '../../kit/index.ts'
import { type Data, FormView } from './shared.tsx'

/** The application as the form asks for it, to copy into Mein ELSTER. */
export function Application({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('steuern:commit') && staff
  const [filing, setFiling] = useState(false)
  const reopen = api.reliefs.reopenResearch.useMutation({ success: 'Antrag wieder offen' })
  const file = (name: string) => fileUrl(`reliefs/${client.id}/research/${data.period.end}/${name}`)
  const undo = async () => (await confirm({ title: 'Antrag zurücknehmen?', text: 'Nur hier im Programm. Beim Finanzamt ändert sich nichts.', action: 'Zurücknehmen' })) && reopen.mutate({ clientId: client.id, fiscalEnd: data.period.end })
  return (
    <Sheet open size="lg" onClose={onClose} title={`Forschungszulage ${data.period.name}`} hint={data.filedOn ? `Beantragt am ${formatDate(data.filedOn)}` : `Eingabehilfe, Antrag möglich bis ${formatDate(data.deadline.due)}`}
      footer={<>
        <Button icon={FileDown} href={file('entry-aid.pdf')}>PDF</Button><Button icon={Table2} href={file('entry-aid.csv')}>CSV</Button>
        {mayFile && (data.filedOn ? <Button onClick={() => void undo()}>Zurücknehmen</Button> : <Button look="primary" disabled={data.result.allowance === 0 || data.period.end >= today()} onClick={() => setFiling(true)}>Als gestellt eintragen</Button>)}
      </>}>
      <div className="grid gap-5">
        <Callout>Den Antrag stellen Sie in Mein ELSTER, in dieser Reihenfolge. Direkt senden kann das Programm ihn nicht: Die amtlichen Feldnummern bekommen nur registrierte Hersteller.</Callout>
        {!data.filedOn && data.obstacles.length > 0 && <Callout tone="warn" title="Vorher klären">{data.obstacles.map((o) => <p key={o}>{o}</p>)}</Callout>}
        <FormView sections={data.form} />
      </div>
      {filing && <FiledDialog data={data} onClose={() => setFiling(false)} />}
    </Sheet>
  )
}

function FiledDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const save = api.reliefs.fileResearch.useMutation({ success: 'Antrag eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Antrag gestellt" hint={`${formatEuro(data.result.allowance)}. Danach sind die Angaben für ${data.period.name} gesperrt.`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="research-filed" disabled={!date} busy={save.isPending}>Eintragen</Button></>}>
      <Form id="research-filed" onSubmit={() => date && save.mutate({ clientId: client.id, fiscalEnd: data.period.end, date, ticket: ticket || null })}>
        <Fields columns={1}>
          <Field label="Gestellt am"><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Transferticket"><TextInput value={ticket} onChange={setTicket} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

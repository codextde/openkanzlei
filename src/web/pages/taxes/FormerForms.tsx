import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Dialog, Field, Form } from '../../kit/index.ts'

type Forms = Out<'taxes', 'forms'>

/** After a change of the legal form: until when the old one counted. Losses depend on it. */
export function FormerForms({ mayWrite }: { mayWrite: boolean }) {
  const client = useClient()
  const { data } = api.taxes.forms.use({ clientId: client.id })
  const [editing, setEditing] = useState(false)
  const save = api.taxes.saveForms.useMutation({ success: 'Gespeichert' })
  const last = data?.list.at(-1)
  if (!data || !last) return null
  return (
    <Card title="Frühere Rechtsform" actions={mayWrite && !data.open && <Button size="sm" look="quiet" icon={Pencil} onClick={() => setEditing(true)}>Ändern</Button>}>
      {data.open ? (
        <Callout tone="warn" title="Seit wann gilt die neue Rechtsform?">
          <p>In den Stammdaten wurde die Rechtsform am {formatDate(data.changedAt)} von {last.label} auf {data.now} geändert. Gerechnet ist ein Wechsel nach dem {formatDate(last.until)}. Verluste gehen dabei oft nicht oder nur zum Teil über.</p>
          {mayWrite && <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" look="primary" onClick={() => setEditing(true)}>Tag angeben</Button><Button size="sm" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, list: [] })}>War nur eine Berichtigung</Button></div>}
        </Callout>
      ) : data.list.map((f) => <p key={f.until}><b>{f.label}</b> <span className="text-muted">bis {formatDate(f.until)}</span></p>)}
      {editing && <FormsDialog list={data.list} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function FormsDialog({ list, onClose }: { list: Forms['list']; onClose: () => void }) {
  const client = useClient()
  const [days, setDays] = useState<(string | null)[]>(list.map((f) => f.until))
  const save = api.taxes.saveForms.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Frühere Rechtsform" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="forms" busy={save.isPending}>Speichern</Button></>}>
      <Form id="forms" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, list: list.flatMap((f, n) => (days[n] ? [{ legalForm: f.legalForm, until: days[n] }] : [])) })}>
        {list.map((f, n) => <Field key={n} label={`${f.label} bis`} hint="Steuerlicher Stichtag, Ende eines Wirtschaftsjahres. Leer: Diese Rechtsform gab es nicht."><DateInput value={days[n] ?? null} onChange={(day) => setDays(days.map((d, i) => (i === n ? day : d)))} /></Field>)}
      </Form>
    </Dialog>
  )
}

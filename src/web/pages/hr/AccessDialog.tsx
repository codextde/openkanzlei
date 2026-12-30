import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, confirm, Dialog, Facts, Field, Form, TextInput } from '../../kit/index.ts'
import { accessText } from './Files.tsx'
import { LinkBox } from './LinkBox.tsx'
import { moment } from './parts.tsx'

/** Lets an employee into the self-service, or takes the access away. */
export function AccessDialog({ file, onClose }: { file: Out<'hr', 'personnelFile'>; onClose: () => void }) {
  const client = useClient()
  const [email, setEmail] = useState(file.access?.email ?? file.email ?? '')
  const [result, setResult] = useState<Out<'hr', 'openAccess'> | null>(null)
  const mail = api.hr.joiners.use({ clientId: client.id })
  const openAccess = api.hr.openAccess.useMutation({ onSuccess: setResult })
  const close = api.hr.closeAccess.useMutation({ success: 'Zugang entfernt', onSuccess: onClose })
  const run = (byMail: boolean) => openAccess.mutate({ clientId: client.id, employeeId: file.id, email, origin: location.origin, mail: byMail })
  const a = file.access
  return (
    <Dialog open title={`Zugang für ${file.name}`} hint="Sieht nur eigene Daten: Abrechnungen, Urlaub, Arbeitszeit und Reisekosten." onClose={onClose}
      footer={result ? <Button look="primary" onClick={onClose}>Fertig</Button> : <>
        <span className="flex-1">{a && <Button look="danger" busy={close.isPending} onClick={async () => (await confirm({ title: 'Zugang entfernen?', text: 'Der Mitarbeiter wird sofort abgemeldet. Seine Daten bleiben erhalten.', action: 'Entfernen', danger: true })) && close.mutate({ clientId: client.id, employeeId: file.id })}>Entfernen</Button>}</span>
        <Button onClick={onClose}>Abbrechen</Button>
        {mail.data?.mail && <Button busy={openAccess.isPending} disabled={!email} onClick={() => run(true)}>Per E-Mail einladen</Button>}
        <Button look="primary" type="submit" form="access" busy={openAccess.isPending} disabled={!email}>{a ? 'Neuen Link erzeugen' : 'Einladen'}</Button>
      </>}>
      {result ? (
        result.waiting ? <p>Zu {email} gibt es schon einen Zugang. Damit niemand Fremdes hineinkommt, ist ein Link per E-Mail dorthin unterwegs. Sobald {file.name} damit ein neues Passwort gewählt hat, erscheint dort auch dieses Arbeitsverhältnis.</p>
          : result.mailed ? <p>Die Einladung ist an {email} unterwegs.</p> : result.invite ? <LinkBox link={`${location.origin}/?einladung=${result.invite}`} hint="Gilt 14 Tage und nur einmal. Der Link wird nicht noch einmal gezeigt." />
          : <p>{email} hat schon einen Zugang. {file.name} meldet sich damit wie gewohnt an und findet das neue Arbeitsverhältnis dort.</p>
      ) : (
        <Form id="access" onSubmit={() => run(false)} className="grid grid-cols-1 gap-4">
          {a && <Facts items={[['Stand', accessText(a)], ['Letzte Anmeldung', a.lastLogin && moment(a.lastLogin)]]} />}
          <Field label="E-Mail des Mitarbeiters" hint="Am besten die private Adresse, damit die Abrechnungen auch nach dem Austritt erreichbar sind."><TextInput autoFocus type="email" value={email} onChange={setEmail} /></Field>
        </Form>
      )}
    </Dialog>
  )
}

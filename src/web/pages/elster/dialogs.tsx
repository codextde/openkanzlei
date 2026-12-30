import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { addDays, today } from '~/core/dates.ts'
import { api, ApiError, type Out } from '../../api.ts'
import { Button, Callout, DateInput, Dialog, DropZone, Field, Fields, Form, TextArea, TextInput, toast } from '../../kit/index.ts'
import { fileByHand } from './parts.tsx'

export type Filing = Out<'elster', 'get'>
interface Props {
  filing: Filing
  onClose: () => void
  onDone?: () => void
}
const target = (f: Filing) => ({ clientId: f.clientId, id: f.id })

/** Handed in through the portal: day, ticket, protocol. */
export function ManualDialog({ filing, onClose, onDone }: Props) {
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!date) return toast('Bitte den Tag der Übermittlung eintragen.', 'bad')
    setBusy(true)
    try {
      await fileByHand(target(filing), { date, ticket, file })
      toast('Als abgegeben vermerkt.')
      onDone?.()
      onClose()
    } catch (error) {
      toast(error instanceof ApiError ? error.message : 'Das hat nicht geklappt.', 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Von Hand übermittelt" hint={filing.title}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="manual" busy={busy}>Als abgegeben vermerken</Button></>}>
      <Form id="manual" onSubmit={() => void save()} className="grid gap-4">
        <p className="text-muted">Die Zahlen gelten danach als abgegeben und lassen sich nicht mehr ändern, nur berichtigen. {filing.portal && <a className="inline-flex items-center gap-1 text-accent" href={filing.portal} target="_blank" rel="noreferrer">Portal öffnen <ExternalLink size={13} /></a>}</p>
        <Fields>
          <Field label="Übermittelt am"><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Transferticket" hint="Steht im Übertragungsprotokoll"><TextInput value={ticket} onChange={setTicket} maxLength={60} /></Field>
        </Fields>
        <Field label="Übertragungsprotokoll">
          <DropZone compact multiple={false} accept="application/pdf" onFiles={(files) => setFile(files[0] ?? null)}>{file ? file.name : 'PDF hierher ziehen oder auswählen'}</DropZone>
        </Field>
      </Form>
    </Dialog>
  )
}

/** Asks for the PIN when it is not kept, then sends. */
export function SendDialog({ filing, onClose, onDone }: Props) {
  const [pin, setPin] = useState('')
  const send = api.elster.send.useMutation({
    onSuccess: (r) => {
      toast(r.status === 'accepted' ? `Angenommen${r.ticket ? `, Ticket ${r.ticket}` : ''}.` : r.text, r.status === 'accepted' || r.status === 'tested' ? 'plain' : 'bad')
      if (r.status === 'accepted') onDone?.()
      onClose()
    },
  })
  const { test, pinStored } = filing.sending
  const go = (asTest: boolean) => send.mutate({ ...target(filing), pin: pin || undefined, test: asTest || undefined })
  return (
    <Dialog open onClose={onClose} title={test ? 'Als Testfall senden' : 'An das Finanzamt senden'} hint={filing.title} size="sm"
      footer={<>{!test && <Button disabled={send.isPending} onClick={() => go(true)}>Nur testen</Button>}<Button look="primary" type="submit" form="send" busy={send.isPending}>{test ? 'Testfall senden' : 'Jetzt senden'}</Button></>}>
      <Form id="send" onSubmit={() => go(false)} className="grid gap-4">
        <p className="text-muted">{test ? 'Der Testbetrieb ist eingeschaltet. Die Meldung gilt danach nicht als abgegeben.' : 'Mit dem Senden ist die Meldung abgegeben. Änderungen gehen danach nur noch als berichtigte Meldung.'}</p>
        <Field label="PIN des Zertifikats" hint={pinStored ? 'Leer lassen: Die hinterlegte PIN wird verwendet.' : undefined}><TextInput type="password" autoComplete="off" value={pin} onChange={setPin} required={!pinStored} /></Field>
      </Form>
    </Dialog>
  )
}

/** The client releases the figures in the portal, or somebody notes that they did. */
export function ApprovalDialog({ filing, onClose }: Props) {
  const [message, setMessage] = useState('')
  const [due, setDue] = useState<string | null>(addDays(today(), 3))
  const [note, setNote] = useState('')
  const ask = api.elster.askApproval.useMutation({ success: 'Die Freigabe ist angefragt. Der Mandant sieht sie im Portal.', onSuccess: onClose })
  const approve = api.elster.approve.useMutation({ success: 'Freigegeben.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Freigabe einholen" hint={filing.title}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="ask" busy={ask.isPending}>Im Portal anfragen</Button></>}>
      <div className="grid gap-5">
        <Form id="ask" className="grid gap-4" onSubmit={() => ask.mutate({ ...target(filing), message: message || undefined, due })}>
          <Field label="Nachricht" hint="Leer: Die wichtigsten Zahlen werden genannt. Der Entwurf hängt als PDF an."><TextArea rows={3} maxLength={2000} value={message} onChange={setMessage} /></Field>
          <Field label="Antwort bis" className="max-w-44"><DateInput value={due} onChange={setDue} /></Field>
        </Form>
        <Form className="grid gap-3 border-t border-line pt-4" onSubmit={() => approve.mutate({ ...target(filing), note })}>
          <Field label="Oder: Freigabe liegt schon vor" hint="Wer hat wann und wie freigegeben?"><TextInput value={note} onChange={setNote} minLength={3} maxLength={300} placeholder="Telefonat mit Frau Linde am 12.01." /></Field>
          <Button type="submit" className="justify-self-start" disabled={note.trim().length < 3} busy={approve.isPending}>Freigabe vermerken</Button>
        </Form>
      </div>
    </Dialog>
  )
}

/** After a transmission without a clear answer: did it arrive? */
export function SettleDialog({ filing, onClose, onDone }: Props) {
  const [ticket, setTicket] = useState('')
  const settle = api.elster.settle.useMutation({ success: (_, i) => (i.arrived ? 'Als angenommen vermerkt.' : 'Die Meldung lässt sich jetzt erneut senden.'), onSuccess: (_, i) => (i.arrived && onDone?.(), onClose()) })
  return (
    <Dialog open onClose={onClose} title="Ist die Meldung angekommen?" hint={filing.title}
      footer={<><Button busy={settle.isPending} onClick={() => settle.mutate({ ...target(filing), arrived: false })}>Nicht angekommen</Button><Button look="primary" busy={settle.isPending} onClick={() => settle.mutate({ ...target(filing), arrived: true, ticket: ticket || null })}>Ist angekommen</Button></>}>
      <div className="grid gap-4">
        <Callout tone="warn">Beim Senden kam keine eindeutige Antwort. In Mein ELSTER steht unter „Übermittelte Formulare“, ob die Meldung vorliegt. Bis dahin wird nichts ein zweites Mal gesendet.</Callout>
        <Field label="Transferticket" hint="Wenn sie angekommen ist"><TextInput value={ticket} onChange={setTicket} maxLength={60} /></Field>
      </div>
    </Dialog>
  )
}

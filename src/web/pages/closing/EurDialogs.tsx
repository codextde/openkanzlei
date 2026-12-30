import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Checkbox, DateInput, Dialog, Field, Form, Select, TextArea, TextInput } from '../../kit/index.ts'
import type { EurData } from './EurAnnex.tsx'
import { useYear } from './parts.tsx'

/** Date and ticket of the return somebody typed into Mein ELSTER. */
export function FiledDialog({ data, onClose }: { data: EurData; onClose: () => void }) {
  const { key } = useYear()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const file = api.closing.fileEur.useMutation({ success: 'Abgabe eingetragen', onSuccess: onClose, onError: (e) => (setError({ field: e.field, message: e.message }), true) })
  const hints = data.findings.length
  return (
    <Dialog open size="sm" onClose={onClose} title={data.filing ? 'Berichtigung eintragen' : 'Als abgegeben eintragen'} hint={`Anlage EÜR ${data.year}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="eurFiled" disabled={!date || (hints > 0 && !confirmed)} busy={file.isPending}>Eintragen</Button></>}>
      <Form id="eurFiled" className="grid gap-4" onSubmit={() => date && (!hints || confirmed) && file.mutate({ ...key, date, ticket: ticket || null, confirmed })}>
        <Field label="Abgegeben am" error={error?.field === 'date' && error.message}><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Transferticket" hint="Steht im Übertragungsprotokoll von ELSTER"><TextInput maxLength={60} value={ticket} onChange={setTicket} /></Field>
        {hints > 0 && <Checkbox checked={confirmed} onChange={setConfirmed} label={hints === 1 ? 'Der Hinweis der Prüfung ist angesehen' : `Die ${hints} Hinweise der Prüfung sind angesehen`} />}
        {error && error.field !== 'date' && <p className="text-bad">{error.message}</p>}
      </Form>
    </Dialog>
  )
}

export function AskDialog({ data, onClose }: { data: EurData; onClose: () => void }) {
  const { key } = useYear()
  const [message, setMessage] = useState('Bitte prüfen Sie die Angaben und geben Sie die Erklärung frei. Danach reichen wir sie beim Finanzamt ein.')
  const ask = api.closing.askEur.useMutation({ success: 'Liegt jetzt im Portal des Mandanten', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Zur Freigabe vorlegen" hint={`Der Mandant bekommt die Anlage EÜR ${data.year} mit allen Anlagen als PDF.`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="askEur" busy={ask.isPending}>Vorlegen</Button></>}>
      <Form id="askEur" onSubmit={() => ask.mutate({ ...key, message: message || null })}><Field label="Nachricht"><TextArea rows={4} maxLength={2000} value={message} onChange={setMessage} /></Field></Form>
    </Dialog>
  )
}

/** Lines 5 to 11 of the form, and the question about electric cars. */
export function HeadDialog({ data, onClose }: { data: EurData; onClose: () => void }) {
  const { key } = useYear()
  const [head, setHead] = useState(data.head)
  const [extras, setExtras] = useState(data.extras)
  const save = api.closing.saveEur.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const electric = head.electric === null ? 'auto' : head.electric ? 'yes' : 'no'
  return (
    <Dialog open onClose={onClose} title="Angaben zum Betrieb" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="eurHead" busy={save.isPending}>Speichern</Button></>}>
      <Form id="eurHead" className="grid gap-3 sm:grid-cols-2" onSubmit={() => save.mutate({ ...key, head, extras })}>
        <Field label="Art des Betriebs"><TextInput maxLength={200} value={extras.business} onChange={(business) => setExtras({ ...extras, business })} /></Field>
        <Field label="Einkunftsart"><Select value={extras.income} onChange={(income) => setExtras({ ...extras, income })} options={data.incomeKinds} /></Field>
        <Field label="Wirtschafts-Identifikationsnummer"><TextInput placeholder="DE123456789-00001" value={extras.businessId} onChange={(businessId) => setExtras({ ...extras, businessId })} /></Field>
        <Field label="Betriebsinhaber"><Select value={head.owner} onChange={(owner) => setHead({ ...head, owner })} options={{ a: 'Steuerpflichtige Person, Person A', b: 'Person B', both: 'Beide Ehegatten' }} /></Field>
        <Field label="Betrieb beendet"><Select value={head.ended} onChange={(ended) => setHead({ ...head, ended })} options={{ no: 'Nein', sold: 'Veräußert oder aufgegeben', given: 'Unentgeltlich übertragen' }} /></Field>
        <Field label="Elektro- oder Hybridfahrzeug"><Select value={electric} onChange={(v) => setHead({ ...head, electric: v === 'auto' ? null : v === 'yes' })} options={{ auto: 'Aus dem Anlagenverzeichnis', yes: 'Ja', no: 'Nein' }} /></Field>
        <div className="sm:col-span-2"><Checkbox checked={head.land} onChange={(land) => setHead({ ...head, land })} label="Im Jahr wurden Grundstücke entnommen oder veräußert" /></div>
      </Form>
    </Dialog>
  )
}

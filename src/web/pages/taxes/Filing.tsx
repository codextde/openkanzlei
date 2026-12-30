import { type ReactNode, useState } from 'react'
import { FileDown, Table2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { requestOf } from '~/server/modules/taxes/forms/requests.ts'
import { api, documentUrl, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, cx, DateInput, Dialog, Field, Fields, Form, Select, TextArea, TextInput, toast } from '../../kit/index.ts'
import { LetterEditor } from './Assessment.tsx'
import { when } from './shared.tsx'
import type { ReturnData } from './useReturn.ts'

const Step = ({ n, title, done, children, action }: { n: number; title: string; done: boolean; children: ReactNode; action?: ReactNode }) => (
  <li className="flex gap-3 py-3 border-t border-line first:border-t-0">
    <span className={cx('flex items-center justify-center size-6 shrink-0 rounded-full text-sm font-medium', done ? 'bg-good-soft text-good' : 'bg-sunken text-muted')}>{n}</span>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">{title}</h3>{action}</div>
      <div className="text-muted">{children}</div>
    </div>
  </li>
)

export type FilingDialog = 'approval' | 'filed' | 'letter' | null
/** From the last check to the tax office. */
export function Filing({ data, dialog, setDialog }: { data: ReturnData; dialog: FilingDialog; setDialog: (d: FilingDialog) => void }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const mayFile = useCan('steuern:commit')
  const done = data.status === 'filed' || data.status === 'assessed'
  const wrong = data.hints.filter((h) => h.level === 'wrong').length
  const missing = data.papers.filter((p) => p.state === 'open' || p.state === 'asked').length
  const approval = data.approval
  const approved = approval?.status === 'approved'
  const request = requestOf(data.form)
  const other = data.kind === 'other' && !request
  const letter = request?.way === 'letter'
  const written = data.log.find((l) => l.action === 'letter')
  const file = (name: string) => fileUrl(`taxes/${client.id}/${data.id}/${name}`)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
      <Card>
        <ol>
          {!other && (
            <>
              <Step n={1} title="Prüfen" done={done || (!wrong && !missing)}>
                {done ? 'Erledigt.' : [wrong ? `${wrong} ${wrong === 1 ? 'Angabe kann' : 'Angaben können'} nicht stimmen.` : 'Keine Widersprüche in den Angaben.', request ? '' : missing ? `${missing} Unterlagen fehlen noch.` : 'Alle Unterlagen sind da.'].join(' ')}
              </Step>
            </>
          )}
          {letter && (
            <Step n={2} title="Brief an das Finanzamt" done={done || Boolean(written)} action={mayWrite && !done && <Button size="sm" onClick={() => setDialog('letter')}>{written ? 'Neu schreiben' : 'Brief schreiben'}</Button>}>
              {written ? `Geschrieben am ${when(written.at)}. Er liegt in den Dokumenten und im Postausgangsbuch.` : request.how}
            </Step>
          )}
          {!other && !letter && (
            <>
              <Step n={2} title="Freigabe durch den Mandanten" done={approved} action={mayWrite && !done && !approved && <Button size="sm" onClick={() => setDialog('approval')}>{approval?.status === 'open' ? 'Neu senden' : 'Zur Freigabe senden'}</Button>}>
                {approved ? `Freigegeben von ${approval.answeredBy} am ${formatDate(approval.answeredAt?.slice(0, 10))}.` : approval?.status === 'open' ? 'Liegt beim Mandanten im Portal.' : approval?.status === 'rejected' ? `Abgelehnt von ${approval.answeredBy}${approval.comment ? `: ${approval.comment}` : '.'}` : 'Der Mandant bekommt die ganze Erklärung als PDF ins Portal und gibt sie dort frei.'}
              </Step>
              <Step n={3} title={request?.way === 'paper' ? 'Eingabehilfe für den Vordruck' : 'Eingabehilfe für Mein ELSTER'} done={done} action={<div className="flex gap-2"><Button size="sm" icon={FileDown} href={file('entry-aid.pdf')}>PDF</Button><Button size="sm" icon={Table2} href={file('entry-aid.csv')}>CSV</Button></div>}>
                {request ? request.how : data.kind === 'est' ? 'Alle Werte in der Reihenfolge der Vordrucke, mit Zeile und Kennzahl, soweit bekannt.' : 'Alle Werte vom Hauptvordruck bis zur letzten Anlage, mit der Zeile in Mein ELSTER. Fehlt eine, steht das dabei.'}
              </Step>
            </>
          )}
          <Step n={other ? 1 : letter ? 3 : 4} title="Abgabe eintragen" done={done} action={mayFile && !done && <Button size="sm" onClick={() => setDialog('filed')}>Als abgegeben eintragen</Button>}>
            {done ? `Abgegeben am ${formatDate(data.filedAt?.slice(0, 10))}.` : letter ? 'Mit dem Tag, an dem der Brief hinausging. Danach bleibt der Antrag so stehen.' : 'Mit Datum und Transferticket. Danach bleibt die Erklärung so stehen, wie sie abgegeben wurde, und die Frist ist erledigt.'}
          </Step>
        </ol>
        {!other && !request && !done && (
          <div className="mt-2">
            <Callout title="Direkt senden geht für diese Steuer noch nicht">
              Die amtlichen Feldnummern stehen nur im Schema, das die Finanzverwaltung mit ERiC an registrierte Hersteller gibt. Bis dahin übertragen Sie die Werte mit der Eingabehilfe in Mein ELSTER.
            </Callout>
          </div>
        )}
      </Card>
      <Card title="Verlauf">
        {data.log.length === 0 && <p className="text-muted">Noch nichts geschehen.</p>}
        <ol className="grid gap-2.5">
          {data.log.map((l) => (
            <li key={l.id}>
              <div>{actions[l.action] ?? l.action}{l.name && <span className="text-muted">, {l.name}</span>}</div>
              {l.detail && <div className="text-sm text-muted break-words">{l.detail}</div>}
              <div className="text-sm text-faint">{when(l.at)}</div>
            </li>
          ))}
        </ol>
      </Card>
      {dialog === 'approval' && <ApprovalDialog data={data} onClose={() => setDialog(null)} />}
      {dialog === 'letter' && <RequestLetter data={data} onClose={() => setDialog(null)} />}
      {dialog === 'filed' && <FiledDialog data={data} onClose={() => setDialog(null)} />}
    </div>
  )
}
const actions: Record<string, string> = {
  created: 'Angelegt', status: 'Stand geändert', requested: 'Unterlagen angefordert', withdrawn: 'Freigabe zurückgezogen', client: 'Zur Freigabe geschickt', approved: 'Freigegeben', rejected: 'Nicht freigegeben', prepared: 'Übermittlung vorbereitet', filed: 'Abgegeben',
  letter: 'Brief geschrieben', assessed: 'Bescheid erfasst', corrected: 'Berichtigung begonnen', objection: 'Einspruch eingelegt', suspension: 'Aussetzung beantragt', assigned: 'Zuständig', handedOver: 'Anteil übergeben',
}

function RequestLetter({ data, onClose }: { data: ReturnData; onClose: () => void }) {
  const client = useClient()
  const { data: draft } = api.taxes.requestLetter.use({ clientId: client.id, id: data.id }, { keepPrevious: false })
  const send = api.taxes.sendRequestLetter.useMutation({ onSuccess: (o) => (toast('Brief erstellt.', 'plain', { label: 'PDF öffnen', run: () => window.open(documentUrl(client.id, o.documentId)) }), onClose()) })
  return <LetterEditor draft={draft} title={data.title} onClose={onClose} busy={send.isPending} onSend={(l) => send.mutate({ clientId: client.id, id: data.id, ...l })} />
}

function ApprovalDialog({ data, onClose }: { data: ReturnData; onClose: () => void }) {
  const client = useClient()
  const [due, setDue] = useState<string | null>(addDays(today(), 14))
  const [message, setMessage] = useState('Bitte prüfen Sie die Angaben und geben Sie die Erklärung frei. Danach reichen wir sie beim Finanzamt ein.')
  const send = api.taxes.sendForApproval.useMutation({ success: 'Zur Freigabe geschickt', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Zur Freigabe senden" hint={data.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="approval" busy={send.isPending}>Senden</Button></>}>
      <Form id="approval" className="grid gap-4" onSubmit={() => send.mutate({ clientId: client.id, id: data.id, due, message })}>
        <Field label="Nachricht"><TextArea value={message} onChange={setMessage} /></Field>
        <Fields><Field label="Bis wann"><DateInput value={due} onChange={setDue} /></Field></Fields>
      </Form>
    </Dialog>
  )
}

function FiledDialog({ data, onClose }: { data: ReturnData; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const [error, setError] = useState<string | null>(null)
  const file = api.taxes.markFiled.useMutation({ success: 'Abgabe eingetragen', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Als abgegeben eintragen" hint={data.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="filed" busy={file.isPending}>Eintragen</Button></>}>
      <Form id="filed" className="grid gap-4" onSubmit={() => date && file.mutate({ clientId: client.id, id: data.id, date, ticket: ticket || null })}>
        <Field label="Abgegeben am" error={error}><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Transferticket" hint="Steht im Übertragungsprotokoll von ELSTER"><TextInput value={ticket} onChange={setTicket} /></Field>
      </Form>
    </Dialog>
  )
}

/** Who works on it, and a note only the firm sees. */
export function AssignDialog({ data, onClose }: { data: ReturnData; onClose: () => void }) {
  const client = useClient()
  const { data: people } = api.system.staff.use()
  const [userId, setUserId] = useState<number | null>(data.userId)
  const [note, setNote] = useState(data.note ?? '')
  const save = api.taxes.assign.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zuständigkeit und Notiz" hint={data.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="assign" busy={save.isPending}>Speichern</Button></>}>
      <Form id="assign" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: data.id, userId: userId || null, note: note || null })}>
        <Field label="Zuständig"><Select value={userId} onChange={setUserId} empty="Niemand" options={(people ?? []).map((p) => ({ value: p.id, label: p.name }))} /></Field>
        <Field label="Notiz" hint="Nur für die Kanzlei sichtbar"><TextArea value={note} onChange={setNote} /></Field>
      </Form>
    </Dialog>
  )
}

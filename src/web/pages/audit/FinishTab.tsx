import { useState } from 'react'
import { FileText, LockOpen } from 'lucide-react'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, Dialog, Field, Form, TextArea } from '../../kit/index.ts'
import { dayOf } from '../exchange/shared.tsx'
import type { TabProps } from './AuditPage.tsx'
import { OpinionCard } from './OpinionCard.tsx'
import { Saved } from './shared.tsx'
import { AssociationCard } from './SpecialCards.tsx'

export function FinishTab({ file, edit }: TabProps) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const tick = api.audit.tick.useMutation()
  const save = api.audit.savePlan.useMutation()
  const finish = api.audit.finishFile.useMutation({ success: 'Prüfung abgeschlossen, der Bericht liegt bei den Dokumenten' })
  const [reopening, setReopening] = useState(false)
  // The list of points below already shows the ticks.
  const rest = file.open.filter((o) => !file.checklist.some((c) => c.text === o))
  return (
    <>
      {file.finishedAt && (
        <Callout tone="good" title={`Abgeschlossen am ${dayOf(file.finishedAt)}`} actions={<>{file.documentId !== null && <Button size="sm" icon={FileText} href={documentUrl(client.id, file.documentId)}>{file.cooperative ? 'Arbeitspapiere' : 'Bericht'}</Button>}{mayWrite && <Button size="sm" icon={LockOpen} onClick={() => setReopening(true)}>Wieder öffnen</Button>}</>}>Die Arbeitspapiere sind gesperrt.</Callout>
      )}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Abschlussliste">
          <ul className="grid gap-2.5">
            {file.checklist.map((c) => (
              <li key={c.key}>
                <Checkbox disabled={!edit} checked={c.done} label={c.text} onChange={(done) => tick.mutate({ clientId: client.id, id: file.id, key: c.key, done })} />
                {(c.done || c.note) && <div className="ml-[22px] mt-1 grid gap-1"><Saved aria-label="Vermerk" placeholder="Vermerk" disabled={!edit} value={c.note ?? ''} onSave={(note) => tick.mutate({ clientId: client.id, id: file.id, key: c.key, done: c.done, note })} />{c.by && c.at && <span className="text-sm text-muted">{c.by}, {dayOf(c.at)}</span>}</div>}
              </li>
            ))}
          </ul>
        </Card>
        <div className="grid gap-4">
          {file.cooperative && <AssociationCard file={file} edit={edit} cooperative={file.cooperative} />}
          {file.accounts && <OpinionCard file={file} edit={edit} />}
          <Card title="Ergebnis">
            <div className="grid gap-3.5">
              <Field label="Zusammenfassung für den Bericht" hint="Was wurde geprüft, was ist herausgekommen, was bleibt für das nächste Jahr?"><Saved long={6} disabled={!edit} value={file.plan.conclusion} onSave={(conclusion) => save.mutate({ clientId: client.id, id: file.id, plan: { conclusion } })} /></Field>
              {edit && rest.length > 0 && <Callout title="Vorher noch"><ul className="list-disc pl-4">{rest.map((o) => <li key={o}>{o}</li>)}</ul></Callout>}
              {edit && <div><Button look="primary" disabled={file.open.length > 0} busy={finish.isPending} onClick={() => finish.mutate({ clientId: client.id, id: file.id })}>Prüfung abschließen</Button></div>}
              <p className="text-sm text-muted">{file.cooperative ? 'Die Zusammenfassung steht in den Arbeitspapieren. Den Bericht nach § 58 GenG unterzeichnet der Prüfungsverband.' : 'Der Bericht fasst die Arbeitspapiere zusammen. Er ist kein Bestätigungsvermerk nach § 322 HGB; den dürfen nur Wirtschaftsprüfer und vereidigte Buchprüfer erteilen.'}</p>
            </div>
          </Card>
        </div>
      </div>
      {reopening && <ReopenDialog id={file.id} onClose={() => setReopening(false)} />}
    </>
  )
}
function ReopenDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const [reason, setReason] = useState('')
  const reopen = api.audit.reopenFile.useMutation({ onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Prüfung wieder öffnen" hint="Der Grund steht im Protokoll" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reopen" disabled={reason.trim().length < 3} busy={reopen.isPending}>Öffnen</Button></>}>
      <Form id="reopen" onSubmit={() => reason.trim().length >= 3 && reopen.mutate({ clientId: client.id, id, reason })}><Field label="Grund"><TextArea rows={3} autoFocus value={reason} onChange={setReason} /></Field></Form>
    </Dialog>
  )
}
